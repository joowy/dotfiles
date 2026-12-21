---
description: Run the project pipeline - promote a grill note, hand off, review, ship, or show status
argument-hint: "[promote <grill note path> | handoff | review | ship | status [<slug> | --json | --check]]"
---

# /project

Arguments: `$ARGUMENTS`

Run the section named by the first word. No word: run **Bare dispatch**. Any other word: print this usage and stop.

```
/project                              run the next stage, or name the gate Joey owns
/project promote <grill note path>    make the index note, change worktrees and context worktrees
/project handoff                      write one handoff file per change repo
/project review                       review every change worktree, fix blocking findings, review again (max 3 rounds)
/project ship                         Joey only: commit, push, open linked draft PRs
/project status [<slug>|--json|--check]
```

## Rules

- The vault is `/home/joey/obsidian`. Only Joey approves and ships.
- A vault session (cwd inside the vault) cannot reach GitHub. The guard hides the `gh` login on purpose. Do not investigate or work around it. A session started outside the vault can reach GitHub and still edit the vault.
- handoff, review, ship and bare dispatch take the slug from the cwd, which must be under `~/projects/<slug>/`. Otherwise stop. Never guess a slug, base or herdr id.
- A change worktree is `~/projects/<slug>/<name>` and holds the finished work. A context worktree is detached and read-only: never edit, stage, commit, switch or check out in it.
- Stop at the first failed gate, say why, and leave the index status as it is. Every stage is safe to rerun, and a rerun is the repair. Never use `--force`.
- use the grill me skill to ask questions
- Put angle-bracket placeholders in vault text inside backticks.
- Never write a vault reference (note names, paths, wikilinks, the word vault) into a repo file, commit message, PR, or framework spec.
- herdr steps run only when `HERDR_ENV` is `1`.

### Vault checks

End every vault edit with this, from the vault root, and fix any failure:

```
uv run --locked --project .scripts/frontmatter note-frontmatter check 03-projects/<slug> 03-projects/01-projects-index.md
```

### Base check

A change repo in the index `## Repos` fails if:

- its worktree is not a `worktree` line in `git -C ~/repos/<name> worktree list --porcelain`,
- its base is `pending`, `failed` or blank,
- `git -C <worktree> rev-parse --verify --quiet origin/<base>` fails, or
- a `<name>--*` worktree's branch is ahead (`git rev-list --count HEAD..<branch>` is not `0`).

Report each failing repo with the fix: check out the top of the stack in the change worktree, or rerun `/project promote <grill note path>`. A `<name>--*` folder missing from the worktree list is a leftover for Joey to delete. It does not fail the check.

### Leak grep

Fill in the real grill and plan note stems. Any output is a hit.

```
grep -nEi '(obsidian|vault|\[\[|03-projects|99-meta|01-<slug>-index|raw/|<grill stem>|<plan stem>)' <file>
```

### herdr

**Workspace:** take the first `.result.workspaces[]` entry of `herdr workspace list` whose `label` is `<slug>`, and use its `.workspace_id`. Warn if there are several. If there is none, run `herdr workspace create --label <slug> --cwd ~/projects/<slug> --no-focus` and take `.result.workspace.workspace_id` and `.result.root_pane.pane_id`.

**Start an agent** in a folder with a label and a prompt:

1. Pane: the root pane of a workspace that promote just created. Otherwise run `herdr tab create --workspace <id> --cwd <folder> --label <label> --no-focus` and take `.result.root_pane.pane_id`.
2. `herdr agent start <agent> --kind pi --pane <pane id>`. The agent name is lowercase and at most 32 characters.
3. `herdr agent prompt <agent> "<prompt>"`, without `--wait`.

If a JSON path is missing, print the JSON and stop. Never close a tab.

## Bare dispatch

If the cwd is not in a project or `03-projects/<slug>/01-<slug>-index.md` is missing, print the usage and `/grill-plan <idea>` and stop. If the index `type` is not `build`, stop with one line.

Read the index status, the linked plan and its status (ask which plan if there are several), and whether any `handoff-*.md` exists. Act on the first matching row. Never run ship.

