import * as vscode from 'vscode';
import { TimelineMode, TimelineQuestion, TimelineSession } from '../models';
import { compactHome } from '../utils/path';
import { sourceLabel } from '../utils/sourceLabel';
import { previewText } from '../utils/text';

type TimelineTreeElement = TimelineSessionItem | TimelineQuestion | TimelineMessage;

class TimelineSessionItem {
  constructor(readonly session: TimelineSession, readonly selected: boolean) {}
}

interface TimelineMessage {
  kind: 'message';
  label: string;
  description?: string;
  icon: string;
}

export class TimelineTreeProvider implements vscode.TreeDataProvider<TimelineTreeElement> {
  private readonly onDidChangeTreeDataEmitter = new vscode.EventEmitter<TimelineTreeElement | undefined | null | void>();
  private sessions: TimelineSession[] = [];
  private selectedSessionId: string | undefined;
  private mode: TimelineMode = 'manual';

  readonly onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;

  setState(sessions: TimelineSession[], selectedSessionId: string | undefined, mode: TimelineMode): void {
    this.sessions = sessions;
    this.selectedSessionId = selectedSessionId;
    this.mode = mode;
    this.onDidChangeTreeDataEmitter.fire();
  }

  refresh(): void {
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(element: TimelineTreeElement): vscode.TreeItem {
    if (element instanceof TimelineSessionItem) {
      return this.getSessionTreeItem(element);
    }

    if (isMessage(element)) {
      const item = new vscode.TreeItem(element.label, vscode.TreeItemCollapsibleState.None);
      item.description = element.description;
      item.iconPath = new vscode.ThemeIcon(element.icon);
      return item;
    }

    return this.getQuestionTreeItem(element);
  }

  getChildren(element?: TimelineTreeElement): TimelineTreeElement[] {
    if (!element) {
      if (this.sessions.length === 0) {
        return [{
          kind: 'message',
          label: 'No conversations found',
          description: 'Check Codex/Copilot settings',
          icon: 'info'
        }];
      }
      return this.sessions.map((session) => new TimelineSessionItem(session, session.id === this.selectedSessionId));
    }

    if (element instanceof TimelineSessionItem) {
      if (element.session.questions.length === 0) {
        return [{
          kind: 'message',
          label: 'No user questions found',
          description: sourceLabel(element.session.source),
          icon: 'info'
        }];
      }
      return element.session.questions;
    }

    return [];
  }

  getSessionDescription(): string {
    const selected = this.sessions.find((session) => session.id === this.selectedSessionId);
    const mode = this.mode === 'manual'
      ? 'Manual'
      : this.mode === 'latest'
        ? 'Latest'
        : 'Current Beta';
    if (!selected) {
      return `${mode} · ${this.sessions.length} conversations`;
    }
    return `${mode} · ${sourceLabel(selected.source)} · ${selected.questions.length} questions · ${compactHome(selected.filePath)}`;
  }

  private getSessionTreeItem(element: TimelineSessionItem): vscode.TreeItem {
    const item = new vscode.TreeItem(
      element.session.title,
      element.selected ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed
    );
    item.id = element.session.id;
    item.contextValue = 'timelineSession';
    item.description = [
      element.selected ? 'selected' : undefined,
      sourceLabel(element.session.source),
      `${element.session.questions.length} Q`,
      formatDate(element.session.updatedAt)
    ].filter(Boolean).join(' · ');
    item.tooltip = [
      element.session.title,
      sourceLabel(element.session.source),
      compactHome(element.session.filePath),
      element.session.externalId ? `Session: ${element.session.externalId}` : undefined
    ].filter(Boolean).join('\n');
    item.iconPath = new vscode.ThemeIcon(element.selected ? 'check' : 'comment-discussion');
    item.command = {
      command: 'timelineNavigator.selectSession',
      title: 'Select Conversation',
      arguments: [element.session]
    };
    return item;
  }

  private getQuestionTreeItem(element: TimelineQuestion): vscode.TreeItem {
    const previewLength = vscode.workspace
      .getConfiguration('timelineNavigator')
      .get<number>('questionPreviewLength', 10);
    const item = new vscode.TreeItem(
      `Q${element.sequence}  ${previewText(element.text, previewLength)}`,
      vscode.TreeItemCollapsibleState.None
    );
    item.id = element.id;
    item.contextValue = 'timelineQuestion';
    item.iconPath = new vscode.ThemeIcon('comment');
    item.tooltip = element.text;
    item.description = element.timestamp ? formatTime(element.timestamp) : undefined;
    item.command = {
      command: 'timelineNavigator.revealQuestion',
      title: 'Reveal Question',
      arguments: [element]
    };
    return item;
  }
}

function isMessage(element: TimelineTreeElement): element is TimelineMessage {
  return 'kind' in element && element.kind === 'message';
}

function formatTime(value: string): string | undefined {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatDate(value: string): string | undefined {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return date.toLocaleDateString(undefined, {
    month: '2-digit',
    day: '2-digit'
  });
}
