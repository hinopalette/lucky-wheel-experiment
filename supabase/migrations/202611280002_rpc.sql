begin;

-- auth.uid()はPostgRESTが検証したJWTに基づく。呼出側の参加者ID引数は設けない。
create function experiment_private.current_participant_id()
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := auth.uid();
begin
  if v_id is null or not exists (
    select 1 from auth.users where id = v_id and is_anonymous is true
  ) then
    raise exception 'Anonymous authentication required' using errcode = '28000';
  end if;
  return v_id;
end;
$$;

create function experiment_private.nonnegative_number(p_value jsonb)
returns double precision language plpgsql immutable set search_path = '' as $$
declare v_number double precision;
begin
  if jsonb_typeof(p_value) is distinct from 'number' then
    raise exception 'Finite nonnegative JSON number required' using errcode = '22023';
  end if;
  v_number := p_value::text::double precision;
  if not (v_number >= 0 and v_number < 'Infinity'::double precision) then
    raise exception 'Finite nonnegative JSON number required' using errcode = '22023';
  end if;
  return v_number;
end;
$$;

create function public.get_my_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_p public.participants%rowtype;
begin
  select * into v_p from public.participants where participant_id = v_id;
  if not found then
    return jsonb_build_object('registered', false);
  end if;
  return jsonb_build_object(
    'registered', true, 'participant_id', v_p.participant_id,
    'condition_code', v_p.condition_code, 'input_type', v_p.input_type,
    'reward_certainty', v_p.reward_certainty, 'experiment_status', v_p.experiment_status,
    'run_mode', v_p.run_mode, 'app_version', v_p.app_version,
    'game_schema_version', v_p.game_schema_version,
    'game_started_at', v_p.game_started_at, 'game_completed_at', v_p.game_completed_at,
    'completed_at', v_p.completed_at,
    'next_page', case v_p.experiment_status
      when 'assigned' then 'game'
      when 'game_started' then 'retry_saved_data_or_interrupted'
      when 'game_saved' then 'questionnaire'
      when 'completed' then 'complete' end
  );
end;
$$;

