// plan-from-grill-wf.js: turn a grill note into a reviewed implementation plan. Writes no files.
//
// Run through the run_workflow tool (extensions/workflow-runner.ts). The body of an async
// function with `tools`, `args` and `progress` in scope. `args.input` is JSON text:
//
//   {
//     "notePath": "/abs/path/to/grill note.md",
//     "repos": ["/abs/repo/or/worktree", "..."],
//     "indexPath": "/abs/path/to/index note.md"      optional, only for a note inside a project
//   }
//
// Steps: Explore agents read the repos, one Plan agent writes the plan, then four Reviewer
// lenses review it. If any lens blocks, the plan is revised and reviewed again, at most
// MAX_ROUNDS times. It returns an object (the runner turns it into JSON text):
//
//   {
//     plan:          "markdown of the plan, without Unresolved, Nits or Review log sections",
//     unresolved:    [{ issue, lenses: [...], why, detail }],   why is "contested by reviser" (detail holds the evidence) or a reason for Joey
//     nits:          [{ lens, text }],
//     rounds:        [{ round, lenses: [...], blocking, nits, failed: [...] }],
//     neverReviewed: ["lens", ...],                     lenses that returned nothing in the last round
//     error:         "..."                              only when the workflow cannot go on
//   }

const MAX_ROUNDS = 3;
const CONTESTED = "contested by reviser";

const LENSES = [
  {
    name: "grill fidelity",
    focus:
      "whether the plan does what the grill note says. Block when any Acceptance criteria item has no Verification step, even a partly covered one. Block when any Risks accepted item is missing from Risks and trade-offs. Block on scope the grill note did not ask for, and on scope it listed under Out of scope",
  },
  {
    name: "codebase feasibility",
    focus:
      "whether the plan fits the real code: files, functions, commands and tests it names must exist or be creatable, and each step must be possible in the order given. Read the repos to check",
  },
  {
    name: "simplicity",
    focus:
      "whether a smaller plan reaches the same outcome: extra steps, extra abstractions, work that no criterion needs",
  },
  {
    name: "risk and ops",
    focus:
      "failure modes, rollback, data loss, security, migrations, and anything that needs a person to run it by hand but is not said",
  },
];

const report = typeof progress === "function" ? progress : () => {};

function toText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.output === "string") return value.output;
  return JSON.stringify(value);
}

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

// Text between <<<NAME and NAME>>> markers, or null.
function marked(text, name) {
  const match = text.match(new RegExp(`<<<${name}\\s*\\n([\\s\\S]*?)\\n\\s*${name}>>>`));
  return match ? match[1].trim() : null;
}

