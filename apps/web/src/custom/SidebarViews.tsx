import { type ReactNode, useState } from "react";

import { cn } from "../lib/utils";
import {
  CUSTOM_VIEWS,
  type CustomViewKind,
  type CustomViewSignal,
  toggleCustomView,
  ViewSignalBadge,
} from "./customViews";
import { useCustomWorkspaceStore } from "./workspaceStore";

type Signals = Partial<Record<CustomViewKind, CustomViewSignal>>;

interface SidebarViewsProps {
  readonly signals: Signals;
  readonly onNavigate: () => void;
}

function useActiveKind() {
  return useCustomWorkspaceStore((s) => s.activeSurface.kind);
}

/** Ridge: named rows for the 3 primary surfaces (Home, Projects, Swarm Spaces). */
export function SidebarViewList({ signals, onNavigate }: SidebarViewsProps) {
  const activeKind = useActiveKind();

  return (
    <nav aria-label="Workspace views" className="space-y-px">
      {CUSTOM_VIEWS.map((view) => {
        const active = view.kind === activeKind;
        return (
          <button
            key={view.kind}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={() => {
              toggleCustomView(view.kind);
              onNavigate();
            }}
            title={`${view.description} (${view.shortcut})`}
            className={cn(
              "group/view flex h-7.5 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[0.8125rem] font-medium transition-colors",
              active
                ? "bg-(--summit-soft) text-(--summit-accent)"
                : "text-foreground/85 hover:bg-sidebar-row-hover hover:text-foreground",
            )}
          >
            <view.Icon
              className={cn("size-4 shrink-0", active ? "text-(--summit-accent)" : view.iconClass)}
            />
            <span className="min-w-0 flex-1 truncate">{view.label}</span>
            {signals[view.kind] ? (
              <ViewSignalBadge signal={signals[view.kind]} />
            ) : (
              <kbd className="font-sans text-3xs text-muted-foreground opacity-0 transition-opacity group-hover/view:opacity-100">
                {view.shortcut}
              </kbd>
            )}
          </button>
        );
      })}
    </nav>
  );
}

/** Compact rows & phones: 3 views cleanly spaced in a single row. */
export function SidebarViewStrip({ signals, onNavigate }: SidebarViewsProps) {
  const activeKind = useActiveKind();
  return (
    <nav aria-label="Workspace views" className="grid grid-cols-3 gap-1">
      {CUSTOM_VIEWS.map((view) => {
        const active = view.kind === activeKind;
        return (
          <button
            key={view.kind}
            type="button"
            aria-label={view.label}
            aria-current={active ? "page" : undefined}
            onClick={() => {
              toggleCustomView(view.kind);
              onNavigate();
            }}
            title={`${view.label} (${view.shortcut})`}
            className={cn(
              "relative flex h-8 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors max-sm:h-10",
              active
                ? "bg-(--summit-soft) text-(--summit-accent)"
                : "text-foreground/85 hover:bg-sidebar-row-hover",
            )}
          >
            <view.Icon
              className={cn(
                "size-4 shrink-0",
                active ? "text-(--summit-accent)" : view.iconClass,
              )}
            />
            <span className="truncate">{view.shortLabel}</span>
            <StripSignal signal={signals[view.kind]} />
          </button>
        );
      })}
    </nav>
  );
}

function StripSignal({ signal }: { signal: CustomViewSignal | undefined }) {
  if (!signal) return null;
  return (
    <span
      title={signal.title}
      className={cn(
        "absolute top-1 right-1 size-2 rounded-full border-2 border-sidebar box-content",
        signal.tone === "wait" ? "bg-amber-500" : "bg-(--summit-live)",
      )}
    />
  );
}

/** An icon button for the sidebar's own toolbars. */
export function SidebarIconButton({
  label,
  active = false,
  className,
  children,
  onClick,
}: {
  label: string;
  active?: boolean;
  className?: string;
  children: ReactNode;
  onClick: (anchor: HTMLButtonElement) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      onClick={(event) => onClick(event.currentTarget)}
      className={cn(
        "flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors max-sm:size-9 [&_svg]:size-3.75",
        active
          ? "bg-(--summit-soft) text-(--summit-accent)"
          : "text-muted-foreground hover:bg-sidebar-row-hover hover:text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

/** Tracks which control opened a popover, so the popover can anchor to it and toggle closed. */
export function useAnchor() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  return {
    anchor,
    toggle: (element: HTMLElement) => setAnchor((current) => (current ? null : element)),
    close: () => setAnchor(null),
  };
}
