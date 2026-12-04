"use strict";

(() => {
  const form = document.getElementById("researchConsentForm");
  const checks = [...form.querySelectorAll('input[type="checkbox"]')];
  const start = form.querySelector('button[type="submit"]');
  const status = document.getElementById("researchConsentStatus");
  const sourceStatus = document.getElementById("researchSourceStatus");
  let busy = false;
  let source = "unknown";
  let registered = false;

  function allChecked() {
    return checks.every(check => check.checked);
  }

  function updateButton() {
    start.disabled = busy || (!registered && (source === "unknown" || !allChecked()));
  }

  async function continueExperiment() {
    const pending = await window.TestData.listPending();
    const user = await window.TestSession.getUser();
    if (pending.some(value => value.participantId !== user?.id)) {
      throw new Error("未送信データの認証情報を確認できません。ブラウザの保存データは削除しないでください。");
    }

    let progress = user ? await window.TestSession.progress() : { registered: false };
    if (pending.length && !progress.registered) {
      throw new Error("未送信データの参加登録を確認できません。ブラウザの保存データは削除しないでください。");
    }
    if (!progress.registered) {
      if (registered || !allChecked()) throw new Error("参加情報を再確認するため、ページを再読み込みしてください。");
      if (source === "unknown") throw new Error("募集元から案内された参加用リンクを開いてください。");
      await window.TestData.checkStorage();
      if (!window.QuestionnaireUrl) throw new Error("実験の参加受付は準備中です。");
      await window.TestSession.signIn();
      progress = await window.TestSession.enrollResearch(source);
    }

    // 次の画面はここで決める。未送信データは既存の再送画面へ渡す。
    switch (window.ExperimentFlow.decide(progress, pending.length > 0)) {
      case "game":
        window.location.assign("game-instructions.html");
        return;
      case "recover":
      case "questionnaire":
        window.location.assign(window.ExperimentFlow.gameUrl);
        return;
      case "interrupted":
        throw new Error("実験は開始済みです。このブラウザでは再実施できません。");
      case "complete":
        throw new Error("この実験は完了しています。");
      default:
        throw new Error("参加登録を確認できませんでした。もう一度お試しください。");
    }
  }

  async function prepare() {
    const pendingSource = window.RecruitmentSource.capture();
    const user = await window.TestSession.getUser();
    const progress = user ? await window.TestSession.progress() : { registered: false };
    registered = progress.registered;
    source = registered ? progress.recruitment_source ?? "unknown" : pendingSource;
    if (source === "unknown" && !registered) {
      sourceStatus.textContent = "募集経路を確認できません。募集元から案内された参加用リンクを開いてください。";
      return;
    }
    if (source !== "unknown") {
      if (source === "crowdworks") {
        document.getElementById("researchRewardSentence").textContent =
          "研究参加の謝礼については、クラウドワークスに掲載した報酬体系とその配布方法に従います。";
      }
      document.getElementById("researchRewardExplanation").hidden = false;
    }
    if (registered) {
      form.querySelector("fieldset").hidden = true;
      document.getElementById("consentInstructions").hidden = true;
      document.getElementById("researchConsentStartNote").hidden = true;
      start.textContent = "実験を再開する";
      checks.forEach(check => { check.required = false; });
    }
    form.hidden = false;
    updateButton();
  }

  form.reset();
  updateButton();
  prepare().catch(error => { sourceStatus.textContent = error.message; });
  form.addEventListener("change", updateButton);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (start.disabled) return;

    busy = true;
    checks.forEach(check => { check.disabled = true; });
    updateButton();
    status.textContent = "参加情報を確認しています。";
    try {
      // 画面遷移時にロックを解放する。エラー時は解放して再試行できるようにする。
      await window.TestSession.lockPage(continueExperiment);
    } catch (error) {
      status.textContent = error.message;
      busy = false;
      checks.forEach(check => { check.disabled = false; });
      updateButton();
    }
  });

  window.addEventListener("pageshow", event => {
    if (event.persisted) window.location.reload();
  });
})();
