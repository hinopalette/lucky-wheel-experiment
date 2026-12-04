# 本番の切替手順

対象は `【PE】GradThesis`（`zwowswljqvrmeeagppva`）です。共通4本の migration の後に [setup_live.sql](setup_live.sql) を適用し、受付停止の `live` 構成にします。この初期化は未使用のプロジェクト向けです。本番では試験参加者を登録せず、隔離されたローカルDBで `node tests/step5.test.cjs --live` を実行します。検証用ライブラリの導入手順は [ローカル検証](../tests/README.md) を参照してください。

1. ダッシュボードの Authentication で匿名サインインを有効にします。あわせて匿名登録のレート制限を確認します。Data API の公開スキーマに `experiment_private` を含めず、テーブルへの自動権限付与を無効、RLS の自動有効化を有効にします。
2. 本番用の Qualtrics URL は `https://utokyoeducation.qualtrics.com/jfe/form/SV_4IqyZUU7iZdBKVE` です。`js/public-config.js` に設定済みです。Survey Flow の Embedded Data は `participant_id`、`condition`、`recruitment_source` です。回答完了の遷移先は `https://hinopalette.github.io/lucky-wheel-experiment/debriefing.html` です。デブリーフィングから報酬への動線は実験サイトで判定します。
3. テスト版での進行中の参加と未送信データの回収を済ませます。公開の承認を得てから、受付を閉じたまま GitHub Pages を切り替えます。公開版の接続先と版、募集リンク、テスト専用経路の遮断を確認してから、別途承認を得て本番の受付を有効にします。

## 障害時

受付開始後の障害は、公開版の接続先を保ったまま、新規受付だけを停止するのが先です。進行中の参加者の保存と再送には同じ本番プロジェクト、アプリ版、ブラウザの保存領域を維持し、必要ならそれらと互換のフロント版に戻します。本番参加者がいない段階でテスト版へ切り戻す場合は、承認後に前の公開コミットを再公開します。テスト用と本番用のブラウザ保存領域はプロジェクトIDで分かれます。
