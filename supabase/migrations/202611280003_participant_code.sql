begin;

create sequence experiment_private.participant_code_seq no cycle;
revoke all on sequence experiment_private.participant_code_seq from public, anon, authenticated;

alter table public.participants add column participant_code text;

create function experiment_private.assign_participant_code()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_number text;
begin
  if tg_op = 'UPDATE' then
    if old.participant_code is not null then
      if new.participant_code is distinct from old.participant_code then
        raise exception 'Participant code is immutable' using errcode = '55000';
      end if;
      return new;
    end if;
  end if;

  v_number := nextval('experiment_private.participant_code_seq')::text;
  new.participant_code := 'P' || lpad(v_number, greatest(4, length(v_number)), '0');
  return new;
end;
$$;
revoke all on function experiment_private.assign_participant_code() from public, anon, authenticated;

create trigger assign_participant_code
  before insert or update of participant_code on public.participants
  for each row execute function experiment_private.assign_participant_code();

-- 既存行にも挿入時と同じシーケンスで発番する。既存カラムは更新しない。
update public.participants
set participant_code = null
where participant_code is null;

alter table public.participants
  alter column participant_code set not null,
  add constraint participants_participant_code_key unique (participant_code);

commit;
