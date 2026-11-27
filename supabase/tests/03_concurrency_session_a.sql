-- prepare適用後、SQL Editorの画面Aで実行する。
-- 10秒待機中に、別のSQL Editor画面Bでsession_bを実行する。
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","is_anonymous":true}', true);
select public.enroll_participant(true, 'concurrency-fixture-only');
-- 設定行のロックはCOMMITまで保持される。
select pg_sleep(10);
commit;
