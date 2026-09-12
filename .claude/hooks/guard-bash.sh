#!/bin/sh
# PreToolUse(Bash): три запрета из AGENTS.md, которые раньше держались на памяти.
#
# Смотрим на голову каждой команды в цепочке (после ; | && ||, без env-префиксов),
# а не на подстроку: иначе heredoc с текстом «vercel --prod» в документации
# блокировал сам себя. Цикл вынесен в функцию: bash 3.2 (macOS /bin/sh) не
# разбирает case-паттерны внутри $( … ).
input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')
[ -n "$cmd" ] || exit 0
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"

# По строке на сегмент: "<head> <sub> <есть --prod?> <есть --no-verify?>"
segment_heads() {
  printf '%s\n' "$cmd" | tr ';|&' '\n' | while IFS= read -r seg; do
    # shellcheck disable=SC2086
    set -- $seg
    while [ $# -gt 0 ]; do
      case "$1" in
        *=*|sudo|timeout) shift ;;
        *) break ;;
      esac
    done
    [ $# -gt 0 ] || continue
    head=$1; sub=${2:-}
    if [ "$head" = npx ]; then head=$sub; sub=${3:-}; fi
    if [ "$head" = git ] && [ "$sub" = -C ]; then sub=${4:-}; fi
    prod=0; nv=0
    case " $seg " in
      *" --prod "*|*" --prod="*) prod=1 ;;
    esac
    case " $seg " in
      *" --no-verify "*) nv=1 ;;
    esac
    printf '%s %s %s %s\n' "$head" "$sub" "$prod" "$nv"
  done
}
heads=$(segment_heads)

if printf '%s\n' "$heads" | grep -q '^vercel deploy \|^vercel .* 1 [01]$'; then
  echo "vercel --prod вручную не вызывать: push в main уже деплоит прод, второй деплой будет дублем (AGENTS.md)." >&2
  exit 2
fi

if printf '%s\n' "$heads" | grep -q '^git push [01] 1$'; then
  echo "--no-verify обходит шлагбаум pre-push. Это решение человека, не агента: скажи, что упало, и почему хочешь обойти." >&2
  exit 2
fi

if printf '%s\n' "$heads" | grep -q '^git push '; then
  branch=$(git -C "$root" rev-parse --abbrev-ref HEAD 2>/dev/null)
  pushes_main=0
  if [ "$branch" = main ]; then pushes_main=1; fi
  case " $cmd " in
    *" main "*|*":main "*) pushes_main=1 ;;
  esac
  if [ "$pushes_main" = 1 ]; then
    if ! out=$(sh "$root/scripts/cloud-sync-check.sh" 2>&1); then
      echo "$out" >&2
      echo "Push в main заблокирован: код, зависящий от миграции, не уходит на прод раньше самой миграции." >&2
      exit 2
    fi
  fi
fi
exit 0
