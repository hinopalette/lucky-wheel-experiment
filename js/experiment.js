"use strict";

// サーバーの進捗から次のページや表示を決める。
window.ExperimentFlow = (() => {
  const gameUrl = window.ResearchConsentEnabled
    ? "index.html?participant_flow=1&research_consent=1"
    : "index.html?participant_flow=1";
  const entryUrl = window.ResearchConsentEnabled ? "research-consent.html" : "participate.html";

  function validate(progress) {
    if (!progress.registered) return;
    const assigned = CONDITIONS[progress.condition_code];
    if ((window.LiveExperiment ? progress.run_mode !== "live" :
         progress.run_mode !== "test" && !(window.ResearchConsentEnabled && progress.run_mode === "live")) ||
        progress.app_version !== window.SaveTestConfig.appVersion ||
        progress.game_schema_version !== 2 || !assigned ||
        assigned.inputType !== progress.input_type ||
        assigned.rewardCertainty !== progress.reward_certainty) {
      throw new Error("この仮画面で扱えるテスト参加者の登録内容ではありません。");
    }
  }

  function decide(progress, hasPending) {
    validate(progress);
    if (hasPending) return "recover";
    if (!progress.registered) return "consent";
    const routes = {
      assigned: ["game", "game"],
      game_started: ["retry_saved_data_or_interrupted", "interrupted"],
      game_saved: ["questionnaire", "questionnaire"],
      completed: ["complete", "complete"]
    };
    const route = routes[progress.experiment_status];
    if (!route || progress.next_page !== route[0]) {
      throw new Error("サーバーの進捗を確認できません。再読み込みしてください。");
    }
    return route[1];
  }

  return { gameUrl, entryUrl, validate, decide };
})();
