#!/usr/bin/env node
/**
 * 生成整站登录口令条目：label:saltHex:hashHex
 * 用法（从标准输入读口令，避免出现在命令历史/进程参数里）：
 *   printf '%s\n' '你的口令' | node scripts/hash-passcode.mjs owner
 * 把输出整行放入 ~/.config/secrets/project-camera-framework-site.env 的
 * WIKI_AUTH_PASSCODES（多个条目用分号分隔，标签仅用于日志）。
 */
import crypto from 'node:crypto';

const label = String(process.argv[2] || 'owner').trim().replace(/[:;\r\n]/g, '') || 'owner';
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk));
process.stdin.on('end', () => {
  const passcode = Buffer.concat(chunks).toString('utf8').replace(/[\r\n]+$/, '');
  if (!passcode) {
    console.error('需要从标准输入提供口令');
    process.exit(1);
  }
  if (passcode.length > 256) {
    console.error('口令过长（最多 256 字符）');
    process.exit(1);
  }
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(passcode, salt, 32, { N: 16384, r: 8, p: 1 });
  process.stdout.write(`${label}:${salt.toString('hex')}:${hash.toString('hex')}\n`);
});
