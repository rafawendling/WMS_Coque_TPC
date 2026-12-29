// WMS TPC · servidor na Cloudflare: roda a mesma regra do Code.gs sobre o banco D1.
import { criarApp } from './codigo.gen.js';
import { Planilha, esquema } from './planilha.js';
import { ambienteGAS, DESLOC_MS, formatarData } from './gas.js';
import { consultarCA, prepararMaterial, usuarioSessao, soDigitos, baseInfo, perfilSessao, cargaCaepi } from './caepi.js';
import { ehAcaoConjunto, acaoConjunto } from './conjuntos.js';
import { ehAcaoFds, acaoFds, paginaFds } from './fds.js';
import { ehAcaoArquivo, acaoArquivo } from './arquivos.js';

const JSON_H = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const resp = (o, status) => new Response(typeof o === 'string' ? o : JSON.stringify(o), { status: status || 200, headers: JSON_H });

/** Roda uma ação do Code.gs: carrega, executa, grava (tenta de novo se outro usuário gravou ao mesmo tempo). */
async function executar(env, ctx, fazer, opcCarga) {
  let ultimoErro;
  for (let t = 0; t < 4; t++) {
    const pl = await Planilha.carregar(env.DB, opcCarga);
    const emails = [];
    const app = criarApp(ambienteGAS(pl, pl.ctrl, emails));
    const r = fazer(app);
    try {
      await pl.gravar();
      if (emails.length) ctx.waitUntil(enviarEmails(env, emails));
      return r;
    } catch (e) { if (!e.conflito) throw e; ultimoErro = e; await new Promise(ok => setTimeout(ok, 50 + Math.random() * 150)); }
  }
  throw ultimoErro;
}

async function enviarEmails(env, emails) {
  if (!env.MAIL_URL) { console.log('E-mails não enviados (MAIL_URL não configurado):', emails.map(e => e.subject).join(' | ')); return; }
  for (const e of emails) {
    try { await fetch(env.MAIL_URL, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ chave: env.MAIL_CHAVE || '', email: e }) }); }
    catch (x) { console.error('Falha ao enviar e-mail: ' + x); }
  }
}