function parseMarkedList(text, name) {
  const body = marked(text, name);
  if (body === null) return [];
  try {
    const parsed = JSON.parse(body);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

let input;
try {
  input = JSON.parse(args.input || "");
} catch {
  return { error: "input must be JSON text with notePath and repos" };
}
const { notePath, repos, indexPath } = input;
if (!notePath || !Array.isArray(repos) || repos.length === 0) {
  return { error: "input needs notePath and a non-empty repos list" };
}

const READ_ONLY =
  "Rules: read-only. Create, edit, delete, stage, commit and push nothing. Do not use the codemode tool. Use read, grep and bash directly.";

// ---------- Step 1: explore ----------

report(`Exploring ${repos.length} repo(s)`);
const exploreSettled = await Promise.allSettled(
  repos.map((repoPath) =>
    tools.Agent({
      agent: "Explore",
      description: `explore: ${repoPath.split("/").filter(Boolean).pop()}`,
      worktree_path: repoPath,
      prompt: [
        `Read the grill note at ${notePath}. It says what will be built. Your working directory is one repo of that work.`,
        "Report what a planner needs from this repo: where the change lands, existing patterns to follow, tests and how to run them, constraints, callers that could break, and anything in the grill note you cannot match to the code.",
        "Give file paths. Be concise: findings, not a tour.",
        READ_ONLY,
      ].join("\n"),
    }),
  ),
);
const exploration = exploreSettled
  .map((outcome, position) =>
    outcome.status === "fulfilled"
      ? `### ${repos[position]}\n\n${toText(outcome.value)}`
      : `### ${repos[position]}\n\nExplore failed: ${outcome.reason}`,
  )
  .join("\n\n");

// ---------- Step 2: plan ----------

const PLAN_SHAPE = [
  "Write the plan as markdown with exactly these H2 sections, in this order:",
  "## Summary",
  "## Approach (one short paragraph per repo, and the contracts between repos)",
  "## Steps (numbered, grouped by repo, in build order)",
  "## Verification (one line per Acceptance criteria item: quote the criterion text exactly, then the check that proves it)",
  "## Risks and trade-offs (carry over every Risks accepted item from the grill note, each with its reason)",
  "## Out of scope",
  "Do not write Unresolved, Nits or Review log sections. Do not add a title line.",
].join("\n");

report("Writing the plan");
let plan;
try {
  const planned = toText(
    await tools.Agent({
      agent: "general-purpose",
      description: "plan from grill note",
      prompt: [
        `Plan the work described in the grill note at ${notePath}. Read the note first, especially its Plan inputs section.`,
        "",
        "Findings from reading the repos:",
        exploration,
        "",
        PLAN_SHAPE,
        "",
        READ_ONLY,
        "Reply with the plan markdown only, with no preamble.",
      ].join("\n"),
    }),
  );
  plan = planned.trim();
} catch (failure) {
  return { error: `the planner failed: ${failure.message}` };
}
if (!plan) return { error: "the planner returned an empty plan" };

// ---------- Step 3: review loop ----------

function reviewPrompt(lens, currentPlan, escalated) {
  return [
    `You review a plan against its grill note. Grill note: ${notePath}. Repos for this work:`,
    ...repos.map((repoPath) => `- ${repoPath}`),
    "",
    `Lens: ${lens.name}. Look only at ${lens.focus}. Other reviewers cover the other lenses, so report nothing outside this lens.`,
    "",
    "A finding is blocking when the plan cannot be accepted or built without a change. Anything smaller is a nit.",
    escalated.length > 0
      ? `These issues already went to the human. Do not report them again, as blocking or as nits:\n${escalated.map((item) => `- ${item.issue}`).join("\n")}`
      : "",
    READ_ONLY,
    "",
    "The plan:",
    "<<<PLAN",
    currentPlan,
    "PLAN>>>",
    "",
    "End your reply with exactly one fenced json block, and nothing after it:",
    "```json",
    '{"blocking": [{"issue": "what is wrong and the evidence", "why": "why it blocks"}], "nits": [{"text": "small point"}]}',
    "```",
  ]
    .filter((line) => line !== "")
    .join("\n");
}

async function reviewOnce(lens, currentPlan, escalated) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const parsed = lastJsonBlock(
        toText(
          await tools.Agent({
            agent: "Reviewer",
            description: `review plan: ${lens.name}`,
            prompt: reviewPrompt(lens, currentPlan, escalated),
          }),
        ),
      );
      if (parsed && Array.isArray(parsed.blocking) && Array.isArray(parsed.nits)) return parsed;
    } catch {
      // retry once
    }
  }
  return null;
}

const rounds = [];
const escalated = new Map(); // normalized issue text -> { issue, lenses, why }
const nitsByLens = new Map();
let neverReviewed = [];

function remember(item, lenses, why, detail = "") {
  const key = item.issue.trim().toLowerCase();
  const known = escalated.get(key);
  const merged = new Set([...(known ? known.lenses : []), ...lenses]);
  escalated.set(key, { issue: item.issue, lenses: [...merged], why, detail });
}

