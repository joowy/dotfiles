/**
 * Merged /copy command for pi.
 *
 * Replaces the separate npm packages @penumbral-labs/pi-copy-code (code-block
 * picker) and pi's built-in whole-message /copy. One command opens a picker
 * with the last ten assistant replies, newest first, and starts on the Current
 * tab with "Copy entire message" selected.
 *
 * Pi core checks for the exact text "/copy" in its editor submit handler before
 * extension commands run, so an extension command named "copy" cannot take
 * over cleanly. This extension installs an editor subclass through the
 * cooperative chainEditorComponent pattern and wraps the editor's onSubmit
 * callback. When the trimmed text is exactly "/copy", the wrapper passes
 * "/copy-picker" to pi's original handler instead. Pi core stays unpatched.
 *
 * Code extraction, tab rendering, search, and wrapping helpers are ported from
 * @penumbral-labs/pi-copy-code v0.4.0, with quote mode, edit-before-copy, and
 * Alt+Q shortcuts removed.
 */

import { isKeyRelease, isKeyRepeat, Markdown, matchesKey, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { KeyId, MarkdownTheme, TUI } from "@earendil-works/pi-tui";
import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  CustomEditor,
  copyToClipboard,
  getMarkdownTheme,
  type EditorComponent,
  type ExtensionAPI,
  type ExtensionCommandContext,
  type ExtensionContext,
  type ExtensionUIContext,
  type SessionEntry,
  type Theme,
} from "@earendil-works/pi-coding-agent";

type CopyContext = ExtensionCommandContext | ExtensionContext;

export type CodeBlock = {
  index: number;
  language: string;
  code: string;
};

export type CopyChoice = {
  label: string;
  code: string;
  language: string;
  labelOnly?: boolean;
};

export type AssistantReply = {
  ordinal: number;
  text: string;
  blocks: CodeBlock[];
};

export const DEFAULT_REPLY_LIMIT = 10;

const COPY_COMMAND_NAME = "copy-picker";
const COPY_WIDGET_KEY = "copy-picker";
const COPY_SHORTCUTS: readonly KeyId[] = ["alt+c", "ctrl+alt+c", "ctrl+super+c"];
const TERMINAL_INPUT_SHORTCUTS: readonly KeyId[] = ["alt+c", "ctrl+alt+c"];

type PickerResult = { code: string } | undefined;

type TerminalInputResult = { consume?: boolean; data?: string } | undefined;

export function handleCopyTerminalInput(
  data: string,
  runCopyPicker: () => void,
): TerminalInputResult {
  const shortcutMatches = TERMINAL_INPUT_SHORTCUTS.some((shortcut) => matchesKey(data, shortcut));
  if (!shortcutMatches) {
    return undefined;
  }

  if (!isKeyRelease(data) && !isKeyRepeat(data)) {
    runCopyPicker();
  }

  return { consume: true };
}

function resolveEntries(context: CopyContext): SessionEntry[] {
  const sessionManager = context.sessionManager;
  const entries =
    typeof sessionManager.getBranch === "function"
      ? sessionManager.getBranch()
      : sessionManager.getEntries();
  return Array.isArray(entries) ? entries : [];
}

function assistantMessageHasText(message: AssistantMessage): boolean {
  return message.content.some((content) => content.type === "text" && content.text.trim().length > 0);
}

function assistantMessageText(entry: SessionEntry): string {
  if (entry.type !== "message") {
    return "";
  }

  const message = entry.message;
  if (message.role !== "assistant" || !Array.isArray(message.content)) {
    return "";
  }

  const textParts: string[] = [];
  for (const content of message.content) {
    if (content.type === "text" && typeof content.text === "string") {
      textParts.push(content.text);
    }
  }
  return textParts.join("\n");
}

function isAssistantReply(message: AssistantMessage): boolean {
  if (message.stopReason !== "stop" && !assistantMessageHasText(message)) {
    return false;
  }
  return true;
}

