// Ferramentas: fotos (do material e, opcional, de cada patrimônio), composição dos conjuntos
// (jogo de chaves, soquetes…) e faltas de peças com a reposição. Fica fora do Code.gs: tabelas próprias no D1.
import { perfilSessao } from './caepi.js';

let PRONTO = false;
async function garantir(db) {
  if (PRONTO) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS ConjFotos (chave TEXT PRIMARY KEY, foto TEXT, mini TEXT, atualizado TEXT, por TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS ConjPartes (chave TEXT NOT NULL, n INTEGER NOT NULL, dados TEXT, PRIMARY KEY (chave, n))'),
    db.prepare('CREATE TABLE IF NOT EXISTS ConjComposicao (conjunto TEXT NOT NULL, ordem INTEGER NOT NULL, peca TEXT NOT NULL, qtd REAL NOT NULL, PRIMARY KEY (conjunto, ordem))'),
    db.prepare('CREATE TABLE IF NOT EXISTS ConjFaltas (id INTEGER PRIMARY KEY AUTOINCREMENT, pat TEXT NOT NULL, conjunto TEXT, peca TEXT NOT NULL, qtd REAL NOT NULL, ' +
      'data TEXT, doc TEXT, pessoa TEXT, registrado_em TEXT, registrado_por TEXT, reposta_em TEXT, rep_nf TEXT, rep_fornecedor TEXT, rep_valor REAL, rep_obs TEXT, reposto_por TEXT)')
  ]);
  PRONTO = true;
}

const agora = () => new Date().toISOString();
const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 200);
const ACOES = ['conjLer', 'conjFoto', 'conjSalvarFoto', 'conjSalvarComp', 'conjFalta', 'conjRepor'];
export const ehAcaoConjunto = a => ACOES.includes(a);

/** grava? Administrador, ou perfil com "Gravação" em algum dos módulos (colunas da tabela Perfis) */
async function podeGravar(db, perfil, modulos) {
  if (perfil === 'Administrador') return true;
  try {
    const r = await db.prepare('SELECT * FROM "Perfis" WHERE "Perfil" = ?').bind(perfil).first();
    // módulo novo ainda sem coluna na tabela Perfis: vale o nível do módulo de origem
    const val = m => r[m] === undefined && ORIGEM[m] ? val(ORIGEM[m]) : r[m];
    return !!r && modulos.some(m => /^grav/i.test(String(val(m) || '')));
  } catch (e) { return false; }
}
const ORIGEM = { 'Empréstimo de EPC': 'Entrega de EPI', 'Equipamentos de apoio (empréstimo)': 'Ferramentas (empréstimo)' };
const MOD_FERR = ['Ferramentas (empréstimo)', 'Empréstimo de EPC', 'Equipamentos de apoio (empréstimo)'], MOD_CAD = ['Cadastro · Materiais e CAs'].concat(MOD_FERR);

