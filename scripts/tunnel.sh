#!/bin/zsh
# KEPwise public tunnel — exposes the local prod server (:3000) over a free
# cloudflare quick tunnel so the team can reach it from a phone on any network
# (no account needed). Kept alive by the com.kepwise.tunnel LaunchAgent.
#
# The URL is RANDOM and changes whenever this tunnel restarts (e.g. Mac reboot).
# Read the current URL with:
#   grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' ~/Library/Logs/kepwise-tunnel.log | tail -1
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
exec cloudflared tunnel --url http://localhost:3000