export function collectAssistantReplies(
  entries: SessionEntry[],
  limit = DEFAULT_REPLY_LIMIT,
): AssistantReply[] {
  const collected: AssistantReply[] = [];

  for (const entry of entries) {
    if (entry.type !== "message") {
      continue;
    }

    const message = entry.message;
    if (message.role !== "assistant") {
      continue;
    }
    if (!isAssistantReply(message)) {
      continue;
    }

    const text = assistantMessageText(entry);
    if (!text.trim()) {
      continue;
    }

    collected.push({ ordinal: 0, text, blocks: extractCodeBlocks(text) });
  }

  const tail = limit > 0 ? collected.slice(-limit) : collected.slice();
  return tail.map((reply, index) => ({ ...reply, ordinal: index + 1 }));
}

function getLatestAssistantText(entries: SessionEntry[]): string | undefined {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry.type !== "message") {
      continue;
    }

    const message = entry.message;
    if (message.role !== "assistant") {
      continue;
    }
    if (!isAssistantReply(message)) {
      continue;
    }

    return assistantMessageText(entry).trim() || undefined;
  }
  return undefined;
}

type FenceOpen = { character: "`" | "~"; length: number; indent: string; language: string };

function matchFenceOpen(line: string): FenceOpen | undefined {
  const openingMatch = line.match(/^[ \t]*(`{3,}|~{3,})([^\r\n]*)$/);
  if (!openingMatch) {
    return undefined;
  }
  return {
    character: openingMatch[1][0] as "`" | "~",
    length: openingMatch[1].length,
    indent: line.slice(0, line.length - openingMatch[1].length - openingMatch[2].length),
    language: (openingMatch[2] || "").trim().split(/\s+/)[0] || "",
  };
}

function isFenceClose(line: string, fence: FenceOpen): boolean {
  return new RegExp(`^[ \\t]*${fence.character}{${fence.length},}[ \\t]*$`).test(line);
}

export function extractCodeBlocks(markdown: string): CodeBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: CodeBlock[] = [];

  let fence: FenceOpen | undefined;
  let buffer: string[] = [];

  for (const line of lines) {
    if (!fence) {
      fence = matchFenceOpen(line);
      buffer = [];
      continue;
    }

    if (isFenceClose(line, fence)) {
      blocks.push({ index: blocks.length + 1, language: fence.language, code: buffer.join("\n") });
      fence = undefined;
      buffer = [];
      continue;
    }

    if (line.trim() === "") {
      buffer.push(line);
      continue;
    }

    let removeCount = 0;
    while (
      removeCount < fence.indent.length &&
      removeCount < line.length &&
      /[ \t]/.test(line[removeCount])
    ) {
      removeCount += 1;
    }
    buffer.push(line.slice(removeCount));
  }

  return blocks;
}

function lineCount(text: string): number {
  return text === "" ? 0 : text.split("\n").length;
}

function describeBlock(block: CodeBlock): string {
  const codeLines = block.code.split("\n");
  const firstLine = codeLines.find((line) => line.trim())?.trim().slice(0, 60) || "(blank)";
  const lines = block.code === "" ? 0 : codeLines.length;
  return `${block.index}. ${block.language || "text"} (${lines} line${lines === 1 ? "" : "s"}) ${firstLine}`;
}

export function wrapIndex(index: number, delta: number, count: number): number {
  if (count <= 0) {
    return 0;
  }
  return ((index + delta) % count + count) % count;
}

export function responseTabLabels(count: number): string[] {
  const labels: string[] = [];
  for (let index = 0; index < count; index += 1) {
    labels.push(index === 0 ? "Current" : `Prev ${index}`);
  }
  return labels;
}

