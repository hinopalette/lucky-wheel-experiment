-- 01のテスト専用RPC適用後に実行する。liveへの切替は行わない。
begin;
do $$
begin
  if (select run_mode from experiment_private.experiment_settings where id) <> 'test' then
    raise exception 'Only a test project may be configured';
  end if;
end;
$$;
update experiment_private.experiment_settings set
  consent_version = 'step4-save-test-v1',
  experiment_version = 'step4-save-test-v1',
  app_version = 'step4-save-test-v1',
  game_schema_version = 2,
  enrollment_open = true
where id;
commit;
select run_mode,enrollment_open,consent_version,app_version,game_schema_version
from experiment_private.experiment_settings where id;
