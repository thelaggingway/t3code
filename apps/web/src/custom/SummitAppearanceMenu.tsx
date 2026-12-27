import { useTheme } from "../hooks/useTheme";
import { cn } from "../lib/utils";
import { SummitPopover } from "./SummitPopover";
import type { SummitDensity } from "./types";
import { useCustomWorkspaceStore } from "./workspaceStore";

const DENSITIES: ReadonlyArray<{ value: SummitDensity; label: string }> = [
  { value: "comfortable", label: "Comfortable" },
  { value: "compact", label: "Compact" },
];

const THEMES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
] as const;

function Segmented<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: ReadonlyArray<{ value: Value; label: string }>;
  onChange: (value: Value) => void;
}) {
  return (
    <div className="mt-2.5 flex items-center gap-3">
      <span className="w-20 shrink-0 text-xs font-medium">{label}</span>
      <div
        role="group"
        aria-label={label}
        className="flex min-w-0 flex-1 rounded-lg bg-muted p-0.5"
      >
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value === option.value}
            onClick={() => onChange(option.value)}
            className={cn(
              "min-w-0 flex-auto rounded-md px-1.5 py-1 text-xs font-medium transition-colors max-md:py-2",
              value === option.value
                ? "bg-card text-foreground shadow-xs dark:bg-(--summit-soft)"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Lean appearance popover for the single Ridge layout: density, theme, and 1-click Stock fallback. */
export function SummitAppearanceMenu({
  anchor,
  onClose,
}: {
  anchor: HTMLElement | null;
  onClose: () => void;
}) {
  const density = useCustomWorkspaceStore((s) => s.summitDensity);
  const setDensity = useCustomWorkspaceStore((s) => s.setSummitDensity);
  const sidebarMode = useCustomWorkspaceStore((s) => s.sidebarMode);
  const setSidebarMode = useCustomWorkspaceStore((s) => s.setSidebarMode);
  const { appearanceMode, setAppearanceMode } = useTheme();

  return (
    <SummitPopover
      anchor={anchor}
      label="Appearance"
      role="dialog"
      width={308}
      onClose={onClose}
      className="p-3"
    >
      <h2 className="text-[0.8125rem] font-semibold">Appearance</h2>
      <p className="mt-0.5 text-2xs text-muted-foreground">
        Ridge workspace · Silver Falcon edition
      </p>

      <div className="mt-2 border-t border-border pt-1">
        <Segmented label="Thread rows" value={density} options={DENSITIES} onChange={setDensity} />
        <Segmented
          label="Theme"
          value={appearanceMode}
          options={THEMES}
          onChange={setAppearanceMode}
        />
      </div>

      <div className="mt-3 border-t border-border pt-2.5 flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">Interface mode</span>
        <button
          type="button"
          onClick={() => {
            setSidebarMode(sidebarMode === "stock" ? "groups" : "stock");
            onClose();
          }}
          className="rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-foreground transition-colors hover:border-(--summit-accent)/50 hover:text-(--summit-accent)"
        >
          {sidebarMode === "stock" ? "Use Custom UI" : "Switch to Stock UI"}
        </button>
      </div>
    </SummitPopover>
  );
}
