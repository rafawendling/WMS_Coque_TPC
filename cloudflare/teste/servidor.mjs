// Servidor local para conferir as telas: site da pasta do repositório + /api no Worker com D1 falso (node:sqlite).
// Uso: node cloudflare/tools/gerar.mjs && node cloudflare/teste/servidor.mjs [porta] [arquivo.db]
// Na primeira vez cria o admin (login admin / senha tpc123) e alguns dados de exemplo.
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const PORTA = +(process.argv[2] || 8787), ARQ = process.argv[3] || '/tmp/wms-teste.db', RAIZ = new URL('../../', import.meta.url).pathname;
const novo = !existsSync(ARQ);
const DB = d1Falso(ARQ);
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('') } }, ctx = { waitUntil() {} };
const post = async (acao, dados, token) => (await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx)).json();
if (novo) {
  DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
  const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, []));
  app.configurarPlanilha(); app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'tpc123', trocarSenha: false }, { nome: 'Teste' });
  await pl.gravar();
  const T = (await post('login', { usuario: 'admin', senha: 'tpc123' })).token;
  await post('salvarArea', { area: 'AL1', descricao: 'Almoxarifado 1', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 2 }, { nome: 'Nível', digitos: 1 }] }, T);
  await post('gerarEnderecos', { area: 'AL1', faixas: [{ de: '1', ate: '3' }, { de: '1', ate: '3' }] }, T);
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
  for (const [desc, un, q] of [['ROLAMENTO 6204', 'UN', 40], ['GRAXA EP2 1 KG', 'UN', 12], ['PARAFUSO M10', 'CX', 5]]) {
    const r = await post('salvarMaterial', { descricao: desc, familia: 'Peças e componentes', unidade: un, minimo: 0, maximo: 0 }, T);
    await post('movimentar', { mov: 'E02', data: hoje, itens: [{ codigo: r.codigo, quantidade: q, valorUnitario: 10, local: 'AL1-01-1' }] }, T);
    if (desc === 'ROLAMENTO 6204') { // passa por outro endereço e volta (para a tela de posições históricas)
      await post('movimentar', { mov: 'T01', data: hoje, justificativa: 'teste', itens: [{ codigo: r.codigo, quantidade: 10, local: 'AL1-01-1', localDestino: 'AL1-02-1' }] }, T);
      await post('movimentar', { mov: 'T01', data: hoje, justificativa: 'teste', itens: [{ codigo: r.codigo, quantidade: 10, local: 'AL1-02-1', localDestino: 'AL1-01-1' }] }, T);
    }
  }
  // local padrão antigo: a migração da carga dos dados transforma em endereço fixo na estratégia
  DB.raw.prepare('UPDATE Materiais SET "Local" = ?').run('AL1-01-1');
}
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/json', '.json': 'application/json' };
createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api') {
    const corpo = await new Promise(ok => { let s = ''; req.on('data', c => s += c); req.on('end', () => ok(s)); });
    const r = await worker.fetch(new Request('https://x/api', { method: 'POST', body: corpo }), env, ctx);
    res.writeHead(r.status, { 'content-type': 'application/json' }); res.end(await r.text()); return;
  }
  if (url.pathname === '/config.js') { res.writeHead(200, { 'content-type': TIPOS['.js'] }); res.end("window.ALMOX_CONFIG = { nuvem: true, teste: true, apiUrl: '/api' };"); return; }
  let p = join(RAIZ, decodeURIComponent(url.pathname)); if (existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
  if (!p.startsWith(RAIZ) || !existsSync(p)) { res.writeHead(404); res.end('não encontrado'); return; }
  res.writeHead(200, { 'content-type': TIPOS[extname(p)] || 'application/octet-stream' }); res.end(readFileSync(p));
}).listen(PORTA, () => console.log('WMS local em http://localhost:' + PORTA + ' (admin / tpc123) · banco ' + ARQ));
