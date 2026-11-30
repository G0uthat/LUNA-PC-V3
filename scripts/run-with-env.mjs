import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(scriptDir, '..');
const desktopDir = path.join(rootDir, 'desktop');

// Load .env files into process.env before launching desktop scripts (respecting pre-set env vars)
const envCandidates = [
  path.join(desktopDir, '.env.local'),
  path.join(desktopDir, '.env'),
  path.join(rootDir, '.env.local'),
  path.join(rootDir, '.env'),
];

for (const envPath of envCandidates) {
  if (!fs.existsSync(envPath)) continue;
  try {
    const raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
    const parsed = dotenv.parse(raw);
    for (const [key, value] of Object.entries(parsed)) {
      if (process.env[key] === undefined || process.env[key] === '') {
        process.env[key] = value;
      }
    }
  } catch {
    // Ignore unreadable .env files
  }
}

const npmScript = process.argv[2];
if (!npmScript) {
  console.error('Usage: node scripts/run-with-env.mjs <desktop-npm-script>');
  process.exit(1);
}

const child = spawn('npm', ['--prefix', 'desktop', 'run', npmScript], {
  cwd: rootDir,
  env: process.env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});

child.on('error', (err) => {
  console.error(err);
  process.exit(1);
});