export function tabWindow(
  cellWidths: number[],
  activeIndex: number,
  width: number,
): { start: number; end: number; leftMore: boolean; rightMore: boolean } {
  const tabCount = cellWidths.length;
  if (tabCount === 0) {
    return { start: 0, end: 0, leftMore: false, rightMore: false };
  }

  const separatorWidth = 1;
  const totalWidth = cellWidths.reduce((sum, cellWidth) => sum + cellWidth, 0) + (tabCount - 1) * separatorWidth;
  if (totalWidth <= width) {
    return { start: 0, end: tabCount, leftMore: false, rightMore: false };
  }

  const availableWidth = Math.max(1, width - 2);
  const active = Math.min(Math.max(0, activeIndex), tabCount - 1);

  let windowStart = active;
  let windowEnd = active + 1;
  let usedWidth = cellWidths[active];
  let shouldGrow = true;
  while (shouldGrow) {
    shouldGrow = false;
    if (
      windowEnd < tabCount &&
      usedWidth + separatorWidth + cellWidths[windowEnd] <= availableWidth
    ) {
      usedWidth += separatorWidth + cellWidths[windowEnd];
      windowEnd += 1;
      shouldGrow = true;
    }
    if (
      windowStart - 1 >= 0 &&
      usedWidth + separatorWidth + cellWidths[windowStart - 1] <= availableWidth
    ) {
      usedWidth += separatorWidth + cellWidths[windowStart - 1];
      windowStart -= 1;
      shouldGrow = true;
    }
  }

  return {
    start: windowStart,
    end: windowEnd,
    leftMore: windowStart > 0,
    rightMore: windowEnd < tabCount,
  };
}

export function fuzzyScore(text: string, query: string): number {
  if (!query) {
    return 0;
  }

  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();

  let cursor = 0;
  let score = 0;
  let streak = 0;

  for (const character of needle) {
    const found = haystack.indexOf(character, cursor);
    if (found === -1) {
      return -1;
    }

    if (found === cursor) {
      streak += 1;
      score += 5 + streak;
    } else {
      streak = 0;
      score += 1;
    }
    score -= Math.min(found, 20) * 0.1;
    cursor = found + 1;
  }

  return Math.max(0, score);
}

export function filterCopyChoices(items: CopyChoice[], query: string): CopyChoice[] {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) {
    return items.slice();
  }

  const tokens = trimmedQuery.split(/\s+/);

  const scored: { item: CopyChoice; score: number; order: number }[] = [];
  items.forEach((item, order) => {
    const haystack = item.labelOnly
      ? item.label
      : `${item.label}\n${item.language}\n${item.code}`;

    let total = 0;
    let matched = true;
    for (const token of tokens) {
      const score = fuzzyScore(haystack, token);
      if (score < 0) {
        matched = false;
        break;
      }
      total += score;
    }

    if (matched) {
      scored.push({ item, score: total, order });
    }
  });

  scored.sort((left, right) => right.score - left.score || left.order - right.order);
  return scored.map((entry) => entry.item);
}

export function createCopyChoices(reply: AssistantReply): CopyChoice[] {
  const choices: CopyChoice[] = [
    {
      label: "Copy entire message",
      code: reply.text.trim(),
      language: "",
      labelOnly: true,
    },
  ];

  for (const block of reply.blocks) {
    choices.push({
      label: describeBlock(block),
      code: block.code,
      language: block.language,
    });
  }

  return choices;
}

function fenceCode(code: string, language: string): string {
  const longestBacktickRun = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(Math.max(3, longestBacktickRun + 1));
  return `${fence}${language}\n${code}\n${fence}`;
}

function isBackspace(data: string): boolean {
  return data === "\x7f" || data === "\b" || matchesKey(data, "backspace");
}

function isPrintable(data: string): boolean {
  return data.length === 1 && data >= " " && data !== "\x7f";
}

export class CodeBlockPickerComponent {
  private selectedIndex = 0;
  private replyIndex: number;
  private readonly choicesByReply: CopyChoice[][];
  private readonly maximumChoiceCount: number;
  private query = "";
  private searching = false;

  constructor(
    private readonly replies: AssistantReply[],
    private readonly theme: Theme,
    private readonly markdownTheme: MarkdownTheme,
    private readonly tui: TUI,
    private readonly done: (result: PickerResult) => void,
  ) {
    this.choicesByReply = replies.map((reply) => createCopyChoices(reply));
    this.maximumChoiceCount = this.choicesByReply.reduce(
      (maximum, choices) => Math.max(maximum, choices.length),
      1,
    );
    this.replyIndex = Math.max(0, this.replies.length - 1);
  }

  private activeQuery(): string {
    return this.searching ? this.query : "";
  }

