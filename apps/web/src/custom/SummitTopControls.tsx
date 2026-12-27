import { LayoutGridIcon, SlidersHorizontalIcon } from "lucide-react";

import { cn } from "../lib/utils";
import { useAnchor } from "./SidebarViews";
import { SummitAppearanceMenu } from "./SummitAppearanceMenu";
import { SummitViewsDirectory } from "./SummitViewsDirectory";

/** Views directory and compact appearance popover, for the top-right corner of every screen. */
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
        aria-label="Views"
        aria-haspopup="dialog"
        aria-expanded={views.anchor !== null}
        title="All views and pages"
        onClick={(event) => {
          appearanceMenu.close();
          views.toggle(event.currentTarget);
        }}
        className={cn(
          "inline-flex h-7.5 items-center gap-1.5 rounded-lg px-2 font-medium transition-colors",
          views.anchor
            ? "bg-(--summit-soft) text-(--summit-accent)"
            : "text-muted-foreground hover:bg-accent hover:text-foreground",
        )}
      >
        <LayoutGridIcon className="size-4" />
        {compact ? null : "Views"}
      </button>
      <button
        type="button"
        aria-label="Appearance"
        aria-haspopup="dialog"
        aria-expanded={appearanceMenu.anchor !== null}
        title="Appearance & Stock UI toggle"
        onClick={(event) => {
          views.close();
          appearanceMenu.toggle(event.currentTarget);
        }}
        className={cn(
          "inline-flex h-7.5 items-center gap-1.5 rounded-lg border px-2 font-medium transition-colors",
          appearanceMenu.anchor
            ? "border-(--summit-accent)/50 bg-(--summit-soft) text-(--summit-accent)"
            : "border-border bg-card text-foreground hover:border-(--summit-accent)/50",
        )}
      >
        <SlidersHorizontalIcon className="size-3.5 text-muted-foreground" />
        {compact ? null : <span>Display</span>}
      </button>

      {views.anchor ? <SummitViewsDirectory anchor={views.anchor} onClose={views.close} /> : null}
      {appearanceMenu.anchor ? (
        <SummitAppearanceMenu anchor={appearanceMenu.anchor} onClose={appearanceMenu.close} />
      ) : null}
    </div>
  );
}
