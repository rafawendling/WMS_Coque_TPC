// Saída por etapas (requisição S01): PRONTOS, entrega com aceite, pendência, devolução, estorno, fila
// (node cloudflare/teste/teste10.mjs, depois de gerar.mjs)
import { readFileSync } from 'node:fs';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const DB = d1Falso(); DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('') } }, ctx = { waitUntil() {} };
{ const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, [])); app.configurarPlanilha(); app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'segredo1', trocarSenha: false }); await pl.gravar(); }
const post = async (acao, dados, token) => (await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx)).json();
const T = (await post('login', { usuario: 'admin', senha: 'segredo1' })).token;
let falhas = 0;
const ok = (nome, r, esperaOk = true, trecho) => {
  const passou = !!r.ok === esperaOk && (!trecho || String(r.erro || '').includes(trecho));
  if (!passou) falhas++;
  console.log((passou ? 'ok   ' : 'FALHA') + ' ' + nome + (r.erro ? ' → ' + r.erro : '') + (!passou && !r.erro ? ' ' + JSON.stringify(r).slice(0, 500) : ''));
};
const v = (cond, extra) => ({ ok: !!cond, extra });
const p = (acao, dados) => post(acao, dados, T);
const agora = new Date(Date.now() - 3 * 3600e3), hoje = agora.toISOString().slice(0, 10), dia = n => new Date(agora.getTime() + n * 864e5).toISOString().slice(0, 10);
const dados = () => p('dados', {}), ASS = 'data:image/png;base64,AAAA';
const tar = async (rq, st) => (await dados()).tarefas.filter(t => t['Requisição'] === rq && (!st || t['Status'] === st));
const sol = async rq => { const s = (await dados()).solicitacoes.find(x => x['Nº'] === rq); s.it = JSON.parse(s['Itens']); return s; };
const saldo = async (cod, loc) => (await dados()).movimentacoes.filter(m => m['Status'] === 'Ativo' && m['Código'] === cod).reduce((a, m) => {
  const q = +m['Quantidade'], c = m['Cód. mov.']; if (c === 'X01') return a;
  if (c === 'T01') return a + (m['Local destino'] === loc ? q : 0) - (m['Local'] === loc ? q : 0);
  return m['Local'] === loc ? a + (/^E|A01/.test(c) ? q : -q) : a; }, 0);
const cfg = (k, val) => p('salvarConfigArmazenagem', { parametros: { ['Armazenagem: ' + k]: val } });
const conf = (k, val) => p('salvarConfig', { parametros: { ['Requisição: ' + k]: val } });
const n = (s, c) => { const i = s.it.find(x => x.codigo === c); return [i.res, i.pronto, i.dev, i.ent, i.canc, i.pend].join('/'); };

