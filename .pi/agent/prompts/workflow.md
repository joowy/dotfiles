---
description: Run a JavaScript workflow from ~/.pi/agent/codemode-workflows that dispatches agents
argument-hint: "<workflow> [input]"
---

Call the `run_workflow` tool once with `workflow` set to `$1` and `input` set to the text below. Do not run the workflow steps yourself.

Input text: ${@:2}

When the tool returns, give me a short summary: the final status, what the fixer changed, and any findings that remain.
