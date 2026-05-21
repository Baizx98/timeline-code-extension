import { TimelineSourceId } from '../models';

export function sourceLabel(source: TimelineSourceId): string {
  return source === 'codex' ? 'Codex' : 'Copilot';
}
