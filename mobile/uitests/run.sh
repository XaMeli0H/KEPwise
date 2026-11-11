#!/bin/zsh
# run.sh <UDID> <сценарий.json> <папка итога> — прогоняет сценарий в симуляторе.
# Нужна собранная тест-сборка: KW_XCTESTRUN — путь к .xctestrun (см. README).
U=$1; SCENARIO=$2; OUT=$3
[ -f "$KW_XCTESTRUN" ] || { echo "KW_XCTESTRUN не задан или файла нет"; exit 1; }
mkdir -p "$OUT"; rm -rf "$OUT/result.xcresult" "$OUT/result.json"
env TEST_RUNNER_KW_SCENARIO="$SCENARIO" TEST_RUNNER_KW_OUT="$OUT" TEST_RUNNER_KW_BUNDLE="${KW_BUNDLE:-de.kepwise.app}" \
  xcodebuild test-without-building -xctestrun "$KW_XCTESTRUN" -destination "platform=iOS Simulator,id=$U" \
  -resultBundlePath "$OUT/result.xcresult" > "$OUT/xcodebuild.log" 2>&1
# Уменьшенные копии снимков — их удобно смотреть и пересылать.
for f in "$OUT"/*.png(N); do
  sips -s format jpeg -s formatOptions 78 -Z ${KW_VIEW_SIZE:-1400} "$f" --out "${f%.png}.jpg" >/dev/null 2>&1
  # Исходники по 1–3 МБ: сотня снимков съедает диск. Нужны в полном размере — KW_KEEP_PNG=1.
  [ -n "$KW_KEEP_PNG" ] || rm -f "$f"
done
rm -rf "$OUT/result.xcresult"
python3 - "$OUT/result.json" <<'PY'
import json, sys, os
p = sys.argv[1]
if not os.path.exists(p):
    print("НЕТ result.json — смотри xcodebuild.log"); sys.exit(1)
for r in json.load(open(p)):
    print(f"{'ok  ' if r['ok'] else 'FAIL'} {r['i']:>2} {r['op']:<11} {r['ms']:>6} ms  {r['note']}")
PY
