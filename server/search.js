// No.58 社内ナレッジ検索の代わりになるローカル検索。
// No.58 と接続するときは、searchKnowledge と同じ形（hits / excluded / registered）を返す処理に差し替える。
import { KNOWLEDGE_TYPES, STEP_FIELDS, titleOf } from '../public/schema.js';

const SYNONYMS = [
  ['saas', 'クラウド', 'サブスク', '継続契約'],
  ['什器', '備品', '家具', '机', 'デスク', '椅子', 'オフィスチェア'],
  ['買い替え', '買替', '入替', '入れ替え', '購入', '発注'],
  ['更新', '継続', '延長'],
  ['決裁', '承認者', '稟議', '決裁者'],
  ['見積', '相見積', '見積書', '見積もり'],
  ['依頼', '申請', '購買依頼書'],
];
const LIMITS = { regulation: 10, procedure: 3, faq: 4, playbook: 3 };

const normalize = (s) => String(s).normalize('NFKC').toLowerCase();

function tokens(src) {
  const s = normalize(src);
  const out = new Set(s.match(/[a-z][a-z0-9]+/g) ?? []);
  for (const run of s.match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]+/gu) ?? []) {
    for (let i = 0; i < run.length - 1; i++) {
      const bi = run.slice(i, i + 2);
      if (!/^\p{sc=Hiragana}+$/u.test(bi)) out.add(bi); // 助詞・活用だけの並びは無視
    }
  }
  return out;
}

function expand(query) {
  const q = normalize(query);
  const extra = SYNONYMS.filter((g) => g.some((w) => q.includes(w))).flat();
  return [q, ...extra].join(' ');
}

const fullText = (d) => [
  d.docName, d.article, d.name, d.question, d.answer, d.body, d.notes,
  ...(d.steps ?? []).flatMap((s) => STEP_FIELDS.map((f) => s[f.key])),
].filter(Boolean).join('\n');
const headText = (d) => [d.docName, d.name, d.question].filter(Boolean).join(' ');

/** 文書名・手順名そのものが相談と重なるか */
export function matchesTitle(doc, query) {
  const q = tokens(expand(query));
  return [...tokens(headText(doc))].some((t) => q.has(t));
}

/** context は規程の検索だけに足す語（利用部門からの相談なら、発注権限の条文を必ず拾うため） */
export function searchKnowledge(docs, query, context = '') {
  const base = tokens(expand(query));
  const withContext = tokens(expand(`${query} ${context}`));
  const indexed = docs.map((doc) => ({ doc, body: tokens(fullText(doc)), head: tokens(headText(doc)) }));
  const df = new Map();
  for (const d of indexed) for (const t of d.body) df.set(t, (df.get(t) ?? 0) + 1);

  const scored = indexed.map(({ doc, body, head }) => {
    let score = 0;
    for (const t of doc.type === 'regulation' ? withContext : base) {
      if (!body.has(t)) continue;
      score += Math.log(1 + docs.length / df.get(t)) * (head.has(t) ? 2 : 1);
    }
    return { doc, score: score / Math.sqrt(1 + body.size / 60) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);

  const top = (type) => scored.find((x) => (x.doc.type === 'regulation') === (type === 'regulation'))?.score ?? 0;
  const relevant = scored.filter((x) => x.score >= top(x.doc.type) * 0.15);
  const active = relevant.filter((x) => x.doc.status !== '廃止');
  const hits = Object.entries(LIMITS).flatMap(([type, n]) => active.filter((x) => x.doc.type === type).slice(0, n));

  const live = docs.filter((d) => d.status !== '廃止');
  return {
    hits: hits.map((x) => x.doc),
    // 廃止された規程は根拠にしないため、回答側には渡さず画面にだけ出す
    excluded: relevant.filter((x) => x.doc.status === '廃止').slice(0, 5).map((x) => x.doc),
    registered: {
      調達規程: live.filter((d) => d.kind === '調達規程').length,
      決裁基準: live.filter((d) => d.kind === '決裁基準').length,
      購買手順書: live.filter((d) => d.type === 'procedure').length,
      社内FAQ: live.filter((d) => d.type === 'faq').length,
      進め方の型: live.filter((d) => d.type === 'playbook').length,
    },
    departments: [...new Set(live.filter((d) => d.type === 'regulation').map((d) => d.department).filter(Boolean))],
  };
}

/** 会話の流れ・案件・相談者の区分を踏まえて検索する */
export function searchFor(docs, { text, history = [], asker, caseInfo }) {
  const query = [...history, text, caseInfo?.category, caseInfo?.item].filter(Boolean).join('\n');
  return searchKnowledge(docs, query, asker.role === '利用部門' ? '利用部門 発注 依頼' : '');
}

const toSource = (d) => ({
  id: d.id, title: titleOf(d.type, d), source: KNOWLEDGE_TYPES[d.type].source, kind: d.kind ?? KNOWLEDGE_TYPES[d.type].label,
  date: d.date, body: d.body ?? d.answer ?? d.notes ?? '', steps: d.steps?.map((s) => s.task),
});
/** 画面に出す資料の一覧 */
export const sourcesOf = (search) => ({ hits: search.hits.map(toSource), excluded: search.excluded.map(toSource) });
