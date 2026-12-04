"use strict";

// 公開用の接続情報。本番DBの初期設定とバージョンを合わせる。
window.SaveTestConfig = Object.freeze({
  runMode: "live",
  projectUrl: "https://zwowswljqvrmeeagppva.supabase.co",
  publishableKey: "sb_publishable__5NWJFTzcKf4DwsdqV72Bg_bM_7oFtM",
  projectRef: "zwowswljqvrmeeagppva",
  consentVersion: "gradthesis-consent-v1",
  appVersion: "gradthesis-live-v1",
  questionnaireUrl: "https://utokyoeducation.qualtrics.com/jfe/form/SV_4IqyZUU7iZdBKVE",
  rpcTimeoutMs: 30000
});

window.LiveExperiment = window.SaveTestConfig.runMode === "live";
const experimentPath = window.location.pathname;
const experimentParams = new URLSearchParams(window.location.search);
const liveGamePage = window.LiveExperiment &&
  (experimentPath.endsWith("/") || experimentPath.endsWith("/index.html"));

window.ResearchConsentEnabled = liveGamePage ||
  experimentPath.endsWith("/research-consent.html") ||
  experimentPath.endsWith("/game-instructions.html") ||
  experimentPath.endsWith("/debriefing.html") ||
  experimentPath.endsWith("/reward-code.html") ||
  (experimentParams.get("participant_flow") === "1" && experimentParams.get("research_consent") === "1");
window.ParticipantFlowEnabled = window.ResearchConsentEnabled || (!window.LiveExperiment && (
  experimentPath.endsWith("/participate.html") || experimentParams.get("participant_flow") === "1"
));
window.SaveTestEnabled = !window.LiveExperiment && !window.ParticipantFlowEnabled &&
  experimentParams.get("save_test") === "1";
window.ConnectedGameEnabled = window.ParticipantFlowEnabled || window.SaveTestEnabled;
window.QuestionnaireUrl = window.SaveTestConfig.questionnaireUrl;
