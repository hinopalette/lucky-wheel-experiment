-- SQL Editorのpostgres権限で、2本のmigration適用後に実行する。
-- 実験専用testプロジェクト用。全fixture・設定変更を最後にROLLBACKする。
begin;
create function pg_temp.expect_error(p_sql text, p_state text)
returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlstate = p_state then return; end if;
    raise;
  end;
  raise exception 'Expected SQLSTATE %, but command succeeded: %', p_state, p_sql;
end;
$$;

create function pg_temp.game_fixture(p_code text, p_version integer default 2)
returns jsonb language plpgsql as $$
declare
  v_shake boolean := p_code in ('s_c', 's_uc');
  v_summary jsonb;
  v_start jsonb;
  v_finish jsonb;
begin
  v_summary := jsonb_build_object(
    'condition', case p_code when 's_c' then 'shake_certain' when 't_c' then 'touch_certain'
      when 's_uc' then 'shake_uncertain' when 't_uc' then 'touch_uncertain' end,
    'inputType', case when v_shake then 'shake' else 'touch' end,
    'rewardCertainty', case when p_code in ('s_c', 't_c') then 'certain' else 'uncertain' end,
    'reward', 'Cola', 'gestureCount', 1, 'interactionTimeMs', 0, 'completed', true);
  v_start := jsonb_build_object(
    'timeMs', 0, 'source', 'gesture', 'gestureCount', 1, 'angleDeg', 0,
    'angularVelocityDegPerSec', 540, 'motionLevel', case when v_shake then 6 else null end,
    'sinceLastGestureMs', 0, 'lastGestureTimeMs', 0,
    'lastShakeTimeMs', case when v_shake then 0 else null end,
    'lastTapTimeMs', case when v_shake then null else 0 end,
    'lastMovementTimeMs', case when v_shake then 0 else null end, 'interactionTimeMs', 0);
  v_finish := v_start || '{"timeMs":3000,"source":"finish","angleDeg":244,"angularVelocityDegPerSec":0,"sinceLastGestureMs":3000}'::jsonb;
  if p_version = 2 then
    v_summary := v_summary || '{"firstGestureLatencyMs":200,"cumulativeAngleDeg":244}'::jsonb;
    v_start := v_start || '{"cumulativeAngleDeg":0}'::jsonb;
    v_finish := v_finish || '{"cumulativeAngleDeg":244}'::jsonb;
  end if;
  return jsonb_build_object(
    'schemaVersion', p_version, 'timeOrigin', 'first_valid_gesture', 'nominalStateIntervalMs', 200,
    'units', '{"time":"ms","angle":"deg","angularVelocity":"deg/s","acceleration":"m/s^2","accelerationDifference":"m/s^2","motionLevel":"m/s^2"}'::jsonb,
    'summary', v_summary, 'finishedAtMs', 3000,
    'gestureEvents', '[{"timeMs":0,"gestureCount":1,"angularVelocityBeforeDegPerSec":0,"angularVelocityAfterDegPerSec":540}]'::jsonb,
    'stateSamples', jsonb_build_array(v_start, v_finish),
    'motionSamples', case when v_shake then
      '[{"timeMs":0,"accelerationIncludingGravity":{"x":6,"y":9.81,"z":0},"accelerationDifference":{"x":6,"y":0,"z":0},"motionLevel":6}]'::jsonb
      else '[]'::jsonb end);
end;
$$;

do $$
declare
  v_ids uuid[] := array[]::uuid[];
  v_codes text[] := array[]::text[];
  v_submissions uuid[] := array[]::uuid[];
  v_result jsonb;
  v_payload jsonb;
  v_bad jsonb;
  v_id uuid;
  v_i integer;
  v_received text;
  v_questionnaire_id uuid := gen_random_uuid();
  v_second_questionnaire_id uuid := gen_random_uuid();
  v_client_finish timestamptz := '2026-11-28T01:00:00Z';
  v_client_upload timestamptz := '2026-11-28T01:00:00.100Z';
