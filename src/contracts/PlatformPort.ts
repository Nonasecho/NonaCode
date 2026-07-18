export interface DirectoryPort {
  pickDirectory(title: string): Promise<string | null>;
}

export interface ConfirmPort {
  confirm(message: string): Promise<boolean>;
}

export interface PlatformPort {
  directory: DirectoryPort;
  confirm: ConfirmPort;
}
