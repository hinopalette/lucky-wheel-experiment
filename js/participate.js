"use strict";

// 正式な同意画面はSTEP 6で作成する。この入口はtest限定RPCだけを使う。
(() => {
  if (window.LiveExperiment) {
    window.location.replace("research-consent.html");
    return;
  }

  const message = document.getElementById("flowMessage");
  const info = document.getElementById("flowInfo");
  const consentArea = document.getElementById("flowConsentArea");
  const consent = document.getElementById("flowConsent");
  const enroll = document.getElementById("flowEnroll");
  const next = document.getElementById("flowContinue");
  const refresh = document.getElementById("flowRefresh");
  const newParticipant = document.getElementById("flowNewParticipant");
  let busy = false;
  let locked = false;
  let hasPending = true; // 読取完了まで切替を許可しない。

  function buttons() {
    enroll.disabled = busy || !locked || hasPending;
    refresh.disabled = busy || !locked;
    newParticipant.disabled = busy || !locked || hasPending;
  }

  async function act(operation) {
    if (busy) return;
    busy = true;
    next.hidden = true;
    consentArea.hidden = true;
    buttons();
    try {
      await operation();
    } catch (error) {
      message.textContent = error.message;
    } finally {
      busy = false;
      buttons();
    }
  }

  async function restore() {
    message.textContent = "認証情報とサーバーの進捗を確認しています。";
    const pending = await window.TestData.listPending();
    hasPending = pending.length > 0;
    const user = await window.TestSession.getUser();
    if (hasPending && (!user || pending.some(value => value.participantId !== user.id))) {
      throw new Error("別の認証情報に紐づく未送信データがあります。元の保存テスト画面で再送してください。ブラウザの保存データは削除しないでください。");
    }
    const progress = user ? await window.TestSession.progress() : { registered: false };
    const route = window.ExperimentFlow.decide(progress, hasPending);
    info.textContent = progress.registered
      ? `参加者ID ${progress.participant_id}\n割当条件 ${progress.condition_code}\n状態 ${progress.experiment_status}`
      : user ? `参加者ID ${user.id}\n参加登録前` : "参加登録前";
    next.href = window.ExperimentFlow.gameUrl;
    switch (route) {
      case "consent":
        message.textContent = "テスト用の確認欄にチェックして登録してください。条件はサーバーで割り当てます。";
        consentArea.hidden = false;
        break;
      case "game":
        message.textContent = "条件を割り当てました。ゲームへ進めます。開始前の再読み込みでも割当は変わりません。";
        next.textContent = "ゲームへ進む";
        next.hidden = false;
        break;
      case "recover":
        message.textContent = "未送信の確定済みデータがあります。ゲームを再実施せず、保存画面から再送してください。";
        next.textContent = "未送信データの再送へ進む";
        next.hidden = false;
        break;
      case "interrupted":
        message.textContent = "ゲーム開始済み・未保存です。確定済みログがこのブラウザに残っていないため、再実施・途中再開はできません。参加者と割当枠は保持しています。";
        break;
      case "questionnaire":
        message.textContent = "ゲームデータは保存済みです。次は質問紙ですが、このSTEPでは質問紙ページは未実装です。ゲームは再実施できません。";
        break;
      case "complete":
        message.textContent = "質問紙回答は保存済みで、データ収集は完了しています。この参加者IDでは再参加できません。終了ページは後のSTEPで作成します。";
        break;
    }
  }

  enroll.addEventListener("click", () => act(async () => {
    if (!consent.checked) throw new Error("テスト用の確認欄にチェックしてください。");
    if ((await window.TestData.listPending()).length) throw new Error("未送信データを先に再送してください。");
    await window.TestData.checkStorage();
    await window.TestSession.signIn();
    // 応答を失った再試行でも既存RPCが同じ参加者・同じ枠を返す。
    await window.TestSession.enrollRandom();
    await restore();
  }));
  refresh.addEventListener("click", () => act(restore));
  newParticipant.addEventListener("click", () => act(async () => {
    await window.TestSession.switchParticipant();
    window.location.reload();
  }));

  window.TestSession.lockPage(async () => {
    locked = true;
    await act(restore);
  }, () => { locked = false; buttons(); }).catch(error => {
    message.textContent = error.message;
  });
  window.addEventListener("pageshow", event => {
    if (event.persisted) window.location.reload();
  });
})();
