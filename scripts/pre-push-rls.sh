#!/bin/sh
# Изоляция фирм перед выпуском: `npm run qa:rls` на локальном стенде.
# Зовёт .githooks/pre-push при push в main. До 21.11.2026 проверка шла только
# руками и в /qa — то есть ровно тогда, когда о ней вспомнили.
#
# Выход 0 — можно пушить, 1 — нельзя.
#   • стенд не поднят (облачная сессия, Docker выключен) — предупреждение и 0:
#     ту же проверку на чистой базе делает CI (.github/workflows/ci.yml, задача rls);
#   • в ветке есть миграция, которой нет в локальной базе, — 1: проверка прошла бы
#     по старой схеме и новую таблицу не увидела бы вовсе (нужен npm run db:reset);
#   • qa:rls красный — 1.
cd "$(dirname "$0")/.." || exit 1
CONTAINER="${KEPWISE_DB_CONTAINER:-supabase_db_kepwise}"

if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$CONTAINER"; then
  echo "pre-push: ⚠ локальный стенд не поднят — изоляция фирм (qa:rls) здесь НЕ проверена."
  echo "pre-push:   её проверит CI (задача rls); красный статус — чинить сразу."
  exit 0
fi

applied=$(docker exec -i "$CONTAINER" psql -U postgres -d postgres -t -A \
  -c "select version from supabase_migrations.schema_migrations" 2>/dev/null) || {
  echo "pre-push: не удалось прочитать список миграций локальной базы"
  exit 1
}
missing=""
for f in supabase/migrations/*.sql; do
  v=$(basename "$f" | cut -c1-14)
  printf '%s\n' "$applied" | grep -qx "$v" || missing="$missing
  $(basename "$f")"
done
if [ -n "$missing" ]; then
  echo "pre-push: в локальной базе нет миграций этой ветки:$missing"
  echo "pre-push: изоляцию по старой схеме проверять бессмысленно — npm run db:reset, сид, затем push."
  exit 1
fi

npm run qa:rls --silent
