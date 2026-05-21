import * as fs from 'fs';
import * as path from 'path';
import { TimelineQuestion, TimelineSession, TranscriptEntry } from '../models';
import { nonEmptyString } from '../utils/text';

interface CodexRecord {
  timestamp?: string;
  type?: string;
  payload?: Record<string, unknown>;
  data?: Record<string, unknown>;
}

interface EntryCandidate {
  role: 'user' | 'assistant' | 'system';
  text: string;
  timestamp?: string;
  line: number;
}

export async function parseCodexTranscript(filePath: string): Promise<TimelineSession | undefined> {
  const raw = await fs.promises.readFile(filePath, 'utf8');
  const stat = await fs.promises.stat(filePath);
  const lines = raw.split(/\r?\n/);

  let externalSessionId = path.basename(filePath, '.jsonl').replace(/^rollout-/, '');
  let startedAt: string | undefined;
  let cwd: string | undefined;
  const eventUsers: EntryCandidate[] = [];
  const fallbackUsers: EntryCandidate[] = [];
  const eventAssistants: EntryCandidate[] = [];
  const fallbackAssistants: EntryCandidate[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      continue;
    }

    let record: CodexRecord;
    try {
      record = JSON.parse(line) as CodexRecord;
    } catch {
      continue;
    }

    const lineNumber = index + 1;
    if (record.timestamp && !startedAt) {
      startedAt = record.timestamp;
    }

    if (record.type === 'session_meta' && record.payload) {
      externalSessionId = nonEmptyString(record.payload.id) ?? externalSessionId;
      cwd = nonEmptyString(record.payload.cwd) ?? cwd;
      startedAt = nonEmptyString(record.payload.timestamp) ?? startedAt;
      continue;
    }

    const payload = record.payload;
    if (!payload) {
      continue;
    }

    if (payload.type === 'user_message') {
      const text = nonEmptyString(payload.message);
      if (text) {
        eventUsers.push({
          role: 'user',
          text,
          timestamp: record.timestamp,
          line: lineNumber
        });
      }
      continue;
    }

    if (payload.type === 'agent_message') {
      const text = nonEmptyString(payload.message);
      if (text) {
        eventAssistants.push({
          role: 'assistant',
          text,
          timestamp: record.timestamp,
          line: lineNumber
        });
      }
      continue;
    }

    if (payload.type === 'message') {
      const role = payload.role === 'assistant' || payload.role === 'user' || payload.role === 'system'
        ? payload.role
        : undefined;
      const text = extractMessageText(payload.content);
      if (!role || !text) {
        continue;
      }

      const candidate: EntryCandidate = {
        role,
        text,
        timestamp: record.timestamp,
        line: lineNumber
      };
      if (role === 'user') {
        fallbackUsers.push(candidate);
      } else if (role === 'assistant') {
        fallbackAssistants.push(candidate);
      }
    }
  }

  const users = eventUsers.length > 0 ? eventUsers : fallbackUsers;
  if (users.length === 0) {
    return undefined;
  }

  const sessionId = `codex:${externalSessionId}`;
  const assistants = eventAssistants.length > 0 ? eventAssistants : fallbackAssistants;
  const questions: TimelineQuestion[] = users.map((entry, index) => ({
    id: `${sessionId}:q:${entry.line}`,
    source: 'codex',
    sessionId,
    sequence: index + 1,
    text: entry.text,
    timestamp: entry.timestamp,
    filePath,
    line: entry.line
  }));

  const questionSequenceByLine = new Map<number, number>();
  for (const question of questions) {
    questionSequenceByLine.set(question.line, question.sequence);
  }

  const entries: TranscriptEntry[] = [...users, ...assistants]
    .sort((a, b) => a.line - b.line)
    .map((entry) => ({
      id: entry.role === 'user'
        ? `${sessionId}:q:${entry.line}`
        : `${sessionId}:entry:${entry.line}`,
      role: entry.role,
      text: entry.text,
      timestamp: entry.timestamp,
      line: entry.line,
      questionSequence: questionSequenceByLine.get(entry.line)
    }));

  return {
    id: sessionId,
    externalId: externalSessionId,
    source: 'codex',
    title: makeSessionTitle(filePath, cwd, startedAt),
    filePath,
    cwd,
    startedAt,
    updatedAt: stat.mtime.toISOString(),
    questions,
    entries
  };
}

export async function parseCopilotTranscript(filePath: string): Promise<TimelineSession | undefined> {
  if (filePath.includes(`${path.sep}GitHub.copilot-chat${path.sep}transcripts${path.sep}`)) {
    return parseCopilotEventTranscript(filePath);
  }
  if (filePath.includes(`${path.sep}chatSessions${path.sep}`)) {
    return parseVscodeChatSession(filePath);
  }
  return undefined;
}

