// Package tracked runtime paths from the working tree, including local edits.
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const files = [
  'index.js','package.json','package-lock.json','deploy/beta.sh','deploy/sout.service',
  'deploy/production.env.example','deploy/preflight.js','deploy/backup.js','deploy/Caddyfile',
  ...execFileSync('git', ['ls-files', 'src', 'migrations', 'public'], { cwd: root, encoding: 'utf8' })
    .split(/\r?\n/).filter(f => /^(src|public|migrations)\/[\w-]+\.(js|sql|css|html|svg)$/.test(f))
];
const stage = mkdtempSync(join(tmpdir(), 'sout-build-'));
try {
  for (const name of files) {
    const source = join(root, name);
    if (!lstatSync(source).isFile()) throw new Error('Unsupported file in release');
    const destination = join(stage, name);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, readFileSync(source, 'utf8').replaceAll('\r\n', '\n'));
  }
  execFileSync('tar', ['-czf', resolve('sout-beta.tar.gz'), '-C', stage, ...files]);
  console.log('Prepared sout-beta.tar.gz');
} finally { rmSync(stage, { recursive: true, force: true }); }
