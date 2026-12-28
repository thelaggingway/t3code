import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { CheckIcon, CloudIcon } from "lucide-react";

import {
  type ComposerThreadTarget,
  type DraftId,
  composerTargetKey,
  useComposerDraftStore,
} from "../composerDraftStore";
import { cn } from "../lib/utils";
import { useThreadShell } from "../state/entities";
import { reserveSentinelThreadSize } from "./projectsApi";
import { routeSegments } from "./threadRoute";
import type { InstaBoxVmSize } from "./types";
import { useCustomThreadsData } from "./useCustomThreadsData";
import { useCustomWorkspaceStore } from "./workspaceStore";

const SIZE_OPTIONS: ReadonlyArray<{
  value: InstaBoxVmSize;
  short: string;
  title: string;
}> = [
  { value: "2cpu-4gb", short: "2/4", title: "2 vCPU · 4 GB RAM (Default)" },
  { value: "4cpu-8gb", short: "4/8", title: "4 vCPU · 8 GB RAM" },
  { value: "8cpu-16gb", short: "8/16", title: "8 vCPU · 16 GB RAM" },
  { value: "16cpu-32gb", short: "16/32", title: "16 vCPU · 32 GB RAM (Max cap)" },
];

const PROMPT_DIRECTIVE_RE = /\[vm\s*:\s*(2cpu-4gb|4cpu-8gb|8cpu-16gb|16cpu-32gb|2\/4|4\/8|8\/16|16\/32)\]/i;

function normalizePromptSize(raw: string | undefined): InstaBoxVmSize | null {
  if (!raw) return null;
  const k = raw.toLowerCase();
  if (k === "2cpu-4gb" || k === "2/4") return "2cpu-4gb";
  if (k === "4cpu-8gb" || k === "4/8") return "4cpu-8gb";
  if (k === "8cpu-16gb" || k === "8/16") return "8cpu-16gb";
  if (k === "16cpu-32gb" || k === "16/32") return "16cpu-32gb";
  return null;
}

function parseDraftTarget(pathname: string): ComposerThreadTarget | null {
  const parts = routeSegments(pathname);
  if (parts.length === 2 && parts[0] === "draft" && parts[1]) {
    return parts[1] as DraftId;
  }
  if (
    parts.length === 2 &&
    parts[0] &&
    parts[1] &&
    parts[0] !== "draft" &&
    parts[0] !== "settings" &&
    parts[0] !== "projects"
  ) {
    return scopeThreadRef(parts[0] as EnvironmentId, parts[1] as ThreadId);
  }
  return null;
}

/**
 * Floating VM size selector anchored to the top-right edge of the initial composer whenever a
 * draft targets an InstaBox environment. Pre-reserves the thread's VM size directly with
 * t3-sentinel via `/api/sentinel/thread-size` (default 2cpu-4gb, hard cap 16cpu-32gb).
 */
