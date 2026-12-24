// Layout (planta 2D): gravação, validações, concorrência e permissão
// (node cloudflare/teste/teste7.mjs, depois de gerar.mjs)
import { readFileSync } from 'node:fs';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const DB = d1Falso(); DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('') } }, ctx = { waitUntil() {} };
{ const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, [])); app.configurarPlanilha(); app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'segredo1', trocarSenha: false }, { nome: 'teste' }); await pl.gravar(); }
const post = async (acao, dados, token) => (await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx)).json();
const T = (await post('login', { usuario: 'admin', senha: 'segredo1' })).token;
let falhas = 0;
const ok = (nome, r, esperaOk = true, trecho) => {
  const passou = !!r.ok === esperaOk && (!trecho || String(r.erro || '').includes(trecho) || (r.erros || []).some(e => e.includes(trecho)));
  if (!passou) falhas++;
  console.log((passou ? 'ok   ' : 'FALHA') + ' ' + nome + (r.erro ? ' → ' + r.erro : '') + (!passou && r.erros ? ' ' + JSON.stringify(r.erros) : ''));
};
const p = (acao, dados) => post(acao, dados, T);
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const sql = (q, ...a) => DB.raw.prepare(q).all(...a);

await p('salvarArea', { area: 'AL1', descricao: 'Almox', tipo: 'Armazenagem', estrutura: [{ nome: 'Coluna', digitos: 1 }, { nome: 'Nível', digitos: 2 }] });
await p('gerarEnderecos', { area: 'AL1', faixas: [{ de: 'A', ate: 'B' }, { de: '1', ate: '6' }] });
const est = (id, chave, x) => ({ id, tipo: 'estante', x, y: 1, w: 2.25, p: 0.5, h: 2, rot: 0, nome: 'AL1-' + chave, dep: 'AL1', chave });
const base = { planta: 'ALMOX', descricao: 'Almoxarifado', largura: 12, comprimento: 8 };

ok('nova planta', await p('salvarLayout', Object.assign({ novo: true, versao: 0, pecas: [est('a', 'A', 1), est('b', 'B', 4), { id: 'pa', tipo: 'parede', x: 0, y: 0, w: 12, p: 0.15 }] }, base)));
let d = await p('dados', {});
const L = (d.layouts || [])[0] || {};
ok('vem nos dados', { ok: L['Planta'] === 'ALMOX' && JSON.parse(L['Peças']).length === 3 && Number(L['Versão']) === 1 });
ok('código repetido', await p('salvarLayout', Object.assign({ novo: true, versao: 0, pecas: [] }, base)), false, 'Já existe');
ok('versão antiga recusada', await p('salvarLayout', Object.assign({ versao: 0, pecas: [] }, base)), false, 'foi alterada');
ok('mesma estante duas vezes', await p('salvarLayout', Object.assign({ versao: 1, pecas: [est('a', 'A', 1), est('c', 'A', 5)] }, base)), false, 'já está ligado');
ok('depósito inexistente', await p('salvarLayout', Object.assign({ versao: 1, pecas: [Object.assign(est('a', 'A', 1), { dep: 'XYZ' })] }, base)), false, 'não existe');
ok('tipo inválido', await p('salvarLayout', Object.assign({ versao: 1, pecas: [{ id: 'x', tipo: 'mesa', x: 1, y: 1, w: 1, p: 1 }] }, base)), false, 'tipo inválido');
ok('medida fora do limite', await p('salvarLayout', Object.assign({ versao: 1, pecas: [{ id: 'x', tipo: 'corredor', x: 1, y: 1, w: 0, p: 1 }] }, base)), false, 'fora do limite');
ok('sala sem medida', await p('salvarLayout', Object.assign({ versao: 1, pecas: [] }, base, { largura: 0 })), false, 'pelo menos 1 m');
ok('atualiza (versão 2)', await p('salvarLayout', Object.assign({ versao: 1, pecas: [est('a', 'A', 1)] }, base)));
ok('outra planta não repete estante', await p('salvarLayout', { planta: 'SALA2', descricao: 'Sala 2', largura: 5, comprimento: 5, novo: true, versao: 0, pecas: [est('z', 'A', 1)] }), false, 'planta ALMOX');
ok('outra planta com a estante livre', await p('salvarLayout', { planta: 'SALA2', descricao: 'Sala 2', largura: 5, comprimento: 5, novo: true, versao: 0, pecas: [est('z', 'B', 1)] }));
ok('cores das peças de referência', await p('salvarLayout', Object.assign({ versao: 2, pecas: [Object.assign(est('a', 'A', 1), { cor: '#00ff00' }), { id: 'pa', tipo: 'parede', x: 0, y: 0, w: 12, p: 0.15, cor: '#AA0000' }, { id: 'co', tipo: 'corredor', x: 0, y: 3, w: 6, p: 1.2, cor: 'vermelho' }] }, base)));
{ const ps = JSON.parse((await p('dados', {})).layouts.find(x => x['Planta'] === 'ALMOX')['Peças']);
  ok('cor gravada só na válida e só em referência', { ok: ps.find(x => x.id === 'pa').cor === '#aa0000' && !ps.find(x => x.id === 'co').cor && !ps.find(x => x.id === 'a').cor }); }
d = await p('dados', {});
ok('duas plantas', { ok: d.layouts.length === 2 && Number(d.layouts.find(x => x['Planta'] === 'ALMOX')['Versão']) === 3 });
ok('endereços intactos', { ok: d.locais.filter(l => l['Área'] === 'AL1').length === 12 });

// permissão: perfil Consulta vê, mas não salva nem exclui
await p('salvarUsuario', { usuario: 'leitor', nome: 'Leitor', perfil: 'Consulta', senha: 'segredo2', trocarSenha: false });
const T2 = (await post('login', { usuario: 'leitor', senha: 'segredo2' })).token;
const d2 = await post('dados', {}, T2);
ok('leitura vê as plantas', { ok: d2.ok && d2.layouts.length === 2 });
ok('leitura não salva', await post('salvarLayout', Object.assign({ versao: 3, pecas: [] }, base), T2), false);
ok('leitura não exclui', await post('excluirLayout', { planta: 'SALA2' }, T2), false);
ok('exclui planta', await p('excluirLayout', { planta: 'SALA2' }));
ok('excluir inexistente', await p('excluirLayout', { planta: 'SALA2' }), false, 'não encontrada');

console.log(falhas ? falhas + ' falha(s)' : 'Tudo certo');
process.exit(falhas ? 1 : 0);
