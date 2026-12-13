import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, renameSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('本版本需要 macOS 与 Xcode 命令行工具。');
process.chdir(fileURLToPath(new URL('.', import.meta.url)));
process.umask(0o077);
mkdirSync('build', { recursive: true });
execFileSync('/usr/bin/python3', ['-I', '-B', '-c', 'import sys; assert sys.version_info >= (3, 9)']);
const output = 'build/Review-' + process.pid;
execFileSync('/usr/bin/swiftc', ['-O', '-module-cache-path', 'build/modules', 'src/macos/Review.swift', '-o', output],
  { stdio: 'inherit' });
chmodSync(output, 0o700);
renameSync(output, 'build/Review');
console.log('已编译本机确认窗口。');
