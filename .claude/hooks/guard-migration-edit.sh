#!/bin/sh
# PreToolUse(Edit|Write|MultiEdit): миграцию, которая уже в облаке, задним числом не правим.
input=$(cat)
fp=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
case "$fp" in
  */supabase/migrations/*.sql|supabase/migrations/*.sql) ;;
  *) exit 0 ;;
esac
[ -f "$fp" ] || exit 0   # новый файл — пожалуйста
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
applied=$(grep -o 'Применено по:\*\* `[0-9]\{14\}' "$root/supabase/CLOUD.md" 2>/dev/null | grep -o '[0-9]\{14\}')
[ -n "$applied" ] || exit 0
name=$(basename "$fp")
v=${name%%_*}
if [ "$v" \> "$applied" ]; then
  exit 0   # ещё не в облаке — локально править можно (потом npm run db:reset)
fi
echo "Миграция $name уже применена в облаке (Применено по: $applied). Задним числом не правим: любое изменение схемы — новая миграция следующим номером (скилл new-migration)." >&2
exit 2
