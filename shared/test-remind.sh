#!/bin/bash
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)/plugins/dev-workflow"
command=$(jq -r '.hooks.PostToolBatch[0].hooks[0].command' "$root/hooks/hooks.json")
failures=0

call() {
	jq -n --arg tool "$1" --arg field "$2" --arg value "$3" '{tool_name: $tool, tool_input: {($field): $value}}'
}

check() {
	local name=$1 moment=$2 expected got
	shift 2
	expected=$(jq -r --arg moment "$moment" '.[] | select(.moment == $moment).say' "$root/reminders.json")
	got=$(printf '%s\n' "$@" | jq -s '{hook_event_name: "PostToolBatch", tool_calls: .}' |
		CLAUDE_PLUGIN_ROOT="$root" bash -c "$command" |
		jq -r 'select(.hookSpecificOutput.hookEventName == "PostToolBatch").hookSpecificOutput.additionalContext')
	if [[ -n "$expected" && "$got" == "$expected" ]]; then
		echo "ok    $name"
	else
		echo "FAIL  $name: expected the '$moment' reminder, got '$got'"
		failures=$((failures + 1))
	fi
}

bash_call() { call Bash command "$1"; }

check "git commit" "handing over" "$(bash_call 'cd repo && git commit -m "feat: add a door"')"
check "git push in another folder" "handing over" "$(bash_call 'git -C ../repo push origin main')"
check "gh pr merge" "handing over" "$(bash_call 'gh pr merge 12 --squash')"
check "file sent to the user" "handing over" "$(call SendUserFile caption done)"
check "end of a turn" "handing over" "$(call mcp__ccd_turn__wrap_up title done)"
check "git log" "anything else" "$(bash_call 'git log --oneline')"

check "reading a picture" "looking" "$(call Read file_path /tmp/shot.PNG)"
check "model render" "looking" "$(call mcp__bbmodel__bbmodel_render path door.bbmodel)"
check "browser screenshot" "looking" "$(call mcp__playwright__browser_take_screenshot type png)"
check "reading code" "anything else" "$(call Read file_path /repo/Door.java)"

check "gradle test" "testing" "$(bash_call './gradlew test --tests DoorTest')"
check "test run after a cd on its own line" "testing" "$(bash_call $'cd /repo\n./gradlew runGametest')"
check "CI checks" "testing" "$(bash_call 'gh pr checks 12 --watch')"
check "searching for a test" "anything else" "$(bash_call 'grep -rn DoorTest src')"

check "subagent" "handing off or waiting" "$(call Agent prompt review)"
check "sleep" "handing off or waiting" "$(bash_call 'sleep 60; tail log')"

check "editing a doc" "writing" "$(call Edit file_path /repo/README.md)"
check "writing a doc from the shell" "writing" "$(bash_call $'cat > docs/doors.md <<EOF\ndoors\nEOF')"
check "reading a doc" "anything else" "$(call Read file_path /repo/README.md)"

check "editing code" "changing code" "$(call Edit file_path /repo/Door.java)"
check "sed edit" "changing code" "$(bash_call "sed -i '' 's/a/b/' Door.java")"
check "script edit" "changing code" "$(bash_call $'python3 - <<EOF\nPath("Door.java").write_text(code)\nEOF')"
check "sed read" "anything else" "$(bash_call "sed -n '1,20p' Door.java")"

check "a tool with no command or file" "anything else" "$(call WebSearch query doors)"
check "a mixed round gets the most important reminder" "handing over" \
	"$(call Read file_path /repo/Door.java)" "$(call Edit file_path /repo/Door.java)" "$(bash_call 'git push')"
check "an edit beside a handoff" "changing code" "$(call Edit file_path /repo/Door.java)" "$(call Agent prompt review)"
check "code and docs edited together" "changing code" "$(call Edit file_path /repo/README.md)" "$(call Edit file_path /repo/Door.java)"
check "an edit then a test run in one command" "changing code" "$(bash_call $'sed -i "" s/a/b/ Door.java\n./gradlew test')"

[[ $failures -eq 0 ]] || { echo "$failures failed"; exit 1; }
echo "all passed"
