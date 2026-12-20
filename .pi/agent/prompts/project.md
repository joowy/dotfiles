---
description: Run the project pipeline - promote a grill note, hand off, review, ship, or show status
argument-hint: "[promote <grill note path> | handoff | review | ship | status [<slug> | --json | --check]]"
---

# /project

Arguments: `$ARGUMENTS`

Take the first word of the arguments.

- `promote`, `handoff`, `review`, `ship`, `status`: run that section below.
- Empty: run **Bare dispatch**.
- Anything else: print these usages and stop.

```
/project                              run the next stage, or name the gate Joey owns
/project promote <grill note path>    make the index note, change worktrees and context worktrees
/project handoff                      write one handoff file per change repo
/project review                       review every change worktree, report only
/project ship                         Joey only: commit, push, open linked draft PRs
/project status [<slug>|--json|--check]
```

## Shared rules

- The vault is `/home/joey/obsidian`. Joey is the only approver and the only shipper.
- A pi session whose cwd is inside the vault cannot reach GitHub: the private folder guard hides the `gh` login there on purpose. `git fetch`, `git clone` of a private repo, `git push` and `gh` all fail with a login error. Do not investigate or work around it. A session started outside the vault (for example in `~` or `~/projects`) can reach GitHub and can still edit the vault.
- For handoff, review, ship and bare dispatch, the slug comes from the cwd, which must be under `~/projects/<slug>/`. Otherwise stop and say so. Never guess a slug.
- A change worktree is `~/projects/<slug>/<name>`, one per change repo, and it must hold the finished work. A context worktree is detached and read-only: nothing here edits, stages, commits, switches or checks out anything in it.
- The project workspace in herdr is used only when `HERDR_ENV` is `1` (see **Project workspace**).
- Angle-bracket placeholders written into vault text always go in backticks.
- Every stage stops at its first failed gate, says why, and leaves the index status where it was. Every stage is safe to rerun; a rerun is the repair. Never use `--force`.
- Ask Joey with the `ask_user_question` tool, one question at a time. Never ask in plain text.
- Never write a vault reference (note names, paths, wikilinks, the word vault) into a repo file, commit message, PR title or body, or framework spec.

### Vault checks

Every vault edit ends with these two commands, run from the vault root. Fix any failure before finishing.

```
uv run --locked --project .scripts/frontmatter note-frontmatter check 03-projects/<slug> 03-projects/01-projects-index.md
uv run --script ~/.config/mise/scripts/validate_index_notes.py --only 03-projects/
```

### Base check (handoff and review)

For every change repo in the index `## Repos`:

1. The worktree appears as a `worktree` line in `git -C ~/repos/<name> worktree list --porcelain`.
2. Its base is not `pending`, `failed` or blank.
3. `git rev-parse --verify --quiet origin/<base>` succeeds.
4. Every `<name>--*` worktree's branch has `git rev-list --count HEAD..<branch>` equal to `0`.

Report every failing repo, name the worktrees that are ahead, and print the fix: check out the top of the stack in the change worktree, or run `/project promote <grill note path>`. Never guess a base. A `<name>--*` folder missing from the worktree list is listed as a leftover for Joey to delete and does not fail the check.

### Leak grep

Run on each handoff file, and in ship on each drafted text saved under `$TMPDIR`, with the project's real grill and plan note stems filled in:

```
grep -nEi '(obsidian|vault|\[\[|03-projects|99-meta|01-<slug>-index|raw/|<grill stem>|<plan stem>)' <file>
```

Any output is a hit.

### Project workspace

Only when `HERDR_ENV` is `1`:

1. Run `herdr workspace list` and pick, with `jq`, the entries of `.result.workspaces[]` whose `label` equals `<slug>`. The id is `.workspace_id`.
2. If there is a match, reuse it. If there is more than one, use the first and warn.
3. If there is none, run `herdr workspace create --label <slug> --cwd ~/projects/<slug> --no-focus`. Take the ids from `.result.workspace.workspace_id` and `.result.root_pane.pane_id`. If either path is missing from the JSON, print the JSON and stop. Never guess an id.