  private currentChoices(): CopyChoice[] {
    return this.choicesByReply[this.replyIndex] ?? [];
  }

  private visibleChoices(): CopyChoice[] {
    return filterCopyChoices(this.currentChoices(), this.activeQuery());
  }

  private switchReply(delta: number): void {
    if (this.replies.length <= 1) {
      return;
    }
    this.replyIndex = wrapIndex(this.replyIndex, delta, this.replies.length);
    this.selectedIndex = 0;
    this.searching = false;
    this.query = "";
    this.tui.requestRender();
  }

  private exitSearch(): void {
    this.searching = false;
    this.query = "";
    this.selectedIndex = 0;
    this.tui.requestRender();
  }

  private renderTabStrip(innerWidth: number): string {
    const replyCount = this.replies.length;
    const activeDisplayIndex = replyCount - 1 - this.replyIndex;
    const labels = responseTabLabels(replyCount);
    const cells = labels.map((label) => ` ${label} `);
    const cellWidths = cells.map((cell) => visibleWidth(cell));
    const tabView = tabWindow(cellWidths, activeDisplayIndex, innerWidth);
    const scrolling = tabView.leftMore || tabView.rightMore;

    const borderStyle = (value: string) => this.theme.fg("border", value);
    let output = "";
    let visibleColumnCount = 0;

    if (scrolling) {
      output += tabView.leftMore ? this.theme.fg("accent", "‹") : " ";
      visibleColumnCount += 1;
    }

    for (let index = tabView.start; index < tabView.end; index += 1) {
      if (index > tabView.start) {
        output += borderStyle("│");
        visibleColumnCount += 1;
      }
      output +=
        index === activeDisplayIndex
          ? this.theme.fg("accent", cells[index])
          : this.theme.fg("dim", cells[index]);
      visibleColumnCount += cellWidths[index];
    }

    if (scrolling) {
      const rightMarker = tabView.rightMore ? this.theme.fg("accent", "›") : " ";
      const padding = Math.max(0, innerWidth - visibleColumnCount - 1);
      output += " ".repeat(padding) + rightMarker;
    } else {
      output += " ".repeat(Math.max(0, innerWidth - visibleColumnCount));
    }

    return output;
  }

