import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const directory = fileURLToPath(new URL('.', import.meta.url));
const idleMs = 600_000;
let worker;
let idle;

function startWorker() {
  // In particular, never pass DEBUG, SSLKEYLOGFILE, Python overrides or host tokens.
  const env = { PATH: '/usr/bin:/bin' };
  for (const name of ['HOME', 'USER', 'TMPDIR', 'LANG', '__CF_USER_TEXT_ENCODING']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const child = spawn('/usr/bin/python3', ['-I', '-B', '-S', 'mail_worker.py'], {
    cwd: directory, env, detached: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  child.lines = createInterface({ input: child.stdout });
  child.stdin.on('error', () => {}); // Failed pipes are handled by the exit/timeout checks.
  child.once('exit', () => { if (worker === child) worker = undefined; });
  return child;
}

export function disconnect() {
  clearTimeout(idle);
  const child = worker;
  worker = undefined;
  if (!child?.pid || child.exitCode !== null) return;
  // The detached process group contains only this worker and its active dialog.
  try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill(); }
}

// The server admits one operation at a time. No credentials pass over this pipe.
export function invoke(operation, args, signal) {
  if (signal?.aborted) return Promise.resolve({ error: '操作已取消。' });
  clearTimeout(idle);
  const child = worker ??= startWorker();
  return new Promise(resolve => {
    const timeout = setTimeout(failed, 75_000);
    function finish(result) {
      clearTimeout(timeout);
      signal?.removeEventListener('abort', failed);
      child.off('error', failed);
      child.off('exit', failed);
      child.lines.off('line', receive);
      if (worker === child) idle = setTimeout(disconnect, idleMs).unref();
      resolve(result);
    }
    function failed() {
      disconnect();
      finish({ error: operation === 'send'
        ? '发信结果待核，请检查发信记录，勿自动重发。'
        : '本机服务已结束，请检查安装或重新连接。' });
    }
    function receive(line) {
      try { finish(JSON.parse(line)); } catch { failed(); }
    }
    child.once('error', failed);
    child.once('exit', failed);
    child.lines.once('line', receive);
    signal?.addEventListener('abort', failed, { once: true });
    child.stdin.write(JSON.stringify({ operation, args }) + '\n');
  });
}
