# STEP 5：参加者ID・サーバー割当・進捗管理

この段階はテスト用Supabaseで、本実験と同じ割当・進捗の仕組みを確認します。仮の参加開始画面はテスト専用です。正式な研究説明、参加同意、質問紙、事後説明、本実験への切替は後のSTEPで行います。

SupabaseへのSQL適用・設定変更・公開・GitHubへのpushは開発側から行っていません。

## 1. 既存処理を使う部分と今回の追加

STEP 3で、8人ブロック（各条件2枠）の割当、条件の固定、本人の進捗取得、一度だけの開始、集計とJSONの保存、質問紙保存と完了の同時確定が実装済みでした。STEP 4では匿名認証、セッション復元、IndexedDBの未送信ログ、同じsubmission_idでの再送が実装済みでした。

今回、この既存処理を利用する参加フローを追加しています。

| ファイル | 追加・変更内容 |
| --- | --- |
| `participate.html` | 開発テスト専用の仮の参加開始・進捗画面 |
| `css/participate.css` | 仮画面だけのスタイル |
| `js/participate.js` | 確認後の登録、認証復元、サーバー進捗による案内 |
| `js/experiment.js` | 進捗から次の処理を決める共通関数 |
| `js/public-config.js` | 参加フローと条件指定テストの判別 |
| `js/supabase.js` | 2種類のフローで認証保存キーを分離 |
| `js/session.js` | ランダム登録・進捗RPCの選択、別タブを排他する処理の共通化 |
| `js/config.js` | 参加フローではURL条件を無視し、サーバーから条件を設定 |
| `js/main.js` | 割当取得後に既存の条件別表示を適用 |
| `js/save-test.js` | 既存の保存・再送を参加フローでも利用、開始済み・保存済みの進捗制御 |
| `index.html` | 割当取得前のゲーム非表示、進捗確認リンク、共通JS読込 |
| `test_support/03_participant_flow.sql` | test限定の参加登録・進捗取得の入口RPC |
| `tests/07_participant_flow.sql` | 8枠・再登録・状態保持・権限・test限定のSQLテスト |
| `../tests/step5.test.cjs` | 画面→実際のSQL→ゲーム→進捗をつなぐローカルテスト |
| `../tests/step4.test.cjs` | 共有ハーネスを公開し、変更前比較を現在のHEADでも実行可能に調整 |

ゲーム計測の`game.js`、入力の`input.js`、送信・IndexedDBの`data.js`、ゲームのCSSと基本デザインは変更していません。検出値・入力間隔・慣性値・終了判定・ログの単位と頻度・schemaVersion 2も維持しています。

## 2. 2種類のフロー

| 項目 | サーバー割当の参加フロー（現在はテスト専用） | STEP 4の条件指定テスト |
| --- | --- | --- |
| 配布する入口 | `participate.html` | `index.html?save_test=1&condition=t_c`など |
| 条件 | 既存の`enroll_participant`で8人ブロック割当 | `enroll_test_participant`で指定 |
| ゲームURL | `index.html?participant_flow=1` | 従来の4条件URL |
| URLのcondition | 無視する。未対応の値でもサーバー割当を採用 | 指定した条件を使用 |
| 通常の割当枠 | 1人1枠消費。中断者の枠も残す | 消費しない |
| localStorageのAuth保存キー | `lucky-wheel-flow-test-auth-<projectRef>` | 従来の`lucky-wheel-test-auth-<projectRef>` |
| 未送信ログ・再送 | STEP 4の共通IndexedDBと共通送信処理 | 従来の処理 |

両方のフラグが付いても参加フローが優先され、`condition`は無視されます。フロー切替による別人扱いを本実験へ持ち込まないため、この分離と新規ID切替の操作は開発テスト専用です。本実験の入口・セッションを正式に接続する際は改めて整理します。

別フローに未送信データがある場合も削除せず、新規参加者登録・切替を停止します。元のフローで先に再送してください。2フロー間も同じWeb Lockで別タブの競合を防ぎます。

## 3. ID発行から割当・ゲームまで

1. 仮の参加開始画面を開くと、既存の認証セッションと未送信データを調べます。この時点で新規の匿名ユーザーは作りません。
2. 未登録者は開発テスト用の確認欄にチェックし、登録ボタンを押します。
3. 既存の認証がなければ`signInAnonymously()`を呼び、AuthのユーザーIDを参加者IDにします。
4. `enroll_flow_test_participant`を呼びます。サーバーでtestモードを確認し、既存の`enroll_participant`を同じトランザクションで呼びます。
5. 既存RPCが同意・参加者行・割当枠をまとめて確定します。設定行のロック（同時に1つの登録処理だけが進める仕組み）を使うので、元の同時割当の対策を維持します。
6. 登録済みのIDには同じ条件・同じ枠を返します。既存の条件指定テストのIDをランダム割当へ移し替えることは拒否します。
7. 「ゲームへ進む」から共通のゲームへ移ります。ゲームがサーバーの進捗・割当を再取得し、割当に合わせて説明・背景・操作を設定します。
8. 通常の開始ボタンでセンサー許可（Shakeのみ）と`begin_game`を実行し、最初の成功時だけ入力を受け付けます。
9. 終了時の保存・再送はSTEP 4と同じです。保存成功後、既存の結果ポップアップを確認してからパネルの「参加フローの進捗を確認」で戻れます。

