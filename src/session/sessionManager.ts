import * as vscode from 'vscode';
import { TimelineMode, TimelineSession } from '../models';
import { TimelineSource } from '../source/timelineSource';
import { TimelineStore } from '../store/timelineStore';

const SELECTED_SESSION_KEY = 'timelineNavigator.selectedSessionId';

export class SessionManager implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly onDidChangeEmitter = new vscode.EventEmitter<void>();
  private sessions = new Map<string, TimelineSession>();
  private currentSessionId: string | undefined;
  private recomputing: Promise<void> | undefined;

  readonly onDidChange = this.onDidChangeEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly store: TimelineStore,
    private readonly sources: TimelineSource[]
  ) {}

  async start(): Promise<void> {
    for (const source of this.sources) {
      this.disposables.push(source.onDidChangeSessions(() => {
        void this.recompute();
      }));
    }

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('timelineNavigator.mode')) {
          void this.recompute();
        }
      }),
      vscode.window.tabGroups.onDidChangeTabs(() => {
        if (this.getMode() === 'currentBeta') {
          void this.recompute();
        }
      }),
      vscode.window.tabGroups.onDidChangeTabGroups(() => {
        if (this.getMode() === 'currentBeta') {
          void this.recompute();
        }
      })
    );

    await Promise.all(this.sources.map((source) => source.start()));
    await this.recompute();
  }

  async refresh(): Promise<void> {
    await Promise.all(this.sources.map((source) => source.refresh()));
    await this.recompute();
  }

  getSessions(): TimelineSession[] {
    return Array.from(this.sessions.values()).sort(compareSessionUpdatedDesc);
  }

  getCurrentSession(): TimelineSession | undefined {
    return this.currentSessionId ? this.sessions.get(this.currentSessionId) : undefined;
  }

  getSession(sessionId: string): TimelineSession | undefined {
    return this.sessions.get(sessionId) ?? this.store.getSession(sessionId);
  }

  async selectSession(sessionId: string): Promise<TimelineSession | undefined> {
    const session = this.sessions.get(sessionId);
    if (!session) {
      return undefined;
    }
    await this.context.globalState.update(SELECTED_SESSION_KEY, sessionId);
    this.currentSessionId = sessionId;
    await this.setMode('manual');
    this.onDidChangeEmitter.fire();
    return session;
  }

  getMode(): TimelineMode {
    return vscode.workspace
      .getConfiguration('timelineNavigator')
      .get<TimelineMode>('mode', 'manual');
  }

  async setMode(mode: TimelineMode): Promise<void> {
    await vscode.workspace
      .getConfiguration('timelineNavigator')
      .update('mode', mode, vscode.ConfigurationTarget.Global);
    await this.recompute();
  }

  getStatus(): string {
    const session = this.getCurrentSession();
    const mode = modeLabel(this.getMode());
    if (!session) {
      return `${mode} · No conversation`;
    }
    return `${mode} · ${session.questions.length} questions · ${session.title}`;
  }

  dispose(): void {
    vscode.Disposable.from(...this.disposables).dispose();
    vscode.Disposable.from(...this.sources).dispose();
    this.onDidChangeEmitter.dispose();
  }

  private async recompute(): Promise<void> {
    if (this.recomputing) {
      await this.recomputing;
      return;
    }

    this.recomputing = this.doRecompute();
    try {
      await this.recomputing;
    } finally {
      this.recomputing = undefined;
    }
  }

  private async doRecompute(): Promise<void> {
    const nextSessions = this.sources.flatMap((source) => source.getSessions());
    nextSessions.sort(compareSessionUpdatedDesc);
    this.sessions = new Map(nextSessions.map((session) => [session.id, session]));
    await this.store.replaceAllSessions(nextSessions);

    const nextCurrent = this.pickCurrentSession(nextSessions);
    const changed = nextCurrent?.id !== this.currentSessionId;
    this.currentSessionId = nextCurrent?.id;
    if (changed || nextSessions.length > 0) {
      this.onDidChangeEmitter.fire();
    }
  }

  private pickCurrentSession(sessions: TimelineSession[]): TimelineSession | undefined {
    if (sessions.length === 0) {
      return undefined;
    }

    const mode = this.getMode();
    if (mode === 'latest') {
      return sessions[0];
    }

    if (mode === 'currentBeta') {
      const inferred = inferActiveSessionId(sessions);
      if (inferred) {
        return this.sessions.get(inferred) ?? sessions.find((session) => session.id === inferred);
      }
      return sessions[0];
    }

    const selectedSessionId = this.context.globalState.get<string>(SELECTED_SESSION_KEY);
    if (selectedSessionId && this.sessions.has(selectedSessionId)) {
      return this.sessions.get(selectedSessionId);
    }

    if (this.currentSessionId && this.sessions.has(this.currentSessionId)) {
      return this.sessions.get(this.currentSessionId);
    }

    return sessions[0];
  }
}

export function compareSessionUpdatedDesc(a: TimelineSession, b: TimelineSession): number {
  return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
}

export function modeLabel(mode: TimelineMode): string {
  switch (mode) {
    case 'manual':
      return 'Manual';
    case 'latest':
      return 'Latest';
    case 'currentBeta':
      return 'Current Beta';
  }
}

function inferActiveSessionId(sessions: TimelineSession[]): string | undefined {
  const candidates = new Set<string>();
  for (const group of vscode.window.tabGroups.all) {
    const tab = group.activeTab;
    if (!tab) {
      continue;
    }
    const uri = getTabUri(tab);
    if (!uri) {
      continue;
    }
    for (const candidate of sessionCandidatesFromUri(uri)) {
      candidates.add(candidate);
    }
  }

  for (const candidate of candidates) {
    const match = sessions.find((session) => {
      return session.id === candidate
        || session.externalId === candidate
        || session.id.endsWith(`:${candidate}`);
    });
    if (match) {
      return match.id;
    }
  }

  return undefined;
}

function getTabUri(tab: vscode.Tab): vscode.Uri | undefined {
  const input = tab.input;
  if (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom) {
    return input.uri;
  }
  return undefined;
}

function sessionCandidatesFromUri(uri: vscode.Uri): string[] {
  const candidates: string[] = [];
  const text = `${uri.path}${uri.query ? `?${uri.query}` : ''}`;

  if (uri.scheme === 'openai-codex') {
    const match = text.match(/\/(?:local|thread)\/([^/?#]+)/);
    if (match) {
      candidates.push(`codex:${decodeURIComponent(match[1])}`, decodeURIComponent(match[1]));
    }
  }

  if (uri.scheme === 'vscode-chat-session') {
    const raw = uri.path.split('/').filter(Boolean).at(-1);
    if (raw) {
      candidates.push(raw);
      const decoded = decodeMaybeBase64(raw);
      if (decoded) {
        candidates.push(`copilot:${decoded}`, decoded);
      }
    }
  }

  const queryCandidate = /(?:conversationId|sessionId|threadId)=([^&#]+)/.exec(uri.query);
  if (queryCandidate) {
    const decoded = decodeURIComponent(queryCandidate[1]);
    candidates.push(decoded, `codex:${decoded}`, `copilot:${decoded}`);
  }

  return candidates;
}

function decodeMaybeBase64(value: string): string | undefined {
  try {
    const decoded = Buffer.from(value, 'base64').toString('utf8').trim();
    return decoded.length > 0 ? decoded : undefined;
  } catch {
    return undefined;
  }
}