create function public.enroll_participant(p_consent_given boolean, p_consent_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_s experiment_private.experiment_settings%rowtype;
  v_slot experiment_private.allocation_slots%rowtype;
  v_block integer;
  v_now timestamptz;
begin
  if p_consent_given is distinct from true then
    raise exception 'Consent required' using errcode = '22023';
  end if;
  -- 全登録はこの単一設定行で直列化する。待機後の命令で最新状態を再確認する。
  select * into strict v_s from experiment_private.experiment_settings where id for update;
  if exists (select 1 from public.participants where participant_id = v_id) then
    if not exists (select 1 from public.participants
      where participant_id = v_id and consent_version = p_consent_version) then
      raise exception 'Consent version differs from existing enrollment' using errcode = '22023';
    end if;
    return public.get_my_progress();
  end if;
  if not v_s.enrollment_open then
    raise exception 'Enrollment is closed' using errcode = '55000';
  end if;
  if v_s.consent_version is null or p_consent_version is distinct from v_s.consent_version
    or coalesce(length(v_s.experiment_version), 0) = 0
    or coalesce(length(v_s.app_version), 0) = 0 then
    raise exception 'Enrollment versions are not configured or do not match' using errcode = '22023';
  end if;
  if v_s.run_mode = 'live' and
    (v_s.questionnaire_version is null or v_s.questionnaire_definition is null) then
    raise exception 'Live questionnaire is not configured' using errcode = '55000';
  end if;
  select * into v_slot from experiment_private.allocation_slots
    where run_mode = v_s.run_mode and participant_id is null
    order by block_no, slot_no limit 1 for update;
  if not found then
    select coalesce(max(block_no), 0) + 1 into v_block
      from experiment_private.allocation_slots where run_mode = v_s.run_mode;
    insert into experiment_private.allocation_slots (run_mode, block_no, slot_no, condition_code)
      select v_s.run_mode, v_block, row_number() over (order by random()), code
      from unnest(array['s_c', 's_c', 't_c', 't_c', 's_uc', 's_uc', 't_uc', 't_uc']) as codes(code);
    select * into strict v_slot from experiment_private.allocation_slots
      where run_mode = v_s.run_mode and block_no = v_block and slot_no = 1 for update;
  end if;
  v_now := clock_timestamp();
  insert into public.participants (
    participant_id, condition_code, input_type, reward_certainty,
    consent_given, consent_at, consent_version, run_mode, experiment_version,
    app_version, game_schema_version, allocation_version, assigned_at, last_seen_at
  ) values (
    v_id, v_slot.condition_code,
    case when v_slot.condition_code in ('s_c', 's_uc') then 'shake' else 'touch' end,
    case when v_slot.condition_code in ('s_c', 't_c') then 'certain' else 'uncertain' end,
    true, v_now, p_consent_version, v_s.run_mode, v_s.experiment_version,
    v_s.app_version, v_s.game_schema_version, v_s.allocation_version, v_now, v_now
  );
  update experiment_private.allocation_slots set participant_id = v_id, assigned_at = v_now
    where slot_id = v_slot.slot_id;
  return public.get_my_progress();
end;
$$;

-- 最初の呼出だけmay_start=true。通信結果が不明な再試行も再開始許可を発行しない。
create function public.begin_game()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_p public.participants%rowtype;
  v_now timestamptz;
begin
  select * into v_p from public.participants where participant_id = v_id for update;
  if not found then
    raise exception 'Enrollment required' using errcode = '55000';
  end if;
  if v_p.experiment_status <> 'assigned' then
    return public.get_my_progress() || jsonb_build_object('may_start', false);
  end if;
  v_now := clock_timestamp();
  update public.participants set experiment_status = 'game_started',
    game_started_at = v_now, last_seen_at = v_now where participant_id = v_id;
  return public.get_my_progress() || jsonb_build_object('may_start', true);
end;
$$;

-- JSONBの元のキー名を保持する。配列の間引き、丸め、切り捨ては行わない。
create function public.submit_game(
  p_submission_id uuid, p_raw_data jsonb, p_app_version text,
  p_client_game_completed_at timestamptz, p_client_upload_started_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_p public.participants%rowtype;
  v_existing public.game_records%rowtype;
  v_summary jsonb;
  v_sample jsonb;
  v_schema integer;
  v_count integer;
  v_duration double precision;
  v_finished double precision;
  v_latency double precision;
  v_cumulative double precision;
  v_previous double precision := -1;
  v_time double precision;
  v_last_gesture double precision := 0;
  v_index integer := 0;
  v_limit bigint;
  v_now timestamptz;
  v_condition_id text;
begin
  select * into v_p from public.participants where participant_id = v_id for update;
  if not found then
    raise exception 'Enrollment required' using errcode = '55000';
  end if;
  if p_submission_id is null or p_raw_data is null or p_app_version is null
    or p_client_game_completed_at is null or not isfinite(p_client_game_completed_at)
    or p_client_upload_started_at is null or not isfinite(p_client_upload_started_at) then
    raise exception 'Submission and client timestamps required' using errcode = '22023';
  end if;
  select * into v_existing from public.game_records where participant_id = v_id;
  if found then
    if v_existing.submission_id = p_submission_id and v_existing.raw_data = p_raw_data
      and v_existing.app_version = p_app_version
      and v_existing.client_game_completed_at = p_client_game_completed_at
      and v_existing.client_upload_started_at = p_client_upload_started_at then
      return jsonb_build_object('saved', true, 'already_saved', true,
        'submission_id', v_existing.submission_id, 'received_at', v_existing.received_at);
    end if;
    raise exception 'A different finalized game already exists' using errcode = '23505';
  end if;
  if v_p.experiment_status <> 'game_started' then
    raise exception 'Game has not been started' using errcode = '55000';
  end if;
  if p_app_version is distinct from v_p.app_version then
    raise exception 'App version mismatch' using errcode = '22023';
  end if;
  select max_payload_bytes into strict v_limit from experiment_private.experiment_settings where id;
  if v_limit is not null and octet_length(p_raw_data::text) > v_limit then
    raise exception 'Configured payload byte limit exceeded; keep local data' using errcode = '22023';
  end if;
  if jsonb_typeof(p_raw_data) is distinct from 'object'
    or jsonb_typeof(p_raw_data->'summary') is distinct from 'object'
    or p_raw_data->'schemaVersion' not in ('1'::jsonb, '2'::jsonb)
    or p_raw_data->'schemaVersion' is null
    or p_raw_data->>'timeOrigin' is distinct from 'first_valid_gesture'
    or p_raw_data->'nominalStateIntervalMs' is distinct from '200'::jsonb
    or p_raw_data->'units' is distinct from
      '{"time":"ms","angle":"deg","angularVelocity":"deg/s","acceleration":"m/s^2","accelerationDifference":"m/s^2","motionLevel":"m/s^2"}'::jsonb
    or jsonb_typeof(p_raw_data->'gestureEvents') is distinct from 'array'
    or jsonb_typeof(p_raw_data->'stateSamples') is distinct from 'array'
    or jsonb_typeof(p_raw_data->'motionSamples') is distinct from 'array' then
    raise exception 'Invalid game document format' using errcode = '22023';
  end if;
  v_schema := (p_raw_data->>'schemaVersion')::integer;
  if v_schema <> v_p.game_schema_version then
    raise exception 'Game schema version mismatch' using errcode = '22023';
  end if;
  v_summary := p_raw_data->'summary';
  v_condition_id := case v_p.condition_code
    when 's_c' then 'shake_certain' when 't_c' then 'touch_certain'
    when 's_uc' then 'shake_uncertain' when 't_uc' then 'touch_uncertain' end;
  if v_summary->>'condition' is distinct from v_condition_id
    or v_summary->>'inputType' is distinct from v_p.input_type
    or v_summary->>'rewardCertainty' is distinct from v_p.reward_certainty
    or v_summary->>'reward' is distinct from 'Cola'
    or v_summary->'completed' is distinct from 'true'::jsonb then
    raise exception 'Game does not match the assigned condition' using errcode = '22023';
  end if;
  v_count := experiment_private.nonnegative_number(v_summary->'gestureCount')::integer;
  if v_summary->'gestureCount' <> to_jsonb(v_count) or v_count < 1
    or jsonb_array_length(p_raw_data->'gestureEvents') <> v_count then
    raise exception 'Gesture count mismatch' using errcode = '22023';
  end if;
  v_duration := experiment_private.nonnegative_number(v_summary->'interactionTimeMs');
  v_finished := experiment_private.nonnegative_number(p_raw_data->'finishedAtMs');
  if v_finished < v_duration then
    raise exception 'Invalid finish time' using errcode = '22023';
  end if;
  if v_schema = 2 then
    v_latency := experiment_private.nonnegative_number(v_summary->'firstGestureLatencyMs');
    v_cumulative := experiment_private.nonnegative_number(v_summary->'cumulativeAngleDeg');
  end if;
  -- 操作の順番・カウント・集計値を照合する。時刻そのものは丸めない。
  for v_sample in select value from jsonb_array_elements(p_raw_data->'gestureEvents') loop
    v_index := v_index + 1;
    v_time := experiment_private.nonnegative_number(v_sample->'timeMs');
    if v_time < v_previous or v_time > v_finished
      or (v_index = 1 and v_time <> 0)
      or v_sample->'gestureCount' is distinct from to_jsonb(v_index) then
      raise exception 'Invalid gesture sequence' using errcode = '22023';
    end if;
    perform experiment_private.nonnegative_number(v_sample->'angularVelocityBeforeDegPerSec');
    perform experiment_private.nonnegative_number(v_sample->'angularVelocityAfterDegPerSec');
    v_previous := v_time;
    v_last_gesture := v_time;
  end loop;
  if v_last_gesture <> v_duration then
    raise exception 'Interaction time differs from the last gesture' using errcode = '22023';
  end if;
  if jsonb_array_length(p_raw_data->'stateSamples') < 2 then
    raise exception 'State samples required' using errcode = '22023';
  end if;
  v_previous := -1;
  for v_sample in select value from jsonb_array_elements(p_raw_data->'stateSamples') loop
    v_time := experiment_private.nonnegative_number(v_sample->'timeMs');
    if v_time < v_previous or v_time > v_finished
      or coalesce(v_sample->>'source', '') not in ('gesture', 'interval', 'finish') then
      raise exception 'Invalid state sequence' using errcode = '22023';
    end if;
    perform experiment_private.nonnegative_number(v_sample->'angleDeg');
    perform experiment_private.nonnegative_number(v_sample->'angularVelocityDegPerSec');
    perform experiment_private.nonnegative_number(v_sample->'gestureCount');
    perform experiment_private.nonnegative_number(v_sample->'sinceLastGestureMs');
    perform experiment_private.nonnegative_number(v_sample->'lastGestureTimeMs');
    perform experiment_private.nonnegative_number(v_sample->'interactionTimeMs');
    if v_p.input_type = 'shake' then
      perform experiment_private.nonnegative_number(v_sample->'motionLevel');
      perform experiment_private.nonnegative_number(v_sample->'lastShakeTimeMs');
      perform experiment_private.nonnegative_number(v_sample->'lastMovementTimeMs');
      if v_sample->'lastTapTimeMs' is distinct from 'null'::jsonb then
        raise exception 'Unexpected Touch timestamp' using errcode = '22023';
      end if;
    else
      perform experiment_private.nonnegative_number(v_sample->'lastTapTimeMs');
      if v_sample->'motionLevel' is distinct from 'null'::jsonb
        or v_sample->'lastShakeTimeMs' is distinct from 'null'::jsonb
        or v_sample->'lastMovementTimeMs' is distinct from 'null'::jsonb then
        raise exception 'Unexpected motion data for Touch' using errcode = '22023';
      end if;
    end if;
    if v_schema = 2 then
      perform experiment_private.nonnegative_number(v_sample->'cumulativeAngleDeg');
    end if;
    v_previous := v_time;
  end loop;
  v_sample := p_raw_data->'stateSamples'->-1;
  if v_sample->>'source' is distinct from 'finish'
    or v_previous <> v_finished
    or v_sample->'gestureCount' is distinct from to_jsonb(v_count)
    or experiment_private.nonnegative_number(v_sample->'interactionTimeMs') <> v_duration
    or (v_schema = 2 and experiment_private.nonnegative_number(v_sample->'cumulativeAngleDeg') <> v_cumulative) then
    raise exception 'Final state differs from summary' using errcode = '22023';
  end if;
  if v_p.input_type = 'touch' and jsonb_array_length(p_raw_data->'motionSamples') <> 0 then
    raise exception 'Touch must not contain sensor samples' using errcode = '22023';
  end if;
  if v_p.input_type = 'shake' and jsonb_array_length(p_raw_data->'motionSamples') = 0 then
    raise exception 'Shake sensor samples required' using errcode = '22023';
  end if;
  v_previous := -1;
  for v_sample in select value from jsonb_array_elements(p_raw_data->'motionSamples') loop
    v_time := experiment_private.nonnegative_number(v_sample->'timeMs');
    if v_time < v_previous or v_time > v_finished then
      raise exception 'Invalid motion sequence' using errcode = '22023';
    end if;
    perform experiment_private.nonnegative_number(v_sample->'motionLevel');
    if jsonb_typeof(v_sample#>'{accelerationIncludingGravity,x}') is distinct from 'number'
      or jsonb_typeof(v_sample#>'{accelerationIncludingGravity,y}') is distinct from 'number'
      or jsonb_typeof(v_sample#>'{accelerationIncludingGravity,z}') is distinct from 'number'
      or jsonb_typeof(v_sample#>'{accelerationDifference,x}') is distinct from 'number'
      or jsonb_typeof(v_sample#>'{accelerationDifference,y}') is distinct from 'number'
      or jsonb_typeof(v_sample#>'{accelerationDifference,z}') is distinct from 'number' then
      raise exception 'Three numeric axes required' using errcode = '22023';
    end if;
    v_previous := v_time;
  end loop;
  v_now := clock_timestamp();
  insert into public.game_records (
    submission_id, participant_id, condition_code, condition_id, input_type, reward_certainty,
    reward, gesture_count, interaction_time_ms, finished_at_ms, first_gesture_latency_ms,
    cumulative_angle_deg, completed, raw_data, data_schema_version, app_version,
    client_game_completed_at, client_upload_started_at, received_at, payload_hash
  ) values (
    p_submission_id, v_id, v_p.condition_code, v_condition_id, v_p.input_type, v_p.reward_certainty,
    'Cola', v_count, v_duration, v_finished, v_latency, v_cumulative, true, p_raw_data,
    v_schema, p_app_version, p_client_game_completed_at, p_client_upload_started_at, v_now,
    encode(sha256(convert_to(p_raw_data::text, 'UTF8')), 'hex')
  );
  update public.participants set experiment_status = 'game_saved',
    game_completed_at = v_now, last_seen_at = v_now where participant_id = v_id;
  return jsonb_build_object('saved', true, 'already_saved', false,
    'submission_id', p_submission_id, 'received_at', v_now);
end;
$$;

-- 保存成功時刻は最初の送信では分からないため、後続の別RPCで一度だけ記録する。
create function public.record_questionnaire_display(
  p_client_game_saved_at timestamptz, p_client_questionnaire_shown_at timestamptz,
  p_game_to_questionnaire_ms double precision
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_p public.participants%rowtype;
  v_now timestamptz := clock_timestamp();
begin
  select * into v_p from public.participants where participant_id = v_id for update;
  if not found or v_p.experiment_status not in ('game_saved', 'completed') then
    raise exception 'Saved game required' using errcode = '55000';
  end if;
  if p_client_game_saved_at is null or not isfinite(p_client_game_saved_at)
    or p_client_questionnaire_shown_at is null or not isfinite(p_client_questionnaire_shown_at)
    or p_game_to_questionnaire_ms is null
    or not (p_game_to_questionnaire_ms >= 0 and p_game_to_questionnaire_ms < 'Infinity'::double precision) then
    raise exception 'Valid client timing required' using errcode = '22023';
  end if;
  if v_p.questionnaire_display_received_at is null then
    update public.participants set client_game_saved_at = p_client_game_saved_at,
      client_questionnaire_shown_at = p_client_questionnaire_shown_at,
      game_to_questionnaire_ms = p_game_to_questionnaire_ms,
      questionnaire_display_received_at = v_now, last_seen_at = v_now
      where participant_id = v_id;
  end if;
  return jsonb_build_object('recorded', true);
end;
$$;

-- 質問定義は管理者だけが設定する。未設定の間、回答提出を受け付けない。
-- 対応する回答型はinteger/number/string/boolean。新しい型は項目確定後に拡張する。
create function experiment_private.validate_answers(p_values jsonb, p_definition jsonb)
returns void language plpgsql set search_path = '' as $$
declare v_key text; v_rule jsonb; v_value jsonb; v_type text;
begin
  if jsonb_typeof(p_values) is distinct from 'object'
    or jsonb_typeof(p_definition) is distinct from 'object' then
    raise exception 'Questionnaire definition and object answers required' using errcode = '22023';
  end if;
  for v_key in select jsonb_object_keys(p_values) loop
    if not (p_definition ? v_key) then
      raise exception 'Unknown questionnaire item' using errcode = '22023';
    end if;
  end loop;
  for v_key, v_rule in select key, value from jsonb_each(p_definition) loop
    v_value := p_values->v_key;
    if v_value is null then
      if coalesce((v_rule->>'required')::boolean, false) then
        raise exception 'Required questionnaire item missing' using errcode = '22023';
      end if;
      continue;
    end if;
    if v_value = 'null'::jsonb and coalesce((v_rule->>'allowNull')::boolean, false) then
      continue;
    end if;
    v_type := v_rule->>'type';
    if v_type = 'integer' then
      if jsonb_typeof(v_value) is distinct from 'number' then
        raise exception 'Integer answer required' using errcode = '22023';
      end if;
      if (v_value::text)::numeric <> trunc((v_value::text)::numeric) then
        raise exception 'Integer answer required' using errcode = '22023';
      end if;
    elsif v_type in ('number', 'string', 'boolean') then
      if jsonb_typeof(v_value) is distinct from v_type then
        raise exception 'Answer type mismatch' using errcode = '22023';
      end if;
    else
      raise exception 'Unsupported questionnaire definition' using errcode = '22023';
    end if;
    if v_rule ? 'options' and not (v_rule->'options' @> jsonb_build_array(v_value)) then
      raise exception 'Answer outside allowed choices' using errcode = '22023';
    end if;
    if v_type in ('integer', 'number') then
      if (v_rule ? 'min' and v_value::text::numeric < (v_rule->>'min')::numeric)
        or (v_rule ? 'max' and v_value::text::numeric > (v_rule->>'max')::numeric) then
        raise exception 'Answer outside allowed range' using errcode = '22023';
      end if;
    elsif v_type = 'string' and v_rule ? 'maxLength' then
      if length(p_values->>v_key) > (v_rule->>'maxLength')::integer then
        raise exception 'Answer exceeds configured length' using errcode = '22023';
      end if;
    end if;
  end loop;
end;
$$;

create function public.submit_questionnaire(
  p_submission_id uuid, p_questionnaire_version text, p_answers jsonb,
  p_demographics jsonb, p_client_submitted_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_p public.participants%rowtype;
  v_s experiment_private.experiment_settings%rowtype;
  v_existing public.questionnaire_responses%rowtype;
  v_now timestamptz;
begin
  select * into v_p from public.participants where participant_id = v_id for update;
  if not found then
    raise exception 'Enrollment required' using errcode = '55000';
  end if;
  if p_submission_id is null or p_client_submitted_at is null or not isfinite(p_client_submitted_at) then
    raise exception 'Submission and client timestamp required' using errcode = '22023';
  end if;
  select * into v_existing from public.questionnaire_responses where participant_id = v_id;
  if found then
    if v_existing.submission_id = p_submission_id
      and v_existing.questionnaire_version = p_questionnaire_version
      and v_existing.answers = p_answers and v_existing.demographics = p_demographics
      and v_existing.client_submitted_at = p_client_submitted_at then
      return jsonb_build_object('saved', true, 'already_saved', true, 'completed', true,
        'submitted_at', v_existing.submitted_at);
    end if;
    raise exception 'A different finalized questionnaire already exists' using errcode = '23505';
  end if;
  if v_p.experiment_status <> 'game_saved' then
    raise exception 'Saved game required' using errcode = '55000';
  end if;
  select * into strict v_s from experiment_private.experiment_settings where id;
  if v_s.questionnaire_version is null or p_questionnaire_version is distinct from v_s.questionnaire_version
    or v_s.questionnaire_definition is null then
    raise exception 'Questionnaire is not configured or version differs' using errcode = '55000';
  end if;
  perform experiment_private.validate_answers(p_answers, v_s.questionnaire_definition->'answers');
  perform experiment_private.validate_answers(p_demographics, v_s.questionnaire_definition->'demographics');
  v_now := clock_timestamp();
  insert into public.questionnaire_responses (
    submission_id, participant_id, questionnaire_version, answers, demographics,
    client_submitted_at, submitted_at, payload_hash
  ) values (
    p_submission_id, v_id, p_questionnaire_version, p_answers, p_demographics,
    p_client_submitted_at, v_now,
    encode(sha256(convert_to(jsonb_build_object('answers', p_answers,
      'demographics', p_demographics, 'version', p_questionnaire_version)::text, 'UTF8')), 'hex')
  );
  -- 質問紙と完了状態を同一トランザクションで確定する。
  update public.participants set experiment_status = 'completed',
    questionnaire_completed_at = v_now, completed_at = v_now, last_seen_at = v_now
    where participant_id = v_id;
  return jsonb_build_object('saved', true, 'already_saved', false, 'completed', true,
    'submitted_at', v_now);
end;
$$;

create function public.record_debrief_display(p_client_shown_at timestamptz)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid := experiment_private.current_participant_id();
begin
  if p_client_shown_at is null or not isfinite(p_client_shown_at) then
    raise exception 'Valid client timestamp required' using errcode = '22023';
  end if;
  perform 1 from public.participants where participant_id = v_id
    and experiment_status = 'completed' for update;
  if not found then
    raise exception 'Completed questionnaire required' using errcode = '55000';
  end if;
  update public.participants set client_debrief_shown_at = p_client_shown_at,
    debrief_display_received_at = clock_timestamp(), last_seen_at = clock_timestamp()
    where participant_id = v_id and debrief_display_received_at is null;
  return jsonb_build_object('recorded', true);
end;
$$;

-- 新規関数のPUBLIC実行権限を、同じトランザクション内で取り消す。
revoke all on all functions in schema experiment_private from public, anon, authenticated;
revoke all on function public.get_my_progress() from public, anon, authenticated;
revoke all on function public.enroll_participant(boolean, text) from public, anon, authenticated;
revoke all on function public.begin_game() from public, anon, authenticated;
revoke all on function public.submit_game(uuid, jsonb, text, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.record_questionnaire_display(timestamptz, timestamptz, double precision) from public, anon, authenticated;
revoke all on function public.submit_questionnaire(uuid, text, jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function public.record_debrief_display(timestamptz) from public, anon, authenticated;
grant execute on function public.get_my_progress(), public.enroll_participant(boolean, text),
  public.begin_game(), public.submit_game(uuid, jsonb, text, timestamptz, timestamptz),
  public.record_questionnaire_display(timestamptz, timestamptz, double precision),
  public.submit_questionnaire(uuid, text, jsonb, jsonb, timestamptz),
  public.record_debrief_display(timestamptz) to authenticated;
commit;
