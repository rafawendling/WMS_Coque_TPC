// Atendimento da requisição (S01): entregar agora, deixar pronta, falta (nova requisição, contagem), estorno, cancelamento, fila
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
const n = (s, c) => { const i = s.it.find(x => x.codigo === c); return [i.res, i.pronto, i.ent, i.canc, i.falta, i.pend].join('/'); };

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
ok('prazo antes de hoje', await req({ [FITA]: 1 }, { prazo: dia(-1) }), false, 'antes de hoje');
ok('urgente sem motivo', await req({ [FITA]: 1 }, { prioridade: 'Urgente' }), false, 'motivo');
const at = async (rq, muda, extra) => p('atenderRequisicao', Object.assign({ numero: rq, pessoa: 'ANA', assinatura: ASS, itens: (await tar(rq, 'Aberta')).map(t => Object.assign({ numero: t['Nº'] }, (muda || {})[t['Código']])) }, extra || {}));
const abre = async rq => p('tratarFalta', { numero: (await dados()).faltas.filter(f => f['Requisição'] === rq && ['Aguardando contagem', 'Sem contagem'].includes(f['Situação']))[0]['Nº'], acao: 'abrir' });
const pronta = { modo: 'pronta' }, FALTA = 'Não achei no endereço', MENOS = 'Não precisa de tudo';
const faltas = async rq => (await dados()).faltas.filter(f => !rq || f['Requisição'] === rq);
const movs = async doc => (await dados()).movimentacoes.filter(m => m['Documento'] === doc);

// ===== pedido com item sem saldo; entrega na hora; a falta vai para outra requisição
let r = await req({ [FITA]: 5, [GRAXA]: 3, [ESTOPA]: 2 }, { pessoa: '', frente: 'FRENTE 2' }); ok('pedido para a frente, com item sem saldo', v(r.ok && r.tarefas === 2 && r.pendentes === 2, r));
const RQ = r.numero; let s = await sol(RQ);
ok('Pedida; reservado e falta por item', v(s['Etapa'] === 'Pedida' && n(s, FITA) === '5/0/0/0/0/0' && n(s, GRAXA) === '1/0/0/0/0/2' && n(s, ESTOPA) === '0/0/0/0/0/2', s));
let F = await faltas(RQ); ok('falta registrada já no pedido', v(F.length === 2 && F.every(f => f['Tipo'] === 'Sem saldo' && f['Situação'] === 'Registrada') && +F.find(f => f['Código'] === GRAXA)['Quantidade'] === 2, F));
ok('entregar sem estar pronta', await p('entregarRequisicao', { numero: RQ, pessoa: 'ANA', assinatura: ASS }), false, 'pronto');
ok('sem quem retira', await at(RQ, {}, { pessoa: '' }), false, 'quem está retirando');
ok('sem assinatura', await at(RQ, {}, { assinatura: '' }), false, 'assinatura');
ok('tela velha (tarefa a menos)', await p('atenderRequisicao', { numero: RQ, pessoa: 'ANA', assinatura: ASS, itens: [{ numero: (await tar(RQ))[0]['Nº'] }] }), false, 'mudou');
r = await at(RQ); ok('entrega na hora', v(r.ok && r.documento === RQ && r.etapa === 'Entregue' && /^RQ-/.test(r.nova), r)); const N1 = r.nova;
let m = await movs(RQ); ok('S01 direto do endereço, com aceite e frente', v(m.length === 2 && m.every(x => x['Cód. mov.'] === 'S01' && x['Entregue a / Devolvido por'] === 'ANA' && /^A/.test(x['Aceite']) && x['Frente'] === 'FRENTE 2') && m[0]['Local'] === A, m));
s = await sol(RQ); ok('original encerrada', v(s['Status'] === 'Atendida' && /parcial/.test(s['Documento']) && n(s, GRAXA) === '0/0/1/0/2/0', s));
s = await sol(N1); ok('nova em falta, ligada à original', v(s['Etapa'] === 'Em falta' && s['Origem'] === RQ && s['Frente'] === 'FRENTE 2' && s.it.length === 2 && n(s, GRAXA) === '0/0/0/0/0/2' && String(s['Prazo']).includes('T14:00'), s));
ok('o registro aponta a nova', v((await faltas(RQ)).every(f => f['Nova requisição'] === N1)));

