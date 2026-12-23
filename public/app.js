import { renderMarkdown, sectionOf } from './markdown.js';
import { CASE_FIELDS, HANDOFF_AGENTS, KNOWLEDGE_TYPES, ROLES, STEP_FIELDS, titleOf } from './schema.js';

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const dialog = $('#dialog');

/** 要素を作る。文字列は必ずテキストとして入る */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  } catch {
    throw new Error('サーバーに接続できません。起動しているか確認してください。');
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || '処理に失敗しました');
  return data;
}

let toastTimer;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 4000);
}
const guard = (fn) => async (...args) => { try { await fn(...args); } catch (e) { toast(e.message); } };

async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('コピーできませんでした。文章を選択してコピーしてください。'); }
}

function confirmDialog(message, action, onOk) {
  dialog.replaceChildren(h('div', {},
    h('p', { class: 'confirm' }, message),
    h('div', { class: 'actions' },
      h('button', { class: 'quiet', onclick: () => dialog.close() }, 'キャンセル'),
      h('button', { class: 'danger', type: 'button', onclick: guard(async () => { await onOk(); dialog.close(); }) }, action))));
  dialog.showModal();
}

let demo = false; // ブラウザだけで動くお試し版か

async function loadStatus() {
  const s = await api('/api/status');
  demo = s.mode === 'demo';
  const mode = $('#mode');
  mode.textContent = s.mode === 'ai' ? 'AI回答' : '簡易モード';
  mode.className = `mode ${s.mode}`;
  mode.title = s.mode === 'ai' ? 'Claude が回答を作成します' : 'Claude に未接続のため、登録済みの資料から定型で回答します';
  const notice = $('#notice');
  if (demo) {
    mode.textContent = 'お試し版';
    mode.className = 'mode simple';
    mode.title = 'AI を使わず、登録済みの資料から定型で回答します';
    notice.replaceChildren(
      h('span', {}, '架空の規程による定型回答です（AI は使っていません）。入力内容は、このブラウザの中だけに保存されます。'),
      h('button', { class: 'link', onclick: () => confirmDialog('相談の履歴と、登録・変更した資料や案件を消して、最初の状態に戻します。', '最初の状態に戻す', async () => {
        await api('/api/reset', { method: 'POST' });
        location.hash = '#home';
        await afterChange('最初の状態に戻しました');
      }) }, '最初の状態に戻す'));
    notice.hidden = false;
    return;
  }
  notice.hidden = !s.hasSamples;
  notice.replaceChildren(
    h('span', {}, '架空のサンプル規程・案件が入っています。実際の相談に使う前に削除し、自社の規程を登録してください。'),
    h('button', { class: 'link', onclick: () => confirmDialog('サンプルの規程・手順書・案件をすべて削除します。元に戻せません。', 'サンプルを削除', async () => {
      await api('/api/samples', { method: 'DELETE' });
      await loadStatus();
      await route();
      toast('サンプルを削除しました');
    }) }, 'サンプルを削除'));
}

// ───────── 相談 ─────────
const EXAMPLES = [
  { text: 'SaaSの更新案件、何から始めればいい？', role: '調達担当者', expect: '手順書に沿ったステップ表を返し、現行契約の有無を聞き返す' },
  { text: '什器を買い替えたい', role: '利用部門', expect: '調達部への依頼方法を返し、自部門で発注しないよう示す' },
  { text: '500万円の発注の決裁者は誰？', role: '調達担当者', expect: '決裁基準が未登録なので、推測せず「規程の確認が必要」と返す' },
];
function loadAsker() {
  try { return { role: ROLES[0], ...JSON.parse(localStorage.getItem('asker')) }; } catch { return { role: ROLES[0] }; }
}
let running = null;

