# STEP 3のデータベース構築準備

このディレクトリは構築SQL、DBテスト、操作手順です。Supabaseへの適用は、内容を研究者が確認してから行います。

STEP 4の追加RPC・匿名認証設定・ゲーム保存テストは[STEP4.md](STEP4.md)を参照してください。`test_support`のSQLはテスト専用で、本実験用の共通migrationには含めません。

STEP 5のランダム割当・参加者進捗テストは[STEP5.md](STEP5.md)を参照してください。追加SQLは`test_support/03_participant_flow.sql`、ROLLBACK付きテストは`tests/07_participant_flow.sql`です。

募集経路・報酬コードの追加とQualtricsでの設定は[募集経路と報酬コードの設定](RECRUITMENT.md)を参照してください。

## ファイルと適用順

| ファイル | 用途 |
| --- | --- |
| `migrations/202611280001_schema.sql` | 5テーブル、主キー、外部キー、CHECK、RLS、直接アクセスの禁止、確定データ保護 |
| `migrations/202611280002_rpc.sql` | 本人確認、8人ブロック割当、進捗、開始、ゲーム保存、質問紙保存、表示時刻のRPC |
| `migrations/202611280003_participant_code.sql` | 研究者向け管理用IDを既存参加者に付与し、新規登録時に自動発行 |
| `tests/01_integration.sql` | fixtureで検証し、最後にROLLBACKする統合テスト |
| `tests/02_concurrency_prepare.sql` | 空のtestプロジェクトに競合テスト用のAuth fixtureを2人作成 |
| `tests/03_concurrency_session_a.sql` | 接続Aで割当後10秒間ロックを保持 |
| `tests/04_concurrency_session_b.sql` | 接続Bで待機し、競合せず別枠を取得 |
| `tests/05_concurrency_verify.sql` | 競合テスト結果を検証し、募集を閉じる |
| `DESIGN.md` | カラム、時刻、JSONのバージョン、RPC契約、未確定事項 |

構築SQLは新規の実験専用Supabaseプロジェクトに番号順で一度だけ適用します。各ファイルはトランザクションになっているため、途中エラー時はそのファイル全体が取り消されます。1本目が成功し2本目が失敗した場合は、2本目の原因を解消してから2本目を適用します。3本目は既存のテスト用プロジェクトにも単独で適用できます。

SQLは設定を`test`、募集を停止、同意・アプリ・質問紙の版を未設定として作成します。本実験への切替や自動削除は行いません。

## 管理画面での操作順

1. Supabaseにログインし、作成済みプロジェクトを開きます。プロジェクト名とURLのプロジェクト識別子を確認します。実験用の既存テーブルや実参加者がいないことを確認してください。
2. 今のプロジェクトをテスト用として使う方法を推奨します。必要なら管理画面のプロジェクト設定から分かりやすい表示名に変更してください。別の本実験用プロジェクトは後で作り、同じ3本のmigrationを適用します。無料枠のプロジェクト数を管理画面で確認してください。
3. 左の`SQL Editor`を開き、`New query`で各migrationの全文を番号順に1本ずつ実行します。キーやパスワードの追記は不要です。
4. `Table Editor`でpublicの3テーブルを確認します。管理用2テーブルは`experiment_private`にあります。スキーマ選択に出ない場合はSQL Editorで確認できます。`experiment_private`をData APIの公開スキーマに追加しないでください。
5. 次の読み取りSQLで、初期状態とRLSを確認できます。

```sql
select run_mode, enrollment_open, block_size, game_schema_version,
  consent_version, app_version, questionnaire_version
from experiment_private.experiment_settings;

select n.nspname, c.relname, c.relrowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where (n.nspname = 'public' and c.relname in
  ('participants', 'game_records', 'questionnaire_responses'))
  or (n.nspname = 'experiment_private' and c.relname in
  ('experiment_settings', 'allocation_slots'));
```

