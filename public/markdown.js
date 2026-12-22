// 回答表示用の小さな Markdown 変換。入力はすべてエスケープしてから、決まったタグだけを付ける。
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const TAGS = { 社内規程: 'rule', 実績データ: 'case', 'P&amp;Dノウハウ': 'pd' };

function inline(s) {
  return esc(s)
    .replace(/&lt;br\s*\/?&gt;/g, '<br>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/【(社内規程|実績データ|P&amp;Dノウハウ)】/g, (_, t) => `<span class="tag ${TAGS[t]}">${t}</span>`)
    .replace(/「?規程の確認が必要」?/g, '<mark>規程の確認が必要</mark>');
}

function cells(line) {
  const parts = line.trim().replace(/^\|/, '').split(/(?<!\\)\|/).map((c) => c.trim().replaceAll('\\|', '|'));
  if (parts.at(-1) === '') parts.pop();
  return parts;
}

export function renderMarkdown(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let list = '';
  const closeList = () => { if (list) out.push(`</${list}>`); list = ''; };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (/^\s*\|/.test(line)) {
      closeList();
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(lines[i++]);
      i--;
      const head = cells(rows[0]);
      const body = rows.slice(1).filter((r) => !/^[\s|:-]+$/.test(r)).map(cells);
      out.push(`<table><thead><tr>${head.map((h) => `<th scope="col">${inline(h)}</th>`).join('')}</tr></thead><tbody>`);
      for (const r of body) out.push(`<tr>${head.map((h, c) => `<td data-label="${esc(h)}">${inline(r[c] ?? '')}</td>`).join('')}</tr>`);
      out.push('</tbody></table>');
    } else if ((m = line.match(/^(#{1,4})\s+(.*)/))) {
      closeList();
      const tag = m[1].length <= 2 ? 'h3' : 'h4';
      out.push(`<${tag}>${inline(m[2])}</${tag}>`);
    } else if ((m = line.match(/^\s*(?:([-*])|(\d+)[.)])\s+(.*)/))) {
      const kind = m[1] ? 'ul' : 'ol';
      if (list !== kind) { closeList(); out.push(m[2] && m[2] !== '1' ? `<ol start="${m[2]}">` : `<${kind}>`); list = kind; }
      out.push(`<li>${inline(m[3])}</li>`);
    } else if (line.trim() && !/^\s*-{3,}\s*$/.test(line)) {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    } else if (line.trim()) closeList();
  }
  closeList();
  return out.join('');
}

/** 見出し名で始まるセクションの本文を取り出す */
export function sectionOf(src, title) {
  const part = `\n${src}`.split(/\n##\s+/).find((s) => s.startsWith(title));
  return part ? part.slice(part.indexOf('\n') + 1).trim() : '';
}
