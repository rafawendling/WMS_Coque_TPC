// Produtos químicos: FDS (Ficha com Dados de Segurança) por material e por fornecedor/fabricante.
// O cadastro (tabela FDS) é lido também pelo Code.gs, que bloqueia entrada e saída sem FDS.
// O arquivo fica em partes na tabela FdsPartes (fora da "planilha"), e a página pública /fds/<código-do-link>
// mostra as FDS do material sem login, para quem ler o QR da etiqueta.
import { perfilSessao } from './caepi.js';

const PARTE = 700000;               // caracteres base64 por linha do banco
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB por arquivo
const TIPOS = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const ACOES = ['fdsEnviar', 'fdsInativar'];
export const ehAcaoFds = a => ACOES.includes(a);

const agora = () => new Date().toISOString();
const txt = (v, n) => String(v == null ? '' : v).trim().slice(0, n || 200);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let PRONTO = false;
async function garantir(db) {
  if (PRONTO) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS FdsPartes (fds TEXT NOT NULL, n INTEGER NOT NULL, dados TEXT NOT NULL, PRIMARY KEY (fds, n))')
  ]);
  PRONTO = true;
}

/** grava? Administrador, ou perfil com "Gravação" em Químicos e FDS (sem a coluna ainda: o nível de Entrega de EPI) */
async function podeGravar(db, perfil) {
  if (perfil === 'Administrador') return true;
  try {
    const r = await db.prepare('SELECT * FROM "Perfis" WHERE "Perfil" = ?').bind(perfil).first();
    if (!r) return false;
    const v = r['Químicos e FDS'] === undefined ? r['Entrega de EPI'] : r['Químicos e FDS'];
    return /^grav/i.test(String(v || ''));
  } catch (e) { return false; }
}
const subirVersao = db => db.prepare("UPDATE Controle SET valor = CAST(CAST(valor AS INTEGER) + 1 AS TEXT) WHERE chave = 'versao'");

/** código público do link da FDS de um material (cria na primeira vez) */
async function tokenDe(db, codigo) {
  const r = await db.prepare('SELECT "Token" AS t FROM "FdsLinks" WHERE "Código" = ?').bind(codigo).first();
  if (r && r.t) return { token: r.t, novo: null };
  const b = new Uint8Array(12); crypto.getRandomValues(b);
  const token = Array.from(b, x => 'abcdefghijkmnpqrstuvwxyz23456789'[x % 32]).join('');
  return { token, novo: db.prepare('INSERT INTO "FdsLinks" ("Código", "Token") VALUES (?, ?)').bind(codigo, token) };
}

