# Silver Falcon UI (`silver-falcon-ui` branch)

Lean, single-design frontend-only overlay for T3 Code running on **Silver Falcon** + **InstaBox Ambassador**.

- **Zero backend fork:** `apps/server`, `apps/desktop`, `apps/mobile*`, and `packages/*` remain stock upstream. Only 4 import lines in `apps/web/src/components/AppSidebarLayout.tsx` mount the overlay.
- **Single Ridge layout:** Committed to one crisp layout (density `Comfortable`/`Compact`, Theme `Light`/`Dark`/`System`, 1-click **Stock UI** fallback). Removed the 5-layout switcher, mountain scenery, Agent Feed, Fleet Canvas, Advisory Council, Amp, Capy, and Hoplite.
- **3 Primary Surfaces:**
  - **Home (`Alt+H`):** Prompt launcher, Needs You approvals, Ready/Working/Recent tabs, stale-thread sweep, Projects & Swarm Spaces cards.
  - **Projects Hub (`Alt+P`):** Multi-repo workspaces rooted by default in `~/Project Workspace` on Silver Falcon with deterministic zero-LLM `gh repo clone`, 5-tab workspace (`Threads`, `General`, `Memory`, `Environment`, `Usage`), per-thread **Silver Falcon vs InstaBox Ambassador** execution switch + VM size picker (`2cpu-4gb`..`16cpu-32gb`), auto-attached project instructions/goal/`MEMORY.md`/Executor Knowledge refs, and live `t3-sentinel` + Bifrost sync controls.
  - **Swarm Spaces (`Alt+S`):** Conversation-first Lead thread in the center + compact collapsible **Workers & Profiles** drawer on the right (`Run team objective`, `Assign a worker`, `Verify`, `Stop round`, concurrency cap, cross-environment `delegate_task` across Silver Falcon worktrees and InstaBox Ambassador VMs).
- **Lean Sidecar (`scripts/silver-falcon-ui-sidecar.mjs`, `:3774`):** Pure Node.js server serving `apps/web/dist`, proxying T3 API/WS traffic to `127.0.0.1:3773`, syncing `/api/custom-workspace` across devices, running zero-LLM `/api/projects-fs/*` operations, and bridging local `t3-sentinel` (`127.0.0.1:8080`) + `bifrost-models-sync`.

## Build & Verify

```bash
pnpm --filter @t3tools/web exec vp test run src/custom/
pnpm exec effect-tsgo tsc -p apps/web/tsconfig.json --noEmit
pnpm --filter @t3tools/web build
node --check scripts/silver-falcon-ui-sidecar.mjs
```
