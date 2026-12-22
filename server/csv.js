import { KNOWLEDGE_TYPES, STEP_FIELDS, titleOf } from '../public/schema.js';
import { InputError, validateKnowledge } from './validate.js';

/** 引用符・セル内改行に対応した CSV パーサー */
export function parseCsv(src) {
  const s = src.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (quoted) throw new InputError('CSV の引用符（"）が閉じられていません');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim()));
}

const columnsOf = (def) => (def.hasSteps ? [...def.fields, ...STEP_FIELDS] : def.fields);

/** CSV を文書の配列にする。手順書と型は、同じ名前の行を1つの手順にまとめる */
export function csvToDocs(type, src) {
  const def = KNOWLEDGE_TYPES[type];
  const [header, ...rows] = parseCsv(src);
  if (!header || !rows.length) throw new InputError('CSV にデータ行がありません');
  const names = header.map((h) => h.trim());
  const cols = columnsOf(def);
  const missing = cols.filter((c) => c.required && !names.includes(c.label)).map((c) => c.label);
  if (missing.length) throw new InputError(`CSV に次の列がありません：${missing.join('、')}`);

  const drafts = [];
  const byName = new Map();
  rows.forEach((r, i) => {
    const rec = Object.fromEntries(cols.map((c) => [c.key, r[names.indexOf(c.label)] ?? '']));
    if (!def.hasSteps) { drafts.push({ rec, line: i + 2 }); return; }
    const key = rec.name.trim();
    let d = byName.get(key);
    if (!d) {
      d = { rec: { ...rec, steps: [] }, line: i + 2 };
      byName.set(key, d);
      drafts.push(d);
    }
    d.rec.steps.push(rec);
  });

  const seen = new Set();
  return drafts.map(({ rec, line }) => {
    try {
      const doc = validateKnowledge(type, rec);
      const key = docKey(doc);
      if (seen.has(key)) throw new InputError(`「${titleOf(type, doc)}」が CSV の中で重複しています`);
      seen.add(key);
      return doc;
    } catch (e) {
      if (e instanceof InputError) throw new InputError(`${line}行目：${e.message}`);
      throw e;
    }
  });
}

export const docKey = (doc) => JSON.stringify([doc.type, ...KNOWLEDGE_TYPES[doc.type].keys.map((k) => doc[k])]);

export function docsToCsv(type, docs) {
  const def = KNOWLEDGE_TYPES[type];
  const cols = columnsOf(def);
  const esc = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
  const line = (rec) => cols.map((c) => esc(String(rec[c.key] ?? ''))).join(',');
  const rows = docs.flatMap((d) => (def.hasSteps ? d.steps.map((s) => line({ ...d, ...s })) : [line(d)]));
  return `\uFEFF${[cols.map((c) => c.label).join(','), ...rows].join('\r\n')}\r\n`;
}
