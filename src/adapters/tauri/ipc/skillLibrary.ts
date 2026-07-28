export interface SkillLibraryCapabilitiesIpcDto {
  adapter: string;
  persistence: string;
  enablement: string;
  preview: string;
  import: string;
  filesystemAccess: string;
  packageExecution: string;
  networkAccess: string;
  authoring: string;
  validation: string;
  packaging: string;
  stageBinding: string;
  scope: string;
}

export interface SkillLibraryItemIpcDto {
  id: string;
  revision: number;
  sortOrder: number;
  name: string;
  description: string;
  version: string;
  source: string;
  enablementPolicy: string;
  enabled: boolean;
  health: string;
  healthDetail: string | null;
  tags: string[];
  installedAt: string;
  updatedAt: string;
  checkedAt: string;
}

export interface SkillLibrarySnapshotIpcDto {
  catalogRevision: number;
  capabilities: SkillLibraryCapabilitiesIpcDto;
  skills: SkillLibraryItemIpcDto[];
}

export interface SkillLibraryEnablementResultIpcDto {
  action: string;
  catalogRevision: number;
  skill: SkillLibraryItemIpcDto;
}

export interface SkillLibraryEnablementIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    skillId: string;
    expectedSkillRevision: number;
  };
}

export interface SkillLibraryPreviewIpcDto {
  skillId: string;
  skillRevision: number;
  name: string;
  description: string;
  version: string;
  markdown: string | null;
}

export interface SkillLibraryPreviewIpcArgs extends Record<string, unknown> {
  input: {
    skillId: string;
    expectedSkillRevision: number;
  };
}

export interface SkillLibraryImportResultIpcDto {
  catalogRevision: number;
  skill: SkillLibraryItemIpcDto;
}

export interface SkillLibraryImportIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    expectedCatalogRevision: number;
    sourcePath: string;
  };
}

export interface SkillLibraryCreateIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    expectedCatalogRevision: number;
    id: string;
    name: string;
    description: string;
    version: string;
    tags: string[];
    markdown: string;
  };
}

export interface SkillLibraryCreateResultIpcDto {
  catalogRevision: number;
  skill: SkillLibraryItemIpcDto;
  preview: SkillLibraryPreviewIpcDto;
}

export interface SkillLibraryValidationIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    skillId: string;
    expectedSkillRevision: number;
  };
}

export interface SkillValidationDiagnosticIpcDto {
  severity: string;
  code: string;
  message: string;
}

export interface SkillValidationReportIpcDto {
  skillId: string;
  skillRevision: number;
  status: string;
  checkedAt: string;
  diagnostics: SkillValidationDiagnosticIpcDto[];
}

export interface SkillLibraryValidationResultIpcDto {
  catalogRevision: number;
  skill: SkillLibraryItemIpcDto;
  preview: SkillLibraryPreviewIpcDto;
  report: SkillValidationReportIpcDto;
}

export interface SkillLibraryPackageIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    skillId: string;
    expectedSkillRevision: number;
    expectedPreviewRevision: number;
  };
}

export interface SkillPackageArtifactIpcDto {
  artifactId: string;
  skillId: string;
  skillRevision: number;
  previewRevision: number;
  name: string;
  format: string;
  entryCount: number;
  byteCount: number;
  checksum: string;
  createdAt: string;
}

export interface SkillLibraryDeleteIpcArgs extends Record<string, unknown> {
  input: {
    action: string;
    skillId: string;
    expectedCatalogRevision: number;
    expectedSkillRevision: number;
  };
}

export interface SkillLibraryDeleteResultIpcDto {
  catalogRevision: number;
  removedSkillId: string;
  removedSkillRevision: number;
}
