"use strict";

(() => {
  const status = document.getElementById("debriefingRewardStatus");
  const retry = document.getElementById("retryDebriefingReward");
  const hint = document.getElementById("debriefingRewardHint");
  const reward = document.getElementById("goToRewardCode");

  async function checkRecruitmentSource() {
    hint.hidden = true;
    reward.hidden = true;
    retry.hidden = true;
    status.textContent = "参加情報を確認しています。";
    try {
      const user = await window.TestSession.getUser();
      const progress = user ? await window.TestSession.progress() : null;
      if (!progress?.registered) {
        status.textContent = "参加情報を確認できませんでした。報酬コードが必要な方は、実験に参加したときと同じブラウザでこのページを開いてください。";
        return;
      }
      status.textContent = "";
      const showReward = progress.recruitment_source === "crowdworks";
      hint.hidden = !showReward;
      reward.hidden = !showReward;
    } catch {
      status.textContent = "参加情報を確認できませんでした。通信を確認し、もう一度お試しください。";
      retry.hidden = false;
    }
  }

  retry.addEventListener("click", checkRecruitmentSource);
  reward.addEventListener("click", () => window.location.assign("reward-code.html"));
  window.addEventListener("pageshow", event => {
    if (event.persisted) checkRecruitmentSource();
  });
  checkRecruitmentSource();
})();
