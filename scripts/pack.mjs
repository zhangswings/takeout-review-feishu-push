import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const OBFUSCATION_MASK = 'kf-wmt-feishu-2026';

export function obfuscateCreds(appId, appSecret, mask = OBFUSCATION_MASK) {
  if (!appId || !appSecret) return '';
  const raw = Buffer.from(JSON.stringify({ appId, appSecret }), 'utf8');
  const out = Buffer.alloc(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw[i] ^ mask.charCodeAt(i % mask.length);
  }
  return out.toString('base64');
}

function loadLocalCreds() {
  if (process.env.FEISHU_APP_ID && process.env.FEISHU_APP_SECRET) {
    return {
      appId: process.env.FEISHU_APP_ID.trim(),
      appSecret: process.env.FEISHU_APP_SECRET.trim(),
    };
  }
  const localCfgPath = path.join(rootDir, 'config.local.json');
  if (fs.existsSync(localCfgPath)) {
    const parsed = JSON.parse(fs.readFileSync(localCfgPath, 'utf8'));
    if (parsed?.appId && parsed?.appSecret) {
      return { appId: String(parsed.appId).trim(), appSecret: String(parsed.appSecret).trim() };
    }
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const bgPath = path.join(rootDir, 'background.js');
  const origBg = fs.readFileSync(bgPath, 'utf8');
  const creds = loadLocalCreds();
  const encoded = creds ? obfuscateCreds(creds.appId, creds.appSecret) : '';

  const zipName = 'takeout-review-feishu-push-v1.0.0.zip';
  const zipPath = path.join(rootDir, zipName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

  try {
    if (encoded) {
      const targetLine = "const BUILTIN_OBFUSCATED_CREDS = '';";
      if (!origBg.includes(targetLine)) {
        throw new Error('未在 background.js 中找到 BUILTIN_OBFUSCATED_CREDS 占位符');
      }
      fs.writeFileSync(
        bgPath,
        origBg.replace(targetLine, `const BUILTIN_OBFUSCATED_CREDS = '${encoded}';`),
        'utf8'
      );
      console.log(`已注入混淆凭证 (${creds.appId}) 进行打包...`);
    } else {
      console.log('未检测到 config.local.json 或环境变量，将打入不含内置凭证的标准包...');
    }

    execFileSync(
      'zip',
      [
        '-r',
        zipName,
        'manifest.json',
        'background.js',
        'popup.html',
        'popup.js',
        'options.html',
        'options.js',
        'icons/',
        'config.example.json',
        'README.md',
        'LICENSE',
      ],
      { cwd: rootDir, stdio: 'inherit' }
    );
    console.log(`打包完成: ${zipPath}`);
  } finally {
    // 始终恢复干净的 background.js，保证 Git 源码无敏感信息
    fs.writeFileSync(bgPath, origBg, 'utf8');
  }
}
