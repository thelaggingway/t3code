import { useAtomValue } from "@effect/atom-react";
import { useRouter } from "@tanstack/react-router";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  ActivityIcon,
  ArrowUpIcon,
  BrainIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  CornerDownRightIcon,
  DownloadIcon,
  ExternalLinkIcon,
  FolderIcon,
  GitBranchIcon,
  GitForkIcon,
  GlobeIcon,
  LayersIcon,
  Loader2Icon,
  LockIcon,
  MessageSquareIcon,
  OrbitIcon,
  PaperclipIcon,
  PinIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  SettingsIcon,
  ShieldAlertIcon,
  SparklesIcon,
  SquareIcon,
  UserCircle2Icon,
  WrenchIcon,
  XCircleIcon,
  XIcon,
  ZapIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import ChatMarkdown from "../components/ChatMarkdown";
import { cn } from "../lib/utils";
import { useProjects } from "../state/entities";
import { usePrimaryEnvironmentId } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import {
  type AmpAttachmentRef,
  type AmpCliThreadInfo,
  type AmpPendingApproval,
  type AmpRawMessage,
  type AmpReasoningEffort,
  type AmpThread,
  type AmpThreadTreeNode,
  type NormalizedAmpMessage,
  ampThreadDisplayTimestampMs,
  ampThreadRepoLabel,
  ampThreadWebUrl,
  buildAmpThreadTree,
  buildAmpToT3AcpLinkMap,
  clearAmpLocalToken,
  createAmpThread,
  exportAmpThreadAsMarkdown,
  fetchAmpCliThreadInfo,
  fetchAmpThreadEarlierMessages,
  fetchAmpThreadMetadata,
  fetchAmpThreadTailMessages,
  getAmpCapabilities,
  interruptAmpThread,
  isAmpOrbThread,
  mergeAmpRawMessages,
  normalizeAmpMessages,
  postAmpThreadMessage,
  resolveAmpThreadApproval,
  subscribeAmpThreadEvents,
  uploadAmpAttachment,
} from "./ampApi";
import { AmpToolCallCard } from "./AmpDiffBlock";
import { hasEffectiveAmpAuth, useAmpStore } from "./ampStore";
import type { AmpSurfaceTab } from "./types";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";

const INITIAL_TAIL_MESSAGES = 30;
const LOAD_EARLIER_PAGE_SIZE = 30;

