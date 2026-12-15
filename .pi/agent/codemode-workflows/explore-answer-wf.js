// explore-answer-wf.js: run several read-only research angles in parallel.
//
// Run through the run_workflow tool (extensions/workflow-runner.ts). The body of an async
// function with `tools`, `args` and `progress` in scope. `args.input` is JSON text:
//
//   { "angles": [{ "name": "short label", "prompt": "what to search and where", "breadth": "medium" }] }
//
// `breadth` is "quick", "medium" or "very thorough". Each angle gets one Explore agent. The
// agents run in parallel, at most MAX_PARALLEL_AGENTS at a time. It returns a list, one entry
// per angle, in the same order (the runner turns it into JSON text):
//
//   [{ name, findings }]      findings is null when the agent failed

const MAX_PARALLEL_AGENTS = 4;
const BREADTH_TEXT = {
  quick: "Do a quick pass: the most likely places only.",
  medium: "Search the likely places and one level beyond them.",
  "very thorough": "Search thoroughly: try several naming variants and follow every lead before you stop.",
};
const CITATION_RULES = [
  "Cite every claim: a file path with a line number for code, a note name for the vault, a session file for a past conversation.",
  "Quote exact identifiers, commands and numbers. Do not paraphrase them.",
  "If you cannot find evidence, say so. Do not guess.",
  "Rules: read-only. Create, edit, delete, stage, commit and push nothing. Do not use the codemode tool. Use read, grep, find and bash directly.",
  "Be concise: findings with citations, not a tour.",
].join("\n");

function toText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value.output === "string") return value.output;
  return JSON.stringify(value);
}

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

let input;
try {
  input = JSON.parse(args.input || "");
} catch {
  return { error: 'input must be JSON text like {"angles": [{"name": "...", "prompt": "..."}]}' };
}
const angles = input.angles;
if (!Array.isArray(angles) || angles.length === 0) {
  return { error: "input needs a non-empty angles list" };
}
for (const angle of angles) {
  if (!angle.name || !angle.prompt) return { error: `each angle needs a name and a prompt: ${JSON.stringify(angle)}` };
}

const report = typeof progress === "function" ? progress : () => {};
report(`Exploring ${angles.length} angle(s)`);

const settled = await settleWithLimit(
  angles.map((angle) => () =>
    tools.Agent({
      agent: "Explore",
      description: `explore: ${angle.name}`,
      prompt: [
        `Research angle: ${angle.name}`,
        "",
        angle.prompt,
        "",
        BREADTH_TEXT[angle.breadth] || BREADTH_TEXT.medium,
        CITATION_RULES,
      ].join("\n"),
    }),
  ),
  MAX_PARALLEL_AGENTS,
);

return settled.map((outcome, position) => ({
  name: angles[position].name,
  findings: outcome.status === "fulfilled" ? toText(outcome.value) : null,
}));