現在は質問紙ページがないため、戻った画面で「次は質問紙」と案内して止まります。結果ポップアップの前に自動遷移する変更はしていません。

## 4. サーバー進捗ごとの動作

`js/experiment.js`の`decide()`が、サーバーの`experiment_status`と`next_page`を検証して処理を決めます。未知の状態は開始を許可せず確認を求めます。

| 状態 | 参加開始・再アクセス時の動作 | ゲームURLを直接開いた場合 |
| --- | --- | --- |
| 認証・登録前 | 仮の確認欄を表示。確認後に登録 | 参加開始画面へ戻す |
| `assigned` | 同じID・条件でゲームへのリンクを表示 | サーバー割当で表示し、開始可能 |
| `game_started`、未送信ログあり | 再送へのリンクを優先 | 同じ確定データの再送だけを許可 |
| `game_started`、未送信ログなし | 中断として案内。再開・再ゲームなし | 進捗画面へ戻す |
| `game_saved`、未送信ログあり | 成功応答を失った可能性があるため再送を優先 | 同じデータを確認・再送して一時ログを削除 |
| `game_saved`、未送信ログなし | 「次は質問紙」の仮案内 | 進捗画面へ戻す。再ゲームなし |
| `completed` | 質問紙保存済み・収集完了と案内。同じIDで再参加なし | 進捗画面へ戻す |

既存SQLの`submit_questionnaire`は、回答保存と`completed`への更新を同時に確定します。そのため「質問紙保存済み」と「実験完了」の間に独立したDB状態は作りません。事後説明ページの表示情報は既存の別項目で扱う予定です。

再読み込みではAuthのIDを復元して進捗を再取得します。ブラウザの「戻る」でキャッシュから復元されたページも再読み込みして、古い開始許可を使わせません。単にゲーム中にSafariを背景へ移した場合のセンサー・タイマー動作は変更していません。

ゲーム途中のログは従来どおりメモリだけなので、途中でページを閉じた場合は失われます。サーバーの開始状態と割当枠は保持し、自動削除・自動除外はしません。

## 5. 追加RPCの安全対策

- `get_flow_test_progress()`は認証済み匿名ユーザー本人の進捗だけを返し、test以外では停止します。元の条件指定テストのIDも拒否します。
- `enroll_flow_test_participant(boolean,text)`はtestを同じロック内で検証してから、承認済みの`enroll_participant`へ処理を渡します。条件を指定する引数はありません。
- 共通migration・RLS・テーブル権限・割当アルゴリズムは変更していません。新しい関数も`SECURITY DEFINER`、空のsearch_path、明示した実行権限を使います。
- 仮の同意情報でlive登録が作られないよう、クライアント表示だけでなくサーバーでも制限します。追加SQLは本実験用プロジェクトには適用しません。
- 現在は既存のテスト版`step4-save-test-v1`を継続します。正式な同意版・本実験のアプリ版は後のSTEPで設定します。

## 6. Supabaseで研究者が行う操作

既存のテストプロジェクトだけで実施します。匿名認証やSTEP 4の設定をやり直す必要はありません。

### 6-1. 追加RPCを適用する

1. テスト用Supabaseプロジェクトを開きます。
2. `SQL Editor`→`New query`を開きます。
3. `supabase/test_support/03_participant_flow.sql`全文を貼り付けて、通常の`postgres`ロールで`Run`を押します。
4. エラーなく`Success. No rows returned`などとなれば適用完了です。初回適用用なので、既に関数が存在する場合は削除・再作成をせず状況を確認します。
5. 別の新しいクエリで以下の読取SQLを実行します。

```sql
select p.proname as rpc_name, p.prosecdef as security_definer,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public'
  and p.proname in ('get_flow_test_progress','enroll_flow_test_participant')
order by p.proname;
```

2行とも`true / true / false`になることを確認します。

### 6-2. SQLテストを実行する

新しいクエリへ`supabase/tests/07_participant_flow.sql`全文を貼り付けて`Run`します。正常ならエラーなく完了し、環境によってMessagesに`PASS: random flow...`のNOTICEが出ます。