function formatRelative(ms: number): string {
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d`;
  return `${Math.floor(days / 30)}mo`;
}

function projectInitial(name: string): string {
  const clean = name.replace(/^[^a-zA-Z0-9]+/, "");
  return (clean[0] ?? "A").toUpperCase();
}

function ThreadStatusGlyph({ thread }: { thread: AmpThread }) {
  const state = thread.agentState?.state;
  if (state === "working") {
    return <Loader2Icon className="size-3.5 shrink-0 animate-spin text-orange-500" />;
  }
  if (state === "awaiting_approval") {
    return <span className="size-2 shrink-0 rounded-full bg-amber-500 ring-2 ring-amber-500/25" />;
  }
  if (state === "error") {
    return <span className="size-2 shrink-0 rounded-full bg-rose-500" />;
  }
  return <CheckCircle2Icon className="size-3 shrink-0 text-muted-foreground/55" />;
}

function ThinkingBlock({
  text,
  redacted,
}: {
  text: string;
  redacted?: boolean | undefined;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-1.5 rounded-lg border border-violet-500/25 bg-violet-500/5 text-xs">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-violet-700 hover:bg-violet-500/10 dark:text-violet-300"
      >
        {open ? (
          <ChevronDownIcon className="size-3 shrink-0" />
        ) : (
          <ChevronRightIcon className="size-3 shrink-0" />
        )}
        <BrainIcon className="size-3 shrink-0" />
        <span className="font-medium">{redacted ? "Thinking (redacted)" : "Thinking"}</span>
        {!redacted ? (
          <span className="text-[11px] opacity-65">
            ({text.length.toLocaleString()} chars)
          </span>
        ) : null}
      </button>
      {open && !redacted ? (
        <div className="max-h-72 overflow-auto border-t border-violet-500/15 px-3 py-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-foreground/80">
          {text}
        </div>
      ) : null}
    </div>
  );
}

function AmpMessageRow({
  msg,
  showThinking,
  showTools,
}: {
  msg: NormalizedAmpMessage;
  showThinking: boolean;
  showTools: boolean;
}) {
  const [showRaw, setShowRaw] = useState(false);
  const visibleBlocks = msg.blocks.filter((b) => {
    if (b.kind === "thinking") return showThinking;
    if (b.kind === "tool_use" || b.kind === "tool_result") return showTools;
    return true;
  });
  if (visibleBlocks.length === 0) return null;

  const isUser = msg.role === "user";

  return (
    <div
      className={cn(
        "group relative rounded-xl px-4 py-3 text-sm transition-colors",
        isUser
          ? "ml-auto max-w-[85%] border border-border/80 bg-muted/55 text-foreground"
          : "w-full border border-transparent bg-transparent hover:border-border/50 hover:bg-muted/15",
      )}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-foreground/80">
            {isUser ? "You" : "Amp"}
          </span>
          {msg.model ? (
            <span className="rounded bg-muted px-1.5 py-0.25 font-mono text-[10px]">
              {msg.model}
            </span>
          ) : null}
          {msg.createdAt ? <span>{formatRelative(Date.parse(msg.createdAt))}</span> : null}
        </div>
        <button
          type="button"
          onClick={() => setShowRaw((v) => !v)}
          className="rounded px-1.5 py-0.5 text-[10px] opacity-0 transition-opacity hover:bg-muted group-hover:opacity-100"
        >
          {showRaw ? "Rendered" : "JSON"}
        </button>
      </div>

      {showRaw ? (
        <pre className="max-h-80 overflow-auto rounded-lg bg-muted/50 p-2.5 font-mono text-[11px] whitespace-pre-wrap break-words">
          {JSON.stringify(msg.raw, null, 2)}
        </pre>
      ) : (
        <div className="space-y-1.5">
          {visibleBlocks.map((block, idx) => {
            if (block.kind === "text") {
              return (
                <div key={idx} className="prose-sm max-w-none break-words">
                  <ChatMarkdown text={block.text} cwd={undefined} />
                </div>
              );
            }
            if (block.kind === "thinking") {
              return (
                <ThinkingBlock key={idx} text={block.text} redacted={block.redacted} />
              );
            }
            if (block.kind === "tool_use") {
              return <AmpToolCallCard key={idx} block={block} />;
            }
            if (block.kind === "tool_result") {
              return (
                <div
                  key={idx}
                  className={cn(
                    "my-1 rounded-lg border px-2.5 py-1.5 font-mono text-[11px]",
                    block.isError
                      ? "border-destructive/40 bg-destructive/5 text-destructive"
                      : "border-border/70 bg-muted/20 text-muted-foreground",
                  )}
                >
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words">
                    {block.output}
                  </pre>
                </div>
              );
            }
            if (block.kind === "image") {
              return (
                <div key={idx} className="my-1.5">
                  {block.url ? (
                    <a
                      href={block.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs text-primary hover:bg-muted"
                    >
                      <PaperclipIcon className="size-3" />
                      {block.filename || "Attachment"}
                    </a>
                  ) : null}
                </div>
              );
            }
            return null;
          })}
        </div>
      )}
    </div>
  );
}

interface CustomAmpViewProps {
  initialTab?: AmpSurfaceTab | undefined;
  initialThreadId?: string | null | undefined;
}

export function CustomAmpView({ initialTab, initialThreadId }: CustomAmpViewProps) {
  const router = useRouter();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const realProjects = useProjects();
  const providers =
    useAtomValue(
      serverEnvironment.providersValueAtom((primaryEnvironmentId ?? "") as EnvironmentId),
    ) ?? [];
  const importAcpSession = useAtomCommand(serverEnvironment.importAcpRegistrySession, {
    reportFailure: false,
  });

  const { allThreads: t3AndExternalThreads } = useCustomThreadsData();
  const closeSurface = useCustomWorkspaceStore((s) => s.closeSurface);
  const openAmp = useCustomWorkspaceStore((s) => s.openAmp);

  const config = useAmpStore((s) => s.config);
  const cliStatus = useAmpStore((s) => s.cliStatus);
  const cliCatalog = useAmpStore((s) => s.cliCatalog);
  const actor = useAmpStore((s) => s.actor);
  const threads = useAmpStore((s) => s.threads);
  const workspaceProjects = useAmpStore((s) => s.workspaceProjects);
  const loadingThreads = useAmpStore((s) => s.loading);
  const listError = useAmpStore((s) => s.error);
  const setConfig = useAmpStore((s) => s.setConfig);
  const saveServerTokenAndRefresh = useAmpStore((s) => s.saveServerTokenAndRefresh);
  const refreshStatusAndCatalog = useAmpStore((s) => s.refreshStatusAndCatalog);
  const refreshThreads = useAmpStore((s) => s.refreshThreads);
  const upsertThread = useAmpStore((s) => s.upsertThread);

  const hasAuth = hasEffectiveAmpAuth({ config, cliStatus });
  const effectiveAuth = useMemo(
    () => ({
      token: config.token,
      baseUrl: config.baseUrl,
      useServerToken: !config.token.trim() && Boolean(cliStatus?.hasServerToken),
    }),
    [config.token, config.baseUrl, cliStatus?.hasServerToken],
  );
  const capabilities = useMemo(() => getAmpCapabilities(actor), [actor]);

  // Surface tab & selected thread
  const [tab, setTab] = useState<AmpSurfaceTab>(
    initialThreadId ? "threads" : (initialTab ?? "home"),
  );
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(initialThreadId ?? null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Sync external navigation into CustomAmpView (e.g. clicking an external Amp thread in the main sidebar)
  useEffect(() => {
    if (initialThreadId) {
      setSelectedThreadId(initialThreadId);
      setTab("threads");
    } else if (initialTab) {
      setTab(initialTab);
    }
  }, [initialTab, initialThreadId]);

  useEffect(() => {
    useAmpStore.getState().ensureBootstrapped();
  }, []);

  // Sidebar state
  const [sidebarQuery, setSidebarQuery] = useState("");
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string | null>(null);
  const [statusBucket, setStatusBucket] = useState<"active" | "waiting" | "inactive" | "all">("active");
  const [expandedParents, setExpandedParents] = useState<Record<string, boolean>>({});
  const [collapsedProjectGroups, setCollapsedProjectGroups] = useState<Record<string, boolean>>({});

  // Home composer state (matching Screenshot 1 pills: Orb size, Project, Model, Profile)
  const [homePrompt, setHomePrompt] = useState("");
  const [homeOrbSize, setHomeOrbSize] = useState("a1.medium");
  const [homeProject, setHomeProject] = useState("");
  const [homeModel, setHomeModel] = useState("");
  const [homeEffort, setHomeEffort] = useState<string>("auto");
  const [homeProfile, setHomeProfile] = useState("");
  const [homeLaunching, setHomeLaunching] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [homeAttachments, setHomeAttachments] = useState<File[]>([]);
  const homeFileRef = useRef<HTMLInputElement | null>(null);

  // Activity tab state (Screenshot 2)
  const [activityWindow, setActivityWindow] = useState<"24h" | "7d" | "all">("24h");
  const [activityQuery, setActivityQuery] = useState("");

  // Projects tab state (Screenshot 3)
  const [projectsQuery, setProjectsQuery] = useState("");

  // Settings form state
  const [tokenInput, setTokenInput] = useState("");
  const [tokenSaveMode, setTokenSaveMode] = useState<"server" | "browser">("server");
  const [baseUrlInput, setBaseUrlInput] = useState(config.baseUrl);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);

  // Thread conversation state (bottom-up instant tail loading + live SSE)
  const [rawMessages, setRawMessages] = useState<AmpRawMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [loadingEarlier, setLoadingEarlier] = useState(false);
  const [messagesError, setMessagesError] = useState<string | null>(null);
  const [loadedStartOffset, setLoadedStartOffset] = useState(0);
  const [loadedEndOffset, setLoadedEndOffset] = useState(0);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [eventCursor, setEventCursor] = useState<string | number | undefined>(undefined);
  const [sseLive, setSseLive] = useState(false);
  const [sseUnsupported, setSseUnsupported] = useState(false);
  const [pendingApprovals, setPendingApprovals] = useState<AmpPendingApproval[]>([]);
  const [resolvingApprovalId, setResolvingApprovalId] = useState<string | null>(null);
  const [interrupting, setInterrupting] = useState(false);
  const [showThinking, setShowThinking] = useState(true);
  const [showTools, setShowTools] = useState(true);
  const [chatOnly, setChatOnly] = useState(false);
  const [threadCliInfo, setThreadCliInfo] = useState<AmpCliThreadInfo | null>(null);
  const [replyText, setReplyText] = useState("");
  const [steerMode, setSteerMode] = useState(false);
  const [sendingReply, setSendingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyFiles, setReplyFiles] = useState<File[]>([]);
  const replyFileRef = useRef<HTMLInputElement | null>(null);
  const messagesScrollRef = useRef<HTMLDivElement | null>(null);
  const loadingEarlierRef = useRef(false);
  const activeThreadIdRef = useRef<string | null>(null);
  const [importingToT3, setImportingToT3] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);

  const threadMsgCacheRef = useRef(
    new Map<
      string,
      {
        messages: AmpRawMessage[];
        startOffset: number;
        endOffset: number;
        eventCursor?: string | number | undefined;
        hasEarlier: boolean;
      }
    >(),
  );

  // Native T3 ACP provider detection (for 1-click Import to T3 ACP + live Amp model list)
  const ampAcpProvider = useMemo(
    () =>
      providers.find(
        (p) =>
          p.driver === "acpRegistry" &&
          (String(p.instanceId).toLowerCase().includes("amp") ||
            (p.displayName ?? "").toLowerCase() === "amp"),
      ) ?? null,
    [providers],
  );

  const ampModelOptions = useMemo(() => {
    if (!ampAcpProvider) return [];
    return ampAcpProvider.models
      .filter((m) => m.slug && m.slug !== "default")
      .map((m) => ({ slug: m.slug, name: m.name || m.slug }));
  }, [ampAcpProvider]);

  // Cross-link Amp threads to native T3 ACP threads
  const nativeT3ThreadsOnly = useMemo(
    () => t3AndExternalThreads.filter((t) => !t.isAmpExternal && !t.isDemo),
    [t3AndExternalThreads],
  );
  const acpLinkMap = useMemo(
    () => buildAmpToT3AcpLinkMap(threads, nativeT3ThreadsOnly),
    [threads, nativeT3ThreadsOnly],
  );

  // Merged project list (CLI catalog + Workspace API projects + thread repos)
  const combinedProjects = useMemo(() => {
    const bySlug = new Map<
      string,
      {
        slug: string;
        name: string;
        namespace: string;
        description: string;
        repositoryURL: string;
        scope: "workspace" | "personal";
        threadCount: number;
        lastActiveMs: number;
      }
    >();

    for (const p of cliCatalog?.projects ?? []) {
      const scope: "workspace" | "personal" =
        p.namespace && p.namespace.toLowerCase() !== "yashj" ? "workspace" : "personal";
      bySlug.set(p.name.toLowerCase(), {
        slug: p.slug,
        name: p.name,
        namespace: p.namespace,
        description: p.description,
        repositoryURL: p.repositoryURL,
        scope,
        threadCount: 0,
        lastActiveMs: 0,
      });
    }

    for (const wp of workspaceProjects) {
      const key = wp.name.toLowerCase();
      const existing = bySlug.get(key);
      if (existing) {
        existing.scope = "workspace";
        if (!existing.description && wp.description) existing.description = wp.description;
        if (wp.threadCount) existing.threadCount = Math.max(existing.threadCount, wp.threadCount);
      } else {
        bySlug.set(key, {
          slug: wp.slug || wp.name,
          name: wp.name,
          namespace: wp.namespace || "workspace",
          description: wp.description || "",
          repositoryURL: wp.repositoryURL || "",
          scope: wp.scope ?? "workspace",
          threadCount: wp.threadCount ?? 0,
          lastActiveMs: wp.updatedAt ? Date.parse(wp.updatedAt) || 0 : 0,
        });
      }
    }

    for (const t of threads) {
      const repo = ampThreadRepoLabel(t);
      if (!repo) continue;
      const shortName = repo.includes("/") ? repo.split("/").pop() || repo : repo;
      const key = shortName.toLowerCase();
      const ts = ampThreadDisplayTimestampMs(t, "recent");
      const entry = bySlug.get(key);
      if (entry) {
        entry.threadCount += 1;
        entry.lastActiveMs = Math.max(entry.lastActiveMs, ts);
      } else {
        bySlug.set(key, {
          slug: repo,
          name: shortName,
          namespace: repo.includes("/") ? repo.split("/")[0] || "" : "",
          description: "",
          repositoryURL: t.repositories?.[0]?.url || "",
          scope: "personal",
          threadCount: 1,
          lastActiveMs: ts,
        });
      }
    }

    return Array.from(bySlug.values()).sort((a, b) => b.lastActiveMs - a.lastActiveMs);
  }, [cliCatalog, workspaceProjects, threads]);

  // Set default project/profile for Home composer once catalog loads
  useEffect(() => {
    if (!homeProject && combinedProjects[0]) {
      setHomeProject(combinedProjects[0].slug);
    }
  }, [combinedProjects, homeProject]);

  useEffect(() => {
    if (!homeProfile && cliCatalog?.profiles?.[0]) {
      const preferred =
        cliCatalog.profiles.find((p) => p.name.toLowerCase().includes("yash")) ??
        cliCatalog.profiles[0];
      if (preferred) setHomeProfile(preferred.name);
    }
  }, [cliCatalog, homeProfile]);

  // Distinct labels for the top sidebar chip row (Screenshot 1)
  const topLabels = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of threads) {
      for (const lbl of t.labels ?? []) {
        counts.set(lbl, (counts.get(lbl) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([name]) => name);
  }, [threads]);

  // Build parent -> child tree
  const threadTree = useMemo(
    () => buildAmpThreadTree(threads, { sortBy: "recent", pinnedFirst: true }),
    [threads],
  );
  const threadById = useMemo(() => new Map(threads.map((t) => [t.id, t])), [threads]);
  const selectedThread = selectedThreadId ? (threadById.get(selectedThreadId) ?? null) : null;

  // Filtered sidebar roots
  const filteredRoots = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    const now = Date.now();
    const matchesNode = (node: AmpThreadTreeNode): boolean => {
      const t = node.thread;
      if (selectedLabel && !(t.labels ?? []).includes(selectedLabel)) return false;
      if (selectedProjectFilter) {
        const repo = (ampThreadRepoLabel(t) || "Amp").toLowerCase();
        if (!repo.includes(selectedProjectFilter.toLowerCase())) return false;
      }
      if (statusBucket === "waiting" && t.agentState?.state !== "awaiting_approval") {
        return false;
      }
      if (statusBucket === "inactive") {
        const age = now - ampThreadDisplayTimestampMs(t, "recent");
        if (age < 24 * 60 * 60_000) return false;
      }
      if (q) {
        const hay = `${t.title ?? ""} ${t.id} ${ampThreadRepoLabel(t) ?? ""} ${(t.labels ?? []).join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const filterTree = (nodes: readonly AmpThreadTreeNode[]): AmpThreadTreeNode[] => {
      const out: AmpThreadTreeNode[] = [];
      for (const n of nodes) {
        const filteredKids = filterTree(n.children);
        if (matchesNode(n) || filteredKids.length > 0) {
          out.push({ ...n, children: filteredKids });
        }
      }
      return out;
    };

    return filterTree(threadTree.roots);
  }, [threadTree, sidebarQuery, selectedLabel, selectedProjectFilter, statusBucket]);

  // Group sidebar roots by project (matching Screenshot 1)
  const groupedSidebarProjects = useMemo(() => {
    const pinned: AmpThreadTreeNode[] = [];
    const byProject = new Map<string, { name: string; nodes: AmpThreadTreeNode[]; latestMs: number }>();

    for (const node of filteredRoots) {
      if (node.thread.pinned) {
        pinned.push(node);
        continue;
      }
      const repo = ampThreadRepoLabel(node.thread) || "General";
      const shortName = repo.includes("/") ? repo.split("/").pop() || repo : repo;
      const key = shortName.toLowerCase();
      const ts = ampThreadDisplayTimestampMs(node.thread, "recent");
      const entry = byProject.get(key);
      if (entry) {
        entry.nodes.push(node);
        entry.latestMs = Math.max(entry.latestMs, ts);
      } else {
        byProject.set(key, { name: shortName, nodes: [node], latestMs: ts });
      }
    }

    return {
      pinned,
      groups: Array.from(byProject.values()).sort((a, b) => b.latestMs - a.latestMs),
    };
  }, [filteredRoots]);

  const runningThreads = useMemo(
    () => threads.filter((t) => t.agentState?.state === "working"),
    [threads],
  );
  const waitingThreads = useMemo(
    () => threads.filter((t) => t.agentState?.state === "awaiting_approval"),
    [threads],
  );

  // Bottom-up instant tail load (~250ms even on 2,000-message threads!)
  const loadSelectedThreadTail = useCallback(
    async (threadId: string, opts?: { silent?: boolean; scrollToBottom?: boolean }) => {
      if (!hasEffectiveAmpAuth({ config, cliStatus })) return;
      const cached = threadMsgCacheRef.current.get(threadId);
      if (cached && !opts?.silent) {
        setRawMessages(cached.messages);
        setLoadedStartOffset(cached.startOffset);
        setLoadedEndOffset(cached.endOffset);
        setHasEarlierMessages(cached.hasEarlier);
        setEventCursor(cached.eventCursor);
        if (opts?.scrollToBottom) {
          requestAnimationFrame(() => {
            const el = messagesScrollRef.current;
            if (el) el.scrollTop = el.scrollHeight;
          });
        }
      }
      if (!opts?.silent && !cached) {
        setMessagesLoading(true);
      }
      setMessagesError(null);
      try {
        const knownCount = threadById.get(threadId)?.stats?.messageCount;
        const res = await fetchAmpThreadTailMessages(effectiveAuth, threadId, {
          knownMessageCount: cached ? Math.max(cached.endOffset, knownCount ?? 0) : knownCount,
          pageSize: INITIAL_TAIL_MESSAGES,
        });
        if (activeThreadIdRef.current !== threadId) return;

        // If we already loaded earlier messages for this thread in this session, keep them & merge the fresh tail
        const merged =
          cached && cached.startOffset < res.startOffset
            ? mergeAmpRawMessages(cached.messages, res.messages)
            : res.messages;
        const startOffset =
          cached && cached.startOffset < res.startOffset ? cached.startOffset : res.startOffset;
        const endOffset = Math.max(res.endOffset, startOffset + merged.length);
        const hasEarlier = startOffset > 0;

        threadMsgCacheRef.current.set(threadId, {
          messages: merged,
          startOffset,
          endOffset,
          eventCursor: res.eventCursor,
          hasEarlier,
        });
        setRawMessages(merged);
        setLoadedStartOffset(startOffset);
        setLoadedEndOffset(endOffset);
        setHasEarlierMessages(hasEarlier);
        setEventCursor(res.eventCursor);
        setMessagesLoading(false);

        if (opts?.scrollToBottom) {
          requestAnimationFrame(() => {
            const el = messagesScrollRef.current;
            if (el) el.scrollTop = el.scrollHeight;
          });
        }
      } catch (err) {
        if (activeThreadIdRef.current !== threadId) return;
        setMessagesLoading(false);
        setMessagesError(err instanceof Error ? err.message : String(err));
      }
    },
    [config, cliStatus, effectiveAuth, threadById],
  );

  // Prepend previous 30 messages when scrolling up (preserving exact scroll position!)
  const handleLoadEarlierMessages = useCallback(async () => {
    const threadId = selectedThreadId;
    if (!threadId || !hasEarlierMessages || loadedStartOffset <= 0 || loadingEarlierRef.current) {
      return;
    }
    loadingEarlierRef.current = true;
    setLoadingEarlier(true);
    const scrollEl = messagesScrollRef.current;
    const prevScrollHeight = scrollEl?.scrollHeight ?? 0;

    try {
      const res = await fetchAmpThreadEarlierMessages(effectiveAuth, threadId, loadedStartOffset, {
        pageSize: LOAD_EARLIER_PAGE_SIZE,
      });
      if (activeThreadIdRef.current !== threadId) return;

      setRawMessages((prev) => {
        const seen = new Set(prev.map((m) => m.messageID).filter(Boolean));
        const uniqueOlder = res.messages.filter((m) => !m.messageID || !seen.has(m.messageID));
        const combined = [...uniqueOlder, ...prev];
        const prevCache = threadMsgCacheRef.current.get(threadId);
        threadMsgCacheRef.current.set(threadId, {
          messages: combined,
          startOffset: res.startOffset,
          endOffset: Math.max(prevCache?.endOffset ?? combined.length, res.startOffset + combined.length),
          eventCursor: prevCache?.eventCursor,
          hasEarlier: res.hasEarlier,
        });
        return combined;
      });
      setLoadedStartOffset(res.startOffset);
      setHasEarlierMessages(res.hasEarlier);

      requestAnimationFrame(() => {
        const el = messagesScrollRef.current;
        if (el && prevScrollHeight > 0) {
          const delta = el.scrollHeight - prevScrollHeight;
          if (delta > 0) el.scrollTop += delta;
        }
      });
    } catch {
      // keep existing messages visible
    } finally {
      loadingEarlierRef.current = false;
      setLoadingEarlier(false);
    }
  }, [selectedThreadId, hasEarlierMessages, loadedStartOffset, effectiveAuth]);

  // Fetch tail messages + CLI Orb metadata whenever selectedThreadId changes
  useEffect(() => {
    activeThreadIdRef.current = selectedThreadId;
    if (!selectedThreadId || tab !== "threads") return;
    setReplyError(null);
    setImportNotice(null);
    setThreadCliInfo(null);
    setPendingApprovals([]);
    setSseLive(false);
    setSseUnsupported(false);
    setEventCursor(undefined);
    void loadSelectedThreadTail(selectedThreadId, { scrollToBottom: true });
    void fetchAmpCliThreadInfo(selectedThreadId).then((info) => {
      if (activeThreadIdRef.current === selectedThreadId && info) setThreadCliInfo(info);
    });
    if (hasAuth && !threadById.has(selectedThreadId)) {
      void fetchAmpThreadMetadata(effectiveAuth, selectedThreadId)
        .then((meta) => upsertThread(meta))
        .catch(() => {});
    }
  }, [selectedThreadId, tab]);

  // Real-time SSE streaming for Amp Orb / actor threads (with instant message + state + approval updates!)
  useEffect(() => {
    if (!selectedThreadId || tab !== "threads" || !hasAuth || sseUnsupported || eventCursor === undefined) {
      return;
    }
    const tid = selectedThreadId;
    const unsubscribe = subscribeAmpThreadEvents(effectiveAuth, tid, eventCursor, {
      onReady: () => {
        if (activeThreadIdRef.current === tid) setSseLive(true);
      },
      onUnsupported: () => {
        if (activeThreadIdRef.current === tid) {
          setSseLive(false);
          setSseUnsupported(true);
        }
      },
      onMessage: (msg) => {
        if (activeThreadIdRef.current !== tid) return;
        const el = messagesScrollRef.current;
        const nearBottom = el ? el.scrollHeight - el.scrollTop - el.clientHeight < 140 : false;
        setRawMessages((prev) => {
          const merged = mergeAmpRawMessages(prev, [msg]);
          const prevCache = threadMsgCacheRef.current.get(tid);
          if (prevCache) {
            threadMsgCacheRef.current.set(tid, {
              ...prevCache,
              messages: merged,
              endOffset: Math.max(prevCache.endOffset, prevCache.startOffset + merged.length),
            });
          }
          return merged;
        });
        if (nearBottom) {
          requestAnimationFrame(() => {
            const node = messagesScrollRef.current;
            if (node) node.scrollTop = node.scrollHeight;
          });
        }
      },
      onAgentState: (agentState) => {
        if (activeThreadIdRef.current !== tid) return;
        const existing = threadById.get(tid);
        if (existing) {
          upsertThread({
            ...existing,
            agentState,
            ...(agentState.updatedAt ? { updatedAt: agentState.updatedAt } : {}),
          });
        }
      },
      onApprovals: (approvals) => {
        if (activeThreadIdRef.current === tid) setPendingApprovals(approvals);
      },
    });
    return () => {
      unsubscribe();
      setSseLive(false);
    };
  }, [selectedThreadId, tab, hasAuth, sseUnsupported, eventCursor]);

  // Fallback lightweight tail polling ONLY when SSE is unavailable (e.g. non-actor local threads)
  useEffect(() => {
    if (!selectedThreadId || tab !== "threads" || !config.autoPoll || !hasAuth || sseLive) return;
    const isWorking =
      selectedThread?.agentState?.state === "working" ||
      selectedThread?.agentState?.state === "awaiting_approval";
    const intervalMs = (isWorking ? config.pollWorkingSec : config.pollIdleSec) * 1000;
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void loadSelectedThreadTail(selectedThreadId, { silent: true });
    }, intervalMs);
    return () => clearInterval(timer);
  }, [
    selectedThreadId,
    tab,
    config.autoPoll,
    config.pollWorkingSec,
    config.pollIdleSec,
    hasAuth,
    sseLive,
    selectedThread?.agentState?.state,
    loadSelectedThreadTail,
  ]);

  const normalizedMessages = useMemo(() => normalizeAmpMessages(rawMessages), [rawMessages]);

  // Detect this thread's locked model (Amp fixes model/effort at thread creation time)
  const lockedThreadModel = useMemo(() => {
    for (let i = normalizedMessages.length - 1; i >= 0; i--) {
      if (normalizedMessages[i]?.model) return normalizedMessages[i]!.model!;
    }
    const pin = threadCliInfo?.modelPin;
    if (typeof pin === "string" && pin.trim()) return pin.trim();
    if (pin && typeof pin === "object") {
      const obj = pin as Record<string, unknown>;
      const id = obj.model ?? obj.id ?? obj.slug;
      if (typeof id === "string" && id.trim()) return id.trim();
    }
    return threadCliInfo?.agentMode || null;
  }, [normalizedMessages, threadCliInfo]);

  const handleInterruptThread = async () => {
    if (!selectedThreadId || interrupting) return;
    setInterrupting(true);
    try {
      await interruptAmpThread(effectiveAuth, selectedThreadId);
      void refreshThreads({ silent: true });
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setInterrupting(false);
    }
  };

  const handleResolveApproval = async (toolCallID: string, decision: "approve" | "deny") => {
    if (!selectedThreadId || resolvingApprovalId) return;
    setResolvingApprovalId(toolCallID);
    try {
      await resolveAmpThreadApproval(effectiveAuth, selectedThreadId, toolCallID, decision);
      setPendingApprovals((prev) => prev.filter((a) => a.toolCallID !== toolCallID));
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setResolvingApprovalId(null);
    }
  };

  const handleSwitchModelNewThread = () => {
    if (!selectedThread) return;
    const repo = ampThreadRepoLabel(selectedThread);
    if (repo) {
      const match = combinedProjects.find(
        (p) =>
          p.slug.toLowerCase() === repo.toLowerCase() ||
          p.name.toLowerCase() === (repo.split("/").pop() || repo).toLowerCase(),
      );
      if (match) setHomeProject(match.slug);
    }
    setHomePrompt(
      `Continue work from Amp thread ${selectedThread.id} (${selectedThread.title?.trim() || "previous thread"}):\n\n`,
    );
    setSelectedThreadId(null);
    setTab("home");
    openAmp({ tab: "home", threadId: null });
  };

  // Select a thread and switch to conversation view
  const selectThread = (threadId: string) => {
    setSelectedThreadId(threadId);
    setTab("threads");
    openAmp({ tab: "threads", threadId });
  };

  // Launch a new Amp Orb from the Home composer
  const handleLaunchHomePrompt = async () => {
    const prompt = homePrompt.trim();
    if (!prompt || homeLaunching) return;
    if (!hasAuth) {
      setSettingsOpen(true);
      return;
    }
    setHomeLaunching(true);
    setHomeError(null);
    try {
      const uploadedAttachments: AmpAttachmentRef[] = [];
      for (const file of homeAttachments) {
        const up = await uploadAmpAttachment(effectiveAuth, file);
        uploadedAttachments.push(up);
      }
      const created = await createAmpThread(effectiveAuth, {
        message: prompt,
        ...(homeProject ? { project: homeProject } : {}),
        ...(homeModel ? { model: homeModel } : {}),
        ...(homeOrbSize ? { orbSize: homeOrbSize } : {}),
        ...(homeEffort && homeEffort !== "auto"
          ? { reasoningEffort: homeEffort as AmpReasoningEffort }
          : {}),
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
      });
      const newThreadId = created.thread.id;
      upsertThread({
        id: newThreadId,
        title: prompt.slice(0, 72),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        agentState: { state: "working", updatedAt: new Date().toISOString() },
      });
      setHomePrompt("");
      setHomeAttachments([]);
      selectThread(newThreadId);
    } catch (err) {
      setHomeError(err instanceof Error ? err.message : String(err));
    } finally {
      setHomeLaunching(false);
    }
  };

  // Post reply / mid-turn Steer to active Amp thread
  const handleSendReply = async () => {
    const prompt = replyText.trim();
    if (!prompt || !selectedThreadId || sendingReply) return;
    setSendingReply(true);
    setReplyError(null);
    try {
      const uploadedAttachments: AmpAttachmentRef[] = [];
      for (const file of replyFiles) {
        const up = await uploadAmpAttachment(effectiveAuth, file);
        uploadedAttachments.push(up);
      }
      await postAmpThreadMessage(effectiveAuth, selectedThreadId, {
        message: prompt,
        ...(steerMode ? { steer: true } : {}),
        ...(uploadedAttachments.length > 0 ? { attachments: uploadedAttachments } : {}),
      });
      setReplyText("");
      setReplyFiles([]);
      setSteerMode(false);
      if (!sseLive) {
        void loadSelectedThreadTail(selectedThreadId, { silent: true, scrollToBottom: true });
      }
      void refreshThreads({ silent: true });
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : String(err));
    } finally {
      setSendingReply(false);
    }
  };

  // 1-Click Open / Import into Native T3 ACP ChatView!
  const handleOpenOrImportInT3 = async (thread: AmpThread) => {
    const linked = acpLinkMap.get(thread.id);
    if (linked) {
      closeSurface();
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: {
          environmentId: linked.environmentId,
          threadId: linked.t3ThreadId,
        },
      });
      return;
    }

    if (!primaryEnvironmentId || !ampAcpProvider) {
      setImportNotice(
        "Enable Amp as an ACP provider in Settings to import threads into native T3 ChatView.",
      );
      return;
    }

    // Match best T3 project by repo name, else first project on primary environment
    const repoHint = (ampThreadRepoLabel(thread) || "").toLowerCase();
    const envProjects = realProjects.filter(
      (p) => String(p.environmentId) === String(primaryEnvironmentId),
    );
    const matchedProj =
      envProjects.find(
        (p) =>
          repoHint &&
          (p.title.toLowerCase().includes(repoHint.split("/").pop() || repoHint) ||
            (p.workspaceRoot ?? "").toLowerCase().includes(repoHint.split("/").pop() || repoHint)),
      ) ?? envProjects[0];

    if (!matchedProj) {
      setImportNotice("No T3 project found on the primary environment.");
      return;
    }

    setImportingToT3(true);
    setImportNotice(null);
    try {
      const result = await importAcpSession({
        environmentId: primaryEnvironmentId as EnvironmentId,
        input: {
          instanceId: ampAcpProvider.instanceId as ProviderInstanceId,
          projectId: matchedProj.id as ProjectId,
          sessionId: thread.id,
          title: thread.title?.trim() || null,
          updatedAt: thread.updatedAt ?? null,
        },
      });
      if (result._tag === "Success") {
        closeSurface();
        void router.navigate({
          to: "/$environmentId/$threadId",
          params: {
            environmentId: String(primaryEnvironmentId),
            threadId: String(result.value.threadId),
          },
        });
      } else {
        setImportNotice(
          "Could not import session via ACP — verify amp-acp-proxy is active and amp is logged in on this host.",
        );
      }
    } catch (err) {
      setImportNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingToT3(false);
    }
  };

  // Activity tab calculations (Screenshot 2: Waiting / Running / Earlier Today + 14-day sparkline)
  const activityData = useMemo(() => {
    const now = Date.now();
    const windowMs =
      activityWindow === "24h"
        ? 24 * 60 * 60_000
        : activityWindow === "7d"
          ? 7 * 24 * 60 * 60_000
          : null;
    const q = activityQuery.trim().toLowerCase();

    const filtered = threads.filter((t) => {
      const ts = ampThreadDisplayTimestampMs(t, "recent");
      if (windowMs !== null && now - ts > windowMs && t.agentState?.state !== "working" && t.agentState?.state !== "awaiting_approval") {
        return false;
      }
      if (q) {
        const hay = `${t.title ?? ""} ${ampThreadRepoLabel(t) ?? ""} ${t.id}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const waiting = filtered.filter((t) => t.agentState?.state === "awaiting_approval");
    const running = filtered.filter((t) => t.agentState?.state === "working");
    const earlier = filtered.filter(
      (t) => t.agentState?.state !== "working" && t.agentState?.state !== "awaiting_approval",
    );

    // 14-day sparkline buckets
    const buckets = Array.from({ length: 14 }, () => 0);
    let total14d = 0;
    for (const t of threads) {
      const created = t.createdAt ? Date.parse(t.createdAt) : ampThreadDisplayTimestampMs(t, "recent");
      const dayIdx = Math.floor((now - created) / (24 * 60 * 60_000));
      if (dayIdx >= 0 && dayIdx < 14) {
        buckets[13 - dayIdx] = (buckets[13 - dayIdx] ?? 0) + 1;
        total14d++;
      }
    }
    const maxBucket = Math.max(1, ...buckets);
    const last24hCount = threads.filter(
      (t) => now - ampThreadDisplayTimestampMs(t, "recent") <= 24 * 60 * 60_000,
    ).length;

    return { waiting, running, earlier, buckets, maxBucket, total14d, last24hCount };
  }, [threads, activityWindow, activityQuery]);

  // Save settings handler
  const handleSaveSettings = async () => {
    setSavingSettings(true);
    setSettingsMsg(null);
    try {
      setConfig({ baseUrl: baseUrlInput });
      const trimmed = tokenInput.trim();
      if (trimmed) {
        if (tokenSaveMode === "server") {
          await saveServerTokenAndRefresh(trimmed);
          setConfig({ token: "", useServerToken: true, baseUrl: baseUrlInput });
          setSettingsMsg("Saved token securely on Silver Falcon (~/.secrets/amp-api-token, 0600) & synced.");
        } else {
          setConfig({ token: trimmed, useServerToken: false, baseUrl: baseUrlInput });
          await refreshThreads({ silent: false });
          setSettingsMsg("Saved token locally in this browser & synced.");
        }
        setTokenInput("");
      } else {
        await refreshStatusAndCatalog(true);
        await refreshThreads({ silent: false });
        setSettingsMsg("Refreshed Amp status & threads.");
      }
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingSettings(false);
    }
  };

  // Recursive sidebar thread node renderer
  const renderSidebarNode = (node: AmpThreadTreeNode, depth = 0) => {
    const t = node.thread;
    const hasKids = node.children.length > 0;
    const isExpanded = Boolean(expandedParents[t.id]);
    const isActive = tab === "threads" && selectedThreadId === t.id;
    const linked = acpLinkMap.get(t.id);
    const orb = isAmpOrbThread(t);

    return (
      <div key={t.id}>
        <div
          className={cn(
            "group flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs transition-colors",
            isActive
              ? "bg-(--summit-soft) font-semibold text-foreground"
              : "text-foreground/85 hover:bg-muted/60",
          )}
          style={depth > 0 ? { paddingLeft: `${8 + Math.min(depth, 3) * 14}px` } : undefined}
        >
          {depth > 0 ? (
            <CornerDownRightIcon className="size-3 shrink-0 text-muted-foreground/60" />
          ) : null}
          <ThreadStatusGlyph thread={t} />
          <button
            type="button"
            onClick={() => selectThread(t.id)}
            className="min-w-0 flex-1 text-left"
          >
            <div className="truncate leading-4">{t.title?.trim() || t.id.slice(0, 12)}</div>
            {t.agentState?.state === "error" || orb || linked ? (
              <div className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                {t.agentState?.state === "error" ? (
                  <span className="font-medium text-rose-500">Error</span>
                ) : null}
                {orb ? (
                  <span className="inline-flex items-center gap-0.5 text-orange-600 dark:text-orange-400">
                    <OrbitIcon className="size-2.5" />
                    Orb
                  </span>
                ) : null}
                {linked ? (
                  <span className="rounded bg-primary/15 px-1 font-semibold text-primary">
                    T3
                  </span>
                ) : null}
              </div>
            ) : null}
          </button>
          {hasKids ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpandedParents((prev) => ({ ...prev, [t.id]: !prev[t.id] }));
              }}
              className="flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-background hover:text-foreground"
              title={isExpanded ? "Collapse subthreads" : "Expand subthreads"}
            >
              {isExpanded ? (
                <ChevronDownIcon className="size-3" />
              ) : (
                <ChevronRightIcon className="size-3" />
              )}
              {node.children.length}
            </button>
          ) : null}
        </div>
        {hasKids && isExpanded
          ? node.children.map((child) => renderSidebarNode(child, depth + 1))
          : null}
      </div>
    );
  };

  // Subthreads of the currently open conversation
  const activeSubthreads = useMemo(() => {
    if (!selectedThreadId) return [];
    return threads.filter(
      (t) =>
        t.id !== selectedThreadId &&
        (t.parentThreadID === selectedThreadId || t.mainThreadID === selectedThreadId),
    );
  }, [threads, selectedThreadId]);

  const activeParentThread = useMemo(() => {
    if (!selectedThread) return null;
    const pid = selectedThread.parentThreadID || selectedThread.mainThreadID;
    return pid && pid !== selectedThread.id ? (threadById.get(pid) ?? null) : null;
  }, [selectedThread, threadById]);

  return (
    <div className="flex h-full min-h-0 w-full overflow-hidden bg-background text-foreground">
      {/* 1. Amp Leftmost Icon Rail (matches Screenshots 1-3) */}
      <aside className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border bg-muted/25 py-2.5">
        <button
          type="button"
          onClick={() => {
            setSelectedThreadId(null);
            setTab("home");
            openAmp({ tab: "home", threadId: null });
          }}
          className={cn(
            "flex size-8 items-center justify-center rounded-lg transition-colors",
            tab === "home" || tab === "threads"
              ? "bg-orange-500/15 text-orange-600 dark:text-orange-400"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          title="Amp Home & Threads"
        >
          <MessageSquareIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("activity");
            openAmp({ tab: "activity", threadId: null });
          }}
          className={cn(
            "flex size-8 items-center justify-center rounded-lg transition-colors",
            tab === "activity"
              ? "bg-orange-500/15 text-orange-600 dark:text-orange-400"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          title="Amp Activity"
        >
          <ActivityIcon className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("projects");
            openAmp({ tab: "projects", threadId: null });
          }}
          className={cn(
            "flex size-8 items-center justify-center rounded-lg transition-colors",
            tab === "projects"
              ? "bg-orange-500/15 text-orange-600 dark:text-orange-400"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          title="Amp Projects"
        >
          <FolderIcon className="size-4" />
        </button>

        <div className="my-1.5 h-px w-5 bg-border" />

        {/* Quick project initial badges */}
        <div className="flex min-h-0 flex-1 flex-col items-center gap-1.5 overflow-y-auto py-0.5">
          {combinedProjects.slice(0, 10).map((p) => {
            const active = selectedProjectFilter?.toLowerCase() === p.name.toLowerCase();
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => {
                  setSelectedProjectFilter((prev) =>
                    prev?.toLowerCase() === p.name.toLowerCase() ? null : p.name,
                  );
                  if (tab === "projects") setTab("home");
                }}
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold transition-colors",
                  active
                    ? "bg-foreground text-background"
                    : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
                title={`${p.name} (${p.threadCount} threads)`}
              >
                {projectInitial(p.name)}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setSettingsOpen((v) => !v)}
          className={cn(
            "flex size-8 items-center justify-center rounded-lg transition-colors",
            settingsOpen
              ? "bg-(--summit-soft) text-(--summit-accent)"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
          title="Amp Connection & ACP Settings"
        >
          <SettingsIcon className="size-4" />
        </button>
      </aside>

      {/* 2. Amp Secondary Thread Sidebar (hidden on narrow mobile when viewing a thread/projects) */}
      {tab === "home" || tab === "threads" ? (
        <aside
          className={cn(
            "flex w-64 shrink-0 flex-col border-r border-border bg-muted/15",
            selectedThreadId && "max-md:hidden",
          )}
        >
          <div className="flex items-center justify-between gap-1.5 border-b border-border/70 px-3 py-2.5">
            <div className="flex items-center gap-1.5">
              <OrbitIcon className="size-4 text-orange-500" />
              <span className="text-xs font-semibold">Amp</span>
              {cliStatus?.ampProxyInstalled ? (
                <span
                  className="rounded bg-emerald-500/15 px-1.5 py-0.25 text-[10px] font-medium text-emerald-600 dark:text-emerald-400"
                  title="amp-acp-proxy ready for native T3 ACP"
                >
                  ACP
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setSelectedThreadId(null);
                  setTab("home");
                }}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                title="New Amp Orb prompt"
              >
                <PlusIcon className="size-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void refreshThreads({ silent: false })}
                disabled={loadingThreads}
                className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                title="Refresh Amp threads"
              >
                <RefreshCwIcon className={cn("size-3.5", loadingThreads && "animate-spin")} />
              </button>
            </div>
          </div>

          {/* Search + top label chips */}
          <div className="space-y-2 border-b border-border/60 px-2.5 py-2">
            <div className="relative">
              <SearchIcon className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                placeholder="Search Amp threads…"
                className="w-full rounded-lg border border-border/80 bg-background py-1 pr-2 pl-7 text-xs outline-none focus:border-orange-500/50"
              />
            </div>

            {topLabels.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {topLabels.map((lbl) => {
                  const active = selectedLabel === lbl;
                  return (
                    <button
                      key={lbl}
                      type="button"
                      onClick={() => setSelectedLabel(active ? null : lbl)}
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[10px] font-medium transition-colors",
                        active
                          ? "bg-orange-500/20 text-orange-700 dark:text-orange-300"
                          : "bg-muted/60 text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
            ) : null}

            {selectedProjectFilter ? (
              <div className="flex items-center justify-between rounded-md bg-muted/60 px-2 py-1 text-[11px]">
                <span className="truncate font-medium">Project: {selectedProjectFilter}</span>
                <button
                  type="button"
                  onClick={() => setSelectedProjectFilter(null)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <XIcon className="size-3" />
                </button>
              </div>
            ) : null}
          </div>

          {/* Thread Tree List */}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 py-2">
            {!hasAuth ? (
              <div className="rounded-xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
                <p className="mb-2 font-medium text-foreground">Connect Amp API v2</p>
                <p className="mb-3 text-[11px]">
                  Add a Personal Access Token (stored securely on Silver Falcon or locally) to
                  surface all your Amp Cloud &amp; Orb threads.
                </p>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  className="rounded-lg bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90"
                >
                  Configure Amp
                </button>
              </div>
            ) : listError ? (
              <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive">
                {listError}
              </div>
            ) : (
              <>
                {groupedSidebarProjects.pinned.length > 0 ? (
                  <div>
                    <div className="mb-1 flex items-center justify-between px-2 text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
                      <span className="inline-flex items-center gap-1">
                        <PinIcon className="size-2.5" /> Pinned
                      </span>
                      <span>{groupedSidebarProjects.pinned.length}</span>
                    </div>
                    <div className="space-y-0.5">
                      {groupedSidebarProjects.pinned.map((n) => renderSidebarNode(n))}
                    </div>
                  </div>
                ) : null}

                {groupedSidebarProjects.groups.map((grp) => {
                  const collapsed = Boolean(collapsedProjectGroups[grp.name]);
                  return (
                    <div key={grp.name}>
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedProjectGroups((prev) => ({
                            ...prev,
                            [grp.name]: !prev[grp.name],
                          }))
                        }
                        className="mb-1 flex w-full items-center justify-between px-2 text-[11px] font-medium text-muted-foreground hover:text-foreground"
                      >
                        <span className="flex min-w-0 items-center gap-1.5 truncate">
                          <FolderIcon className="size-3 shrink-0 opacity-70" />
                          <span className="truncate">{grp.name}</span>
                        </span>
                        <span className="shrink-0 text-[10px] opacity-70">{grp.nodes.length}</span>
                      </button>
                      {!collapsed ? (
                        <div className="space-y-0.5">
                          {grp.nodes.map((n) => renderSidebarNode(n))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </>
            )}
          </div>

          {/* Bottom status buckets (Screenshot 1 footer) */}
          <div className="space-y-0.5 border-t border-border/70 px-2 py-2 text-xs">
            {(
              [
                { id: "active", label: "Active", count: threads.length },
                { id: "waiting", label: "Waiting", count: waitingThreads.length },
                { id: "inactive", label: "Inactive > 24h", count: null },
                { id: "all", label: "All Threads", count: null },
              ] as const
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => setStatusBucket(b.id)}
                className={cn(
                  "flex w-full items-center justify-between rounded-md px-2 py-1 text-left text-[11px] transition-colors",
                  statusBucket === b.id
                    ? "bg-muted font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                )}
              >
                <span>{b.label}</span>
                {b.count !== null ? <span className="opacity-70">{b.count}</span> : null}
              </button>
            ))}
          </div>
        </aside>
      ) : null}

      {/* 3. Main Content Area */}
      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Settings Drawer Overlay */}
        {settingsOpen ? (
          <div className="border-b border-border bg-muted/30 px-5 py-4 text-xs">
            <div className="mx-auto max-w-2xl space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 font-semibold text-foreground">
                  <SettingsIcon className="size-4 text-orange-500" />
                  Amp Connection &amp; Silver Falcon ACP Status
                </div>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <XIcon className="size-4" />
                </button>
              </div>

              {/* Host Readiness Chips */}
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5",
                    cliStatus?.ampInstalled
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {cliStatus?.ampInstalled
                    ? `amp CLI: ${cliStatus.ampVersion ?? "installed"}`
                    : "amp CLI: not installed"}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5",
                    cliStatus?.ampProxyInstalled
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-border bg-background text-muted-foreground",
                  )}
                >
                  {cliStatus?.ampProxyInstalled ? "amp-acp-proxy: installed" : "amp-acp-proxy: missing"}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5",
                    ampAcpProvider
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-border bg-background text-muted-foreground",
                  )}
                >
                  {ampAcpProvider
                    ? `T3 ACP: ${ampAcpProvider.displayName ?? "Amp"} (${ampAcpProvider.models.length} models)`
                    : "T3 ACP: not registered"}
                </span>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5",
                    cliStatus?.hasServerToken || config.token
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300",
                  )}
                >
                  {cliStatus?.hasServerToken
                    ? "API Token: Silver Falcon server (~/.secrets)"
                    : config.token
                      ? "API Token: Browser local"
                      : "API Token: Not set"}
                </span>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                    Amp Personal Access Token (PAT)
                  </label>
                  <input
                    type="password"
                    value={tokenInput}
                    onChange={(e) => setTokenInput(e.target.value)}
                    placeholder={
                      cliStatus?.hasServerToken
                        ? "Server token configured (paste to replace)"
                        : "sgamp_user_..."
                    }
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-orange-500/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                    Amp Base URL
                  </label>
                  <input
                    type="text"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder="https://ampcode.com"
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5 text-xs outline-none focus:border-orange-500/60"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setTokenSaveMode("server")}
                    className={cn(
                      "rounded-md px-2 py-1 font-medium",
                      tokenSaveMode === "server"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    Save on Silver Falcon (all devices)
                  </button>
                  <button
                    type="button"
                    onClick={() => setTokenSaveMode("browser")}
                    className={cn(
                      "rounded-md px-2 py-1 font-medium",
                      tokenSaveMode === "browser"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    This browser only
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {config.token ? (
                    <button
                      type="button"
                      onClick={() => {
                        clearAmpLocalToken();
                        setConfig({ token: "" });
                      }}
                      className="rounded-lg border border-border px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground"
                    >
                      Clear browser token
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void handleSaveSettings()}
                    disabled={savingSettings}
                    className="rounded-lg bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:opacity-90 disabled:opacity-50"
                  >
                    {savingSettings ? "Saving…" : "Save & Verify"}
                  </button>
                </div>
              </div>

              {actor ? (
                <div className="text-[11px] text-muted-foreground">
                  Verified actor: <span className="font-mono text-foreground">{actor.id}</span> (
                  {actor.type}) · Scopes: {actor.scopes.length}
                </div>
              ) : null}
              {settingsMsg ? (
                <div className="text-[11px] font-medium text-orange-600 dark:text-orange-400">
                  {settingsMsg}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TAB 1: AMP HOME / CENTERED COMPOSER (Screenshot 1) */}
        {tab === "home" ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
            <div className="w-full max-w-2xl space-y-6">
              <div className="text-center">
                <h1 className="text-xl font-semibold tracking-tight text-foreground">
                  What are we building?
                </h1>
              </div>

              {/* Rounded Amp-style Composer Card */}
              <div className="rounded-2xl border border-border bg-card shadow-sm transition-shadow focus-within:border-orange-500/50 focus-within:shadow-md">
                <textarea
                  value={homePrompt}
                  onChange={(e) => setHomePrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleLaunchHomePrompt();
                    }
                  }}
                  rows={3}
                  placeholder="Write prompt…"
                  className="w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-sm outline-none placeholder:text-muted-foreground/70"
                />

                {homeAttachments.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 px-4 pb-2">
                    {homeAttachments.map((f, idx) => (
                      <span
                        key={`${f.name}-${idx}`}
                        className="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[11px]"
                      >
                        <PaperclipIcon className="size-3" />
                        {f.name}
                        <button
                          type="button"
                          onClick={() =>
                            setHomeAttachments((prev) => prev.filter((_, i) => i !== idx))
                          }
                        >
                          <XIcon className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Inline Rounded Pill Controls (matching Screenshot 1) */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 px-3 py-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      ref={homeFileRef}
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(e) => {
                        const files = Array.from(e.target.files ?? []);
                        if (files.length > 0) setHomeAttachments((prev) => [...prev, ...files]);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => homeFileRef.current?.click()}
                      className="flex size-7 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                      title="Attach files"
                    >
                      <PaperclipIcon className="size-3.5" />
                    </button>

                    {/* Orb Size Pill */}
                    <label className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 text-xs text-foreground">
                      <GlobeIcon className="size-3 text-orange-500" />
                      <select
                        value={homeOrbSize}
                        onChange={(e) => setHomeOrbSize(e.target.value)}
                        className="bg-transparent text-xs outline-none"
                        title="Amp Orb size"
                      >
                        {(cliCatalog?.orbSizes ?? [
                          "a1.tiny",
                          "a1.small",
                          "a1.medium",
                          "a1.large",
                          "a1.xxlarge",
                          "a1.3xlarge",
                        ]).map((sz) => (
                          <option key={sz} value={sz}>
                            {sz}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* Amp Project Pill */}
                    <label className="inline-flex max-w-44 items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 text-xs text-foreground">
                      <FolderIcon className="size-3 shrink-0 text-muted-foreground" />
                      <select
                        value={homeProject}
                        onChange={(e) => setHomeProject(e.target.value)}
                        className="min-w-0 truncate bg-transparent text-xs outline-none"
                        title="Amp Project"
                      >
                        <option value="">No project</option>
                        {combinedProjects.map((p) => (
                          <option key={p.slug} value={p.slug}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* Model Pill */}
                    <label className="inline-flex max-w-52 items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 text-xs text-foreground">
                      <SparklesIcon className="size-3 shrink-0 text-muted-foreground" />
                      <select
                        value={homeModel}
                        onChange={(e) => setHomeModel(e.target.value)}
                        className="min-w-0 truncate bg-transparent text-xs outline-none"
                        title="Amp Model"
                      >
                        <option value="">Amp default model</option>
                        {ampModelOptions.map((m) => (
                          <option key={m.slug} value={m.slug}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    {/* Effort Pill */}
                    <label className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2 py-1 text-xs text-foreground">
                      <select
                        value={homeEffort}
                        onChange={(e) => setHomeEffort(e.target.value)}
                        className="bg-transparent text-xs outline-none"
                        title="Reasoning effort"
                      >
                        <option value="auto">effort: auto</option>
                        <option value="low">low</option>
                        <option value="medium">medium</option>
                        <option value="high">high</option>
                        <option value="xhigh">xhigh</option>
                        <option value="max">max</option>
                      </select>
                    </label>

                    {/* Chrome Profile Pill (if profiles exist from `amp profile list`) */}
                    {cliCatalog?.profiles && cliCatalog.profiles.length > 0 ? (
                      <label className="inline-flex max-w-44 items-center gap-1 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 text-xs text-foreground">
                        <UserCircle2Icon className="size-3 shrink-0 text-amber-500" />
                        <select
                          value={homeProfile}
                          onChange={(e) => setHomeProfile(e.target.value)}
                          className="min-w-0 truncate bg-transparent text-xs outline-none"
                          title="Amp Orb Desktop Chrome Profile"
                        >
                          <option value="">Clean Chrome</option>
                          {cliCatalog.profiles.map((prof) => (
                            <option key={prof.id} value={prof.name}>
                              {prof.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : null}
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleLaunchHomePrompt()}
                    disabled={!homePrompt.trim() || homeLaunching}
                    className="flex size-8 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90 disabled:opacity-35"
                    title="Launch Amp Orb (⌘/Ctrl+Enter)"
                  >
                    {homeLaunching ? (
                      <Loader2Icon className="size-4 animate-spin" />
                    ) : (
                      <ArrowUpIcon className="size-4" />
                    )}
                  </button>
                </div>
              </div>

              {homeError ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                  {homeError}
                </div>
              ) : null}

              {/* Live Running Threads Strip below Composer (Screenshot 1) */}
              {runningThreads.length > 0 ? (
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {runningThreads.slice(0, 4).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => selectThread(t.id)}
                      className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-muted/40 px-3 py-1 text-xs text-foreground transition-colors hover:bg-muted"
                    >
                      <Loader2Icon className="size-3 animate-spin text-orange-500" />
                      <span className="max-w-56 truncate font-medium">
                        {t.title?.trim() || t.id.slice(0, 12)}
                      </span>
                      <span className="text-muted-foreground">
                        {formatRelative(ampThreadDisplayTimestampMs(t, "recent"))}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* TAB 2: AMP CONVERSATION VIEW */}
        {tab === "threads" ? (
          selectedThread ? (
            <div className="flex min-h-0 flex-1 flex-col">
              {/* Conversation Header */}
              <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  {activeParentThread ? (
                    <button
                      type="button"
                      onClick={() => selectThread(activeParentThread.id)}
                      className="mb-0.5 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
                    >
                      <LayersIcon className="size-3" />
                      Parent: {activeParentThread.title || activeParentThread.id.slice(0, 12)}
                    </button>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-2">
                    <ThreadStatusGlyph thread={selectedThread} />
                    <h2 className="truncate text-sm font-semibold">
                      {selectedThread.title?.trim() || selectedThread.id}
                    </h2>
                    {isAmpOrbThread(selectedThread) ||
                    threadCliInfo?.executorType === "sandbox" ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-orange-500/30 bg-orange-500/10 px-2 py-0.25 text-[10px] font-semibold text-orange-600 dark:text-orange-400">
                        <OrbitIcon className="size-2.5" />
                        Orb
                      </span>
                    ) : null}
                    {ampThreadRepoLabel(selectedThread) ? (
                      <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                        <GitBranchIcon className="size-3" />
                        {ampThreadRepoLabel(selectedThread)}
                      </span>
                    ) : null}
                    {threadCliInfo?.agentMode ? (
                      <span className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                        {threadCliInfo.agentMode}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Right actions: Chat only, Thinking/Tools, Export, ampcode.com, Open/Import in T3 ACP */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      const next = !chatOnly;
                      setChatOnly(next);
                      setShowThinking(!next);
                      setShowTools(!next);
                    }}
                    className={cn(
                      "rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                      chatOnly
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : "border-border text-muted-foreground hover:text-foreground",
                    )}
                  >
                    Chat only
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const md = exportAmpThreadAsMarkdown(selectedThread, normalizedMessages);
                      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement("a");
                      a.href = url;
                      a.download = `${selectedThread.id}.md`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                    className="flex size-7 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-foreground"
                    title="Export thread as Markdown"
                  >
                    <DownloadIcon className="size-3.5" />
                  </button>
                  <a
                    href={ampThreadWebUrl(config.baseUrl, selectedThread.id)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                    title="Open on ampcode.com"
                  >
                    Web
                    <ExternalLinkIcon className="size-3" />
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleOpenOrImportInT3(selectedThread)}
                    disabled={importingToT3}
                    className="inline-flex items-center gap-1 rounded-md bg-foreground px-2.5 py-1 text-[11px] font-semibold text-background hover:opacity-90 disabled:opacity-50"
                    title={
                      acpLinkMap.has(selectedThread.id)
                        ? "Open linked native T3 ACP thread"
                        : "Import this Amp thread into T3 Code's native ChatView via ACP"
                    }
                  >
                    {importingToT3 ? (
                      <Loader2Icon className="size-3 animate-spin" />
                    ) : (
                      <SparklesIcon className="size-3" />
                    )}
                    {acpLinkMap.has(selectedThread.id) ? "Open in T3 ↗" : "Import to T3 ACP"}
                  </button>
                </div>
              </header>

              {importNotice ? (
                <div className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-700 dark:text-amber-300">
                  {importNotice}
                </div>
              ) : null}

              {/* Nested subthreads strip */}
              {activeSubthreads.length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 bg-muted/20 px-4 py-1.5 text-[11px]">
                  <span className="font-medium text-muted-foreground">Subthreads:</span>
                  {activeSubthreads.map((sub) => (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => selectThread(sub.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 hover:border-orange-500/50"
                    >
                      <ThreadStatusGlyph thread={sub} />
                      <span className="max-w-44 truncate">{sub.title || sub.id.slice(0, 10)}</span>
                    </button>
                  ))}
                </div>
              ) : null}

              {/* Messages Stream (Bottom-Up Instant Tail + Auto-Load Earlier on Scroll Up) */}
              <div
                ref={messagesScrollRef}
                onScroll={(e) => {
                  if (e.currentTarget.scrollTop < 120 && hasEarlierMessages && !loadingEarlierRef.current) {
                    void handleLoadEarlierMessages();
                  }
                }}
                className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
              >
                <div className="mx-auto max-w-3xl space-y-2.5">
                  {hasEarlierMessages ? (
                    <div className="flex items-center justify-center gap-2 pb-2">
                      <button
                        type="button"
                        onClick={() => void handleLoadEarlierMessages()}
                        disabled={loadingEarlier}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
                      >
                        {loadingEarlier ? (
                          <Loader2Icon className="size-3 animate-spin" />
                        ) : null}
                        {loadingEarlier
                          ? "Loading earlier messages…"
                          : `Load ${Math.min(LOAD_EARLIER_PAGE_SIZE, loadedStartOffset)} earlier (${loadedStartOffset.toLocaleString()} earlier in thread)`}
                      </button>
                    </div>
                  ) : null}

                  {messagesLoading && normalizedMessages.length === 0 ? (
                    <div className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
                      <Loader2Icon className="size-4 animate-spin" />
                      Loading latest messages…
                    </div>
                  ) : messagesError ? (
                    <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-xs text-destructive">
                      {messagesError}
                    </div>
                  ) : normalizedMessages.length === 0 ? (
                    <div className="py-12 text-center text-xs text-muted-foreground">
                      No messages loaded yet.
                    </div>
                  ) : (
                    normalizedMessages.map((m) => (
                      <AmpMessageRow
                        key={m.id}
                        msg={m}
                        showThinking={showThinking}
                        showTools={showTools}
                      />
                    ))
                  )}
                </div>
              </div>

              {/* Pending Orb Tool Approvals (live via SSE) */}
              {pendingApprovals.length > 0 ? (
                <div className="border-t border-amber-500/30 bg-amber-500/8 px-4 py-2">
                  <div className="mx-auto max-w-3xl space-y-1.5">
                    {pendingApprovals.map((ap) => (
                      <div
                        key={ap.toolCallID}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-background/90 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <ShieldAlertIcon className="size-4 shrink-0 text-amber-500" />
                          <div className="min-w-0">
                            <div className="font-semibold text-foreground">
                              Approval needed: <span className="font-mono">{ap.toolName}</span>
                            </div>
                            {ap.reason ? (
                              <div className="truncate text-[11px] text-muted-foreground">
                                {ap.reason}
                              </div>
                            ) : null}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={resolvingApprovalId === ap.toolCallID}
                            onClick={() => void handleResolveApproval(ap.toolCallID, "deny")}
                            className="rounded-md border border-border px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                          >
                            Deny
                          </button>
                          <button
                            type="button"
                            disabled={resolvingApprovalId === ap.toolCallID}
                            onClick={() => void handleResolveApproval(ap.toolCallID, "approve")}
                            className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                          >
                            Approve
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Follow-up & Mid-turn Steer Composer */}
              <div className="border-t border-border bg-background/95 px-4 py-3">
                <div className="mx-auto max-w-3xl">
                  {actor && !capabilities.canWriteThreads ? (
                    <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      Read-only Amp token (missing <code className="font-mono">amp.api:threads:write</code> scope).
                    </div>
                  ) : (
                    <div className="rounded-xl border border-border bg-card focus-within:border-orange-500/50">
                      <textarea
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                            e.preventDefault();
                            void handleSendReply();
                          }
                        }}
                        rows={2}
                        placeholder={
                          steerMode
                            ? "Steer this running Amp thread mid-turn…"
                            : "Send follow-up message (⌘/Ctrl+Enter)…"
                        }
                        className="w-full resize-none bg-transparent px-3.5 pt-2.5 pb-1.5 text-sm outline-none"
                      />
                      {replyFiles.length > 0 ? (
                        <div className="flex flex-wrap gap-1 px-3 pb-1.5">
                          {replyFiles.map((f, i) => (
                            <span
                              key={`${f.name}-${i}`}
                              className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[11px]"
                            >
                              {f.name}
                              <button
                                type="button"
                                onClick={() =>
                                  setReplyFiles((prev) => prev.filter((_, idx) => idx !== i))
                                }
                              >
                                <XIcon className="size-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      ) : null}
                      <div className="flex items-center justify-between border-t border-border/50 px-2.5 py-1.5">
                        <div className="flex items-center gap-1.5">
                          <input
                            ref={replyFileRef}
                            type="file"
                            multiple
                            className="hidden"
                            onChange={(e) => {
                              const files = Array.from(e.target.files ?? []);
                              if (files.length > 0) setReplyFiles((prev) => [...prev, ...files]);
                              e.target.value = "";
                            }}
                          />
                          <button
                            type="button"
                            onClick={() => replyFileRef.current?.click()}
                            className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                            title="Attach files"
                          >
                            <PaperclipIcon className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setSteerMode((v) => !v)}
                            className={cn(
                              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors",
                              steerMode
                                ? "border-orange-500/40 bg-orange-500/15 text-orange-600 dark:text-orange-400"
                                : "border-border text-muted-foreground hover:text-foreground",
                            )}
                            title="Send with steer: true to interrupt/redirect a running Orb mid-turn"
                          >
                            <ZapIcon className="size-3" />
                            Steer
                          </button>

                          {/* Locked Model Badge + 1-Click Switch-Model Handoff */}
                          <span
                            className="inline-flex max-w-48 items-center gap-1 rounded-md border border-border/70 bg-muted/40 px-2 py-1 text-[11px] text-muted-foreground"
                            title="Amp locks a thread's model & reasoning effort when the thread is created. Use 'Switch model' to continue in a new thread with a different model."
                          >
                            <LockIcon className="size-2.5 shrink-0 opacity-70" />
                            <span className="truncate font-mono text-[10px]">
                              {lockedThreadModel || "Model locked"}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={handleSwitchModelNewThread}
                            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                            title="Amp fixes the model per thread — click to continue this thread in a new Amp thread with a different model"
                          >
                            <GitForkIcon className="size-3" />
                            Switch model
                          </button>
                          {sseLive ? (
                            <span
                              className="inline-flex items-center gap-1 px-1.5 text-[10px] text-emerald-600 dark:text-emerald-400"
                              title="Live real-time SSE stream connected"
                            >
                              <span className="size-1.5 rounded-full bg-emerald-500" />
                              Live
                            </span>
                          ) : null}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {selectedThread.agentState?.state === "working" ? (
                            <button
                              type="button"
                              onClick={() => void handleInterruptThread()}
                              disabled={interrupting}
                              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-500/20 disabled:opacity-50 dark:text-rose-400"
                              title="Stop the running turn (POST /threads/{id}/interrupt)"
                            >
                              <SquareIcon className="size-3 fill-current" />
                              Stop
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => void handleSendReply()}
                            disabled={!replyText.trim() || sendingReply}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1 text-xs font-medium text-background hover:opacity-90 disabled:opacity-40"
                          >
                            {sendingReply ? (
                              <Loader2Icon className="size-3.5 animate-spin" />
                            ) : (
                              <SendIcon className="size-3.5" />
                            )}
                            {steerMode ? "Steer" : "Send"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                  {replyError ? (
                    <div className="mt-1.5 text-xs text-destructive">{replyError}</div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              Select a thread on the left, or switch to Home to start a new Orb.
            </div>
          )
        ) : null}

        {/* TAB 3: AMP ACTIVITY FEED (Screenshot 2) */}
        {tab === "activity" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5">
            <div className="mx-auto w-full max-w-4xl space-y-6">
              {/* Top Bar + KPI Sparkline */}
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
                <div className="space-y-2">
                  <h1 className="text-base font-semibold">Activity</h1>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-border bg-muted/30 p-0.5 text-xs">
                      {(["24h", "7d", "all"] as const).map((w) => (
                        <button
                          key={w}
                          type="button"
                          onClick={() => setActivityWindow(w)}
                          className={cn(
                            "rounded-md px-2.5 py-1 font-medium",
                            activityWindow === w
                              ? "bg-background text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {w === "24h" ? "Last 24h" : w === "7d" ? "Last 7d" : "All"}
                        </button>
                      ))}
                    </div>
                    <div className="relative">
                      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <input
                        type="text"
                        value={activityQuery}
                        onChange={(e) => setActivityQuery(e.target.value)}
                        placeholder="Filter activity…"
                        className="rounded-lg border border-border bg-background py-1 pr-2.5 pl-8 text-xs outline-none focus:border-orange-500/50"
                      />
                    </div>
                  </div>
                </div>

                {/* Right KPIs + 14-day sparkline (Screenshot 2) */}
                <div className="flex flex-col items-end gap-2">
                  <div className="flex items-center gap-5 text-xs">
                    <div>
                      <div className="text-base font-semibold">{waitingThreads.length}</div>
                      <div className="text-[11px] text-muted-foreground">Waiting</div>
                    </div>
                    <div>
                      <div className="text-base font-semibold text-orange-500">
                        {runningThreads.length}
                      </div>
                      <div className="text-[11px] text-muted-foreground">Running</div>
                    </div>
                    <div>
                      <div className="text-base font-semibold">{activityData.last24hCount}</div>
                      <div className="text-[11px] text-muted-foreground">Threads, last 24h</div>
                    </div>
                  </div>
                  <div className="flex items-end gap-1" title="Threads started over the last 14 days">
                    {activityData.buckets.map((count, i) => (
                      <div
                        key={i}
                        className="w-1.5 rounded-t bg-emerald-500/70"
                        style={{ height: `${Math.max(3, Math.round((count / activityData.maxBucket) * 24))}px` }}
                      />
                    ))}
                    <span className="ml-1.5 text-[10px] text-muted-foreground">
                      {activityData.total14d} started (14d)
                    </span>
                  </div>
                </div>
              </div>

              {/* Activity Sections */}
              {(
                [
                  { label: "Waiting", items: activityData.waiting },
                  { label: "Running", items: activityData.running },
                  { label: "Earlier", items: activityData.earlier },
                ] as const
              ).map((sec) =>
                sec.items.length === 0 ? null : (
                  <section key={sec.label} className="space-y-1">
                    <h2 className="px-2 text-xs font-semibold text-muted-foreground">
                      {sec.label}
                    </h2>
                    <div className="divide-y divide-border/50 rounded-xl border border-border/70 bg-card/50">
                      {sec.items.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => selectThread(t.id)}
                          className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <ThreadStatusGlyph thread={t} />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-foreground">
                                {t.title?.trim() || t.id}
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <span>{ampThreadRepoLabel(t) || "Amp"}</span>
                                {t.agentState?.state === "error" ? (
                                  <span className="font-medium text-rose-500">· Error</span>
                                ) : null}
                                {isAmpOrbThread(t) ? (
                                  <span className="text-orange-600 dark:text-orange-400">· Orb</span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            {formatRelative(ampThreadDisplayTimestampMs(t, "recent"))}
                          </span>
                        </button>
                      ))}
                    </div>
                  </section>
                ),
              )}
            </div>
          </div>
        ) : null}

        {/* TAB 4: AMP PROJECTS GRID (Screenshot 3) */}
        {tab === "projects" ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-5">
            <div className="mx-auto w-full max-w-5xl space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative min-w-64 flex-1">
                  <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    value={projectsQuery}
                    onChange={(e) => setProjectsQuery(e.target.value)}
                    placeholder="Search all projects…"
                    className="w-full rounded-xl border border-border bg-card py-2 pr-3 pl-9 text-xs outline-none focus:border-orange-500/50"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => void refreshStatusAndCatalog(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  <RefreshCwIcon className="size-3.5" />
                  Refresh Catalog
                </button>
              </div>

              {(["workspace", "personal"] as const).map((scope) => {
                const q = projectsQuery.trim().toLowerCase();
                const list = combinedProjects.filter(
                  (p) =>
                    p.scope === scope &&
                    (!q ||
                      p.name.toLowerCase().includes(q) ||
                      p.description.toLowerCase().includes(q) ||
                      p.slug.toLowerCase().includes(q)),
                );
                if (list.length === 0) return null;
                return (
                  <section key={scope} className="space-y-2.5">
                    <h2 className="text-xs font-semibold capitalize text-muted-foreground">
                      {scope} ({list.length})
                    </h2>
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {list.map((p) => (
                        <button
                          key={p.slug}
                          type="button"
                          onClick={() => {
                            setHomeProject(p.slug);
                            setSelectedProjectFilter(p.name);
                            setTab("home");
                          }}
                          className="flex flex-col justify-between rounded-xl border border-border/80 bg-card p-3.5 text-left transition-colors hover:border-orange-500/40 hover:bg-muted/20"
                        >
                          <div className="flex items-start gap-2.5">
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-foreground/80">
                              {projectInitial(p.name)}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 truncate text-xs font-semibold text-foreground">
                                <span className="truncate">{p.name}</span>
                                {p.repositoryURL ? (
                                  <GitBranchIcon className="size-3 shrink-0 text-muted-foreground" />
                                ) : null}
                              </div>
                              {p.description ? (
                                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                                  {p.description}
                                </p>
                              ) : null}
                            </div>
                          </div>
                          <div className="mt-3 flex items-center justify-between text-[10px] text-muted-foreground">
                            <span>
                              {p.lastActiveMs > 0
                                ? `Active ${formatRelative(p.lastActiveMs)} ago`
                                : p.namespace || scope}
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <MessageSquareIcon className="size-2.5" />
                              {p.threadCount}
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          </div>
        ) : null}
      </main>
    </div>
  );
}
