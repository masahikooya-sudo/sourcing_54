import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { docKey } from './csv.js';
import { seed } from './seed.js';

/** JSON ファイル1つに保存する小さなストア（1プロセスでの利用が前提） */
export class Store {
  constructor(dir) {
    this.file = path.join(dir, 'db.json');
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(this.file)) {
      this.db = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } else {
      const s = seed();
      const mark = (d) => ({ id: randomUUID(), sample: true, ...d });
      this.db = { knowledge: s.knowledge.map(mark), cases: s.cases.map(mark), conversations: [] };
      this.save();
    }
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.db, null, 1), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  list(name) { return this.db[name]; }
  get(name, id) { return this.db[name].find((x) => x.id === id); }

  add(name, item) {
    const rec = { id: randomUUID(), ...item };
    this.db[name].push(rec);
    this.save();
    return rec;
  }

  replace(name, id, item) {
    const i = this.db[name].findIndex((x) => x.id === id);
    if (i < 0) return null;
    this.db[name][i] = { id, ...item };
    this.save();
    return this.db[name][i];
  }

  remove(name, id) {
    const before = this.db[name].length;
    this.db[name] = this.db[name].filter((x) => x.id !== id);
    if (this.db[name].length === before) return false;
    this.save();
    return true;
  }

  /** 同じ文書（文書名＋条番号など）は上書き、なければ追加 */
  importDocs(docs) {
    const index = new Map(this.db.knowledge.map((d, i) => [docKey(d), i]));
    let added = 0, updated = 0;
    for (const doc of docs) {
      const i = index.get(docKey(doc));
      if (i === undefined) { this.db.knowledge.push({ id: randomUUID(), ...doc }); added++; }
      else { this.db.knowledge[i] = { id: this.db.knowledge[i].id, ...doc }; updated++; }
    }
    this.save();
    return { added, updated };
  }

  removeSamples() {
    for (const name of ['knowledge', 'cases']) this.db[name] = this.db[name].filter((x) => !x.sample);
    this.save();
  }
}