export function CustomInstaBoxSizePill() {
  const location = useLocation();
  const activeSurface = useCustomWorkspaceStore((s) => s.activeSurface);
  const { environments } = useCustomThreadsData();

  const target = useMemo(() => parseDraftTarget(location.pathname), [location.pathname]);
  const isDraftIdTarget = typeof target === "string";
  const scopedRef = isDraftIdTarget ? null : target;
  const serverThread = useThreadShell(scopedRef);

  const draftSession = useComposerDraftStore((state) => {
    if (!target) return null;
    return isDraftIdTarget
      ? state.getDraftSession(target)
      : state.getDraftSessionByRef(target);
  });

  const draftPrompt = useComposerDraftStore((state) =>
    target ? (state.draftsByThreadKey[composerTargetKey(target)]?.prompt ?? "") : "",
  );

  const isLocalDraft = target !== null && serverThread === null && draftSession !== null;
  const targetEnv = useMemo(() => {
    if (!draftSession) return null;
    return environments.find((e) => e.id === String(draftSession.environmentId)) ?? null;
  }, [environments, draftSession]);

  const isInstaBoxDraft =
    activeSurface.kind === "chat" &&
    isLocalDraft &&
    targetEnv !== null &&
    (/instabox/i.test(targetEnv.label) || /instabox/i.test(targetEnv.device));

  const threadId = draftSession?.threadId ? String(draftSession.threadId) : null;
  const [selectedSize, setSelectedSize] = useState<InstaBoxVmSize>("2cpu-4gb");
  const [syncState, setSyncState] = useState<"idle" | "saved" | "error">("idle");
  const [anchorStyle, setAnchorStyle] = useState<CSSProperties | null>(null);

  // Reset per draft thread; adopt any `[vm:...]` tag pre-filled by Projects Hub
  useEffect(() => {
    if (!isInstaBoxDraft || !threadId) return;
    const match = PROMPT_DIRECTIVE_RE.exec(draftPrompt);
    const fromPrompt = normalizePromptSize(match?.[1]);
    const initial: InstaBoxVmSize = fromPrompt ?? "2cpu-4gb";
    setSelectedSize(initial);
    setSyncState("idle");
    if (fromPrompt) {
      void reserveSentinelThreadSize(threadId, initial)
        .then(() => setSyncState("saved"))
        .catch(() => setSyncState("error"));
    }
  }, [isInstaBoxDraft, threadId]);

  // Track the composer form's top-right edge cleanly via ResizeObserver + window events
  useEffect(() => {
    if (!isInstaBoxDraft) {
      setAnchorStyle(null);
      return;
    }
    let rafId = 0;
    let observedContainer: HTMLElement | null = null;
    const ro = new ResizeObserver(() => updatePosition());

    const attachContainer = (): HTMLElement | null => {
      if (observedContainer && observedContainer.isConnected) return observedContainer;
      const trigger = document.querySelector<HTMLElement>(".group\\/model-trigger");
      const container = trigger?.closest("form") ?? trigger?.parentElement ?? null;
      if (container !== observedContainer) {
        if (observedContainer) ro.unobserve(observedContainer);
        observedContainer = container;
        if (container) ro.observe(container);
      }
      return container;
    };

    const updatePosition = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const container = attachContainer();
        if (!container) {
          setAnchorStyle((prev) => (prev === null ? prev : null));
          return;
        }
        const rect = container.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) {
          setAnchorStyle((prev) => (prev === null ? prev : null));
          return;
        }
        const nextRight = Math.max(12, Math.round(window.innerWidth - rect.right));
        const nextBottom = Math.max(64, Math.round(window.innerHeight - rect.top + 6));
        setAnchorStyle((prev) =>
          prev && prev.right === nextRight && prev.bottom === nextBottom
            ? prev
            : { right: nextRight, bottom: nextBottom },
        );
      });
    };

    const onBodyMutation = () => {
      // O(1) skip while the composer form is mounted and tracked by ResizeObserver
      if (observedContainer && observedContainer.isConnected) return;
      updatePosition();
    };

    updatePosition();
    const mo = new MutationObserver(onBodyMutation);
    mo.observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", updatePosition);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", updatePosition);
    };
  }, [isInstaBoxDraft, location.pathname]);

  const handleSelectSize = (size: InstaBoxVmSize) => {
    setSelectedSize(size);
    if (!threadId) return;
    setSyncState("idle");
    void reserveSentinelThreadSize(threadId, size)
      .then(() => setSyncState("saved"))
      .catch(() => setSyncState("error"));
  };

  if (!isInstaBoxDraft || !threadId || !anchorStyle) {
    return null;
  }

  return createPortal(
    <div
      style={anchorStyle}
      data-custom-instabox-size-pill=""
      className="fixed z-[160] flex items-center gap-1 rounded-full border border-border/80 bg-popover/95 px-2 py-1 text-2xs text-popover-foreground shadow-sm backdrop-blur-md"
      title="Choose InstaBox VM size for this new thread (default 2/4, capped at 16/32)"
    >
      <CloudIcon className="size-3 shrink-0 text-sky-500" />
      <span className="mr-0.5 hidden font-medium text-muted-foreground sm:inline">VM</span>
      <div className="flex items-center gap-0.5">
        {SIZE_OPTIONS.map((opt) => {
          const active = selectedSize === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => handleSelectSize(opt.value)}
              title={opt.title}
              className={cn(
                "rounded-full px-1.5 py-0.5 font-mono text-3xs font-medium transition-colors",
                active
                  ? "bg-primary text-primary-foreground shadow-2xs"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground",
              )}
            >
              {opt.short}
            </button>
          );
        })}
      </div>
      {syncState === "saved" ? (
        <CheckIcon className="size-3 shrink-0 text-emerald-500" aria-label="VM size reserved" />
      ) : null}
    </div>,
    document.body,
  );
}
