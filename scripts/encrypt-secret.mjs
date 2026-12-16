import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ITERATIONS = 120000;

export function encryptFeishuBundle(appId, appSecret, passphrase) {
  if (!appId || !appSecret || !passphrase) {
    throw new Error('必须提供 appId、appSecret 和 passphrase');
  }
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(passphrase, salt, ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify({ appId, appSecret }), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  // WebCrypto AES-GCM expects ciphertext || authTag
  const ct = Buffer.concat([encrypted, tag]);

  return {
    v: 1,
    alg: 'PBKDF2-SHA256/AES-GCM-256',
    iter: ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const shouldWrite = args.includes('--write');
  const positional = args.filter((a) => a !== '--write');
  const [appId, appSecret, passphrase] = positional;

  if (!appId || !appSecret || !passphrase) {
    console.error('用法: node scripts/encrypt-secret.mjs <appId> <appSecret> <passphrase> [--write]');
    process.exit(1);
  }

  const bundle = encryptFeishuBundle(appId, appSecret, passphrase);
  if (shouldWrite) {
    const bgPath = path.resolve(__dirname, '../background.js');
    const bg = fs.readFileSync(bgPath, 'utf8');
    const re = /const BUILTIN_FEISHU_BUNDLE = \{[\s\S]*?\};/;
    if (!re.test(bg)) {
      throw new Error('未在 background.js 中找到 BUILTIN_FEISHU_BUNDLE');
    }
    const replacement = `const BUILTIN_FEISHU_BUNDLE = ${JSON.stringify(bundle, null, 2)};`;
    fs.writeFileSync(bgPath, bg.replace(re, replacement), 'utf8');
    console.log('已将加密后的 BUILTIN_FEISHU_BUNDLE 写入 background.js');
  } else {
    console.log(JSON.stringify(bundle, null, 2));
  }
}
