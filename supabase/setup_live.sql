-- 【PE】GradThesis (zwowswljqvrmeeagppva) 専用。共通 migration 4本の後に実行する。
begin;

do $$
begin
  if exists (select 1 from public.participants)
    or exists (select 1 from public.game_records)
    or exists (select 1 from public.questionnaire_responses)
    or exists (select 1 from experiment_private.allocation_slots)
    or exists (select 1 from experiment_private.reward_codes)
    or exists (select 1 from auth.users)
    or to_regprocedure('public.enroll_test_participant(boolean,text,text)') is not null
    or to_regprocedure('public.enroll_flow_test_participant(boolean,text)') is not null
    or to_regprocedure('public.get_flow_test_progress()') is not null then
    raise exception 'Live initialization requires an unused project without test RPCs';
  end if;

  update experiment_private.experiment_settings
  set run_mode = 'live',
    enrollment_open = false,
    consent_version = 'gradthesis-consent-v1',
    app_version = 'gradthesis-live-v1',
    experiment_version = 'gradthesis-live-v1',
    game_schema_version = 2,
    allocation_version = 'permuted-block-8-v1',
    block_size = 8
  where id and run_mode = 'test' and not enrollment_open;
  if not found then
    raise exception 'Expected the initial closed test settings row';
  end if;
end;
$$;

-- Qualtrics を使う参加画面が呼ばない旧エントリーポイントだけを閉じる。
revoke execute on function
  public.enroll_participant(boolean, text),
  public.record_questionnaire_display(timestamptz, timestamptz, double precision),
  public.submit_questionnaire(uuid, text, jsonb, jsonb, timestamptz),
  public.record_debrief_display(timestamptz)
from public, anon, authenticated;

commit;
