import * as os from 'os';
import * as path from 'path';

export function expandHome(input: string): string {
  if (input === '~') {
    return os.homedir();
  }
  if (input.startsWith(`~${path.sep}`) || input.startsWith('~/')) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input.replace(/\$\{env:([^}]+)\}/g, (_, name: string) => process.env[name] ?? '');
}

export function compactHome(input: string): string {
  const home = os.homedir();
  if (input === home) {
    return '~';
  }
  if (input.startsWith(`${home}${path.sep}`)) {
    return `~${path.sep}${input.slice(home.length + 1)}`;
  }
  return input;
}
