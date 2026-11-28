-- AとBの両方の完了後に実行する。成功時は募集を閉じる。
begin;
do $$
begin
  if (select run_mode <> 'test' from experiment_private.experiment_settings where id)
    or (select count(*) from public.participants) <> 2
    or (select count(distinct participant_code) from public.participants) <> 2
    or (select count(*) from experiment_private.allocation_slots) <> 8
    or (select count(*) from experiment_private.allocation_slots where participant_id is not null) <> 2
    or (select count(distinct slot_no) from experiment_private.allocation_slots where participant_id is not null) <> 2
    or exists (select condition_code from experiment_private.allocation_slots
      group by condition_code having count(*) <> 2) then
    raise exception 'Concurrency test failed';
  end if;
  raise notice 'PASS: two participants, two distinct codes and slots, one balanced block';
end;
$$;
update experiment_private.experiment_settings set enrollment_open = false where id;
commit;
-- 割当数と完了数は分けて数える。未割当枠を割当数に含めない。
select condition_code, count(*) as assigned_count,
  count(*) filter (where experiment_status = 'completed') as completed_count
from public.participants group by condition_code order by condition_code;
