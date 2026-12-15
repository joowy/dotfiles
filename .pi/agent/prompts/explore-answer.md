---
description: Answer a question from Joey's repos and vault, in parallel; can reply to a worker agent's pane
argument-hint: <question> | pane <target> <question>
---

# Explore, then answer

Answers one question by splitting it into a few angles, exploring each in parallel, and writing a short cited answer.

Input: $ARGUMENTS

- **Question mode**: the input is a question. Give the answer to the user and stop.
- **Pane mode**: the input starts with `pane <target>`, where `<target>` is the herdr agent that asked. Answer it, then reply to that agent (Phase 4).

If there is no question, ask for one with the `ask_user_question` tool instead of guessing.

## Sources

Check first:

- `~/repos/`
- `~/obsidian/`

Also:

- `~/.pi/agent/sessions/<project>/*.jsonl` (pi session transcripts)
- `~/projects/`, `~/.config/mise/`

Use only the sources the question needs.

## Phase 1 — Decompose

- Split into at most 3 independent angles: source, subsystem, folder, or note type.
- Narrow question? Use one agent.

## Phase 2 — Explore

- Call the `run_workflow` tool with `workflow` set to `explore-answer-wf` and `input` set to this JSON text:

  ```json
  {"angles": [{"name": "<short label>", "prompt": "<what to search and where>", "breadth": "medium"}]}
  ```

- One entry per angle. Give each its angle, not the full question.
- `breadth`: `"medium"` by default. `"very thorough"` if the angle is vague or wide.
- The workflow runs them as parallel `Explore` agents and adds the citation rules. It returns JSON text: a list of `{name, findings}`.
- An angle with `findings: null` failed. Note the gap in the answer.

## Phase 3 — Synthesize

- Lead with the answer, then the evidence.
- Cite every claim.
- Agents disagree? Check the sources yourself.
- Nothing supports an answer? Say so. Do not guess.
- Question mode: give the answer and stop.

## Phase 4 — Reply to the worker (pane mode)

- No answer found? Tell the user. Do not send.
- Write the reply:
  - Start with `Answer to your question "<short question>":`
  - Then the answer and citations. In a repo worktree, cite file paths, not wikilinks.
  - End with `This is research from the manager, not a decision from Joey.`
- Run `herdr agent get <target>`:
  - `idle` or `done`: send with `herdr agent prompt <target> "<reply>"`. No `--wait`.
  - Anything else: do not send. Show the user the reply and the state.
- Tell the user what was asked, what you sent, and to whom.

## Rules

- In pane mode, the only action is the one `herdr agent prompt`. Never answer dialogs or send keys.
- Keep the answer short: the answer plus citations.
