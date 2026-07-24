import type {
  ResetSystemToolSettingsInput,
  SetSystemToolPermissionInput,
  SystemToolSettingsSnapshot,
} from '../domain/systemTools';

export interface SystemToolSettingsService {
  load(): Promise<SystemToolSettingsSnapshot>;
  setPermission(input: SetSystemToolPermissionInput): Promise<SystemToolSettingsSnapshot>;
  reset(input: ResetSystemToolSettingsInput): Promise<SystemToolSettingsSnapshot>;
}

