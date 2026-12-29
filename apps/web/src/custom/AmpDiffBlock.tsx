import { useState } from "react";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  FileCode2Icon,
  TerminalIcon,
  WrenchIcon,
  XCircleIcon,
} from "lucide-react";

import { cn } from "../lib/utils";
import type { NormalizedAmpBlock } from "./ampApi";

type ToolUseBlock = Extract<NormalizedAmpBlock, { kind: "tool_use" }>;

interface ParsedFileEdit {
  filePath: string;
  removedLines: string[];
  addedLines: string[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function extractFileEdits(name: string, input: unknown): ParsedFileEdit[] | null {
  const lower = name.toLowerCase();
  const obj = asRecord(input);
  if (!obj) return null;

  const pathVal =
    (typeof obj.path === "string" && obj.path) ||
    (typeof obj.file_path === "string" && obj.file_path) ||
    (typeof obj.filePath === "string" && obj.filePath) ||
    (typeof obj.target_file === "string" && obj.target_file) ||
    "";

  // Edit / edit_file / str_replace style: old_str/new_str or old_string/new_string
  const oldStr =
    typeof obj.old_str === "string"
      ? obj.old_str
      : typeof obj.old_string === "string"
        ? obj.old_string
        : typeof obj.oldText === "string"
          ? obj.oldText
          : null;
  const newStr =
    typeof obj.new_str === "string"
      ? obj.new_str
      : typeof obj.new_string === "string"
        ? obj.new_string
        : typeof obj.newText === "string"
          ? obj.newText
          : null;

  if (oldStr !== null || newStr !== null) {
    return [
      {
        filePath: pathVal || name,
        removedLines: oldStr ? oldStr.split("\n") : [],
        addedLines: newStr ? newStr.split("\n") : [],
      },
    ];
  }

  // MultiEdit / edits array
  if (Array.isArray(obj.edits) && obj.edits.length > 0) {
    const edits: ParsedFileEdit[] = [];
    for (const raw of obj.edits) {
      const e = asRecord(raw);
      if (!e) continue;
      const o =
        typeof e.old_str === "string"
          ? e.old_str
          : typeof e.old_string === "string"
            ? e.old_string
            : "";
      const n =
        typeof e.new_str === "string"
          ? e.new_str
          : typeof e.new_string === "string"
            ? e.new_string
            : "";
      edits.push({
        filePath: pathVal || name,
        removedLines: o ? o.split("\n") : [],
        addedLines: n ? n.split("\n") : [],
      });
    }
    if (edits.length > 0) return edits;
  }

  // Write / create_file style
  if (
    (lower.includes("write") || lower.includes("create_file")) &&
    typeof obj.content === "string" &&
    pathVal
  ) {
    return [
      {
        filePath: pathVal,
        removedLines: [],
        addedLines: obj.content.split("\n").slice(0, 120),
      },
    ];
  }

  return null;
}

function extractShellCommand(name: string, input: unknown): string | null {
  const lower = name.toLowerCase();
  if (!/(bash|shell|cmd|terminal|exec|run_command)/.test(lower)) return null;
  const obj = asRecord(input);
  if (!obj) return null;
  const cmd = obj.cmd ?? obj.command ?? obj.CommandLine;
  return typeof cmd === "string" && cmd.trim() ? cmd.trim() : null;
}

function shortenPath(p: string): string {
  const parts = p.split("/").filter(Boolean);
  if (parts.length <= 3) return p;
  return `…/${parts.slice(-3).join("/")}`;
}

export function AmpToolCallCard({ block }: { block: ToolUseBlock }) {
  const fileEdits = extractFileEdits(block.name, block.input);
  const shellCmd = fileEdits ? null : extractShellCommand(block.name, block.input);
  const isError = Boolean(block.pairedResult?.isError);
  const resultText = block.pairedResult?.output;
  const [open, setOpen] = useState(Boolean(fileEdits && fileEdits.length <= 2 && !isError));

  const isEdit = Boolean(fileEdits);
  const isShell = Boolean(shellCmd);
  const headerLabel = isEdit
    ? shortenPath(fileEdits![0]!.filePath)
    : isShell
      ? shellCmd!.length > 92
        ? `${shellCmd!.slice(0, 92)}…`
        : shellCmd!
      : block.summary || block.name;

  const addedTotal = fileEdits
    ? fileEdits.reduce((sum, e) => sum + e.addedLines.length, 0)
    : 0;
  const removedTotal = fileEdits
    ? fileEdits.reduce((sum, e) => sum + e.removedLines.length, 0)
    : 0;

  return (
    <div
      className={cn(
        "my-1.5 overflow-hidden rounded-lg border text-xs transition-colors",
        isError
          ? "border-destructive/40 bg-destructive/5"
          : "border-border/80 bg-muted/25",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-muted/45"
      >
        {open ? (
          <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        {isEdit ? (
          <FileCode2Icon className="size-3.5 shrink-0 text-orange-500" />
        ) : isShell ? (
          <TerminalIcon className="size-3.5 shrink-0 text-sky-500" />
        ) : (
          <WrenchIcon className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="shrink-0 font-mono text-[11px] font-semibold text-foreground/80">
          {block.name}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
          {headerLabel !== block.name ? headerLabel : ""}
        </span>
        {isEdit ? (
          <span className="flex shrink-0 items-center gap-1 font-mono text-[11px]">
            {addedTotal > 0 ? (
              <span className="text-emerald-600 dark:text-emerald-400">+{addedTotal}</span>
            ) : null}
            {removedTotal > 0 ? (
              <span className="text-rose-600 dark:text-rose-400">-{removedTotal}</span>
            ) : null}
          </span>
        ) : null}
        {isError ? (
          <XCircleIcon className="size-3.5 shrink-0 text-destructive" />
        ) : resultText !== undefined ? (
          <CheckCircle2Icon className="size-3.5 shrink-0 text-emerald-500/80" />
        ) : null}
      </button>

      {open ? (
        <div className="border-t border-border/60 bg-background/60">
          {fileEdits ? (
            <div className="divide-y divide-border/50 font-mono text-[11px] leading-[1.45]">
              {fileEdits.map((edit, idx) => (
                <div key={idx} className="max-h-72 overflow-auto">
                  {edit.removedLines.map((line, i) => (
                    <div
                      key={`r-${i}`}
                      className="flex bg-rose-500/10 px-2.5 text-rose-700 dark:text-rose-300"
                    >
                      <span className="mr-2 w-3 shrink-0 select-none opacity-65">-</span>
                      <span className="whitespace-pre-wrap break-all">{line}</span>
                    </div>
                  ))}
                  {edit.addedLines.map((line, i) => (
                    <div
                      key={`a-${i}`}
                      className="flex bg-emerald-500/10 px-2.5 text-emerald-700 dark:text-emerald-300"
                    >
                      <span className="mr-2 w-3 shrink-0 select-none opacity-65">+</span>
                      <span className="whitespace-pre-wrap break-all">{line}</span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : isShell ? (
            <div className="space-y-1.5 p-2.5 font-mono text-[11px]">
              <div className="rounded bg-muted/60 px-2 py-1 text-foreground/90 whitespace-pre-wrap break-all">
                <span className="mr-1.5 select-none text-muted-foreground">$</span>
                {shellCmd}
              </div>
              {resultText ? (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-border/50 bg-background/80 p-2 text-[11px] text-muted-foreground">
                  {resultText}
                </pre>
              ) : null}
            </div>
          ) : (
            <div className="space-y-2 p-2.5 font-mono text-[11px]">
              {block.input !== undefined ? (
                <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 text-foreground/85">
                  {typeof block.input === "string"
                    ? block.input
                    : JSON.stringify(block.input, null, 2)}
                </pre>
              ) : null}
              {resultText ? (
                <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded border border-border/50 bg-background/80 p-2 text-muted-foreground">
                  {resultText}
                </pre>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
