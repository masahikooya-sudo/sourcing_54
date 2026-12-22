// 簡易モード：Claude に接続していないときに、登録済みの資料だけから定型で回答する。
import { HANDOFF_AGENTS, titleOf } from '../public/schema.js';
import { matchesTitle } from './search.js';

const CATEGORIES = [
  ['価格交渉', /交渉|値下げ|値引|値上げ|コストダウン/, 57],
  ['見積取得・選定の方法', /見積|相見積|選定|依頼先|rfp|rfi|候補先/i, 56],
  ['品目の知識', /仕様|商慣習|相場|スペック|違いは/, 55],
  ['手続き・規程', /規程|決裁|承認|稟議|ルール|手続|申請/, null],
];
const cell = (s) => String(s || '－').replaceAll('|', '／').replace(/\s*\n\s*/g, ' ');
const APPROVAL = /決裁|承認者|誰が承認|金額基準|稟議/;

export function simpleAnswer({ text, history = [], asker, caseInfo, search }) {
  const all = [...history, text].join('\n').normalize('NFKC');
  const now = text.normalize('NFKC');
  const [category, , agentNo] = CATEGORIES.find(([, re]) => re.test(now)) ?? ['進め方の全体像', null, null];
  const query = [...history, text, caseInfo?.category, caseInfo?.item].filter(Boolean).join('\n');
  const byType = (t) => search.hits.filter((d) => d.type === t);
  const approval = APPROVAL.test(now);
  const criteria = byType('regulation').filter((d) => d.kind === '決裁基準');
  const dept = search.departments.join('、') || '所管部門（要確認）';
  const procedure = approval ? null : byType('procedure').find((d) => matchesTitle(d, query));
  const playbook = approval ? null : byType('playbook').find((d) => matchesTitle(d, query));
  const isUserDept = asker.role === '利用部門';

  // 前提の確認（案件情報と会話で分かるものは聞かない、3問以内）
  const questions = [];
  if (!approval) {
    if (/更新|継続|saas|保守|サブスク|委託/i.test(all) && !['あり', 'なし'].includes(caseInfo?.contract) && !/契約(中|書|は|が)|現行契約|満了|新規/.test(all)) {
      questions.push('現行契約はありますか？ある場合は、満了日と解約通知期限（解約を申し出る期限）を教えてください。');
    }
    if (!caseInfo?.budget && !/\d[\d,.]*\s*(億|千|百|万)*\s*円/.test(all)) questions.push('おおよその金額規模（予算）はいくらですか？');
    if (!caseInfo?.dueDate && !/納期|期限|まで|月末|年度|\d+月/.test(all)) questions.push('希望納期や、いつまでに必要かの期限はありますか？');
  }

  const rows = [];
  if (approval) {
    if (criteria.length) criteria.forEach((d) => rows.push([d.body, '－', '－', '－', `【社内規程】${titleOf(d.type, d)}`]));
    else rows.push([`決裁者・決裁区分を${dept}に確認する`, asker.role, '規程の確認が必要', '規程の確認が必要', '決裁基準が見つかりません']);
  } else if (procedure) {
    procedure.steps.forEach((s) => rows.push([s.task, s.owner, s.docs, s.duration, `【社内規程】${titleOf(procedure.type, procedure)}`]));
  } else if (playbook) {
    playbook.steps.forEach((s) => rows.push([s.task, s.owner, s.docs, s.duration, `【P&Dノウハウ】${titleOf(playbook.type, playbook)}`]));
  } else {
    rows.push([`該当する手順を${dept}に確認する`, asker.role, '規程の確認が必要', '規程の確認が必要', '該当する手順書が見つかりません']);
  }

  const notes = [];
  if (approval && !criteria.length) notes.push(`決裁者・決裁区分は規程の確認が必要です。決裁基準が見つからないため、推測では回答しません。所管部門：${dept}`);
  if (!approval && !procedure) notes.push(`社内の手順書が見つかりません。規程の確認が必要です。所管部門：${dept}`);
  const ban = isUserDept && byType('regulation').find((d) => /発注/.test(d.body) && /利用部門/.test(d.body));
  if (isUserDept) {
    notes.push(ban
      ? `自部門で取引先に発注せず、${dept}に依頼してください（【社内規程】${titleOf(ban.type, ban)}）。`
      : `発注は自部門で進めず、先に${dept}へ相談してください。発注できる部門は規程の確認が必要です。`);
  }
  const cited = byType('regulation').filter((d) => d.kind === '調達規程').slice(0, 4);
  cited.filter((d) => d !== ban).forEach((d) => notes.push(`${d.body}（【社内規程】${titleOf(d.type, d)}）`));
  playbook?.notes?.split('\n').filter(Boolean).forEach((n) => notes.push(`${n}（【P&Dノウハウ】${titleOf(playbook.type, playbook)}）`));

  const used = [...new Set([...(approval ? criteria : [procedure]), ban, ...cited].filter(Boolean))];
  const evidence = used.map((d) => `【社内規程】${titleOf(d.type, d)}`);
  if (playbook) evidence.push(`【P&Dノウハウ】${titleOf(playbook.type, playbook)}`);
  if (caseInfo) evidence.push(`【実績データ】${caseInfo.name}`);

  const agent = HANDOFF_AGENTS.find((a) => a.no === agentNo);
  const list = (items) => items.map((x) => `- ${cell(x)}`).join('\n');
  return [
    `## 相談の要点\n${asker.role}からの「${cell(text)}」という相談です（分類：${category}）。`,
    questions.length && `## 確認したいこと\n${questions.slice(0, 3).map((q, i) => `${i + 1}. ${q}`).join('\n')}`,
    `## 進め方の提案\n| ステップ | やること | 担当 | 必要な書類・承認 | 目安の期間 | 根拠 |\n|---|---|---|---|---|---|\n${rows.map((r, i) => `| ${i + 1} | ${r.map(cell).join(' | ')} |`).join('\n')}`,
    notes.length && `## 注意点\n${list(notes)}`,
    `## 根拠\n${list(evidence.length ? evidence : ['該当する資料が見つかりませんでした'])}`,
    agent && `## 詳しく調べる場合\n- ${agent.name}エージェント：${agent.topic}について、この相談の内容を引き継ぐ`,
  ].filter(Boolean).join('\n\n');
}
