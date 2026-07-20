import type { ToolDockSurfaceId } from '../domain/toolDock';

export function createToolDockBadges(
  pipelineCount: number,
  runningJobCount: number,
  activeTunnelCount: number,
): Partial<Record<ToolDockSurfaceId, number>> {
  const badges: Partial<Record<ToolDockSurfaceId, number>> = {
    pipelines: pipelineCount,
    jobs: runningJobCount,
  };
  if (activeTunnelCount > 0) badges.tunnel = activeTunnelCount;
  return badges;
}
