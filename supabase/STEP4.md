# STEP 4：テスト用Supabaseとゲームの接続

今回の実装は、既存ゲームにテスト用の認証・保存機能を追加します。質問紙・本実験用の同意画面・本実験への切替は行いません。

以下の管理画面での操作と公開作業は、研究者が内容を確認してから手動で行います。開発側からSupabaseの設定変更・SQL実行・GitHubへのpushは行っていません。

## 1. 今回のファイルと役割

| ファイル | 役割 |
| --- | --- |
| `js/public-config.js` | テストプロジェクトのProject URL・Publishable key・版・RPC待機時間 |
| `js/supabase.js` | SDKの遅延読込、クライアント初期化、RPC呼出し |
| `js/session.js` | 匿名認証、認証の復元、テスト登録、明示的なサインアウト |
| `js/data.js` | 確定ログのコピー、submission_id、一時保存、送信、保存確認、再送 |
| `js/save-test.js` | 保存テスト用パネル、準備・開始・保存の状態管理、別タブの競合防止 |
| `js/game.js` | 追加2項目の計測、schemaVersion 2、終了時に確定ログを渡す処理 |
| `js/main.js` | テスト準備の確認、センサー許可後のサーバー開始登録、入力受付開始時刻 |
| `index.html` / `css/style.css` | テスト時だけ表示する折り畳みパネル。既存のゲーム配置から独立した固定表示 |
| `vendor/` | 公式Supabase JS SDK 2.119.2とMITライセンス。保存テスト時だけ読み込む |
| `test_support/01_enroll_test_participant.sql` | 承認された条件指定用RPCを追加 |
| `test_support/02_open_save_test.sql` | testを維持してテスト用の版を設定し、募集を開く |
| `tests/06_save_test_rpc.sql` | 追加RPCの権限・条件固定などを確認し、テスト変更をROLLBACKで取り消す |
| `../tests/step4.test.cjs` | 外部に接続しない自動テスト |

既存のmigration 001・002と5テーブルの構造は変更していません。今回追加するRPCは**テスト専用プロジェクトだけ**に適用します。本実験用プロジェクトには`test_support`のSQLを適用しません。

## 2. Supabaseの管理画面で行う操作

各項目を順番に進め、異常があれば次へ進まず結果を確認します。以前のSchema/RPC migrationや同時割当テストをやり直す必要はありません。

### 2-1. 追加RPCを適用する

1. Supabaseにログインし、**テスト専用プロジェクト**を開きます。Project URLの識別子が`qklfmjnvlpzgukuuysxz`であることを確認します。
2. 左メニューの`SQL Editor`を開き、`New query`を選びます。
3. VS Codeで`supabase/test_support/01_enroll_test_participant.sql`を開き、全文をコピーして貼り付けます。
4. 接続の実行ロールが通常の`postgres`であることを確認して`Run`を押します。
5. 正常時は`Success. No rows returned`など、エラーのない完了表示になります。CREATE FUNCTIONなので結果の表は出ません。
6. 別のクエリで次を実行します。

```sql
select p.proname as rpc_name, p.prosecdef as security_definer,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
  has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname = 'enroll_test_participant';
```

`enroll_test_participant | true | true | false`の1行が期待結果です。認証済みユーザーは関数を呼び出せますが、関数内でさらに匿名認証の本人・test・受付中・条件などを確認します。

このファイルは初回適用用です。既に存在する旨のエラーが出た場合は、削除や再作成をせず状況を確認してください。

### 2-2. 追加RPCのテストSQLを実行する

1. `SQL Editor`で新しいクエリを作ります。
2. `supabase/tests/06_save_test_rpc.sql`全文を貼り付けて`Run`を押します。
3. 正常時はエラーなく完了します。環境によってはMessagesに`PASS: test-only enrollment...`のNOTICEが出ます。NOTICEが表示されなくても、例外がなく完了していれば検証を通過しています。

テスト専用のAuthユーザーや設定変更は最後の`ROLLBACK`で取り消します。従来のテスト参加者・割当枠を削除しません。テスト中にエラーが出てトランザクションが失敗状態になった場合は、同じエディタで`rollback;`を実行して解除し、エラー内容を確認してください。

### 2-3. 匿名認証を有効にする

1. 左メニューの`Authentication`を開きます。
2. `Sign In / Providers`を開きます。表示が異なる場合は`Providers`内の`Anonymous Sign-Ins`を探します。
3. `Allow anonymous sign-ins`を有効にして保存します。
4. CAPTCHAは今回保留のため、新たに有効化しません。既に有効だった場合は勝手に解除せず、その状態を確認してください。今回の画面にはCAPTCHAウィジェットを追加していません。
5. 認証のレート制限は変更しません。同じ回線で新しいテスト参加者を多数作成して制限された場合は、待って再度確認します。