Every herdr workspace or tab opened here passes `--cwd`. The agent is always started with `herdr agent start ... --kind pi --pane <root pane id of that create>`. Never close a tab.

## Bare dispatch

Read the index status, the linked plan (ask Joey which if more than one) and its status, and whether any `handoff-*.md` exists. Act on the first matching row. Never run ship.

If the cwd is not under `~/projects/<slug>/`, or the index note `03-projects/<slug>/01-<slug>-index.md` is missing, print the usages and `/grill-plan <idea>` and stop. If the index `type` is not `build`, stop with one line.

| Index status | State | Action |
|---|---|---|
| planning | no plan linked | Read `~/.pi/agent/prompts/plan-from-grill.md` and follow it with no arguments |
| planning | plan draft | Stop: "Joey approves the plan" |
| planning | plan approved, no handoff files | Run **handoff** |
| planning | plan approved, handoff files present | Stop: handoff files exist but the index says planning; check them, then set `status: in-progress` or move them aside and rerun |
| in-progress | any | Run **review** |
| implemented | any `- [ ]` left in `## Acceptance criteria` | Stop and name those criteria for Joey to tick |
| implemented | every box ticked | Stop: "Joey runs /project ship" |
| needs-review | any | Stop: "Joey marks the PRs ready" |
| any other | any | Stop with one line naming the status |

## status

Run `$HOME/bin/project-status` with the remaining arguments unchanged and print its output. It works from any folder. Never take a slug from the cwd or from a grill note; pass only what Joey typed. It is read-only, so nothing else runs after it.

## promote

Argument: the path of a grill note.

1. `test -x ~/bin/project-new` must succeed. If not, stop and print the fix: make sure `~/.config/mise/bin/project-new` exists and is executable (`~/bin` links to that folder).
2. Find the note. If the given path is gone from `raw/`, take the slug from the filename and look for the same filename under `03-projects/<slug>/`. Check that `## Plan inputs` has every label: Slug, Branch type, Repos, Goal, Intent, Expected outcome, Acceptance criteria, Risks accepted, Decisions, Out of scope, Open questions. Check that the slug matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` and is at most 32 characters, the branch type is `feat`, `fix` or `chore`, there is at least one repo, and every role is `change`, `in-place` or `context`. Otherwise stop and list what is wrong.
3. Repo preflight, only if there are change or context repos. Nothing in the vault is edited yet.
   1. For a repo missing from `~/repos`, take the URL from `[bootstrap.repos]` in `~/.config/mise/config.toml`, or ask Joey, and clone it.
   2. Run the step 5 `project-new` command with `--check` as the first argument. It writes nothing. Each line is `exists|ready|needs-fetch|failed <worktree> <branch|detached> <base|->`, and the reason for each `failed` line is on stderr.
   3. Any `failed` line: stop, print each repo with its reason, and print the fix. A missing repo or a clone that failed with a login error in a vault session means Joey creates or clones the repo, or reruns promote from pi started in `~`.
   4. Any `needs-fetch` line while `pwd -P` is inside the vault: stop. Say that this session cannot reach GitHub and that the local `origin/<base>` ref is missing for those repos. Print the fix: start pi in `~` and rerun the same `/project promote` command, or run `git -C ~/repos/<name> fetch origin <base>` in a terminal and rerun here.
4. Vault steps, in order, skipping each one already done:
   1. If the index note is missing, write it from `99-meta/templates/template-project-index.md` with the alias, `type: build`, `status: planning`, `created: YYYY-MM-DDTHH:mm` and `updated:` with the same value, `tags: [context/personal]`, Intent, Expected outcome, the criteria as `- [ ]` lines, the `## Repos` bullets, `[[<grill stem>]]` under `## Notes`, and wikilinks under `## Related` to existing vault notes about the repos (search by repo name; link only notes that exist).
   2. If the index note already existed, compare each repo bullet's role with the grill. Rewrite every bullet whose role changed into the new role's format with base `pending`. A context repo that became change gets a change bullet.
   3. If the grill note is still in `raw/`, move it into `03-projects/<slug>/`.
   4. If `03-projects/01-projects-index.md` does not link the index note, add `- [[01-<slug>-index|<slug>]]` under `## Projects`.
   5. Run the vault checks.
