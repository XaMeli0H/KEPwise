---
name: new-migration
description: Новая SQL-миграция KEPwise — от файла по шаблону до сверки в облаке. Вызывать при любом изменении схемы (таблица, колонка, политика, право, функция); правка старой миграции запрещена хуком.
---

# Новая миграция

Миграция — единственный способ менять схему. Применённые файлы не редактируем:
хук `.claude/hooks/guard-migration-edit.sh` не даст, а `git push` в main
заблокирован, пока облако не сверено (`scripts/cloud-sync-check.sh`).

## Порядок

1. **Имя файла** `supabase/migrations/<YYYYMMDDHHMMSS>_<NNN>_<snake_name>.sql`.
   `NNN` — следующий за последним в папке, отметка времени — сегодняшняя и
   больше предыдущей. Проверить: `ls supabase/migrations | tail -1`.
2. **Файл по шаблону** [template.sql](template.sql). Обязательно:
   - шапка-комментарий: номер, зачем, какое решение принято и почему
     (миграции читают как журнал решений, образец — 115);
   - `organization_id uuid not null references public.organizations (id) on delete cascade`
     в каждой прикладной таблице;
   - индекс с `organization_id` первым;
   - `updated_at` только через `create trigger … execute function public.set_updated_at()`;
   - `enable row level security` + политики через хелперы из 001:
     чтение — `current_user_has_module(org, '<module>')`,
     запись — `current_user_can_edit_module(org, '<module>')` (правило с 083);
   - история — отдельная append-only таблица без update/delete-политик
     (образцы `vehicle_odometer_entries`, `workshop_movements`);
   - `drop policy if exists` перед `create policy`, если политика уже была
     (политику нельзя изменить по месту);
   - `begin; … commit;` если в файле больше одного шага.
3. **Агент `migration-guard`** на новый файл: мультиарендность, RLS, append-only.
4. **Локально:** `npm run db:reset` → `docker restart supabase_kong_kepwise` →
   `npm run seed`. Детали и симптомы — скилл `local-stack`.
5. **Типы** `src/types/database.ts` под новую схему; `npx tsc --noEmit`.
6. **Если в миграции есть `revoke`** — `npm run qa:grants` и проход по экранам
   этой таблицы: отзыв права проявляется отказом у живого человека, не в тестах
   (случай 107 → 113).
7. **В облако применяет пользователь.** Отдать миграцию в чат полным текстом,
   затем `npm run qa:cloud` (запрос-проверка в буфере) → пользователь выполняет
   в SQL Editor → `pbpaste | npm run qa:cloud` переписывает `supabase/CLOUD.md`.
   До этого зависимый код не пушится; хук это и обеспечивает.

## Чего не делать

- Не менять `enum` удалением значений — только `add value` (071).
- Не хранить вычислимое (остаток склада считается суммой движений — 079).
- Не писать `updated_at = now()` руками ни в SQL, ни в actions.
