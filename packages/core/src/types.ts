export type ProviderId =
  | 'antigravity'
  | 'claude-code'
  | 'codex'
  | 'cursor'
  | 'gemini-cli'
  | 'copilot-cli'
  | 'chatgpt'
  | 'claude-web';

export type StorageDestinationType = 'github' | 'mongodb' | 'postgres' | 'github+mongodb' | 'github+postgres';

export type MessageRole = 'user' | 'assistant' | 'system' | 'tool';

export interface NormalizedToolCall {
  id?: string;
  name: string;
  status?: string;
  input?: unknown;
  output?: string;
}

export interface NormalizedMessage {
  id: string;
  sessionId: string;
  sequenceIndex: number;
  parentId?: string;
  role: MessageRole;
  content: string;
  thinking?: string;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  toolCalls?: NormalizedToolCall[];
  createdAt: string;
  raw?: Record<string, unknown>;
}

export interface NormalizedArtifact {
  filename: string;
  content: string;
  updatedAt?: string;
}

export interface NormalizedSession {
  /** Globally unique deterministic ID: `${provider}:${deviceId}:${externalId}` */
  id: string;
  externalId: string;
  provider: ProviderId;
  deviceId: string;
  accountLabel: string;
  title: string;
  projectPath?: string;
  gitBranch?: string;
  modelPrimary?: string;
  messageCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  startedAt: string;
  lastMessageAt: string;
  sourceFile: string;
  contentHash: string;
  artifacts?: NormalizedArtifact[];
}

export interface SessionBundle {
  session: NormalizedSession;
  messages: NormalizedMessage[];
}

export interface SessionIndexEntry {
  id: string;
  externalId: string;
  provider: ProviderId;
  deviceId: string;
  accountLabel: string;
  title: string;
  projectPath?: string;
  gitBranch?: string;
  modelPrimary?: string;
  messageCount: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  startedAt: string;
  lastMessageAt: string;
  contentHash: string;
  relativePath: string;
}

export interface FileSyncCursor {
  mtimeMs: number;
  size: number;
  contentHash: string;
  lastSyncedAt: string;
  sessionId: string;
}

export interface SyncState {
  version: 1;
  lastSyncAt?: string;
  files: Record<string, FileSyncCursor>;
  destinations: Record<string, { lastSuccessAt?: string; lastError?: string; syncedCount: number }>;
}

export interface StorageAdapter {
  readonly name: string;
  connect(): Promise<void>;
  upsertSession(session: NormalizedSession): Promise<void>;
  upsertMessages(sessionId: string, messages: NormalizedMessage[]): Promise<void>;
  getLastSyncState(): Promise<Partial<SyncState>>;
  close(): Promise<void>;
}

export interface ProviderDetectionResult {
  provider: ProviderId;
  displayName: string;
  detected: boolean;
  baseDir: string;
  sessionCount: number;
  notes?: string;
}

export interface DiscoveredSessionFile {
  provider: ProviderId;
  externalId: string;
  filePath: string;
  mtimeMs: number;
  size: number;
  projectPath?: string;
  artifactsDir?: string;
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly displayName: string;
  getBaseDir(): string;
  detect(): Promise<ProviderDetectionResult>;
  discover(): Promise<DiscoveredSessionFile[]>;
  parse(file: DiscoveredSessionFile, options: { deviceId: string; accountLabel: string; redact: boolean }): Promise<SessionBundle | null>;
}

export interface ProviderConfig {
  enabled: boolean;
  accountLabel: string;
  customPath?: string;
}

export interface ModelRateConfig {
  inputPer1M: number;
  outputPer1M: number;
  cacheReadPer1M?: number;
}

export interface MemmixConfig {
  version: 1;
  deviceId: string;
  dashboardUrl?: string;
  storage: StorageDestinationType;
  redactSecrets: boolean;
  maxToolOutputBytes: number;
  theme?: 'dark' | 'light';
  modelRates?: Record<string, ModelRateConfig>;
  providers: Partial<Record<ProviderId, ProviderConfig>>;
  github?: {
    repo: string; // e.g. "RaghavOG/memmix-backup"
    branch: string;
  };
  mongodb?: {
    database: string;
    sessionsCollection: string;
    messagesCollection: string;
  };
  postgres?: {
    schema: string;
  };
}
