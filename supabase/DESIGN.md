# データベースとRPCの確定案

## テーブルと所有者

- `public.participants`はAuthユーザーIDを主キーにします。1人1条件、ゲーム1回、質問紙最終回答1回です。
- `public.game_records`はsubmission_idが主キー、participant_idがUNIQUEです。条件コード・入力方法・報酬確実性は参加者テーブルへの複合外部キーでも一致を保証します。
- `public.questionnaire_responses`はsubmission_idが主キー、participant_idがUNIQUEです。
- `experiment_private.experiment_settings`は1行の管理設定です。
- `experiment_private.allocation_slots`は8枠単位の割当予定と結果です。割当人数は使用済み枠、完了人数はparticipantsのcompletedを別集計します。

全テーブルでRLSを有効にします。anon・authenticated・PUBLICには直接のテーブル権限を与えず、参加者向けのRLS許可ポリシーも作りません。参加者は専用RPCのみ利用します。

RPCはmigrationを適用するpostgresの権限を使うSECURITY DEFINERです。search_pathを空にし、参照スキーマを明示し、auth.uid()とauth.users.is_anonymousを確認します。参加者IDを引数で指定するRPCはありません。PUBLICとanonから実行権限を取り消し、7本の公開RPCだけをauthenticatedへ許可します。非公開補助関数にも参加者の直接実行権限を与えません。

postgresが所有する関数はRLSを迂回できるため、関数内で本人確認・状態・割当を必ず検証します。RLS単体でこのRPCの安全性が保証される構造ではありません。管理者はSQL Editorから研究データを閲覧できます。研究者用ビューやエクスポートを参加者向けData APIへ公開しません。

Authユーザーの削除は外部キーで制限し、研究データを連鎖削除しません。確定ゲーム・質問紙はUPDATEとDELETEをトリガーでも拒否し、割当・同意・版の変更も拒否します。研究者の撤回対応や保存期限後の消去は、別途承認した管理者用手順で扱います。

## 主なカラム

完全な型・NULL・CHECK・外部キー定義はmigration 001が正本です。明記したNULL可の項目以外はNOT NULLです。

| テーブル | カラム | 型・用途 |
| --- | --- | --- |
| participants | participant_id | uuid PK、auth.usersへの外部キー、削除制限 |
| 同上 | condition_code / input_type / reward_certainty | text、4つの正しい組み合わせのみ |
| 同上 | consent_given / consent_at / consent_version | boolean(true必須) / timestamptz / text |
| 同上 | run_mode | text、testまたはlive |
| 同上 | experiment_version / app_version / allocation_version | text、登録時に固定 |
| 同上 | game_schema_version | integer、登録時に固定。1または2 |
| 同上 | experiment_status | assigned / game_started / game_saved / completed |
| 同上 | assigned_at / last_seen_at | timestamptz、サーバー時刻 |
| 同上 | game_started_at / game_completed_at / questionnaire_completed_at / completed_at | timestamptz NULL可、状態との対応をCHECK |
| 同上 | client_game_saved_at / client_questionnaire_shown_at | timestamptz NULL可、クライアントの報告値 |
| 同上 | game_to_questionnaire_ms | double precision NULL可、有限かつ0以上 |
| 同上 | questionnaire_display_received_at | timestamptz NULL可、表示情報のサーバー受理時刻 |
| 同上 | client_debrief_shown_at / debrief_display_received_at | timestamptz NULL可、事後説明の表示報告と受理時刻 |
| game_records | submission_id / participant_id | uuid PK / uuid UNIQUE、参加者への複合外部キー |
| 同上 | condition_code / condition_id / input_type / reward_certainty / reward | text、割当整合性とCola固定を検証 |
| 同上 | gesture_count | integer、1以上 |
| 同上 | interaction_time_ms / finished_at_ms | double precision、既存のms値を保持 |
| 同上 | first_gesture_latency_ms / cumulative_angle_deg | double precision、schemaVersion 1だけNULL可。2では必須 |
| 同上 | completed | boolean、true必須 |
| 同上 | raw_data | jsonb、既存キー・全配列を保持。GINインデックスなし |
| 同上 | data_schema_version / app_version | integer / text、登録時の版と照合 |
| 同上 | client_game_completed_at / client_upload_started_at | timestamptz、最初に確定したクライアント時刻 |
| 同上 | received_at / payload_hash | timestamptz / text、サーバー受理時刻とraw_dataのSHA-256 |
| questionnaire_responses | submission_id / participant_id | uuid PK / uuid UNIQUE、参加者への外部キー |
| 同上 | questionnaire_version / data_schema_version | text / integer(現在1) |
| 同上 | answers / demographics | jsonb、未知項目・型・指定範囲を検証 |
| 同上 | client_submitted_at / submitted_at | timestamptz、クライアント報告とサーバー受理を分離 |
| 同上 | payload_hash | text、回答・属性・版のSHA-256 |
| experiment_settings | id / run_mode / enrollment_open | boolean PK(常にtrue) / text / boolean |
| 同上 | consent_version / experiment_version / app_version | text NULL可。募集時は設定必須 |
| 同上 | allocation_version / block_size | text / integer(8固定) |
| 同上 | game_schema_version | integer、初期値2。本実験は2必須 |
| 同上 | questionnaire_version / questionnaire_definition | text / jsonb、未設定はNULL。未設定時は回答提出不可 |
| 同上 | max_payload_bytes | bigint NULL可、予備実験後に決める送信本文サイズ上限 |
| allocation_slots | slot_id | bigint identity PK |
| 同上 | run_mode / block_no / slot_no / condition_code | text / integer / integer(1〜8) / text、モード・ブロック・枠番号がUNIQUE |
| 同上 | participant_id / assigned_at | uuid UNIQUE外部キー / timestamptz、未使用時のみ両方NULL |