async function consultPage(id) {
  const [list, cases, conv] = await Promise.all([api('/api/conversations'), api('/api/cases'), id ? api(`/api/conversations/${id}`) : null]);
  const asker = loadAsker();

  const thread = h('div', { class: 'thread' });
  const roleBox = h('fieldset', { class: 'roles' }, h('legend', {}, '相談者の区分'), ROLES.map((r) =>
    h('label', {}, h('input', { type: 'radio', name: 'role', value: r, checked: r === asker.role }), h('span', {}, r))));
  const dept = h('input', { value: asker.department ?? '', maxlength: 100, autocomplete: 'organization-title' });
  const name = h('input', { value: asker.name ?? '', maxlength: 100, autocomplete: 'name' });
  const caseSel = h('select', {}, h('option', { value: '' }, '紐づけない'), cases.map((c) => h('option', { value: c.id }, c.name)));
  caseSel.value = cases.some((c) => c.id === conv?.caseId) ? conv.caseId : '';
  const input = h('textarea', { rows: 2, maxlength: 4000, 'aria-label': '相談内容', placeholder: conv ? '確認事項への回答や、続けて聞きたいこと' : '例：SaaSの更新案件、何から始めればいい？' });
  const send = h('button', { class: 'primary', onclick: submit }, '相談する');
  const errorBox = h('p', { class: 'error', role: 'alert', hidden: true });

  const form = h('form', { class: 'composer' }, errorBox, input,
    h('div', { class: 'composer-row' },
      roleBox,
      h('label', { class: 'inline' }, '所属', dept),
      h('label', { class: 'inline' }, '氏名', name),
      h('label', { class: 'inline wide' }, '案件', caseSel),
      send));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); send.click(); }
  });

  if (conv) conv.turns.forEach((t) => thread.append(...turnView(t)));
  else thread.append(h('section', { class: 'empty' },
    h('h1', {}, '購買の進め方を相談する'),
    h('p', {}, '登録された規程と手順書をもとに、担当・必要書類・目安の期間をステップで返します。', demo && '下の質問を押すと、すぐに回答を確認できます。'),
    h('ul', {}, EXAMPLES.map((ex) => h('li', {}, h('button', { onclick: () => {
      input.value = ex.text;
      $(`input[value="${ex.role}"]`, roleBox).checked = true;
      if (demo) send.click(); else input.focus();
    } }, h('span', {}, ex.text, demo && h('small', {}, `期待する動き：${ex.expect}`)), h('small', {}, ex.role)))))));

  const history = h('aside', { class: 'history' },
    h('a', { class: 'new', href: '#home' }, '新しい相談'),
    list.length ? h('ul', {}, list.map((c) => h('li', { class: c.id === id ? 'current' : '' },
      h('a', { href: `#c-${c.id}`, 'aria-current': c.id === id ? 'page' : null }, c.title, h('time', {}, new Date(c.updatedAt).toLocaleDateString('ja-JP'))),
      h('button', { class: 'icon', 'aria-label': `「${c.title}」を削除`, title: '削除', onclick: () => confirmDialog(`相談「${c.title}」を削除します。元に戻せません。`, '削除', async () => {
        await api(`/api/conversations/${c.id}`, { method: 'DELETE' });
        if (c.id === id) location.hash = '#home'; else await route();
      }) }, '×')))) : h('p', { class: 'muted' }, '相談の履歴はここに残ります。'));

  view.replaceChildren(h('div', { class: 'consult' }, history, h('div', { class: 'desk' }, thread, form)));
  if (conv) requestAnimationFrame(() => thread.querySelector('.ask:last-of-type, .turn-start:last-child')?.scrollIntoView());

  async function submit(e) {
    e.preventDefault();
    if (running) { running.abort(); return; }
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    const who = { role: $('input:checked', roleBox).value, department: dept.value.trim(), name: name.value.trim() };
    try { localStorage.setItem('asker', JSON.stringify(who)); } catch { /* 保存できない環境では覚えない */ }
    errorBox.hidden = true;
    const empty = $('.empty', thread);
    empty?.remove();
    const ask = askView({ text, asker: who, caseName: caseSel.value ? caseSel.selectedOptions[0].text : '' });
    const body = h('div', { class: 'answer-body' }, h('p', { class: 'wait' }, '規程と手順書を確認しています'));
    const sheet = h('article', { class: 'answer', 'aria-busy': 'true' }, body);
    thread.append(ask, sheet);
    ask.scrollIntoView({ block: 'start' });
    input.value = '';
    send.textContent = '中止する';
    const ctrl = running = new AbortController();
    let answer = '', done = null, frame = 0;
    try {
      const res = await fetch('/api/consult', {
        method: 'POST', signal: ctrl.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, asker: who, caseId: caseSel.value, conversationId: id }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || '相談を送信できませんでした');
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        buf += value;
        const lines = buf.split('\n');
        buf = lines.pop();
        for (const msg of lines.filter(Boolean).map(JSON.parse)) {
          if (msg.type === 'delta') {
            answer += msg.text;
            frame ||= requestAnimationFrame(() => { frame = 0; body.innerHTML = renderMarkdown(answer); });
          } else if (msg.type === 'error') throw new Error(msg.error);
          else if (msg.type === 'done') done = msg.conversation;
        }
      }
      if (!done) throw new Error('回答が途中で切れました。もう一度お試しください。');
      cancelAnimationFrame(frame);
      running = null;
      if (!sheet.isConnected) return; // 別の画面に移動済み
      if (id) {
        sheet.replaceWith(answerView(done.turns.at(-1)));
        send.textContent = '相談する';
      } else location.hash = `#c-${done.id}`;
    } catch (err) {
      cancelAnimationFrame(frame);
      running = null;
      if (!sheet.isConnected) return;
      ask.remove();
      sheet.remove();
      if (empty && !thread.children.length) thread.append(empty);
      input.value = text;
      send.textContent = '相談する';
      errorBox.textContent = err.name === 'AbortError' ? '中止しました。相談内容は残してあります。' : err instanceof TypeError ? 'サーバーに接続できません。起動しているか確認してください。' : err.message;
      errorBox.hidden = false;
    }
  }
}

