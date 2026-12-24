#!/bin/bash
set -euo pipefail

section="${1:-}"
config="${GRABARTLEY_PLUGINS_CONFIG:-$HOME/.grabartley-plugins/config.json}"
input=$(cat)
event=$(jq -r .hook_event_name <<<"$input")
cwd=$(jq -r .cwd <<<"$input")

[[ -f "$config" ]] || exit 0
remote=$(git -C "$cwd" remote get-url origin 2>/dev/null) || exit 0
slug=$(sed -E 's#/$##; s#\.git$##; s#^.*[:/]([^/]+/[^/]+)$#\1#' <<<"$remote")
jq -e --arg slug "$slug" --arg section "$section" \
  '.repos[$slug] | . != null and ($section == "" or has($section))' "$config" >/dev/null || exit 0

jq -n --arg event "$event" --rawfile standards "$CLAUDE_PLUGIN_ROOT/standards.md" \
  '{hookSpecificOutput: {hookEventName: $event, additionalContext: $standards}}'