await p('salvarArea', { area: 'DEP', descricao: 'Dep', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 3 }, { nome: 'Box', digitos: 2 }] });
await p('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '1' }, { de: 'a', ate: 'd' }] });
await p('salvarFamilia', { familia: 'GERAL', prefixo: 'GER' });
await p('salvarCentroCusto', { nome: 'MANUTENÇÃO' });
await p('salvarPessoa', { nome: 'Joao', matricula: '1', funcao: 'operador' }); await p('salvarPessoa', { nome: 'Ana', matricula: '2', funcao: 'operador' });
const mat = async d => (await p('salvarMaterial', { descricao: d, familia: 'GERAL', unidade: 'UN' })).codigo;
const FITA = await mat('FITA'), GRAXA = await mat('GRAXA'), ESTOPA = await mat('ESTOPA');
const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(x => 'DEP-001-' + x);
const ent = (cod, q, loc, extra) => p('movimentar', { mov: 'E02', data: hoje, itens: [Object.assign({ codigo: cod, quantidade: q, local: loc, valorUnitario: 1 }, extra || {})] });
await ent(FITA, 18, A); await ent(GRAXA, 1, B);
await cfg('tarefas na requisição (S01)', 'Sim');
const itens = o => Object.keys(o).map(c => ({ codigo: c, quantidade: o[c] }));
const req = (o, extra) => p('solicitar', Object.assign({ pessoa: 'JOAO', prazo: dia(3) + 'T14:00', destino: 'MANUTENÇÃO', itens: itens(o) }, extra || {}));

// ===== pedido
ok('sem pessoa nem frente', await req({ [FITA]: 1 }, { pessoa: '' }), false, 'para quem é');
ok('frente não cadastrada', await req({ [FITA]: 1 }, { pessoa: '', frente: 'FRENTE 9' }), false, 'não cadastrada');
await p('salvarFrente', { frente: 'FRENTE 2', descricao: '', ativo: true, novo: true });
ok('pessoa e frente juntas', await req({ [FITA]: 1 }, { frente: 'FRENTE 2' }), false, 'só uma');
ok('pessoa não cadastrada', await req({ [FITA]: 1 }, { pessoa: 'ZE' }), false, 'não cadastrada');
ok('sem prazo', await req({ [FITA]: 1 }, { prazo: '' }), false, 'até quando');
ok('prazo antes de hoje', await req({ [FITA]: 1 }, { prazo: dia(-1) }), false, 'antes de hoje');
ok('urgente sem motivo', await req({ [FITA]: 1 }, { prioridade: 'Urgente' }), false, 'motivo');
let r = await req({ [FITA]: 5, [GRAXA]: 3, [ESTOPA]: 2 }, { pessoa: '', frente: 'FRENTE 2' }); ok('pedido para a frente, com item sem saldo', v(r.ok && r.tarefas === 2 && r.pendentes === 2, r));
const RQ = r.numero; let s = await sol(RQ);
ok('Pedida; reservado e falta por item', v(s['Etapa'] === 'Pedida' && n(s, FITA) === '5/0/0/0/0/0' && n(s, GRAXA) === '1/0/0/0/0/2' && n(s, ESTOPA) === '0/0/0/0/0/2' && s['Frente'] === 'FRENTE 2' && String(s['Prazo']).includes('T14:00'), s));
ok('entregar antes de separar', await p('entregarRequisicao', { numero: RQ, pessoa: 'ANA', assinatura: ASS }), false, 'pronto');

// ===== separação → PRONTOS
let ts = await tar(RQ, 'Aberta');
ok('posição que não existe', await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })), posicao: 'X9' }), false, 'não cadastrada');
r = await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'] }] }); ok('separa a 1ª', v(r.ok && r.etapa === 'Em separação', r));
r = await p('confirmarTarefas', { itens: [{ numero: ts[1]['Nº'] }] }); ok('separa a 2ª, sem posição: Separada', v(r.ok && r.etapa === 'Separada', r));
r = await p('posicaoRequisicao', { numero: RQ, posicao: 'p-03' }); ok('posição: Pronta', v(r.ok && r.etapa === 'Pronta', r));
s = await sol(RQ);
ok('nada baixou; saldo está em PRONTOS', v(await saldo(FITA, 'PRONTOS') === 5 && await saldo(FITA, A) === 13 && s['Posição'] === 'P-03' && s['Pronta em'] && !s['Completa em'], s));
ok('transferir de PRONTOS à mão', await p('movimentar', { mov: 'T01', data: hoje, itens: [{ codigo: FITA, quantidade: 1, local: 'PRONTOS', localDestino: B }] }), false, 'PRONTOS');
ok('transferir para PRONTOS à mão', await p('movimentar', { mov: 'T01', data: hoje, itens: [{ codigo: FITA, quantidade: 1, local: A, localDestino: 'PRONTOS' }] }), false, 'PRONTOS');
ok('_prontos não passa pela API', await p('movimentar', { mov: 'D01', _prontos: true, data: hoje, justificativa: 'x', itens: [{ codigo: FITA, quantidade: 1, local: 'PRONTOS' }] }), false, 'PRONTOS');
ok('entrada direto em PRONTOS', await ent(FITA, 1, 'PRONTOS'), false, 'PRONTOS');
ok('importar para PRONTOS', await p('importarLancamentos', { grupos: [{ mov: 'E02', _prontos: true, data: hoje, itens: [{ codigo: FITA, quantidade: 1, local: 'PRONTOS', valorUnitario: 1 }] }] }), false, 'PRONTOS');
ok('excluir PRONTOS', await p('excluirLocais', { codigos: ['PRONTOS'] }), false, 'sistema');
const trSep = (await dados()).movimentacoes.find(m => m['Local destino'] === 'PRONTOS')['Documento'];
ok('estornar a separação', await p('estornar', { documento: trSep, justificativa: 'x' }), false, 'Devolver à prateleira');
r = await p('abrirInventario', { data: hoje, tipo: 'Geral', locais: [], familia: 'Todas' }); ok('inventário geral abre', r);
ok('PRONTOS fora do inventário', v((await dados()).inventarioItens.filter(i => i['Inventário'] === r.id).every(i => i['Local'] !== 'PRONTOS')));
ok('cancela o inventário', await p('cancelarInventario', { id: r.id, motivo: 'teste' }));

