// お試し版：サーバーの代わりに、/api/ への通信をブラウザの中で処理する。
// 検索・回答・入力チェック・CSV は本体（server/）と同じコードを使う。
import { KNOWLEDGE_TYPES, ROLES, titleOf } from '../public/schema.js';
import { csvToDocs, docKey, docsToCsv } from '../server/csv.js';
import { searchFor, sourcesOf } from '../server/search.js';
import { seed } from '../server/seed.js';
import { simpleAnswer } from '../server/simple.js';
import { InputError, validateCase, validateKnowledge } from '../server/validate.js';

const KEY = 'purchasing-consult-demo';
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const withId = (d) => ({ id: newId(), ...d });
const initial = () => { const s = seed(); return { knowledge: s.knowledge.map(withId), cases: s.cases.map(withId), conversations: [] }; };

let db;
try { db = JSON.parse(localStorage.getItem(KEY)); } catch { /* 保存できない環境では毎回最初から */ }
db ??= initial();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(db)); } catch { /* 同上 */ } };

class NotFound extends Error {}
const find = (name, id) => {
  const x = db[name].find((r) => r.id === id);
  if (!x) throw new NotFound('データが見つかりません。画面を更新してください。');
  return x;
};
const put = (name, rec) => {
  const i = db[name].findIndex((r) => r.id === rec.id);
  if (i < 0) db[name].push(rec); else db[name][i] = rec;
  return rec;
};

function consult({ text, asker, caseId, conversationId }) {
  text = String(text ?? '').trim();
  if (!text) throw new InputError('相談内容を入力してください');
  if (!ROLES.includes(asker?.role)) throw new InputError('相談者の区分を選んでください');
  const conv = conversationId ? find('conversations', conversationId) : null;
  const caseInfo = caseId ? find('cases', caseId) : null;
  const history = conv?.turns.map((t) => t.text) ?? [];
  const search = searchFor(db.knowledge, { text, history, asker, caseInfo });
  const answer = simpleAnswer({ text, history, asker, caseInfo, search });
  const at = new Date().toISOString();
  const turn = { id: newId(), text, asker, caseName: caseInfo?.name ?? '', answer, sources: sourcesOf(search), mode: 'simple', at };
  const conversation = put('conversations', {
    id: conv?.id ?? newId(), title: conv?.title ?? text.replace(/\s+/g, ' ').slice(0, 40),
    caseId: caseId || '', updatedAt: at, turns: [...(conv?.turns ?? []), turn],
  });
  return `${JSON.stringify({ type: 'done', conversation })}\n`;
}

function saveDoc(body, old) {
  const doc = validateKnowledge(old?.type ?? body.type, body);
  if (db.knowledge.some((d) => d.id !== old?.id && docKey(d) === docKey(doc))) {
    throw new InputError(`「${titleOf(doc.type, doc)}」はすでに登録されています。既存の資料を編集してください。`);
  }
  return put('knowledge', { id: old?.id ?? newId(), ...doc });
}

function importCsv(type, csv) {
  let added = 0, updated = 0;
  for (const doc of csvToDocs(type, csv)) {
    const old = db.knowledge.find((d) => docKey(d) === docKey(doc));
    if (old) updated++; else added++;
    put('knowledge', { id: old?.id ?? newId(), ...doc });
  }
  return { added, updated };
}

function handle(method, name, id, body) {
  if (name === 'status') return { mode: 'demo' };
  if (name === 'reset') { db = initial(); return null; }
  if (name === 'consult') return consult(body);
  if (name === 'csv') {
    if (!Object.hasOwn(KNOWLEDGE_TYPES, id)) throw new NotFound('データが見つかりません。');
    return method === 'POST' ? importCsv(id, body.csv) : docsToCsv(id, db.knowledge.filter((d) => d.type === id));
  }
  if (method === 'DELETE') { find(name, id); db[name] = db[name].filter((r) => r.id !== id); return null; }
  if (name === 'conversations' && !id) return [...db.conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (method === 'GET') return id ? find(name, id) : db[name];
  const old = id ? find(name, id) : null;
  return name === 'knowledge' ? saveDoc(body, old) : put('cases', { id: old?.id ?? newId(), ...validateCase(body) });
}

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, opts = {}) => {
  if (typeof url !== 'string' || !url.startsWith('/api/')) return realFetch(url, opts);
  const [name, id] = url.slice(5).split('/');
  const method = opts.method ?? 'GET';
  try {
    const out = handle(method, name, id, opts.body ? JSON.parse(opts.body) : {});
    if (method !== 'GET') save();
    if (out === null) return new Response(null, { status: 204 });
    return typeof out === 'string' ? new Response(out) : Response.json(out);
  } catch (e) {
    if (!(e instanceof InputError || e instanceof NotFound)) throw e;
    return Response.json({ error: e.message }, { status: e instanceof NotFound ? 404 : 400 });
  }
};
