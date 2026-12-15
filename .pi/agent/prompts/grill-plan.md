---
description: Grill an idea, then capture it as a note ready for /project promote
argument-hint: <what you want to build or change>
---

# Grill, then capture for planning

Stage 1 of the project flow: `/grill-plan` → `/project promote` → `/plan-from-grill` → `/project handoff` → the repo framework → `/project review`. Use when an idea is headed toward implementation. For a grill that won't turn into a plan, use `/grill-me` alone.

Topic: $ARGUMENTS

If no topic was given, ask what to grill with the `ask_user_question` tool instead of guessing.

## Step 1: Grill

Load the `grill-me` skill (`~/.claude/skills/grill-me/SKILL.md`) and apply it to the topic and follow it until you and the user reach a shared understanding. Ask about anything below that hasn't come up:

- **Intent**: why this work matters.
- **Expected outcome**: what is true when it's done.
- **Acceptance criteria**: testable, one `- [ ]` line each.
- **Risks accepted**: one bullet per risk with its reason, or "None".
- **Slug**: you propose it, the user confirms it. It names the task, never the repo. It must match `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` and be at most 32 characters.
- **Branch type**: `feat`, `fix` or `chore`. Default `feat`.
- **Repos and their roles**: you propose them from `~/repos` and the vault, and the user confirms them. A `change` repo gets a worktree and a handoff. An `in-place` repo (the vault, `~/.config/mise`) is edited on main. A `context` repo gets a detached, read-only worktree for reading and no handoff. The vault and `~/.config/mise` are always in-place, never context.

## Step 2: Capture

Load the `capture-raw-note` skill (`~/.claude/skills/capture-raw-note/SKILL.md`) and write the note with these extra requirements:

- The filename is `<YYYY-MM-DD>-<slug>-grill.md`, using the confirmed Slug.
- Frontmatter has `created: YYYY-MM-DDTHH:mm` and `updated:` with the same value (date and time). This overrides the skill; the skill file itself is unchanged.
- Frontmatter has `type: grill` instead of the skill's `type: idea`.
- Tags are only `raw` and `context/personal`. Write no `type/` or `status/` tags: the note moves into the project folder on promote, and the vault's frontmatter check rejects them there.
- On top of the usual free-form body, the note has a `## Plan inputs` section with these labels, in this order. Each label is a line of its own, `**Label**`, with its content on the lines below:
  - Slug
  - Branch type
  - Repos: one bullet per repo, `` `<abs path>`: change|in-place|context — <one line> ``
  - Goal
  - Intent
  - Expected outcome
  - Acceptance criteria: `- [ ]` lines
  - Risks accepted
  - Decisions
  - Out of scope
  - Open questions
- Write any angle-bracket placeholder in backticks, so the vault's HTML check passes.

## Step 3: Hand off

Print the exact next command:

```
/project promote <absolute note path>
```

Stop there until the user has read the note. Do not promote or plan yourself.
