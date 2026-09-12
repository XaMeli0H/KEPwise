#!/bin/sh
# Сверено ли облако: нет ли в supabase/migrations/ файла новее, чем
# «Применено по» в supabase/CLOUD.md. Выход 0 — можно пушить зависимый код,
# 1 — сначала миграцию в облако и `npm run qa:cloud`.
# Зовут: .githooks/pre-push (push в main) и .claude/hooks/guard-bash.sh.
cd "$(dirname "$0")/.." || exit 1
applied=$(grep -o 'Применено по:\*\* `[0-9]\{14\}' supabase/CLOUD.md 2>/dev/null | grep -o '[0-9]\{14\}')
if [ -z "$applied" ]; then
  echo "supabase/CLOUD.md: нет строки «Применено по» — сверь облако: npm run qa:cloud"
  exit 1
fi
pending=$(ls supabase/migrations/*.sql | sed 's#.*/##' | awk -v a="$applied" 'substr($0,1,14) > a { print "  " $0 }')
if [ -n "$pending" ]; then
  echo "В облаке не сверены миграции (Применено по: $applied):"
  echo "$pending"
  echo "Отдать миграцию пользователю → SQL Editor → npm run qa:cloud → pbpaste | npm run qa:cloud."
  exit 1
fi
exit 0