5. If there are change or context repos, run `~/bin/project-new` once for all of them. Change repos are positional; each context repo is a `-c` argument.

   ```
   ~/bin/project-new <slug> -t <branch type> [-c <context name>[=<base>]]... <change name>[=<base>]...
   ```

   Repo bullets use these formats:

   - change: `` - `<name>`: change - branch `<type>/<slug>`, base `pending`, worktree `~/projects/<slug>/<name>` - <change line> ``
   - context: `` - `<name>`: context - detached, base `pending`, worktree `~/projects/<slug>/<name>` - read only - <line> ``
   - in-place: `` - `<name>`: in-place - edited on main - <change line> ``

   Each output line is `created|exists|failed <worktree> <branch|detached> <base|-> [stale]`; `detached` marks a context worktree. `stale` means `git fetch` failed and the worktree was made from the local `origin/<base>`, which may be behind GitHub. Treat it as created and name those repos in step 6. Rewrite each change and context bullet's base from it: `origin/<base>` for `created` or `exists`, `failed` for `failed`. The last line is `written|unchanged <path to project AGENTS.md>`; that file is regenerated on every run. Run the vault checks.
6. Print what happened, including any `stale` repos with the note that their base may be behind GitHub, then start the next step:
   - Any repo failed: print the error and `/project promote <new grill path>` as the retry.
   - No change or context repos: print `/plan-from-grill <new grill path>` and note that herdr was skipped because there is no project folder.
   - Otherwise, when `HERDR_ENV` is `1` and `~/projects/<slug>` exists: find or create the project workspace. If `herdr agent list` has an entry in `.result.agents[]` whose `workspace_id` is that workspace and whose `cwd` is `~/projects/<slug>`, print that the plan session is already running and stop. In a reused workspace run `herdr tab create --workspace <id> --cwd ~/projects/<slug> --label plan --no-focus` and take `.result.root_pane.pane_id` (a workspace created in this stage uses its root pane). Run `herdr agent start <slug> --kind pi --pane <pane id>`, then `herdr agent prompt <slug> "/plan-from-grill"`. Print the workspace label. If a herdr command fails, print the error and the no-herdr lines.
   - Without herdr: print `cd ~/projects/<slug>` and `/plan-from-grill`.

## handoff

1. Take the slug from the cwd and the plan note linked from the index `## Notes`. If more than one plan is linked, ask which.
2. Check the gate and refuse, saying why, if either fails: the plan's frontmatter has `status: approved`, and every item under `## Unresolved` has a non-empty `Decision:` line (or the section says None). Only Joey approves. Never set `status: approved` or fill a `Decision:` line unless Joey says to.
3. Run the base check.
4. If any `~/projects/<slug>/handoff-*.md` already exists, stop, list the files and write nothing.
5. Draft one handoff per change repo, in plain text that stands on its own:
   - the repo's scope
   - contracts with sibling repos, named by repo and worktree path
   - its place in the order
   - the full text of each criterion it serves
   - the Decisions that apply
   - its branch and `origin/<base>`, with the line "diff your work against origin/<base>"
   - the line "keep the finished work checked out in ~/projects/<slug>/<name>; if you build a stack of branches, check out the top one there. Put any extra worktrees at ~/projects/<slug>/<name>--<suffix>. Review reads only ~/projects/<slug>/<name>."
