# AI Chat Timeline

AI Chat Timeline is a local VS Code extension that builds a timeline of user questions from local Codex and Copilot Chat transcripts.

## Current Behavior

- Adds an **AI Timeline** activity bar container with a **Timeline** view.
- Lists all detected local conversations from Codex and Copilot Chat.
- Reads Codex transcripts from `${CODEX_HOME:-~/.codex}/sessions/**/*.jsonl` and, optionally, `${CODEX_HOME:-~/.codex}/archived_sessions/**/*.jsonl`.
- Reads Copilot Chat transcripts from VS Code `workspaceStorage` folders, including `chatSessions` and `GitHub.copilot-chat/transcripts`.
- Shows user questions as `Q1`, `Q2`, `Q3`, with the first 10 characters of each question.
- Shows the complete question text in the hover tooltip.
- Watches local transcript files and refreshes when new conversations or turns are written.
- Lets you manually select which conversation's timeline is shown.
- Supports three modes: manual selection, follow latest conversation, and try to follow the current VS Code chat tab.
- Opens a read-only transcript webview and scrolls to the clicked question.
- Stores its timeline index only under the extension's local VS Code global storage directory.

## Important Scope Notes

VS Code does not allow one extension to inject UI into another extension's webview or control that webview's DOM. Because of that, this extension does not directly embed itself inside Copilot Chat or Codex panels and does not force those panels to scroll.

The reliable navigation path is:

1. Show the question timeline in a VS Code view.
2. Click a question.
3. Open or focus the extension's own read-only transcript viewer.
4. Scroll to the matching user question.

You can drag the **AI Timeline** view into VS Code's Secondary Sidebar to place it visually on the right side of the chat panel.

## Modes

- **Manual Selection**: default mode. Pick a conversation and keep showing it while the list refreshes.
- **Follow Latest Conversation**: automatically switches to the most recently changed transcript.
- **Try Follow Current Window (Beta)**: tries to infer the active chat session from VS Code tab URIs, then falls back to the latest conversation. This is best-effort because Copilot Chat and Codex do not expose a public active-session API.

## Commands

- `AI Timeline: Refresh Timeline`
- `AI Timeline: Select Conversation`
- `AI Timeline: Mode: Manual Selection`
- `AI Timeline: Mode: Follow Latest Conversation`
- `AI Timeline: Mode: Try Follow Current Window (Beta)`
- `AI Timeline: Open Current Transcript`
- `AI Timeline: Clear Local Timeline Index`

## Settings

- `timelineNavigator.mode`
- `timelineNavigator.codex.sessionsDirectory`
- `timelineNavigator.codex.includeArchivedSessions`
- `timelineNavigator.codex.archivedSessionsDirectory`

If you do not set the Codex directory settings explicitly, the extension reads `CODEX_HOME` first and falls back to `~/.codex`.
- `timelineNavigator.copilot.workspaceStorageDirectories`
- `timelineNavigator.questionPreviewLength`

## Development

```bash
npm install
npm run compile
```

Then open this folder in VS Code and run the extension host from the debugger.