  render(width: number): string[] {
    const listWidth = Math.max(1, Math.min(36, Math.floor(width * 0.38)));
    const previewWidth = Math.max(1, width - listWidth - 3);
    const maximumHeight = Math.min(28, Math.max(this.maximumChoiceCount + 6, 14));

    const visibleChoices = this.visibleChoices();
    if (this.selectedIndex >= visibleChoices.length) {
      this.selectedIndex = Math.max(0, visibleChoices.length - 1);
    }

    const innerWidth = listWidth + previewWidth + 1;
    const boxRows = maximumHeight - 2;
    const showSearch = this.searching;
    const showStrip = this.replies.length > 1;
    const searchRows = showSearch ? 1 : 0;
    const itemRows = Math.max(1, boxRows - searchRows);

    const offset = Math.min(
      Math.max(0, this.selectedIndex - itemRows + 1),
      Math.max(0, visibleChoices.length - itemRows),
    );

    const leftLines: string[] = [];
    if (showSearch) {
      const counter = `${visibleChoices.length}/${this.currentChoices().length}`;
      const searchLine = `/${this.query}█  ${counter}`;
      leftLines.push(truncateToWidth(this.theme.fg("accent", searchLine), listWidth, undefined, true));
    }
    if (visibleChoices.length === 0) {
      leftLines.push(truncateToWidth(this.theme.fg("dim", "  (no matches)"), listWidth, undefined, true));
    } else {
      for (
        let index = offset;
        index < Math.min(visibleChoices.length, offset + itemRows);
        index += 1
      ) {
        const item = visibleChoices[index];
        const prefix = index === this.selectedIndex ? "> " : "  ";
        const text = prefix + item.label;
        const styled =
          index === this.selectedIndex
            ? this.theme.fg("accent", text)
            : this.theme.fg("dim", text);
        leftLines.push(truncateToWidth(styled, listWidth, undefined, true));
      }
    }

    const selectedChoice = visibleChoices[this.selectedIndex];
    let previewLines: string[] = [];
    if (selectedChoice) {
      const markdownText = selectedChoice.labelOnly
        ? selectedChoice.code
        : fenceCode(selectedChoice.code, selectedChoice.language);
      const markdownComponent = new Markdown(markdownText, 0, 1, this.markdownTheme);
      previewLines = markdownComponent.render(previewWidth).slice(0, boxRows);
    }

    const borderStyle = (value: string) => this.theme.fg("border", value);
    const divider = borderStyle("│");
    const lines: string[] = [];

    if (showStrip) {
      lines.push(borderStyle("┌") + borderStyle("─".repeat(innerWidth)) + borderStyle("┐"));
      lines.push(divider + this.renderTabStrip(innerWidth) + divider);
      lines.push(
        borderStyle("├") +
          borderStyle("─".repeat(listWidth)) +
          borderStyle("┬") +
          borderStyle("─".repeat(previewWidth)) +
          borderStyle("┤"),
      );
    } else {
      lines.push(
        borderStyle("┌") +
          borderStyle("─".repeat(listWidth)) +
          borderStyle("┬") +
          borderStyle("─".repeat(previewWidth)) +
          borderStyle("┐"),
      );
    }

    for (let index = 0; index < boxRows; index += 1) {
      const left = leftLines[index] || " ".repeat(listWidth);
      const right = truncateToWidth(previewLines[index] || "", previewWidth, undefined, true);
      lines.push(divider + left + divider + right + divider);
    }

    lines.push(
      borderStyle("└") +
        borderStyle("─".repeat(listWidth)) +
        borderStyle("┴") +
        borderStyle("─".repeat(previewWidth)) +
        borderStyle("┘"),
    );

    const replySegment = this.replies.length > 1 ? "←/→ replies • " : "";
    const hint = this.searching
      ? ` ↑↓ navigate • enter copy • ⌫/esc back `
      : ` ${replySegment}↑↓/j/k blocks • enter copy • / search • esc/q cancel `;
    const hintWidth = visibleWidth(hint);
    const padding = Math.max(0, width - hintWidth);
    lines.push(this.theme.fg("dim", " ".repeat(Math.floor(padding / 2)) + hint));

    return lines.map((line) => (visibleWidth(line) > width ? truncateToWidth(line, width, "") : line));
  }

  handleInput(data: string): void {
    const visibleChoices = this.visibleChoices();

    if (matchesKey(data, "ctrl+c")) {
      this.done(undefined);
      return;
    }

    if (this.searching) {
      if (matchesKey(data, "escape")) {
        this.exitSearch();
      } else if (isBackspace(data)) {
        if (this.query.length === 0) {
          this.exitSearch();
        } else {
          this.query = this.query.slice(0, -1);
          this.selectedIndex = 0;
          this.tui.requestRender();
        }
      } else if (matchesKey(data, "enter")) {
        const item = visibleChoices[this.selectedIndex];
        if (item) {
          this.done({ code: item.code });
        }
      } else if (matchesKey(data, "up")) {
        this.selectedIndex = wrapIndex(this.selectedIndex, -1, visibleChoices.length);
        this.tui.requestRender();
      } else if (matchesKey(data, "down")) {
        this.selectedIndex = wrapIndex(this.selectedIndex, 1, visibleChoices.length);
        this.tui.requestRender();
      } else if (isPrintable(data)) {
        this.query += data;
        this.selectedIndex = 0;
        this.tui.requestRender();
      }
      return;
    }

    if (data === "/") {
      this.searching = true;
      this.query = "";
      this.selectedIndex = 0;
      this.tui.requestRender();
    } else if (matchesKey(data, "left") || matchesKey(data, "shift+tab")) {
      this.switchReply(1);
    } else if (matchesKey(data, "right") || matchesKey(data, "tab")) {
      this.switchReply(-1);
    } else if (matchesKey(data, "up") || data === "k") {
      this.selectedIndex = wrapIndex(this.selectedIndex, -1, visibleChoices.length);
      this.tui.requestRender();
    } else if (matchesKey(data, "down") || data === "j") {
      this.selectedIndex = wrapIndex(this.selectedIndex, 1, visibleChoices.length);
      this.tui.requestRender();
    } else if (matchesKey(data, "enter")) {
      const item = visibleChoices[this.selectedIndex];
      if (item) {
        this.done({ code: item.code });
      }
    } else if (matchesKey(data, "escape") || data === "q") {
      this.done(undefined);
    }
  }

