"""What the hooks need to know about the AI tool that calls them: Claude Code or Antigravity.

Claude Code is set up in .claude/settings.json, Antigravity in .agents/hooks.json. Both send JSON
on stdin, with different names, and want different answers.
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.realpath(__file__))))


class Call:
    def __init__(self):
        data = json.load(sys.stdin)
        self.antigravity = "conversationId" in data
        if self.antigravity:
            tool = data.get("toolCall") or {}
            args = tool.get("args") or {}
            self.event = data.get("hookEventName", "")
            self.session = data["conversationId"]
            self.command = args.get("CommandLine", "")
            # Path in version 2, the other names in older versions.
            self.path = args.get("Path") or args.get("TargetFile") or args.get("AbsolutePath") or ""
            if self.path and not os.path.isabs(self.path):
                self.path = os.path.join(data.get("cwd") or ROOT, self.path)
        else:
            args = data.get("tool_input") or {}
            self.event = data.get("hook_event_name", "")
            self.session = data.get("session_id", "")
            self.command = args.get("command", "")
            self.path = args.get("file_path", "")

    def nothing(self):
        """Go on as usual, with the usual permission questions."""
        if self.antigravity:
            print("{}")
        sys.exit(0)

    def decide(self, decision, reason):
        """Before a tool runs: "deny" or "ask"."""
        if self.antigravity:
            print(json.dumps({"decision": "force_ask" if decision == "ask" else decision, "reason": reason}))
        else:
            print(json.dumps({"hookSpecificOutput": {
                "hookEventName": "PreToolUse", "permissionDecision": decision,
                "permissionDecisionReason": reason}}))
        sys.exit(0)

    def tell(self, text):
        """Gives the model a text. Antigravity takes one only before a model call (PreInvocation)."""
        if self.antigravity:
            print(json.dumps({"injectSteps": [{"systemMessage": {"systemMessage": text}}]}))
        else:
            print(json.dumps({"hookSpecificOutput": {
                "hookEventName": "PostToolUse", "additionalContext": text}}))
        sys.exit(0)