begin
  if (select run_mode <> 'test' from experiment_private.experiment_settings where id)
    or exists (select 1 from public.participants where run_mode = 'live') then
    raise exception 'Run tests only in a test project';
  end if;
  -- 設定前・未認証アクセスを拒否する。
  execute 'set local role anon';
  perform pg_temp.expect_error('select public.get_my_progress()', '42501');
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', '{}', true);
  perform pg_temp.expect_error('select public.get_my_progress()', '28000');
  execute 'reset role';
  for v_i in 1..17 loop
    v_id := gen_random_uuid();
    v_ids := array_append(v_ids, v_id);
    v_submissions := array_append(v_submissions, gen_random_uuid());
    insert into auth.users (id, is_anonymous, created_at, updated_at)
      values (v_id, true, clock_timestamp(), clock_timestamp());
  end loop;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',v_ids[1],'role','authenticated','is_anonymous',true)::text,true);
  update experiment_private.experiment_settings set enrollment_open = false where id;
  execute 'set local role authenticated';
  perform pg_temp.expect_error($q$select public.enroll_participant(false, 'fixture-consent')$q$, '22023');
  perform pg_temp.expect_error($q$select public.enroll_participant(true, 'fixture-consent')$q$, '55000');
  execute 'reset role';
  update experiment_private.experiment_settings set enrollment_open = true,
    consent_version = 'fixture-consent', experiment_version = 'fixture-experiment',
    app_version = 'fixture-app', game_schema_version = 2,
    questionnaire_version = null, questionnaire_definition = null where id;
  execute 'set local role authenticated';
  perform pg_temp.expect_error($q$select public.enroll_participant(true, 'wrong-version')$q$, '22023');
  for v_i in 1..16 loop
    perform set_config('request.jwt.claims',jsonb_build_object('sub',v_ids[v_i],'role','authenticated','is_anonymous',true)::text,true);
    v_result := public.enroll_participant(true, 'fixture-consent');
    v_codes := array_append(v_codes, v_result->>'condition_code');
    if public.enroll_participant(true, 'fixture-consent') is distinct from v_result then
      raise exception 'Enrollment retry changed progress';
    end if;
  end loop;
  execute 'reset role';
  -- 他のtestデータがあっても、今回作成した参加者について確認する。
  if (select count(*) from public.participants where participant_id = any(v_ids)) <> 16 then
    raise exception 'Duplicate or missing enrollment';
  end if;
  if exists (
    select s.block_no, s.condition_code from experiment_private.allocation_slots s
    where s.block_no in (
      select block_no from experiment_private.allocation_slots where participant_id = any(v_ids)
    ) group by s.block_no, s.condition_code having count(*) <> 2
  ) then raise exception 'Block composition is not two slots per condition'; end if;
  execute 'set local role authenticated';
  perform pg_temp.expect_error('select * from public.participants', '42501');
  perform pg_temp.expect_error('select * from public.game_records', '42501');
  perform pg_temp.expect_error('select * from public.questionnaire_responses', '42501');
  perform pg_temp.expect_error('select * from experiment_private.allocation_slots', '42501');
  perform pg_temp.expect_error('select * from experiment_private.experiment_settings', '42501');
  perform pg_temp.expect_error('update public.participants set condition_code = ''s_c''', '42501');
  perform pg_temp.expect_error('insert into public.participants default values', '42501');
  perform pg_temp.expect_error('delete from public.participants', '42501');
  perform pg_temp.expect_error('insert into public.game_records default values', '42501');
  perform pg_temp.expect_error('update public.game_records set reward = ''Cola''', '42501');
  perform pg_temp.expect_error('delete from public.game_records', '42501');
  perform pg_temp.expect_error('insert into public.questionnaire_responses default values', '42501');
  perform pg_temp.expect_error('update public.questionnaire_responses set answers = ''{}''', '42501');
  perform pg_temp.expect_error('delete from public.questionnaire_responses', '42501');
  for v_i in 1..16 loop
    perform set_config('request.jwt.claims',jsonb_build_object('sub',v_ids[v_i],'role','authenticated','is_anonymous',true)::text,true);
    v_payload := pg_temp.game_fixture(v_codes[v_i]);
    if v_i = 1 then
      perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',v_submissions[v_i],v_payload,v_client_finish,v_client_upload),'55000');
    end if;
    v_result := public.begin_game();
    if v_result->'may_start' <> 'true'::jsonb then raise exception 'First start denied'; end if;
    if public.begin_game()->'may_start' <> 'false'::jsonb then raise exception 'Second start allowed'; end if;
    if public.get_my_progress()->>'participant_id' <> v_ids[v_i]::text then raise exception 'Wrong identity'; end if;
    if v_i = 1 then
      v_bad := jsonb_set(v_payload, '{summary,rewardCertainty}', '"wrong"');
      perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',v_submissions[v_i],v_bad,v_client_finish,v_client_upload),'22023');
      v_bad := v_payload #- '{summary,cumulativeAngleDeg}';
      perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',v_submissions[v_i],v_bad,v_client_finish,v_client_upload),'22023');
      v_bad := jsonb_set(v_payload, '{summary,gestureCount}', '2');
      perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',v_submissions[v_i],v_bad,v_client_finish,v_client_upload),'22023');
      if public.get_my_progress()->>'experiment_status' <> 'game_started' then raise exception 'Failed save advanced state'; end if;
    elsif v_i = 2 then
      -- 他者のsubmission_id衝突でも、他者の保存結果を返さない。
      perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',v_submissions[1],v_payload,v_client_finish,v_client_upload),'23505');
      if public.get_my_progress()->>'experiment_status' <> 'game_started' then raise exception 'Collision advanced state'; end if;
    end if;
    v_result := public.submit_game(v_submissions[v_i],v_payload,'fixture-app',v_client_finish,v_client_upload);
    v_received := v_result->>'received_at';
    v_result := public.submit_game(v_submissions[v_i],v_payload,'fixture-app',v_client_finish,v_client_upload);
    if v_result->'already_saved' <> 'true'::jsonb or v_result->>'received_at' <> v_received then
      raise exception 'Game retry is not idempotent';
    end if;
    perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',gen_random_uuid(),v_payload,v_client_finish,v_client_upload),'23505');
  end loop;
  -- 未設定質問紙を拒否。仮の本番質問項目は作らない。
  perform pg_temp.expect_error(format('select public.submit_questionnaire(%L,''fixture-q'',''{}'',''{}'',%L)',gen_random_uuid(),v_client_finish),'55000');
  execute 'reset role';
  update experiment_private.experiment_settings set questionnaire_version = 'fixture-q',
    questionnaire_definition = '{"answers":{"fixture_item":{"type":"integer","required":true,"min":1,"max":9}},"demographics":{}}' where id;
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_ids[1],'role','authenticated','is_anonymous',true)::text,true);
  perform pg_temp.expect_error(format('select public.record_debrief_display(%L)',v_client_finish),'55000');
  perform public.record_questionnaire_display(v_client_upload, v_client_upload + interval '1 second', 1100);
  perform public.record_questionnaire_display(v_client_upload + interval '5 seconds', v_client_upload + interval '6 seconds', 6100);
  perform pg_temp.expect_error(format('select public.submit_questionnaire(%L,''fixture-q'',''{"fixture_item":10}'',''{}'',%L)',v_questionnaire_id,v_client_finish),'22023');
  perform pg_temp.expect_error(format('select public.submit_questionnaire(%L,''fixture-q'',''{}'',''{}'',%L)',v_questionnaire_id,v_client_finish),'22023');
  if public.get_my_progress()->>'experiment_status' <> 'game_saved' then raise exception 'Invalid questionnaire completed experiment'; end if;
  v_result := public.submit_questionnaire(v_questionnaire_id,'fixture-q','{"fixture_item":4}','{}',v_client_finish);
  if v_result->'completed' <> 'true'::jsonb then raise exception 'Questionnaire did not complete experiment'; end if;
  if public.submit_questionnaire(v_questionnaire_id,'fixture-q','{"fixture_item":4}','{}',v_client_finish)->'already_saved' <> 'true'::jsonb then
    raise exception 'Questionnaire retry failed';
  end if;
  perform pg_temp.expect_error(format('select public.submit_questionnaire(%L,''fixture-q'',''{"fixture_item":5}'',''{}'',%L)',v_questionnaire_id,v_client_finish),'23505');
  perform public.record_debrief_display(v_client_finish);
  perform public.record_debrief_display(v_client_finish + interval '1 second');
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_ids[2],'role','authenticated','is_anonymous',true)::text,true);
  perform pg_temp.expect_error(format('select public.submit_questionnaire(%L,''fixture-q'',''{"fixture_item":4}'',''{}'',%L)',v_questionnaire_id,v_client_finish),'23505');
  if public.get_my_progress()->>'experiment_status' <> 'game_saved' then raise exception 'Conflicting questionnaire advanced state'; end if;
  perform public.submit_questionnaire(v_second_questionnaire_id,'fixture-q','{"fixture_item":4}','{}',v_client_finish);
  execute 'reset role';
  if (select count(*) from public.game_records where participant_id = any(v_ids)) <> 16
    or (select count(*) from public.questionnaire_responses where participant_id = any(v_ids)) <> 2 then
    raise exception 'Duplicate saved rows';
  end if;
  if exists (select 1 from public.participants where participant_id = any(v_ids[1:2])
    and (completed_at is null or completed_at <> questionnaire_completed_at or experiment_status <> 'completed')) then
    raise exception 'Questionnaire and completion are inconsistent';
  end if;
  if (select game_to_questionnaire_ms from public.participants where participant_id = v_ids[1]) <> 1100 then
    raise exception 'Display timing was overwritten';
  end if;
  perform pg_temp.expect_error(format('update public.game_records set reward=''Cola'' where participant_id=%L',v_ids[1]),'55000');
  perform pg_temp.expect_error(format('delete from public.questionnaire_responses where participant_id=%L',v_ids[1]),'55000');
  perform pg_temp.expect_error(format('update public.participants set consent_version=''changed'' where participant_id=%L',v_ids[1]),'55000');
  if exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where (n.nspname = 'public' and c.relname in ('participants','game_records','questionnaire_responses')
      or n.nspname = 'experiment_private' and c.relname in ('experiment_settings','allocation_slots'))
      and not c.relrowsecurity) then raise exception 'RLS is missing'; end if;
  -- 現行schemaVersion 1のテスト互換と、容量制限を確認する。
  update experiment_private.experiment_settings set game_schema_version = 1,
    max_payload_bytes = 1 where id;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_ids[17],'role','authenticated','is_anonymous',true)::text,true);
  execute 'set local role authenticated';
  v_result := public.enroll_participant(true, 'fixture-consent');
  v_payload := pg_temp.game_fixture(v_result->>'condition_code', 1);
  perform public.begin_game();
  perform pg_temp.expect_error(format('select public.submit_game(%L,%L,''fixture-app'',%L,%L)',v_submissions[17],v_payload,v_client_finish,v_client_upload),'22023');
  execute 'reset role';
  update experiment_private.experiment_settings set max_payload_bytes = null where id;
  execute 'set local role authenticated';
  perform public.submit_game(v_submissions[17],v_payload,'fixture-app',v_client_finish,v_client_upload);
  execute 'reset role';
  if exists (select 1 from public.game_records where participant_id = v_ids[17]
    and (first_gesture_latency_ms is not null or cumulative_angle_deg is not null)) then
    raise exception 'Schema 1 metrics were fabricated';
  end if;
  -- JWTのis_anonymous申告だけではなくAuthの実体も確認する。
  v_id := gen_random_uuid();
  insert into auth.users(id,is_anonymous,created_at,updated_at)
    values(v_id,false,clock_timestamp(),clock_timestamp());
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_id,'role','authenticated','is_anonymous',true)::text,true);
  execute 'set local role authenticated';
  perform pg_temp.expect_error('select public.get_my_progress()', '28000');
  execute 'reset role';
  raise notice 'PASS: permissions, enrollment/block balance, one-shot start, 4-condition saves, retry/conflicts, timings, questionnaire atomic completion, immutability';
end;
$$;
rollback;
