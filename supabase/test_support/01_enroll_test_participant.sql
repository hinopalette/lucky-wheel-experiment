-- テスト専用プロジェクトにだけ適用する。共通migration・本実験には含めない。
begin;
create function public.enroll_test_participant(
  p_consent_given boolean, p_consent_version text, p_condition_code text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_s experiment_private.experiment_settings%rowtype;
  v_p public.participants%rowtype;
  v_now timestamptz;
begin
  select * into strict v_s from experiment_private.experiment_settings where id for update;
  if v_s.run_mode <> 'test' or not v_s.enrollment_open then
    raise exception 'Test enrollment is not open' using errcode = '55000';
  end if;
  if p_consent_given is distinct from true
    or p_consent_version is distinct from v_s.consent_version
    or coalesce(length(v_s.consent_version), 0) = 0
    or coalesce(length(v_s.experiment_version), 0) = 0
    or coalesce(length(v_s.app_version), 0) = 0
    or v_s.game_schema_version <> 2
    or p_condition_code is null or p_condition_code not in ('s_c','t_c','s_uc','t_uc') then
    raise exception 'Invalid test consent, versions or condition' using errcode = '22023';
  end if;
  select * into v_p from public.participants where participant_id = v_id;
  if found then
    if v_p.run_mode <> 'test' or v_p.condition_code <> p_condition_code
      or v_p.consent_version <> p_consent_version then
      raise exception 'Existing assignment cannot be changed' using errcode = '22023';
    end if;
    return public.get_my_progress();
  end if;
  v_now := clock_timestamp();
  insert into public.participants (
    participant_id, condition_code, input_type, reward_certainty,
    consent_given, consent_at, consent_version, run_mode, experiment_version,
    app_version, game_schema_version, allocation_version, assigned_at, last_seen_at
  ) values (
    v_id, p_condition_code,
    case when p_condition_code in ('s_c','s_uc') then 'shake' else 'touch' end,
    case when p_condition_code in ('s_c','t_c') then 'certain' else 'uncertain' end,
    true, v_now, p_consent_version, 'test', v_s.experiment_version,
    v_s.app_version, 2, 'test-specified-v1', v_now, v_now
  );
  -- allocation_slotsは参照・消費しない。
  return public.get_my_progress();
end;
$$;
revoke all on function public.enroll_test_participant(boolean,text,text) from public,anon,authenticated;
grant execute on function public.enroll_test_participant(boolean,text,text) to authenticated;
commit;
