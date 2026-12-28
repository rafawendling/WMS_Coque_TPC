// Tamanhos de etiqueta com folha adesiva: base antiga (sem a coluna Formato e sem folha), padrão, formato e último tamanho do usuário
// (node cloudflare/teste/teste10.mjs, depois de gerar.mjs)
import { readFileSync } from 'node:fs';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const DB = d1Falso(); DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('') } }, ctx = { waitUntil() {} };
DB.raw.exec('CREATE TABLE IF NOT EXISTS "TamanhosEtiqueta" (_id INTEGER PRIMARY KEY, "ID","Nome","Tipo","Largura","Altura","Mídia","DPI","Campos","Padrão","Ativo","Alterado em","Alterado por")');
DB.raw.exec(`INSERT INTO "TamanhosEtiqueta" VALUES (1,'TE-0001-fab0','A4 80','material',80,50,'a4','','[]','Sim','Sim','',''),(2,'TE-0004-fab0','A4 50','patrimonio',50,20,'a4','','["x","desc"]','Sim','Sim','','')`);
{ const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, [])); app.configurarPlanilha(); app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'segredo1', ativo: true, novo: true }, { usuario: 's', nome: 'S', perfil: 'Administrador' }); await pl.gravar(); DB.raw.exec('UPDATE "Usuarios" SET "Trocar senha" = \'Não\''); }
const post = async (acao, dados, token) => (await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx)).json();
const T = (await post('login', { usuario: 'admin', senha: 'segredo1' })).token, p = (a, d) => post(a, d, T);
let falhas = 0; const ok = (n, c, x) => { if (!c) falhas++; console.log((c ? 'ok   ' : 'FALHA') + ' ' + n + (c ? '' : ' ' + JSON.stringify(x))); };
const lista = async tp => (await p('dados', {})).tamanhosEtiqueta.filter(t => t.Tipo === tp), pad = l => l.filter(t => t['Padrão'] === 'Sim').map(t => t.ID).join();
let r = await p('salvarTamanhoEtiqueta', { id: 'P-patrimonio-folha-compacta', nome: 'Folha adesiva compacta', tipo: 'patrimonio', largura: 49.5, altura: 25.4, midia: 'folha', formato: 'compacta', campos: ['x', 'desc'], padrao: true, ativo: true });
let l = await lista('patrimonio');
ok('edita a compacta de fábrica', r.ok && l.length === 4, [r, l]); ok('compacta vira o único padrão', pad(l) === 'P-patrimonio-folha-compacta', l);
ok('formatos gravados', l.filter(t => t['Mídia'] === 'folha').map(t => t.Formato).join() === 'inteira,compacta,micro', l);
ok('A4 mantém os campos', l.find(t => t.ID === 'TE-0004-fab0').Campos === '["x","desc"]', l);
ok('outro tipo não muda', pad(await lista('material')) === 'TE-0001-fab0');
r = await p('salvarTamanhoEtiqueta', { id: 'TE-0001-fab0', nome: 'A4 80', tipo: 'material', largura: 80, altura: 50, midia: 'a4', campos: [], padrao: false, ativo: true }); l = await lista('material');
ok('salvar A4 sem padrão: folha é o padrão', r.ok && l.length === 2 && pad(l) === 'P-material-folha', [r, l]);
r = await p('salvarTamanhoEtiqueta', { id: 'TE-0001-fab0', nome: 'A4 80', tipo: 'material', largura: 80, altura: 50, midia: 'a4', campos: [], padrao: true, ativo: true }); l = await lista('material');
ok('A4 marcado como padrão tira o da folha', r.ok && l.length === 2 && pad(l) === 'TE-0001-fab0', [r, l]);
await p('salvarPrefs', { etiquetas: { modelo: 'a4354', modelos: { a4354: { usadas: [0, 1] } } } }); await p('salvarPrefs', { tamEtq: { patrimonio: 'X1' } }); await p('salvarPrefs', { tamEtq: { material: 'X2' } });
r = (await p('lerPrefs', {})).prefs;
ok('último tamanho por tipo, sem perder a folha', r.tamEtq.patrimonio === 'X1' && r.tamEtq.material === 'X2' && r.etiquetas.modelos.a4354.usadas.join() === '0,1', r);
console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo'); process.exit(falhas ? 1 : 0);
