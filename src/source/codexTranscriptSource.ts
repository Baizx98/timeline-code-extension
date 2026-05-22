import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { TimelineSession } from '../models';
import { collectFiles } from '../utils/files';
import { expandHome } from '../utils/path';
import { parseCodexTranscript } from './transcriptParser';
import { TimelineSource } from './timelineSource';

export class CodexTranscriptSource implements TimelineSource {
  readonly id = 'codex';
  readonly displayName = 'Codex';

  private readonly disposables: vscode.Disposable[] = [];
  private readonly watcherDisposables: vscode.Disposable[] = [];
  private readonly onDidChangeSessionsEmitter = new vscode.EventEmitter<void>();
  private sessions = new Map<string, TimelineSession>();
  private refreshTimer: NodeJS.Timeout | undefined;
  private isRefreshing = false;

  readonly onDidChangeSessions = this.onDidChangeSessionsEmitter.event;

  constructor() {}

  async start(): Promise<void> {
    await this.refresh();
    this.installWatchers();

    this.disposables.push(vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (event.affectsConfiguration('timelineNavigator.codex')) {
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
          return await parseCodexTranscript(file);
        } catch (error) {
          console.warn(`Failed to parse Codex transcript: ${file}`, error);
          return undefined;
        }
      }));

      const sessions = parsed
        .filter((session): session is TimelineSession => Boolean(session))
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

    const roots = this.getTranscriptRoots();
    for (const root of roots) {
      if (!fs.existsSync(root)) {
        continue;
      }
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(root, '**/*.jsonl'),
        false,
        false,
        false
      );
      watcher.onDidCreate(() => this.scheduleRefresh());
      watcher.onDidChange(() => this.scheduleRefresh());
      watcher.onDidDelete(() => this.scheduleRefresh());
      this.watcherDisposables.push(watcher);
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
    const roots = this.getTranscriptRoots();
    const allFiles: string[] = [];
    for (const root of roots) {
      const files = await collectFiles(root, (file) => file.endsWith('.jsonl'));
      allFiles.push(...files);
    }
    return allFiles;
  }

  private getTranscriptRoots(): string[] {
    const config = vscode.workspace.getConfiguration('timelineNavigator.codex');
    const includeArchived = config.get<boolean>('includeArchivedSessions', true);
    const roots = [
      this.resolveCodexPath(config, 'sessionsDirectory', 'sessions'),
    ];
    if (includeArchived) {
      roots.push(this.resolveCodexPath(config, 'archivedSessionsDirectory', 'archived_sessions'));
    }
    return Array.from(new Set(roots));
  }

  private resolveCodexPath(
    config: vscode.WorkspaceConfiguration,
    settingName: 'sessionsDirectory' | 'archivedSessionsDirectory',
    fallbackSegment: string
  ): string {
    const configuredValue = config.inspect<string>(settingName);
    const explicitValue = configuredValue?.workspaceFolderValue
      ?? configuredValue?.workspaceValue
      ?? configuredValue?.globalValue;

    if (explicitValue) {
      return path.resolve(expandHome(explicitValue));
    }

    const codexHome = expandHome(process.env.CODEX_HOME?.trim() || '~/.codex');
    return path.resolve(path.join(codexHome, fallbackSegment));
  }
}