export async function acaoFds(db, acao, d) {
  d = d || {};
  const p = await perfilSessao(db, d.__token);
  if (!p) return { ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' };
  await garantir(db);
  if (!(await podeGravar(db, p.perfil))) return { ok: false, erro: 'Seu perfil não pode alterar as FDS (Químicos e FDS).' };

  if (acao === 'fdsEnviar') {
    const codigo = txt(d.codigo, 40).toUpperCase(), forn = txt(d.fornecedor, 120);
    if (!codigo || !forn) return { ok: false, erro: 'Informe o material e o fornecedor / fabricante.' };
    const mat = await db.prepare('SELECT "Código" AS c FROM "Materiais" WHERE "Código" = ?').bind(codigo).first();
    if (!mat) return { ok: false, erro: 'Material não encontrado: ' + codigo + '.' };
    const tipo = txt(d.tipo, 40).toLowerCase();
    if (!TIPOS[tipo]) return { ok: false, erro: 'A FDS deve ser PDF ou foto (JPG, PNG).' };
    const dados = String(d.dados || '').replace(/^data:[^,]*,/, '');
    if (!/^[A-Za-z0-9+/=]+$/.test(dados)) return { ok: false, erro: 'Arquivo inválido.' };
    const bytes = Math.floor(dados.length * 3 / 4);
    if (bytes > MAX_BYTES) return { ok: false, erro: 'Arquivo grande demais (máximo 10 MB).' };
    const ult = await db.prepare('SELECT MAX(CAST(SUBSTR("ID", 5) AS INTEGER)) AS n FROM "FDS"').first();
    const id = 'FDS-' + String(((ult && ult.n) || 0) + 1).padStart(6, '0');
    const quando = agora(), partes = Math.ceil(dados.length / PARTE);
    const tk = await tokenDe(db, codigo);
    const ops = [
      // a FDS anterior do mesmo fornecedor fica no histórico
      db.prepare('UPDATE "FDS" SET "Ativo" = \'Não\', "Substituída em" = ?, "Substituída por" = ? WHERE "Código" = ? AND lower(trim("Fornecedor")) = lower(?) AND "Ativo" = \'Sim\'').bind(quando, id, codigo, forn),
      db.prepare('INSERT INTO "FDS" ("ID", "Código", "Fornecedor", "Revisão", "Data da revisão", "Arquivo", "Tipo", "Tamanho", "Partes", "Ativo", "Enviado em", "Enviado por") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, \'Sim\', ?, ?)')
        .bind(id, codigo, forn, txt(d.revisao, 40), txt(d.data, 10), txt(d.nome, 160) || id + '.' + TIPOS[tipo], tipo, bytes, partes, quando, p.usuario)
    ];
    for (let i = 0; i < partes; i++) ops.push(db.prepare('INSERT INTO FdsPartes (fds, n, dados) VALUES (?, ?, ?)').bind(id, i, dados.slice(i * PARTE, (i + 1) * PARTE)));
    if (tk.novo) ops.push(tk.novo);
    ops.push(subirVersao(db));
    await db.batch(ops);
    return { ok: true, id, token: tk.token };
  }
  if (acao === 'fdsInativar') {
    const id = txt(d.id, 20).toUpperCase();
    const r = await db.batch([db.prepare('UPDATE "FDS" SET "Ativo" = \'Não\', "Substituída em" = ?, "Substituída por" = ? WHERE "ID" = ? AND "Ativo" = \'Sim\'').bind(agora(), 'retirada por ' + p.usuario, id), subirVersao(db)]);
    return r[0].meta.changes ? { ok: true } : { ok: false, erro: 'FDS não encontrada ou já retirada.' };
  }
  return { ok: false, erro: 'Ação desconhecida.' };
}

// ------------------------------------------------------------------ páginas públicas (QR da etiqueta)
const PAG = (titulo, corpo) => '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<meta name="robots" content="noindex"><title>' + esc(titulo) + '</title><style>body{font-family:Arial,Helvetica,sans-serif;margin:0;background:#f2f4f7;color:#1d1d1b}' +
  'header{background:#0047bb;color:#fff;padding:14px 18px}header b{font-size:20px;letter-spacing:.06em}header span{display:block;font-size:12px;opacity:.9;margin-top:2px}' +
  'main{max-width:640px;margin:0 auto;padding:16px}h1{color:#0047bb;font-size:19px;margin:6px 0 2px}.sub{color:#626261;font-size:13px;margin:0 0 14px}' +
  '.f{background:#fff;border:1px solid #d7dfee;border-left:5px solid #e8590c;padding:12px 14px;margin-bottom:10px}.f.ult{border-left-color:#0047bb}.f b{font-size:16px}' +
  '.f small{display:block;color:#626261;margin:3px 0 10px}.tag{display:inline-block;background:#0047bb;color:#fff;font-size:11px;font-weight:700;padding:2px 6px;margin-left:6px;vertical-align:middle}' +
  'a.btn{display:inline-block;background:#0047bb;color:#fff;text-decoration:none;font-weight:700;padding:10px 16px}.aviso{background:#fff4d6;border:1px solid #f0d58a;padding:10px 12px;font-size:13px;margin-top:14px}' +
  '</style></head><body><header><b>TPC</b><span>Ficha com Dados de Segurança (FDS)</span></header><main>' + corpo + '</main></body></html>';
const HTML_H = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };

