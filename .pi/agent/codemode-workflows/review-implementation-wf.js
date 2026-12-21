// review-implementation-wf.js: review, fix and review again for one /project build.
//
// Run through the run_workflow tool (extensions/workflow-runner.ts). The body of an async
// function with `tools`, `args` and `progress` in scope. `args.input` is JSON text:
//
//   {
//     "slug": "my-project",
//     "planPath": "/abs/path/to/plan note.md",
//     "indexPath": "/abs/path/to/index note.md",
//     "repos": [{ "name": "api", "worktree": "/abs/change/worktree", "base": "origin/main" }],
//     "maxRounds": 3
//   }
//
// Each round starts one fresh Reviewer per lens for every change repo, all in parallel. When a
// round has blocking findings (P0 or P1), one Fixer per affected repo fixes them in that repo's
// worktree, and the next round reviews again. The loop stops when a round is clean, when a
// review never ran, when a Fixer fails, or after `maxRounds` rounds (default 3; 1 means report
// only). Fixers leave their changes uncommitted. After the loop, one Reviewer checks every
// acceptance criterion of the index note against the final code. Vault files are never edited.
//
// It returns an object (the runner turns it into JSON text):
//
//   {
//     slug,
//     status:        "clean" | "blocking-remain" | "never-reviewed" | "fix-failed",
//     rounds:        [{ round, unresolved, nits, neverReviewed, fixes: [{ repo, failed, summary }] }],
//     unresolved:    [{ repo, lens, severity, title, detail, file }],   last round, blocking (P0, P1)
//     nits:          [{ repo, lens, severity, title, detail, file }],   last round, everything else
//     neverReviewed: [{ review: "<repo>:<lens>", reason }],             last round, reviews with no usable result
//     criteria:      [{ criterion, proved, reason }] or null,           null when the agent failed
//     criteriaError: "..." or null,                                     why criteria is null
//     error:         "..."                                              only for bad input
//   }

const LENSES = [
  {
    name: "plan fidelity",
    focus:
      "whether the diff does what the plan and the handoff file ask for: missing scope, extra scope, and contracts with sibling repos that are not met",
  },
  {
    name: "correctness",
    focus: "bugs, logic errors, broken edge cases, regressions, and unsafe or leaky behavior",
  },
  {
    name: "tests",
    focus:
      "missing or weak tests, untested edge cases, and whether the repo's own tests, linters and type checks pass",
  },
];

const DEFAULT_MAX_ROUNDS = 3;
const MAX_PARALLEL_AGENTS = 6;
const REASON_LENGTH = 300;
const report = typeof progress === "function" ? progress : () => {};

function toText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.output === "string") return value.output;
  return JSON.stringify(value);
}

function shorten(text) {
  const flat = String(text).replace(/\s+/g, " ").trim();
  return flat.length > REASON_LENGTH ? `${flat.slice(0, REASON_LENGTH)}…` : flat;
}

// The last fenced json block of an agent reply, parsed. Returns null when there is none.
function lastJsonBlock(text) {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/g)];
  for (let position = blocks.length - 1; position >= 0; position -= 1) {
    try {
      return JSON.parse(blocks[position][1]);
    } catch {
      // try the previous block
    }
  }
  return null;
}

// Run async jobs with at most `limit` at a time. Resolves like Promise.allSettled.
async function settleWithLimit(jobs, limit) {
  const results = new Array(jobs.length);
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const position = next;
      next += 1;
      try {
        results[position] = { status: "fulfilled", value: await jobs[position]() };
      } catch (reason) {
        results[position] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return results;
}

// One agent call that must end in a json block accepted by `accept`. One retry.
// Resolves to { value } on success, or { value: null, reason } with the last failure.
async function askForJson(agentCall, accept) {
  let reason = "no attempt ran";
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const text = toText(await agentCall());
      const parsed = lastJsonBlock(text);
      const accepted = parsed === null ? null : accept(parsed);
      if (accepted !== null) return { value: accepted, reason: null };
      reason =
        parsed === null
          ? `reply had no valid json block; reply ended: ${shorten(text.slice(-REASON_LENGTH))}`
          : "json block had the wrong shape";
    } catch (failure) {
      reason = `agent failed: ${shorten(failure instanceof Error ? failure.message : failure)}`;
    }
  }
  return { value: null, reason };
}

let input;
try {
  input = JSON.parse(args.input || "");
} catch {
  return { error: "input must be JSON text with slug, planPath, indexPath and repos" };
}
const { slug, planPath, indexPath, repos } = input;
if (!slug || !planPath || !indexPath || !Array.isArray(repos) || repos.length === 0) {
  return { error: "input needs slug, planPath, indexPath and a non-empty repos list" };
}
for (const repo of repos) {
  if (!repo.name || !repo.worktree || !repo.base) {
    return { error: `repo entry needs name, worktree and base: ${JSON.stringify(repo)}` };
  }
}
const maxRounds = input.maxRounds ?? DEFAULT_MAX_ROUNDS;
if (!Number.isInteger(maxRounds) || maxRounds < 1) {
  return { error: `maxRounds must be a whole number of 1 or more, got ${JSON.stringify(input.maxRounds)}` };
}

