-- supabase/migrations/20260721120000_071_responsibility_compliance.sql
-- Категория ответственности «compliance» (PQ-KEP): напоминания о Nachweise
-- маршрутизируются назначенному ответственному (org_responsibilities).
alter type public.responsibility_category add value if not exists 'compliance';
