// お試し版を1つの HTML ファイルにまとめる：npm run demo
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (p) => fs.readFileSync(root + p, 'utf8');
const { outputFiles } = await build({
  stdin: { contents: "import './demo/backend.js';\nimport './public/app.js';", resolveDir: root },
  bundle: true, format: 'esm', charset: 'utf8', target: 'es2022', write: false,
});
const swap = (html, from, to) => {
  if (!html.includes(from)) throw new Error(`index.html に ${from} がありません`);
  return html.replace(from, () => to);
};

let html = read('public/index.html');
html = swap(html, '<title>購買業務相談</title>', `<title>購買業務相談 お試し版</title>
  <meta name="claude:search" content="購買・調達の進め方を相談できる業務アプリのお試し版。質問を選ぶか入力すると、架空の社内規程と手順書をもとに、担当・必要書類・期間のステップ表と根拠を返す。ナレッジと案件の登録、編集、CSV 取り込みもできる。購買相談チャット、調達ヘルプデスク。">`);
html = swap(html, 'href="icon.svg"', `href="data:image/svg+xml,${encodeURIComponent(read('public/icon.svg').trim())}"`);
html = swap(html, '<link rel="stylesheet" href="style.css">', `<style>\n${read('public/style.css')}</style>`);
html = swap(html, '<script type="module" src="app.js"></script>', `<script type="module">\n${outputFiles[0].text}</script>`);
const out = `${root}demo/購買業務相談_お試し版.html`;
fs.writeFileSync(out, html);
console.log(`${out}（${Math.round(html.length / 1024)} KB）`);
