// WMS etapa 5: sugestão de saída FIFO/FEFO/LIFO (node cloudflare/teste/teste5.mjs, depois de gerar.mjs)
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
let falhas = 0;
const ok = (cond, txt, extra) => { console.log((cond ? 'OK   ' : 'FALHA') + ' ' + txt + (cond || extra === undefined ? '' : ' → ' + JSON.stringify(extra))); if (!cond) falhas++; };
const p = (acao, dados) => post(acao, dados, T);
const cfg = parametros => p('salvarConfigArmazenagem', { parametros });

await p('salvarArea', { area: 'DEP', descricao: 'Dep', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 3 }, { nome: 'Box', digitos: 2 }] });
await p('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '1' }, { de: 'a', ate: 'c' }] });
await p('salvarFamilia', { familia: 'GERAL', prefixo: 'GER' });
await p('salvarCentroCusto', { nome: 'MANUTENÇÃO' });
const A = 'DEP-001-A', B = 'DEP-001-B', Cc = 'DEP-001-C';
const mat = async (descricao, ctl, validade) => (await p('salvarMaterial', { descricao, familia: 'GERAL', unidade: 'UN', validade: !!validade, armaz: { controleSaida: ctl } })).codigo;
const FIFO = await mat('PARAFUSO', 'FIFO'), LIFO = await mat('LUVA', 'LIFO'), SEMC = await mat('BUCHA', ''), EMP = await mat('ARRUELA', 'FIFO');
ok(FIFO && LIFO && SEMC && EMP, 'materiais cadastrados');
await p('salvarEstrategia', { codigos: [SEMC], linhas: [{ tipoDeposito: 'DEP' }] }); // cria SEM_ESTRATEGIA e TRANSITORIO
const ent = (cod, q, loc, data, lote, val) => p('movimentar', { mov: 'E02', data, itens: [{ codigo: cod, quantidade: q, local: loc, lote: lote || '', validade: val || '' }] });
const saida = (itens, extra) => p('movimentar', Object.assign({ mov: 'S01', data: '2026-12-22', pessoa: 'JOAO', destino: 'MANUTENÇÃO', itens }, extra || {}));
await ent(FIFO, 5, A, '2026-12-01'); await ent(FIFO, 5, B, '2026-12-10');
await ent(LIFO, 5, A, '2026-12-01'); await ent(LIFO, 5, B, '2026-12-10');
await ent(SEMC, 5, A, '2026-12-01'); await ent(SEMC, 5, B, '2026-12-10');
await ent(EMP, 6, A, '2026-12-05'); await ent(EMP, 2, B, '2026-12-05');

// --- sem saldo por lote
let r = await cfg({ 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Bloquear' });
ok(r.ok, 'grava o controle de fora da ordem', r);
r = await saida([{ codigo: FIFO, quantidade: 1, local: B }]);
ok(r.ok, 'sugestão desligada: nada é conferido', r);
await cfg({ 'Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)': 'Sim', 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Avisar' });
r = await saida([{ codigo: FIFO, quantidade: 2, local: B }]);
ok(!r.ok && (r.avisosArmz || []).some(x => /fora da ordem FIFO/.test(x) && /DEP-001-A/.test(x)), 'FIFO fora da ordem avisa (sugere A)', r);
r = await saida([{ codigo: FIFO, quantidade: 2, local: B }], { confirmarArmz: true });
ok(r.ok, 'aviso aceito grava', r);
const obs = (await p('dados', {})).movimentacoes.filter(m => m['Documento'] === r.documento)[0]['Observação'];
ok(/fora da ordem/.test(obs), 'aviso fica na observação: ' + obs);
r = await saida([{ codigo: FIFO, quantidade: 6, local: A }]);
ok(!r.ok && /Saldo insuficiente/.test(r.erro || ''), 'saldo insuficiente continua valendo', r);
r = await saida([{ codigo: FIFO, quantidade: 5, local: A }, { codigo: FIFO, quantidade: 1, local: B }]);
ok(r.ok && !r.avisosArmz, 'FIFO na ordem (A inteiro + resto de B) sem aviso', r);
r = await saida([{ codigo: LIFO, quantidade: 1, local: A }]);
ok(!r.ok && (r.avisosArmz || []).some(x => /LIFO/.test(x) && /DEP-001-B/.test(x)), 'LIFO fora da ordem avisa (sugere B)', r);
r = await saida([{ codigo: LIFO, quantidade: 1, local: B }]);
ok(r.ok, 'LIFO na ordem', r);
r = await saida([{ codigo: EMP, quantidade: 1, local: A }]);
ok(!r.ok && (r.avisosArmz || []).some(x => /DEP-001-B/.test(x)), 'empate de data: menor saldo primeiro (B)', r);
r = await saida([{ codigo: SEMC, quantidade: 1, local: B }]);
ok(r.ok, 'material sem controle de saída: sem conferência', r);
await cfg({ 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Bloquear' });
r = await saida([{ codigo: LIFO, quantidade: 1, local: A }]);
ok(!r.ok && /bloqueada/.test(r.erro || ''), 'Bloquear impede a saída fora da ordem', r);

// --- locais de sistema
r = await ent(FIFO, 3, 'TRANSITORIO', '2026-12-22');
ok(r.ok, 'entrada em TRANSITORIO', r);
r = await saida([{ codigo: FIFO, quantidade: 1, local: 'TRANSITORIO' }]);
ok(!r.ok && /local de sistema/.test(r.erro || ''), 'S01 de TRANSITORIO bloqueada', r);
r = await p('movimentar', { mov: 'D01', data: '2026-12-22', justificativa: 'sucata', itens: [{ codigo: FIFO, quantidade: 1, local: 'TRANSITORIO' }] });
ok(!r.ok && /local de sistema/.test(r.erro || ''), 'D01 de TRANSITORIO bloqueado', r);
r = await p('movimentar', { mov: 'T01', data: '2026-12-22', justificativa: 'endereçar', itens: [{ codigo: FIFO, quantidade: 3, local: 'TRANSITORIO', localDestino: Cc }] });
ok(r.ok, 'T01 de TRANSITORIO liberada', r);

// --- com saldo por lote
await cfg({ 'Armazenagem: saldo por lote e validade': 'Sim', 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Avisar' });
const COLA = await mat('COLA', 'FEFO', true), FITA = await mat('FITA', 'FIFO', true);
await ent(COLA, 4, A, '2026-12-01', 'L1', '2027-06-30'); await ent(COLA, 4, B, '2026-12-05', 'L2', '2027-02-28');
await ent(COLA, 2, Cc, '2026-11-20', 'LV', '2026-12-10');
r = await saida([{ codigo: COLA, quantidade: 2, local: A }]);
ok(!r.ok && (r.avisosArmz || []).some(x => /FEFO/.test(x) && /L2/.test(x)), 'FEFO fora da ordem avisa (L2 vence antes)', r);
r = await saida([{ codigo: COLA, quantidade: 2, local: B }]);
ok(r.ok && !r.avisosArmz, 'FEFO na ordem (lote vencido ignorado)', r);
await ent(FITA, 3, A, '2026-12-01', 'VELHO', '2027-09-30'); await ent(FITA, 3, A, '2026-12-10', 'NOVO', '2027-03-31');
await cfg({ 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Desligado' });
r = await saida([{ codigo: FITA, quantidade: 2, local: A }]);
const lotes = (await p('dados', {})).movimentacoes.filter(m => m['Documento'] === r.documento).map(m => m['Lote']).join(' ');
ok(r.ok && lotes === 'VELHO', 'automático no endereço segue o FIFO do material (não o vence primeiro): ' + lotes, r);
await cfg({ 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Avisar' });
r = await saida([{ codigo: FITA, quantidade: 1, local: A, lote: 'NOVO', validade: '2027-03-31', entradaLote: '2026-12-10' }]);
ok(!r.ok && (r.avisosArmz || []).some(x => /VELHO/.test(x)), 'lote escolhido fora do FIFO avisa', r);
console.log(falhas ? falhas + ' falha(s)' : 'Tudo certo');
process.exit(falhas ? 1 : 0);
