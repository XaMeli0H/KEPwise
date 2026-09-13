-- 134. Какие дни недели списываются из отпуска (13.09).
--
-- До сих пор отпуск считался по будням пн–пт (решение 12.09). Часть компаний
-- работает и по субботам, и у них договор в Werktage: неделя отпуска — шесть
-- дней. Настройка компании: 'mon_fri' (как было) или 'mon_sat'. Считает
-- приложение (workdaysInclusive), база только хранит выбор.
begin;
set local lock_timeout = '5s';

alter table public.organizations
  add column if not exists vacation_week text not null default 'mon_fri'
    constraint organizations_vacation_week_check check (vacation_week in ('mon_fri', 'mon_sat'));

comment on column public.organizations.vacation_week is
  'Дни отпуска списываются: mon_fri — пн–пт (Arbeitstage), mon_sat — пн–сб (Werktage).';

-- 128 выдаёт update по колонкам — новую колонку выдаём явно (урок 133).
grant update (vacation_week) on public.organizations to authenticated;

commit;
