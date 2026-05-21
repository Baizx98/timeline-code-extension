export type TimelineSourceId = 'codex' | 'copilot';
export type TimelineMode = 'manual' | 'latest' | 'currentBeta';

export interface TimelineQuestion {
  id: string;
  source: TimelineSourceId;
  sessionId: string;
  sequence: number;
  text: string;
  timestamp?: string;
  filePath?: string;
  line: number;
}

export interface TranscriptEntry {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp?: string;
  line: number;
  questionSequence?: number;
}

export interface TimelineSession {
  id: string;
  externalId?: string;
  source: TimelineSourceId;
  title: string;
  filePath: string;
  cwd?: string;
  startedAt?: string;
  updatedAt: string;
  questions: TimelineQuestion[];
  entries: TranscriptEntry[];
}

export interface TimelineIndexFile {
  version: 1;
  updatedAt: string;
  sessions: Record<string, TimelineSession>;
}
