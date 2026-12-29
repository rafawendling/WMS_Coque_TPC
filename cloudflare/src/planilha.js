// "Planilha" em memória sobre o banco D1: o Code.gs lê e grava como se fossem abas do Google Sheets.
// No fim da requisição, só o que mudou vai para o banco (numa transação, com checagem de concorrência).
import { doBanco, paraBanco, DataSP } from './gas.js';

// abas que o Code.gs atualiza, mas que aqui são calculadas na hora (não ficam no banco)
const TRANSITORIAS = ['Saldo', 'SaldoPorLocal', 'LogEdicoes', 'CargaInicial', 'Destinos'];
const q = n => '"' + String(n).replace(/"/g, '""') + '"';
let ESQUEMA = null; // { tabela: [colunas] } (cache por instância do Worker)
// Cada instância guarda o esquema em memória. Quando uma instância acrescenta colunas, grava Controle.esquema;
// as outras comparam no carregamento e recarregam o esquema (senão leem a tabela sem as colunas novas).
let ESQ_VER = null;

// tabelas criadas depois da migração inicial (criadas sozinhas na primeira leitura)
const NOVAS_TABELAS = {
  // tarefas de estoque (requisição com reserva de saldo e confirmação pelo almoxarife)
  Tarefas: ['Nº', 'Criada em', 'Criada por', 'Requisição', 'Movimento', 'Código', 'Material', 'Unidade', 'Local', 'Lote', 'Validade', 'Entrada do lote',
    'Quantidade', 'Retirar por', 'Destino', 'Status', 'Responsável', 'Pegou em', 'Confirmada em', 'Confirmada por', 'Qtd confirmada',
    'Motivo da diferença', 'Documento', 'Observação', 'Cancelada em', 'Cancelada por', 'Motivo do cancelamento', 'CA', 'Local destino', 'Dados', 'Qtd entregue', 'Qtd devolvida'],
  // faltas na requisição (sem saldo ou divergência sistema x físico)
  Faltas: ['Nº', 'Registrada em', 'Registrada por', 'Requisição', 'Tipo', 'Código', 'Material', 'Unidade', 'Local', 'Lote', 'Quantidade', 'Saldo no sistema',
    'Nova requisição', 'Inventário', 'Situação', 'Encerrada em', 'Encerrada por', 'Motivo'],
  Inspecoes: ['ID', 'Registrado em', 'Patrimônio', 'Código', 'Tipo', 'Data', 'Resultado', 'Certificado', 'Executante', 'Próxima', 'Observação', 'Registrado por'],
  Frentes: ['Frente', 'Descrição', 'Ativo', 'Cadastrado em', 'Cadastrado por'],
  // FDS dos produtos químicos (o arquivo fica em FdsPartes, fora da "planilha") e o código do link público de cada material
  FDS: ['ID', 'Código', 'Fornecedor', 'Revisão', 'Data da revisão', 'Arquivo', 'Tipo', 'Tamanho', 'Partes', 'Ativo', 'Enviado em', 'Enviado por', 'Substituída em', 'Substituída por'],
  FdsLinks: ['Código', 'Token'],
  // checklist digital do empréstimo: modelos editáveis e respostas na entrega / devolução
  ChecklistModelos: ['Modelo', 'Usar em', 'Obrigatório', 'Perguntas', 'Ativo', 'Alterado em', 'Alterado por'],
  ChecklistRespostas: ['ID', 'Registrado em', 'Documento', 'Patrimônio', 'Código', 'Momento', 'Modelo', 'Respostas', 'Resultado', 'Registrado por'],
  // tamanhos de etiqueta do gerador único (A4, rolo e Zebra)
  TamanhosEtiqueta: ['ID', 'Nome', 'Tipo', 'Largura', 'Altura', 'Mídia', 'DPI', 'Campos', 'Padrão', 'Ativo', 'Alterado em', 'Alterado por', 'Formato'],
  // armazenagem: tipos de posição (medidas e peso máximo) e áreas de armazenamento (subdivisão do tipo de depósito)
  TiposPosicao: ['Tipo', 'Descrição', 'Altura (m)', 'Largura (m)', 'Profundidade (m)', 'Volume (m³)', 'Peso máximo (kg)', 'Ativo', 'Alterado em', 'Alterado por'],
  AreasArmazenamento: ['Área', 'Descrição', 'Tipo de depósito', 'Ativo', 'Alterado em', 'Alterado por'],
  Layouts: ['Planta', 'Descrição', 'Largura (m)', 'Comprimento (m)', 'Peças', 'Versão', 'Alterado em', 'Alterado por'],
  EstrategiaMaterial: ['Código', 'Seq.', 'Tipo de depósito', 'Área de armazenamento', 'Área fixa', 'Tipo de posição', 'Tipo fixo',
    'Nº máx. de endereços', 'Nº máx. fixo', 'Quantidade máxima', 'Limite ao juntar (%)', 'Sempre posição vazia', 'Ignorar na entrada', 'Alterado em', 'Alterado por', 'Endereço fixo']
};
let novasOk = false;
export async function esquema(db, recarregar) {
  if (ESQUEMA && !recarregar) return ESQUEMA;
  if (!novasOk) {
    await db.batch(Object.keys(NOVAS_TABELAS).map(t => db.prepare('CREATE TABLE IF NOT EXISTS ' + q(t) + ' (_id INTEGER PRIMARY KEY AUTOINCREMENT, ' + NOVAS_TABELAS[t].map(q).join(', ') + ')')));
    novasOk = true;
  }
  const t = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'Caepi%' AND name NOT LIKE 'Conj%' AND name NOT LIKE 'Repo%' AND name NOT IN ('Sessoes', 'Controle', 'FdsPartes')").all();
  const nomes = t.results.map(r => r.name);
  const info = nomes.length ? await db.batch(nomes.map(n => db.prepare('PRAGMA table_info(' + q(n) + ')'))) : [];
  ESQUEMA = {};
  nomes.forEach((n, i) => { ESQUEMA[n] = info[i].results.map(c => c.name).filter(c => c !== '_id'); });
  return ESQUEMA;
}

function semFormato() { // range/objeto que aceita qualquer chamada de formatação e não faz nada
  const p = new Proxy(function () {}, { get: (_, k) => (k === 'getEditors' ? () => [] : k === 'canDomainEdit' ? () => false : () => p), apply: () => p });
  return p;
}

class Aba {
  constructor(nome, cab, linhas, ids, opc) {
    this.nome = nome; this.cab = cab; this.linhas = linhas; this.ids = ids;
    this.orig = new Map(); ids.forEach((id, i) => { if (id != null) this.orig.set(id, linhas[i].slice()); });
    this.transitoria = !!opc.transitoria; this.parcial = opc.parcial || null; this.soAnexar = !!opc.soAnexar; this.mudou = false;
  }
  getName() { return this.nome; }
  getLastRow() { return this.cab.length ? this.linhas.length + 1 : 0; }
  getLastColumn() { return Math.max(this.cab.length, ...this.linhas.map(l => l.length), 0); }
  getMaxRows() { return this.getLastRow() + 100; }
  getDataRange() { return this.getRange(1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); }
  appendRow(a) { this.mudou = true; this.linhas.push(a.slice()); this.ids.push(null); return this; }
  deleteRow(i) { if (i < 2) throw new Error('deleteRow ' + i); this.mudou = true; this.linhas.splice(i - 2, 1); this.ids.splice(i - 2, 1); return this; }
  deleteRows(i, n) { for (let k = 0; k < n; k++) this.deleteRow(i); return this; }
  celula(r, c) { if (r === 1) return this.cab[c - 1] === undefined ? '' : this.cab[c - 1]; const l = this.linhas[r - 2]; return !l || l[c - 1] === undefined ? '' : l[c - 1]; }
  definir(r, c, v) {
    this.mudou = true;
    if (r === 1) { while (this.cab.length < c) this.cab.push(''); this.cab[c - 1] = v; return; }
    while (this.linhas.length < r - 1) { this.linhas.push([]); this.ids.push(null); }
    const l = this.linhas[r - 2]; while (l.length < c) l.push(''); l[c - 1] = v;
  }
  getRange(r, c, nr, nc) {
    if (typeof r === 'string') return semFormato();
    nr = nr || 1; nc = nc || 1;
    const aba = this, fmt = semFormato();
    const R = new Proxy({
      getValues() { const o = []; for (let i = 0; i < nr; i++) { const l = []; for (let j = 0; j < nc; j++) l.push(aba.celula(r + i, c + j)); o.push(l); } return o; },
      getValue() { return aba.celula(r, c); },
      getDisplayValues() { return this.getValues().map(l => l.map(v => String(v))); },
      setValues(v) { v.forEach((l, i) => l.forEach((x, j) => aba.definir(r + i, c + j, x))); return R; },
      setValue(x) { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) aba.definir(r + i, c + j, x); return R; },
      clearContent() { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (r + i > 1 && r + i - 2 < aba.linhas.length) aba.definir(r + i, c + j, ''); return R; },
      clear() { return R.clearContent(); },
      getRow: () => r, getColumn: () => c, getNumRows: () => nr, getNumColumns: () => nc, getSheet: () => aba
    }, { get: (o, k) => (k in o ? o[k] : fmt[k]) });
    return R;
  }
  // formatação, congelar, proteger, esconder: sem efeito aqui
  setFrozenRows() { return this; } setFrozenColumns() { return this; } hideSheet() { return this; } showSheet() { return this; }
  setColumnWidth() { return this; } setColumnWidths() { return this; } autoResizeColumns() { return this; } setTabColor() { return this; }
  protect() { return semFormato(); } getProtections() { return []; } clear() { this.mudou = true; this.linhas.forEach(l => l.fill('')); return this; }
  clearContents() { return this.clear(); } getSheetId() { return 0; } activate() { return this; } insertRowsAfter() { return this; } insertColumnsAfter() { return this; }
}

