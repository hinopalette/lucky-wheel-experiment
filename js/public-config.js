"use strict";

// 参加フローではcondition/save_testを条件の指定に使用しない。
const experimentParams = new URLSearchParams(window.location.search);
window.ResearchConsentEnabled = window.location.pathname?.endsWith("/research-consent.html") === true ||
  window.location.pathname?.endsWith("/game-instructions.html") === true ||
  window.location.pathname?.endsWith("/debriefing.html") === true ||
  window.location.pathname?.endsWith("/reward-code.html") === true ||
  (experimentParams.get("participant_flow") === "1" && experimentParams.get("research_consent") === "1");
window.ParticipantFlowEnabled = window.ResearchConsentEnabled ||
  window.location.pathname?.endsWith("/participate.html") === true ||
  experimentParams.get("participant_flow") === "1";
window.SaveTestEnabled = !window.ParticipantFlowEnabled &&
  new URLSearchParams(window.location.search).get("save_test") === "1";
window.ConnectedGameEnabled = window.ParticipantFlowEnabled || window.SaveTestEnabled;
window.QuestionnaireUrl = "https://utokyoeducation.qualtrics.com/jfe/form/SV_4IqyZUU7iZdBKVE";

// 公開可能な接続情報のみ。テスト専用プロジェクトへ接続する。
window.SaveTestConfig = Object.freeze({
  projectUrl: "https://qklfmjnvlpzgukuuysxz.supabase.co",
  publishableKey: "sb_publishable_mB1YyvB1wM069aCCSsibeA_9Gblmsvi",
  projectRef: "qklfmjnvlpzgukuuysxz",
  consentVersion: "step4-save-test-v1",
  appVersion: "step4-save-test-v1",
  rpcTimeoutMs: 30000
});
