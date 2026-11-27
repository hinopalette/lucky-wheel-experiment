-- テスト専用プロジェクトにだけ適用する。本実験用migrationには含めない。
-- 仮の同意による登録をtestに限定する。割当アルゴリズムは既存RPCを再利用する。
begin;

create function public.get_flow_test_progress()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_s experiment_private.experiment_settings%rowtype;
  v_p public.participants%rowtype;
begin
  select * into strict v_s from experiment_private.experiment_settings where id;
  if v_s.run_mode <> 'test' then
    raise exception 'The temporary participant flow is test-only' using errcode = '55000';
  end if;
  select * into v_p from public.participants where participant_id = v_id;
  if found and (v_p.run_mode <> 'test' or v_p.allocation_version <> v_s.allocation_version) then
    raise exception 'Use the original test flow for this participant' using errcode = '22023';
  end if;
  return public.get_my_progress();
end;
$$;

create function public.enroll_flow_test_participant(p_consent_given boolean, p_consent_version text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_s experiment_private.experiment_settings%rowtype;
begin
  -- run_mode確認と登録の間の設定変更を防ぎ、既存RPCと同じロックを使う。
  select * into strict v_s from experiment_private.experiment_settings where id for update;
  if v_s.run_mode <> 'test' then
    raise exception 'The temporary participant flow is test-only' using errcode = '55000';
  end if;
  perform public.get_flow_test_progress();
  perform public.enroll_participant(p_consent_given, p_consent_version);
  return public.get_flow_test_progress();
end;
$$;

revoke all on function public.get_flow_test_progress(), public.enroll_flow_test_participant(boolean,text)
  from public, anon, authenticated;
grant execute on function public.get_flow_test_progress(), public.enroll_flow_test_participant(boolean,text)
  to authenticated;
commit;