async function parseCopilotEventTranscript(filePath: string): Promise<TimelineSession | undefined> {
  const raw = await fs.promises.readFile(filePath, 'utf8');
  const stat = await fs.promises.stat(filePath);
  const lines = raw.split(/\r?\n/);
  let externalSessionId = path.basename(filePath, '.jsonl');
  let startedAt: string | undefined;
  const users: EntryCandidate[] = [];
  const assistants: EntryCandidate[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      continue;
    }

    let record: CodexRecord;
    try {
      record = JSON.parse(line) as CodexRecord;
    } catch {
      continue;
    }

    const payload = record.data && typeof record.data === 'object'
      ? record.data as Record<string, unknown>
      : record.payload;
    const lineNumber = index + 1;
    startedAt = startedAt ?? record.timestamp;

    if (record.type === 'session.start' && payload) {
      externalSessionId = nonEmptyString(payload.sessionId) ?? externalSessionId;
      startedAt = nonEmptyString(payload.startTime) ?? startedAt;
      continue;
    }

    if (record.type === 'user.message' && payload) {
      const text = nonEmptyString(payload.content);
      if (text) {
        users.push({
          role: 'user',
          text,
          timestamp: record.timestamp,
          line: lineNumber
        });
      }
    } else if (record.type === 'assistant.message' && payload) {
      const text = extractMessageText(payload.content);
      if (text) {
        assistants.push({
          role: 'assistant',
          text,
          timestamp: record.timestamp,
          line: lineNumber
        });
      }
    }
  }

  return makeCopilotSession({
    externalSessionId,
    filePath,
    startedAt,
    updatedAt: stat.mtime.toISOString(),
    users,
    assistants,
    titleHint: await getWorkspaceTitle(filePath)
  });
}

async function parseVscodeChatSession(filePath: string): Promise<TimelineSession | undefined> {
  const raw = await fs.promises.readFile(filePath, 'utf8');
  const stat = await fs.promises.stat(filePath);
  const lines = filePath.endsWith('.jsonl') ? raw.split(/\r?\n/) : [raw];
  let externalSessionId = path.basename(filePath).replace(/\.(jsonl|json)$/i, '');
  let startedAt: string | undefined;
  let customTitle: string | undefined;
  const requests = new Map<string, { request: Record<string, unknown>; line: number }>();

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      continue;
    }

    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }

    const value = record.v;
    const key = Array.isArray(record.k) ? record.k : undefined;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const objectValue = value as Record<string, unknown>;
      externalSessionId = nonEmptyString(objectValue.sessionId) ?? externalSessionId;
      customTitle = nonEmptyString(objectValue.customTitle) ?? customTitle;
      const creationDate = typeof objectValue.creationDate === 'number'
        ? new Date(objectValue.creationDate).toISOString()
        : undefined;
      startedAt = startedAt ?? creationDate;
      if (Array.isArray(objectValue.requests)) {
        collectChatRequests(objectValue.requests, requests, index + 1);
      }
    }

    if (key?.[0] === 'requests' && Array.isArray(value)) {
      collectChatRequests(value, requests, index + 1);
    } else if (key?.[0] === 'requests' && typeof key[1] === 'number' && value && typeof value === 'object') {
      collectChatRequests([value], requests, index + 1, key[1]);
    }
  }

  const ordered = Array.from(requests.values())
    .sort((a, b) => getRequestTimestamp(a.request) - getRequestTimestamp(b.request));
  const users: EntryCandidate[] = [];
  const assistants: EntryCandidate[] = [];
  for (const item of ordered) {
    const text = extractRequestText(item.request);
    if (!text) {
      continue;
    }
    users.push({
      role: 'user',
      text,
      timestamp: getRequestTimestampIso(item.request),
      line: item.line
    });

    const response = extractResponseText(item.request.response);
    if (response) {
      assistants.push({
        role: 'assistant',
        text: response,
        timestamp: getRequestTimestampIso(item.request),
        line: item.line
      });
    }
  }

  return makeCopilotSession({
    externalSessionId,
    filePath,
    startedAt,
    updatedAt: stat.mtime.toISOString(),
    users,
    assistants,
    titleHint: customTitle ?? await getWorkspaceTitle(filePath)
  });
}

function collectChatRequests(
  values: unknown[],
  requests: Map<string, { request: Record<string, unknown>; line: number }>,
  line: number,
  offset = 0
): void {
  values.forEach((value, index) => {
    if (!value || typeof value !== 'object') {
      return;
    }
    const request = value as Record<string, unknown>;
    if (!extractRequestText(request)) {
      return;
    }
    const requestId = nonEmptyString(request.requestId) ?? `${offset + index}`;
    requests.set(requestId, { request, line });
  });
}