const SEVERITY_TEXT = [
  "Severity: P0 means broken or dangerous, P1 means wrong or missing in a way that blocks acceptance,",
  "P2 means a nit. Report only findings you verified in the code or by running a command.",
].join(" ");

function projectFolderOf(repo) {
  return repo.worktree.replace(/\/[^/]+\/?$/, "");
}

function reviewPrompt(repo, lens, earlierFixSummary) {
  const lines = [
    `You review the finished work of one change repo: ${repo.name}. Your working directory is its worktree.`,
    "",
    `Lens: ${lens.name}. Look only at ${lens.focus}. Other reviewers cover the other lenses, so report nothing outside this lens.`,
    "",
    "What to read:",
    `- The diff of the work: run \`git diff $(git merge-base HEAD ${repo.base})\`, and read the untracked files from \`git status --porcelain\`.`,
    `- The plan: ${planPath}`,
    `- The brief this repo was given: ${projectFolderOf(repo)}/handoff-${repo.name}.md`,
    "- Sibling repos are in the same project folder if you need to check a contract.",
  ];
  if (earlierFixSummary) {
    lines.push(
      "",
      "A fix agent worked on findings from an earlier review round. Its summary is below. If it rejected a finding with evidence, check that evidence before you report the same finding again.",
      "",
      earlierFixSummary,
    );
  }
  lines.push(
    "",
    "Rules: read-only. Edit and stage nothing. Do not use the network.",
    SEVERITY_TEXT,
    "",
    "End your reply with exactly one fenced json block, and nothing after it:",
    "```json",
    '{"findings": [{"severity": "P0|P1|P2", "title": "short title", "detail": "what is wrong and the evidence", "file": "path or empty"}]}',
    "```",
    'If you find nothing, return {"findings": []}.',
  );
  return lines.join("\n");
}

function fixPrompt(repo, findings) {
  const findingLines = findings.map(
    (finding) =>
      `- ${finding.severity}, ${finding.lens}, ${finding.file || "no file"}: ${finding.title}. ${finding.detail}`,
  );
  return [
    `Independent reviewers found the blocking problems below in the work of one change repo: ${repo.name}. Your working directory is its worktree.`,
    "",
    "Findings:",
    ...findingLines,
    "",
    "Context, read only:",
    `- The plan: ${planPath}`,
    `- The brief this repo was given: ${projectFolderOf(repo)}/handoff-${repo.name}.md`,
    `- The work so far: \`git diff $(git merge-base HEAD ${repo.base})\` and the untracked files.`,
    "",
    "Rules:",
    `- Edit files only inside ${repo.worktree}. Do not edit the plan, the brief, or any file outside the worktree.`,
    "- Do not stage, commit, push, switch branches or check out anything. Leave your changes uncommitted.",
    "- Do not use the network.",
    "- Run the repo's tests, linters and type checks before you finish.",
  ].join("\n");
}

