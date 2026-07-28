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
import {
  mapSkillLibraryEnablementResultIpc,
  mapSkillLibraryImportResultIpc,
  mapSkillLibraryPreviewIpc,
  mapSkillLibrarySnapshotIpc,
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

  createSkill(_input: SkillLibraryCreateInput): Promise<SkillLibraryCreateResult> {
    return Promise.reject(AppError.unsupported('skillLibrary.createSkill'));
  }

  validateSkill(_input: SkillLibraryValidationInput): Promise<SkillLibraryValidationResult> {
    return Promise.reject(AppError.unsupported('skillLibrary.validateSkill'));
  }

  packageSkill(_input: SkillLibraryPackageInput): Promise<SkillPackageArtifact> {
    return Promise.reject(AppError.unsupported('skillLibrary.packageSkill'));
  }

  deleteSkill(_input: SkillLibraryDeleteInput): Promise<SkillLibraryDeleteResult> {
    return Promise.reject(AppError.unsupported('skillLibrary.deleteSkill'));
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