for (let round = 1; round <= MAX_ROUNDS; round += 1) {
  report(`Round ${round}: ${LENSES.length} lenses reviewing`);
  const reviews = await Promise.all(
    LENSES.map(async (lens) => ({ lens: lens.name, result: await reviewOnce(lens, plan, [...escalated.values()]) })),
  );

  const failed = reviews.filter((review) => review.result === null).map((review) => review.lens);
  const blocking = [];
  let nitCount = 0;
  for (const review of reviews) {
    if (review.result === null) continue;
    for (const item of review.result.blocking) blocking.push({ ...item, lens: review.lens });
    for (const nit of review.result.nits) {
      nitCount += 1;
      const list = nitsByLens.get(review.lens) || [];
      if (!list.includes(nit.text)) list.push(nit.text);
      nitsByLens.set(review.lens, list);
    }
  }
  neverReviewed = failed;
  rounds.push({
    round,
    lenses: reviews.map((review) => review.lens),
    blocking: blocking.length,
    nits: nitCount,
    failed,
  });

  if (failed.length === LENSES.length) {
    return { error: "every reviewer failed", plan, unresolved: [...escalated.values()], rounds };
  }
  if (blocking.length === 0) break;

  if (round === MAX_ROUNDS) {
    for (const item of blocking) {
      remember(item, [item.lens], `still blocking after ${MAX_ROUNDS} rounds: ${item.why}`);
    }
    break;
  }

  // ---------- Step 4: revise ----------

  report(`Round ${round}: revising the plan for ${blocking.length} blocking finding(s)`);
  let revision;
  try {
    revision = toText(
      await tools.Agent({
        agent: "general-purpose",
        description: `revise plan (round ${round})`,
        prompt: [
          `Revise this plan to fix the blocking findings. The grill note is at ${notePath}; it stays the source of truth.`,
          "",
          "Blocking findings:",
          ...blocking.map((item, position) => `${position + 1}. [${item.lens}] ${item.issue} (why it blocks: ${item.why})`),
          "",
          PLAN_SHAPE,
          "",
          "For each finding choose one:",
          "- Fix it in the plan.",
          "- Contest it: the finding is wrong. Give the evidence.",
          "- Decision: it needs a choice only the human can make, and the grill note does not settle it. Give the reason.",
          "",
          READ_ONLY,
          "Reply in exactly this shape and nothing else:",
          "<<<PLAN",
          "the full revised plan markdown",
          "PLAN>>>",
          "<<<CONTESTED",
          '[{"issue": "the finding text", "why": "evidence it is wrong"}]',
          "CONTESTED>>>",
          "<<<DECISIONS",
          '[{"issue": "the finding text", "why": "why only the human can decide"}]',
          "DECISIONS>>>",
          "Use [] for an empty list.",
          "",
          "Current plan:",
          "<<<CURRENT",
          plan,
          "CURRENT>>>",
        ].join("\n"),
      }),
    );
  } catch (failure) {
    return { error: `the reviser failed: ${failure.message}`, plan, unresolved: [...escalated.values()], rounds };
  }

  const revisedPlan = marked(revision, "PLAN");
  if (!revisedPlan) {
    return { error: "the reviser did not return a plan", plan, unresolved: [...escalated.values()], rounds };
  }
  plan = revisedPlan;
  const lensesOf = (item) => {
    const match = blocking.filter((entry) => entry.issue.trim() === String(item.issue).trim());
    return match.length > 0 ? match.map((entry) => entry.lens) : [];
  };
  for (const item of parseMarkedList(revision, "CONTESTED")) {
    if (item.issue) remember(item, lensesOf(item), CONTESTED, item.why || "");
  }
  for (const item of parseMarkedList(revision, "DECISIONS")) {
    if (item.issue) remember(item, lensesOf(item), item.why || "needs a decision from Joey");
  }
}

return {
  plan,
  unresolved: [...escalated.values()],
  nits: [...nitsByLens.entries()].flatMap(([lens, texts]) => texts.map((text) => ({ lens, text }))),
  rounds,
  neverReviewed,
};