6. Paraphrase check: for each draft make one `Agent` tool call with `agent: Explore` and `worktree_path` set to that repo's change worktree, all in parallel in one tool-call block. The prompt gives only the draft text; says to read nothing else, create, edit or delete no files, and stage, commit or push nothing; asks it to state what the file asks for and how the repo works today according to the file; and asks it to list as blocking each section it cannot paraphrase and each term only the project knows. Fix the blocking items and run the check once more. If anything is still blocking, write no files and show Joey the findings.
7. Write each draft to `~/projects/<slug>/handoff-<name>.md`, then run the leak grep on each. Rewrite any hit.
8. Set the index note to `status: in-progress` and run the vault checks.
9. If `HERDR_ENV` is `1`, find or create the project workspace, then open one herdr tab per change worktree in plan order:

   ```
   herdr tab create --workspace <id> --cwd ~/projects/<slug>/<name> --label <name> --no-focus
   herdr agent start <agent> --kind pi --pane <root pane id>
   herdr agent prompt <agent> "Read ../handoff-<name>.md and start your framework from it."
   ```

   Take the root pane id from `.result.root_pane.pane_id` in the tab create JSON. The agent name is `<name>` lowercased and cut to 32 characters, to fit herdr's `[a-z][a-z0-9_-]{0,31}` rule. Do not pass `--wait` on the prompt. If a command fails, note the error for that repo and go on to the next.
10. Print the worktrees in plan order, each with "start your framework from ../handoff-<name>.md" and its tab label, or the herdr error, or "not in herdr" when step 9 was skipped.

An agent that runs `/project handoff` in another session or pane checks afterward that every change repo's handoff file exists and is not empty. If any is missing, it tells Joey the handoff failed before it moves on.

## review

1. Find the slug and the approved plan, as in handoff steps 1 and 2. Each change repo's `~/projects/<slug>/handoff-<name>.md` must exist; otherwise stop and list the missing ones.
2. Run the base check, then the context check. For each context bullet in `## Repos`, with `<wt>` = `~/projects/<slug>/<name>`: `<wt>` appears as a `worktree` line in `git -C ~/repos/<name> worktree list --porcelain` with a `detached` line under it; `git -C <wt> status --porcelain` is empty; and `git -C <wt> rev-list --count origin/<base>..HEAD` is `0`. Each failure is a blocking context finding for that repo. Context worktrees never go to the reviewer.
3. Call the `run_workflow` tool with `workflow` set to `review-implementation-wf` and `input` set to the JSON text below, where each `worktree` is `~/projects/<slug>/<name>` with `~` expanded, never a `<name>--*` worktree, and `base` is that change bullet's base (for example `origin/main`). `planPath` is the absolute path of the approved plan note. The tool returns JSON text: read `unresolved`, `criteria`, `neverReviewed` and `nits` from it. Do not review the diff yourself. If the result has an `error` field, show it and stop.

   ```json
   {"slug": "<slug>", "planPath": "<abs plan note path>", "indexPath": "<abs index note path>", "repos": [{"name": "<name>", "worktree": "<abs change worktree>", "base": "<origin/base>"}]}
   ```
4. Append each blocking entry of `result.unresolved` to the handoff file of the repo its `repo` field names, under `## Project review findings (YYYY-MM-DD HH:mm)`. Rewrite each entry as plain text with no vault references, and run the leak grep on each handoff file that changed. Print any entry without a repo for Joey.
5. Update the index note's `## Acceptance criteria`. If `result.criteria` is null, print "criteria agent returned no result; no criteria checked", leave every box and reason as it is, and treat the review as failed in step 6. Otherwise match each `result.criteria` item to its line by the criterion text: mark each criterion with `proved: true` as `- [x]`; give each other unticked criterion ` - not proved: <reason>`, replacing any earlier reason; never untick a box. Criteria marked "(Joey, by hand)" are never ticked here. In `## Repos`, rewrite each change bullet's branch to the output of `git -C ~/projects/<slug>/<name> branch --show-current`, so a stack shows its top branch.
6. Set `status: implemented` only when there are zero blocking findings, no context findings, `result.neverReviewed` is empty and `result.criteria` is not null. Run the vault checks.
7. Print the blocking findings per repo, the context findings under each context repo's name (there is no handoff file to append them to), the nits, which criteria were proved, and the next step: fix from the handoff findings and rerun `/project review`, or, when implemented, tick the "(Joey, by hand)" criteria.

