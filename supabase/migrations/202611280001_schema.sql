-- 新規の実験専用Supabaseプロジェクトへ、ファイル番号順に一度だけ適用する。
-- 研究データや秘密鍵は含まない。初期状態はtest・募集停止。
begin;

create schema experiment_private;
revoke all on schema experiment_private from public, anon, authenticated;

create table experiment_private.experiment_settings (
  id boolean primary key default true check (id),
  run_mode text not null default 'test' check (run_mode in ('test', 'live')),
  enrollment_open boolean not null default false,
  consent_version text,
  experiment_version text,
  app_version text,
  allocation_version text not null default 'permuted-block-8-v1',
  block_size integer not null default 8 check (block_size = 8),
  game_schema_version integer not null default 2 check (game_schema_version in (1, 2)),
  questionnaire_version text,
  questionnaire_definition jsonb,
  -- 未設定は制限なし。予備実験後、JSONBをテキスト化したバイト数で設定する。
  max_payload_bytes bigint check (max_payload_bytes > 0),
  check (questionnaire_definition is null or jsonb_typeof(questionnaire_definition) = 'object'),
  check (run_mode <> 'live' or game_schema_version = 2)
);
insert into experiment_private.experiment_settings (id) values (true);

create table public.participants (
  participant_id uuid primary key references auth.users(id) on delete restrict,
  condition_code text not null,
  input_type text not null,
  reward_certainty text not null,
  consent_given boolean not null check (consent_given),
  consent_at timestamptz not null,
  consent_version text not null check (length(consent_version) > 0),
  run_mode text not null check (run_mode in ('test', 'live')),
  experiment_version text not null,
  app_version text not null,
  game_schema_version integer not null check (game_schema_version in (1, 2)),
  allocation_version text not null,
  experiment_status text not null default 'assigned'
    check (experiment_status in ('assigned', 'game_started', 'game_saved', 'completed')),
  assigned_at timestamptz not null,
  game_started_at timestamptz,
  game_completed_at timestamptz,
  questionnaire_completed_at timestamptz,
  completed_at timestamptz,
  last_seen_at timestamptz not null,
  -- クライアント時計の報告値。サーバー受理時刻とは比較しない。
  client_game_saved_at timestamptz,
  client_questionnaire_shown_at timestamptz,
  game_to_questionnaire_ms double precision
    check (game_to_questionnaire_ms >= 0 and game_to_questionnaire_ms < 'Infinity'::double precision),
  questionnaire_display_received_at timestamptz,
  client_debrief_shown_at timestamptz,
  debrief_display_received_at timestamptz,
  unique (participant_id, condition_code, input_type, reward_certainty),
  check (
    (condition_code = 's_c' and input_type = 'shake' and reward_certainty = 'certain') or
    (condition_code = 't_c' and input_type = 'touch' and reward_certainty = 'certain') or
    (condition_code = 's_uc' and input_type = 'shake' and reward_certainty = 'uncertain') or
    (condition_code = 't_uc' and input_type = 'touch' and reward_certainty = 'uncertain')
  ),
  check (
    (experiment_status = 'assigned' and game_started_at is null and game_completed_at is null
      and questionnaire_completed_at is null and completed_at is null) or
    (experiment_status = 'game_started' and game_started_at is not null and game_completed_at is null
      and questionnaire_completed_at is null and completed_at is null) or
    (experiment_status = 'game_saved' and game_started_at is not null and game_completed_at is not null
      and questionnaire_completed_at is null and completed_at is null) or
    (experiment_status = 'completed' and game_started_at is not null and game_completed_at is not null
      and questionnaire_completed_at is not null and completed_at = questionnaire_completed_at)
  ),
  check ((questionnaire_display_received_at is null and client_game_saved_at is null
      and client_questionnaire_shown_at is null and game_to_questionnaire_ms is null)
    or (questionnaire_display_received_at is not null and client_game_saved_at is not null
      and client_questionnaire_shown_at is not null and game_to_questionnaire_ms is not null)),
  check ((debrief_display_received_at is null) = (client_debrief_shown_at is null))
);

create table experiment_private.allocation_slots (
  slot_id bigint generated always as identity primary key,
  run_mode text not null check (run_mode in ('test', 'live')),
  block_no integer not null check (block_no > 0),
  slot_no integer not null check (slot_no between 1 and 8),
  condition_code text not null check (condition_code in ('s_c', 't_c', 's_uc', 't_uc')),
  participant_id uuid unique references public.participants(participant_id) on delete restrict,
  assigned_at timestamptz,
  unique (run_mode, block_no, slot_no),
  check ((participant_id is null) = (assigned_at is null))
);

