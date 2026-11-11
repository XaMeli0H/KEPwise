#!/bin/zsh
# install.sh <UDID> <ключ> <папка сборки> — ставит в симулятор сборку оболочки, которая смотрит
# на локальный сайт через помощника входа (scripts/showcase/sim-session.ts).
# Правится СОБРАННЫЙ бандл во временной копии; репозиторий и исходная сборка не меняются.
set -e
U=$1; KEY=$2; DD=$3
SRC="$DD/Build/Products/Debug-iphonesimulator/App.app"
[ -d "$SRC" ] || { echo "нет сборки: $SRC"; exit 1; }
TMP=$(mktemp -d)/App.app
cp -R "$SRC" "$TMP"
python3 - "$TMP/capacitor.config.json" "$KEY" "${SIM_SESSION_PORT:-4600}" <<'PY'
import json, sys
p, key, port = sys.argv[1:4]
c = json.load(open(p))
c["server"]["url"] = f"http://localhost:{port}/s/{key}"
c["server"]["allowNavigation"] = ["localhost", "127.0.0.1", "kepwise.de", "*.kepwise.de"]
c["server"]["cleartext"] = True
json.dump(c, open(p, "w"), indent=1)
PY
/usr/libexec/PlistBuddy -c "Add :NSAppTransportSecurity dict" -c "Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool true" "$TMP/Info.plist" >/dev/null
xcrun simctl bootstatus "$U" -b >/dev/null 2>&1 || xcrun simctl boot "$U"
xcrun simctl install "$U" "$TMP"
rm -rf "$(dirname "$TMP")"
echo "installed on $U as $KEY"