  invalidate(): void {}
}

async function chooseCopyChoice(
  replies: AssistantReply[],
  context: CopyContext,
  setActivePicker: (picker: CodeBlockPickerComponent | undefined) => void,
): Promise<PickerResult> {
  const markdownTheme = { ...getMarkdownTheme(), codeBlockIndent: "" };

  return await new Promise<PickerResult>((resolve) => {
    let settled = false;
    let createdPicker: CodeBlockPickerComponent | undefined;

    const finish = (result: PickerResult) => {
      if (settled) {
        return;
      }
      settled = true;
      setActivePicker(undefined);
      context.ui.setWidget(COPY_WIDGET_KEY, undefined);
      resolve(result);
    };

    context.ui.setWidget(
      COPY_WIDGET_KEY,
      (tui, theme) => {
        createdPicker = new CodeBlockPickerComponent(
          replies,
          theme,
          markdownTheme,
          tui,
          finish,
        );
        return createdPicker;
      },
      { placement: "belowEditor" },
    );
    setActivePicker(createdPicker);
  });
}

type EditorConstructor = new (...editorArguments: any[]) => CustomEditor;

interface CooperativeEditorFactory {
  (...editorArguments: any[]): EditorComponent;
  editorClass?: EditorConstructor;
}

function chainEditorComponent(
  ui: ExtensionUIContext,
  makeEditorClass: (base: EditorConstructor) => EditorConstructor,
): void {
  const previousFactory = ui.getEditorComponent() as CooperativeEditorFactory | undefined;
  let composedEditorClass: EditorConstructor | undefined = previousFactory?.editorClass
    ? makeEditorClass(previousFactory.editorClass)
    : undefined;

  const factory: CooperativeEditorFactory = (...editorArguments: any[]) => {
    if (!composedEditorClass) {
      let baseEditorClass: EditorConstructor = CustomEditor;
      if (previousFactory) {
        try {
          const probeEditor = previousFactory(...editorArguments);
          if (
            probeEditor &&
            typeof probeEditor.handleInput === "function" &&
            typeof probeEditor.getText === "function"
          ) {
            baseEditorClass = probeEditor.constructor as EditorConstructor;
          }
        } catch {}
      }
      composedEditorClass = makeEditorClass(baseEditorClass);
      factory.editorClass = composedEditorClass;
    }
    return new composedEditorClass(...editorArguments);
  };
  if (composedEditorClass) {
    factory.editorClass = composedEditorClass;
  }
  ui.setEditorComponent(
    factory as NonNullable<Parameters<ExtensionUIContext["setEditorComponent"]>[0]>,
  );
}

function makeCopyEditorClass(base: EditorConstructor): EditorConstructor {
  return class CopyEditor extends base {
    constructor(...editorArguments: any[]) {
      super(...editorArguments);

      type SubmitHandler = ((text: string) => void) | undefined;
      const wrapSubmitHandler = (handler: SubmitHandler): SubmitHandler =>
        handler
          ? (text: string) => {
              const trimmedText = text.trim();
              handler(trimmedText === "/copy" ? `/${COPY_COMMAND_NAME}` : text);
            }
          : undefined;

      const inheritedDescriptor = Object.getOwnPropertyDescriptor(this, "onSubmit");
      const inheritedSetter = inheritedDescriptor?.set;
      if (inheritedSetter) {
        const inheritedGetter = inheritedDescriptor.get;
        Object.defineProperty(this, "onSubmit", {
          configurable: true,
          enumerable: true,
          get: () => inheritedGetter?.call(this),
          set: (handler: SubmitHandler) => {
            inheritedSetter.call(this, wrapSubmitHandler(handler));
          },
        });
        return;
      }

      const inheritedValue: unknown = inheritedDescriptor?.value;
      let submitHandler: SubmitHandler =
        typeof inheritedValue === "function"
          ? wrapSubmitHandler(inheritedValue as (text: string) => void)
          : undefined;
      Object.defineProperty(this, "onSubmit", {
        configurable: true,
        enumerable: true,
        get: () => submitHandler,
        set: (handler: SubmitHandler) => {
          submitHandler = wrapSubmitHandler(handler);
        },
      });
    }
  };
}