| Index status | State                                      | Action                                                                                                               |
| ------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------- |
| planning     | no plan linked                             | Read `~/.pi/agent/prompts/plan-from-grill.md` and follow it with no arguments                                        |
| planning     | plan draft                                 | Stop: "Joey approves the plan"                                                                                       |
| planning     | plan approved, no handoff files            | Run **handoff**                                                                                                      |
| planning     | plan approved, handoff files exist         | Stop: the index says planning. Joey checks the files, then sets `status: in-progress` or moves them aside and reruns |
| in-progress  | any                                        | Run **review**                                                                                                       |
| implemented  | a `- [ ]` left in `## Acceptance criteria` | Stop and name those criteria for Joey to tick                                                                        |
| implemented  | every box ticked                           | Stop: "Joey runs /project ship"                                                                                      |
| needs-review | any                                        | Stop: "Joey marks the PRs ready"                                                                                     |
| other        | any                                        | Stop with one line naming the status                                                                                 |

## status

Run `~/bin/project-status` with the rest of the arguments as typed, print its output, and do nothing else.

## promote

Argument: a grill note path.

1. `~/bin/project-new` must be executable. If not, stop: check `~/.config/mise/bin/project-new`.
2. Find the note. If it has left `raw/`, look for the same filename under `03-projects/<slug>/`. Stop and list the problems unless:
   - `## Plan inputs` has every label: Slug, Branch type, Repos, Goal, Intent, Expected outcome, Acceptance criteria, Risks accepted, Decisions, Out of scope, Open questions,
   - the slug matches `^[a-z][a-z0-9]*(-[a-z0-9]+)*$` and is at most 32 characters,
   - the branch type is `feat`, `fix` or `chore`, and
   - there is at least one repo, and every role is `change`, `in-place` or `context`.
3. Repo preflight, for change and context repos, before any vault edit:
   - Clone any repo missing from `~/repos`. The URL is in `[bootstrap.repos]` in `~/.config/mise/config.toml`, or ask Joey.
   - Run the step 5 command with `--check`. It writes nothing and prints `exists|ready|needs-fetch|failed <worktree> <branch|detached> <base|->`, with reasons on stderr.
   - Any `failed`: stop, and print each repo with its reason and fix.
   - Any `needs-fetch` while `pwd -P` is inside the vault: stop. Fix: start pi in `~` and rerun, or run `git -C ~/repos/<name> fetch origin <base>` in a terminal and rerun here.
4. Vault steps. Skip any that are done, then run the vault checks.
   - No index note: write it from `99-meta/templates/template-project-index.md` with the alias, `type: build`, `status: planning`, `created` and `updated` set to now (`YYYY-MM-DDTHH:mm`), `tags: [context/personal]`, Intent, Expected outcome, the criteria as `- [ ]` lines, the `## Repos` bullets, `[[<grill stem>]]` under `## Notes`, and `## Related` links to notes that exist about the repos.
   - Index note exists: rewrite each repo bullet whose role changed in the grill into the new role's format with base `pending`.
   - Move the grill note from `raw/` into `03-projects/<slug>/`.
   - Add `- [[01-<slug>-index|<slug>]]` under `## Projects` in `03-projects/01-projects-index.md`.
5. For change and context repos, run once:

   ```
   ~/bin/project-new <slug> -t <branch type> [-c <context name>[=<base>]]... <change name>[=<base>]...
   ```

   Repo bullet formats:

   - change: ``- `<name>`: change - branch `<type>/<slug>`, base `pending`, worktree `~/projects/<slug>/<name>` - <change line>``
   - context: ``- `<name>`: context - detached, base `pending`, worktree `~/projects/<slug>/<name>` - read only - <line>``
   - in-place: ``- `<name>`: in-place - edited on main - <change line>``

   Output lines are `created|exists|failed <worktree> <branch|detached> <base|-> [stale]`. Set each bullet's base to `origin/<base>` for `created` or `exists`, and `failed` for `failed`. `stale` means the fetch failed and the worktree came from the local `origin/<base>`. The last line names the regenerated `AGENTS.md`. Run the vault checks.

