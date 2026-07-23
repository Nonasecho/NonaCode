import type {
  AppUpdateCommandInput,
  AppUpdateSnapshot,
} from '../domain/appSettings';

export interface AppUpdateService {
  loadUpdate(): Promise<AppUpdateSnapshot>;
  checkForUpdates(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot>;
  downloadUpdate(input: AppUpdateCommandInput): Promise<AppUpdateSnapshot>;
}