export class Planilha {
  static async carregar(db, opc) {
    opc = opc || {};
    const esq = await esquema(db);
    const nomes = Object.keys(esq);
    const naoCarregar = opc.semArquivo !== false ? ['MovArquivo'] : [];
    const parcial = opc.assinaturasCompletas ? {} : { Assinaturas: ['Assinatura'] };
    const sel = nomes.filter(n => !naoCarregar.includes(n)).map(n => {
      const fora = parcial[n] || [];
      const cols = ['_id'].concat(esq[n].filter(c => !fora.includes(c)));
      return db.prepare('SELECT ' + cols.map(q).join(', ') + ' FROM ' + q(n) + ' ORDER BY _id');
    });
    const agora = Date.now();
    const res = await db.batch(sel.concat([
      db.prepare("INSERT OR IGNORE INTO Controle (chave, valor) VALUES ('versao', '0'), ('conflito', 'x')"),
      db.prepare('SELECT chave, valor, expira FROM Controle WHERE expira IS NULL OR expira > ?').bind(agora)
    ]));
    const p = new Planilha(db);
    const carregadas = nomes.filter(n => !naoCarregar.includes(n));
    carregadas.forEach((n, i) => {
      const cab = esq[n].slice(), fora = parcial[n] || [];
      const linhas = [], ids = [];
      res[i].results.forEach(r => { ids.push(r._id); linhas.push(cab.map(c => (fora.includes(c) ? '' : doBanco(r[c])))); });
      p.abas[n] = new Aba(n, cab, linhas, ids, { parcial: fora.length ? fora : null });
    });
    naoCarregar.forEach(n => { p.abas[n] = new Aba(n, esq[n].slice(), [], [], { soAnexar: true }); });
    res[res.length - 1].results.forEach(r => { p.ctrlDados.set(r.chave, { v: r.valor, e: r.expira }); });
    p.versao = (p.ctrlDados.get('versao') || { v: '0' }).v;
    const ver = (p.ctrlDados.get('esquema') || { v: '' }).v;
    if (ver !== ESQ_VER) {
      const primeira = ESQ_VER === null;
      ESQ_VER = ver;
      if (!opc._esqRecarregado && !primeira) { await esquema(db, true); return Planilha.carregar(db, Object.assign({}, opc, { _esqRecarregado: true })); }
    }
    return p;
  }
  constructor(db) {
    this.db = db; this.abas = {}; this.ctrlDados = new Map(); this.ctrlMudou = new Map();
    const self = this;
    this.ctrl = {
      get: k => { const x = self.ctrlDados.get(k); return x && (x.e == null || x.e > Date.now()) ? x.v : null; },
      put: (k, v, seg) => { const x = { v: String(v), e: seg ? Date.now() + seg * 1000 : null }; self.ctrlDados.set(k, x); self.ctrlMudou.set(k, x); },
      remove: k => { self.ctrlDados.delete(k); self.ctrlMudou.set(k, null); }
    };
  }
  getSheetByName(n) {
    if (this.abas[n]) return this.abas[n];
    if (TRANSITORIAS.includes(n)) return (this.abas[n] = new Aba(n, [], [], [], { transitoria: true }));
    return null;
  }
  insertSheet(n) { return this.getSheetByName(n) || (this.abas[n] = new Aba(n, [], [], [], { transitoria: true })); }
  getSheets() { return Object.values(this.abas); }
  deleteSheet() {}
  getId() { return 'd1'; } getName() { return 'WMS TPC'; } getUrl() { return ''; } toast() {}