async function readCriteria() {
  const text = toText(await tools.read({ path: indexPath }));
  const lines = text.split("\n");
  const criteria = [];
  let inSection = false;
  let inFence = false;
  for (const line of lines) {
    if (line.startsWith("```") || line.startsWith("~~~")) inFence = !inFence;
    if (!inFence && /^## /.test(line)) inSection = line.trim() === "## Acceptance criteria";
    const match = inSection && !inFence ? line.match(/^\s*[-*] \[[ xX]\] (.*)$/) : null;
    if (match) criteria.push(match[1].replace(/\s+[-—] not proved:.*$/, "").trim());
  }
  return criteria;
}

function criteriaPrompt(criteria) {
  return [
    "You check acceptance criteria of one project against its finished code. Decide for each criterion whether the code, the tests or a command you run proves it.",
    "",
    "Change repos (read each worktree; the diff against its base shows the work):",
    ...repos.map(
      (repo) =>
        `- ${repo.name}: ${repo.worktree} (base ${repo.base}); diff with \`git -C ${repo.worktree} diff $(git -C ${repo.worktree} merge-base HEAD ${repo.base})\``,
    ),
    `Plan: ${planPath}`,
    "",
    "Criteria, one per line:",
    ...criteria.map((criterion) => `- ${criterion}`),
    "",
    'Mark proved true only with evidence you saw. A criterion that says "(Joey, by hand)" is never proved: set proved false and reason "Joey ticks this by hand".',
    "Rules: read-only. Edit and stage nothing. Do not use the network.",
    "",
    "End your reply with exactly one fenced json block, and nothing after it. Copy each criterion text exactly as listed above:",
    "```json",
    '{"criteria": [{"criterion": "exact text", "proved": true, "reason": "evidence, or why not"}]}',
    "```",
  ].join("\n");
}

async function reviewRound(round, fixSummaries) {
  const jobs = [];
  for (const repo of repos) {
    for (const lens of LENSES) {
      jobs.push(() =>
        askForJson(
          () =>
            tools.Agent({
              agent: "Reviewer",
              description: `review round ${round}: ${repo.name} / ${lens.name}`,
              prompt: reviewPrompt(repo, lens, fixSummaries.get(repo.name)),
              worktree_path: repo.worktree,
            }),
          (parsed) => (Array.isArray(parsed.findings) ? parsed.findings : null),
        ),
      );
    }
  }
  const settled = await settleWithLimit(jobs, MAX_PARALLEL_AGENTS);

  const unresolved = [];
  const nits = [];
  const neverReviewed = [];
  settled.forEach((settledReview, position) => {
    const repo = repos[Math.floor(position / LENSES.length)].name;
    const lens = LENSES[position % LENSES.length].name;
    const outcome =
      settledReview.status === "fulfilled"
        ? settledReview.value
        : { value: null, reason: `job failed: ${shorten(settledReview.reason)}` };
    if (outcome.value === null) {
      neverReviewed.push({ review: `${repo}:${lens}`, reason: outcome.reason });
      return;
    }
    for (const finding of outcome.value) {
      const entry = {
        repo,
        lens,
        severity: finding.severity || "P2",
        title: finding.title || "",
        detail: finding.detail || "",
        file: finding.file || "",
      };
      (entry.severity === "P0" || entry.severity === "P1" ? unresolved : nits).push(entry);
    }
  });
  return { round, unresolved, nits, neverReviewed, fixes: [] };
}

async function fixRound(round, unresolved) {
  const affected = repos.filter((repo) => unresolved.some((finding) => finding.repo === repo.name));
  const settled = await Promise.allSettled(
    affected.map((repo) =>
      tools.Agent({
        agent: "Fixer",
        description: `fix round ${round}: ${repo.name}`,
        prompt: fixPrompt(
          repo,
          unresolved.filter((finding) => finding.repo === repo.name),
        ),
        worktree_path: repo.worktree,
      }),
    ),
  );
  return settled.map((result, position) =>
    result.status === "fulfilled"
      ? { repo: affected[position].name, failed: false, summary: toText(result.value) }
      : {
          repo: affected[position].name,
          failed: true,
          summary: `Fixer failed: ${shorten(result.reason instanceof Error ? result.reason.message : result.reason)}`,
        },
  );
}

let criteriaList;
try {
  criteriaList = await readCriteria();
} catch (failure) {
  return { error: `could not read the index note at ${indexPath}: ${failure.message}` };
}

const rounds = [];
const fixSummaries = new Map();
let status = "blocking-remain";

for (let round = 1; round <= maxRounds; round += 1) {
  report(`Round ${round} of ${maxRounds}: reviewing ${repos.length} repo(s) through ${LENSES.length} lenses`);
  const record = await reviewRound(round, fixSummaries);
  rounds.push(record);

  if (record.neverReviewed.length > 0) {
    status = "never-reviewed";
    break;
  }
  if (record.unresolved.length === 0) {
    status = "clean";
    break;
  }
  if (round === maxRounds) {
    status = "blocking-remain";
    break;
  }

  report(`Round ${round}: fixing ${record.unresolved.length} blocking finding(s)`);
  record.fixes = await fixRound(round, record.unresolved);
  fixSummaries.clear();
  for (const fix of record.fixes) fixSummaries.set(fix.repo, fix.summary);
  if (record.fixes.some((fix) => fix.failed)) {
    status = "fix-failed";
    break;
  }
}

report(`Checking ${criteriaList.length} acceptance criteria against the final code`);
let criteria = [];
let criteriaError = null;
if (criteriaList.length > 0) {
  const outcome = await askForJson(
    () =>
      tools.Agent({
        agent: "Reviewer",
        description: "check acceptance criteria",
        prompt: criteriaPrompt(criteriaList),
      }),
    (parsed) =>
      Array.isArray(parsed.criteria) &&
      parsed.criteria.every((item) => typeof item.criterion === "string" && typeof item.proved === "boolean")
        ? parsed.criteria
        : null,
  );
  criteria =
    outcome.value === null
      ? null
      : outcome.value.map((item) => ({
          criterion: item.criterion,
          proved: item.proved,
          reason: item.reason || "",
        }));
  criteriaError = outcome.value === null ? outcome.reason : null;
}

const lastRound = rounds[rounds.length - 1];
return {
  slug,
  status,
  rounds,
  unresolved: lastRound.unresolved,
  nits: lastRound.nits,
  neverReviewed: lastRound.neverReviewed,
  criteria,
  criteriaError,
};
