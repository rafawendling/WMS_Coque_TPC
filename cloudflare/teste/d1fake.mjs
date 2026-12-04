// D1 falso (node:sqlite) para testar o Worker localmente
import { DatabaseSync } from 'node:sqlite';
export function d1Falso(arquivo) {
  const db = new DatabaseSync(arquivo || ':memory:');
  const conta = { leituras: 0, escritas: 0, consultas: 0 };
  class Stmt {
    constructor(sql, args) { this.sql = sql; this.args = args || []; }
    bind(...a) { return new Stmt(this.sql, a); }
    exec_() {
      const st = db.prepare(this.sql);
      const args = this.args.map(v => (v === undefined ? null : v));
      if (/^\s*(SELECT|PRAGMA)/i.test(this.sql)) { const r = st.all(...args); conta.leituras += r.length; return { results: r.map(x => Object.assign({}, x)), success: true, meta: {} }; }
      const r = st.run(...args); conta.escritas += Number(r.changes); return { results: [], success: true, meta: { changes: r.changes, last_row_id: r.lastInsertRowid } };
    }
    async all() { conta.consultas++; return this.exec_(); }
    async first() { conta.consultas++; const r = this.exec_().results; return r[0] || null; }
    async run() { conta.consultas++; return this.exec_(); }
  }
  return {
    conta, raw: db,
    prepare: sql => new Stmt(sql),
    async batch(stmts) {
      conta.consultas++;
      db.exec('BEGIN');
      try { const r = stmts.map(s => s.exec_()); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async exec(sql) { db.exec(sql); }
  };
}
