begin;

create table experiment_private.recruitment_sources (source text primary key);
insert into experiment_private.recruitment_sources values ('unknown'), ('snowball'), ('crowdworks');

alter table public.participants
  add column recruitment_source text not null default 'unknown'
    references experiment_private.recruitment_sources(source),
  add column reward_explanation_kind text,
  add column reward_explanation_version text,
  add constraint reward_explanation_record_check check (
    (recruitment_source = 'unknown' and reward_explanation_kind is null and reward_explanation_version is null)
    or (recruitment_source <> 'unknown' and reward_explanation_kind is not null and reward_explanation_version is not null)
  );

create function experiment_private.prevent_recruitment_changes()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.recruitment_source, new.reward_explanation_kind, new.reward_explanation_version)
    is distinct from (old.recruitment_source, old.reward_explanation_kind, old.reward_explanation_version) then
    raise exception 'Recruitment and reward explanation are immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;

create trigger immutable_recruitment before update on public.participants
  for each row execute function experiment_private.prevent_recruitment_changes();

create or replace function public.get_my_progress()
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
    'recruitment_source', v_p.recruitment_source,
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

create function experiment_private.enroll_participant(
  p_consent_given boolean, p_consent_version text, p_source text, p_external_questionnaire boolean
)
returns jsonb language plpgsql set search_path = '' as $$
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
  if p_external_questionnaire and p_source not in ('snowball', 'crowdworks') then
    raise exception 'A recruitment link is required' using errcode = '22023';
  end if;
  if not v_s.enrollment_open then
    raise exception 'Enrollment is closed' using errcode = '55000';
  end if;
  if v_s.consent_version is null or p_consent_version is distinct from v_s.consent_version
    or coalesce(length(v_s.experiment_version), 0) = 0
    or coalesce(length(v_s.app_version), 0) = 0 then
    raise exception 'Enrollment versions are not configured or do not match' using errcode = '22023';
  end if;
  if v_s.run_mode = 'live' and not p_external_questionnaire and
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
    app_version, game_schema_version, allocation_version, assigned_at, last_seen_at,
    recruitment_source, reward_explanation_kind, reward_explanation_version
  ) values (
    v_id, v_slot.condition_code,
    case when v_slot.condition_code in ('s_c', 's_uc') then 'shake' else 'touch' end,
    case when v_slot.condition_code in ('s_c', 't_c') then 'certain' else 'uncertain' end,
    true, v_now, p_consent_version, v_s.run_mode, v_s.experiment_version,
    v_s.app_version, v_s.game_schema_version, v_s.allocation_version, v_now, v_now,
    p_source,
    case p_source when 'snowball' then 'no_compensation' when 'crowdworks' then 'crowdworks' end,
    case when p_external_questionnaire then 'v1' end
  );
  update experiment_private.allocation_slots set participant_id = v_id, assigned_at = v_now
    where slot_id = v_slot.slot_id;
  return public.get_my_progress();
end;
$$;

create or replace function public.enroll_participant(p_consent_given boolean, p_consent_version text)
returns jsonb language sql security definer set search_path = '' as $$
  select experiment_private.enroll_participant(p_consent_given, p_consent_version, 'unknown', false)
$$;

create function public.enroll_research_participant(
  p_consent_given boolean, p_consent_version text, p_recruitment_source text
)
returns jsonb language sql security definer set search_path = '' as $$
  select experiment_private.enroll_participant(
    p_consent_given, p_consent_version,
    case when p_recruitment_source in ('snowball', 'crowdworks') then p_recruitment_source else 'unknown' end,
    true
  )
$$;

create table experiment_private.reward_codes (
  participant_id uuid primary key references public.participants(participant_id) on delete restrict,
  code text not null unique check (code ~ '^[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{4}-[0123456789ABCDEFGHJKMNPQRSTVWXYZ]{4}$'),
  issued_at timestamptz not null default clock_timestamp()
);

alter table experiment_private.reward_codes enable row level security;
alter table experiment_private.recruitment_sources enable row level security;

create function experiment_private.issue_my_reward_code()
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := experiment_private.current_participant_id();
  v_code text;
  v_chars text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  v_random bigint;
begin
  -- 同一参加者の同時発行を直列化する。ゲーム保存も同じ参加者行をロックする。
  perform 1 from public.participants p where p.participant_id = v_id
    and p.recruitment_source = 'crowdworks'
    and p.experiment_status in ('game_saved', 'completed') for update;
  if not found or not exists (
    select 1 from public.game_records where participant_id = v_id and completed
  ) then
    raise exception 'Reward code is unavailable' using errcode = '42501';
  end if;

  select code into v_code from experiment_private.reward_codes where participant_id = v_id;
  if found then return v_code; end if;

  loop
    -- UUID v4 の先頭40ビットはすべて乱数。5ビットずつ32文字の集合へ写像する。
    v_random := ('x' || left(replace(gen_random_uuid()::text, '-', ''), 10))::bit(40)::bigint;
    v_code := '';
    for i in reverse 7..0 loop
      v_code := v_code || substr(v_chars, ((v_random >> (i * 5)) & 31)::int + 1, 1);
    end loop;
    v_code := left(v_code, 4) || '-' || right(v_code, 4);
    insert into experiment_private.reward_codes (participant_id, code)
      values (v_id, v_code) on conflict (code) do nothing;
    if found then return v_code; end if;
  end loop;
end;
$$;

create function public.get_my_reward_code()
returns text language sql security definer set search_path = '' as $$
  select experiment_private.issue_my_reward_code()
$$;

create view experiment_private.recruitment_reward_review with (security_invoker = true) as
select p.participant_id, p.participant_code, p.recruitment_source, p.condition_code,
  p.run_mode, p.experiment_status, coalesce(g.completed, false) as game_saved,
  g.received_at as game_saved_at, r.code as reward_code, r.issued_at as reward_code_issued_at,
  p.reward_explanation_kind, p.reward_explanation_version
from public.participants p
left join public.game_records g using (participant_id)
left join experiment_private.reward_codes r using (participant_id);

revoke all on experiment_private.recruitment_sources, experiment_private.reward_codes,
  experiment_private.recruitment_reward_review from public, anon, authenticated;
revoke all on function experiment_private.prevent_recruitment_changes(),
  experiment_private.enroll_participant(boolean,text,text,boolean),
  experiment_private.issue_my_reward_code(),
  public.enroll_research_participant(boolean,text,text), public.get_my_reward_code()
  from public, anon, authenticated;

-- 本人確認を行う非公開関数を公開RPCからだけ呼ぶ。
grant execute on function public.enroll_research_participant(boolean,text,text),
  public.get_my_reward_code() to authenticated;

commit;