// ------------------------------------------------------------------ migração da planilha (Apps Script) para o D1
const ORDEM_MIGRACAO = ['Config', 'Familias', 'CentrosCusto', 'CentrosCustoHist', 'Pessoas', 'Areas', 'Locais', 'CAs', 'Materiais', 'Perfis', 'Usuarios', 'AlertasEmail',
  'Movimentacoes', 'MovArquivo', 'SaldoAbertura', 'Arquivamentos', 'Inventarios', 'InventarioItens', 'Solicitacoes', 'Ferramentas', 'Fechamentos', 'FechamentoSaldo', 'FechamentoConsumo', 'Assinaturas'];
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
function valorMigrado(v) {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'string' && ISO.test(v)) {
    const d = new Date(new Date(v).getTime() - DESLOC_MS);
    return formatarData(d, d.getUTCHours() || d.getUTCMinutes() || d.getUTCSeconds() ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
  }
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  return v;
}
async function chamarOrigem(url, corpo) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain;charset=utf-8' }, body: JSON.stringify(corpo), redirect: 'follow' });
  const t = await r.text();
  try { return JSON.parse(t); } catch (e) { return { ok: false, erro: 'Resposta inválida da planilha (' + r.status + '): ' + t.slice(0, 200) }; }
}
async function adminNovo(env, token) {
  if (!token) return false;
  const s = await env.DB.prepare("SELECT valor FROM Controle WHERE chave = ? AND (expira IS NULL OR expira > ?)").bind('cache:sess_' + token, Date.now()).first();
  if (!s) return false;
  const u = await env.DB.prepare('SELECT "Perfil" AS p, "Ativo" AS a FROM "Usuarios" WHERE lower("Usuário") = lower(?)').bind(s.valor).first();
  return !!u && u.p === 'Administrador' && /^s/i.test(String(u.a));
}
async function migrar(env, d) {
  const db = env.DB;
  if (d.passo === 'login') {
    const n = await db.prepare('SELECT count(*) AS n FROM "Usuarios"').first();
    if (n.n > 0 && !(await adminNovo(env, d.tokenNovo))) return { ok: false, erro: 'Este banco já tem dados. Para migrar de novo, entre antes no sistema novo como Administrador.' };
    if (!/^https:\/\/script\.google\.com\//.test(String(d.origem || ''))) return { ok: false, erro: 'Informe o endereço do Apps Script (https://script.google.com/…/exec).' };
    const r = await chamarOrigem(d.origem, { acao: 'login', dados: { usuario: d.usuario, senha: d.senha } });
    if (!r.ok) return { ok: false, erro: 'Planilha: ' + r.erro };
    if (r.eu.perfil !== 'Administrador') return { ok: false, erro: 'Use um usuário Administrador da planilha.' };
    const id = crypto.randomUUID();
    await db.prepare("INSERT INTO Controle (chave, valor, expira) VALUES (?, ?, ?)").bind('mig:' + id, JSON.stringify({ origem: d.origem, token: r.token }), Date.now() + 2 * 3600e3).run();
    return { ok: true, id, abas: ORDEM_MIGRACAO };
  }
  const s = await db.prepare("SELECT valor FROM Controle WHERE chave = ? AND expira > ?").bind('mig:' + d.id, Date.now()).first();
  if (!s) return { ok: false, erro: 'Migração expirada. Comece de novo.' };
  const m = JSON.parse(s.valor);
  if (d.passo === 'limpar') {
    const esq = await esquema(db, true);
    await db.batch(Object.keys(esq).map(t => db.prepare('DELETE FROM "' + t + '"')).concat([db.prepare("DELETE FROM Controle WHERE chave LIKE 'cache:%' OR chave LIKE 'prop:%'")]));
    return { ok: true };
  }
  if (d.passo === 'aba') {
    const qtd = d.aba === 'Assinaturas' ? 40 : 400;
    const r = await chamarOrigem(m.origem, { acao: 'exportarAba', token: m.token, dados: { aba: d.aba, inicio: d.inicio || 0, quantidade: qtd } });
    if (!r.ok) return { ok: false, erro: 'Planilha (' + d.aba + '): ' + r.erro };
    if (!r.cab || !r.cab.length) return { ok: true, total: 0, feitas: 0, fim: true };
    let esq = await esquema(db);
    if (!esq[d.aba]) return { ok: true, total: 0, feitas: 0, fim: true, aviso: 'Tabela ' + d.aba + ' não existe no banco; ignorada.' };
    const cab = r.cab.map(c => String(c).trim());
    const novas = cab.filter((c, i) => c && cab.indexOf(c) === i && !esq[d.aba].includes(c));
    if (novas.length) { await db.batch(novas.map(c => db.prepare('ALTER TABLE "' + d.aba + '" ADD COLUMN "' + c.replace(/"/g, '""') + '"'))); esq = await esquema(db, true); }
    const cols = []; cab.forEach((c, i) => { if (c && !cols.some(x => x[0] === c)) cols.push([c, i]); });
    const linhas = r.linhas.filter(l => l.some(v => v !== '' && v !== null));
    const sql = 'INSERT INTO "' + d.aba + '" (' + cols.map(x => '"' + x[0].replace(/"/g, '""') + '"').join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')';
    if (linhas.length) await db.batch(linhas.map(l => db.prepare(sql).bind(...cols.map(([, i]) => valorMigrado(l[i])))));
    const feitas = (d.inicio || 0) + r.linhas.length;
    return { ok: true, total: r.total, feitas, gravadas: linhas.length, fim: feitas >= r.total };
  }
  if (d.passo === 'concluir') {
    await db.prepare("DELETE FROM Controle WHERE chave = ?").bind('mig:' + d.id).run();
    const esq = await esquema(db, true), nomes = Object.keys(esq);
    const c = await db.batch(nomes.map(t => db.prepare('SELECT count(*) AS n FROM "' + t + '"')));
    const contagem = {}; nomes.forEach((t, i) => { contagem[t] = c[i].results[0].n; });
    return { ok: true, contagem };
  }
  return { ok: false, erro: 'Passo desconhecido.' };
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/api/saude') {
      let tabelas = null, erro = null;
      try { tabelas = Object.keys(await esquema(env.DB, true)).length; } catch (e) { erro = String(e.message || e); }
      return resp({ ok: !erro, servico: 'WMS TPC · Almoxarifado', ambiente: env.AMBIENTE, tabelas, erro, agora: new Date().toISOString() });
    }
    if (url.pathname === '/api/migrar' && req.method === 'POST') {
      try { return resp(await migrar(env, await req.json())); } catch (e) { return resp({ ok: false, erro: String(e.message || e) }); }
    }
    if (url.pathname === '/api' && req.method === 'POST') {
      let corpo = await req.text();
      let acao = '', pedido; try { pedido = JSON.parse(corpo); acao = pedido.acao; } catch (e) { return resp({ ok: false, erro: 'Requisição inválida.' }); }
      const t0 = Date.now();
      try {
        // ferramentas: fotos, composição dos conjuntos e faltas de peças (tabelas próprias)
        if (ehAcaoConjunto(acao)) return resp(await acaoConjunto(env.DB, acao, Object.assign({}, pedido.dados || {}, { __token: pedido.token })));
        // produtos químicos: arquivos das FDS (tabela própria, em partes)
        if (ehAcaoFds(acao)) return resp(await acaoFds(env.DB, acao, Object.assign({}, pedido.dados || {}, { __token: pedido.token })));
        // Gestão → Arquivos: última versão de PDFs, apresentações etc. (tabelas próprias, em partes)
        if (ehAcaoArquivo(acao)) return resp(await acaoArquivo(env.DB, acao, Object.assign({}, pedido.dados || {}, { __token: pedido.token })));
        // CA: consulta na base do CAEPI (fora do Code.gs, porque a base é grande demais para a "planilha")
        if (acao === 'consultarCA') {
          if (!(await usuarioSessao(env.DB, pedido.token))) return resp({ ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' });
          return resp(await consultarCA(env.DB, pedido.dados || {}));
        }
        if (acao === 'caepiInfo') {
          if (!(await usuarioSessao(env.DB, pedido.token))) return resp({ ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' });
          return resp({ ok: true, info: await baseInfo(env.DB) });
        }
        if (acao === 'caepiCarga') {
          const p = await perfilSessao(env.DB, pedido.token);
          if (!p) return resp({ ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' });
          if (p.perfil !== 'Administrador') return resp({ ok: false, erro: 'Só o Administrador pode enviar a base do CAEPI.' });
          return resp(await cargaCaepi(env.DB, pedido.dados || {}, p.usuario));
        }
        // preferências de tela do usuário (largura das colunas): valem em todos os aparelhos
        if (acao === 'lerPrefs' || acao === 'salvarPrefs') {
          const u = await usuarioSessao(env.DB, pedido.token);
          if (!u) return resp({ ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' });
          const chave = 'pref:' + String(u).toLowerCase();
          const atual = await env.DB.prepare('SELECT valor FROM Controle WHERE chave = ?').bind(chave).first();
          let prefs = {}; try { prefs = JSON.parse((atual && atual.valor) || '{}') || {}; } catch (e) { prefs = {}; }
          if (acao === 'lerPrefs') return resp({ ok: true, prefs });
          const et = pedido.dados && pedido.dados.etiquetas;
          if (et && typeof et === 'object' && et.modelos && typeof et.modelos === 'object') {
            const LIM = { w: [5, 210], h: [5, 297], cols: [1, 12], rows: [1, 40], top: [0, 60], left: [0, 60], gap: [0, 60], gapY: [0, 60] };
            const modelos = {};
            ['a4354', 'pers'].forEach(m => {
              const c = et.modelos[m]; if (!c || typeof c !== 'object') return;
              const o = {};
              Object.keys(LIM).forEach(k => { const v = c[k]; if (v != null && v !== '' && !isNaN(Number(v))) o[k] = Math.max(LIM[k][0], Math.min(LIM[k][1], Math.round(Number(v) * 100) / 100)); });
              const us = Array.isArray(c.usadas) ? c.usadas.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < 480) : [];
              o.usadas = Array.from(new Set(us)).sort((x, y) => x - y);
              modelos[m] = o;
            });
            prefs.etiquetas = { modelo: et.modelo === 'pers' ? 'pers' : 'a4354', modelos, patFormato: et.patFormato === 'compacta' ? 'compacta' : 'inteira' };
          }
          // último tamanho de etiqueta escolhido, por tipo
          const te = pedido.dados && pedido.dados.tamEtq;
          if (te && typeof te === 'object') {
            prefs.tamEtq = prefs.tamEtq || {};
            ['material', 'patrimonio', 'endereco'].forEach(k => { if (te[k]) prefs.tamEtq[k] = String(te[k]).slice(0, 40); });
          }
          const pn = pedido.dados && pedido.dados.paineis;
          if (Array.isArray(pn)) {
            const curto = (v, n) => String(v == null ? '' : v).slice(0, n);
            const mapa = (o, n) => { const r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 20).forEach(k => { if (o[k] != null && o[k] !== '') r[curto(k, 30)] = curto(o[k], n); }); return r; };
            prefs.paineis = pn.slice(0, 30).filter(v => v && curto(v.nome, 60).trim()).map(v => ({ id: curto(v.id, 20), nome: curto(v.nome, 60).trim(), ass: curto(v.ass, 20), preset: curto(v.preset, 10),
              de: curto(v.de, 10), ate: curto(v.ate, 10), comparar: v.comparar !== false, f: mapa(v.f, 120), frot: mapa(v.frot, 160), grp: mapa(v.grp, 20) }));
          }
          const novas = (pedido.dados && pedido.dados.colunas) || {};
          prefs.colunas = prefs.colunas || {};
          Object.keys(novas).slice(0, 50).forEach(k => {
            const v = novas[k];
            if (v && typeof v === 'object') {
              const limpo = {}; Object.keys(v).slice(0, 60).forEach(c => { const n = Math.round(Number(v[c])); if (n >= 30 && n <= 2000) limpo[String(c).slice(0, 80)] = n; });
              prefs.colunas[String(k).slice(0, 300)] = limpo;
            } else delete prefs.colunas[k];
          });
          const txt = JSON.stringify(prefs);
          if (txt.length > 60000) return resp({ ok: false, erro: 'Preferências grandes demais.' });
          await env.DB.prepare('INSERT OR REPLACE INTO Controle (chave, valor, expira) VALUES (?, ?, NULL)').bind(chave, txt).run();
          return resp({ ok: true });
        }
        if (acao === 'salvarMaterial' && pedido.dados && pedido.dados.ca) {
          if (!(await usuarioSessao(env.DB, pedido.token))) return resp({ ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' });
          pedido.dados.ca = soDigitos(pedido.dados.ca);
          const barrado = await prepararMaterial(env.DB, pedido.dados);
          if (barrado) return resp(barrado);
          corpo = JSON.stringify(pedido);
        }
        const saida = await executar(env, ctx, app => app.doPost({ postData: { contents: corpo } }),
          { semArquivo: acao !== 'arquivar', assinaturasCompletas: acao === 'assinaturas' });
        const r = resp(saida.texto);
        r.headers.set('x-tempo-ms', String(Date.now() - t0));
        return r;
      } catch (e) {
        console.error(acao, e && e.stack || e);
        return resp({ ok: false, erro: 'Erro no servidor: ' + String(e.message || e) });
      }
    }
    // página pública da FDS (QR da etiqueta do produto químico): sem login
    if (url.pathname.startsWith('/fds/') && req.method === 'GET') {
      try { await esquema(env.DB); return await paginaFds(env.DB, url.pathname); } catch (e) { console.error('fds', e && e.stack || e); return new Response('Erro ao abrir a FDS.', { status: 500 }); }
    }
    if (url.pathname.startsWith('/api')) return resp({ ok: false, erro: 'Endereço não encontrado.' }, 404);
    return env.ASSETS.fetch(req);
  },
  // resumo diário (7h de Brasília, segunda a sábado) e alertas
  async scheduled(evento, env, ctx) {
    await executar(env, ctx, app => app.resumoDiario(), {});
  }
};
