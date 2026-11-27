-- test_support/03適用後、テスト専用SQL Editorのpostgresで実行する。
-- 途中のブロックはfixtureで埋めてから、新しい8枠の均等性を調べる。
-- すべてROLLBACKし、既存参加者・枠・設定を元のまま残す。
begin;
create function pg_temp.expect_flow_error(p_sql text, p_state text)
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
  v_ids uuid[] := array[]::uuid[];
  v_result jsonb;
  v_before bigint;
  v_free integer;
  v_i integer;
begin
  if (select run_mode <> 'test' from experiment_private.experiment_settings where id) then
    raise exception 'Test project required';
  end if;
  update experiment_private.experiment_settings set enrollment_open=true,
    consent_version='flow-fixture', experiment_version='flow-fixture',
    app_version='flow-fixture', game_schema_version=2 where id;
  execute 'set local role anon';
  perform pg_temp.expect_flow_error('select public.get_flow_test_progress()','42501');
  perform pg_temp.expect_flow_error($q$select public.enroll_flow_test_participant(true,'flow-fixture')$q$,'42501');
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims','{}',true);
  perform pg_temp.expect_flow_error('select public.get_flow_test_progress()','28000');
  execute 'reset role';
  select count(*) into v_free from experiment_private.allocation_slots
    where run_mode='test' and participant_id is null;
  for v_i in 1..(v_free + 8) loop
    v_id := gen_random_uuid();
    insert into auth.users(id,is_anonymous,created_at,updated_at)
      values(v_id,true,clock_timestamp(),clock_timestamp());
    perform set_config('request.jwt.claims',jsonb_build_object('sub',v_id,'role','authenticated')::text,true);
    select count(*) into v_before from experiment_private.allocation_slots where participant_id is not null;
    execute 'set local role authenticated';
    if public.get_flow_test_progress() <> '{"registered":false}'::jsonb then
      raise exception 'A new user was already enrolled';
    end if;
    perform pg_temp.expect_flow_error($q$select public.enroll_flow_test_participant(false,'flow-fixture')$q$,'22023');
    perform pg_temp.expect_flow_error($q$select public.enroll_flow_test_participant(true,'wrong-version')$q$,'22023');
    v_result := public.enroll_flow_test_participant(true,'flow-fixture');
    if public.enroll_flow_test_participant(true,'flow-fixture') <> v_result
      or public.get_flow_test_progress() <> v_result then
      raise exception 'Retry changed progress';
    end if;
    execute 'reset role';
    if (select count(*) from experiment_private.allocation_slots where participant_id is not null) <> v_before + 1
      or (select count(*) from experiment_private.allocation_slots where participant_id=v_id) <> 1 then
      raise exception 'Retry consumed multiple slots';
    end if;
    if v_i > v_free then v_ids := array_append(v_ids,v_id); end if;
  end loop;
  if (select count(distinct condition_code) from public.participants where participant_id=any(v_ids)) <> 4
    or exists (select 1 from public.participants where participant_id=any(v_ids)
      group by condition_code having count(*) <> 2)
    or (select count(distinct block_no) from experiment_private.allocation_slots where participant_id=any(v_ids)) <> 1 then
    raise exception 'The complete 8-person block is unbalanced';
  end if;
  -- 開始後の再登録で状態を戻さず、割当枠も再利用しない。
  execute 'set local role authenticated';
  if (public.begin_game()->>'may_start')::boolean is distinct from true
    or (public.begin_game()->>'may_start')::boolean is distinct from false
    or public.enroll_flow_test_participant(true,'flow-fixture')->>'experiment_status' <> 'game_started' then
    raise exception 'A started game was restarted';
  end if;
  execute 'reset role';
  -- 元の条件指定テストで作ったIDをランダム割当フローに混ぜない。
  v_id := gen_random_uuid();
  insert into auth.users(id,is_anonymous,created_at,updated_at)
    values(v_id,true,clock_timestamp(),clock_timestamp());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_id,'role','authenticated')::text,true);
  execute 'set local role authenticated';
  perform public.enroll_test_participant(true,'flow-fixture','t_c');
  perform pg_temp.expect_flow_error('select public.get_flow_test_progress()','22023');
  perform pg_temp.expect_flow_error($q$select public.enroll_flow_test_participant(true,'flow-fixture')$q$,'22023');
  execute 'reset role';
  -- 募集停止は新規登録を拒否する。既存参加者の進捗取得は継続可能。
  v_id := gen_random_uuid();
  insert into auth.users(id,is_anonymous,created_at,updated_at)
    values(v_id,true,clock_timestamp(),clock_timestamp());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_id,'role','authenticated')::text,true);
  update experiment_private.experiment_settings set enrollment_open=false where id;
  execute 'set local role authenticated';
  perform pg_temp.expect_flow_error($q$select public.enroll_flow_test_participant(true,'flow-fixture')$q$,'55000');
  execute 'reset role';
  update experiment_private.experiment_settings set run_mode='live', enrollment_open=true where id;
  execute 'set local role authenticated';
  perform pg_temp.expect_flow_error('select public.get_flow_test_progress()','55000');
  perform pg_temp.expect_flow_error($q$select public.enroll_flow_test_participant(true,'flow-fixture')$q$,'55000');
  execute 'reset role';
  raise notice 'PASS: random flow, 8-person balance, one slot per user, fixed progress, test-only gates, authentication';
end;
$$;
rollback;
