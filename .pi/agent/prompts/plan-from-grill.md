---
description: Plan from a grill note, then review the plan through 4 lenses in a loop (no implementation)
argument-hint: path to a grill note
---

# Plan from a grill note

Stage 3 of the project flow, after `/project promote`. Runs the `plan-from-grill-wf` workflow through the `run_workflow` tool: Explore → Plan → review by grill fidelity, codebase feasibility, simplicity, and risk & ops. Loops until there are no blocking findings, max 3 rounds. The plan maps each **Acceptance criteria** item to a Verification step and carries every **Risks accepted** item into Risks and trade-offs; the fidelity lens blocks on either gap, including a criterion only partly covered.

Note: $ARGUMENTS

## Step 1: Pick the note

- If a path was given, use it.
- With no argument and the cwd under `~/projects/<slug>/`, use the grill note that `/home/joey/obsidian/03-projects/<slug>/01-<slug>-index.md` links.
- Otherwise stop and ask for a path with the `ask_user_question` tool.

Stop if the note has no `## Plan inputs` section. Tell the user to run `/grill-plan` or add the section by hand.

The note is **inside a project** when it sits in `03-projects/<slug>/` next to `01-<slug>-index.md`. Later steps use this.

## Step 2: Build the repo list

Read **Repos** under `## Plan inputs`. For an older note without it, read **Repo paths** and treat each path as given.

- A `change` repo maps to `~/projects/<slug>/<name>` if that path exists, otherwise to `~/repos/<name>`. `<name>` is the last part of its path.
- An `in-place` repo is passed as given.

Check that each path exists. If any are missing, list them and stop.

## Step 3: Run the workflow

Call the `run_workflow` tool with `workflow` set to `plan-from-grill-wf` and `input` set to this JSON text:

```json
{"notePath": "<absolute note path>", "repos": ["<absolute repo path>", "..."], "indexPath": "<absolute index note path>"}
```

Pass `indexPath` only when the note is inside a project.

The tool returns JSON text with `plan`, `unresolved`, `nits`, `rounds` and `neverReviewed`. Do not run explore, plan, or review yourself. If the result has an `error` field, show it and stop.

## Step 4: Write the plan note

Path: `<grill note folder>/<YYYY-MM-DD>-<slug>-plan.md`, where `<slug>` is the grill note's slug without the date prefix and `-grill` suffix. If that file exists, append `-2`, `-3`, and so on. Never overwrite.

Tags: `context/personal` when inside a project, or `raw` for a note in `raw/`. The note type is the `type: plan` key, never a `type/` tag. Write any angle-bracket placeholder in vault text in backticks.

````
---
type: plan
tags:
  - <tags as above>
created: <YYYY-MM-DDTHH:mm>
updated: <same as created>
status: draft
repos:
  - <absolute repo path>
---

# Plan: <title>

Source: [[<grill note filename without .md>]]

> To approve: fill in every `Decision:` line under Unresolved, then set `status: approved`. Then run <next command>

<result.plan>

## Unresolved

<"None" if result.unresolved is empty. Otherwise two groups. Leave a group out if it is empty.>

### Contested

<one block per item whose why is "contested by reviser">

### For Joey to decide

<one block per other item>

<each block in this shape:>

#### <short issue title>
- Issue: <issue>
- Lenses: <lenses>
- Why you decide: <reason>
- Decision:

## Nits

<result.nits, grouped by lens>

## Review log

<one line per entry in result.rounds: lenses run, blocking count, nit count, any failed lenses. Then list result.neverReviewed, if any.>
````

`<next command>` is `/project handoff`, run from `~/projects/<slug>`, when inside a project. Otherwise it is `/implement-plan <plan note path>`.

Inside a project, also add `- [[<plan stem>]] — plan` under the index note's `## Notes` heading, then run the vault checks from `/home/joey/obsidian` and fix any failure:

- `uv run --locked --project .scripts/frontmatter note-frontmatter check 03-projects/<slug> 03-projects/01-projects-index.md`
- `uv run --script ~/.config/mise/scripts/validate_index_notes.py --only 03-projects/`

## Step 5: Report

Print the plan note path, how many rounds ran, and the unresolved items. Don't print the full plan. Tell the user the plan is a draft: they review it in Obsidian, fill in each `Decision:` line, set `status: approved`, then run `<next command>` from Step 4 in a new session.

## Constraints

- Read-only apart from the plan note and the index note link. Do not implement the plan.
- Never write `status: approved`. Only the user approves.
