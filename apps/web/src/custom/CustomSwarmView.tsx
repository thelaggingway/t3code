import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type { OrchestrationV2Subagent } from "@t3tools/contracts/orchestrationV2";
import { threadContextRecord } from "@t3tools/shared/composerContextReferences";
import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowUpRightIcon,
  BotIcon,
  CheckCircle2Icon,
  ChevronRightIcon,
  LayersIcon,
  Loader2Icon,
  PanelRightCloseIcon,
  PanelRightOpenIcon,
  PlayIcon,
  PlusIcon,
  SendIcon,
  ShieldCheckIcon,
  SquareIcon,
  Trash2Icon,
  UsersIcon,
  WorkflowIcon,
} from "lucide-react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { cn, newMessageId } from "../lib/utils";
import { useConnectedEnvironmentIds, useEnvironmentProviders } from "../state/environments";
import { EMPTY_SERVER_PROVIDERS } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment, useEnvironmentThread } from "../state/threads";
import { useAtomCommand } from "../state/use-atom-command";
import { NeedsYouCard } from "./NeedsYouCard";
import {
  buildSwarmTurnPrompt,
  clampSwarmMaxActive,
  computeCrossSwarmLedger,
  formatSwarmPhaseLabel,
  resolveSwarmEndpointModelSelection,
  SWARM_MAX_WORKERS_PRESETS,
  type SwarmLedgerSnapshot,
  type SwarmPhase,
  type SwarmRoom,
  type SwarmSubagentSnapshot,
} from "./swarmEngine";
import type { CustomThreadItem } from "./types";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";

const ACTIVE_RUN_STATUSES = new Set(["preparing", "queued", "starting", "running"]);
const ACTIVE_SUB_STATUSES = new Set(["pending", "running", "waiting"]);

function toSubagentSnapshot(sub: OrchestrationV2Subagent): SwarmSubagentSnapshot {
  return {
    id: String(sub.id),
    title: sub.title,
    prompt: sub.prompt,
    status: sub.status,
    providerInstanceId: String(sub.providerInstanceId),
    model: sub.model,
    executedModel: sub.executedModel,
    childThreadId: sub.childThreadId ? String(sub.childThreadId) : null,
    remoteChild: sub.remoteChild
      ? {
          environmentId: String(sub.remoteChild.environmentId),
          threadId: String(sub.remoteChild.threadId),
          label: sub.remoteChild.label,
          title: sub.remoteChild.title,
        }
      : null,
  };
}

function extractDisplayUserMessage(rawText: string): {
  text: string;
  phaseNote: string | null;
} {
  let phaseNote: string | null = null;
  const phaseMatch = rawText.match(/\[SWARM PHASE UPDATE\]\n([^\n]+)/);
  if (phaseMatch?.[1]) {
    phaseNote = phaseMatch[1].trim();
  }
  const marker = "[USER MESSAGE]\n";
  const idx = rawText.indexOf(marker);
  if (idx >= 0) {
    let body = rawText.slice(idx + marker.length);
    const footerIdx = body.lastIndexOf("\n\nRemember: Include a brief 2-line Slot Accounting");
    if (footerIdx >= 0) body = body.slice(0, footerIdx);
    return { text: body.trim(), phaseNote };
  }
  return { text: rawText.trim(), phaseNote };
}

function buildSwarmMessageContext(room: SwarmRoom): OrchestrationMessageContext | undefined {
  if (room.attachedContextRefs.length === 0) return undefined;
  const records = [];
  const seen = new Set<string>();
  for (const ref of room.attachedContextRefs) {
    const key = `${ref.environmentId}:${ref.threadId}`;
    if (seen.has(key) || ref.threadId === room.orchestratorThreadId) continue;
    seen.add(key);
    records.push(
      threadContextRecord(
        scopeThreadRef(ref.environmentId as EnvironmentId, ref.threadId as ThreadId),
        ref.title,
      ),
    );
  }
  return records.length > 0 ? { version: 1, records } : undefined;
}

const SwarmSubagentObserver = memo(function SwarmSubagentObserver({
  room,
  onReport,
}: {
  room: SwarmRoom;
  onReport: (swarmId: string, subagents: SwarmSubagentSnapshot[], isOrchWorking: boolean) => void;
}) {
  const detail = useEnvironmentThread(
    room.environmentId as EnvironmentId,
    room.orchestratorThreadId as ThreadId,
  );
  const projection = Option.isSome(detail.data) ? detail.data.value : null;

  useEffect(() => {
    if (!projection) {
      onReport(room.id, [], false);
      return;
    }
    const snaps = projection.subagents.map(toSubagentSnapshot);
    const orchWorking = projection.runs.some((r) => ACTIVE_RUN_STATUSES.has(r.status));
    onReport(room.id, snaps, orchWorking);
  }, [room.id, projection, onReport]);

  return null;
});

