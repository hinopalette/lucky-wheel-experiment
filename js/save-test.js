"use strict";

// 条件指定テストと、サーバー割当の参加フローで保存・再送を共通利用する。
window.SaveTest = (() => {
  const randomFlow = window.ParticipantFlowEnabled;
  const enabled = window.ConnectedGameEnabled;
  const researchFlow = window.ResearchConsentEnabled;
  let ready = false;
  let busy = false;
  let participant = null;
  let memoryEnvelope = null;
  let finishedGame = null;
  let pendingEnvelope = null;
  let canVerifyDuplicate = false;
  let tabLockHeld = false;
  let questionnaireUrl = null;

  const panel = document.getElementById("saveTestPanel");
  const heading = document.getElementById("saveTestHeading");
  const message = document.getElementById("saveTestMessage");
  const information = document.getElementById("saveTestInfo");
  const consent = document.getElementById("saveTestConsent");
  const prepareButton = document.getElementById("prepareTestButton");
  const retryButton = document.getElementById("retrySaveButton");
  const duplicateButton = document.getElementById("duplicateSaveButton");
  const newButton = document.getElementById("newTestParticipantButton");
  const progressLink = document.getElementById("participantProgressLink");
  const questionnaireModal = document.getElementById("questionnaireModal");
  const questionnaireStatus = document.getElementById("questionnaireStatus");
  const questionnaireRetry = document.getElementById("questionnaireRetry");
  const questionnaireButton = document.getElementById("questionnaireButton");

  function updateButtons() {
    prepareButton.disabled = busy || !tabLockHeld;
    retryButton.disabled = busy;
    retryButton.hidden = !finishedGame && !memoryEnvelope && !pendingEnvelope;
    questionnaireRetry.hidden = retryButton.hidden;
    questionnaireRetry.disabled = busy;
    duplicateButton.disabled = busy;
    duplicateButton.hidden = !canVerifyDuplicate;
    newButton.disabled = busy || !tabLockHeld || !!finishedGame || !!memoryEnvelope || !!pendingEnvelope;
    if (randomFlow) {
      prepareButton.hidden = true;
      newButton.hidden = true;
      consent.parentElement.hidden = true;
    }
  }

  function showState(label, text) {
    heading.textContent = `${randomFlow ? "参加フローテスト" : "保存テスト"}・${label}`;
    message.textContent = text;
    if (researchFlow) {
      questionnaireStatus.textContent = text.startsWith("ゲームは終了しました。")
        ? text : `ゲームは終了しました。\n${text}`;
    }
    updateButtons();
  }

  function showQuestionnaireReady() {
    const { participant_id: id, condition_code: code } = participant;
    if (typeof id !== "string" || !id.trim() ||
        !Object.prototype.hasOwnProperty.call(CONDITIONS, code)) {
      showState("確認が必要です", "参加情報を確認できません。ページを再読み込みしてください。");
      return;
    }
    if (!window.QuestionnaireUrl) {
      showState("確認が必要です", "ゲームは終了しました。データは保存済みです。アンケートの準備状況を研究担当者にご確認ください。");
      return;
    }
    const url = new URL(window.QuestionnaireUrl);
    url.searchParams.set("participant_id", id);
    url.searchParams.set("condition", code);
    url.searchParams.set("recruitment_source", participant.recruitment_source ?? "unknown");
    questionnaireUrl = url.href;
    showState("保存成功", "ゲームは終了しました。\n下のボタンからアンケートにお進みください。");
    questionnaireButton.disabled = false;
  }

  function showEndScreen() {
    panel.hidden = true;
    gameApp.inert = true;
    questionnaireModal.classList.add("visible");
    questionnaireStatus.focus();
  }

  function showParticipant() {
    if (participant && !window.ResearchConsentEnabled) {
      information.textContent = `参加者ID ${participant.participant_id}\n条件 ${participant.condition_code}`;
    }
  }

  function validateParticipant(value) {
    if (value.run_mode !== "test" && !researchFlow) throw new Error("テスト参加者だけが利用できます。");
    participant = value;
    showParticipant();
    if (randomFlow) {
      window.ExperimentFlow.validate(value);
      if (!condition) {
        setAssignedCondition(value);
        renderCondition();
      }
    }
    if (value.condition_code !== conditionCode) {
      throw new Error(`登録済みの条件は${value.condition_code}です。そのURLで開くか、新しいテスト参加者へ切り替えてください。`);
    }
    if (value.app_version !== window.SaveTestConfig.appVersion || value.game_schema_version !== 2) {
      throw new Error("登録済み参加者の版が一致しません。未送信データを確認して、新しいテスト参加者へ切り替えてください。");
    }
  }

  async function act(operation) {
    if (busy) return;
    busy = true;
    updateButtons();
    try {
      await operation();
    } catch (error) {
      showState("確認が必要です", error.message);
    } finally {
      busy = false;
      updateButtons();
    }
  }

  async function restore() {
    ready = false;
    startButton.disabled = true;
    const pending = await window.TestData.listPending();
    pendingEnvelope = pending[0] ?? null;
    const user = await window.TestSession.getUser();
    if (pendingEnvelope && (!user || pendingEnvelope.participantId !== user.id)) {
      throw new Error("未送信データの認証情報を復元できません。データを保持しているため、ブラウザのデータを削除しないでください。");
    }
    if (!user) {
      if (randomFlow) {
        window.location.replace(window.ExperimentFlow.entryUrl);
        return;
      }
      showState("準備", "テスト用データの保存を確認し、「テスト参加者を準備」を押してください。");
      return;
    }
    const value = await window.TestSession.progress();
    if (!value.registered) {
      if (randomFlow) {
        window.location.replace(window.ExperimentFlow.entryUrl);
        return;
      }
      showState("準備", "認証情報を復元しました。条件を登録するには確認欄をチェックして準備してください。");
      return;
    }
    participant = value;
    showParticipant();
    if (pendingEnvelope) {
      if (researchFlow) {
        window.ExperimentFlow.validate(value);
        if (value.participant_id !== pendingEnvelope.participantId) {
          throw new Error("未送信データと参加登録が一致しません。");
        }
        showEndScreen();
        showState("未送信データあり", "ゲームデータを再送信してください。");
        return;
      }
      showState("未送信データあり", `確定済みデータ ${pendingEnvelope.rawBytes.toLocaleString()} bytesを再送できます。ゲームの再実施は不要です。`);
      return;
    }
    if (randomFlow) {
      const route = window.ExperimentFlow.decide(value, false);
      if (researchFlow && route === "questionnaire") {
        showEndScreen();
        showQuestionnaireReady();
        return;
      }
      if (route !== "game") {
        window.location.replace(window.ExperimentFlow.entryUrl);
        return;
      }
    }
    if (value.experiment_status === "game_saved" || value.experiment_status === "completed") {
      const receipt = await window.TestData.getReceipt(value.participant_id);
      const detail = receipt
        ? `JSON ${receipt.rawBytes.toLocaleString()} bytes、RPC応答まで${Math.round(receipt.durationMs)} ms。`
        : "";
      showState("保存済み", `${detail} この参加者のゲームは保存済みです。別の条件を試す場合は、新しいテスト参加者へ切り替えてください。`);
      return;
    }
    if (value.experiment_status === "game_started") {
      showState("中断済み", "開始済みのため再ゲームはできません。このページに確定ログが残っていない場合は、新しいテスト参加者で別のテストを行えます。");
      return;
    }
    validateParticipant(value);
    if (randomFlow) document.getElementById("gameApp").hidden = false;
    await window.TestData.checkStorage();
    ready = true;
    startButton.disabled = false;
    showState("準備完了", "この欄を閉じて、通常の開始ボタンからゲームを実施してください。");
    panel.open = false;
  }

  async function prepare() {
    if (!condition) throw new Error("URLのconditionを確認してください。");
    if (!consent.checked) throw new Error("保存テスト用の確認欄をチェックしてください。");
    if ((await window.TestData.listPending()).length || finishedGame || memoryEnvelope || pendingEnvelope) {
      throw new Error("未送信データを先に再送してください。");
    }
    showState("準備中", "匿名認証とテスト条件の登録を行っています。");
    await window.TestData.checkStorage();
    await window.TestSession.signIn();
    const progress = await window.TestSession.progress();
    if (!progress.registered) await window.TestSession.enroll(conditionCode);
    await restore();
  }

  async function beginGame() {
    if (!ready || busy) throw new Error("保存テストの準備が完了していません。");
    ready = false;
    busy = true;
    updateButtons();
    try {
      if ((await window.TestData.listPending()).length) throw new Error("未送信データがあります。");
      const value = await window.TestConnection.rpc("begin_game");
      validateParticipant(value);
      if (value.may_start !== true) throw new Error("開始済みです。ページを再読み込みして進捗を確認してください。");
      participant = value;
    } catch (error) {
      panel.hidden = false;
      panel.open = true;
      showState("開始登録を確認してください", `${error.message} 開始登録の結果が不明な場合は、再読み込みして進捗を確認してください。`);
      throw error;
    } finally {
      busy = false;
      updateButtons();
    }
  }

  function onGameReady() {
    if (enabled) panel.hidden = true;
  }

  function showSaveResult(result) {
    const disposition = result.receipt.already_saved ? "保存済みデータの再送確認" : "初回保存";
    const text = `${disposition}成功。JSON ${result.rawBytes.toLocaleString()} bytes、RPC応答まで${Math.round(result.durationMs)} ms。`;
    if (!result.localDeleted && result.localDeleted !== undefined) {
      showState("保存成功・一時データ削除待ち", `${text} 「再送信」で保存確認とローカル削除を再試行してください。`);
      return;
    }
    memoryEnvelope = null;
    finishedGame = null;
    pendingEnvelope = null;
    if (researchFlow) {
      showQuestionnaireReady();
      return;
    }
    canVerifyDuplicate = true;
    if (randomFlow) {
      progressLink.href = window.ExperimentFlow.entryUrl;
      progressLink.hidden = false;
    }
    showState("保存成功", text);
  }

  async function savePending() {
    if (researchFlow && pendingEnvelope && pendingEnvelope.participantId !== participant?.participant_id) {
      throw new Error("未送信データと参加登録が一致しません。");
    }
    showState("データ送信中", researchFlow
      ? "データを保存しています…"
      : "一時保存した確定済みデータを送信しています。");
    if (finishedGame && !memoryEnvelope) {
      memoryEnvelope = window.TestData.createEnvelope(finishedGame.rawData, participant, finishedGame.completedAt);
    }
    if (memoryEnvelope) pendingEnvelope = await window.TestData.persist(memoryEnvelope);
    if (!pendingEnvelope) throw new Error("未送信データがありません。");
    const result = await window.TestData.send(pendingEnvelope.submissionId);
    showSaveResult(result);
  }

  async function captureFinishedGame(rawData, completedAt) {
    if (!enabled) return;
    // 一時保存の失敗時も、元ログをメモリに保持して再試行できるようにする。
    finishedGame = { rawData, completedAt };
    busy = true;
    updateButtons();
    try {
      await savePending();
    } catch (error) {
      showState("保存失敗", `${error.message} 確定済みデータを保持しています。この画面で再送信してください。`);
    } finally {
      busy = false;
      updateButtons();
    }
  }

  function onRewardDismissed() {
    if (!enabled) return;
    if (researchFlow) {
      showEndScreen();
    } else {
      panel.open = false;
      panel.hidden = false;
    }
  }

  async function switchParticipant() {
    if (gameState === "ready" || gameState === "playing" || finishedGame || memoryEnvelope || pendingEnvelope) {
      throw new Error("操作中または未送信データがあるため切り替えられません。");
    }
    await window.TestSession.switchParticipant();
    // ゲーム状態の初期化はページ読み込みに任せる。未送信データは削除しない。
    window.location.reload();
  }

  function initialize() {
    if (!enabled) return;
    startButton.disabled = true;
    panel.hidden = false;
    prepareButton.addEventListener("click", () => act(prepare));
    retryButton.addEventListener("click", () => act(savePending));
    if (researchFlow) {
      questionnaireRetry.addEventListener("click", () => act(savePending));
      questionnaireButton.addEventListener("click", () => {
        if (!questionnaireModal.classList.contains("visible") ||
            !questionnaireUrl || questionnaireButton.disabled) return;
        questionnaireButton.disabled = true;
        window.location.assign(questionnaireUrl);
      });
    }
    duplicateButton.addEventListener("click", () => act(async () => {
      showState("再送信中", "直前に成功したものと同じデータを再送して、重複防止を確認します。");
      showSaveResult(await window.TestData.verifyDuplicate());
    }));
    newButton.addEventListener("click", () => act(switchParticipant));
    showState("準備中", "一時保存データと認証情報を確認しています。");
    // 同じ認証情報を使う別タブでの参加者切替・開始の競合を防ぐ。
    window.TestSession.lockPage(async () => {
      tabLockHeld = true;
      await act(restore);
    }, () => {
      tabLockHeld = false;
      ready = false;
      startButton.disabled = true;
    }).catch(error => showState(error.message.startsWith("別タブ")
      ? "別タブが使用中です" : "確認が必要です", error.message));
    // BFCacheで戻ったページも、ロックとサーバー進捗を再取得する。
    window.addEventListener("pageshow", event => {
      if (event.persisted) window.location.reload();
    });
  }

  return { enabled, get ready() { return ready; }, beginGame, onGameReady,
    captureFinishedGame, onRewardDismissed, initialize };
})();

window.SaveTest.initialize();
