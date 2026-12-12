---
description: Use subagents to gather context, then ask clarifying questions
---

Based on our discussion and my intent, launch focused context-gathering agents before planning or implementing.

Use the `Agent` tool with `Explore` agents to inspect the relevant local files, existing patterns, constraints, tests, and likely integration points. When external docs, recent sources, ecosystem context, or primary evidence would improve the answer, gather it yourself using the `ketch` skill and direct fetches.

Dispatch 3 `Explore` agents in parallel (one tool-call block), each from a different angle: implementation path (where the change lands, patterns to follow), constraints and risk (callers, tests, edge cases), and prior art (similar code, git history, docs). Give each a specific meta prompt for its angle. Ask them to return concise findings with file paths plus the remaining clarification questions that matter for implementation confidence.

After they return, synthesize what we know and use the `ask_user_question` tool to ask me the unresolved questions needed to reach a shared understanding.

$@