const askView = (t) => h('section', { class: 'ask' },
  h('p', { class: 'ask-meta' }, [t.asker.role, t.asker.department, t.asker.name, t.caseName && `案件：${t.caseName}`].filter(Boolean).join('　')),
  h('p', { class: 'ask-text' }, t.text));

const turnView = (t) => [askView(t), answerView(t)];

function answerView(t) {
  const body = h('div', { class: 'answer-body' });
  body.innerHTML = renderMarkdown(t.answer); // renderMarkdown がすべてエスケープする
  const handoffText = sectionOf(t.answer, '詳しく調べる場合');
  const agents = HANDOFF_AGENTS.filter((a) => handoffText.includes(a.name));
  const { hits, excluded } = t.sources;
  return h('article', { class: 'answer' }, body,
    agents.length > 0 && h('div', { class: 'handoff' }, h('p', {}, '引き継ぎ文をコピーして、担当エージェントに貼り付けてください。'),
      agents.map((a) => h('button', { class: 'quiet', onclick: () => copy(handoffMessage(a, t, handoffText), `No.${a.no} への引き継ぎ文をコピーしました`) }, `No.${a.no} ${a.name}`))),
    h('details', { class: 'sources' },
      h('summary', {}, `検索でヒットした資料 ${hits.length}件`, excluded.length > 0 && `（廃止のため除外 ${excluded.length}件）`),
      h('ul', {}, hits.map((s) => sourceItem(s)), excluded.map((s) => sourceItem(s, true)))),
    h('div', { class: 'answer-foot' },
      h('span', {}, `${new Date(t.at).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })}　${t.mode === 'ai' ? 'AIによる回答。根拠の条文を確認してください。' : '簡易モードの定型回答'}`),
      h('button', { class: 'link', onclick: () => copy(t.answer, '回答をコピーしました') }, '回答をコピー')));
}

const sourceItem = (s, off = false) => h('li', { class: off ? 'off' : '' },
  h('span', { class: `tag ${s.source === '社内規程' ? 'rule' : 'pd'}` }, off ? '廃止' : s.source),
  h('div', {}, h('strong', {}, s.title), s.date && h('small', {}, s.date),
    s.body && h('p', {}, s.body), s.steps && h('ol', {}, s.steps.map((x) => h('li', {}, x)))));

function handoffMessage(agent, t, section) {
  const lines = section.split('\n').filter((l) => l.includes(agent.name)).map((l) => l.replace(/^\s*[-*]\s*/, ''));
  return [
    `【No.54 購買業務相談から No.${agent.no} ${agent.name}への引き継ぎ】`,
    `相談者：${[t.asker.department, t.asker.name].filter(Boolean).join(' ') || '未入力'}（${t.asker.role}）`,
    t.caseName && `案件：${t.caseName}`,
    `相談内容：${t.text}`,
    `要点：${sectionOf(t.answer, '相談の要点')}`,
    `引き継ぐ内容：${lines.join('／')}`,
  ].filter(Boolean).join('\n');
}

