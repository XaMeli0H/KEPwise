#!/usr/bin/env bash
# Снимок облака целиком: база + файлы Storage. Запускает ЧЕЛОВЕК — у агента
# прод-секретов нет и не будет.
#
# Зачем руками, если есть тарифы: на Supabase Free автоматических копий нет
# вообще, а на Pro это 7 дней ежедневных — то есть «сбой за последнюю неделю»,
# но не архив и не защита от «заметили через месяц». Главная же опасность у нас
# не в падении Supabase, а в собственной руке: миграции применяются вручную в
# SQL Editor, и один неверный delete на Free откатывать нечем.
#
# Использование:
#   npm run backup:cloud                 # в ~/Backups/kepwise/<дата>
#   BACKUP_DIR=/путь npm run backup:cloud
#
# Нужен пароль базы (Dashboard → Settings → Database). Скрипт спросит его сам,
# либо возьмёт из SUPABASE_DB_PASSWORD. В репозиторий пароль не попадает.
set -euo pipefail

STAMP="$(date +%Y-%m-%d-%H%M)"
DEST="${BACKUP_DIR:-$HOME/Backups/kepwise}/$STAMP"
BUCKETS=(vehicle-photos damage-photos documents invoices imports)

if ! npx --no-install supabase projects list >/dev/null 2>&1; then
  echo "Сначала свяжи проект: npx supabase link --project-ref <ref>" >&2
  exit 1
fi

if [ -z "${SUPABASE_DB_PASSWORD:-}" ]; then
  read -r -s -p "Пароль базы (Dashboard → Settings → Database): " SUPABASE_DB_PASSWORD
  echo
fi
export SUPABASE_DB_PASSWORD

mkdir -p "$DEST/storage"
echo "→ $DEST"

# Три файла, как советует Supabase: роли, схема, данные. Раздельно, потому что
# восстанавливают их в этом же порядке, а данные — самая тяжёлая часть.
echo "· роли"
npx supabase db dump --linked --role-only -f "$DEST/roles.sql"
echo "· схема"
npx supabase db dump --linked -f "$DEST/schema.sql"
echo "· данные"
npx supabase db dump --linked --data-only --use-copy -f "$DEST/data.sql"

# Файлы: документы сотрудников, фото повреждений, счета, исходники импорта.
# Их НЕТ ни в одном дампе базы — в копии от 29.08 их не было именно поэтому.
for b in "${BUCKETS[@]}"; do
  echo "· файлы: $b"
  mkdir -p "$DEST/storage/$b"
  npx supabase storage cp -r "ss:///$b" "$DEST/storage/$b" --linked -j 4 || \
    echo "  (корзина $b пуста или недоступна — пропускаю)" >&2
done

# Опись: по ней видно, что копия полная, и по ней же проверяют её через год.
{
  echo "KEPwise backup $STAMP"
  echo "проект: $(npx --no-install supabase projects list 2>/dev/null | grep -i 'kepwise' || echo '—')"
  echo
  find "$DEST" -type f -exec shasum -a 256 {} \; | sed "s|$DEST/||"
} > "$DEST/MANIFEST.txt"

SIZE="$(du -sh "$DEST" | cut -f1)"
echo
echo "Готово: $DEST ($SIZE)"
echo "Проверь, что data.sql не пустой и в storage/documents есть файлы —"
echo "копия, которую ни разу не открывали, копией не считается."
