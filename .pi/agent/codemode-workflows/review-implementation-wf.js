// review-implementation-wf.js: report-only review of the finished work of one /project build.
//
// Run through the run_workflow tool (extensions/workflow-runner.ts). The body of an async
// function with `tools`, `args` and `progress` in scope. `args.input` is JSON text:
//
//   {
//     "slug": "my-project",
//     "planPath": "/abs/path/to/plan note.md",
//     "indexPath": "/abs/path/to/index note.md",
//     "repos": [{ "name": "api", "worktree": "/abs/change/worktree", "base": "origin/main" }]
//   }
//
// For every change repo it starts one fresh Reviewer per lens, all in parallel. One more
// Reviewer checks every acceptance criterion of the index note against the code. Nothing is
// edited. It returns an object (the runner turns it into JSON text):
//
//   {
//     slug,
//     unresolved:    [{ repo, lens, severity, title, detail, file }],   blocking findings (P0, P1)
//     nits:          [{ repo, lens, severity, title, detail, file }],   everything else
//     criteria:      [{ criterion, proved, reason }] or null,           null when the agent failed
//     neverReviewed: ["<repo>:<lens>", ...],                            reviews that returned nothing usable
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

const MAX_PARALLEL_AGENTS = 6;
const report = typeof progress === "function" ? progress : () => {};

function toText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.output === "string") return value.output;
  return JSON.stringify(value);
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
async function askForJson(agentCall, accept) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const parsed = lastJsonBlock(toText(await agentCall()));
      const accepted = parsed === null ? null : accept(parsed);
      if (accepted !== null) return accepted;
    } catch {
      // fall through to the retry
    }
  }
  return null;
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

const SEVERITY_TEXT = [
  "Severity: P0 means broken or dangerous, P1 means wrong or missing in a way that blocks acceptance,",
  "P2 means a nit. Report only findings you verified in the code or by running a command.",
].join(" ");

function reviewPrompt(repo, lens) {
  const projectFolder = repo.worktree.replace(/\/[^/]+\/?$/, "");
  return [
    `You review the finished work of one change repo: ${repo.name}. Your working directory is its worktree.`,
    "",
    `Lens: ${lens.name}. Look only at ${lens.focus}. Other reviewers cover the other lenses, so report nothing outside this lens.`,
    "",
    "What to read:",
    `- The diff of the work: run \`git diff $(git merge-base HEAD ${repo.base})\`, and read the untracked files from \`git status --porcelain\`.`,
    `- The plan: ${planPath}`,
    `- The brief this repo was given: ${projectFolder}/handoff-${repo.name}.md`,
    "- Sibling repos are in the same project folder if you need to check a contract.",
    "",
    "Rules: read-only. Edit, stage, commit and push nothing. Do not use the network. Do not use the codemode tool. Use read, grep and bash directly.",
    SEVERITY_TEXT,
    "",
    "End your reply with exactly one fenced json block, and nothing after it:",
    "```json",
    '{"findings": [{"severity": "P0|P1|P2", "title": "short title", "detail": "what is wrong and the evidence", "file": "path or empty"}]}',
    "```",
    'If you find nothing, return {"findings": []}.',
  ].join("\n");
}

async function readCriteria() {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(indexPath, "utf8");
  const lines = text.split("\n");
  const criteria = [];
  let inSection = false;
  let inFence = false;
  for (const line of lines) {
    if (line.startsWith("```") || line.startsWith("~~~")) inFence = !inFence;
    if (!inFence && /^## /.test(line)) inSection = line.trim() === "## Acceptance criteria";
    const match = inSection && !inFence ? line.match(/^\s*[-*] \[[ xX]\] (.*)$/) : null;
    if (match) criteria.push(match[1].replace(/\s+— not proved:.*$/, "").trim());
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
    "Rules: read-only. Edit, stage, commit and push nothing. Do not use the network. Do not use the codemode tool.",
    "",
    "End your reply with exactly one fenced json block, and nothing after it. Copy each criterion text exactly as listed above:",
    "```json",
    '{"criteria": [{"criterion": "exact text", "proved": true, "reason": "evidence, or why not"}]}',
    "```",
  ].join("\n");
}

let criteriaList;
try {
  criteriaList = await readCriteria();
} catch (failure) {
  return { error: `could not read the index note at ${indexPath}: ${failure.message}` };
}

report(`Reviewing ${repos.length} repo(s) through ${LENSES.length} lenses, plus ${criteriaList.length} criteria`);

const reviewJobs = [];
for (const repo of repos) {
  for (const lens of LENSES) {
    reviewJobs.push(async () => ({
      repo: repo.name,
      lens: lens.name,
      findings: await askForJson(
        () =>
          tools.Agent({
            agent: "Reviewer",
            description: `review: ${repo.name} / ${lens.name}`,
            prompt: reviewPrompt(repo, lens),
            worktree_path: repo.worktree,
          }),
        (parsed) => (Array.isArray(parsed.findings) ? parsed.findings : null),
      ),
    }));
  }
}

const criteriaJob = async () =>
  criteriaList.length === 0
    ? []
    : askForJson(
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

const settled = await settleWithLimit([...reviewJobs, criteriaJob], MAX_PARALLEL_AGENTS);
const reviewResults = settled.slice(0, reviewJobs.length);
const criteriaResult = settled[reviewJobs.length];

const unresolved = [];
const nits = [];
const neverReviewed = [];
reviewResults.forEach((settledReview, position) => {
  const repo = repos[Math.floor(position / LENSES.length)].name;
  const lens = LENSES[position % LENSES.length].name;
  const findings = settledReview.status === "fulfilled" ? settledReview.value.findings : null;
  if (findings === null) {
    neverReviewed.push(`${repo}:${lens}`);
    return;
  }
  for (const finding of findings) {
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

const criteria =
  criteriaResult.status === "fulfilled" && criteriaResult.value !== null
    ? criteriaResult.value.map((item) => ({
        criterion: item.criterion,
        proved: item.proved,
        reason: item.reason || "",
      }))
    : null;

return { slug, unresolved, nits, criteria, neverReviewed };
