import { SearchIcon, SlidersHorizontalIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { useAnchor } from "./SidebarViews";
import { SummitAppearanceMenu } from "./SummitAppearanceMenu";
import { SummitViewsDirectory } from "./SummitViewsDirectory";

/** Sleek Command Palette trigger + quiet display menu in the top-right corner of every screen. */
export function SummitTopControls({
  compact,
  className,
}: {
  compact: boolean;
  className?: string;
}) {
  const views = useAnchor();
  const appearanceMenu = useAnchor();

  return (
    <div
      className={cn(
        "summit-shell flex shrink-0 items-center gap-1 text-xs select-none [-webkit-app-region:no-drag]",
        className,
      )}
    >
      <button
        type="button"
        aria-label="Jump to view or setting"
        aria-haspopup="dialog"
        aria-expanded={views.anchor !== null}
        title="Command palette (Alt+K)"
        onClick={(event) => {
          appearanceMenu.close();
          views.toggle(event.currentTarget);
        }}
        className={cn(
          "inline-flex h-7.5 items-center gap-1.5 rounded-lg border px-2 font-medium transition-colors",
          views.anchor
            ? "border-(--summit-accent)/50 bg-(--summit-soft) text-(--summit-accent)"
            : "border-border bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        <SearchIcon className="size-3.5 shrink-0" />
        {compact ? null : (
          <>
            <span>Jump…</span>
            <kbd className="rounded border border-border bg-muted/70 px-1 py-px font-mono text-[10px] leading-3.5 text-muted-foreground">
              Alt+K
            </kbd>
          </>
        )}
      </button>
      <button
        type="button"
        aria-label="Display & Stock UI"
        aria-haspopup="dialog"
        aria-expanded={appearanceMenu.anchor !== null}
        title="Display, theme & Stock UI"
        onClick={(event) => {
          views.close();
          appearanceMenu.toggle(event.currentTarget);
        }}
        className={cn(
          "inline-flex size-7.5 items-center justify-center rounded-lg transition-colors",
          appearanceMenu.anchor
            ? "bg-(--summit-soft) text-(--summit-accent)"
            : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        <SlidersHorizontalIcon className="size-3.75" />
      </button>

      {views.anchor ? <SummitViewsDirectory anchor={views.anchor} onClose={views.close} /> : null}
      {appearanceMenu.anchor ? (
        <SummitAppearanceMenu anchor={appearanceMenu.anchor} onClose={appearanceMenu.close} />
      ) : null}
    </div>
  );
}