export async function paginaFds(db, caminho) {
  const m = caminho.match(/^\/fds\/([a-z0-9]{8,40})(?:\/(FDS-\d{6}))?\/?$/i);
  if (!m) return new Response(PAG('FDS', '<h1>Endereço inválido</h1>'), { status: 404, headers: HTML_H });
  await garantir(db);
  const link = await db.prepare('SELECT "Código" AS c FROM "FdsLinks" WHERE "Token" = ?').bind(m[1].toLowerCase()).first().catch(() => null);
  if (!link) return new Response(PAG('FDS', '<h1>FDS não encontrada</h1><p class="sub">Confira a etiqueta ou procure o almoxarifado.</p>'), { status: 404, headers: HTML_H });
  if (m[2]) {
    const f = await db.prepare('SELECT "ID" AS id, "Tipo" AS tipo, "Arquivo" AS nome FROM "FDS" WHERE "ID" = ? AND "Código" = ?').bind(m[2].toUpperCase(), link.c).first();
    if (!f) return new Response(PAG('FDS', '<h1>FDS não encontrada</h1>'), { status: 404, headers: HTML_H });
    const ps = await db.prepare('SELECT dados FROM FdsPartes WHERE fds = ? ORDER BY n').bind(f.id).all();
    const b64 = ps.results.map(r => r.dados).join('');
    const bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'content-type': f.tipo, 'content-disposition': 'inline; filename="' + String(f.nome || f.id).replace(/[^\w.\- ]/g, '_') + '"', 'cache-control': 'private, max-age=300', 'x-robots-tag': 'noindex' } });
  }
  const [mat, lista, ult] = await db.batch([
    db.prepare('SELECT "Descrição" AS d FROM "Materiais" WHERE "Código" = ?').bind(link.c),
    db.prepare('SELECT "ID" AS id, "Fornecedor" AS forn, "Revisão" AS rev, "Data da revisão" AS dt, "Tipo" AS tipo FROM "FDS" WHERE "Código" = ? AND "Ativo" = \'Sim\' ORDER BY "Fornecedor"').bind(link.c),
    db.prepare('SELECT "FDS" AS forn FROM "Movimentacoes" WHERE "Código" = ? AND COALESCE("FDS", \'\') <> \'\' AND COALESCE("Status", \'Ativo\') <> \'Estornado\' ORDER BY "Data" DESC, _id DESC LIMIT 1').bind(link.c)
  ]).catch(async () => [await db.prepare('SELECT "Descrição" AS d FROM "Materiais" WHERE "Código" = ?').bind(link.c).all(),
    await db.prepare('SELECT "ID" AS id, "Fornecedor" AS forn, "Revisão" AS rev, "Data da revisão" AS dt, "Tipo" AS tipo FROM "FDS" WHERE "Código" = ? AND "Ativo" = \'Sim\' ORDER BY "Fornecedor"').bind(link.c).all(), { results: [] }]);
  const desc = mat.results[0] ? mat.results[0].d : '';
  const ultForn = ult.results[0] ? String(ult.results[0].forn).trim().toLowerCase() : '';
  const fs = lista.results.slice().sort((a, b) => (String(b.forn).trim().toLowerCase() === ultForn) - (String(a.forn).trim().toLowerCase() === ultForn));
  const dtBR = s => /^\d{4}-\d{2}-\d{2}/.test(s || '') ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '';
  const corpo = '<h1>' + esc(link.c) + ' · ' + esc(desc) + '</h1><p class="sub">Ficha com Dados de Segurança por fornecedor / fabricante</p>' +
    (fs.length ? fs.map(f => '<div class="f' + (String(f.forn).trim().toLowerCase() === ultForn ? ' ult' : '') + '"><b>' + esc(f.forn) + '</b>' +
      (String(f.forn).trim().toLowerCase() === ultForn ? '<span class="tag">último recebido</span>' : '') +
      '<small>' + esc([f.rev && 'Revisão ' + f.rev, dtBR(f.dt)].filter(Boolean).join(' · ') || 'Revisão não informada') + '</small>' +
      '<a class="btn" href="/fds/' + esc(m[1].toLowerCase()) + '/' + esc(f.id) + '" target="_blank" rel="noopener">Abrir FDS (' + (f.tipo === 'application/pdf' ? 'PDF' : 'imagem') + ')</a></div>').join('') :
      '<div class="f"><b>Nenhuma FDS cadastrada</b><small>Procure o almoxarifado ou o técnico de segurança.</small></div>') +
    '<p class="aviso">Em emergência: confira o fabricante no rótulo da embalagem e use a FDS dele.</p>';
  return new Response(PAG(link.c + ' · FDS', corpo), { headers: HTML_H });
}
