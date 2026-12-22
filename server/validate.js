import { CASE_FIELDS, KNOWLEDGE_TYPES, STEP_FIELDS } from '../public/schema.js';

export class InputError extends Error {}

const text = (v) => (v === undefined || v === null ? '' : String(v).trim());

function normalizeDate(value, label) {
  const m = value.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/);
  if (!m) throw new InputError(`${label}は YYYY-MM-DD の形で入力してください（入力値：${value}）`);
  const iso = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) {
    throw new InputError(`${label}に存在しない日付が入力されています（入力値：${value}）`);
  }
  return iso;
}

function pick(fields, input) {
  const out = {};
  for (const f of fields) {
    let v = text(input?.[f.key]);
    if (!v && f.required) throw new InputError(`${f.label}を入力してください`);
    if (v && f.type === 'select' && !f.options.includes(v)) {
      throw new InputError(`${f.label}は「${f.options.join('／')}」から選んでください（入力値：${v}）`);
    }
    if (v && f.type === 'date') v = normalizeDate(v, f.label);
    if (v && f.type === 'number') {
      const n = Number(v.normalize('NFKC').replaceAll(',', ''));
      if (!Number.isFinite(n) || n < 0) throw new InputError(`${f.label}は0以上の数字で入力してください`);
      v = n;
    }
    out[f.key] = v;
  }
  return out;
}

export function validateKnowledge(type, input) {
  const def = Object.hasOwn(KNOWLEDGE_TYPES, type) ? KNOWLEDGE_TYPES[type] : null;
  if (!def) throw new InputError('ナレッジの種類が正しくありません');
  const doc = { type, ...pick(def.fields, input) };
  if (def.hasSteps) {
    const steps = Array.isArray(input.steps) ? input.steps : [];
    doc.steps = steps.filter((s) => STEP_FIELDS.some((f) => text(s?.[f.key]))).map((s) => pick(STEP_FIELDS, s));
    if (!doc.steps.length) throw new InputError('ステップを1つ以上入力してください');
  }
  return doc;
}

export const validateCase = (input) => pick(CASE_FIELDS, input);