主キー・UNIQUEに必要なインデックスのみ作成します。詳細JSONや加速度配列への検索用インデックスは作りません。カラムのsnake_caseと元JSONのcamelCaseは保存時に対応させます。原データを重複して別の配列カラムへ保存しません。

## 匿名認証と同意

匿名認証はSupabase Auth APIの担当です。SQLで匿名ユーザーやJWTを発行するRPCは作りません。研究参加への同意後にAuthセッションを取得し、そのセッションでenroll_participantを呼ぶ予定です。セッション復元・IndexedDB・画面遷移は後のSTEPで実装します。

同意・参加者・枠消費はenroll_participantの1トランザクションです。募集停止、版不一致、同意なしは新規登録を拒否します。既存参加者の同意版が一致する再要求は既存進捗を返します。設定行のFOR UPDATEロックを先に取得し、ロック取得後に既存参加者と未使用枠を再確認します。8枠を使い切ったら4条件2枠ずつの次ブロックをランダム順に作成します。ロールバック時は参加者・枠・新ブロックをまとめて取り消します。

一度使った枠を返すRPCはありません。未完了参加者を削除する処理もありません。募集人数の固定上限やゲーム時間の上限は設けていません。

## RPC一覧と呼出契約

| 関数 | 引数 | 成功時の主な結果 |
| --- | --- | --- |
| enroll_participant | p_consent_given boolean、p_consent_version text | 自分の条件と進捗 |
| get_my_progress | なし | registered、condition_code、状態、次の画面の種別。未登録はregistered=false |
| begin_game | なし | 最初の1回だけmay_start=true、以後false |
| submit_game | p_submission_id uuid、p_raw_data jsonb、p_app_version text、p_client_game_completed_at timestamptz、p_client_upload_started_at timestamptz | saved、already_saved、submission_id、received_at |
| record_questionnaire_display | p_client_game_saved_at timestamptz、p_client_questionnaire_shown_at timestamptz、p_game_to_questionnaire_ms double precision | recorded=true |
| submit_questionnaire | p_submission_id uuid、p_questionnaire_version text、p_answers jsonb、p_demographics jsonb、p_client_submitted_at timestamptz | saved、already_saved、completed=true、submitted_at |
| record_debrief_display | p_client_shown_at timestamptz | recorded=true |

公開RPCは7本です。get_my_progress以外の関数も他者のIDや割当予定を受け取ったり返したりしません。

begin_gameの開始許可は1回限りです。許可の応答を失った場合も再呼出では許可を返しません。フロントエンド側では開始前の連打を止め、応答が不明な場合は自動再ゲームを避けて案内します。game_startedの進捗は、確定済みIndexedDBデータがあれば再送へ、なければ中断扱いへ進めます。game_savedなら質問紙へ、completedなら終了ページへ進めます。

submit_gameは参加者行をロックし、状態・登録時のアプリ版とデータ版・条件・単位・配列・集計値を検証します。ゲーム保存とgame_savedへの更新は同時に確定します。トレースの物理的な真偽を保証するものではありません。

同じ参加者・同じsubmission_id・同じJSONB・同じアプリ版・同じクライアント時刻の再送は、最初の受理時刻を返して成功します。内容違い・別submission_idでの追加保存・他者のsubmission_idとの衝突は拒否します。質問紙も同じ方針です。再送時にタイムスタンプを作り直さず、IndexedDBの確定済み送信内容を使います。

