"use strict";

(() => {
  const content = document.getElementById("gameInstructionsContent");
  const button = document.getElementById("goToGame");
  const status = document.getElementById("gameInstructionsStatus");

  function show(assigned, gameUrl) {
    const uncertain = assigned.rewardCertainty === "uncertain";
    const shake = assigned.inputType === "shake";
    document.getElementById("rewardChance").textContent = uncertain
      ? "あなたは2つの報酬候補のうち、どちらか1つを必ず獲得できます。"
      : "あなたが報酬を受け取れる確率は100％です。";
    if (uncertain) {
      document.getElementById("rewardDetailText").textContent =
        "2つの報酬は同等の価値であり、それぞれを獲得する確率は50％ずつです。";
      document.getElementById("rewardDetail").hidden = false;
    }
    document.getElementById("operationInstruction").textContent = shake
      ? "スマートフォンを振って、ルーレットの針を回してください！"
      : "画面上のルーレットをタップして、ルーレットの針を回してください！";
    document.getElementById("operationDuration").textContent = shake
      ? "振る操作は、好きなだけ続けることができます。"
      : "タップ操作は、好きなだけ続けることができます。";
    document.getElementById("sensorPermissionNote").hidden = !shake;
    button.addEventListener("click", () => {
      if (button.disabled) return;
      button.disabled = true;
      window.location.assign(gameUrl);
    });
    status.textContent = "";
    content.hidden = false;
    button.disabled = false;
  }

  async function restore() {
    const pending = await window.TestData.listPending();
    const user = await window.TestSession.getUser();
    if (pending.some(value => value.participantId !== user?.id)) {
      throw new Error("未送信データの認証情報を確認できません。ブラウザの保存データは削除しないでください。");
    }
    const progress = user ? await window.TestSession.progress() : { registered: false };
    const flow = window.ExperimentFlow;
    switch (flow.decide(progress, pending.length > 0)) {
      case "game":
        show(CONDITIONS[progress.condition_code], flow.gameUrl);
        return;
      case "recover":
      case "questionnaire":
        window.location.replace(flow.gameUrl);
        return;
      default:
        window.location.replace(flow.entryUrl);
    }
  }

  window.addEventListener("pageshow", event => {
    if (event.persisted) window.location.reload();
  });

  const params = new URLSearchParams(window.location.search);
  if (!window.LiveExperiment && params.get("preview") === "1") {
    const previewCode = params.get("condition");
    if (Object.prototype.hasOwnProperty.call(CONDITIONS, previewCode)) {
      show(CONDITIONS[previewCode], "index.html?condition=" + previewCode);
    } else {
      status.textContent = "プレビューする条件を確認してください。";
    }
  } else {
    status.textContent = "参加情報を確認しています。";
    window.TestSession.lockPage(restore, () => { button.disabled = true; })
      .catch(error => { status.textContent = error.message; });
  }
})();
