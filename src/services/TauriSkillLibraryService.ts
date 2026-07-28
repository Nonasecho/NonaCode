import { invoke } from '@tauri-apps/api/core';
import type { SkillLibraryService } from '../contracts/SkillLibraryService';
import type {
  SkillLibraryCapabilities,
  SkillLibraryEnablementInput,
  SkillLibraryEnablementResult,
  SkillLibraryImportInput,
  SkillLibraryImportResult,
  SkillLibraryPreview,
  SkillLibraryPreviewInput,
  SkillLibrarySnapshot,
} from '../domain/skillLibrary';
import { skillLibraryTauriCapabilities } from '../domain/skillLibrary';
import type {
  SkillLibraryCreateInput,
  SkillLibraryCreateResult,
  SkillLibraryDeleteInput,
  SkillLibraryDeleteResult,
  SkillLibraryPackageInput,
  SkillLibraryValidationInput,
  SkillLibraryValidationResult,
  SkillPackageArtifact,
} from '../domain/skillAuthoring';
import type {
  SkillLibraryCreateIpcArgs,
  SkillLibraryDeleteIpcArgs,
  SkillLibraryPackageIpcArgs,
  SkillLibraryValidationIpcArgs,
} from '../adapters/tauri/ipc/skillLibrary';
import {
  mapSkillLibraryCreateResultIpc,
  mapSkillLibraryDeleteResultIpc,
  mapSkillLibraryEnablementResultIpc,
  mapSkillLibraryImportResultIpc,
  mapSkillLibraryPreviewIpc,
  mapSkillLibrarySnapshotIpc,
  mapSkillLibraryValidationResultIpc,
  mapSkillPackageArtifactIpc,
} from '../adapters/tauri/mappers/skillLibraryMapper';
import { AppError, type AppErrorCode } from '../shared/types';

/**
 * Skill 名称、描述与目录 ID 均来自用户自有目录，因此后端文本一律不透传：
 * 只保留校验过的错误码，消息使用代码自有常量，并丢弃 context。
 */
const SKILL_LIBRARY_ERROR_MESSAGES: Record<AppErrorCode, string> = {
  NETWORK_ERROR: 'Skill library network operation failed',
  IPC_ERROR: 'Skill library command failed',
  VALIDATION_ERROR: 'Skill library input is invalid',
  NOT_FOUND: 'Requested Skill library resource was not found',
  CONFLICT: 'Skill library command conflicts with current application state',
  PERMISSION_DENIED: 'Skill library command was denied by the operating system',
  IO_ERROR: 'Skill library command could not complete an I/O operation',
  UNSUPPORTED_OPERATION: 'Skill library operation is unavailable',
  UNKNOWN_ERROR: 'Skill library command failed',
};

export class TauriSkillLibraryService implements SkillLibraryService {
  getCapabilities(): SkillLibraryCapabilities {
    return { ...skillLibraryTauriCapabilities };
  }

  async load(): Promise<SkillLibrarySnapshot> {
    try {
      const response: unknown = await invoke('skill_library_load');
      return mapSkillLibrarySnapshotIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async setEnablement(input: SkillLibraryEnablementInput): Promise<SkillLibraryEnablementResult> {
    try {
      const response: unknown = await invoke('skill_library_set_enablement', {
        input: {
          action: input.action,
          skillId: input.skillId,
          expectedSkillRevision: input.expectedSkillRevision,
        },
      });
      return mapSkillLibraryEnablementResultIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async loadPreview(input: SkillLibraryPreviewInput): Promise<SkillLibraryPreview> {
    try {
      const response: unknown = await invoke('skill_library_load_preview', {
        input: {
          skillId: input.skillId,
          expectedSkillRevision: input.expectedSkillRevision,
        },
      });
      return mapSkillLibraryPreviewIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async importSkill(input: SkillLibraryImportInput): Promise<SkillLibraryImportResult> {
    try {
      const response: unknown = await invoke('skill_library_import_skill', {
        input: {
          action: input.action,
          expectedCatalogRevision: input.expectedCatalogRevision,
          sourcePath: input.sourcePath,
        },
      });
      return mapSkillLibraryImportResultIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async createSkill(input: SkillLibraryCreateInput): Promise<SkillLibraryCreateResult> {
    const args: SkillLibraryCreateIpcArgs = {
      input: {
        action: input.action,
        expectedCatalogRevision: input.expectedCatalogRevision,
        id: input.id,
        name: input.name,
        description: input.description,
        version: input.version,
        tags: [...input.tags],
        markdown: input.markdown,
      },
    };
    try {
      const response: unknown = await invoke('skill_library_create_skill', args);
      return mapSkillLibraryCreateResultIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async validateSkill(input: SkillLibraryValidationInput): Promise<SkillLibraryValidationResult> {
    const args: SkillLibraryValidationIpcArgs = {
      input: {
        action: input.action,
        skillId: input.skillId,
        expectedSkillRevision: input.expectedSkillRevision,
      },
    };
    try {
      const response: unknown = await invoke('skill_library_validate_skill', args);
      return mapSkillLibraryValidationResultIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async packageSkill(input: SkillLibraryPackageInput): Promise<SkillPackageArtifact> {
    const args: SkillLibraryPackageIpcArgs = {
      input: {
        action: input.action,
        skillId: input.skillId,
        expectedSkillRevision: input.expectedSkillRevision,
        expectedPreviewRevision: input.expectedPreviewRevision,
      },
    };
    try {
      const response: unknown = await invoke('skill_library_package_skill', args);
      return mapSkillPackageArtifactIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }

  async deleteSkill(input: SkillLibraryDeleteInput): Promise<SkillLibraryDeleteResult> {
    const args: SkillLibraryDeleteIpcArgs = {
      input: {
        action: input.action,
        skillId: input.skillId,
        expectedCatalogRevision: input.expectedCatalogRevision,
        expectedSkillRevision: input.expectedSkillRevision,
      },
    };
    try {
      const response: unknown = await invoke('skill_library_delete_skill', args);
      return mapSkillLibraryDeleteResultIpc(response);
    } catch (error) {
      throw normalizeSkillLibraryError(error);
    }
  }
}

function normalizeSkillLibraryError(error: unknown): AppError {
  let code: AppErrorCode = 'IPC_ERROR';
  try {
    code = AppError.fromUnknown(error, 'IPC_ERROR').code;
  } catch {
    // Treat hostile/opaque transport values as a generic IPC failure.
  }
  return new AppError(code, SKILL_LIBRARY_ERROR_MESSAGES[code]);
}
