import * as vscode from 'vscode';
import { TimelineSession } from '../models';

export interface TimelineSource extends vscode.Disposable {
  readonly id: string;
  readonly displayName: string;
  readonly onDidChangeSessions: vscode.Event<void>;
  start(): Promise<void>;
  refresh(): Promise<void>;
  getSessions(): TimelineSession[];
}
