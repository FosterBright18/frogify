import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const npmCmd = isWin ? 'npm.cmd' : 'npm';

const server = spawn(process.execPath, ['server/index.mjs'], {
  stdio: 'inherit',
  env: { ...process.env },
});

const vite = spawn(npmCmd, ['run', 'dev'], {
  stdio: 'inherit',
  env: { ...process.env },
  shell: isWin,
});

function shutdown() {
  if (!server.killed) server.kill();
  if (!vite.killed) vite.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
server.on('exit', (code) => {
  if (code && code !== 0) {
    console.error(`Backend server exited with code ${code}`);
  }
});
vite.on('exit', (code) => {
  if (!server.killed) server.kill();
  process.exit(code ?? 0);
});
