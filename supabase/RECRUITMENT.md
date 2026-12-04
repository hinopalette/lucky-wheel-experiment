# 募集経路と報酬コードの設定

## Supabase

対象はテスト用の `Test_GradThesisExperiment`（`qklfmjnvlpzgukuuysxz`）です。追加 migration `202612020001_recruitment_and_reward_codes.sql` は既存3本の構造と管理用IDを前提とします。研究者の承認後に追加分だけを適用します。新規の本実験環境で将来使用する場合は、別途承認し、共通 migration を番号順に適用してください。

今回の migration は募集受付、稼働モード、接続先を切り替えません。現在のサイトはテスト用プロジェクトにつながります。本実験を公開する前に、別途接続先・同意版・アプリ版・実験版・匿名認証・募集受付を確認してください。本実験用とテスト用のデータを混在させないでください。

募集用リンクは同じサイトの `research-consent.html?source=snowball` と `research-consent.html?source=crowdworks` です。同意前に同じタブで再読み込みしても経路を保持します。登録後の表示・Qualtricsへの引き渡しにはSupabaseに確定した経路を使います。

## Qualtrics

1. `Survey Flow` の先頭に Embedded Data `participant_id`、`condition`、`recruitment_source` を追加し、URL から値を受け取る設定にします。既存の項目があれば再利用し、回答中に値を上書きしないようにします。
2. 調査エディター末尾の `End of Survey` を開き、`Messaging` で `Redirect to URL` を選びます。全経路共通の遷移先は `https://hinopalette.github.io/lucky-wheel-experiment/debriefing.html` です。募集経路別の終了設定で上書きしている場合は、その上書きを解除してください。URL に参加者識別子などのパラメータを付けず、参加時と同じブラウザで遷移させます。
3. 実験サイトへの反映を確認してから、iPhone Safari の別々のセッションを使って両方の募集リンクを試します。質問紙提出後に同じデブリーフィングへ戻り、クラウドワークス経由のみ最下部にボタンが表示されることを確認します。報酬画面ではコピーと再読み込み後のコードの一致を確認します。

公開先はリポジトリの既存手順に記載されている GitHub Pages の URL を使用しています。実験サイトを別のホストで公開する場合は、その同じホストの `debriefing.html` を設定してください。

Qualtricsの公式手順は [Embedded Data](https://www.qualtrics.com/support/survey-platform/survey-module/survey-flow/standard-elements/embedded-data/) と [終了時のリダイレクト](https://www.qualtrics.com/support/survey-platform/survey-module/survey-options/survey-termination/) を参照してください。

## クラウドワークスでの手動承認

受け取ったコードを Supabase の SQL Editor で照合します。以下の例のコードを書き換えてください。

```sql
select participant_id, participant_code, recruitment_source, condition_code,
       run_mode, game_saved, game_saved_at, reward_code, reward_code_issued_at
from experiment_private.recruitment_reward_review
where reward_code = '7KPM-W3TX';
```

取得した UUID を Qualtrics の `participant_id` と照合し、該当する回答が完了済みであることを確認してからクラウドワークスで手動承認します。コードはゲーム保存後に発行可能です。質問紙の完了確認と支払い承認は研究者が行います。途中辞退と通信障害は研究方針に従って判断します。

分析用CSVには `recruitment_source` を含めます。報酬コードを含む照合用出力は研究者用に保管し、分析用には必要な項目だけを選択します。
