-- 新規・空のtest専用プロジェクトでだけ実行する。
-- このテストだけはCOMMITする。実際の参加者を作成・削除するものではない。
-- 使用後もfixture参加者はtestデータとして残す。自動削除しない。
begin;
do $$
begin
  if (select run_mode <> 'test' from experiment_private.experiment_settings where id)
    or exists (select 1 from public.participants)
    or exists (select 1 from experiment_private.allocation_slots)
    or exists (select 1 from auth.users where id in (
      '00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b1')) then
    raise exception 'Concurrency fixture requires a fresh test project';
  end if;
end;
$$;
insert into auth.users (id, is_anonymous, created_at, updated_at) values
  ('00000000-0000-4000-8000-0000000000a1', true, clock_timestamp(), clock_timestamp()),
  ('00000000-0000-4000-8000-0000000000b1', true, clock_timestamp(), clock_timestamp());
update experiment_private.experiment_settings set
  enrollment_open = true, consent_version = 'concurrency-fixture-only',
  experiment_version = 'concurrency-fixture-only', app_version = 'concurrency-fixture-only',
  game_schema_version = 2 where id;
commit;