When Joey decides on the findings, append the decisions to the handoff file of each repo they apply to, under `## Review decisions (YYYY-MM-DD HH:mm)`, in plain text with no vault references, and run the leak grep. Also add a dated line summing them up to the plan note's `## Review log`, and run the vault checks.

## ship

Only Joey runs ship. It runs from `~/projects/<slug>`, which is not a git repo, so every `gh pr` call passes `-R <host>/<owner>/<repo>`, taken from `git -C <wt> remote get-url origin` of that change repo. Nothing is committed, pushed or created before the leak grep in step 6 passes.

1. Take the slug from the cwd. Refuse unless the index note has `status: implemented`, and print the actual status. With no change repos, print "no change repos; nothing to ship" and stop.
2. For each change repo's remote host, run `gh auth status --hostname <host>`. Stop on a failure.
3. Run the base check.
4. Find each change repo's stack:
   - The candidates are the main worktree's branch (`git -C ~/projects/<slug>/<name> branch --show-current`; detached means stop) and the branch line of each `~/projects/<slug>/<name>--*` worktree in `git -C ~/repos/<name> worktree list --porcelain`. Use the branch names as they are.
   - Order them bottom to top with pairwise `git merge-base --is-ancestor`.
   - Stop and ask Joey, listing the branches, when two branches are unrelated in both directions (a refresh may have merged `origin/<base>` into a lower branch on its own; the repair is to merge the lower branch into the one above), when two branches point at the same commit, when the top branch is not the main worktree's branch, or when a branch has no commits over the branch below it (or over `origin/<base>` for the lowest).
   - If a `<name>--*` worktree is dirty, stop and ask Joey.
5. Draft everything before writing anything. For each repo: the leftover commit message, only if the main worktree is dirty, modeled on `git -C <wt> log -n 20 --format=%s origin/<base>`; and for each branch a PR title and a plain-text body with a summary of `git diff <target>...<branch>` and a Related PRs section filled in at step 11.
6. Leak grep: save every drafted commit message, PR title and PR body to its own file under `$TMPDIR` and run the leak grep on each. On any hit, write nothing (no commit, no push, no PR), print the hits and stop.
7. Commit leftovers in each dirty main worktree with `git -C <wt> add -A`, then make one commit with the drafted message. A clean main worktree skips this step.
8. Push each branch bottom to top with `git -C <its worktree> push -u origin <branch>`. Never force. On a rejected or declined push, stop and report it. No PR exists yet, so the status stays `implemented`.
9. Open PRs bottom to top. The lowest branch targets `<base>`; each other branch targets the branch below it. Run `gh pr list -R <host>/<owner>/<repo> --head <branch> --state open --json number,url`; if a PR exists, skip it and record its URL. Otherwise run `gh pr create -R <host>/<owner>/<repo> --draft --head <branch> --base <target> --title <title> --body-file <body file>`. If a create fails or is declined, stop and report which branches have a PR and which do not. The status stays `implemented`.
10. Links: once every URL is known, rewrite the Related PRs section of each project PR so it lists all its sibling PRs. Leak-grep each final body, then run `gh pr edit -R <host>/<owner>/<repo> <number> --body-file <body file>`.
11. Set `status: needs-review` only when every branch of every stack has an open PR. Run the vault checks.
12. Print the PR URLs and "Joey marks the PRs ready".

A rerun is the repair for a partial run while the status is still `implemented`: a clean main worktree skips the commit, pushes that are already up to date are no-ops, and existing PRs are skipped. A rerun after `needs-review` is refused in step 1.
