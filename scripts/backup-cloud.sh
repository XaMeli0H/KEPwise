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
# Запасной список — на случай, если спросить у хранилища не вышло. Держать его
# в актуальном виде руками не нужно и не выйдет: 23.09 в облаке было девять
# корзин, а здесь пять, и четыре (signatures, briefing-templates, reports,
# report-exports) в копию не попадали вовсе. Настоящий список берётся ниже,
# у самого хранилища.
BUCKETS_FALLBACK=(vehicle-photos damage-photos documents invoices imports signatures briefing-templates reports report-exports)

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
# При загрузке data.sql — сначала `set kepwise.inventory_restore = 'on'` (миграция 235):
# иначе триггер выдаст вещам «Инвентаря» новые QR-коды, и старые наклейки перестанут открываться.
echo "· роли"
npx supabase db dump --linked --role-only -f "$DEST/roles.sql"
echo "· схема"
npx supabase db dump --linked -f "$DEST/schema.sql"
echo "· данные"
npx supabase db dump --linked --data-only --use-copy -f "$DEST/data.sql"

# Файлы: документы сотрудников, фото повреждений, счета, исходники импорта,
# подписи, материалы инструктажей. Их НЕТ ни в одном дампе базы.
#
# Список корзин спрашиваем у хранилища, а не держим в скрипте: новая корзина
# появляется вместе с новым модулем, и прибитый гвоздями список тихо оставляет
# её без копии — ровно это и случилось с подписями и инструктажами.
BUCKETS=()
while IFS= read -r bucket; do
  [ -n "$bucket" ] && BUCKETS+=("$bucket")
done < <(
  npx supabase storage ls ss:/// --linked --experimental 2>/dev/null |
    tr -d '\r' | sed 's#^ss://##; s#/$##' | grep -E '^[a-z0-9][a-z0-9._-]*$' || true
)
if [ "${#BUCKETS[@]:-0}" -eq 0 ]; then
  echo "Не удалось получить список корзин — беру запасной." >&2
  BUCKETS=("${BUCKETS_FALLBACK[@]}")
fi
echo "Корзин к копированию: ${#BUCKETS[@]} (${BUCKETS[*]})"
# --experimental обязателен с версии CLI 2.x: без него `storage cp` не работает
# вовсе. 23.09 выяснилось, что копия от 29.08 осталась без единого файла именно
# поэтому, а отказ был замаскирован под «корзина пуста» — копия выглядела полной.
FILES_FAILED=""
for b in "${BUCKETS[@]}"; do
  echo "· файлы: $b"
  mkdir -p "$DEST/storage/$b"
  if ! npx supabase storage cp -r "ss:///$b" "$DEST/storage/$b" --linked --experimental -j 4; then
    FILES_FAILED="$FILES_FAILED $b"
    echo "  ОШИБКА: корзину $b скопировать не удалось" >&2
  fi
done

# Опись: по ней видно, что копия полная, и по ней же проверяют её через год.
{
  echo "KEPwise backup $STAMP"
  echo "проект: $(npx --no-install supabase projects list 2>/dev/null | grep -i 'kepwise' || echo '—')"
  echo
  find "$DEST" -type f -exec shasum -a 256 {} \; | sed "s|$DEST/||"
} > "$DEST/MANIFEST.txt"

SIZE="$(du -sh "$DEST" | cut -f1)"
FILES_COUNT="$(find "$DEST/storage" -type f | wc -l | tr -d ' ')"
echo
echo "Готово: $DEST ($SIZE)"
echo "Файлов в хранилище: $FILES_COUNT"
echo "Проверь, что data.sql не пустой и в storage/documents есть файлы —"
echo "копия, которую ни разу не открывали, копией не считается."

if [ -n "$FILES_FAILED" ]; then
  echo >&2
  echo "КОПИЯ НЕПОЛНАЯ: не скопированы корзины:$FILES_FAILED" >&2
  echo "База сохранена, файлы — нет. Не считать эту копию страховкой." >&2
  exit 1
fi