SQLSTATE 28000は匿名認証なし、42501は権限なし、22023は内容や版の不整合、55000は進捗・募集状態の不適合、23505は確定済みデータとの競合です。通信切断や一時的サーバー障害は同じ内容で再送し、内容不整合のエラーでゲームを再実施させません。

## schemaVersion 1と2

現在のゲームはschemaVersion 1です。2の計測処理は今回追加していません。

2では既存の全キー・単位・頻度を維持し、summaryにfirstGestureLatencyMs（ms）とcumulativeAngleDeg（度）を追加します。各stateSamplesにもcumulativeAngleDegを追加します。SQLはこれらの型・存在と、最後の累積値がsummaryと一致することを検証します。既存のangleDegは0〜360度で折り返す値のまま扱います。

firstGestureLatencyMsは、Shakeではセンサー許可後、Touchでは入力受付開始後の操作可能時点から最初の有効操作までです。cumulativeAngleDegは各描画で実際に加えた回転量の合計です。どちらも後のSTEPで計測を追加します。

初期設定は2です。現在の1を接続テストする場合だけ、管理者がtestプロジェクトでgame_schema_version=1へ変更できます。本実験モードではCHECKにより1を設定できません。登録済み参加者の必要版は固定されるため、設定変更後は新規のテスト参加者を使います。欠けた値を0で補いません。

## 時刻と転送時間

- client_game_completed_atはゲーム終了時のクライアント時計です。
- client_upload_started_atは最初の送信開始時刻です。再送時も同じ値を保持します。
- received_atとparticipants.game_completed_atは同一のサーバー受理時刻です。実機上の終了時刻を意味しません。
- client_game_saved_atは保存成功応答をクライアントが最初に確認できた時刻です。最初の要求には含められないため、質問紙表示後のrecord_questionnaire_displayで記録します。
- client_questionnaire_shown_atは質問紙表示時のクライアント時計です。表示完了の具体的な採時位置はフロントエンド接続時に統一します。
- game_to_questionnaire_msはクライアントで測定するゲーム終了から質問紙表示までの経過時間です。サーバーとクライアントの時計を引き算して算出しません。
- questionnaire_display_received_atはこれらの表示情報をサーバーが受理した時刻です。
- client_submitted_atとsubmitted_atは質問紙のクライアント送信時刻とサーバー受理時刻です。

表示情報は最初の報告だけを保存し、再読み込み後の再報告では上書きしません。この報告が届く前に離脱した場合はNULLになります。事後説明表示も別RPCで最初の報告だけを保存し、実験完了の定義には含めません。

質問紙保存とparticipantsのquestionnaire_completed_at・completed_at・completed状態は1トランザクションで確定します。事後説明表示の有無でデータ収集上の完了を取り消しません。

## 質問紙の拡張

具体的な質問や尺度は初期データに入れていません。questionnaire_versionとquestionnaire_definitionが未設定ならsubmit_questionnaireは失敗します。liveの新規登録も質問紙未設定時は拒否します。

定義はanswersとdemographicsそれぞれに、項目IDをキーとしたルールを持ちます。現在の汎用検証はinteger/number/string/boolean、required、allowNull、min/max、options、maxLengthに対応します。複数選択配列などが必要なら、質問項目の確定後に検証を拡張します。

統合テストのfixture_itemはSQL検証専用で、本番質問ではありません。テストの定義変更はROLLBACKします。項目・定義を変更する場合は版を更新し、進行中参加者への影響を確認してから適用します。

## 容量・運用・次のSTEP

現時点で固定の送信バイト上限は設定せず、データを間引いたり切り捨てたりしません。max_payload_bytesは予備実験後に管理者が設定できる構造です。これはJSONBのテキスト表現のバイト数で、通信時の圧縮前JSON文字列とは空白などにより差が出ます。超過時は保存エラーを返し、確定済みローカルデータを保持して対応する方針です。研究上のゲーム時間は変更しません。HTTP経路などDB到達前のサイズ・時間制限は別途実測が必要です。

現在は募集人数・終了基準・実際の同意版・質問項目・保存期間と撤回対応・送信容量上限・CAPTCHA方式とレート制限が未確定です。liveへの切替操作は研究者の承認後に行います。同じmigrationを別の空プロジェクトへ適用し、研究者がtestとliveをプロジェクト単位で分離できます。

次のSTEPでは匿名セッション、開発用設定、IndexedDBへの確定データ保存、同じsubmission_idでの再送、RPC受理後のページ遷移を接続します。今回ゲームのHTML・CSS・JavaScriptは編集していません。
