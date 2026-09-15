-- 144. Чья вина в повреждении (14.09).
--
-- Зачем: при дозаполнении осмотра есть один выбор — «кто виноват»: либо один из
-- НАШИХ водителей, либо «виновник неизвестен». Случай «в нашего въехали» никуда
-- не ложится: приходится выбрать «неизвестен», и та же отметка означает «не
-- разобрались». Два разных исхода выглядят одинаково.
--
-- А исходы разные по деньгам. Своя вина — разбираемся внутри и платим сами.
-- Чужая — ущерб взыскивается с их страховой, и нам нужны данные второго
-- участника. «Не разобрались» — незакрытый вопрос, который должен быть виден.
-- Свободная заметка это не решает: её нельзя ни посчитать, ни отфильтровать.
--
-- Решение: явное поле из трёх значений плюс данные второго участника. Значение
-- по умолчанию `unknown` — так же выглядят все уже существующие записи, и это
-- честно: про них мы действительно не знаем.
--
-- Модуль доступа: тот же, что у самой записи (inspection / fleet) — отдельных
-- политик не добавляем, таблица уже под RLS (077).
begin;
set local lock_timeout = '5s';

alter table public.vehicle_damage_inspection_completions
  add column if not exists fault text not null default 'unknown'
    check (fault in ('ours', 'third_party', 'unknown')),
  -- Второй участник: заполняется только при `third_party`. Отдельными полями, а
  -- не одной строкой, потому что по номеру и страховой потом ищут.
  add column if not exists other_party_name text not null default '',
  add column if not exists other_party_plate text not null default '',
  add column if not exists other_party_insurer text not null default '';

comment on column public.vehicle_damage_inspection_completions.fault is
  'Чья вина: ours — наш водитель, third_party — второй участник, unknown — не установлена.';

commit;