// ───────── 入力フォーム（共通） ─────────
function field(f, value) {
  let el;
  if (f.type === 'select') { el = h('select', { name: f.key }, f.options.map((o) => h('option', { value: o }, o))); el.value = value || f.options[0]; }
  else if (f.type === 'textarea') el = h('textarea', { name: f.key, rows: 4, required: f.required, value: value ?? '' });
  else el = h('input', { name: f.key, type: f.type === 'number' ? 'text' : f.type ?? 'text', inputmode: f.type === 'number' ? 'numeric' : null, required: f.required, value: value ?? '' });
  return h('label', { class: f.type === 'textarea' ? 'full' : '' }, h('span', {}, f.label, f.required && h('em', {}, '必須')), el);
}

function editDialog({ title, fields, item = {}, steps, save }) {
  const err = h('p', { class: 'error', role: 'alert', hidden: true });
  const stepBox = h('div', { class: 'steps' });
  const addStep = (s = {}) => {
    const row = h('div', { class: 'step' }, STEP_FIELDS.map((f) => field(f, s[f.key])),
      h('button', { type: 'button', class: 'link', onclick: () => row.remove() }, 'このステップを削除'));
    stepBox.append(row);
  };
  if (steps) (item.steps?.length ? item.steps : [{}]).forEach(addStep);
  const read = (root, defs) => Object.fromEntries(defs.map((f) => [f.key, $(`[name="${f.key}"]`, root).value]));
  const base = h('div', { class: 'fields' }, fields.map((f) => field(f, item[f.key])));
  // 埋め込み先によってはフォーム送信が使えないため、ボタンのクリックで処理する（Enter キーでもクリックになる）
  const onSave = async (e) => {
    e.preventDefault();
    if (!e.target.form.reportValidity()) return;
    try {
      await save({ ...read(base, fields), ...(steps && { steps: [...stepBox.children].map((r) => read(r, STEP_FIELDS)) }) });
      dialog.close();
    } catch (x) { err.textContent = x.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); }
  };
  dialog.replaceChildren(h('form', {},
  h('h2', {}, title), base,
  steps && h('h3', {}, 'ステップ'), steps && stepBox,
  steps && h('button', { type: 'button', class: 'quiet', onclick: () => addStep() }, 'ステップを追加'),
  err,
  h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, 'キャンセル'), h('button', { class: 'primary', onclick: onSave }, '保存'))));
  dialog.showModal();
}

const rowActions = (label, edit, remove) => h('div', { class: 'row-actions' },
  h('button', { class: 'link', 'aria-label': `${label}を編集`, onclick: edit }, '編集'),
  h('button', { class: 'link', 'aria-label': `${label}を削除`, onclick: () => confirmDialog(`「${label}」を削除します。元に戻せません。`, '削除', remove) }, '削除'));

const afterChange = async (message) => { await loadStatus(); await route(); toast(message); };

// ───────── 案件 ─────────
async function casesPage() {
  const cases = await api('/api/cases');
  const edit = (c) => editDialog({
    title: c ? '案件を編集' : '案件を登録', fields: CASE_FIELDS, item: c,
    save: async (body) => { await api(`/api/cases${c ? `/${c.id}` : ''}`, { method: c ? 'PUT' : 'POST', body }); await afterChange('案件を保存しました'); },
  });
  view.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, '案件'), h('p', {}, '相談に紐づけると、予算・納期・契約の有無を踏まえて回答します。')), h('button', { class: 'primary', onclick: () => edit() }, '案件を登録')),
    cases.length ? h('ul', { class: 'records' }, cases.map((c) => h('li', {},
      h('div', { class: 'record' }, h('h2', {}, c.name),
        h('dl', {}, CASE_FIELDS.slice(1).filter((f) => c[f.key] !== '').map((f) => h('div', {}, h('dt', {}, f.label), h('dd', {}, f.type === 'number' ? c[f.key].toLocaleString('ja-JP') : c[f.key]))))),
      rowActions(c.name, () => edit(c), async () => { await api(`/api/cases/${c.id}`, { method: 'DELETE' }); await afterChange('案件を削除しました'); }))))
      : h('p', { class: 'none' }, '案件はまだありません。')));
}

// ───────── ナレッジ ─────────
async function readCsv(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('shift_jis').decode(buf); } // Excel の「CSV」保存は Shift_JIS
}

