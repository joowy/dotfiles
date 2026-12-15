// review-lenses.js: review loop workflow for pi codemode.
//
// Each round starts one fresh Reviewer agent per lens, in parallel. If any
// reviewer reports P0 or P1 findings, one Fixer agent fixes them, and the next
// round starts new reviewers with empty sessions. The loop stops when no lens
// reports a blocking finding, or after `maxRounds` review rounds.
//
// The run_workflow tool (extensions/workflow-runner.ts) runs this file as the
// body of an async function with `tools`, `args`, and `progress` in scope:
//   args.input      what to review; empty means the uncommitted git changes
//   args.lenses     optional list of { name, focus }
//   args.maxRounds  optional number of review rounds, default 3
//   args.path       optional worktree_path for the agents (another repository)

const target =
  (args.input || "").trim() ||
  "the uncommitted changes in the current git repository: staged, unstaged, and untracked files";
const maxRounds = args.maxRounds ?? 3;
const lenses = args.lenses ?? [
  {
    name: "correctness",
    focus:
      "bugs, logic errors, broken edge cases, regressions, and whether the change does what it claims to do",
  },
  {
    name: "simplicity",
    focus:
      "readability, naming, duplication, dead code, and simpler alternatives that fit the existing patterns",
  },
  {
    name: "tests",
    focus:
      "missing or weak tests, untested edge cases, and whether the existing tests and validators still pass",
  },
];

const placement = args.path ? { worktree_path: args.path } : {};
// `progress` exists under run_workflow; codemode does not provide it.
const report = typeof progress === "function" ? progress : () => {};

function toText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.output === "string") return value.output;
  return JSON.stringify(value);
}

function reviewPrompt(lens) {
  return [
    `Review target: ${target}`,
    "",
    `Lens: ${lens.name}. Look only at ${lens.focus}. Other reviewers cover the other lenses, so do not report findings outside this lens.`,
    "",
    "Do not use the codemode tool. Use read, grep, and bash directly.",
    "Do not edit any file.",
    "",
    "End your reply with exactly one final line in this form, where the number counts your P0 and P1 findings:",
    "BLOCKING: <number>",
  ].join("\n");
}

function countBlocking(report) {
  const matches = [...report.matchAll(/BLOCKING:\s*(\d+)/g)];
  if (matches.length > 0) return Number(matches[matches.length - 1][1]);
  // Fallback when the reviewer forgot the final line: count P0 and P1 labels.
  return (report.match(/\bP[01]\b/g) || []).length;
}

function fixPrompt(reviews) {
  const findings = reviews
    .filter((review) => review.blocking > 0)
    .map((review) => `### Lens: ${review.lens}\n\n${review.report}`)
    .join("\n\n");
  return [
    `Review target: ${target}`,
    "",
    "Independent reviewers reported the findings below. Fix every P0 and P1 finding.",
    "",
    findings,
  ].join("\n");
}

const rounds = [];
let status = "stopped";

for (let round = 1; round <= maxRounds; round += 1) {
  report(`Round ${round}: ${lenses.length} reviewers running`);
  const settled = await Promise.allSettled(
    lenses.map((lens) =>
      tools.Agent({
        agent: "Reviewer",
        description: `review: ${lens.name} (round ${round})`,
        prompt: reviewPrompt(lens),
        ...placement,
      }),
    ),
  );

  const reviews = settled.map((result, index) => {
    const lens = lenses[index].name;
    if (result.status === "rejected") {
      return { lens, failed: true, blocking: 0, report: `Reviewer failed: ${result.reason}` };
    }
    const report = toText(result.value);
    return { lens, failed: false, blocking: countBlocking(report), report };
  });

  const failedCount = reviews.filter((review) => review.failed).length;
  const blockingTotal = reviews.reduce((sum, review) => sum + review.blocking, 0);
  const roundRecord = { round, reviews, blockingTotal, fix: null };
  rounds.push(roundRecord);

  if (failedCount === reviews.length) {
    status = "error: every reviewer failed";
    break;
  }
  if (blockingTotal === 0) {
    status = failedCount > 0 ? "clean, but some reviewers failed" : "clean";
    break;
  }
  if (round === maxRounds) {
    status = `blocking findings remain after ${maxRounds} rounds`;
    break;
  }

  report(`Round ${round}: fixer working on ${blockingTotal} blocking findings`);
  try {
    const fixResult = await tools.Agent({
      agent: "Fixer",
      description: `fix: round ${round} findings`,
      prompt: fixPrompt(reviews),
      ...placement,
    });
    roundRecord.fix = toText(fixResult);
  } catch (error) {
    roundRecord.fix = `Fixer failed: ${error}`;
    status = "error: fixer failed";
    break;
  }
}

// Report: a short log for every round, then the full reports of the last round.
const lines = [`# review-lenses: ${status}`, "", `Target: ${target}`, ""];
for (const record of rounds) {
  const perLens = record.reviews
    .map((review) => `${review.lens} ${review.failed ? "failed" : review.blocking}`)
    .join(", ");
  lines.push(`## Round ${record.round}: ${record.blockingTotal} blocking (${perLens})`);
  if (record.fix) lines.push("", "### Fixer summary", "", record.fix);
  lines.push("");
}
const lastRound = rounds[rounds.length - 1];
lines.push(`## Last round reports`, "");
for (const review of lastRound.reviews) {
  lines.push(`### ${review.lens}`, "", review.report, "");
}
return lines.join("\n");
