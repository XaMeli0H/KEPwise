-- 152: «скрыть уведомление» — личная отметка участника, а не изменение данных.
--
-- До этого каждое напоминание уходило ровно одному адресату (ответственному за
-- категорию, иначе владельцу), поэтому прятать было нечего: не твоя категория —
-- ты её и не видел. С этого релиза дни рождения приходят всем, кому вообще
-- открыты сотрудники, и человеку нужен способ убрать строку у себя, не трогая
-- её у остальных.
--
-- Строка личная: видит и правит её только сам участник. Срок `expires_on` есть
-- всегда — «скрыл навсегда» здесь означало бы, что на следующий год день
-- рождения коллеги молча не придёт.

create table public.reminder_dismissals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  member_id uuid not null references public.organization_members (id) on delete cascade,
  reminder_key text not null check (length(btrim(reminder_key)) > 0 and length(reminder_key) <= 200),
  expires_on date not null,
  created_at timestamptz not null default now(),
  unique (member_id, reminder_key)
);

create index reminder_dismissals_org_idx on public.reminder_dismissals (organization_id);
-- Чтение на каждой странице: свои живые отметки одним индексом.
create index reminder_dismissals_member_live_idx
  on public.reminder_dismissals (member_id, expires_on);

alter table public.reminder_dismissals enable row level security;

grant select, insert, update, delete on public.reminder_dismissals to authenticated;

-- Своё и только своё: и читать, и писать может лишь тот участник, чья это
-- отметка. Роль или права на модули здесь ни при чём — это не данные компании,
-- а состояние интерфейса конкретного человека.
create policy "reminder dismissals select" on public.reminder_dismissals
  for select to authenticated
  using (organization_id in (select public.member_org_ids())
     and member_id in (select om.id from public.organization_members om
                        where om.user_id = auth.uid()));

create policy "reminder dismissals write" on public.reminder_dismissals
  for all to authenticated
  using (organization_id in (select public.member_org_ids())
     and member_id in (select om.id from public.organization_members om
                        where om.user_id = auth.uid()))
  with check (organization_id in (select public.member_org_ids())
     and member_id in (select om.id from public.organization_members om
                        where om.user_id = auth.uid()));
