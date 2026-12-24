#!/bin/bash
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
limit=10000
failures=0

check() {
	if [[ "$2" == "$3" ]]; then
		echo "ok    $1"
	else
		echo "FAIL  $1: expected '$2', got '$3'"
		failures=$((failures + 1))
	fi
}

repo() {
	git init -q "$work/$1"
	[[ -z "${2:-}" ]] || git -C "$work/$1" remote add origin "$2"
}

inject() {
	local plugin=$1 event=$2 dir=$3 command
	command=$(jq -r --arg event "$event" '.hooks[$event][0].hooks[0].command' "$root/plugins/$plugin/hooks/hooks.json")
	jq -n --arg event "$event" --arg cwd "$work/$dir" '{hook_event_name: $event, cwd: $cwd}' |
		CLAUDE_PLUGIN_ROOT="$root/plugins/$plugin" bash -c "$command"
}

cat > "$work/config.json" <<'JSON'
{"repos": {"me/mod": {"minecraft": {}}, "me/plugin": {"runelite": {}}, "me/site": {}}}
JSON
export GRABARTLEY_PLUGINS_CONFIG="$work/config.json"

repo mod git@github.com:me/mod.git
repo plugin https://github.com/me/plugin.git
repo site https://github.com/me/site
repo unlisted git@github.com:me/unlisted.git
repo ssh-port ssh://git@ssh.github.com:443/me/mod.git
repo no-remote
git -C "$work/mod" -c user.name=test -c user.email=test@example.com commit -q --allow-empty -m start
git -C "$work/mod" worktree add -q "$work/mod-worktree"
mkdir "$work/no-repo" "$work/mod/nested"

expected() {
	case "$1:$2" in
		dev-workflow:mod | dev-workflow:mod/nested | dev-workflow:mod-worktree | dev-workflow:ssh-port | dev-workflow:plugin | dev-workflow:site) echo yes ;;
		minecraft-modding:mod | minecraft-modding:mod/nested | minecraft-modding:mod-worktree | minecraft-modding:ssh-port | runelite-dev:plugin) echo yes ;;
		*) echo no ;;
	esac
}

for plugin in dev-workflow minecraft-modding runelite-dev; do
	standards="$root/plugins/$plugin/standards.md"
	size=$(LC_ALL=en_US.UTF-8 wc -m < "$standards" | tr -d ' ')
	check "$plugin standards fit in $limit characters ($size)" yes "$([[ $size -lt $limit ]] && echo yes || echo no)"

	for event in SessionStart SubagentStart; do
		for dir in mod mod/nested mod-worktree ssh-port plugin site unlisted no-remote no-repo; do
			output=$(inject "$plugin" "$event" "$dir")
			check "$plugin $event in $dir" "$(expected "$plugin" "$dir")" "$([[ -n "$output" ]] && echo yes || echo no)"
			[[ -n "$output" ]] || continue
			check "$plugin $event in $dir names its event" "$event" "$(jq -r .hookSpecificOutput.hookEventName <<<"$output")"
			check "$plugin $event in $dir carries the whole file" "$(cat "$standards")" "$(jq -r .hookSpecificOutput.additionalContext <<<"$output")"
		done
	done
done

GRABARTLEY_PLUGINS_CONFIG="$work/missing.json"
check "nothing without a config file" "" "$(inject dev-workflow SessionStart mod)"

echo "not json" > "$work/broken.json"
GRABARTLEY_PLUGINS_CONFIG="$work/broken.json"
check "nothing with a broken config file" "" "$(inject dev-workflow SessionStart mod 2>/dev/null)"

[[ $failures -eq 0 ]] || { echo "$failures failed"; exit 1; }
echo "all passed"