  /** Comandos SQL do que mudou nas abas. */
  comandos() {
    const db = this.db, cmds = [], novasColunas = [];
    Object.values(this.abas).forEach(a => {
      if (a.transitoria || !a.mudou) return;
      const esq = ESQUEMA[a.nome] || [];
      const cab = a.cab.map(c => String(c == null ? '' : c).trim());
      cab.forEach(c => { if (c && !esq.includes(c) && !novasColunas.some(x => x[0] === a.nome && x[1] === c)) novasColunas.push([a.nome, c]); });
      const cols = []; cab.forEach((c, i) => { if (c && !cols.some(x => x[0] === c)) cols.push([c, i]); });
      const vivos = new Set();
      a.linhas.forEach((l, i) => {
        const id = a.ids[i];
        const vazia = cols.every(([, k]) => paraBanco(l[k]) === null);
        if (vazia) { if (id != null && !a.parcial) cmds.push(db.prepare('DELETE FROM ' + q(a.nome) + ' WHERE _id = ?').bind(id)); return; }
        if (id == null) {
          cmds.push(db.prepare('INSERT INTO ' + q(a.nome) + ' (' + cols.map(x => q(x[0])).join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')').bind(...cols.map(([, k]) => paraBanco(l[k]))));
          return;
        }
        vivos.add(id);
        if (a.soAnexar) return;
        const o = a.orig.get(id) || [];
        const mud = cols.filter(([c, k]) => !(a.parcial || []).includes(c) && paraBanco(l[k]) !== paraBanco(o[k]));
        if (mud.length) cmds.push(db.prepare('UPDATE ' + q(a.nome) + ' SET ' + mud.map(([c]) => q(c) + ' = ?').join(', ') + ' WHERE _id = ?').bind(...mud.map(([, k]) => paraBanco(l[k])), id));
      });
      if (!a.soAnexar) a.orig.forEach((_, id) => { if (!vivos.has(id) && !a.ids.includes(id)) cmds.push(db.prepare('DELETE FROM ' + q(a.nome) + ' WHERE _id = ?').bind(id)); });
    });
    return { cmds, novasColunas };
  }
  /** Grava. Lança {conflito:true} se outro usuário gravou desde a leitura. */
  async gravar() {
    const db = this.db, { cmds, novasColunas } = this.comandos();
    if (novasColunas.length) {
      // uma a uma: se outra instância já criou a coluna, segue
      for (const [t, c] of novasColunas) {
        try { await db.prepare('ALTER TABLE ' + q(t) + ' ADD COLUMN ' + q(c)).run(); }
        catch (e) { if (!/duplicate column/i.test(String(e && e.message || e))) throw e; }
      }
      ESQ_VER = String(Date.now());
      await db.prepare('INSERT INTO Controle (chave, valor) VALUES (\'esquema\', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').bind(ESQ_VER).run();
      await esquema(db, true); return this.gravar();
    }
    const ctrl = [];
    this.ctrlMudou.forEach((x, k) => {
      ctrl.push(x === null ? db.prepare('DELETE FROM Controle WHERE chave = ?').bind(k)
        : db.prepare('INSERT INTO Controle (chave, valor, expira) VALUES (?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, expira = excluded.expira').bind(k, x.v, x.e));
    });
    if (cmds.length) {
      const guarda = [
        db.prepare("INSERT INTO Controle (chave, valor) SELECT 'conflito', 'x' WHERE (SELECT valor FROM Controle WHERE chave = 'versao') IS NOT ?").bind(this.versao),
        db.prepare("UPDATE Controle SET valor = CAST(CAST(valor AS INTEGER) + 1 AS TEXT) WHERE chave = 'versao'")
      ];
      try { await db.batch(guarda.concat(cmds, ctrl)); }
      catch (e) { if (/UNIQUE|constraint/i.test(String(e.message || e))) { const x = new Error('conflito'); x.conflito = true; throw x; } throw e; }
    } else if (ctrl.length) await db.batch(ctrl);
    return { comandos: cmds.length };
  }
}
export { DataSP };
