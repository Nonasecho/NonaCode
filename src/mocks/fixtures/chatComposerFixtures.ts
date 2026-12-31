import type {
  ChatComposerAttachment,
  ChatComposerConfiguration,
  ChatComposerModelCatalog,
  ChatComposerWorkingDirectoryOption,
  ChatComposerModeOption,
} from '../../domain/chatComposer';
import type { ChatMessage } from '../../domain/chatTranscript';
import { projectProviderModelComposerCatalog } from '../../domain/providerModelSettings';
import { createProviderModelSettingsFixture } from './providerModelSettingsFixtures';

interface WorkspaceComposerFixture {
  workspacePath: string;
  workingDirectories: ChatComposerWorkingDirectoryOption[];
  attachmentCandidates: ChatComposerAttachment[];
}

/** Legacy mode catalog retained only for old fixtures/read compatibility. */
export const chatComposerModeFixture: ChatComposerModeOption[] = [
  { id: 'agent', label: 'Agent', description: 'Plan and execute changes' },
  { id: 'plan', label: 'Plan', description: 'Produce an implementation plan' },
  { id: 'ask', label: 'Ask', description: 'Answer without changing files' },
];

const workspaceComposerFixture: WorkspaceComposerFixture[] = [
  {
    workspacePath: '/mock/workspace',
    workingDirectories: [
      { path: '/mock/workspace', label: 'Workspace root' },
      { path: '/mock/workspace/src', label: 'src' },
      { path: '/mock/workspace/src-tauri', label: 'src-tauri' },
    ],
    attachmentCandidates: [
      attachment('attachment-readme', 'README.md', '/mock/workspace/README.md', 'text/markdown', 8_420),
      attachment('attachment-package', 'package.json', '/mock/workspace/package.json', 'application/json', 2_184),
      attachment('attachment-shell', 'AppShell.tsx', '/mock/workspace/src/app/AppShell.tsx', 'text/typescript', 26_800),
      attachment('attachment-screenshot', 'history-search.png', '/mock/workspace/public/mock/history-search.png', 'image/png', 113_198),
      attachment('attachment-design', 'architecture.md', '/mock/workspace/docs/architecture.md', 'text/markdown', 34_720),
      attachment('attachment-trace', 'session-trace.json', '/mock/workspace/artifacts/session-trace.json', 'application/json', 26_200_000),
    ],
  },
  {
    workspacePath: '/home/user/projects/posix-project',
    workingDirectories: [
      { path: '/home/user/projects/posix-project', label: 'Workspace root' },
      { path: '/home/user/projects/posix-project/docs', label: 'docs' },
    ],
    attachmentCandidates: [
      attachment('attachment-posix-readme', 'README.md', '/home/user/projects/posix-project/README.md', 'text/markdown', 6_144),
    ],
  },
  {
    workspacePath: 'D:\\code\\WindowsProject',
    workingDirectories: [
      { path: 'D:\\code\\WindowsProject', label: 'Workspace root' },
      { path: 'D:\\code\\WindowsProject\\src', label: 'src' },
    ],
    attachmentCandidates: [
      attachment('attachment-windows-readme', 'README.md', 'D:\\code\\WindowsProject\\README.md', 'text/markdown', 5_632),
    ],
  },
];

export function createChatComposerConfigurationFixture(
  workspacePath: string,
  conversationId: string,
  modelCatalog: ChatComposerModelCatalog = createChatComposerModelCatalogFixture(),
): ChatComposerConfiguration {
  const workspace = workspaceComposerFixture.find((item) => item.workspacePath === workspacePath);
  const workingDirectories = workspace?.workingDirectories ?? [{ path: workspacePath, label: 'Workspace root' }];
  const attachmentCandidates = workspace?.attachmentCandidates ?? [];
  return {
    workspacePath,
    conversationId,
    models: modelCatalog.models.map((model) => ({ ...model })),
    // New Auto Work requests have no selectable legacy mode catalog.
    modes: [],
    workingDirectories: workingDirectories.map((directory) => ({ ...directory })),
    attachmentCandidates: attachmentCandidates.map((candidate) => ({ ...candidate })),
    defaultContext: {
      workingDirectory: workingDirectories[0].path,
      modelId: modelCatalog.defaultModelId,
      attachments: [],
    },
  };
}

export function createChatComposerModelCatalogFixture(): ChatComposerModelCatalog {
  return projectProviderModelComposerCatalog(createProviderModelSettingsFixture());
}

export function cloneChatComposerConfiguration(
  configuration: ChatComposerConfiguration,
): ChatComposerConfiguration {
  return {
    ...configuration,
    models: configuration.models.map((model) => ({ ...model })),
    modes: configuration.modes.map((mode) => ({ ...mode })),
    workingDirectories: configuration.workingDirectories.map((directory) => ({ ...directory })),
    attachmentCandidates: configuration.attachmentCandidates.map((candidate) => ({ ...candidate })),
    defaultContext: {
      ...configuration.defaultContext,
      attachments: configuration.defaultContext.attachments.map((attachmentValue) => ({ ...attachmentValue })),
    },
  };
}

export function createComposerUserMessageFixture(
  id: string,
  workspacePath: string,
  conversationId: string,
  content: string,
  createdAt: string,
  sequence: number,
): ChatMessage {
  return {
    id,
    workspacePath,
    conversationId,
    role: 'user',
    content,
    createdAt,
    sequence,
  };
}

export function createStagedClipboardAttachmentFixture(
  id: string,
  workspacePath: string,
  mimeType: string,
  sizeBytes: number,
  fileName?: string,
): ChatComposerAttachment {
  const normalizedMime = mimeType.trim().toLowerCase() || 'image/png';
  const ext = normalizedMime === 'image/jpeg'
    ? 'jpg'
    : normalizedMime === 'image/webp'
      ? 'webp'
      : normalizedMime === 'image/gif'
        ? 'gif'
        : 'png';
  const displayName = fileName?.trim() || `${id}.${ext}`;
  return attachment(
    id,
    displayName,
    `${workspacePath}/.clipboard/${displayName}`,
    normalizedMime,
    Math.max(sizeBytes, 1),
  );
}

function attachment(
  id: string,
  name: string,
  path: string,
  mimeType: string,
  sizeBytes: number,
): ChatComposerAttachment {
  return { id, name, path, mimeType, sizeBytes };
}
