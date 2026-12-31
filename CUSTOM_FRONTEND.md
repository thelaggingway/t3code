# Silver Falcon UI (`silver-falcon-ui` branch)

Lean, single-design frontend-only overlay for T3 Code running on **Silver Falcon** + **InstaBox Ambassador**.

- **Zero backend fork:** `apps/server`, `apps/desktop`, `apps/mobile*`, and `packages/*` remain stock upstream. Only 4 import lines in `apps/web/src/components/AppSidebarLayout.tsx` mount the overlay.
- **Single Ridge layout:** Committed to one crisp layout (density `Comfortable`/`Compact`, Theme `Light`/`Dark`/`System`, 1-click **Stock UI** fallback, refreshed calm launchpad-first Home, streamlined Views directory, and per-turn TTFT/tok/s telemetry in `ThreadTokenInspector`).
- **5 Primary Surfaces:**
  - **Home (`Alt+H`):** Calm launchpad-first composer, actionable Needs You approvals, and compact active-threads view.
  - **Projects Hub (`Alt+P`):** Multi-repo workspaces rooted by default in `~/Project Workspace` on Silver Falcon with deterministic zero-LLM `gh repo clone`, 5-tab workspace (`Threads`, `General`, `Memory`, `Environment`, `Usage`), per-thread **Silver Falcon vs InstaBox Ambassador** execution switch + VM size picker (`2cpu-4gb`..`16cpu-32gb`), auto-attached project instructions/goal/`MEMORY.md`/Executor Knowledge refs, and live `t3-sentinel` + Bifrost sync controls.
  - **Swarm Spaces (`Alt+S`):** Conversation-first Lead thread in the center + compact collapsible **Workers & Profiles** drawer on the right (`Run team objective`, `Assign a worker`, `Verify`, `Stop round`, concurrency cap, cross-environment `delegate_task` across Silver Falcon worktrees and InstaBox Ambassador VMs).
  - **Amp (`Alt+A`):** Tier-3 hybrid AmpCode integration with live SSE streaming, instant bottom-up thread tail loading & scroll-up pagination, inline approvals, locked-model handoff, Activity & Projects tabs, and unified sidebar filter.
  - **Bifrost (`Alt+U`):** Live upstream provider prepaid balances (USD/USDC/Hypercredits), `%` quota windows with reset countdowns, provider health alerts, switchable `24h`/`7d`/`30d` VK-scoped gateway spend, and 1-click `Sync Catalog` — backed by `pi-roam:9092/v1/usage` via host-side VK auth.
- **Lean Sidecar (`scripts/silver-falcon-ui-sidecar.mjs`, `:3774`):** Pure Node.js server serving `apps/web/dist`, proxying T3 API/WS traffic to `127.0.0.1:3773`, syncing `/api/custom-workspace` across devices, running zero-LLM `/api/projects-fs/*` operations, bridging local `t3-sentinel` (`127.0.0.1:8080`), proxying `/api/amp-proxy/*`, triggering `POST /api/bifrost/sync`, and serving host-authenticated cached `GET /api/bifrost/usage` and `GET /api/bifrost/quota` (which feeds stock T3 Code’s `kind: "http"` usage limit source `http-bifrost-pi-roam` with zero VK duplication).

## Build & Verify

```bash
pnpm --filter @t3tools/web exec vp test run src/custom/
pnpm exec effect-tsgo tsc -p apps/web/tsconfig.json --noEmit
pnpm --filter @t3tools/web build
node --check scripts/silver-falcon-ui-sidecar.mjs
```