6. `tests/01_integration.sql`全文を新しいクエリとして実行します。エラーなく終わり、テスト用の参加者・回答が残らないことを確認します。SQL Editorの環境によってNOTICEの表示は異なります。このテストは実際の同意内容や心理尺度を設定しません。
7. 競合テストは空のテスト用プロジェクトだけで行います。02を適用し、SQL Editorをブラウザの別タブで2画面開きます。Aで03を実行し、10秒待機中にBで04を実行します。両方の終了後に05を実行します。A・Bを再実行しても参加者と使用枠が2件のままであることを確認できます。05は募集を閉じます。
8. 競合テストのfixture2人はtestデータとして残ります。削除SQLは自動実行しません。本実験用プロジェクトには02〜05を適用せず、migrationだけを適用します。
9. 後の接続準備では`Connect`でProject URLとPublishable keyを確認します。Secret key、service_role key、DBパスワードはフロントエンドや公開リポジトリへ入れません。
10. 匿名認証を使うSTEPに進む際、`Authentication`の`Sign In / Providers`で`Anonymous Sign-Ins`を有効にします。この設定はSQLでは変更しません。CAPTCHAと認証レート制限について下記を確認し、研究者の承認後に設定します。

管理画面の項目名は更新される場合があります。公式資料のリンク先も参照してください。

## 既存のテスト用プロジェクトに管理用IDを追加する

1. テスト用プロジェクトを開き、対象のプロジェクト識別子を確認します。
2. 実験の利用が少ない時間に、`SQL Editor` の `New query` で [追加migration](migrations/202611280003_participant_code.sql) の全文を一度実行します。適用中は参加者テーブルの読み書きが待機します。
3. `Table Editor` の `public.participants` で `participant_id` と `participant_code` を確認します。SQL Editorでも以下の読み取りクエリで両方の列を確認できます。

```sql
select participant_id, participant_code, condition_code, experiment_status
from public.participants
order by assigned_at, participant_id;
```

管理用IDはプロジェクトごとに独立して発番します。既存参加者への発番順は登録時刻順を保証しません。CSVには両方の列を含められます。QualtricsとRでの照合にはUUIDを使います。本実験用の新規プロジェクトには共通migration 3本を番号順に適用し、`test_support` のSQLは適用しません。

## CAPTCHAとレート制限は設定前の確認事項

匿名認証はAuthの`signInAnonymously()`で行い、SQL関数で認証トークンを発行することはしません。新規参加者については同意操作の後に実行します。

匿名ユーザー作成への不正アクセスを抑えるため、SupabaseはCAPTCHAを推奨しています。Cloudflare TurnstileまたはhCaptchaを使えます。Turnstileの非対話で通過できる設定は操作負担を抑えられますが、ブラウザや通信状況によって確認操作・待ち時間・失敗が起こり得ます。認証はゲーム操作前に完了させます。

導入時は提供サービスでウィジェットを作成し、利用ドメインを登録します。公開用Site keyは画面側、Secret keyはSupabaseの`Authentication / Bot and Abuse Protection`に登録します。サービス追加に伴う説明やプライバシーの扱いも確認してください。

公式資料では匿名認証の初期レート制限はIPあたり1時間30要求です。大学など共通回線から多数参加する場合は正規の参加も制限され得ます。先に想定人数と同時参加の状況を確認し、CAPTCHAの方式と上限値を研究者が承認してから変更します。今回はいずれも未設定です。

## 接続後に行う検証

- 本物の匿名セッション2つを別ブラウザで作り、他者の進捗・テーブルを取得できないことを確認する。
- Publishable keyだけの未認証リクエストがRPCを実行できないことを確認する。
- 同意、割当、ゲーム保存、質問紙保存、完了をiPhone Safariで確認する。
- ゲーム保存の応答だけを失った場合、同じsubmission_id・同じ本文の再送が成功することを確認する。
- DB容量、UTF-8 JSON容量、送信開始から応答までの時間、ゲーム終了から質問紙表示までの時間を条件別に測る。
- 長時間データで通信経路・API・DBの実際の制限とタイムアウトを測る。上限超過時もIndexedDBの確定済みデータを保持する。

## テスト環境について

ローカル検証ではPGliteのPostgreSQL実行環境にSupabaseのAuthテーブル・auth.uid()・DBロールの最小代替を用意し、初期migrationと01の統合テストを実行しました。実際のSupabaseサービス、JWT署名検証、PostgREST、CAPTCHA、ネットワーク、複数接続の待機はこの検証には含まれません。02〜05の本当の同時接続テストと実サービス認証テストは、管理画面での確認後に行います。

## 公式資料

- [匿名サインイン](https://supabase.com/docs/guides/auth/auth-anonymous)
- [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- [DB関数の権限](https://supabase.com/docs/guides/database/functions)
- [CAPTCHA](https://supabase.com/docs/guides/auth/auth-captcha)
- [APIキー](https://supabase.com/docs/guides/getting-started/api-keys)
