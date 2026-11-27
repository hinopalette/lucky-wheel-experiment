"use strict";

// 参加フローではcondition/save_testを条件の指定に使用しない。
window.ParticipantFlowEnabled = window.location.pathname?.endsWith("/participate.html") === true ||
  new URLSearchParams(window.location.search).get("participant_flow") === "1";
window.SaveTestEnabled = !window.ParticipantFlowEnabled &&
  new URLSearchParams(window.location.search).get("save_test") === "1";
window.ConnectedGameEnabled = window.ParticipantFlowEnabled || window.SaveTestEnabled;

// 公開可能な接続情報のみ。テスト専用プロジェクトへ接続する。
window.SaveTestConfig = Object.freeze({
  projectUrl: "https://qklfmjnvlpzgukuuysxz.supabase.co",
  publishableKey: "sb_publishable_mB1YyvB1wM069aCCSsibeA_9Gblmsvi",
  projectRef: "qklfmjnvlpzgukuuysxz",
  consentVersion: "step4-save-test-v1",
  appVersion: "step4-save-test-v1",
  rpcTimeoutMs: 30000
});
