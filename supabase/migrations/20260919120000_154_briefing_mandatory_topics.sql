-- 154: три обязательные темы инструктажа сверх прежних шести.
--
-- Годовой цикл фирмы состоит из четырёх обязательных инструктажей:
--   1. Jährliche Gesamtunterweisung — Arbeitsschutz, Brandschutz,
--      Betriebssicherheit, Erste Hilfe одной ведомостью (§ 12 ArbSchG,
--      § 4 DGUV Vorschrift 1, BetrSichV, § 10 ArbSchG про первую помощь);
--   2. Datenschutzunterweisung — DSGVO и BDSG (тема `datenschutz` уже есть);
--   3. Gleichbehandlungsunterweisung + Verpflichtungserklärung — § 12 Abs. 2 AGG;
--   4. Mitführungspflicht von Ausweisdokumenten — § 2a Abs. 1 SchwarzArbG
--      (работник транспорта обязан иметь при себе документ и предъявлять его
--      контролю Zoll/FKS; это НЕ курьерский пропуск GLS/DPD).
--
-- Прежние шесть тем остаются в списке: в облаке уже есть закрытые ведомости с
-- подписями, а подпись — улика. Убрать значение из check значило бы сделать
-- недействительной существующую запись, которую нельзя ни исправить, ни
-- пересоздать (страж 153 закрытую ведомость не отдаёт).
alter table public.staff_briefings
  drop constraint if exists staff_briefings_category_check;

alter table public.staff_briefings
  add constraint staff_briefings_category_check check (category in (
    -- Обязательные темы годового цикла.
    'gesamtunterweisung',
    'datenschutz',
    'gleichbehandlung',
    'ausweispflicht',
    -- Прежние темы: остаются для уже созданных ведомостей и для «своего»
    -- инструктажа, который заводят вручную.
    'arbeitsschutz',
    'fahrer_uvv',
    'ladungssicherung',
    'brandschutz',
    'gefahrstoffe'
  ));
