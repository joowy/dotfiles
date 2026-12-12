/**
 * workflow-runner.ts: adds the `run_workflow` tool.
 *
 * The tool loads a JavaScript workflow file from ~/.pi/agent/codemode-workflows/<name>.js
 * and runs it in Node. The model only sends the workflow name and an input string, so it
 * never has to write the script itself.
 *
 * A workflow file is the body of an async function. It gets three values:
 *   tools     call any tool the session can call, for example `await tools.Agent({ ... })`
 *   args      { input } from the tool call
 *   progress  progress(message) shows a status line while the workflow runs
 * Whatever it returns becomes the tool result. The same file format also runs inside codemode.
 */

import { Type } from "@earendil-works/pi-ai";
import { defineTool, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const workflowDirectory = join(homedir(), ".pi", "agent", "codemode-workflows");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

async function listWorkflows(): Promise<string[]> {
  try {
    const entries = await readdir(workflowDirectory);
    return entries.filter((entry) => entry.endsWith(".js")).map((entry) => entry.slice(0, -3));
  } catch {
    return [];
  }
}

function textOf(result: { content?: Array<{ type: string; text?: string }> }): string {
  return (result.content ?? [])
    .filter((part) => part.type === "text")
    .map((part) => part.text ?? "")
    .join("\n");
}

const runWorkflowTool = defineTool({
  name: "run_workflow",
  label: "Run workflow",
  description:
    "Run a JavaScript workflow file from ~/.pi/agent/codemode-workflows. The workflow dispatches agents and other tools by itself and returns a report.",
  parameters: Type.Object({
    workflow: Type.String({ description: "Workflow file name without .js, for example review-lenses" }),
    input: Type.Optional(Type.String({ description: "Free text passed to the workflow as args.input" })),
  }),

  async execute(_toolCallId, params, signal, onUpdate, context) {
    const fail = (text: string) => ({ content: [{ type: "text" as const, text }], details: {}, isError: true });

    if (!/^[A-Za-z0-9_-]+$/.test(params.workflow)) return fail(`Invalid workflow name: ${params.workflow}`);

    let source: string;
    try {
      source = await readFile(join(workflowDirectory, `${params.workflow}.js`), "utf8");
    } catch {
      const available = await listWorkflows();
      return fail(`Unknown workflow "${params.workflow}". Available: ${available.join(", ") || "none"}`);
    }

    // Same calling convention as codemode: tools.<name>(args) resolves to the structured
    // result when the tool has one, otherwise to its text, and rejects on tool errors.
    const tools = new Proxy(
      {},
      {
        get: (_target, name) => async (toolArguments: unknown) => {
          const outcome = await context.executeTool(String(name), toolArguments ?? {}, { signal });
          const text = textOf(outcome.result);
          if (outcome.isError) throw new Error(text || `Tool ${String(name)} failed`);
          return outcome.result.structuredContent ?? text;
        },
      },
    );

    const progress = (message: string) =>
      onUpdate?.({ content: [{ type: "text", text: message }], details: {} });

    try {
      const run = new AsyncFunction("tools", "args", "progress", source);
      const returned = await run(tools, { input: params.input ?? "" }, progress);
      const text = typeof returned === "string" ? returned : JSON.stringify(returned, null, 2);
      return { content: [{ type: "text", text: text ?? "(workflow returned nothing)" }], details: {} };
    } catch (error) {
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      return fail(`Workflow "${params.workflow}" failed:\n${message}`);
    }
  },
});

export default function (pi: ExtensionAPI) {
  pi.registerTool(runWorkflowTool);
}
