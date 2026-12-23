import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const buildCommitFile = 'resources/edgeone/build-commit.txt';

export function normalizeBuildCommit(value) {
  const hash = value?.trim();
  return /^[0-9a-f]{40}$/i.test(hash ?? '') ? hash.toLowerCase() : null;
}

export function sourceBuildCommit(root) {
  if (existsSync(join(root, '.git'))) {
    const result = spawnSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, encoding: 'utf8' });
    const head = normalizeBuildCommit(result.stdout);
    if (head) return head;
  }
  const metadata = join(root, buildCommitFile);
  return existsSync(metadata) ? normalizeBuildCommit(readFileSync(metadata, 'utf8')) : null;
}