function extractRequestText(request: Record<string, unknown>): string | undefined {
  const message = request.message;
  if (!message || typeof message !== 'object') {
    return undefined;
  }
  const record = message as Record<string, unknown>;
  return nonEmptyString(record.text) ?? extractMessageText(record.parts);
}

function extractResponseText(response: unknown): string | undefined {
  if (!Array.isArray(response)) {
    return undefined;
  }
  const chunks = response
    .map((item) => extractMessageText(item))
    .filter((item): item is string => Boolean(item));
  return nonEmptyString(chunks.join('\n\n'));
}

function getRequestTimestamp(request: Record<string, unknown>): number {
  return typeof request.timestamp === 'number' ? request.timestamp : 0;
}

function getRequestTimestampIso(request: Record<string, unknown>): string | undefined {
  const timestamp = getRequestTimestamp(request);
  return timestamp > 0 ? new Date(timestamp).toISOString() : undefined;
}

async function makeCopilotSession(args: {
  externalSessionId: string;
  filePath: string;
  startedAt?: string;
  updatedAt: string;
  users: EntryCandidate[];
  assistants: EntryCandidate[];
  titleHint?: string;
}): Promise<TimelineSession | undefined> {
  if (args.users.length === 0) {
    return undefined;
  }

  const sessionId = `copilot:${args.externalSessionId}`;
  const questions: TimelineQuestion[] = args.users.map((entry, index) => ({
    id: `${sessionId}:q:${entry.line}:${index + 1}`,
    source: 'copilot',
    sessionId,
    sequence: index + 1,
    text: entry.text,
    timestamp: entry.timestamp,
    filePath: args.filePath,
    line: entry.line
  }));

  const userEntries: TranscriptEntry[] = args.users.map((entry, index) => ({
    id: questions[index].id,
    role: 'user',
    text: entry.text,
    timestamp: entry.timestamp,
    line: entry.line,
    questionSequence: index + 1
  }));

  const assistantEntries: TranscriptEntry[] = args.assistants.map((entry, index) => ({
    id: `${sessionId}:entry:${entry.line}:${index}`,
    role: 'assistant',
    text: entry.text,
    timestamp: entry.timestamp,
    line: entry.line
  }));

  const entries: TranscriptEntry[] = [...userEntries, ...assistantEntries]
    .sort((a, b) => a.line - b.line);

  return {
    id: sessionId,
    externalId: args.externalSessionId,
    source: 'copilot',
    title: makeSessionTitle(args.filePath, args.titleHint, args.startedAt),
    filePath: args.filePath,
    cwd: args.titleHint,
    startedAt: args.startedAt,
    updatedAt: args.updatedAt,
    questions,
    entries
  };
}

function extractMessageText(content: unknown): string | undefined {
  if (typeof content === 'string') {
    return nonEmptyString(content);
  }

  if (Array.isArray(content)) {
    const chunks = content
      .map((item) => extractMessageText(item))
      .filter((item): item is string => Boolean(item));
    return nonEmptyString(chunks.join('\n\n'));
  }

  if (content && typeof content === 'object') {
    const record = content as Record<string, unknown>;
    return nonEmptyString(record.text)
      ?? nonEmptyString(record.value)
      ?? nonEmptyString(record.input_text)
      ?? nonEmptyString(record.output_text)
      ?? nonEmptyString(record.message);
  }

  return undefined;
}

async function getWorkspaceTitle(filePath: string): Promise<string | undefined> {
  const parts = filePath.split(path.sep);
  const workspaceIndex = parts.lastIndexOf('workspaceStorage');
  if (workspaceIndex === -1 || workspaceIndex + 1 >= parts.length) {
    return undefined;
  }
  const workspaceJson = path.join(parts.slice(0, workspaceIndex + 2).join(path.sep), 'workspace.json');
  try {
    const raw = await fs.promises.readFile(workspaceJson, 'utf8');
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const folder = nonEmptyString(parsed.folder);
    if (!folder) {
      return undefined;
    }
    const uri = new URL(folder);
    return path.basename(decodeURIComponent(uri.pathname));
  } catch {
    return undefined;
  }
}

function makeSessionTitle(filePath: string, cwd: string | undefined, startedAt: string | undefined): string {
  const fileName = path.basename(filePath, '.jsonl');
  const project = cwd ? path.basename(cwd) : undefined;
  const stamp = startedAt ? formatLocalStamp(startedAt) : fileName.replace(/^rollout-/, '');
  return project ? `${project} · ${stamp}` : stamp;
}

function formatLocalStamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return date.toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}
