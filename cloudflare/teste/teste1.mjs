import { readFileSync } from 'node:fs';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const DB = d1Falso();
DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('site') } };
const ctx = { waitUntil() {} };
// estrutura inicial + primeiro admin (como o menu 1 e 2 da planilha)
{
  const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, []));
  app.configurarPlanilha();
  app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'segredo1', trocarSenha: false }, { nome: 'Teste' });
  console.log('setup grava:', await pl.gravar());
}
const post = async (acao, dados, token) => { DB.conta.consultas = 0; const r = await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx); const j = await r.json(); j._ms = r.headers.get('x-tempo-ms'); j._q = DB.conta.consultas; return j; };
const lg = await post('login', { usuario: 'admin', senha: 'segredo1' });
console.log('login', lg.ok, lg.erro || '', lg.eu && lg.eu.perfil, 'q', lg._q);
const T = lg.token;
let d = await post('dados', {}, T);
console.log('dados', d.ok, d.erro || '', 'mats', d.materiais && d.materiais.length, 'perfis', d.perfis && d.perfis.length, 'cfg', Object.keys(d.config || {}).length, 'q', d._q);
console.log('fam', JSON.stringify(await post('salvarFamilia', { familia: 'Teste CF', prefixo: 'tst' }, T)).slice(0, 200));
console.log('local', JSON.stringify(await post('salvarLocal', { novo: true, area: 'GERAL' }, T)).slice(0, 200));
console.log('mat', JSON.stringify(await post('salvarMaterial', { descricao: 'estopa', familia: 'Teste CF', unidade: 'KG', local: 'GERAL', minimo: 1, maximo: 10 }, T)).slice(0, 200));
d = await post('dados', {}, T);
const cod = d.materiais[0] && d.materiais[0]['Código'];
console.log('cod', cod, d.materiais[0] && d.materiais[0]['Descrição'], 'locais', d.locais.map(l => l['Código']).join(','));
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
console.log('E01', JSON.stringify(await post('movimentar', { mov: 'E01', data: hoje, nf: '123', fornecedor: 'X', itens: [{ codigo: cod, quantidade: 5, valorUnitario: 10, local: 'GERAL' }] }, T)).slice(0, 200));
console.log('S01', JSON.stringify(await post('movimentar', { mov: 'S01', data: hoje, pessoa: 'FULANO', destino: (d.destinos[0] || {})['Código'] || '', itens: [{ codigo: cod, quantidade: 2, local: 'GERAL' }] }, T)).slice(0, 300));
d = await post('dados', {}, T);
console.log('movs', d.movimentacoes.length, d.movimentacoes.map(m => m['Cód. mov.'] + ':' + m['Quantidade'] + ':' + m['Data'] + ':' + m['Registrado em']).join(' | '));
console.log('mat custo', d.materiais[0]['Último custo'], d.materiais[0]['Data do último custo']);
console.log('saida', d._ms, 'ms', 'q', d._q, 'leituras total', DB.conta.leituras, 'escritas', DB.conta.escritas);
console.log('sair', JSON.stringify(await post('sair', {}, T)));
console.log('dados após sair', (await post('dados', {}, T)).erro);
