import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { TimelineIndexFile, TimelineSession } from '../models';

const STORE_FILE_NAME = 'timeline-index.json';

export class TimelineStore {
  private readonly storePath: string;
  private index: TimelineIndexFile = {
    version: 1,
    updatedAt: new Date(0).toISOString(),
    sessions: {}
  };

  constructor(context: vscode.ExtensionContext) {
    this.storePath = path.join(context.globalStorageUri.fsPath, STORE_FILE_NAME);
  }

  async initialize(): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.storePath), { recursive: true });
    try {
      const raw = await fs.promises.readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as TimelineIndexFile;
      if (parsed.version === 1 && parsed.sessions) {
        this.index = parsed;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('Failed to read AI Timeline index, starting fresh.', error);
      }
    }
  }

  getSession(sessionId: string): TimelineSession | undefined {
    return this.index.sessions[sessionId];
  }

  getSessions(): TimelineSession[] {
    return Object.values(this.index.sessions).sort((a, b) => {
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }

  async upsertSessions(sessions: TimelineSession[]): Promise<void> {
    for (const session of sessions) {
      this.index.sessions[session.id] = session;
    }
    await this.save();
  }

  async replaceSessionsForSource(source: TimelineSession['source'], sessions: TimelineSession[]): Promise<void> {
    for (const [sessionId, session] of Object.entries(this.index.sessions)) {
      if (session.source === source) {
        delete this.index.sessions[sessionId];
      }
    }
    for (const session of sessions) {
      this.index.sessions[session.id] = session;
    }
    await this.save();
  }

  async replaceAllSessions(sessions: TimelineSession[]): Promise<void> {
    this.index.sessions = {};
    for (const session of sessions) {
      this.index.sessions[session.id] = session;
    }
    await this.save();
  }

  async clear(): Promise<void> {
    this.index = {
      version: 1,
      updatedAt: new Date().toISOString(),
      sessions: {}
    };
    await this.save();
  }

  private async save(): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.storePath), { recursive: true });
    this.index.updatedAt = new Date().toISOString();
    const tmpPath = `${this.storePath}.tmp`;
    await fs.promises.writeFile(tmpPath, JSON.stringify(this.index, null, 2), 'utf8');
    await fs.promises.rename(tmpPath, this.storePath);
  }
}
