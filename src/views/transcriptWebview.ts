import * as vscode from 'vscode';
import { TimelineQuestion, TimelineSession, TranscriptEntry } from '../models';
import { escapeHtml, nonce } from '../utils/html';
import { compactHome } from '../utils/path';

export class TranscriptWebview {
  private panel: vscode.WebviewPanel | undefined;

  constructor(private readonly extensionUri: vscode.Uri) {}

  showSession(session: TimelineSession): void {
    this.ensurePanel(session);
    this.update(session);
  }

  revealQuestion(session: TimelineSession, question: TimelineQuestion): void {
    this.ensurePanel(session);
    this.update(session, question.id);
    this.panel?.webview.postMessage({
      type: 'reveal',
      id: question.id
    });
  }

  dispose(): void {
    this.panel?.dispose();
  }

  private ensurePanel(session: TimelineSession): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
      this.panel.title = `Timeline: ${session.title}`;
      return;
    }

    this.panel = vscode.window.createWebviewPanel(
      'timelineNavigator.transcript',
      `Timeline: ${session.title}`,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [this.extensionUri]
      }
    );
    this.panel.onDidDispose(() => {
      this.panel = undefined;
    });
  }

  private update(session: TimelineSession, targetId?: string): void {
    if (!this.panel) {
      return;
    }
    this.panel.webview.html = renderTranscript(session, targetId);
  }
}

function renderTranscript(session: TimelineSession, targetId?: string): string {
  const cspNonce = nonce();
  const entries = session.entries.length > 0
    ? session.entries.map((entry) => renderEntry(entry)).join('\n')
    : '<p class="empty">No readable transcript entries were found.</p>';
  const title = escapeHtml(session.title);
  const subtitle = escapeHtml(`${compactHome(session.filePath)}${session.cwd ? ` · ${session.cwd}` : ''}`);
  const target = JSON.stringify(targetId ?? '');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${cspNonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title}</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: var(--vscode-editor-background);
      --fg: var(--vscode-editor-foreground);
      --muted: var(--vscode-descriptionForeground);
      --border: var(--vscode-panel-border);
      --user: var(--vscode-textLink-foreground);
      --assistant: var(--vscode-charts-green);
      --highlight: color-mix(in srgb, var(--vscode-editor-findMatchHighlightBackground) 55%, transparent);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--fg);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.5;
    }
    header {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 14px 18px 12px;
      border-bottom: 1px solid var(--border);
      background: var(--bg);
    }
    h1 {
      margin: 0 0 4px;
      font-size: 16px;
      font-weight: 600;
      letter-spacing: 0;
    }
    .subtitle {
      color: var(--muted);
      font-size: 12px;
      overflow-wrap: anywhere;
    }
    main {
      max-width: 980px;
      padding: 14px 18px 48px;
    }
    article {
      border-left: 3px solid var(--border);
      padding: 8px 0 10px 14px;
      margin: 0 0 10px;
    }
    article.user { border-left-color: var(--user); }
    article.assistant { border-left-color: var(--assistant); }
    article.highlight {
      background: var(--highlight);
      outline: 1px solid var(--vscode-editor-findMatchBorder);
    }
    .meta {
      color: var(--muted);
      font-size: 12px;
      margin-bottom: 5px;
      user-select: none;
    }
    pre {
      margin: 0;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      font-family: var(--vscode-font-family);
    }
    .empty {
      color: var(--muted);
    }
  </style>
</head>
<body>
  <header>
    <h1>${title}</h1>
    <div class="subtitle">${subtitle}</div>
  </header>
  <main>${entries}</main>
  <script nonce="${cspNonce}">
    const initialTarget = ${target};
    function reveal(id) {
      if (!id) return;
      document.querySelectorAll('.highlight').forEach((node) => node.classList.remove('highlight'));
      const target = document.getElementById(id);
      if (!target) return;
      target.classList.add('highlight');
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
    }
    window.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'reveal') {
        reveal(event.data.id);
      }
    });
    requestAnimationFrame(() => reveal(initialTarget));
  </script>
</body>
</html>`;
}

function renderEntry(entry: TranscriptEntry): string {
  const roleLabel = entry.role === 'user'
    ? `Q${entry.questionSequence ?? ''}`.trim()
    : 'Assistant';
  const timestamp = entry.timestamp ? ` · ${formatTime(entry.timestamp)}` : '';
  const line = ` · line ${entry.line}`;
  const className = entry.role === 'user' ? 'user' : entry.role === 'assistant' ? 'assistant' : 'system';
  return `<article id="${escapeHtml(entry.id)}" class="${className}">
  <div class="meta">${escapeHtml(roleLabel)}${escapeHtml(timestamp)}${escapeHtml(line)}</div>
  <pre>${escapeHtml(entry.text)}</pre>
</article>`;
}

function formatTime(value: string): string {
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
