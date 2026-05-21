import * as vscode from 'vscode';
import { TimelineMode, TimelineQuestion, TimelineSession } from './models';
import { SessionManager, modeLabel } from './session/sessionManager';
import { CodexTranscriptSource } from './source/codexTranscriptSource';
import { CopilotTranscriptSource } from './source/copilotTranscriptSource';
import { TimelineStore } from './store/timelineStore';
import { sourceLabel } from './utils/sourceLabel';
import { TimelineTreeProvider } from './views/timelineTreeProvider';
import { TranscriptWebview } from './views/transcriptWebview';

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  await vscode.commands.executeCommand('setContext', 'timelineNavigator:enabled', true);

  const store = new TimelineStore(context);
  await store.initialize();

  const manager = new SessionManager(context, store, [
    new CodexTranscriptSource(),
    new CopilotTranscriptSource()
  ]);
  const treeProvider = new TimelineTreeProvider();
  const transcriptWebview = new TranscriptWebview(context.extensionUri);
  const treeView = vscode.window.createTreeView('timelineNavigator.timeline', {
    treeDataProvider: treeProvider,
    showCollapseAll: true
  });

  const syncTree = (): void => {
    const sessions = manager.getSessions();
    const current = manager.getCurrentSession();
    treeProvider.setState(sessions, current?.id, manager.getMode());
    treeView.description = current
      ? `${sessions.length} conversations · ${current.questions.length} Q`
      : `${sessions.length} conversations`;
    treeView.message = sessions.length > 0
      ? manager.getStatus()
      : 'No local Codex or Copilot conversations were found yet.';
  };

  context.subscriptions.push(
    manager,
    transcriptWebview,
    treeView,
    manager.onDidChange(syncTree),
    vscode.commands.registerCommand('timelineNavigator.refresh', async () => {
      await withProgress('Refreshing AI chat timeline...', async () => {
        await manager.refresh();
      });
    }),
    vscode.commands.registerCommand('timelineNavigator.pickSession', async () => {
      await manager.refresh();
      const picked = await pickSession(manager.getSessions());
      if (!picked) {
        return;
      }
      await manager.selectSession(picked.id);
    }),
    vscode.commands.registerCommand('timelineNavigator.pickCodexSession', async () => {
      await vscode.commands.executeCommand('timelineNavigator.pickSession');
    }),
    vscode.commands.registerCommand('timelineNavigator.selectSession', async (session?: TimelineSession) => {
      if (!session) {
        return;
      }
      await manager.selectSession(session.id);
    }),
    vscode.commands.registerCommand('timelineNavigator.setModeManual', async () => {
      await manager.setMode('manual');
      showModeMessage(manager.getMode(), manager.getCurrentSession());
    }),
    vscode.commands.registerCommand('timelineNavigator.setModeLatest', async () => {
      await manager.setMode('latest');
      showModeMessage(manager.getMode(), manager.getCurrentSession());
    }),
    vscode.commands.registerCommand('timelineNavigator.setModeCurrentBeta', async () => {
      await manager.setMode('currentBeta');
      showModeMessage(manager.getMode(), manager.getCurrentSession());
    }),
    vscode.commands.registerCommand('timelineNavigator.followLatestCodexSession', async () => {
      await manager.setMode('latest');
      showModeMessage(manager.getMode(), manager.getCurrentSession());
    }),
    vscode.commands.registerCommand('timelineNavigator.openTranscript', () => {
      const session = manager.getCurrentSession();
      if (!session) {
        vscode.window.showInformationMessage('No conversation is selected yet.');
        return;
      }
      transcriptWebview.showSession(session);
    }),
    vscode.commands.registerCommand('timelineNavigator.revealQuestion', (question?: TimelineQuestion) => {
      const target = question ?? manager.getCurrentSession()?.questions[0];
      if (!target) {
        vscode.window.showInformationMessage('No question is available to reveal.');
        return;
      }

      const session = manager.getSession(target.sessionId);
      if (!session) {
        vscode.window.showWarningMessage('The transcript for this question is no longer available.');
        return;
      }
      transcriptWebview.revealQuestion(session, target);
    }),
    vscode.commands.registerCommand('timelineNavigator.clearLocalIndex', async () => {
      await store.clear();
      await manager.refresh();
      vscode.window.showInformationMessage('AI Timeline local index was cleared and rebuilt.');
    })
  );

  await manager.start();
  syncTree();
}

export function deactivate(): void {
  // VS Code disposes registered subscriptions for us.
}

async function pickSession(sessions: TimelineSession[]): Promise<TimelineSession | undefined> {
  if (sessions.length === 0) {
    vscode.window.showInformationMessage('No local Codex or Copilot conversations were found.');
    return undefined;
  }

  const items = sessions.map((session) => ({
    label: session.title,
    description: `${sourceLabel(session.source)} · ${session.questions.length} questions`,
    detail: session.cwd ? `${session.cwd} · ${session.filePath}` : session.filePath,
    session
  }));

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Select AI Conversation',
    placeHolder: 'Choose the conversation shown in the AI Timeline'
  });

  return picked?.session;
}

function showModeMessage(mode: TimelineMode, session: TimelineSession | undefined): void {
  const suffix = session ? `: ${session.title}` : '';
  vscode.window.showInformationMessage(`AI Timeline mode: ${modeLabel(mode)}${suffix}`);
}

async function withProgress<T>(title: string, task: () => Promise<T>): Promise<T> {
  return vscode.window.withProgress({
    location: vscode.ProgressLocation.Window,
    title
  }, task);
}