// ===== entrega
ok('sem assinatura', await p('entregarRequisicao', { numero: RQ, pessoa: 'ANA' }), false, 'assinatura');
ok('quem retira não cadastrado', await p('entregarRequisicao', { numero: RQ, pessoa: 'ZE', assinatura: ASS }), false, 'não cadastrada');
ok('mais que o pronto', await p('entregarRequisicao', { numero: RQ, pessoa: 'ANA', assinatura: ASS, itens: itens({ [FITA]: 6 }) }), false, 'maior que a pronta');
r = await p('entregarRequisicao', { numero: RQ, pessoa: 'ana', assinatura: ASS, declaracao: 'Recebi', itens: itens({ [FITA]: 4 }) });
ok('entrega menos: resto continua pronto', v(r.ok && r.documento === RQ && r.etapa === 'Pronta', r));
let m = (await dados()).movimentacoes.filter(x => x['Documento'] === RQ);
ok('S01 de PRONTOS, no nome de quem retirou, com aceite e frente', v(m.length === 1 && m[0]['Cód. mov.'] === 'S01' && m[0]['Local'] === 'PRONTOS' && m[0]['Entregue a / Devolvido por'] === 'ANA' && /^A/.test(m[0]['Aceite']) && m[0]['Frente'] === 'FRENTE 2' && +m[0]['Quantidade'] === 4, m));
r = await p('entregarRequisicao', { numero: RQ, pessoa: 'ANA', assinatura: ASS });
ok('2ª entrega: RQ-…-2 e a requisição espera o material', v(r.ok && r.documento === RQ + '-2' && r.etapa === 'Espera material', r));
s = await sol(RQ); ok('continua aberta com a falta', v(s['Status'] === 'Aprovada' && s['Posição'] === '' && n(s, FITA) === '0/0/0/5/0/0' && n(s, GRAXA) === '0/0/0/1/0/2', s));
r = await req({ [FITA]: 1 }); ok('numeração segue (não confunde com -2)', v(r.ok && +r.numero.split('-')[1] === +RQ.split('-')[1] + 1, r)); await p('cancelarSolicitacao', { numero: r.numero });

// ===== estorno da entrega
ok('estorna a 2ª entrega', await p('estornar', { documento: RQ + '-2', justificativa: 'errou' }));
s = await sol(RQ); ok('volta para Pronta na mesma posição', v(s['Etapa'] === 'Pronta' && s['Posição'] === 'P-03' && n(s, FITA) === '0/1/0/4/0/0' && await saldo(FITA, 'PRONTOS') === 1, s));
r = await p('entregarRequisicao', { numero: RQ, pessoa: 'JOAO', assinatura: ASS }); ok('entrega de novo: -3', v(r.ok && r.documento === RQ + '-3', r));

