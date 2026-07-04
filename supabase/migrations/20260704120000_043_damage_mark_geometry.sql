-- Точечные метки повреждений: тип, вид метки, геометрия, источник (задел под ИИ).
-- Старые строки остаются зонными (mark_kind='zone'), append-only история не трогается.

alter table public.vehicle_damage_marks
  add column if not exists damage_type text
    check (damage_type in ('scratch','dent','chip','glass_crack','rust','other')),
  add column if not exists mark_kind text
    check (mark_kind in ('zone','point','line','stroke')),
  add column if not exists points jsonb,
  add column if not exists source text not null default 'manual'
    check (source in ('manual','ai'));

update public.vehicle_damage_marks set mark_kind = 'zone' where mark_kind is null;
