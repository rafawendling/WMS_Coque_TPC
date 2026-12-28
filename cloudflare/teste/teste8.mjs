// Tarefas de estoque, etapa 1: requisição reserva o saldo e a confirmação da tarefa baixa o S01
// (node cloudflare/teste/teste8.mjs, depois de gerar.mjs)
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
const ok = (nome, r, esperaOk = true, trecho) => {
  const passou = !!r.ok === esperaOk && (!trecho || String(r.erro || '').includes(trecho));
  if (!passou) falhas++;
  console.log((passou ? 'ok   ' : 'FALHA') + ' ' + nome + (r.erro ? ' → ' + r.erro : '') + (!passou && !r.erro ? ' ' + JSON.stringify(r).slice(0, 300) : ''));
};
const v = (cond, extra) => ({ ok: !!cond, extra });
const p = (acao, dados) => post(acao, dados, T);
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const dados = () => p('dados', {});
const tarefas = async rq => (await dados()).tarefas.filter(t => !rq || t['Requisição'] === rq);
const sol = async rq => (await dados()).solicitacoes.find(s => s['Nº'] === rq);
const cfg = (k, val) => p('salvarConfigArmazenagem', { parametros: { ['Armazenagem: ' + k]: val } });

await p('salvarArea', { area: 'DEP', descricao: 'Dep', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 3 }, { nome: 'Box', digitos: 2 }] });
await p('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '1' }, { de: 'a', ate: 'c' }] });
await p('salvarFamilia', { familia: 'GERAL', prefixo: 'GER' });
await p('salvarCentroCusto', { nome: 'MANUTENÇÃO' });
const COD = (await p('salvarMaterial', { descricao: 'PARAFUSO', familia: 'GERAL', unidade: 'UN' })).codigo;
const A = 'DEP-001-A', B = 'DEP-001-B', C = 'DEP-001-C';
const ent = (data, q, loc, cod, extra) => p('movimentar', { mov: 'E02', data, itens: [Object.assign({ codigo: cod || COD, quantidade: q, local: loc, valorUnitario: 1 }, extra || {})] });
await ent('2026-12-01', 10, A); await ent('2026-12-10', 5, B);
await p('salvarPessoa', { nome: 'Joao', matricula: '1', funcao: 'operador' });
const req = (q, extra) => p('solicitar', Object.assign({ pessoa: 'joao', prazo: hoje + 'T23:00', destino: 'MANUTENÇÃO', itens: [{ codigo: COD, quantidade: q }] }, extra || {}));

ok('solicitar sem tarefas e sem aprovação', await req(1), false, 'desligada');
ok('liga tarefas na requisição', await cfg('tarefas na requisição (S01)', 'Sim'));
ok('S01 direto bloqueado', await p('movimentar', { mov: 'S01', data: hoje, pessoa: 'JOAO', destino: 'MANUTENÇÃO', itens: [{ codigo: COD, quantidade: 1, local: A }] }), false, 'tarefas de estoque estão ligadas');
let r = await req(12); ok('requisição de 12 cria tarefas', r);
const RQ = r.numero;
let ts = await tarefas(RQ);
ok('duas tarefas: 10 em A (entrou antes) e 2 em B', v(ts.length === 2 && ts[0]['Local'] === A && +ts[0]['Quantidade'] === 10 && ts[1]['Local'] === B && +ts[1]['Quantidade'] === 2 && ts.every(t => t['Status'] === 'Aberta'), ts));
ok('requisição aprovada sem aprovação', v((await sol(RQ))['Status'] === 'Aprovada'));
r = await req(4); ok('outra de 4: reserva 3 e deixa 1 pendente', v(r.ok && r.pendentes === 1 && (await tarefas(r.numero)).reduce((a, t) => a + +t['Quantidade'], 0) === 3, r));
ok('cancela essa', await p('cancelarSolicitacao', { numero: r.numero }));
ok('transferência não usa o reservado', await p('movimentar', { mov: 'T01', data: hoje, itens: [{ codigo: COD, quantidade: 4, local: B, localDestino: C }] }), false, 'Saldo insuficiente');
ok('transferência do disponível', await p('movimentar', { mov: 'T01', data: hoje, itens: [{ codigo: COD, quantidade: 3, local: B, localDestino: C }] }));
ok('pegar tarefa', await p('pegarTarefas', { numeros: [ts[0]['Nº']] }));
const ASS = 'data:image/png;base64,AAAA', at = (rq, itens, extra) => p('atenderRequisicao', Object.assign({ numero: rq, pessoa: 'JOAO', assinatura: ASS, itens }, extra || {}));
const todas = (l, k, extra) => l.map((t, i) => Object.assign({ numero: t['Nº'] }, i === k ? extra : {}));
ok('tarefa de requisição não se confirma em Tarefas', await p('confirmarTarefas', { itens: todas(ts) }), false, 'separada em WMS');
ok('nem se cancela por lá', await p('cancelarTarefas', { numeros: ts.map(t => t['Nº']), motivo: 'x' }), false, 'cancele em');
ok('separar a menos sem motivo', await at(RQ, todas(ts, 0, { quantidade: 8 })), false, 'por que separou');
ok('separar mais que a tarefa', await at(RQ, todas(ts, 0, { quantidade: 11 })), false, 'de 0 a 10');
r = await at(RQ, todas(ts, 0, { quantidade: 8, motivo: 'Não precisa de tudo' })); ok('atende 8 + 2', v(r.ok && r.etapa === 'Entregue' && !r.nova, r));
let d = await dados();
let t0 = d.movimentacoes.filter(m => m['Requisição / Pedido'] === RQ);
ok('baixa S01 direto dos endereços', v(t0.length === 2 && t0.every(m => m['Cód. mov.'] === 'S01') && t0[0]['Local'] === A && +t0[0]['Quantidade'] === 8 && t0[1]['Local'] === B, t0));
ok('atender de novo', await at(RQ, []), false, 'atendida');

// cancelamento de tarefa (saldo agora: A 2, C 3)
r = await req(2); const RQ2 = r.numero; ts = await tarefas(RQ2);
ok('cancelar a requisição', await p('cancelarSolicitacao', { numero: RQ2, motivo: 'pedido errado' }));
ok('requisição cancelada', v((await sol(RQ2))['Status'] === 'Cancelada'));
ok('reserva liberada', await req(5));
const RQ3 = (await dados()).solicitacoes[ (await dados()).solicitacoes.length - 1 ]['Nº'];
ok('cancelar a requisição cancela as tarefas', await p('cancelarSolicitacao', { numero: RQ3 }));
ok('tarefas canceladas', v((await tarefas(RQ3)).every(t => t['Status'] === 'Cancelada')));

// com aprovação
await p('salvarConfig', { parametros: { 'Requisição exige aprovação': 'Sim' } });
r = await req(3); const RQ4 = r.numero; ts = await tarefas(RQ4);
ok('pendente reserva (aguardando aprovação)', v((await sol(RQ4))['Status'] === 'Pendente' && ts.length && ts.every(t => t['Status'] === 'Aguardando aprovação'), ts));
ok('não atende antes de aprovar', await at(RQ4, todas(ts)), false, 'pendente');
ok('aprova reduzindo para 1', await p('decidirSolicitacao', { numero: RQ4, aprovar: true, itens: [{ codigo: COD, aprovada: 1 }] }));
ts = (await tarefas(RQ4)).filter(t => t['Status'] === 'Aberta');
ok('tarefas reduzidas a 1', v(ts.reduce((a, t) => a + +t['Quantidade'], 0) === 1, ts));
ok('atende a aprovada', await at(RQ4, todas(ts)));
ok('requisição atendida', v((await sol(RQ4))['Status'] === 'Atendida'));
ok('atender pelo modo antigo recusado', await p('atenderSolicitacao', { numero: RQ4, itens: [] }), false, 'fila de Requisição');
r = await req(1); const RQ5 = r.numero;
ok('rejeita', await p('decidirSolicitacao', { numero: RQ5, aprovar: false, motivo: 'não' }));
ok('rejeitada cancela tarefas', v((await tarefas(RQ5)).every(t => t['Status'] === 'Cancelada')));
await p('salvarConfig', { parametros: { 'Requisição exige aprovação': 'Não' } });

// inventário e desligar
r = await req(1); const RQ6 = r.numero;
ok('inventário com tarefa aberta', await p('abrirInventario', { data: hoje, tipo: 'Geral', locais: [], familia: 'Todas' }), false, 'tarefas de estoque abertas');
ok('desligar com tarefa aberta', await cfg('tarefas na requisição (S01)', 'Não'), false, 'em aberto');

// permissões: solicitante cria, mas não confirma
await p('salvarUsuario', { usuario: 'sol', nome: 'Sol', perfil: 'Solicitante', senha: 'segredo2', trocarSenha: false });
const T2 = (await post('login', { usuario: 'sol', senha: 'segredo2' })).token;
ok('solicitante cria requisição', await post('solicitar', { pessoa: 'JOAO', prazo: hoje, destino: 'MANUTENÇÃO', itens: [{ codigo: COD, quantidade: 1 }] }, T2));
ok('solicitante não atende', await post('atenderRequisicao', { numero: RQ6, pessoa: 'JOAO', assinatura: ASS }, T2), false, 'permissão');
ok('solicitante não cancela tarefa', await post('cancelarTarefas', { numeros: (await tarefas(RQ6)).map(t => t['Nº']), motivo: 'x' }, T2), false, 'permissão');
for (const s of (await dados()).solicitacoes.filter(s => s['Status'] === 'Aprovada')) await p('cancelarSolicitacao', { numero: s['Nº'], motivo: 'limpeza' });
ok('desliga', await cfg('tarefas na requisição (S01)', 'Não'));

// saldo por lote: a tarefa leva o lote e a confirmação baixa daquele lote
const COD3 = (await p('salvarMaterial', { descricao: 'COLA', familia: 'GERAL', unidade: 'UN', validade: true })).codigo;
await cfg('saldo por lote e validade', 'Sim'); await cfg('tarefas na requisição (S01)', 'Sim');
await ent('2026-12-05', 4, A, COD3, { lote: 'L1', validade: '2027-09-01' });
await ent('2026-12-06', 4, A, COD3, { lote: 'L2', validade: '2027-03-01' });
r = await p('solicitar', { pessoa: 'JOAO', prazo: hoje, destino: 'MANUTENÇÃO', itens: [{ codigo: COD3, quantidade: 5 }] }); ok('requisição com lote', r);
ts = await tarefas(r.numero);
ok('tarefas por lote (vence primeiro: L2 4 + L1 1)', v(ts.length === 2 && ts[0]['Lote'] === 'L2' && +ts[0]['Quantidade'] === 4 && ts[1]['Lote'] === 'L1', ts));
ok('atende com lote', await at(r.numero, todas(ts)));
d = await dados();
const sl = d.movimentacoes.filter(m => m['Documento'] === r.numero).map(m => m['Lote'] + ':' + m['Quantidade']).join(' ');
ok('S01 por lote: ' + sl, v(sl === 'L2:4 L1:1'));

// ===== etapa 2: entrega de EPI por tarefa (assina na confirmação)
await p('salvarFamilia', { familia: 'EPI MÃOS', prefixo: 'EPM', tipo: 'EPI' });
await p('salvarPessoa', { nome: 'Carlos', matricula: '10', funcao: 'operador' });
const LUVA = (await p('salvarMaterial', { descricao: 'LUVA NITRILICA', familia: 'EPI MÃOS', unidade: 'PR' })).codigo;
await cfg('saldo por lote e validade', 'Não');
await ent('2026-12-02', 10, C, LUVA);
const epi = (q, extra) => p('movimentar', Object.assign({ mov: 'S02', data: hoje, pessoa: 'CARLOS', destino: 'Uso individual (EPI)', motivo: 'Troca por desgaste', itens: [{ codigo: LUVA, quantidade: q, local: C }] }, extra || {}));
ok('liga tarefas na entrega de EPI', await cfg('tarefas na entrega de EPI (S02/S03)', 'Sim'));
const depois = { entregarDepois: true }, ASSI = { assinatura: 'data:image/png;base64,AAAA', declaracao: 'Recebi', dispositivo: 'teste' };
ok('na hora continua exigindo assinatura', await epi(1), false, 'assinatura');
r = await epi(1, ASSI); ok('entrega na hora sai direto, sem tarefa', v(r.ok && !r.tarefas && r.ids.length === 1 && !(await tarefas(r.documento)).length, r));
ok('estorna a direta', await p('estornar', { documento: r.documento, justificativa: 'teste' }));
r = await epi(3, Object.assign({}, depois, { assinatura: 'data:image/png;base64,xx' }));
ok('deixada para depois vira tarefa', v(r.ok && r.tarefas === 1 && /^EP-/.test(r.documento) && !r.ids.length, r));
const EP = r.documento; ts = await tarefas(EP);
ok('tarefa S02 com motivo guardado', v(ts.length === 1 && ts[0]['Movimento'] === 'S02' && JSON.parse(ts[0]['Dados']).motivo === 'Troca por desgaste' && ts[0]['Retirar por'] === 'CARLOS', ts));
d = await dados();
ok('nada saiu ainda', v(!d.movimentacoes.some(m => m['Documento'] === EP)));
ok('reserva vale para outra entrega', await epi(8, ASSI), false, 'disponível');
ok('confirmar sem assinatura', await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'] }] }), false, 'assinatura');
r = await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'], quantidade: 2, motivo: 'Não precisa de tudo' }], assinatura: 'data:image/png;base64,AAAA', declaracao: 'Recebi', dispositivo: 'teste' });
ok('confirma com assinatura', r);
d = await dados();
const mEP = d.movimentacoes.filter(m => m['Documento'] === EP);
ok('S02 gravado com aceite e motivo', v(mEP.length === 1 && mEP[0]['Cód. mov.'] === 'S02' && +mEP[0]['Quantidade'] === 2 && /^A/.test(mEP[0]['Aceite']) && mEP[0]['Motivo'] === 'Troca por desgaste', mEP));
r = await epi(1, depois); ok('nova entrega numera depois (EP)', v(r.ok && r.documento !== EP, r));
ok('cancela EPI', await p('cancelarTarefas', { numeros: (await tarefas(r.documento)).map(t => t['Nº']), motivo: 'teste' }));
// falta: a mesma regra da requisição (registro, contagem pedida, material retido só naquele endereço, resto em outro endereço)
await ent('2026-12-03', 5, B, LUVA);
const faltasDe = async doc => (await dados()).faltas.filter(f => f['Requisição'] === doc);
r = await epi(6, depois); const EF = r.documento; let tf = (await tarefas(EF))[0];
r = await p('confirmarTarefas', Object.assign({ itens: [{ numero: tf['Nº'], quantidade: 4, motivo: 'Falta no endereço' }] }, ASSI)); ok('motivo antigo recusado', r, false, 'motivo');
r = await p('confirmarTarefas', Object.assign({ itens: [{ numero: tf['Nº'], quantidade: 4, motivo: 'Não achei no endereço' }] }, ASSI));
let ff = await faltasDe(EF), nova = (await tarefas(EF)).filter(t => t['Status'] === 'Aberta');
ok('falta de EPI registrada, contagem pedida', v(r.ok && ff.length === 1 && +ff[0]['Quantidade'] === 2 && ff[0]['Situação'] === 'Aguardando contagem' && ff[0]['Local'] === C, [r, ff]));
ok('o resto volta à fila em outro endereço', v(nova.length === 1 && nova[0]['Local'] === B && +nova[0]['Quantidade'] === 2 && nova[0]['Movimento'] === 'S02' && nova[0]['Retirar por'] === 'CARLOS' && r.outras[0].local === B, nova));
d = await dados(); ok('endereço não fica bloqueado', v(d.locais.find(l => l['Código'] === C)['Bloqueio de saída'] !== 'Sim'));
r = await p('confirmarTarefas', { itens: [{ numero: nova[0]['Nº'], quantidade: 0, motivo: 'Não achei no endereço' }] });
ok('sem outro endereço: só o registro', v(r.ok && !r.outras.length && (await faltasDe(EF)).length === 2 && !(await tarefas(EF)).some(t => t['Status'] === 'Aberta'), r));
r = await p('tratarFalta', { numero: ff[0]['Nº'], acao: 'abrir' }); ok('inventariante abre a contagem do EPI', v(r.ok && /^I/.test(r.id), r));
ok('desliga EPI', await cfg('tarefas na entrega de EPI (S02/S03)', 'Não'));
ok('fila desligada recusa deixar para depois', await epi(1, depois), false, 'desligada');

// ===== etapa 3: entrada no RECEBIMENTO + tarefa de armazenagem (T01)
ok('liga tarefas na entrada', await cfg('tarefas na entrada (E01/E02/E05)', 'Sim'));
r = await p('movimentar', { mov: 'E01', data: hoje, nf: '4587', fornecedor: 'FORN', itens: [{ codigo: COD, quantidade: 6, local: C, valorUnitario: 2 }] });
ok('entrada cria tarefa de armazenagem', v(r.ok && r.tarefas === 1 && r.tipoTarefa === 'armazenagem', r));
const NF = r.documento; ts = await tarefas(NF);
d = await dados();
const mNF = d.movimentacoes.filter(m => m['Documento'] === NF);
ok('saldo entrou no RECEBIMENTO', v(mNF.length === 1 && mNF[0]['Local'] === 'RECEBIMENTO' && d.locais.some(l => l['Código'] === 'RECEBIMENTO'), mNF));
ok('tarefa RECEBIMENTO → C', v(ts.length === 1 && ts[0]['Movimento'] === 'T01' && ts[0]['Local'] === 'RECEBIMENTO' && ts[0]['Local destino'] === C && +ts[0]['Quantidade'] === 6, ts));
ok('saída do RECEBIMENTO bloqueada', await p('movimentar', { mov: 'D01', data: hoje, justificativa: 'x', itens: [{ codigo: COD, quantidade: 1, local: 'RECEBIMENTO' }] }), false, 'local de sistema');
ok('transferência manual não pega o reservado', await p('movimentar', { mov: 'T01', data: hoje, itens: [{ codigo: COD, quantidade: 1, local: 'RECEBIMENTO', localDestino: A }] }), false, 'reservado');
ok('estorno da entrada com tarefa aberta', await p('estornar', { documento: NF, justificativa: 'x' }), false, 'tarefa de estoque aberta');
ok('armazenar a menos sem motivo', await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'], quantidade: 4 }] }), false, 'Armazenar o resto depois');
r = await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'], quantidade: 4, motivo: 'Armazenar o resto depois', destino: B }] });
ok('armazena 4 em B (troca de destino) e cria tarefa do resto', v(r.ok && r.restos === 1 && /^TR-/.test(r.documento), r));
d = await dados();
const t01 = d.movimentacoes.filter(m => m['Documento'] === r.documento);
ok('T01 RECEBIMENTO → B', v(t01.length === 1 && t01[0]['Local'] === 'RECEBIMENTO' && t01[0]['Local destino'] === B && +t01[0]['Quantidade'] === 4, t01));
ts = (await tarefas(NF)).filter(t => t['Status'] === 'Aberta');
ok('tarefa do resto: 2 para C', v(ts.length === 1 && +ts[0]['Quantidade'] === 2 && ts[0]['Local destino'] === C, ts));
ok('armazena o resto', await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'] }] }));
ok('estorno da entrada depois de armazenada', await p('estornar', { documento: NF, justificativa: 'x' }), false, 'negativo');
ok('desliga entrada', await cfg('tarefas na entrada (E01/E02/E05)', 'Não'));
ok('entrada normal volta a ir para o endereço', v((await p('movimentar', { mov: 'E02', data: hoje, itens: [{ codigo: COD, quantidade: 1, local: C, valorUnitario: 1 }] })).ok));
console.log(falhas ? falhas + ' falha(s)' : 'Tudo certo');