function phaseBadgeStyle(phase: SwarmPhase): string {
  switch (phase) {
    case "planning":
      return "border-sky-500/40 bg-sky-500/12 text-sky-400";
    case "executing":
      return "border-emerald-500/40 bg-emerald-500/12 text-emerald-400";
    case "verifying":
      return "border-violet-500/40 bg-violet-500/12 text-violet-400";
    case "paused":
      return "border-amber-500/40 bg-amber-500/12 text-amber-400";
    case "done":
      return "border-border bg-muted/60 text-muted-foreground";
  }
}

/**
 * Conversation-first Swarm Space workspace (modeled on pi-roam-plugins/swarm):
 * - Center is the real Lead orchestrator conversation
 * - Right collapsible drawer holds live Workers + compact Profiles & Concurrency controls
 * - Quick round actions: Run team objective, Assign a worker, Verify, Stop round
 */
function SwarmSpaceWorkspace({
  room,
  ledger,
  subagents,
  envLabels,
  allThreads,
  onBack,
  onOpenThread,
}: {
  room: SwarmRoom;
  ledger: SwarmLedgerSnapshot | null;
  subagents: readonly SwarmSubagentSnapshot[];
  envLabels: Record<string, string>;
  allThreads: readonly CustomThreadItem[];
  onBack: () => void;
  onOpenThread: (envId: string, threadId: string) => void;
}) {
  const envId = room.environmentId as EnvironmentId;
  const threadId = room.orchestratorThreadId as ThreadId;
  const canOperate = useEnvironmentScope(envId, AuthOrchestrationOperateScope);
  const detail = useEnvironmentThread(envId, threadId);
  const projection = Option.isSome(detail.data) ? detail.data.value : null;

  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const providersByEnv = useEnvironmentProviders();

  const updateSwarmRoom = useCustomWorkspaceStore((s) => s.updateSwarmRoom);
  const archiveSwarmRoom = useCustomWorkspaceStore((s) => s.archiveSwarmRoom);
  const deleteSwarmRoom = useCustomWorkspaceStore((s) => s.deleteSwarmRoom);

  const [composerText, setComposerText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [assignMode, setAssignMode] = useState(false);
  const [assignLaneId, setAssignLaneId] = useState<string>("");
  const [assignTask, setAssignTask] = useState("");
  const timelineEndRef = useRef<HTMLDivElement | null>(null);
  const openingDispatchedRef = useRef<Set<string>>(new Set());

  const enabledLanes = useMemo(
    () => room.workerLanes.filter((l) => l.enabled && !l.paused),
    [room.workerLanes],
  );

  useEffect(() => {
    if (!assignLaneId && enabledLanes[0]) {
      setAssignLaneId(enabledLanes[0].id);
    }
  }, [assignLaneId, enabledLanes]);

  const isOrchRunning = useMemo(
    () => Boolean(projection?.runs.some((r) => ACTIVE_RUN_STATUSES.has(r.status))),
    [projection?.runs],
  );

  const activeWorkers = useMemo(
    () => subagents.filter((s) => ACTIVE_SUB_STATUSES.has(s.status)),
    [subagents],
  );

  const approvalThreads = useMemo(() => {
    const childKeys = new Set<string>([room.orchestratorThreadKey]);
    for (const sub of subagents) {
      const e = sub.remoteChild?.environmentId ?? room.environmentId;
      const t = sub.remoteChild?.threadId ?? sub.childThreadId;
      if (t) childKeys.add(`${e}:${t}`);
    }
    return allThreads.filter(
      (t) =>
        t.hasPendingApproval &&
        (childKeys.has(t.key) || t.nativeParentKey === room.orchestratorThreadKey),
    );
  }, [allThreads, room.orchestratorThreadKey, room.environmentId, subagents]);

  const dispatchLeadTurn = useCallback(
    async (
      userMessage: string,
      opts?: { phaseOverride?: SwarmPhase; phaseTransitionNote?: string },
    ) => {
      if (!canOperate) return;
      const trimmed = userMessage.trim();
      if (!trimmed) return;

      const effectiveRoom: SwarmRoom = opts?.phaseOverride
        ? { ...room, phase: opts.phaseOverride }
        : room;

      setSending(true);
      setSendError(null);
      try {
        const isFirstTurn = !effectiveRoom.orchestratorCreated;
        const promptText = buildSwarmTurnPrompt({
          room: effectiveRoom,
          userMessage: trimmed,
          isFirstTurn,
          ledger,
          environmentLabels: envLabels,
          phaseTransitionNote: opts?.phaseTransitionNote,
        });

        const orchProviders = providersByEnv.get(envId) ?? EMPTY_SERVER_PROVIDERS;
        const { selection } = resolveSwarmEndpointModelSelection(
          effectiveRoom.orchestrator,
          orchProviders,
        );
        const context = buildSwarmMessageContext(effectiveRoom);
        const msgId = newMessageId();
        const nowIso = new Date().toISOString();
        const threadTitle = `[Swarm] ${effectiveRoom.title}`;

        const res = await startTurn({
          environmentId: envId,
          input: {
            threadId,
            message: {
              messageId: msgId,
              role: "user",
              text: promptText,
              attachments: [],
              ...(context ? { context } : {}),
            },
            modelSelection: selection,
            titleSeed: threadTitle,
            runtimeMode: "full-access",
            interactionMode: "default",
            ...(isFirstTurn
              ? {
                  bootstrap: {
                    createThread: {
                      projectId: effectiveRoom.projectId as ProjectId,
                      title: threadTitle,
                      modelSelection: selection,
                      runtimeMode: "full-access",
                      interactionMode: "default",
                      branch: null,
                      worktreePath: null,
                      createdAt: nowIso,
                    },
                  },
                }
              : {}),
          },
        });

        if (res._tag === "Failure") {
          if (!isAtomCommandInterrupted(res)) {
            const err = squashAtomCommandFailure(res);
            setSendError(err instanceof Error ? err.message : String(err));
          }
          return;
        }

        updateSwarmRoom(room.id, (cur) => ({
          ...cur,
          orchestratorCreated: true,
          ...(opts?.phaseOverride ? { phase: opts.phaseOverride } : {}),
          pendingOpeningPrompt: undefined,
          rotationCursor: ledger?.nextRotationCursor ?? cur.rotationCursor,
          updatedAtMs: Date.now(),
        }));
        setTimeout(() => timelineEndRef.current?.scrollIntoView({ behavior: "smooth" }), 60);
      } finally {
        setSending(false);
      }
    },
    [canOperate, room, ledger, envLabels, providersByEnv, envId, startTurn, threadId, updateSwarmRoom],
  );

  useEffect(() => {
    if (!room.pendingOpeningPrompt || !canOperate) return;
    if (openingDispatchedRef.current.has(room.id)) return;
    openingDispatchedRef.current.add(room.id);
    void dispatchLeadTurn(room.pendingOpeningPrompt);
  }, [room.id, room.pendingOpeningPrompt, canOperate, dispatchLeadTurn]);

  const handleRunTeamObjective = () => {
    const task = composerText.trim();
    const objectiveText = task
      ? `Run a parallel team objective across our enabled worker profiles (respecting the ${room.maxActiveWorkers}-worker cap): ${task}\n\nDecompose into non-overlapping worker briefs, dispatch via delegate_task (mode: "async"), and synthesize the verified result back here.`
      : "Switch to EXECUTING phase and run our agreed team objective across enabled worker profiles using non-overlapping delegate_task assignments, respecting our active worker cap.";
    setComposerText("");
    void dispatchLeadTurn(objectiveText, {
      phaseOverride: "executing",
      phaseTransitionNote:
        "TEAM OBJECTIVE STARTED: Phase is now EXECUTING. Fan out parallel delegate_task workers across enabled profiles.",
    });
  };

  const handleAssignWorker = () => {
    const task = assignTask.trim();
    if (!task) return;
    const lane = room.workerLanes.find((l) => l.id === assignLaneId) ?? enabledLanes[0];
    const targetNote = lane
      ? `profile "${lane.label}" (${lane.providerInstanceId}/${lane.model}${lane.environmentId ? ` on @${envLabels[lane.environmentId] ?? lane.environmentId}` : ""})`
      : "the next available worker profile";
    setAssignTask("");
    setAssignMode(false);
    void dispatchLeadTurn(
      `Assign a single focused worker using ${targetNote} via delegate_task (mode: "async"): ${task}`,
      room.phase === "planning"
        ? {
            phaseOverride: "executing",
            phaseTransitionNote: "Single worker assignment requested by user.",
          }
        : undefined,
    );
  };

  const handleStopRound = async () => {
    await interruptTurn({ environmentId: envId, input: { threadId } });
    for (const sub of activeWorkers) {
      const wEnv = (sub.remoteChild?.environmentId ?? room.environmentId) as EnvironmentId;
      const wTid = (sub.remoteChild?.threadId ?? sub.childThreadId) as ThreadId | null;
      if (wTid) {
        void interruptTurn({ environmentId: wEnv, input: { threadId: wTid } });
      }
    }
  };

  const handleVerify = () => {
    void dispatchLeadTurn(
      "Move to VERIFYING phase: dispatch `@verifier` to inspect worker diffs, run real checks/tests, and report pass/fail findings.",
      {
        phaseOverride: "verifying",
        phaseTransitionNote: "Phase is now VERIFYING.",
      },
    );
  };

  const visibleMessages = useMemo(() => {
    if (!projection) return [];
    return projection.messages
      .filter((msg) => msg.role === "user" || msg.role === "assistant")
      .map((msg) => {
        if (msg.role === "user") {
          const parsed = extractDisplayUserMessage(msg.text);
          return {
            id: String(msg.id),
            role: "user" as const,
            text: parsed.text,
            phaseNote: parsed.phaseNote,
          };
        }
        return {
          id: String(msg.id),
          role: "assistant" as const,
          text: msg.text,
          phaseNote: null,
        };
      });
  }, [projection]);

  const roundActive = isOrchRunning || activeWorkers.length > 0;

  return (
    <div className="summit-surface flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background text-foreground">
      {/* Compact Space Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/60 px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
            title="All Swarm Spaces"
          >
            <ArrowLeftIcon className="size-4" />
          </button>
          <WorkflowIcon className="size-4 shrink-0 text-sky-500" />
          <h1 className="truncate text-sm font-semibold">{room.title}</h1>
          <span className="hidden rounded-md bg-muted px-2 py-0.5 text-3xs font-medium text-muted-foreground sm:inline">
            {room.projectName}
          </span>
          <span
            className={cn(
              "rounded-full border px-2 py-0.5 text-3xs font-medium",
              phaseBadgeStyle(room.phase),
            )}
          >
            {formatSwarmPhaseLabel(room.phase)}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {roundActive ? (
            <button
              type="button"
              onClick={() => void handleStopRound()}
              className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 bg-destructive/10 px-2.5 py-1 text-xs font-medium text-destructive hover:bg-destructive/20"
            >
              <SquareIcon className="size-3" />
              Stop round
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setDrawerOpen((v) => !v)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
              drawerOpen
                ? "border-(--summit-accent)/50 bg-(--summit-soft) text-(--summit-accent)"
                : "border-border bg-card text-muted-foreground hover:text-foreground",
            )}
            title="Toggle Workers & Profiles drawer"
          >
            {drawerOpen ? (
              <PanelRightCloseIcon className="size-3.5" />
            ) : (
              <PanelRightOpenIcon className="size-3.5" />
            )}
            <span>Workers</span>
            <span className="summit-num rounded bg-background/80 px-1 text-3xs font-semibold">
              {activeWorkers.length}/{room.maxActiveWorkers}
            </span>
          </button>

          {room.orchestratorCreated ? (
            <button
              type="button"
              onClick={() => onOpenThread(room.environmentId, room.orchestratorThreadId)}
              className="hidden items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground sm:inline-flex"
              title="Open raw Lead thread"
            >
              <ArrowUpRightIcon className="size-3.5" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => {
              archiveSwarmRoom(room.id, true);
              onBack();
            }}
            className="flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
            title="Archive Swarm Space"
          >
            <ArchiveIcon className="size-3.5" />
          </button>
        </div>
      </header>

      {/* Main Split: Conversation Center + Compact Collapsible Workers Drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Lead Conversation */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {approvalThreads.length > 0 ? (
            <div className="shrink-0 space-y-2 border-b border-amber-500/30 bg-amber-500/[0.06] px-4 py-2.5">
              {approvalThreads.map((t) => (
                <NeedsYouCard
                  key={t.key}
                  thread={t}
                  groupName={null}
                  groupColor={null}
                  onOpenChat={(thread) => onOpenThread(thread.environmentId, thread.id)}
                />
              ))}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5">
            <div className="mx-auto max-w-3xl space-y-4">
              {visibleMessages.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-border bg-card/50 p-6 text-center">
                  <BotIcon className="mx-auto size-8 text-sky-500/80" />
                  <h2 className="mt-2.5 text-sm font-semibold">
                    Lead ready · {room.orchestrator.providerInstanceId}/{room.orchestrator.model}
                  </h2>
                  <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                    Discuss the plan conversationally here, or click{" "}
                    <strong>Run team objective</strong> to fan out parallel workers across{" "}
                    {enabledLanes.length} active profile{enabledLanes.length === 1 ? "" : "s"} (Silver
                    Falcon &amp; InstaBox Ambassador).
                  </p>
                </div>
              ) : (
                visibleMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={cn(
                      "rounded-2xl px-4 py-3 text-sm",
                      msg.role === "user"
                        ? "ml-auto max-w-[85%] bg-(--message-surface) text-foreground"
                        : "border border-border bg-card",
                    )}
                  >
                    {msg.phaseNote ? (
                      <div className="mb-1.5 text-2xs font-semibold text-(--summit-accent)">
                        {msg.phaseNote}
                      </div>
                    ) : null}
                    {msg.role === "assistant" ? (
                      <ChatMarkdown text={msg.text} cwd={room.projectCwd ?? undefined} />
                    ) : (
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                    )}
                  </div>
                ))
              )}

              {isOrchRunning ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2Icon className="size-3.5 animate-spin text-sky-500" />
                  Lead is thinking or coordinating workers…
                </div>
              ) : null}

              {sendError ? (
                <div className="rounded-xl border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {sendError}
                </div>
              ) : null}

              <div ref={timelineEndRef} />
            </div>
          </div>

          {/* Inline Single-Worker Assign Strip */}
          {assignMode ? (
            <div className="shrink-0 border-t border-border bg-card/80 px-4 py-2.5">
              <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-2">
                <select
                  value={assignLaneId}
                  onChange={(e) => setAssignLaneId(e.target.value)}
                  className="h-8 rounded-lg border border-border bg-(--summit-field) px-2 text-xs outline-none"
                >
                  {room.workerLanes.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label} ({l.providerInstanceId}/{l.model})
                    </option>
                  ))}
                </select>
                <input
                  autoFocus
                  type="text"
                  value={assignTask}
                  onChange={(e) => setAssignTask(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAssignWorker();
                    }
                    if (e.key === "Escape") setAssignMode(false);
                  }}
                  placeholder="Task for this single worker…"
                  className="h-8 min-w-48 flex-1 rounded-lg border border-border bg-(--summit-field) px-3 text-xs outline-none focus:border-(--summit-accent)"
                />
                <button
                  type="button"
                  disabled={!assignTask.trim() || sending}
                  onClick={handleAssignWorker}
                  className="h-8 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-40"
                >
                  Assign
                </button>
                <button
                  type="button"
                  onClick={() => setAssignMode(false)}
                  className="h-8 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}

          {/* Lead Composer + Quick Objective Actions */}
          <div className="shrink-0 border-t border-border bg-card/50 px-4 py-3">
            <div className="mx-auto max-w-3xl space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={sending || !canOperate}
                  onClick={handleRunTeamObjective}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/12 px-2.5 py-1 text-xs font-medium text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-40"
                >
                  <PlayIcon className="size-3" />
                  Run team objective
                </button>
                <button
                  type="button"
                  disabled={sending || !canOperate}
                  onClick={() => setAssignMode((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-40"
                >
                  <UsersIcon className="size-3" />
                  Assign a worker
                </button>
                {room.verifierEnabled && room.verifier ? (
                  <button
                    type="button"
                    disabled={sending || !canOperate}
                    onClick={handleVerify}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-violet-500/40 bg-violet-500/10 px-2.5 py-1 text-xs font-medium text-violet-400 hover:bg-violet-500/20 disabled:opacity-40"
                  >
                    <ShieldCheckIcon className="size-3" />
                    Verify
                  </button>
                ) : null}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = composerText.trim();
                  if (!text || sending) return;
                  setComposerText("");
                  void dispatchLeadTurn(text);
                }}
                className="flex items-end gap-2 rounded-xl border border-border bg-(--summit-field) p-2 focus-within:border-(--summit-accent)"
              >
                <textarea
                  rows={2}
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      const text = composerText.trim();
                      if (!text || sending) return;
                      setComposerText("");
                      void dispatchLeadTurn(text);
                    }
                  }}
                  placeholder="Talk to the Lead, refine the plan, or type a team objective…"
                  className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-1.5 py-1 text-sm outline-none placeholder:text-muted-foreground"
                />
                <button
                  type="submit"
                  disabled={!composerText.trim() || sending || !canOperate}
                  className="flex size-8.5 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40"
                  aria-label="Send to Lead"
                >
                  {sending ? (
                    <Loader2Icon className="size-4 animate-spin" />
                  ) : (
                    <SendIcon className="size-4" />
                  )}
                </button>
              </form>
            </div>
          </div>
        </div>

        {/* Collapsible Workers & Profiles Drawer */}
        {drawerOpen ? (
          <aside className="flex w-80 shrink-0 flex-col border-l border-border bg-sidebar/70 max-md:fixed max-md:inset-y-12 max-md:right-0 max-md:z-30 max-md:w-80 max-md:bg-popover max-md:shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-3 py-2.5">
              <span className="text-xs font-semibold">
                Workers ({subagents.length})
              </span>
              <div className="flex items-center gap-1">
                {SWARM_MAX_WORKERS_PRESETS.map((cap) => (
                  <button
                    key={cap}
                    type="button"
                    onClick={() =>
                      updateSwarmRoom(room.id, (cur) => ({
                        ...cur,
                        maxActiveWorkers: clampSwarmMaxActive(cap),
                        updatedAtMs: Date.now(),
                      }))
                    }
                    className={cn(
                      "rounded px-1.5 py-0.5 font-mono text-3xs font-medium",
                      room.maxActiveWorkers === cap
                        ? "bg-(--summit-soft) text-(--summit-accent)"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                    title={`Max ${cap} concurrent workers`}
                  >
                    {cap}w
                  </button>
                ))}
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3">
              {/* Live Worker Threads */}
              <div className="space-y-1.5">
                {subagents.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-2xs text-muted-foreground">
                    No workers dispatched yet. Use <strong>Run team objective</strong> or{" "}
                    <strong>Assign a worker</strong>.
                  </p>
                ) : (
                  subagents.map((sub) => {
                    const targetEnvId = sub.remoteChild?.environmentId ?? room.environmentId;
                    const targetTid = sub.remoteChild?.threadId ?? sub.childThreadId;
                    const running = ACTIVE_SUB_STATUSES.has(sub.status);
                    const machineLabel =
                      sub.remoteChild?.label ?? envLabels[targetEnvId] ?? "Silver Falcon";
                    return (
                      <div
                        key={sub.id}
                        className="rounded-xl border border-border bg-card p-2.5 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            disabled={!targetTid}
                            onClick={() => targetTid && onOpenThread(targetEnvId, targetTid)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-medium hover:text-(--summit-accent) disabled:opacity-60"
                          >
                            <span
                              className={cn(
                                "size-2 shrink-0 rounded-full",
                                running
                                  ? "animate-pulse bg-emerald-400"
                                  : sub.status === "completed"
                                    ? "bg-emerald-500/70"
                                    : "bg-muted-foreground/50",
                              )}
                            />
                            <span className="truncate">{sub.title || "Worker"}</span>
                          </button>
                          {running && targetTid ? (
                            <button
                              type="button"
                              onClick={() =>
                                void interruptTurn({
                                  environmentId: targetEnvId as EnvironmentId,
                                  input: { threadId: targetTid as ThreadId },
                                })
                              }
                              className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive"
                              title="Stop worker"
                            >
                              <SquareIcon className="size-3" />
                            </button>
                          ) : targetTid ? (
                            <button
                              type="button"
                              onClick={() => onOpenThread(targetEnvId, targetTid)}
                              className="shrink-0 text-muted-foreground hover:text-foreground"
                              title="Open worker thread"
                            >
                              <ArrowUpRightIcon className="size-3.5" />
                            </button>
                          ) : null}
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1 text-3xs text-muted-foreground">
                          <span className="truncate font-mono">
                            {sub.providerInstanceId}/{sub.executedModel ?? sub.model ?? "default"}
                          </span>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5">
                            {machineLabel}
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {/* Compact Profiles Policy Section */}
              <details open className="rounded-xl border border-border bg-card/60 p-2.5">
                <summary className="flex cursor-pointer items-center justify-between text-xs font-semibold">
                  <span>Worker Profiles ({room.workerLanes.length})</span>
                  <ChevronRightIcon className="size-3.5 text-muted-foreground" />
                </summary>
                <div className="mt-2.5 space-y-1.5">
                  {room.workerLanes.map((lane) => {
                    const entry = ledger?.lanes.find((l) => l.lane.id === lane.id);
                    const machine =
                      envLabels[lane.environmentId || room.environmentId] ?? "Silver Falcon";
                    return (
                      <div
                        key={lane.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2 py-1.5 text-2xs"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                          <input
                            type="checkbox"
                            checked={lane.enabled && !lane.paused}
                            onChange={() =>
                              updateSwarmRoom(room.id, (cur) => ({
                                ...cur,
                                workerLanes: cur.workerLanes.map((l) =>
                                  l.id === lane.id
                                    ? { ...l, enabled: !(l.enabled && !l.paused), paused: false }
                                    : l,
                                ),
                                updatedAtMs: Date.now(),
                              }))
                            }
                            className="size-3.5 accent-primary"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-semibold text-foreground">
                              {lane.label}
                            </span>
                            <span className="block truncate font-mono text-3xs text-muted-foreground">
                              {lane.model} · @{machine}
                            </span>
                          </span>
                        </label>
                        <span className="summit-num shrink-0 rounded bg-muted px-1.5 py-0.5 text-3xs text-muted-foreground">
                          {entry?.totalUsed ?? 0}/{lane.maxConcurrent}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </details>

              <div className="border-t border-border pt-2">
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Delete Swarm Space "${room.title}"?`)) {
                      deleteSwarmRoom(room.id);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground hover:text-destructive"
                >
                  <Trash2Icon className="size-3" />
                  Delete Swarm Space
                </button>
              </div>
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Swarm Spaces directory + active space view.
 */
export function CustomSwarmView({ swarmId }: { swarmId: string | null }) {
  const router = useRouter();
  const swarms = useCustomWorkspaceStore((s) => s.swarms);
  const sharedSwarmLaneLimits = useCustomWorkspaceStore((s) => s.sharedSwarmLaneLimits);
  const openSwarm = useCustomWorkspaceStore((s) => s.openSwarm);
  const openSwarmOverview = useCustomWorkspaceStore((s) => s.openSwarmOverview);
  const openSwarmLaunchModal = useCustomWorkspaceStore((s) => s.openSwarmLaunchModal);
  const archiveSwarmRoom = useCustomWorkspaceStore((s) => s.archiveSwarmRoom);
  const closeSurface = useCustomWorkspaceStore((s) => s.closeSurface);

  const { environments, allThreads } = useCustomThreadsData();
  const connectedEnvIds = useConnectedEnvironmentIds();

  const [subagentsBySwarm, setSubagentsBySwarm] = useState<Record<string, SwarmSubagentSnapshot[]>>(
    {},
  );
  const [showArchived, setShowArchived] = useState(false);

  const handleReport = useCallback(
    (id: string, subs: SwarmSubagentSnapshot[], _orchWorking: boolean) => {
      setSubagentsBySwarm((prev) => {
        const cur = prev[id];
        if (
          cur &&
          cur.length === subs.length &&
          cur.every(
            (item, i) =>
              item.id === subs[i]?.id &&
              item.status === subs[i]?.status &&
              item.childThreadId === subs[i]?.childThreadId,
          )
        ) {
          return prev;
        }
        return { ...prev, [id]: subs };
      });
    },
    [],
  );

  const envLabels = useMemo(() => {
    const map: Record<string, string> = {};
    for (const env of environments) map[env.id] = env.label;
    return map;
  }, [environments]);

  const activeSwarms = useMemo(() => swarms.filter((s) => !s.archived), [swarms]);
  const archivedSwarms = useMemo(() => swarms.filter((s) => Boolean(s.archived)), [swarms]);

  const activeRoom = useMemo(
    () => (swarmId ? swarms.find((s) => s.id === swarmId) ?? null : null),
    [swarms, swarmId],
  );

  const ledgerBySwarm = useMemo(() => {
    const out: Record<string, SwarmLedgerSnapshot | null> = {};
    const connectedSet = new Set<string>([...connectedEnvIds].map(String));
    for (const room of activeSwarms) {
      out[room.id] = computeCrossSwarmLedger({
        swarms: activeSwarms,
        targetSwarmId: room.id,
        allThreads,
        subagentsBySwarmId: subagentsBySwarm,
        sharedLaneLimits: sharedSwarmLaneLimits,
        connectedEnvIds: connectedSet,
      });
    }
    return out;
  }, [activeSwarms, allThreads, subagentsBySwarm, sharedSwarmLaneLimits, connectedEnvIds]);

  const openThread = useCallback(
    (eId: string, tId: string) => {
      closeSurface();
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: eId, threadId: tId },
      });
    },
    [closeSurface, router],
  );

  return (
    <>
      {activeSwarms.map((room) => (
        <SwarmSubagentObserver key={room.id} room={room} onReport={handleReport} />
      ))}

      {activeRoom ? (
        <SwarmSpaceWorkspace
          room={activeRoom}
          ledger={ledgerBySwarm[activeRoom.id] ?? null}
          subagents={subagentsBySwarm[activeRoom.id] ?? []}
          envLabels={envLabels}
          allThreads={allThreads}
          onBack={openSwarmOverview}
          onOpenThread={openThread}
        />
      ) : (
        <div className="summit-surface flex h-full min-h-0 flex-1 flex-col overflow-y-auto bg-background text-foreground">
          <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-8">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-5">
              <div>
                <div className="flex items-center gap-2">
                  <WorkflowIcon className="size-5 text-sky-500" />
                  <h1 className="summit-display text-2xl">Swarm Spaces</h1>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  One Lead conversation in the center, parallel worker profiles on Silver Falcon
                  and InstaBox Ambassador in the drawer.
                </p>
              </div>
              <button
                type="button"
                onClick={() => openSwarmLaunchModal()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground shadow-xs hover:opacity-90"
              >
                <PlusIcon className="size-4" />
                New Swarm Space
              </button>
            </div>

            {activeSwarms.length === 0 ? (
              <div className="mt-8 rounded-2xl border border-dashed border-border bg-card/50 p-8 text-center">
                <WorkflowIcon className="mx-auto size-9 text-sky-500/80" />
                <h2 className="mt-3 text-base font-semibold">No active Swarm Spaces</h2>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                  Pick a Lead model and worker profiles from your Favorites—any of your 6 providers
                  can run in Silver Falcon worktrees or isolated InstaBox Ambassador VMs.
                </p>
                <button
                  type="button"
                  onClick={() => openSwarmLaunchModal()}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90"
                >
                  <PlusIcon className="size-4" />
                  Create Swarm Space
                </button>
              </div>
            ) : (
              <div className="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                {activeSwarms.map((room) => {
                  const subs = subagentsBySwarm[room.id] ?? [];
                  const activeCount = subs.filter((s) => ACTIVE_SUB_STATUSES.has(s.status)).length;
                  const enabledProfiles = room.workerLanes.filter((l) => l.enabled).length;
                  return (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => openSwarm(room.id)}
                      className="group flex flex-col justify-between rounded-2xl border border-border bg-card p-4 text-left transition-[border-color,box-shadow] hover:border-sky-500/55 hover:shadow-[0_6px_24px_rgb(15_47_119/8%)]"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              "rounded-full border px-2 py-0.5 text-3xs font-medium",
                              phaseBadgeStyle(room.phase),
                            )}
                          >
                            {formatSwarmPhaseLabel(room.phase)}
                          </span>
                          <span className="summit-num text-2xs text-muted-foreground">
                            {activeCount}/{room.maxActiveWorkers} active
                          </span>
                        </div>
                        <h3 className="mt-2.5 truncate text-sm font-semibold group-hover:text-sky-400">
                          {room.title}
                        </h3>
                        <p className="mt-1 truncate text-xs text-muted-foreground">
                          Lead: {room.orchestrator.providerInstanceId}/{room.orchestrator.model}
                        </p>
                      </div>
                      <div className="mt-4 flex items-center justify-between border-t border-border/70 pt-2.5 text-2xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1 truncate">
                          <LayersIcon className="size-3 shrink-0" />
                          {room.projectName}
                        </span>
                        <span>
                          {enabledProfiles} profile{enabledProfiles === 1 ? "" : "s"}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {archivedSwarms.length > 0 ? (
              <div className="mt-8">
                <button
                  type="button"
                  onClick={() => setShowArchived((v) => !v)}
                  className="text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showArchived
                    ? "Hide archived Swarm Spaces"
                    : `Show ${archivedSwarms.length} archived Swarm Space${archivedSwarms.length === 1 ? "" : "s"}`}
                </button>
                {showArchived ? (
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {archivedSwarms.map((room) => (
                      <div
                        key={room.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border bg-card/50 px-3 py-2.5 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => openSwarm(room.id)}
                          className="min-w-0 flex-1 truncate text-left font-medium hover:text-foreground"
                        >
                          {room.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => archiveSwarmRoom(room.id, false)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-0.5 text-2xs hover:bg-accent"
                        >
                          <CheckCircle2Icon className="size-3" />
                          Restore
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}