6. Print what happened, and name any `stale` repo as possibly behind GitHub. Then:
   - A repo failed: print the error and the retry, `/project promote <new grill path>`.
   - No change or context repos: print `/plan-from-grill <new grill path>`. There is no project folder, so skip herdr.
   - herdr: get the workspace. If `herdr agent list` has a `.result.agents[]` entry with that `workspace_id` and `cwd` `~/projects/<slug>`, say the plan session is running and stop. Otherwise start agent `<slug>` in `~/projects/<slug>`, label `plan`, prompt `/plan-from-grill`, and print the workspace label. On a herdr error, print it and the next line.
   - No herdr: print `cd ~/projects/<slug>` and `/plan-from-grill`.

## handoff

1. Use the plan linked from the index `## Notes`. Ask which one if there are several.
2. Gate: the plan has `status: approved`, and every `## Unresolved` item has a filled `Decision:` line (or the section says None). Only Joey sets these.
3. Run the base check.
4. If any `~/projects/<slug>/handoff-*.md` exists, list them and stop.
5. Draft one plain-text handoff per change repo that stands on its own. It holds:
   - the repo's scope,
   - contracts with sibling repos, by repo and worktree path,
   - its place in the order,
   - the full text of each criterion it serves,
   - the Decisions that apply,
   - its branch and `origin/<base>`, with "diff your work against origin/<base>", and
   - "keep the finished work checked out in ~/projects/<slug>/<name>; if you build a stack of branches, check out the top one there. Put any extra worktrees at ~/projects/<slug>/<name>--<suffix>. Review reads only ~/projects/<slug>/<name>."
6. Paraphrase check: in one tool-call block, make one `Agent` call per draft with `agent: Explore` and `worktree_path` set to its change worktree. Give it only the draft. It reads nothing else and changes, stages, commits or pushes nothing. It states what the file asks for and how the repo works today according to the file. It lists as blocking each section it cannot paraphrase and each term only the project knows. Fix the blockers and check once more. If any remain, write nothing and show Joey.
7. Write each draft to `~/projects/<slug>/handoff-<name>.md`, leak-grep it, and rewrite any hit.
8. Set the index to `status: in-progress` and run the vault checks.
9. herdr: get the workspace. For each change worktree in plan order, start agent `<name>` in `~/projects/<slug>/<name>`, label `<name>`, prompt "Read ../handoff-<name>.md and start your framework from it." On an error, note it and go on.
10. Print the worktrees in plan order, each with "start your framework from ../handoff-<name>.md" and its tab label, its herdr error, or "not in herdr".

An agent that runs handoff in another session then checks that every handoff file exists and is not empty, and tells Joey if one is missing.

## review

1. Get the slug and plan, and check the gate, as in handoff steps 1 and 2. Every change repo needs its handoff file. If any is missing, list them and stop.
2. Run the base check. Then the context check, for each context repo with `<wt>` = `~/projects/<slug>/<name>`: `<wt>` is a detached worktree in `git -C ~/repos/<name> worktree list --porcelain`, `git -C <wt> status --porcelain` is empty, and `git -C <wt> rev-list --count origin/<base>..HEAD` is `0`. Each failure is a blocking context finding. Never send a context worktree to the reviewer.
3. Call `run_workflow` with `workflow: review-implementation-wf` and this `input`. Use absolute paths and main change worktrees only, never `<name>--*`. `base` looks like `origin/main`. The workflow runs the loop: it reviews, has a Fixer agent fix every blocking finding (P0 and P1) in each change worktree without asking, and reviews again, for at most `maxRounds` rounds. Fixes stay uncommitted. Do not review or fix the diff yourself, and do not start a second loop. If the result has `error`, show it and stop.

   ```json
   {
     "slug": "<slug>",
     "planPath": "<abs plan note path>",
     "indexPath": "<abs index note path>",
     "repos": [
       {
         "name": "<name>",
         "worktree": "<abs change worktree>",
         "base": "<origin/base>"
       }
     ],
     "maxRounds": 3
   }
   ```

   The result has `status` (`clean`, `blocking-remain`, `never-reviewed` or `fix-failed`), a `rounds` list, and the last round's `unresolved`, `nits` and `neverReviewed`. Each `neverReviewed` entry has `review` (`<repo>:<lens>`) and `reason`.

