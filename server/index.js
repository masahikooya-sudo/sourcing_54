import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const envFile = fileURLToPath(new URL('../.env', import.meta.url));
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
if (process.env.ANTHROPIC_API_KEY === '') delete process.env.ANTHROPIC_API_KEY;

// .env を読んだあとに読み込む（モデル名などを環境変数から取るため）
const { createApp } = await import('./app.js');
const { hasCredentials } = await import('./claude.js');
const { Store } = await import('./store.js');

const dir = process.env.DATA_DIR || fileURLToPath(new URL('../data', import.meta.url));
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
createApp(new Store(dir)).listen(port, host, (err) => {
  if (err) throw err;
  console.log(`購買業務相談エージェント: http://${host}:${port}（${hasCredentials() ? 'Claude に接続' : '簡易モード：API キー未設定'}）`);
});