途中の割当ブロックが残っていてもテストできるよう、テスト中だけfixtureで残りを埋め、新しい8人を検証します。**最後のROLLBACKでfixture・割当・設定変更を全部取り消します。** 既存の参加者を削除しません。エラーでトランザクションが失敗状態になった場合は`rollback;`で解除し、エラー内容を確認してください。

## 7. iPhone Safariでの確認

今回のファイルを研究者がGitHub Pagesへ反映した後、共通URLを使います。

https://hinopalette.github.io/lucky-wheel-experiment/participate.html

1. 他のテストタブを閉じ、共通URLを開きます。STEP 4とは別の認証なので、初回は参加登録前になります。
2. 確認欄をチェックする前にはゲームへ進めないことを確認します。
3. チェックして登録し、参加者IDと割当条件を控えます。
4. ゲーム開始前に再読み込みして、同じID・条件が復元されることを確認します。
5. 入口やゲームURLへ`condition=t_c`、`condition=wrong`などを付け足しても、割当条件が変わらないことを確認します。`participant_flow=1`は保ったまま確認します。
6. ゲームを開始して保存成功を確認し、進捗確認リンクで「次は質問紙」の案内へ戻ります。再ゲームへのリンクがないことを確認します。
7. ゲームURLを直接開き直しても、保存済みなら進捗画面へ戻ることを確認します。
8. 別のテストIDで、開始後・完了前にページを再読み込みします。開始済み・未保存として再実施できないことを確認します。
9. 別のテストIDでSTEP 4と同じオフライン保存失敗→再読み込み→再送も確認します。未送信ログがあれば中断扱いより再送が優先されます。
10. ブラウザの戻る・進むでも再ゲームできないこと、同じサイトの別タブで同時操作ができないことを確認します。

新しいテストIDを作るときだけ、仮画面の「開発者用のテスト操作」を開き「新しいテスト参加者へ切替」を使います。これは研究参加者向けの再参加機能ではなく、テスト用の操作です。未送信データがある間は使えません。正式な入口にこの操作は設けません。

### 割当人数の確認

次は完成したブロックの、実際の割当人数と実験完了人数を分けて表示します。

```sql
select s.block_no, s.condition_code,
  count(s.participant_id) as assigned_count,
  count(p.completed_at) as completed_count
from experiment_private.allocation_slots s
left join public.participants p on p.participant_id=s.participant_id
where s.run_mode='test' and s.block_no in (
  select block_no from experiment_private.allocation_slots
  where run_mode='test'
  group by block_no having count(participant_id)=8
)
group by s.block_no,s.condition_code
order by s.block_no,s.condition_code;
```

完成した各ブロックで各条件`assigned_count = 2`となります。質問紙が未実装なので今回作る参加者の`completed_count`は0です。

**STEP 3の同時割当テストの2枠が残っている場合、新規8人は途中のブロックから次のブロックへまたがります。** この場合、新しく作った8人だけが各条件2人とは限りません。均等性は「完成した1ブロックの8枠」で確認します。既存の割当を消したり未完了者の枠を再利用したりして調整しません。

今回の参加者とゲームの照合は次でも確認できます。

```sql
select p.participant_id,p.condition_code,p.experiment_status,p.allocation_version,
  s.block_no,s.slot_no,g.condition_code as saved_condition,g.data_schema_version
from public.participants p
join experiment_private.allocation_slots s on s.participant_id=p.participant_id
left join public.game_records g on g.participant_id=p.participant_id
where p.run_mode='test' and p.app_version='step4-save-test-v1'
order by p.assigned_at desc;
```

## 8. ローカル検証と限界

実行方法は[tests/README.md](../tests/README.md)にあります。新SQL、8人の均等性、再登録、URL改変、認証復元、全4条件の保存・再送、中断・完了ガード、別フローの未送信保護を確認しています。既存STEP 4の回帰テストも実行します。

ローカルのPGliteは単一接続です。8ブラウザの同時要求を模擬してもDBトランザクションは順番に流すため、本当の複数接続の待機テストではありません。元の割当RPCと同じ設定行ロックを継承していますが、新しい入口を含む実サービスでの同時接続とSafariは手動確認の対象です。元の割当の同時接続はSTEP 3で確認済みです。

実際のSupabaseへ新SQLを適用する操作・端末での確認は研究者が行います。長時間操作の容量・送信時間、CAPTCHA、正式な同意版と本実験プロジェクトは予定どおり後の検討事項です。

## 9. 次のSTEPへ進む条件

追加SQLの適用・権限・SQLテストが通り、iPhoneでIDと条件の保持、URL変更の無効化、保存・再送、中断後の再ゲーム防止、既存の条件指定テストの継続利用を確認します。結果を研究者が承認した後、STEP 6の正式な説明・同意画面へ進みます。説明・同意の本文は研究者から提示を受けて実装します。
