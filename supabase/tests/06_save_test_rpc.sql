-- migration 001/002とtest_support/01適用後、testプロジェクトで実行する。
-- 全変更をROLLBACKする。通常の割当枠を消費しないことも確認する。
begin;
create function pg_temp.expect_test_error(p_sql text, p_state text)
returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise;
  end;
  raise exception 'Expected SQLSTATE %', p_state;
end;
$$;
do $$
declare
  v_id uuid;
  v_code text;
  v_result jsonb;
  v_slots bigint;
begin
  if (select run_mode <> 'test' from experiment_private.experiment_settings where id) then
    raise exception 'Test project required';
  end if;
  select count(*) into v_slots from experiment_private.allocation_slots;
  update experiment_private.experiment_settings set enrollment_open=true,
    consent_version='test-rpc-fixture', experiment_version='test-rpc-fixture',
    app_version='test-rpc-fixture', game_schema_version=2 where id;
  execute 'set local role anon';
  perform pg_temp.expect_test_error($q$select public.enroll_test_participant(true,'test-rpc-fixture','s_c')$q$,'42501');
  execute 'reset role';
  foreach v_code in array array['s_c','t_c','s_uc','t_uc'] loop
    v_id := gen_random_uuid();
    insert into auth.users(id,is_anonymous,created_at,updated_at)
      values(v_id,true,clock_timestamp(),clock_timestamp());
    perform set_config('request.jwt.claims',jsonb_build_object('sub',v_id,'role','authenticated','is_anonymous',true)::text,true);
    execute 'set local role authenticated';
    perform pg_temp.expect_test_error(format('select public.enroll_test_participant(false,''test-rpc-fixture'',%L)',v_code),'22023');
    perform pg_temp.expect_test_error($q$select public.enroll_test_participant(true,'test-rpc-fixture','wrong')$q$,'22023');
    v_result := public.enroll_test_participant(true,'test-rpc-fixture',v_code);
    if v_result->>'condition_code' <> v_code or v_result->>'run_mode' <> 'test' then
      raise exception 'Wrong test assignment';
    end if;
    if public.enroll_test_participant(true,'test-rpc-fixture',v_code) is distinct from v_result then
      raise exception 'Test enrollment retry changed assignment';
    end if;
    perform pg_temp.expect_test_error(format('select public.enroll_test_participant(true,''test-rpc-fixture'',%L)',case when v_code='s_c' then 't_c' else 's_c' end),'22023');
    execute 'reset role';
    if (select allocation_version from public.participants where participant_id=v_id) <> 'test-specified-v1' then
      raise exception 'Test allocation source missing';
    end if;
  end loop;
  if (select count(*) from experiment_private.allocation_slots) <> v_slots then
    raise exception 'Test enrollment consumed block slots';
  end if;
  update experiment_private.experiment_settings set enrollment_open=false where id;
  execute 'set local role authenticated';
  perform pg_temp.expect_test_error($q$select public.enroll_test_participant(true,'test-rpc-fixture','t_uc')$q$,'55000');
  execute 'reset role';
  update experiment_private.experiment_settings set run_mode='live', enrollment_open=true where id;
  execute 'set local role authenticated';
  perform pg_temp.expect_test_error($q$select public.enroll_test_participant(true,'test-rpc-fixture','t_uc')$q$,'55000');
  execute 'reset role';
  raise notice 'PASS: test-only enrollment, all conditions, immutable assignment, zero block-slot use, live/closed rejection';
end;
$$;
rollback;
