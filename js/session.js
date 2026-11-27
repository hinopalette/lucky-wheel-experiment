"use strict";

window.TestSession = (() => {
  async function getUser() {
    const client = await window.TestConnection.getClient();
    const { data, error } = await client.auth.getSession();
    if (error) throw new Error("認証セッションを復元できませんでした。");
    return data.session?.user ?? null;
  }

  async function signIn() {
    const current = await getUser();
    if (current) return current;
    const client = await window.TestConnection.getClient();
    const { data, error } = await client.auth.signInAnonymously();
    if (error) {
      throw new Error("匿名認証に失敗しました。Anonymous Sign-Insの設定と通信を確認してください。");
    }
    return data.user;
  }

  async function progress() {
    const value = await window.TestConnection.rpc("get_my_progress");
    if (value.registered && value.run_mode !== "test") {
      throw new Error("保存テストはtestモードの参加者だけが利用できます。");
    }
    return value;
  }

  async function enroll(code) {
    const value = await window.TestConnection.rpc("enroll_test_participant", {
      p_consent_given: true,
      p_consent_version: window.SaveTestConfig.consentVersion,
      p_condition_code: code
    });
    if (value.run_mode !== "test" || value.condition_code !== code) {
      throw new Error("サーバーの割当条件がテスト条件と一致しません。");
    }
    return value;
  }

  async function switchParticipant() {
    // 操作中・送信中の検査は画面側でも行い、最後に永続化データを再確認する。
    if ((await window.TestData.listPending()).length !== 0) {
      throw new Error("未送信データがあるため、参加者を切り替えられません。");
    }
    const client = await window.TestConnection.getClient();
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) throw new Error("認証を終了できませんでした。参加者は切り替えていません。");
    // 次の明示的な「テスト参加者を準備」操作まで新しい匿名ユーザーを作らない。
  }

  return { getUser, signIn, progress, enroll, switchParticipant };
})();
