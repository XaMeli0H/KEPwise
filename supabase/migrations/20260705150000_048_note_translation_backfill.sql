-- Дозаполнение кэша переводов у СТАРЫХ (уже зафиксированных) сессий.
-- Submitted-записи неизменяемы через RLS, поэтому запись кэша идёт через
-- security definer функции с жёсткими ограничениями:
--   * доступ — только активный участник организации с правом edit на модуль;
--   * заполняется ТОЛЬКО пустая колонка (coalesce) — перезаписать кэш,
--     оригинал или любое другое поле невозможно.

create or replace function public.backfill_inspection_note_translations(
  p_inspection_id uuid,
  p_culprit_i18n jsonb,
  p_estimate_i18n jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  select organization_id into v_org
    from vehicle_damage_inspections
   where id = p_inspection_id;
  if v_org is null then
    return;
  end if;
  if not (
    current_user_is_active_member(v_org)
    and (current_user_can_edit_module(v_org, 'inspection')
      or current_user_can_edit_module(v_org, 'fleet'))
  ) then
    raise exception 'forbidden';
  end if;
  update vehicle_damage_inspections
     set culprit_note_i18n  = coalesce(culprit_note_i18n,  p_culprit_i18n),
         estimate_note_i18n = coalesce(estimate_note_i18n, p_estimate_i18n)
   where id = p_inspection_id;
end;
$$;

create or replace function public.backfill_repair_note_translation(
  p_repair_id uuid,
  p_note_i18n jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
begin
  select organization_id into v_org
    from vehicle_damage_repairs
   where id = p_repair_id;
  if v_org is null then
    return;
  end if;
  if not (
    current_user_is_active_member(v_org)
    and (current_user_can_edit_module(v_org, 'inspection')
      or current_user_can_edit_module(v_org, 'fleet'))
  ) then
    raise exception 'forbidden';
  end if;
  update vehicle_damage_repairs
     set note_i18n = coalesce(note_i18n, p_note_i18n)
   where id = p_repair_id;
end;
$$;

revoke all on function public.backfill_inspection_note_translations(uuid, jsonb, jsonb) from public;
revoke all on function public.backfill_repair_note_translation(uuid, jsonb) from public;
grant execute on function public.backfill_inspection_note_translations(uuid, jsonb, jsonb) to authenticated;
grant execute on function public.backfill_repair_note_translation(uuid, jsonb) to authenticated;