export async function acaoConjunto(db, acao, d) {
  d = d || {};
  const p = await perfilSessao(db, d.__token);
  if (!p) return { ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' };
  await garantir(db);

  if (acao === 'conjLer') {
    const [f, c, x] = await db.batch([
      db.prepare('SELECT chave, mini FROM ConjFotos'),
      db.prepare('SELECT conjunto, ordem, peca, qtd FROM ConjComposicao ORDER BY conjunto, ordem'),
      db.prepare('SELECT * FROM ConjFaltas ORDER BY id DESC LIMIT 3000')
    ]);
    const fotos = {}; f.results.forEach(r => { fotos[r.chave] = r.mini; });
    return { ok: true, fotos, comp: c.results, faltas: x.results };
  }
  if (acao === 'conjFoto') {
    const ch = txt(d.chave, 80);
    const r = await db.prepare('SELECT foto, atualizado, por FROM ConjFotos WHERE chave = ?').bind(ch).first();
    let foto = r ? r.foto : null;
    // PDF grande: guardado em partes (ConjPartes); a coluna foto traz 'partes:<n>:<mime>'
    const m = /^partes:(\d+):([\w/.+-]+)$/.exec(foto || '');
    if (m) {
      const ps = await db.prepare('SELECT dados FROM ConjPartes WHERE chave = ? ORDER BY n').bind(ch).all();
      foto = 'data:' + m[2] + ';base64,' + ps.results.map(x => x.dados).join('');
    }
    return { ok: true, foto,  atualizado: r ? r.atualizado : null, por: r ? r.por : null };
  }

  const mods = acao === 'conjSalvarComp' || (acao === 'conjSalvarFoto' && /^M:/.test(d.chave || '')) ? MOD_CAD : MOD_FERR;
  if (!(await podeGravar(db, p.perfil, mods))) return { ok: false, erro: 'Seu perfil não pode alterar ferramentas.' };

  if (acao === 'conjSalvarFoto') {
    const chave = txt(d.chave, 80);
    if (!/^(M|U|I|C):[A-Z0-9-]+$/i.test(chave)) return { ok: false, erro: 'Foto sem item.' };
    if (!d.foto) { await db.batch([db.prepare('DELETE FROM ConjFotos WHERE chave = ?').bind(chave), db.prepare('DELETE FROM ConjPartes WHERE chave = ?').bind(chave)]); return { ok: true }; }
    const foto = String(d.foto);
    // certificado de inspeção/calibração (I:) também aceita PDF, até 10 MB, guardado em partes
    if (/^I:/i.test(chave) && /^data:application\/pdf;base64,/.test(foto)) {
      const b64 = foto.slice(foto.indexOf(',') + 1);
      if (b64.length > 14000000) return { ok: false, erro: 'PDF grande demais (máximo 10 MB).' };
      const TAM = 700000, partes = [];
      for (let i = 0; i < b64.length; i += TAM) partes.push(b64.slice(i, i + TAM));
      await db.batch([db.prepare('DELETE FROM ConjPartes WHERE chave = ?').bind(chave)].concat(
        partes.map((x, i) => db.prepare('INSERT INTO ConjPartes (chave, n, dados) VALUES (?, ?, ?)').bind(chave, i, x)),
        [db.prepare('INSERT OR REPLACE INTO ConjFotos (chave, foto, mini, atualizado, por) VALUES (?, ?, ?, ?, ?)').bind(chave, 'partes:' + partes.length + ':application/pdf', 'pdf', agora(), p.usuario)]));
      return { ok: true };
    }
    const mini = String(d.mini || '');
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(foto) || !/^data:image\//.test(mini)) return { ok: false, erro: 'Imagem inválida.' };
    if (foto.length > 1400000 || mini.length > 80000) return { ok: false, erro: 'Imagem grande demais.' };
    await db.batch([db.prepare('DELETE FROM ConjPartes WHERE chave = ?').bind(chave),
      db.prepare('INSERT OR REPLACE INTO ConjFotos (chave, foto, mini, atualizado, por) VALUES (?, ?, ?, ?, ?)').bind(chave, foto, mini, agora(), p.usuario)]);
    return { ok: true };
  }
  if (acao === 'conjSalvarComp') {
    const conj = txt(d.conjunto, 40).toUpperCase();
    if (!conj) return { ok: false, erro: 'Conjunto sem código.' };
    const pecas = (Array.isArray(d.pecas) ? d.pecas : []).map(x => ({ peca: txt(x.peca, 120), qtd: Number(x.qtd) })).filter(x => x.peca && x.qtd > 0).slice(0, 300);
    await db.batch([db.prepare('DELETE FROM ConjComposicao WHERE conjunto = ?').bind(conj)].concat(
      pecas.map((x, i) => db.prepare('INSERT INTO ConjComposicao (conjunto, ordem, peca, qtd) VALUES (?, ?, ?, ?)').bind(conj, i + 1, x.peca, x.qtd))));
    return { ok: true, pecas: pecas.length };
  }
  if (acao === 'conjFalta') {
    const pat = txt(d.pat, 40).toUpperCase(), itens = (Array.isArray(d.itens) ? d.itens : []).map(x => ({ peca: txt(x.peca, 120), qtd: Number(x.qtd) })).filter(x => x.peca && x.qtd > 0);
    if (!pat || !itens.length) return { ok: false, erro: 'Informe o patrimônio e as peças que faltam.' };
    const quando = agora();
    await db.batch(itens.map(x => db.prepare('INSERT INTO ConjFaltas (pat, conjunto, peca, qtd, data, doc, pessoa, registrado_em, registrado_por) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(pat, txt(d.conjunto, 40).toUpperCase(), x.peca, x.qtd, txt(d.data, 10) || quando.slice(0, 10), txt(d.doc, 30), txt(d.pessoa, 120), quando, p.usuario)));
    return { ok: true, registradas: itens.length };
  }
  if (acao === 'conjRepor') {
    const ids = (Array.isArray(d.ids) ? d.ids : []).map(Number).filter(n => Number.isInteger(n) && n > 0);
    if (!ids.length) return { ok: false, erro: 'Escolha as peças repostas.' };
    const valor = d.valor === '' || d.valor == null || isNaN(Number(d.valor)) ? null : Number(d.valor);
    const r = await db.batch(ids.map(id => db.prepare('UPDATE ConjFaltas SET reposta_em = ?, rep_nf = ?, rep_fornecedor = ?, rep_valor = ?, rep_obs = ?, reposto_por = ? WHERE id = ? AND reposta_em IS NULL')
      .bind(txt(d.data, 10) || agora().slice(0, 10), txt(d.nf, 40), txt(d.fornecedor, 120), valor == null ? null : Math.round(valor / ids.length * 100) / 100, txt(d.obs, 300), p.usuario, id)));
    return { ok: true, repostas: r.reduce((s, x) => s + (x.meta && x.meta.changes || 0), 0) };
  }
  return { ok: false, erro: 'Ação desconhecida.' };
}