// ===== pendência reservada sozinha, na ordem da fila
r = await req({ [GRAXA]: 2 }, { prazo: dia(1) }); const R2 = r.numero;
r = await req({ [GRAXA]: 2 }, { prazo: dia(9), prioridade: 'Urgente', motivoUrgencia: 'vazamento' }); const R3 = r.numero;
r = await ent(GRAXA, 5, C); ok('entrada atende as pendências', v(r.ok && r.pendencias.join() === [R3, R2, RQ].join(), r));
ok('urgente e prazo antes; sobrou 1 para a mais antiga', v(n(await sol(R3), GRAXA) === '2/0/0/0/0/0' && n(await sol(R2), GRAXA) === '2/0/0/0/0/0' && n(await sol(RQ), GRAXA) === '1/0/0/1/0/1'));
ok('cancela a R2: o saldo vai para a próxima', v((r = await p('cancelarSolicitacao', { numero: R2 })).ok && r.pendencias.join() === RQ, r));
ok('RQ sem falta de graxa', v(n(await sol(RQ), GRAXA) === '2/0/0/1/0/0', (await sol(RQ)).it));
ok('cancelar o que falta sem motivo', await p('encerrarPendencia', { numero: RQ }), false, 'motivo');
r = await p('encerrarPendencia', { numero: RQ, motivo: 'não precisa' }); ok('cancela o que falta (estopa)', v(r.ok && n(await sol(RQ), ESTOPA) === '0/0/0/0/2/0', r));
ts = await tar(RQ, 'Aberta'); await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })), posicao: 'P-01' });
r = await p('entregarRequisicao', { numero: RQ, pessoa: 'JOAO', assinatura: ASS }); s = await sol(RQ);
ok('fecha quando a falta chega a zero', v(r.etapa === 'Entregue' && s['Status'] === 'Atendida' && /parcial/.test(s['Documento']) && s['Completa em'], s));
ok('estorno reabre', v((await p('estornar', { documento: r.documento, justificativa: 'x' })).ok && (await sol(RQ))['Status'] === 'Aprovada'));
await p('entregarRequisicao', { numero: RQ, pessoa: 'JOAO', assinatura: ASS });

// ===== só a pessoa do pedido; sem assinatura
await conf('outra pessoa pode retirar', 'Não'); await conf('assinatura na retirada', 'Não');
ts = await tar(R3, 'Aberta'); await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })), posicao: 'P-02' });
ok('outra pessoa não retira', await p('entregarRequisicao', { numero: R3, pessoa: 'ANA' }), false, 'Só JOAO');

// ===== devolver à prateleira
ts = await tar(R3); const t3 = ts[0]['Nº'];
ok('devolver sem motivo', await p('devolverProntos', { numero: R3, itens: [{ numero: t3 }] }), false, 'motivo');
r = await p('devolverProntos', { numero: R3, depois: 'fila', motivo: 'retira depois', itens: [{ numero: t3, destino: D }] });
ok('volta para a fila, ainda reservada', v(r.ok && r.etapa === 'Pedida' && n(await sol(R3), GRAXA) === '2/0/0/0/0/0' && await saldo(GRAXA, D) === 2 && await saldo(GRAXA, 'PRONTOS') === 0, r));
ts = await tar(R3, 'Aberta'); await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })), posicao: 'P-02' });
r = await p('devolverProntos', { numero: R3, depois: 'encerra', motivo: 'desistiu', itens: ts.map((t, i) => ({ numero: t['Nº'], destino: D, quantidade: i ? undefined : 0, falta: !i })) });
ok('encerra com falta em prontos: endereço bloqueado', v(r.ok && r.etapa === 'Cancelada' && r.bloqueados.join() === D && await saldo(GRAXA, D) >= 2 && await saldo(GRAXA, 'PRONTOS') === 0, r));
await p('salvarLocal', { codigo: D, descricao: '', ativo: true, bloqEnt: false, bloqSai: false });

// ===== cancelar depois de separar
let tot = 0; for (const l of [A, B, C, D]) tot += await saldo(GRAXA, l);
r = await req({ [GRAXA]: tot }); const R4 = r.numero; ts = await tar(R4, 'Aberta'); await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })), posicao: 'P-02' });
r = await p('cancelarSolicitacao', { numero: R4, motivo: 'x' }); ok('cancelada separada vira devolução', v(r.ok && r.devolver >= 1 && r.etapa === 'Devolução', r));
ok('saldo só livra quando guardar', v((r = await req({ [GRAXA]: 1 })).pendentes === 1, r)); const R5 = r.numero;
ts = await tar(R4, 'Aberta'); ok('devolução não se cancela', await p('cancelarTarefas', { numeros: ts.map(t => t['Nº']), motivo: 'x' }), false, 'não se cancela');
r = await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })) }); ok('guardou: cancela e atende a pendência', v(r.ok && r.etapa === 'Cancelada' && r.pendencias.join() === R5, r));
ok('desligar com requisição aberta', await cfg('tarefas na requisição (S01)', 'Não'), false, 'em aberto');
await p('cancelarSolicitacao', { numero: R5 });