// ===== chegou material: vai para a fila sozinho (urgente, prazo, quem pediu antes)
r = await req({ [GRAXA]: 2 }, { prazo: dia(1) }); const R2 = r.numero; ok('sem nenhum saldo: Em falta', v(r.etapa === 'Em falta' && r.pendentes === 1, r));
r = await req({ [GRAXA]: 2 }, { prazo: dia(9), prioridade: 'Urgente', motivoUrgencia: 'vazamento' }); const R3 = r.numero;
r = await ent(GRAXA, 5, C); ok('entrada atende na ordem', v(r.ok && r.pendencias.join() === [R3, R2, N1].join(), r));
s = await sol(N1); ok('sobrou 1 para a mais antiga: na fila Atender', v(s['Etapa'] === 'Pedida' && n(s, GRAXA) === '1/0/0/0/0/1', s));
r = await p('cancelarSolicitacao', { numero: R2 }); ok('cancela a R2: o saldo vai para a próxima', v(r.ok && r.pendencias.join() === N1 && n(await sol(N1), GRAXA) === '2/0/0/0/0/0', r));

// ===== deixar pronta e entregar
await conf('posição em prontos', 'Sim');
ok('posição obrigatória quando ligada', await at(R3, {}, pronta), false, 'posição');
ok('posição que não existe', await at(R3, {}, { modo: 'pronta', posicao: 'X9' }), false, 'não cadastrada');
r = await at(R3, {}, { modo: 'pronta', posicao: 'p-03' }); s = await sol(R3); ok('Pronta em P-03; saldo em PRONTOS', v(r.etapa === 'Pronta' && s['Posição'] === 'P-03' && await saldo(GRAXA, 'PRONTOS') === 2, r));
await conf('posição em prontos', 'Não');
ok('atender a que está pronta', await p('atenderRequisicao', { numero: R3 }), false, 'use Entregar');
ok('transferir de PRONTOS à mão', await p('movimentar', { mov: 'T01', data: hoje, itens: [{ codigo: GRAXA, quantidade: 1, local: 'PRONTOS', localDestino: B }] }), false, 'PRONTOS');
ok('_prontos não passa pela API', await p('movimentar', { mov: 'D01', _prontos: true, data: hoje, justificativa: 'x', itens: [{ codigo: GRAXA, quantidade: 1, local: 'PRONTOS' }] }), false, 'PRONTOS');
ok('entrada direto em PRONTOS', await ent(FITA, 1, 'PRONTOS'), false, 'PRONTOS');
ok('excluir PRONTOS', await p('excluirLocais', { codigos: ['PRONTOS'] }), false, 'sistema');
const trSep = (await dados()).movimentacoes.find(x => x['Local destino'] === 'PRONTOS')['Documento'];
ok('estornar a separação', await p('estornar', { documento: trSep, justificativa: 'x' }), false, 'cancele a requisição');
ok('quem retira não cadastrado', await p('entregarRequisicao', { numero: R3, pessoa: 'ZE', assinatura: ASS }), false, 'não cadastrada');
ok('mais que o pronto', await p('entregarRequisicao', { numero: R3, pessoa: 'ANA', assinatura: ASS, itens: itens({ [GRAXA]: 6 }) }), false, 'maior que a pronta');
let antes = await saldo(GRAXA, C);
r = await p('entregarRequisicao', { numero: R3, pessoa: 'ana', assinatura: ASS, itens: itens({ [GRAXA]: 1 }) });
ok('retirou menos: o resto volta e conclui', v(r.ok && r.documento === R3 && r.etapa === 'Entregue' && r.voltou === 1 && await saldo(GRAXA, C) === antes + 1 && await saldo(GRAXA, 'PRONTOS') === 0 && n(await sol(R3), GRAXA) === '0/0/1/1/0/0', r));

// ===== estorno: volta ao endereço, não reabre
antes = await saldo(GRAXA, C);
ok('estorna entrega que saiu de PRONTOS', await p('estornar', { documento: R3, justificativa: 'errou' }));
s = await sol(R3); ok('voltou ao endereço e ficou Estornada', v(s['Etapa'] === 'Estornada' && s['Status'] === 'Cancelada' && await saldo(GRAXA, C) === antes + 1 && await saldo(GRAXA, 'PRONTOS') === 0, s));
antes = await saldo(FITA, A); ok('estorna entrega direta', await p('estornar', { documento: RQ, justificativa: 'errou' }));
s = await sol(RQ); ok('direta: idem', v(s['Etapa'] === 'Estornada' && await saldo(FITA, A) === antes + 5 && (await tar(RQ, 'Aberta')).length === 0, s));
ok('estornada não se atende', await p('atenderRequisicao', { numero: RQ }), false, 'cancelada');

