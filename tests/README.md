# STEP 4のローカル検証

このテストは外部のSupabaseに接続しません。SQLにはPGliteのPostgreSQL、ブラウザの一時保存にはfake-indexeddbを使います。画面とAuth通信は代替実装です。同梱SDKについても、外部に出ないHTTPの代替でAPIを確認します。

Node.js 22以降とnpmを用意し、リポジトリ外の一時ディレクトリへ検証用ライブラリを入れます。次はmacOS/Linuxで、プロジェクトのルートから実行する例です。

```sh
mkdir -p /tmp/lucky-wheel-step4-tests
npm install --prefix /tmp/lucky-wheel-step4-tests --no-audit --no-fund @electric-sql/pglite@0.6.1 fake-indexeddb@6.2.8
STEP4_TEST_MODULES=/tmp/lucky-wheel-step4-tests/node_modules node tests/step4.test.cjs
```

すべての行が`PASS`となり、終了コードが0なら成功です。研究データやキーを渡す必要はありません。

確認する内容は次のとおりです。

- 既存migrationと既存統合SQLテスト、追加のテスト専用RPCの権限・4条件・test限定・条件固定・通常枠を消費しないこと
- 全4条件の開始、schemaVersion 2の追加計測、集計値とJSONの一致、保存成功後の一時データ削除
- 認証IDの復元、開始済み・保存済みの再ゲーム防止、別タブとの競合防止
- 送信前の通信失敗、保存成功応答の消失、ページ再読み込み後の同一データの再送、重複防止
- IndexedDBへの保存失敗時にメモリのデータを保持すること、保存確認後の削除失敗から再試行できること
- 未送信データがあるときに参加者を切り替えられないこと
- 変更前の`HEAD`にあるゲームとの比較で、元の7集計項目、最終角度、減速、終了時刻が一致すること

最後の比較は今回の変更前の`HEAD`を基準にします。将来ゲームの仕様を変更した際は、比較対象の見直しが必要です。

実際のSafariのレイアウト、センサー、認証サーバー、JWTの署名検証、PostgREST、通信時間・容量上限はこのテストの対象外です。[手動確認手順](../supabase/STEP4.md)で確認してください。
