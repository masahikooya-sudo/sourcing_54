// サーバーと画面で共用する定義（ナレッジの項目・案件の項目・引き継ぎ先）

const STATUS = { key: 'status', label: '状態', type: 'select', options: ['有効', '廃止'], required: true };
const DEPT = { key: 'department', label: '所管部門' };

export const STEP_FIELDS = [
  { key: 'task', label: 'やること', required: true },
  { key: 'owner', label: '担当' },
  { key: 'docs', label: '必要書類・承認' },
  { key: 'duration', label: '目安の期間' },
];

export const KNOWLEDGE_TYPES = {
  regulation: {
    label: '調達規程・決裁基準',
    source: '社内規程',
    cycle: '改定のたび',
    keys: ['docName', 'article'],
    fields: [
      { key: 'kind', label: '種別', type: 'select', options: ['調達規程', '決裁基準'], required: true },
      { key: 'docName', label: '文書名', required: true },
      { key: 'article', label: '条番号', required: true },
      { key: 'body', label: '本文', type: 'textarea', required: true },
      DEPT,
      { key: 'date', label: '改定日', type: 'date', required: true },
      STATUS,
    ],
  },
  procedure: {
    label: '購買手順書',
    source: '社内規程',
    cycle: '改定のたび',
    keys: ['name'],
    hasSteps: true,
    fields: [
      { key: 'name', label: '手順名', required: true },
      DEPT,
      { key: 'date', label: '改定日', type: 'date', required: true },
      STATUS,
    ],
  },
  faq: {
    label: '社内FAQ',
    source: '社内規程',
    cycle: '月1回',
    keys: ['question'],
    fields: [
      { key: 'question', label: '質問', required: true },
      { key: 'answer', label: '回答', type: 'textarea', required: true },
      { ...DEPT, required: true },
      { key: 'date', label: '更新日', type: 'date', required: true },
    ],
  },
  playbook: {
    label: '進め方の型（P&D）',
    source: 'P&Dノウハウ',
    cycle: '四半期ごと',
    keys: ['name'],
    hasSteps: true,
    fields: [
      { key: 'name', label: '場面', required: true },
      { key: 'notes', label: '注意点', type: 'textarea' },
      { key: 'date', label: '更新日', type: 'date' },
    ],
  },
};

export const CASE_FIELDS = [
  { key: 'name', label: '案件名', required: true },
  { key: 'category', label: 'カテゴリ' },
  { key: 'item', label: '品目' },
  { key: 'quantity', label: '数量' },
  { key: 'budget', label: '予算（円）', type: 'number' },
  { key: 'dueDate', label: '希望納期', type: 'date' },
  { key: 'contract', label: '現行契約', type: 'select', options: ['不明', 'あり', 'なし'], required: true },
  { key: 'progress', label: '進行状況' },
  { key: 'schedule', label: 'スケジュール', type: 'textarea' },
];

export const ROLES = ['調達担当者', '利用部門'];

export const HANDOFF_AGENTS = [
  { no: 55, name: '品目別専門知識検索', topic: '品目の仕様・商慣習' },
  { no: 56, name: 'ソーシング手法提案', topic: '見積の取り方・依頼先の選び方' },
  { no: 57, name: '価格交渉ノウハウ提案', topic: '価格交渉' },
  { no: 58, name: '社内ナレッジ検索', topic: '社内資料の詳細' },
];

/** 資料の見出し（一覧・根拠表示用） */
export function titleOf(type, d) {
  if (type === 'regulation') return `${d.docName} ${d.article}`;
  if (type === 'faq') return `社内FAQ「${d.question}」`;
  return d.name;
}