// ===== divergência (sistema x físico): contagem automática, só do material naquele endereço
await p('cancelarSolicitacao', { numero: N1 }); await ent(GRAXA, 4, A); // A tem FITA e GRAXA
r = await req({ [FITA]: 5 }, { pessoa: 'JOAO' }); const R4 = r.numero, outra = (await req({ [FITA]: 1 })).numero;
ok('a menos sem motivo', await at(R4, { [FITA]: { quantidade: 3 } }), false, 'por que separou');
r = await at(R4, { [FITA]: { quantidade: 3, motivo: FALTA } }); ok('entrega 3, faltam 2', v(r.ok && r.etapa === 'Entregue' && r.nova && r.faltas.length === 1, r)); const N4 = r.nova;
let f = (await faltas(R4))[0]; ok('registro da divergência; contagem só pedida', v(f['Tipo'] === 'Divergência' && f['Local'] === A && +f['Quantidade'] === 2 && f['Situação'] === 'Aguardando contagem' && +f['Saldo no sistema'] === 15, f));
s = await sol(N4); ok('a nova não reserva o saldo em dúvida', v(s['Etapa'] === 'Em falta' && n(s, FITA) === '0/0/0/0/0/2', s));
ok('não abre com outra separando ali', await abre(R4), false, 'tarefas de estoque abertas');
r = await at(outra); ok('a outra ainda é atendida; nenhum inventário aberto sozinho', v(r.ok && r.etapa === 'Entregue' && !(await dados()).inventarios.length, r));
r = await abre(R4); ok('o inventariante abre', r); const INV = r.id; let d = await dados(); const it = d.inventarioItens.filter(i => i['Inventário'] === INV);
ok('inventário só da FITA em A', v(it.length === 1 && it[0]['Código'] === FITA && it[0]['Local'] === A && (await faltas(R4))[0]['Situação'] === 'Em contagem', it));
r = await req({ [GRAXA]: 9 }); ok('outro material do mesmo endereço segue livre', v((await tar(r.numero)).some(t => t['Local'] === A), r)); await p('cancelarSolicitacao', { numero: r.numero });
// conta 10 (o sistema tem 14)
for (let k = 0; k < 2; k++) r = await p('contarInventario', { id: INV, itens: [{ codigo: FITA, local: A, contado: 10, justificativa: 'falta' }], extras: [] });
await p('justificarInventario', { id: INV, itens: [{ codigo: FITA, local: A, motivo: 'Perda', justificativa: 'falta' }] });
d = await dados(); console.log('     inventário:', d.inventarios.find(i => i['ID'] === INV)['Status']);
r = await p('decidirInventario', { id: INV, aprovar: true, motivo: 'ok' }); ok('aprova o ajuste', r);
ok('contou: falta encerrada, saldo certo e a nova entra na fila', v((await faltas(R4))[0]['Situação'] === 'Encerrada' && await saldo(FITA, A) === 14 - 4 && (await sol(N4))['Etapa'] === 'Pedida', [await faltas(R4), await sol(N4), await saldo(FITA, A)]));

// ===== achou em outro endereço
await ent(FITA, 4, D);
r = await at(N4, { [FITA]: { quantidade: 0, motivo: FALTA } }, { extras: [{ codigo: FITA, local: D, quantidade: 3 }] }); ok('extra além da falta', r, false, 'só até o que faltou');
ok('extra no próprio endereço', await at(N4, { [FITA]: { quantidade: 0, motivo: FALTA } }, { extras: [{ codigo: FITA, local: A, quantidade: 1 }] }), false, 'não pode ser usado');
r = await at(N4, { [FITA]: { quantidade: 1, motivo: FALTA } }, { extras: [{ codigo: FITA, local: D, quantidade: 1 }] });
m = await movs(N4); ok('completou com o outro endereço: sem requisição nova', v(r.ok && r.etapa === 'Entregue' && !r.nova && m.length === 2 && m[1]['Local'] === D, [r, m]));
r = await abre(N4); ok('cancela a contagem: volta a ficar pedida', v((await p('cancelarInventario', { id: r.id, motivo: 'x' })).ok && (f = (await faltas(N4))[0])['Situação'] === 'Aguardando contagem', f));
r = await req({ [FITA]: 5 }); const R5 = r.numero; ok('não reserva do endereço em dúvida', v((await tar(R5)).every(t => t['Local'] === D) && r.pendentes === 1, r));
ok('liberar sem motivo', await p('tratarFalta', { numero: f['Nº'], acao: 'liberar' }), false, 'motivo');
r = await p('tratarFalta', { numero: f['Nº'], acao: 'liberar', motivo: 'conferido' }); ok('liberou: reserva o resto', v(r.ok && r.pendencias.join() === R5 && n(await sol(R5), FITA) === '5/0/0/0/0/0', r));

