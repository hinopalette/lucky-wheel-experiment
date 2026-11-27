-- Aの10秒待機中に、別画面で実行する。AのCOMMITまで待機し、その後別枠を得る。
begin;
set local role authenticated;
select set_config('request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","is_anonymous":true}', true);
select public.enroll_participant(true, 'concurrency-fixture-only');
commit;
