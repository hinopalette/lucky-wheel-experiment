"use strict";

(() => {
  const status = document.getElementById("rewardStatus");
  const details = document.getElementById("rewardDetails");
  const code = document.getElementById("rewardCode");
  const retry = document.getElementById("retryRewardCode");
  const copy = document.getElementById("copyRewardCode");
  const copyStatus = document.getElementById("copyRewardStatus");

  async function load() {
    retry.hidden = true;
    details.hidden = true;
    code.value = "";
    status.textContent = "参加情報を確認しています。";
    try {
      const user = await window.TestSession.getUser();
      if (!user) {
        status.textContent = "実験に参加したときと同じブラウザで開いてください。";
        return;
      }
      const progress = await window.TestSession.progress();
      if (progress.recruitment_source !== "crowdworks" ||
          !["game_saved", "completed"].includes(progress.experiment_status)) {
        status.textContent = "この参加情報では報酬受け取り用コードを表示できません。";
        return;
      }
      code.value = await window.TestConnection.rpc("get_my_reward_code");
      status.textContent = "";
      details.hidden = false;
    } catch {
      status.textContent = "コードを取得できませんでした。通信を確認し、もう一度お試しください。";
      retry.hidden = false;
    }
  }

  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.value);
      copyStatus.textContent = "コードをコピーしました。";
    } catch {
      code.focus();
      code.select();
      code.setSelectionRange(0, code.value.length);
      copyStatus.textContent = "コード欄を長押しして「コピー」を選んでください。";
    }
  });

  retry.addEventListener("click", load);
  window.addEventListener("pageshow", event => {
    if (event.persisted) load();
  });
  load();
})();