// ===== nada achado: a mesma requisição fica em falta; pedir a contagem à mão; encerrar só com o registro
await conf('divergência pede inventário', 'Não');
ok('opção inválida', await conf('depois da falta', 'xx'), false, 'Nova requisição');
const nada = async rq => Object.fromEntries((await tar(rq, 'Aberta')).map(t => [t['Código'], { quantidade: 0, motivo: FALTA }]));
r = await at(R5, await nada(R5), { pessoa: '', assinatura: '' }); ok('não achou nada: Em falta, sem outra requisição e sem assinatura', v(r.ok && r.etapa === 'Em falta' && !r.nova && !r.documento, r));
f = (await faltas(R5)).find(x => x['Situação'] === 'Sem contagem'); r = await p('tratarFalta', { numero: f['Nº'], acao: 'contar' }); ok('pede a contagem depois', v(r.ok && (await faltas(R5)).some(x => x['Situação'] === 'Aguardando contagem'), r));
for (const x of (await faltas()).filter(x => ['Sem contagem', 'Aguardando contagem'].includes(x['Situação']))) await p('tratarFalta', { numero: x['Nº'], acao: 'liberar', motivo: 'ok' });
ok('liberado: volta para Atender', v((await sol(R5))['Etapa'] === 'Pedida'));
await p('cancelarSolicitacao', { numero: R5 });
await conf('depois da falta', 'Encerrar');
r = await req({ [ESTOPA]: 2 }); ok('sem saldo: encerra com o registro', v(r.ok && r.etapa === 'Cancelada' && (await faltas(r.numero)).length === 1 && /registro de falta/.test((await sol(r.numero))['Motivo da decisão']), r));
r = await req({ [FITA]: 2, [ESTOPA]: 1 }); const R6 = r.numero; r = await at(R6); ok('entrega o que há e encerra', v(r.etapa === 'Entregue' && !r.nova && n(await sol(R6), ESTOPA) === '0/0/0/0/1/0', r));
await conf('depois da falta', 'Nova requisição');

// ===== prazo só no urgente
const R0 = await p('solicitar', { pessoa: 'JOAO', destino: 'MANUTENÇÃO', itens: itens({ [FITA]: 1 }) }); ok('normal sem prazo', v(R0.ok && !(await sol(R0.numero))['Prazo'], R0)); await p('cancelarSolicitacao', { numero: R0.numero });
ok('urgente sem prazo', await p('solicitar', { pessoa: 'JOAO', destino: 'MANUTENÇÃO', prioridade: 'Urgente', motivoUrgencia: 'x', itens: itens({ [FITA]: 1 }) }), false, 'até quando');

// ===== não precisa de tudo; só a pessoa do pedido; sem assinatura
await conf('outra pessoa pode retirar', 'Não'); await conf('assinatura na retirada', 'Não');
r = await req({ [FITA]: 3 }); const R7 = r.numero; let ts7; ok('outra pessoa não retira', await at(R7), false, 'Só JOAO');
ts7 = await tar(R7, 'Aberta'); r = await at(R7, {}, { pessoa: 'JOAO', assinatura: '', itens: ts7.map((t, i) => i ? { numero: t['Nº'] } : { numero: t['Nº'], quantidade: t['Quantidade'] - 1, motivo: MENOS }) }); ok('não precisa de tudo: sem falta', v(r.ok && r.etapa === 'Entregue' && !r.nova && !r.faltas.length && n(await sol(R7), FITA) === '0/0/2/1/0/0', r));