4. For each round in `rounds`, append that round's blocking `unresolved` entries, in plain text with no vault references, to the handoff file of its `repo` under `## Project review findings (YYYY-MM-DD HH:mm, round <n>)`. Under them add `Fix result:` and a short plain-text summary of that repo's entry in `fixes`, or "not fixed" for the last round. Leak-grep each changed file. Print entries with no repo.
5. Criteria: if `criteria` is null, print "criteria agent returned no result; no criteria checked" with `criteriaError`, and change no box. Otherwise match each item to its line by text. `proved: true` becomes `- [x]`. An unticked one gets ` - not proved: <reason>`, replacing any old reason. Never untick a box or tick a "(Joey, by hand)" criterion. Set each change bullet's branch to `git -C ~/projects/<slug>/<name> branch --show-current`.
6. Set `status: implemented` only when the workflow `status` is `clean`, there are no context findings, `neverReviewed` is empty, and `criteria` is not null. Run the vault checks.
7. Print, in this order:
   - one line per round: the blocking count per repo, and how many findings the Fixer fixed or rejected,
   - the workflow `status` in plain words,
   - every `neverReviewed` entry as `Never reviewed: <repo>:<lens> - <reason>`. Say plainly that a never-reviewed lens means the code was not checked for that lens, so the result is incomplete,
   - the blocking findings left per repo, the context findings per context repo, the nits, and the proved criteria,
   - that the fixes are uncommitted in the change worktrees, with `git -C <worktree> status --short` per repo,
   - the next step: rerun `/project review` (for `blocking-remain`, `never-reviewed` or `fix-failed`), or tick the "(Joey, by hand)" criteria.

When Joey decides on findings, append the decisions under `## Review decisions (YYYY-MM-DD HH:mm)` to each affected handoff file, in plain text with no vault references, and leak-grep it. Add a dated summary line to the plan's `## Review log` and run the vault checks.

## ship

Joey only. It runs from `~/projects/<slug>`, which is not a repo, so every `gh pr` call passes `-R <host>/<owner>/<repo>` from `git -C <wt> remote get-url origin`. Nothing is committed, pushed or created before step 6 passes.

1. The index status must be `implemented`. If not, print it and stop. With no change repos, print "no change repos; nothing to ship" and stop.
2. Run `gh auth status --hostname <host>` for each remote host. Stop on a failure.
3. Run the base check.
4. Stack per change repo: the main worktree's branch (stop if detached) and the branch of each `<name>--*` worktree, ordered bottom to top with `git merge-base --is-ancestor`. Stop and ask Joey, listing the branches, if:
   - two branches are unrelated (a refresh may have merged `origin/<base>` into the lower one; the repair is to merge the lower into the upper),
   - two branches point at the same commit,
   - the top branch is not the main worktree's branch,
   - a branch has no commits over the one below it (or over `origin/<base>`), or
   - a `<name>--*` worktree is dirty.
5. Draft, writing nothing yet:
   - for each dirty main worktree, a commit message in the style of `git -C <wt> log -n 20 --format=%s origin/<base>`, and
   - for each branch, a PR title and a plain-text body that sums up `git diff <target>...<branch>`, with a Related PRs section filled in at step 10.
6. Save each draft to its own file under `$TMPDIR` and leak-grep it. On any hit, print the hits, write nothing and stop.
7. In each dirty main worktree, run `git -C <wt> add -A` and make one commit with the drafted message.
8. Push bottom to top with `git -C <worktree> push -u origin <branch>`. On a rejected push, stop and report it.
9. Open PRs bottom to top. The lowest targets `<base>`, and each other branch targets the one below it. If `gh pr list -R … --head <branch> --state open --json number,url` finds a PR, reuse it. Otherwise run `gh pr create -R … --draft --head <branch> --base <target> --title <title> --body-file <file>`. On a failure, stop and report which branches have a PR.
10. Rewrite each PR's Related PRs section to list all its sibling PRs, leak-grep it, and run `gh pr edit -R … <number> --body-file <file>`.
11. Set `status: needs-review` only when every branch has an open PR. Run the vault checks.
12. Print the PR URLs and "Joey marks the PRs ready".

While the status is `implemented`, a rerun repairs a partial run: a clean worktree skips the commit, a pushed branch is a no-op, and an existing PR is reused.