async function copyAndNotify(text: string, context: CopyContext): Promise<void> {
  try {
    await copyToClipboard(text);
    const lines = lineCount(text);
    const lineLabel = `${lines} line${lines === 1 ? "" : "s"}`;
    context.ui.notify(`Copied ${lineLabel} to clipboard`, "info");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    context.ui.notify(`Copy failed: ${message}`, "error");
  }
}

function notifyUnexpectedError(error: unknown, context: CopyContext): void {
  const message = error instanceof Error ? error.message : String(error);
  context.ui.notify(`Copy failed: ${message}`, "error");
}

async function runCopyPicker(
  context: CopyContext,
  setActivePicker: (picker: CodeBlockPickerComponent | undefined) => void,
): Promise<void> {
  if ("waitForIdle" in context) {
    await context.waitForIdle();
  }

  const entries = resolveEntries(context);

  if (!context.hasUI || context.mode !== "tui") {
    const latestText = getLatestAssistantText(entries);
    if (!latestText) {
      context.ui.notify("No agent messages to copy yet.", "warning");
      return;
    }
    await copyAndNotify(latestText, context);
    return;
  }

  const replies = collectAssistantReplies(entries, DEFAULT_REPLY_LIMIT);
  if (replies.length === 0) {
    context.ui.notify("No agent messages to copy yet.", "warning");
    return;
  }

  const result = await chooseCopyChoice(replies, context, setActivePicker);
  if (result === undefined) {
    context.ui.notify("Copy cancelled", "info");
    return;
  }

  await copyAndNotify(result.code, context);
}

export default function copyExtension(pi: ExtensionAPI): void {
  let unsubscribeTerminalInput: (() => void) | undefined;
  let sessionEpoch = 0;
  let activeRunEpoch: number | undefined;
  let activePicker: CodeBlockPickerComponent | undefined;

  function clearTerminalInputListener(): void {
    unsubscribeTerminalInput?.();
    unsubscribeTerminalInput = undefined;
  }

  async function runGuarded(context: CopyContext): Promise<void> {
    if (activeRunEpoch !== undefined) {
      return;
    }

    const runEpoch = sessionEpoch;
    activeRunEpoch = runEpoch;
    try {
      await runCopyPicker(context, (picker) => {
        activePicker = picker;
      });
    } catch (error) {
      notifyUnexpectedError(error, context);
    } finally {
      if (activeRunEpoch === runEpoch && sessionEpoch === runEpoch) {
        activeRunEpoch = undefined;
      }
    }
  }

  pi.registerCommand(COPY_COMMAND_NAME, {
    description:
      "Copy the entire message or a code block from the last 10 assistant replies",
    handler: (_args, context) => runGuarded(context),
  });

  for (const shortcut of COPY_SHORTCUTS) {
    pi.registerShortcut(shortcut, {
      description: "Copy from the last 10 assistant replies",
      handler: (context) => runGuarded(context),
    });
  }

  pi.on("session_start", (_event, context) => {
    clearTerminalInputListener();
    sessionEpoch += 1;
    activeRunEpoch = undefined;

    if (!context.hasUI) {
      return;
    }

    chainEditorComponent(context.ui, makeCopyEditorClass);

    unsubscribeTerminalInput = context.ui.onTerminalInput((data) => {
      if (activePicker) {
        if (!isKeyRelease(data)) {
          activePicker.handleInput(data);
        }
        return { consume: true };
      }
      return handleCopyTerminalInput(data, () => {
        void runGuarded(context);
      });
    });
  });

  pi.on("session_shutdown", () => {
    clearTerminalInputListener();
    sessionEpoch += 1;
    activeRunEpoch = undefined;
    activePicker = undefined;
  });
}