// ===== cancelar depois de pronta: guarda no mesmo passo
r = await req({ [FITA]: 2 }); const R8 = r.numero; await at(R8, {}, pronta); let ts = await tar(R8);
ok('endereço inválido para guardar', await p('cancelarSolicitacao', { numero: R8, itens: [{ numero: ts[0]['Nº'], destino: 'XX' }] }), false, 'Endereço inválido');
await p('salvarUsuario', { usuario: 'sol', nome: 'Sol', perfil: 'Solicitante', senha: 'segredo2', trocarSenha: false });
const T2 = (await post('login', { usuario: 'sol', senha: 'segredo2' })).token;
for (const a of ['entregarRequisicao', 'atenderRequisicao', 'tratarFalta', 'cancelarSolicitacao']) ok('solicitante não: ' + a, await post(a, { numero: R8 }, T2), false, a === 'cancelarSolicitacao' ? 'Só quem pediu' : 'permissão');
antes = await saldo(FITA, B); r = await p('cancelarSolicitacao', { numero: R8, motivo: 'desistiu', itens: ts.map(t => ({ numero: t['Nº'], destino: B })) });
ok('cancelada e guardada em B', v(r.ok && r.etapa === 'Cancelada' && await saldo(FITA, B) === antes + 2 && await saldo(FITA, 'PRONTOS') === 0, r));

// ===== aprovação
await p('salvarConfig', { parametros: { 'Requisição exige aprovação': 'Sim' } });
let tot = 0; for (const l of [A, B, C, D]) tot += await saldo(GRAXA, l);
r = await req({ [GRAXA]: tot + 4 }); const R9 = r.numero; s = await sol(R9); ok('pendente: reserva o que há, sem registrar falta ainda', v(s['Status'] === 'Pendente' && n(s, GRAXA) === tot + '/0/0/0/0/4' && !(await faltas(R9)).length, s));
await p('decidirSolicitacao', { numero: R9, aprovar: true, itens: [{ codigo: GRAXA, aprovada: tot + 1 }] }); s = await sol(R9);
ok('aprovada menor: falta 1, registrada', v(s['Etapa'] === 'Pedida' && n(s, GRAXA) === tot + '/0/0/0/0/1' && +(await faltas(R9))[0]['Quantidade'] === 1, s));
r = await req({ [GRAXA]: 1 }); await p('decidirSolicitacao', { numero: r.numero, aprovar: false, motivo: 'não' }); ok('rejeitada, sem falta', v((await sol(r.numero))['Status'] === 'Rejeitada' && !(await faltas(r.numero)).length));
await p('salvarConfig', { parametros: { 'Requisição exige aprovação': 'Não' } });
ok('desligar com requisição aberta', await cfg('tarefas na requisição (S01)', 'Não'), false, 'em aberto');
await p('cancelarSolicitacao', { numero: R9 });

// ===== lote: a entrega baixa o lote separado; o resto volta no lote certo
await cfg('saldo por lote e validade', 'Sim');
const COLA = (await p('salvarMaterial', { descricao: 'COLA', familia: 'GERAL', unidade: 'UN', validade: true })).codigo;
await ent(COLA, 2, A, { lote: 'L1', validade: '2027-09-01' }); await ent(COLA, 4, A, { lote: 'L2', validade: '2027-03-01' });
r = await req({ [COLA]: 5 }); const RL = r.numero; ok('separa os dois lotes', await at(RL, {}, pronta));
r = await p('entregarRequisicao', { numero: RL, pessoa: 'JOAO', itens: itens({ [COLA]: 4 }) }); m = await movs(RL);
ok('baixou L2 e devolveu o L1', v(r.ok && r.voltou === 1 && m.length === 1 && m[0]['Lote'] === 'L2' && +m[0]['Quantidade'] === 4 && await saldo(COLA, A) === 2, [r, m]));
ok('estorna com lote', await p('estornar', { documento: RL, justificativa: 'x' })); ok('saldo de volta', v(await saldo(COLA, A) === 6));
let z = 0; for (const c of [COLA, GRAXA, FITA]) z += Math.abs(await saldo(c, 'PRONTOS')); ok('PRONTOS zerado no fim', v(z === 0));
for (const x of (await dados()).solicitacoes.filter(x => x['Status'] === 'Aprovada')) await p('cancelarSolicitacao', { numero: x['Nº'] });
ok('sem requisição aberta: desliga', await cfg('tarefas na requisição (S01)', 'Não'));
console.log(falhas ? falhas + ' falha(s)' : 'Tudo certo');
