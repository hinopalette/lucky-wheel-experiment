# 募集経路と報酬コードの設定

## Supabase

対象はテスト用の `Test_GradThesisExperiment`（`qklfmjnvlpzgukuuysxz`）です。追加 migration `202612020001_recruitment_and_reward_codes.sql` は既存3本の構造と管理用IDを前提とします。研究者の承認後に追加分だけを適用します。新規の本実験環境で将来使用する場合は、別途承認し、共通 migration を番号順に適用してください。

今回の migration は募集受付、稼働モード、接続先を切り替えません。現在のサイトはテスト用プロジェクトにつながります。本実験を公開する前に、別途接続先・同意版・アプリ版・実験版・匿名認証・募集受付を確認してください。本実験用とテスト用のデータを混在させないでください。

募集用リンクは同じサイトの `research-consent.html?source=snowball` と `research-consent.html?source=crowdworks` です。同意前に同じタブで再読み込みしても経路を保持します。登録後の表示・Qualtricsへの引き渡しにはSupabaseに確定した経路を使います。

## Qualtrics

1. 変更をテスト用アンケートで先に確認します。`Survey Flow` の先頭に Embedded Data `participant_id`、`condition`、`recruitment_source` を、リンクから値を受け取る設定で登録します。既存の値を設定する項目がある場合は重複を避け、調査終了までこれらを上書きしないでください。
2. 質問紙の最後に既存のデブリーフィングを配置します。正規の提出経路で、デブリーフィングを表示してから終了画面に進むよう設定します。
3. デブリーフィングの後に `recruitment_source = crowdworks` の Branch を置き、その中に `End of Survey` を追加します。`Customize` で既定の終了設定を上書きし、`Custom end of survey message` を選びます。
4. 終了メッセージに「報酬受け取り用コードを確認する」というリンクを置き、実験サイトのHTTPS URLの `reward-code.html` に、同じタブで遷移させます。実験サイトのホスト名とサブディレクトリをゲームと同じにし、リンクにパラメータを付けないでください。その他の経路には既存の終了画面を使います。
5. 公開前に2つの募集リンクを別々のSafariセッションで開き、研究説明、ゲーム保存、回答、デブリーフィング、終了画面を確認します。クラウドワークス経由では同じSafariでコード表示、コピー、再読み込みを確認します。雪だるま式募集と既存の `unknown` では報酬リンクが表示されず、直接アクセスでもコードが取得できないことを確認します。

Qualtricsの公式手順は [Embedded Data](https://www.qualtrics.com/support/survey-platform/survey-module/survey-flow/standard-elements/embedded-data/) と [End of Survey](https://www.qualtrics.com/support/survey-platform/survey-module/survey-flow/standard-elements/end-of-survey-element/) を参照してください。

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
