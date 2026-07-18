import type { PipelineDetail, PipelineSummary } from '../../domain/pipeline';

export function createPipelineFixture(
  pipelineId: string,
  cwd: string,
  taskSummary: string,
  createdAt: string,
): PipelineSummary {
  return {
    pipelineId,
    cwd,
    taskSummary,
    pipelineStatus: 'intake',
    createdAt,
    lastStageId: 'intake',
    entryCount: 0,
  };
}

export function createPipelineDetailFixture(pipeline: PipelineSummary): PipelineDetail {
  return {
    pipeline: {
      ...pipeline,
      stagesSnapshotJson: null,
      finishedAt: null,
    },
    entries: [],
  };
}