async function knowledgePage(type) {
  if (!Object.hasOwn(KNOWLEDGE_TYPES, type)) type = 'regulation';
  const all = await api('/api/knowledge');
  const def = KNOWLEDGE_TYPES[type];
  const docs = all.filter((d) => d.type === type);
  const edit = (d) => editDialog({
    title: `${def.label}を${d ? '編集' : '登録'}`, fields: def.fields, item: d, steps: def.hasSteps,
    save: async (body) => { await api(`/api/knowledge${d ? `/${d.id}` : ''}`, { method: d ? 'PUT' : 'POST', body: { ...body, type } }); await afterChange('資料を保存しました'); },
  });
  const file = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: guard(async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    const r = await api(`/api/csv/${type}`, { method: 'POST', body: { csv: await readCsv(f) } });
    await afterChange(`CSV を取り込みました（追加 ${r.added}件、更新 ${r.updated}件）`);
  }) });
  const missingCriteria = type === 'regulation' && !docs.some((d) => d.kind === '決裁基準' && d.status === '有効');

  view.replaceChildren(h('div', { class: 'page' },
    h('div', { class: 'page-head' }, h('div', {}, h('h1', {}, 'ナレッジ'), h('p', {}, '回答の根拠になる資料です。廃止にした資料は根拠に使いません。')),
      h('div', { class: 'buttons' }, file,
        demo
          ? h('button', { class: 'quiet', onclick: async () => copy(await (await fetch(`/api/csv/${type}`)).text(), 'CSV の内容をコピーしました') }, 'CSVをコピー')
          : h('a', { class: 'button quiet', href: `/api/csv/${type}`, download: '' }, 'CSVを書き出す'),
        h('button', { class: 'quiet', onclick: () => file.click() }, 'CSVを取り込む'),
        h('button', { class: 'primary', onclick: () => edit() }, '資料を登録'))),
    h('nav', { class: 'tabs', 'aria-label': 'ナレッジの種類' }, Object.entries(KNOWLEDGE_TYPES).map(([k, t]) =>
      h('a', { href: `#knowledge-${k}`, 'aria-current': k === type ? 'page' : null }, t.label, h('small', {}, all.filter((d) => d.type === k).length)))),
    h('p', { class: 'muted' }, `更新の目安：${def.cycle}。取り込む CSV の列は、${demo ? 'コピーした' : '書き出した'} CSV と同じにしてください。${def.keys.map((k) => def.fields.find((f) => f.key === k).label).join('と')}が同じ資料は上書きします。`),
    missingCriteria && h('p', { class: 'caution' }, '有効な決裁基準が未登録です。決裁者や金額基準の相談には「規程の確認が必要」と回答します。'),
    docs.length ? h('ul', { class: 'records' }, docs.map((d) => h('li', { class: d.status === '廃止' ? 'off' : '' },
      h('div', { class: 'record' }, h('h2', {}, type === 'faq' ? d.question : titleOf(type, d), d.status === '廃止' && h('span', { class: 'tag' }, '廃止')),
        h('p', { class: 'muted' }, [d.kind, d.department, d.date].filter(Boolean).join('　')),
        (d.body || d.answer) && h('p', {}, d.body || d.answer),
        d.steps && h('ol', {}, d.steps.map((s) => h('li', {}, s.task, h('small', {}, [s.owner, s.docs, s.duration].filter(Boolean).join('／'))))),
        d.notes && h('p', {}, d.notes)),
      rowActions(titleOf(type, d), () => edit(d), async () => { await api(`/api/knowledge/${d.id}`, { method: 'DELETE' }); await afterChange('資料を削除しました'); }))))
      : h('p', { class: 'none' }, `${def.label}はまだありません。`)));
}

// ───────── 画面の切り替え ─────────
async function route() {
  running?.abort();
  running = null;
  const [page, ...rest] = (location.hash.slice(1) || 'home').split('-');
  const arg = rest.join('-');
  for (const a of document.querySelectorAll('.top nav a')) {
    if (a.getAttribute('href') === `#${page === 'c' ? 'home' : page}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  try {
    if (page === 'cases') await casesPage();
    else if (page === 'knowledge') await knowledgePage(arg);
    else await consultPage(page === 'c' ? arg : undefined);
  } catch (e) {
    view.replaceChildren(h('div', { class: 'page' }, h('p', { class: 'error' }, e.message), h('a', { href: '#home' }, '相談画面に戻る')));
  }
}
addEventListener('hashchange', () => { dialog.close(); route(); scrollTo(0, 0); });
await guard(loadStatus)();
route();
