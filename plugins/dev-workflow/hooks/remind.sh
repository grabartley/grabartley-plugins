#!/bin/bash
set -euo pipefail

jq --slurpfile reminders "$CLAUDE_PLUGIN_ROOT/reminders.json" '
	[.tool_calls[] | "\(.tool_name) \(.tool_input.command // .tool_input.file_path // "")"] as $calls
	| first($reminders[0][] | select(.when as $when | any($calls[]; test($when; "pi"))))
	| {hookSpecificOutput: {hookEventName: "PostToolBatch", additionalContext: .say}}'