create table public.game_records (
  submission_id uuid primary key,
  participant_id uuid not null unique,
  condition_code text not null,
  condition_id text not null,
  input_type text not null,
  reward_certainty text not null,
  reward text not null check (reward = 'Cola'),
  gesture_count integer not null check (gesture_count >= 1),
  interaction_time_ms double precision not null
    check (interaction_time_ms >= 0 and interaction_time_ms < 'Infinity'::double precision),
  finished_at_ms double precision not null
    check (finished_at_ms >= interaction_time_ms and finished_at_ms < 'Infinity'::double precision),
  -- schemaVersion 1とのテスト互換用。schemaVersion 2ではRPCで必須にする。
  first_gesture_latency_ms double precision
    check (first_gesture_latency_ms >= 0 and first_gesture_latency_ms < 'Infinity'::double precision),
  cumulative_angle_deg double precision
    check (cumulative_angle_deg >= 0 and cumulative_angle_deg < 'Infinity'::double precision),
  completed boolean not null check (completed),
  raw_data jsonb not null check (jsonb_typeof(raw_data) = 'object'),
  data_schema_version integer not null check (data_schema_version in (1, 2)),
  app_version text not null,
  client_game_completed_at timestamptz not null,
  client_upload_started_at timestamptz not null,
  received_at timestamptz not null,
  payload_hash text not null,
  foreign key (participant_id, condition_code, input_type, reward_certainty)
    references public.participants(participant_id, condition_code, input_type, reward_certainty)
    on delete restrict,
  check (condition_id = case condition_code
    when 's_c' then 'shake_certain' when 't_c' then 'touch_certain'
    when 's_uc' then 'shake_uncertain' when 't_uc' then 'touch_uncertain' end),
  check (data_schema_version <> 2 or
    (first_gesture_latency_ms is not null and cumulative_angle_deg is not null))
);

create table public.questionnaire_responses (
  submission_id uuid primary key,
  participant_id uuid not null unique references public.participants(participant_id) on delete restrict,
  questionnaire_version text not null,
  answers jsonb not null check (jsonb_typeof(answers) = 'object'),
  demographics jsonb not null check (jsonb_typeof(demographics) = 'object'),
  data_schema_version integer not null default 1 check (data_schema_version = 1),
  client_submitted_at timestamptz not null,
  submitted_at timestamptz not null,
  payload_hash text not null
);

-- 参加者の直接アクセスを全て拒否。読み取りも専用RPCを使用する。
alter table public.participants enable row level security;
alter table public.game_records enable row level security;
alter table public.questionnaire_responses enable row level security;
alter table experiment_private.experiment_settings enable row level security;
alter table experiment_private.allocation_slots enable row level security;
revoke all on public.participants, public.game_records, public.questionnaire_responses
  from public, anon, authenticated;
revoke all on all tables in schema experiment_private from public, anon, authenticated;
revoke all on all sequences in schema experiment_private from public, anon, authenticated;
-- publicスキーマへの関数差し込みを防ぐ。既存の他プロジェクトへの適用は避ける。
revoke create on schema public from public, anon, authenticated;

-- 確定データをRPC実装ミスでも更新・削除できないよう保護する。
create function experiment_private.reject_record_mutation()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Finalized records are immutable' using errcode = '55000';
end;
$$;
create trigger immutable_game_record before update or delete on public.game_records
  for each row execute function experiment_private.reject_record_mutation();
create trigger immutable_questionnaire before update or delete on public.questionnaire_responses
  for each row execute function experiment_private.reject_record_mutation();

create function experiment_private.protect_participant_assignment()
returns trigger language plpgsql set search_path = '' as $$
begin
  if row(new.participant_id, new.condition_code, new.input_type, new.reward_certainty,
      new.consent_given, new.consent_at, new.consent_version, new.run_mode,
      new.experiment_version, new.app_version, new.game_schema_version,
      new.allocation_version, new.assigned_at)
    is distinct from
    row(old.participant_id, old.condition_code, old.input_type, old.reward_certainty,
      old.consent_given, old.consent_at, old.consent_version, old.run_mode,
      old.experiment_version, old.app_version, old.game_schema_version,
      old.allocation_version, old.assigned_at) then
    raise exception 'Assignment and enrollment are immutable' using errcode = '55000';
  end if;
  return new;
end;
$$;
create trigger immutable_assignment before update on public.participants
  for each row execute function experiment_private.protect_participant_assignment();

revoke all on all functions in schema experiment_private from public, anon, authenticated;
commit;
