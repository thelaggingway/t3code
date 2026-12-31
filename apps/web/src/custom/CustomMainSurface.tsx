import type { ReactNode } from "react";
import { useLocation } from "@tanstack/react-router";

import { CustomAmpView } from "./CustomAmpView";
import { CustomBifrostUsageView } from "./CustomBifrostUsageView";
import { CustomHomeView } from "./CustomHomeView";
import { CustomProjectsView } from "./CustomProjectsView";
import { CustomSpaceView } from "./CustomSpaceView";
import { CustomSwarmView } from "./CustomSwarmView";
import { useCustomWorkspaceStore } from "./workspaceStore";

export function CustomMainSurface({ children }: { children: ReactNode }) {
  const location = useLocation();
  const sidebarMode = useCustomWorkspaceStore((s) => s.sidebarMode);
  const zenMode = useCustomWorkspaceStore((s) => s.zenMode);
  const activeSurface = useCustomWorkspaceStore((s) => s.activeSurface);

  if (
    sidebarMode === "stock" ||
    zenMode ||
    activeSurface.kind === "chat" ||
    location.pathname.startsWith("/settings")
  ) {
    return <>{children}</>;
  }

  if (activeSurface.kind === "home") {
    return <CustomHomeView />;
  }

  if (activeSurface.kind === "projects") {
    return (
      <CustomProjectsView
        projectSlug={activeSurface.projectSlug ?? null}
        initialTab={activeSurface.tab}
      />
    );
  }

  if (activeSurface.kind === "swarm") {
    return <CustomSwarmView swarmId={activeSurface.swarmId} />;
  }

  if (activeSurface.kind === "amp") {
    return (
      <CustomAmpView
        initialTab={activeSurface.tab}
        initialThreadId={activeSurface.threadId ?? null}
      />
    );
  }

  if (activeSurface.kind === "bifrost") {
    return <CustomBifrostUsageView />;
  }

  return <CustomSpaceView groupId={activeSurface.groupId} />;
}
