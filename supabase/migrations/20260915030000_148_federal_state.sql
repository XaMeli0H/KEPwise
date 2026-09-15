-- 148: федеральная земля локации — для праздников (решение владельца 14.09.2026).
--
-- Праздники в Германии свои у каждой земли (Fronleichnam есть в Баварии и
-- нет в Берлине), а отпуск списывается только за рабочие дни: праздник из
-- отпуска не вычитается (§ 3 BUrlG, Werktage). Поэтому земля — у ЛОКАЦИИ, не
-- у компании: у фирмы бывают площадки в разных землях. Дочерняя локация без
-- своей земли наследует землю компании (головной строки); нет ни там, ни
-- там — праздники не учитываются, считаем как раньше.
--
-- Календарь праздников считает приложение (src/lib/scheduling/holidays.ts),
-- база хранит только код земли ISO 3166-2:DE без префикса.
begin;
set local lock_timeout = '5s';

alter table public.organizations
  add column if not exists federal_state text
    constraint organizations_federal_state_check check (federal_state in (
      'BW','BY','BE','BB','HB','HH','HE','MV','NI','NW','RP','SL','SN','ST','SH','TH'
    ));

comment on column public.organizations.federal_state is
  'Земля локации (ISO 3166-2:DE без DE-): праздники земли не списываются из отпуска. null у депо — земля компании.';

-- 128 выдаёт update по колонкам — новую колонку выдаём явно (урок 133/134).
grant update (federal_state) on public.organizations to authenticated;

commit;
