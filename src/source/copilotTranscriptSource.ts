import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { TimelineSession } from '../models';
import { collectFiles } from '../utils/files';
import { expandHome } from '../utils/path';
import { parseCopilotTranscript } from './transcriptParser';
import { TimelineSource } from './timelineSource';

export class CopilotTranscriptSource implements TimelineSource {
  readonly id = 'copilot';
  readonly displayName = 'Copilot';

  private readonly disposables: vscode.Disposable[] = [];
  private readonly watcherDisposables: vscode.Disposable[] = [];
  private readonly onDidChangeSessionsEmitter = new vscode.EventEmitter<void>();
  private sessions = new Map<string, TimelineSession>();
  private refreshTimer: NodeJS.Timeout | undefined;
  private isRefreshing = false;

  readonly onDidChangeSessions = this.onDidChangeSessionsEmitter.event;

  async start(): Promise<void> {
    await this.refresh();
    this.installWatchers();

    this.disposables.push(vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration('timelineNavigator.copilot')) {
        this.installWatchers();
        await this.refresh();
      }
    }));
  }

  async refresh(): Promise<void> {
    if (this.isRefreshing) {
      this.scheduleRefresh(250);
      return;
    }

    this.isRefreshing = true;
    try {
      const files = await this.findTranscriptFiles();
      const parsed = await Promise.all(files.map(async (file) => {
        try {
          return await parseCopilotTranscript(file);
        } catch (error) {
          console.warn(`Failed to parse Copilot transcript: ${file}`, error);
          return undefined;
        }
      }));

      const bestBySession = new Map<string, TimelineSession>();
      for (const session of parsed.filter((item): item is TimelineSession => Boolean(item))) {
        const existing = bestBySession.get(session.id);
        if (!existing || shouldPreferSession(session, existing)) {
          bestBySession.set(session.id, session);
        }
      }

      const sessions = Array.from(bestBySession.values())
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
      this.sessions = new Map(sessions.map((session) => [session.id, session]));
      this.onDidChangeSessionsEmitter.fire();
    } finally {
      this.isRefreshing = false;
    }
  }

  getSessions(): TimelineSession[] {
    return Array.from(this.sessions.values()).sort((a, b) => {
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }

  dispose(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    vscode.Disposable.from(...this.watcherDisposables).dispose();
    vscode.Disposable.from(...this.disposables).dispose();
    this.onDidChangeSessionsEmitter.dispose();
  }

  private installWatchers(): void {
    while (this.watcherDisposables.length > 0) {
      this.watcherDisposables.pop()?.dispose();
    }

    for (const root of this.getWorkspaceStorageRoots()) {
      if (!fs.existsSync(root)) {
        continue;
      }
      const jsonlWatcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(root, '**/*.jsonl'),
        false,
        false,
        false
      );
      const jsonWatcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(root, '**/*.json'),
        false,
        false,
        false
      );
      for (const watcher of [jsonlWatcher, jsonWatcher]) {
        watcher.onDidCreate(() => this.scheduleRefresh());
        watcher.onDidChange(() => this.scheduleRefresh());
        watcher.onDidDelete(() => this.scheduleRefresh());
        this.watcherDisposables.push(watcher);
      }
    }
  }

  private scheduleRefresh(delayMs = 500): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refresh();
    }, delayMs);
  }

  private async findTranscriptFiles(): Promise<string[]> {
    const files: string[] = [];
    for (const root of this.getWorkspaceStorageRoots()) {
      files.push(...await collectFiles(root, isCopilotTranscriptFile));
    }
    return files;
  }

  private getWorkspaceStorageRoots(): string[] {
    const configured = vscode.workspace
      .getConfiguration('timelineNavigator.copilot')
      .get<string[]>('workspaceStorageDirectories', []);
    const roots = configured.length > 0
      ? configured
      : [getDefaultWorkspaceStorageRoot()];
    return Array.from(new Set(roots.map((root) => path.resolve(expandHome(root)))));
  }
}

function isCopilotTranscriptFile(filePath: string): boolean {
  const normalized = filePath.split(path.sep).join('/');
  return /\/GitHub\.copilot-chat\/transcripts\/[^/]+\.jsonl$/i.test(normalized)
    || /\/chatSessions\/[^/]+\.(jsonl|json)$/i.test(normalized);
}

function shouldPreferSession(candidate: TimelineSession, existing: TimelineSession): boolean {
  if (candidate.questions.length !== existing.questions.length) {
    return candidate.questions.length > existing.questions.length;
  }
  return new Date(candidate.updatedAt).getTime() > new Date(existing.updatedAt).getTime();
}

function getDefaultWorkspaceStorageRoot(): string {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Code', 'User', 'workspaceStorage');
  }
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming'), 'Code', 'User', 'workspaceStorage');
  }
  return path.join(os.homedir(), '.config', 'Code', 'User', 'workspaceStorage');
}
