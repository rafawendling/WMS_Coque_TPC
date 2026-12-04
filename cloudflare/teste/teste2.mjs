import { readFileSync } from 'node:fs';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const DB = d1Falso(); DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('') } }, ctx = { waitUntil() {} };
{ const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, [])); app.configurarPlanilha(); app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'segredo1', trocarSenha: false }, { nome: 'T' }); await pl.gravar(); }
const post = async (acao, dados, token) => (await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx)).json();
const T = (await post('login', { usuario: 'admin', senha: 'segredo1' })).token;
console.log(JSON.stringify(await post('salvarArea', { area: 'DEP', descricao: 'Dep', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 3 }, { nome: 'Box', digitos: 2 }] }, T)));
console.log(JSON.stringify(await post('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '2' }, { de: 'a', ate: 'c' }] }, T)));
console.log(JSON.stringify(await post('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '1' }, { de: 'Y', ate: 'AB' }] }, T)));
console.log(JSON.stringify(await post('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '1' }, { de: 'A', ate: 'AAA' }] }, T)));
console.log(JSON.stringify(await post('gerarEnderecos', { area: 'DEP', faixas: [{ de: 'A', ate: '3' }, { de: '1', ate: '2' }] }, T)));
const d = await post('dados', {}, T); console.log(d.locais.filter(l => l['Área'] === 'DEP').map(l => l['Código'] + '[' + l['Posição 1'] + '/' + l['Posição 2'] + ']').join(' '));
