import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { KNOWLEDGE_TYPES, ROLES, titleOf } from '../public/schema.js';
import { AgentError, askClaude, hasCredentials } from './claude.js';
import { csvToDocs, docKey, docsToCsv } from './csv.js';
import { buildUserMessage } from './prompt.js';
import { searchKnowledge } from './search.js';
import { simpleAnswer } from './simple.js';
import { InputError, validateCase, validateKnowledge } from './validate.js';

const MAX_TEXT = 4000;
const short = (v) => String(v ?? '').trim().slice(0, 100);
const toSource = (d) => ({
  id: d.id, title: titleOf(d.type, d), source: KNOWLEDGE_TYPES[d.type].source, kind: d.kind ?? KNOWLEDGE_TYPES[d.type].label,
  date: d.date, body: d.body ?? d.answer ?? d.notes ?? '', steps: d.steps?.map((s) => s.task),
});

/** ask を渡さなければ、認証情報の有無で Claude と簡易モードを切り替える */
export function createApp(store, { ask = hasCredentials() ? askClaude : null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });
  app.use(express.json({ limit: '10mb' }));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));

  const notFound = (res) => res.status(404).json({ error: 'データが見つかりません。画面を更新してください。' });

  app.get('/api/status', (_req, res) => {
    res.json({
      mode: ask ? 'ai' : 'simple',
      hasSamples: [...store.list('knowledge'), ...store.list('cases')].some((x) => x.sample),
    });
  });
  app.delete('/api/samples', (_req, res) => { store.removeSamples(); res.sendStatus(204); });

  // ナレッジ
  const assertUnique = (doc, selfId) => {
    if (store.list('knowledge').some((d) => d.id !== selfId && docKey(d) === docKey(doc))) {
      throw new InputError(`「${titleOf(doc.type, doc)}」はすでに登録されています。既存の資料を編集してください。`);
    }
  };
  app.get('/api/knowledge', (_req, res) => res.json(store.list('knowledge')));
  app.post('/api/knowledge', (req, res) => {
    const doc = validateKnowledge(req.body?.type, req.body);
    assertUnique(doc);
    res.status(201).json(store.add('knowledge', doc));
  });
  app.put('/api/knowledge/:id', (req, res) => {
    const old = store.get('knowledge', req.params.id);
    if (!old) return notFound(res);
    const doc = validateKnowledge(old.type, req.body);
    assertUnique(doc, old.id);
    res.json(store.replace('knowledge', old.id, doc));
  });
  app.delete('/api/knowledge/:id', (req, res) => (store.remove('knowledge', req.params.id) ? res.sendStatus(204) : notFound(res)));
  app.param('type', (_req, res, next, type) => (Object.hasOwn(KNOWLEDGE_TYPES, type) ? next() : notFound(res)));
  app.get('/api/csv/:type', (req, res) => {
    const { type } = req.params;
    res.attachment(`${type}.csv`).type('text/csv').send(docsToCsv(type, store.list('knowledge').filter((d) => d.type === type)));
  });
  app.post('/api/csv/:type', (req, res) => {
    if (typeof req.body?.csv !== 'string') throw new InputError('CSV を読み取れませんでした');
    res.json(store.importDocs(csvToDocs(req.params.type, req.body.csv)));
  });

  // 案件
  app.get('/api/cases', (_req, res) => res.json(store.list('cases')));
  app.post('/api/cases', (req, res) => res.status(201).json(store.add('cases', validateCase(req.body))));
  app.put('/api/cases/:id', (req, res) => {
    const c = validateCase(req.body);
    const saved = store.replace('cases', req.params.id, c);
    return saved ? res.json(saved) : notFound(res);
  });
  app.delete('/api/cases/:id', (req, res) => (store.remove('cases', req.params.id) ? res.sendStatus(204) : notFound(res)));

  // 相談
  const view = (c) => ({ ...c, turns: c.turns.map(({ prompt, ...t }) => t) });
  app.get('/api/conversations', (_req, res) => {
    res.json(store.list('conversations')
      .map(({ id, title, updatedAt }) => ({ id, title, updatedAt }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
  });
  app.get('/api/conversations/:id', (req, res) => {
    const c = store.get('conversations', req.params.id);
    return c ? res.json(view(c)) : notFound(res);
  });
  app.delete('/api/conversations/:id', (req, res) => (store.remove('conversations', req.params.id) ? res.sendStatus(204) : notFound(res)));

  app.post('/api/consult', async (req, res) => {
    const text = String(req.body?.text ?? '').trim();
    if (!text) throw new InputError('相談内容を入力してください');
    if (text.length > MAX_TEXT) throw new InputError(`相談内容は${MAX_TEXT}文字以内で入力してください`);
    const role = req.body.asker?.role;
    if (!ROLES.includes(role)) throw new InputError('相談者の区分を選んでください');
    const asker = { name: short(req.body.asker.name), department: short(req.body.asker.department), role };
    const { conversationId, caseId } = req.body;
    const conv = conversationId ? store.get('conversations', conversationId) : null;
    if (conversationId && !conv) return notFound(res);
    const caseInfo = caseId ? store.get('cases', caseId) : null;
    if (caseId && !caseInfo) return notFound(res);

    const turns = conv?.turns ?? [];
    const history = turns.map((t) => t.text);
    const search = searchKnowledge(store.list('knowledge'), [...history, text, caseInfo?.category, caseInfo?.item].filter(Boolean).join('\n'), role === '利用部門' ? '利用部門 発注 依頼' : '');
    const prompt = buildUserMessage({ text, asker, caseInfo, search });

    // 1行に1つの JSON を流す
    res.set({ 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    const send = (o) => { if (!res.destroyed) res.write(`${JSON.stringify(o)}\n`); };
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const sources = { hits: search.hits.map(toSource), excluded: search.excluded.map(toSource) };
    send({ type: 'sources', sources });

    try {
      let answer;
      if (ask) {
        const messages = turns.flatMap((t) => [{ role: 'user', content: t.prompt }, { role: 'assistant', content: t.answer }]);
        messages.push({ role: 'user', content: prompt });
        answer = await ask({ messages, signal: abort.signal, onText: (delta) => send({ type: 'delta', text: delta }) });
        if (!answer.trim()) throw new AgentError('回答が空でした。もう一度お試しください。');
      } else {
        answer = simpleAnswer({ text, history, asker, caseInfo, search });
        send({ type: 'delta', text: answer });
      }
      if (abort.signal.aborted) return;
      const turn = { id: randomUUID(), text, asker, caseName: caseInfo?.name ?? '', prompt, answer, sources, mode: ask ? 'ai' : 'simple', at: new Date().toISOString() };
      const updatedAt = turn.at;
      // 回答待ちの間に会話が更新・削除されている場合があるので、取り直して追記する
      const latest = conv && store.get('conversations', conv.id);
      if (conv && !latest) throw new AgentError('回答の作成中に、この相談が削除されました。');
      const saved = latest
        ? store.replace('conversations', latest.id, { ...latest, caseId: caseId || '', updatedAt, turns: [...latest.turns, turn] })
        : store.add('conversations', { title: text.replace(/\s+/g, ' ').slice(0, 40), caseId: caseId || '', updatedAt, turns: [turn] });
      send({ type: 'done', conversation: view(saved) });
    } catch (e) {
      if (abort.signal.aborted) return;
      if (!(e instanceof AgentError)) console.error(e);
      send({ type: 'error', error: e instanceof AgentError ? e.message : '回答の作成中に問題が起きました。もう一度お試しください。' });
    } finally {
      res.end();
    }
  });

  app.use('/api', (_req, res) => notFound(res));
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof InputError) return res.status(400).json({ error: err.message });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'データが大きすぎます（10MB まで）' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: '送信内容を読み取れませんでした' });
    console.error(err);
    res.status(500).json({ error: 'サーバーで問題が起きました。ログを確認してください。' });
  });
  return app;
}