匿名サインインはメール登録なしでAuthユーザーを作る方式です。認証後のDBロールは`authenticated`になります。APIキーだけで呼ぶ未認証の`anon`とは異なります。[Supabase公式資料](https://supabase.com/docs/guides/auth/auth-anonymous)

### 2-4. テスト用の版を設定し、受付を開く

1. `SQL Editor`で新しいクエリを作ります。
2. `supabase/test_support/02_open_save_test.sql`全文を貼り付けて`Run`を押します。
3. 次の結果を確認します。

| run_mode | enrollment_open | consent_version | app_version | game_schema_version |
| --- | --- | --- | --- | --- |
| test | true | step4-save-test-v1 | step4-save-test-v1 | 2 |

これはテスト用の確認欄・アプリの版です。本実験の同意説明文を設定する処理ではありません。`run_mode`をliveへ変更するSQLは含みません。

### 2-5. 接続情報を確認する

受領済みのProject URLとPublishable keyは`js/public-config.js`に設定済みです。キーを貼り直す必要はありません。

確認する場合はプロジェクトの`Connect`、または`Settings`→`API Keys`でPublishable keyを確認します。URLは`Connect`または`Settings`→`Data API`で確認できます。管理画面の配置に差がある場合は、Project URLとPublishable keyのラベルを目印にしてください。

Publishable keyはブラウザ向けの公開可能なキーです。データへの権限は認証・RLS・RPCで制限します。Secret key、service_role key、DBパスワードは使いません。[Supabase公式資料](https://supabase.com/docs/guides/getting-started/api-keys)

## 3. 保存テスト用URL

iPhoneでは、今回の変更ファイルが反映されたHTTPSのサイトを開きます。GitHub Pagesへ反映する操作は研究者が行います。以下はリポジトリ名に基づく確認用URLで、今回の変更の公開や公開先での動作確認は行っていません。

| 条件 | URL |
| --- | --- |
| Shake × Certain | https://hinopalette.github.io/lucky-wheel-experiment/?condition=s_c&save_test=1 |
| Touch × Certain | https://hinopalette.github.io/lucky-wheel-experiment/?condition=t_c&save_test=1 |
| Shake × Uncertain | https://hinopalette.github.io/lucky-wheel-experiment/?condition=s_uc&save_test=1 |
| Touch × Uncertain | https://hinopalette.github.io/lucky-wheel-experiment/?condition=t_uc&save_test=1 |

`save_test=1`がない従来のURLでは、認証・DBへの送信を行いません。追加2項目を含むschemaVersion 2のログはコンソールへ出力します。条件未指定は従来どおり`s_c`、不正な条件は開始できません。

## 4. まず1条件を保存する

1. 最初はTouch × CertainのURLを開きます。
2. 画面上部の「保存テスト」パネル内の確認欄をチェックします。
3. 「テスト参加者を準備」を押します。この時点で初めて新規の匿名認証とテスト登録を行います。
4. 「準備完了」となったらパネルを折り畳み、参加者IDと条件を確認します。パネルは準備完了時に自動で折り畳まれます。
5. 「ゲームを開始」を押します。サーバーへの開始登録が成功すると、入力できる状態になります。
6. 従来どおりゲームを行います。操作中は保存パネルを非表示にします。
7. 終了時に計測を止めてデータを確定し、IndexedDBへ保存してから送信します。既存のロゴ表示と約1秒後のポップアップは維持します。
8. ポップアップが出るころ、上部に折り畳まれた保存状況が表示されます。「保存成功」になることを確認します。通信が続いている場合は「データ送信中」です。
9. パネルを開き、参加者ID、条件、JSONのbytes、RPC応答までのmsを確認します。

ゲーム終了後に質問紙へは移動しません。結果ポップアップを維持して保存結果を確認するSTEPです。

## 5. 保存データを管理画面で確認する

### Table Editorで見る

1. Supabaseの`Authentication`→`Users`で、匿名ユーザーが作成されたことを確認します。
2. `Table Editor`で`public.participants`を開き、画面に出た参加者IDの行を探します。
3. `condition_code`が実施した条件、`allocation_version`が`test-specified-v1`、`experiment_status`が`game_saved`になっていることを確認します。
4. `public.game_records`で同じ`participant_id`の行を確認します。
5. `data_schema_version = 2`、`reward = Cola`、追加2項目、`raw_data`の3配列を確認します。Touchの`motionSamples`は空配列です。

質問紙が未実装なので`completed`状態への更新や`questionnaire_responses`への保存は今回行いません。以前の競合テスト用2人は別の版として残ります。

### SQLで一覧を確認する

SQL Editorで次の読み取りSQLを実行できます。以前の競合テスト用の行を除いて、今回の接続テストを一覧にします。

```sql
select p.participant_id, p.condition_code, p.input_type, p.reward_certainty,
  p.experiment_status, g.submission_id, g.reward, g.gesture_count,
  g.interaction_time_ms, g.first_gesture_latency_ms, g.cumulative_angle_deg,
  g.data_schema_version,
  jsonb_array_length(g.raw_data->'gestureEvents') as gesture_rows,
  jsonb_array_length(g.raw_data->'stateSamples') as state_rows,
  jsonb_array_length(g.raw_data->'motionSamples') as motion_rows,
  (g.raw_data#>>'{summary,condition}') = g.condition_id as condition_matches,
  (g.raw_data#>>'{summary,gestureCount}')::integer = g.gesture_count as count_matches,
  (g.raw_data#>>'{summary,interactionTimeMs}')::double precision = g.interaction_time_ms as time_matches,
  (g.raw_data#>>'{summary,firstGestureLatencyMs}')::double precision = g.first_gesture_latency_ms as latency_matches,
  (g.raw_data#>>'{summary,cumulativeAngleDeg}')::double precision = g.cumulative_angle_deg as angle_matches,
  g.client_game_completed_at, g.client_upload_started_at, g.received_at,
  octet_length(g.raw_data::text) as jsonb_text_bytes
from public.participants p
left join public.game_records g using (participant_id)
where p.run_mode = 'test' and p.allocation_version = 'test-specified-v1'
  and p.app_version = 'step4-save-test-v1'
order by p.assigned_at desc;
```

保存済みの行で`*_matches`がすべてtrueとなることを確認します。未開始・保存前の行のゲーム列はNULLです。`jsonb_text_bytes`はDBで再表現したJSONの容量で、画面の元JSONのbytesと完全には一致しません。通信にはRPCの引数やヘッダーも加わります。

## 6. 4条件と再読み込みの確認

1. 保存成功後に「新しいテスト参加者へ切替」を押します。新しいIDは、次に確認欄をチェックして「テスト参加者を準備」を押すまで作成しません。
2. 同じタブで次の条件のURLを開き、準備して実施します。各参加者は1条件・1ゲームです。
3. 4条件すべてで保存し、上記SQLで条件・データを確認します。
4. 開始前にページを再読み込みし、IDと割当が同じことを確認します。登録済みIDのまま条件URLだけを変えると開始できません。
5. 保存後に再読み込みし、「保存済み」となり再ゲームできないことを確認します。容量と直前の成功送信時間の小さな記録はIndexedDBに残ります。
6. ゲーム開始後・終了前の再読み込みは「中断済み」となります。詳細ログの途中復元や再実施は行いません。サーバーには`game_started`が残ります。
7. 同じサイトの保存テストを別タブでも開き、後から開いたタブで開始・参加者切替ができないことを確認します。元のタブを閉じてから再読み込みすると利用できます。

認証はSupabase SDKがlocalStorageに保持します。IndexedDBは未送信ログ用です。ブラウザのデータ削除・プライベートブラウズの終了などで消えるため、ID維持の確認中には削除しないでください。

## 7. 通信失敗と再送の確認

1. 新しいテスト参加者でゲームを開始します。
2. 最初の有効操作を行った後、通信を切ります。iPhoneでは機内モードにし、Wi-Fiも切れていることを確認します。すぐSafariへ戻って終了を待ちます。
3. 保存パネルが「保存失敗」になることを確認します。RPCは最大30秒でタイムアウトします。これは送信待機時間で、ゲーム時間の制限ではありません。
4. 通信を戻し、パネルの「再送信」を押します。ゲームを再実施せず「保存成功」になることを確認します。
5. この失敗中は「新しいテスト参加者へ切替」が無効になることを確認します。IndexedDBへの保存が完了していれば、再読み込み後も再送できます。
6. 成功直後、同じページで「同じデータの再送を確認」を押します。「保存済みデータの再送確認成功」と表示され、DBの件数が増えないことを確認します。

```sql
select participant_id, count(*) as records_per_participant
from public.game_records
group by participant_id;
```

すべて1件が期待結果です。再送には元のsubmission_id、JSON、アプリ版、終了時刻、初回送信開始時刻をそのまま使います。初回がサーバーで成功し応答だけを失っても、二重保存されません。

保存成功後は未送信JSONをIndexedDBから削除します。「同じデータの再送を確認」用の詳細データはそのページのメモリだけに保持するため、成功後に再読み込みするとこのボタンは表示しません。

IndexedDB自体の書込みに失敗した場合は、確定ログをメモリに残して再試行します。この場合は画面を閉じたり再読み込みしたりしないでください。認証情報だけ失われた場合も、別IDで未送信データを送らず、データを保持して停止します。

## 8. 権限の確認

RLS（行ごとのアクセス制御）と権限取消は従来どおりです。参加者はテーブルを直接読み書きできません。RPC（サーバー内の指定した関数）だけを使い、認証IDはサーバー側で取り出します。クライアントが他人のparticipant_idを指定する引数はありません。

ローカルのSQLテストでは、直接アクセス・他者データの取得・不正な条件・確定データの変更が拒否されることを確認します。実サービスでも確認する場合は、保存テストを準備したPCブラウザの開発者ツールのConsoleで次を実行します。キーやトークンは表示しません。

```js
const client = await TestConnection.getClient();
const result = await client.from('game_records').select('participant_id');
console.log({ data: result.data, error: result.error?.message });
```

`data`がnull、`error`がpermission denied等となるのが期待結果です。自分も他人も直接のテーブル参照を拒否する設計です。本人の進捗は`get_my_progress`だけで取得します。別ブラウザでも準備して、それぞれの画面のIDと条件が独立していることを確認してください。

管理画面のSQL EditorやTable Editorは研究者権限なので、そこからデータが見えることは参加者から見えることを意味しません。

## 9. 計測と保存処理の仕様

- `firstGestureLatencyMs`は入力受付開始から最初の有効操作までのmsです。Shakeの許可待ちやサーバーの開始登録待ちは含めません。
- `cumulativeAngleDeg`は描画で実際に加算する`angleStep`を積算した度数です。既存の0〜360度の角度計算とは別に保持します。終了集計とすべての`stateSamples`へ追加します。
- `summary`は元の7項目を維持し、この2項目を追加します。既存の相対時刻、操作回数、操作時間、センサー頻度は変更しません。
- `schemaVersion`は2です。元のコンソール出力と`window.experimentData`も維持します。
- 終了後、JSONを独立したコピーにし、submission_idを発行してIndexedDBへ保存します。送信開始時刻も送信前にIndexedDBへ記録します。
- `submit_game`の成功応答とsubmission_idを確認した後、一時JSONを削除し、小さな保存確認情報を残します。削除に失敗したら「保存成功・一時データ削除待ち」と表示し、再送で確認・削除を再試行します。
- 画面の送信時間はRPC要求開始から成功応答までの`performance.now()`による経過msです。JSON作成・IndexedDB書込み・結果表示待ちの時間は含みません。再送後はその成功した要求の時間を表示します。
- ゲーム終了時刻・初回送信開始時刻は端末のISO日時、`received_at`はサーバー受理日時です。両者の時計が一致する前提で差を計算しません。
- クライアントの保存成功日時・容量・成功した送信の経過時間は、IndexedDBの`saveReceipts`へ保持します。質問紙表示時刻の送信は後のSTEPで接続します。

## 10. 実機で残る確認と次のSTEP

今回の自動テストは外部接続を使いません。Supabase Auth・JWT・PostgRESTとiPhone Safariの実動作は、上の手順で確認する必要があります。

- 4条件の保存、実機のモーション許可、入力感度・慣性・終了タイミング・ロゴ・既存ポップアップが従来どおりか
- 小さいiPhoneでも、折り畳んだパネルと元の画面を確認できるか。ゲーム中はパネルが消えるか
- 匿名セッションとIndexedDBが再読み込み後も復元されるか。保存テストはWeb Locks対応のSafari/ChromeとHTTPSが必要
- ShakeとTouchのJSON容量・送信時間、長時間操作の容量・タイムアウト・再送
- 保存済みと未送信・中断済みを区別できるか。サーバーの条件とJSONが一致するか

詳細ログの頻度を削減したり、ゲームの操作時間に上限を設けたりする変更はしていません。長時間ログの上限・実サービスの応答時間は予備実験で確認します。CAPTCHAと本実験開始前の不正利用対策は保留のままです。

上記の実機・実サービス確認を終え、研究者がSTEP 4を承認した後、次の参加者管理・本実験フローのSTEPへ進みます。
