import type {
  HookSnapshot,
  ResetHooksInput,
  SetHookEnabledInput,
} from '../domain/systemTools';

export interface HookService {
  load(): Promise<HookSnapshot>;
  setEnabled(input: SetHookEnabledInput): Promise<HookSnapshot>;
  reset(input: ResetHooksInput): Promise<HookSnapshot>;
}

