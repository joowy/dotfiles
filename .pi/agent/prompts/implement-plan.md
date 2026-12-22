---
description: Carry out an approved plan note in this session, then verify, review and fix, and verify again
argument-hint: <path to an approved plan note>
---

# Implement a plan

Carries out one plan note written by `/plan-from-grill`. Use it for a plan outside a project, or for a project with no change repos. A project with change repos uses `/project handoff`.

Plan: $ARGUMENTS

## Step 1: Check the plan

Do this before any other work:

1. Run `~/bin/project check-plan <plan path>` with the one path that was given. If no path or several paths were given, stop and ask for one. Do not guess a path or search for another plan.
2. If it exits with an error, change nothing, show every failed check it printed, and stop. Never fix a failed check yourself, set the status or fill in a `Decision:` line, even when asked to continue: only Joey approves.
3. If it prints `route: project-handoff`, the project has a change repo. Stop and point to `/project handoff`, run from `~/projects/<slug>`.

Keep its output. Step 2 uses the grill note path, the repo roles and the modified files.

## Step 2: Prepare

1. Read the whole plan and the grill note on the `source:` line of the `check-plan` output. If that note was not found, say so in the summary. A filled-in `Decision:` wins over the plan text, and the plan wins over the grill note.
2. Read the `AGENTS.md` of each repo.
3. The files that `check-plan` lists as already modified are Joey's work: keep them out of your changes, and ask before you edit one. Keep this list for the review.
4. Print a short summary: the steps, the ones that need Joey, and anything that blocks the start.

## Step 3: Carry out the steps

- Follow `## Steps` in order. Finish and check each step before the next one.
- Respect every gate in the plan. If a step needs Joey or an unmet condition, stop there and say what is needed.
- Stay inside the plan. Do nothing listed under `## Out of scope`. Nits are optional: apply one only when it fits the plan and adds no scope, and report it.
- If the plan does not match reality, fix small differences such as a moved line and report them. For anything that changes scope, a decision or a risk, stop and ask with the `ask_user_question` tool.
- A `context` repo is read-only.
- Do not commit, push or open a PR unless a plan step says so. Never force-push.
- Do not edit the plan note, unless a plan step says so.
- Some plans have a **last check** that no edit may follow, such as a before-and-after comparison. Leave every last check for Step 6, even when it is listed as a plan step.

## Step 4: Verify before the review

1. Run every check in `## Verification`, except the last checks.
2. If you edited the vault, also run its checks. Inside a project, run `~/bin/project check-vault <slug>`. Otherwise follow the vault's `AGENTS.md`. If the plan gives its own command for this check, use that one.
3. If a check fails, fix the cause inside the plan's scope, then run that check and every check the fix could affect again. Try at most 3 times per check. If it still fails, stop before the review and report it.

Mark a check as passed only when you saw it pass. A check that only Joey can do is `not checked`, and does not stop the review.

## Step 5: Review and fix

Skip this step only if you changed no files. Call the `run_workflow` tool once with `workflow` set to `review-lenses` and `input` set to plain text that holds:

- The plan path, and that the work must match the plan, with each filled-in `Decision:` winning over the plan text.
- The absolute path of every file you created, edited or deleted, with one line on what changed. Say that these files are the whole review target.
- The files that were already modified before you started. Say that they are Joey's work: not to be reviewed or edited.
- Limits for every agent: edit only the files in the review target, stay inside the plan's scope, never fill in a `Decision:` line or change an approval status, and do not stage, commit or push.
- Every command limit in the plan, such as read-only rules or test suites that must not run.
- For files in the vault: Git does not work there, so read the files directly.

The workflow runs 3 lenses (correctness, simplicity and tests). A Fixer agent fixes the P0 and P1 findings, and new reviewers check again, for at most 3 rounds. Do not review the work yourself and do not start a second loop.

When it returns:

- `clean`: go on.
- `clean, but some reviewers failed`: go on, and report each failed lens as not reviewed.
- Blocking findings remain, or an error: go on to Step 6, but do not call the work finished. Report what is left.
- Check that the Fixer changed only files in the review target. Report any other change, and do not undo it without asking.

## Step 6: Verify after the review

1. If any file changed during the review, repeat Step 4 in full. If nothing changed, the Step 4 results still stand.
2. If a check still fails after 3 tries, skip to Step 7 and report it.
3. Run the last checks. Edit nothing after them. If one fails, report it.

Do not run the review again. List every fix you made in this step as not reviewed.

## Step 7: Report

- One line per acceptance criterion: passed, failed or not checked, with the evidence from the latest run of its check.
- The review: its final status, the blocking count per round, what the Fixer changed or rejected, the blocking findings left, and every lens that did not run.
- The files changed, per repo, and that they are uncommitted.
- Differences from the plan, and any nits applied.
- What is left for Joey.

If you stopped early, name the step you stopped at and what is needed to continue.