// ===== aprovação com pendência
await p('salvarConfig', { parametros: { 'Requisição exige aprovação': 'Sim' } });
r = await req({ [GRAXA]: tot + 4 }); const R6 = r.numero; s = await sol(R6); ok('pendente: reserva o que há, faltam 4', v(s['Status'] === 'Pendente' && n(s, GRAXA) === tot + '/0/0/0/0/4', s));
await p('decidirSolicitacao', { numero: R6, aprovar: true, itens: [{ codigo: GRAXA, aprovada: tot + 1 }] }); s = await sol(R6);
ok('reduzida: corta a pendência primeiro', v(s['Etapa'] === 'Pedida' && n(s, GRAXA) === tot + '/0/0/0/0/1', s));
r = await req({ [GRAXA]: 1 }); await p('decidirSolicitacao', { numero: r.numero, aprovar: false, motivo: 'não' }); ok('rejeitada', v((await sol(r.numero))['Status'] === 'Rejeitada'));
await p('salvarConfig', { parametros: { 'Requisição exige aprovação': 'Não' } });
ts = await tar(R6, 'Aberta'); r = await p('confirmarTarefas', { itens: [{ numero: ts[0]['Nº'], quantidade: 0, motivo: 'Falta no endereço' }] });
s = await sol(R6); ok('falta no endereço vira pendência', v(r.ok && n(s, GRAXA).endsWith('/' + (1 + +ts[0]['Quantidade'])), s));
await p('cancelarSolicitacao', { numero: R6 });

// ===== permissões
await p('salvarUsuario', { usuario: 'sol', nome: 'Sol', perfil: 'Solicitante', senha: 'segredo2', trocarSenha: false });
const T2 = (await post('login', { usuario: 'sol', senha: 'segredo2' })).token;
for (const a of ['entregarRequisicao', 'devolverProntos', 'posicaoRequisicao']) ok('solicitante não: ' + a, await post(a, { numero: RQ }, T2), false, 'permissão');
ok('solicitante não cancela a falta de outro', await post('encerrarPendencia', { numero: RQ, motivo: 'x' }, T2), false, 'Só quem pediu');

// ===== lote: a entrega baixa o lote separado
await cfg('saldo por lote e validade', 'Sim');
const COLA = (await p('salvarMaterial', { descricao: 'COLA', familia: 'GERAL', unidade: 'UN', validade: true })).codigo;
await ent(COLA, 2, A, { lote: 'L1', validade: '2027-09-01' }); await ent(COLA, 4, A, { lote: 'L2', validade: '2027-03-01' });
r = await req({ [COLA]: 5 }); const R7 = r.numero; ts = await tar(R7, 'Aberta'); ok('separa os dois lotes', await p('confirmarTarefas', { itens: ts.map(t => ({ numero: t['Nº'] })), posicao: 'P-01' }));
r = await p('entregarRequisicao', { numero: R7, pessoa: 'JOAO', itens: itens({ [COLA]: 4 }) }); ok('entrega 4', r);
m = (await dados()).movimentacoes.filter(x => x['Documento'] === R7); ok('baixou L2', v(m.length === 1 && m[0]['Lote'] === 'L2' && +m[0]['Quantidade'] === 4, m));
ts = (await tar(R7)).filter(t => t['Lote'] === 'L1'); ok('devolve o L1', await p('devolverProntos', { numero: R7, depois: 'encerra', motivo: 'sobrou', itens: [{ numero: ts[0]['Nº'] }] }));
ok('R7 entregue (parcial)', v((await sol(R7))['Status'] === 'Atendida'));
ok('PRONTOS zerado no fim', v(await saldo(COLA, 'PRONTOS') === 0 && await saldo(GRAXA, 'PRONTOS') === 0 && await saldo(FITA, 'PRONTOS') === 0));
ok('sem requisição aberta: desliga', await cfg('tarefas na requisição (S01)', 'Não'));
console.log(falhas ? falhas + ' falha(s)' : 'Tudo certo');
