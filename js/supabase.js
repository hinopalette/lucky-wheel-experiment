"use strict";

window.TestConnection = (() => {
  let clientPromise = null;

  function getClient() {
    if (!clientPromise) {
      clientPromise = (async () => {
        const config = window.SaveTestConfig;
        if (new URL(config.projectUrl).hostname !== `${config.projectRef}.supabase.co` ||
            !config.publishableKey.startsWith("sb_publishable_")) {
          throw new Error("テスト用の接続設定を確認してください。");
        }
        // 保存テストのときだけ、同梱した固定版SDKを読み込む。
        if (!window.supabase?.createClient) {
          await new Promise((resolve, reject) => {
            const script = document.createElement("script");
            script.src = "vendor/supabase.js";
            script.onload = resolve;
            script.onerror = () => reject(new Error("Supabase SDKを読み込めませんでした。"));
            document.head.appendChild(script);
          });
        }
        return window.supabase.createClient(config.projectUrl, config.publishableKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: false,
            storageKey: window.ResearchConsentEnabled
              ? `lucky-wheel-research-consent-auth-${config.projectRef}`
              : window.ParticipantFlowEnabled
                ? `lucky-wheel-flow-test-auth-${config.projectRef}`
                : `lucky-wheel-test-auth-${config.projectRef}`
          }
        });
      })().catch(error => {
        clientPromise = null;
        throw error;
      });
    }
    return clientPromise;
  }

  async function rpc(name, parameters = {}) {
    const client = await getClient();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), window.SaveTestConfig.rpcTimeoutMs);
    try {
      const { data, error } = await client.rpc(name, parameters).abortSignal(controller.signal);
      if (error) {
        const suffix = error.code ? ` (${error.code})` : "";
        throw new Error(`サーバー処理に失敗しました${suffix}。${error.message}`);
      }
      return data;
    } finally {
      clearTimeout(timer);
    }
  }

  return { getClient, rpc };
})();
