// Correções do teste geral de 24/12/2026: ordem das colunas, patrimônio com entrada, NF repetida, devolução maior que a entrega,
// valor negativo, fração, pessoa não cadastrada, estorno de saldo reservado e aviso de inspeção zerado
// (node cloudflare/teste/teste9.mjs, depois de gerar.mjs)
import { readFileSync } from 'node:fs';
import { d1Falso } from './d1fake.mjs';
import worker from '../src/index.js';
import { Planilha } from '../src/planilha.js';
import { criarApp } from '../src/codigo.gen.js';
import { ambienteGAS } from '../src/gas.js';
const DB = d1Falso(); DB.raw.exec(readFileSync(new URL('../migrations/0001_esquema.sql', import.meta.url), 'utf8'));
const env = { DB, AMBIENTE: 'Testes', ASSETS: { fetch: () => new Response('') } }, ctx = { waitUntil() {} };
{ const pl = await Planilha.carregar(DB, {}); const app = criarApp(ambienteGAS(pl, pl.ctrl, [])); app.configurarPlanilha(); app.salvarUsuario_({ usuario: 'admin', nome: 'Admin', perfil: 'Administrador', senha: 'segredo1', trocarSenha: false }, { nome: 'T' }); await pl.gravar(); }
// colunas novas do material em ordem diferente da do código, como na base de testes
{ const tem = DB.raw.prepare('PRAGMA table_info("Materiais")').all().map(c => c.name);
  for (const c of ['Controle periódico', 'Periodicidade (dias)', 'Produto químico', 'FDS obrigatória', 'Checklist digital']) if (tem.includes(c)) DB.raw.exec('ALTER TABLE "Materiais" DROP COLUMN "' + c + '"');
  for (const c of ['Produto químico', 'FDS obrigatória', 'Checklist digital', 'Controle periódico', 'Periodicidade (dias)']) DB.raw.exec('ALTER TABLE "Materiais" ADD COLUMN "' + c + '"'); }
const post = async (acao, dados, token) => (await worker.fetch(new Request('https://x/api', { method: 'POST', body: JSON.stringify({ acao, dados, token }) }), env, ctx)).json();
const T = (await post('login', { usuario: 'admin', senha: 'segredo1' })).token, p = (a, d) => post(a, d, T);
let falhas = 0;
const ok = (nome, r, esperaOk = true, trecho) => {
  const passou = !!r.ok === esperaOk && (!trecho || String((r.avisosArmz || []).join(' ') + (r.erro || '')).includes(trecho));
  if (!passou) falhas++;
  console.log((passou ? 'ok   ' : 'FALHA') + ' ' + nome + (r.erro ? ' → ' + (r.avisosArmz || [r.erro]).join(' | ') : '') + (!passou ? ' ' + JSON.stringify(r).slice(0, 300) : ''));
};
const v = (c, extra) => ({ ok: !!c, extra });
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);
const cfg = (k, x) => p('salvarConfigArmazenagem', { parametros: { ['Armazenagem: ' + k]: x } });
const dados = () => p('dados', {}), tarefas = async doc => (await dados()).tarefas.filter(t => t['Requisição'] === doc);
const mov = (m, itens, extra) => p('movimentar', Object.assign({ mov: m, data: hoje, itens: [].concat(itens) }, extra || {}));

await p('salvarArea', { area: 'DEP', descricao: 'Dep', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 3 }, { nome: 'Box', digitos: 2 }] });
await p('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '1' }, { de: 'a', ate: 'c' }] });
await p('salvarFamilia', { familia: 'GERAL', prefixo: 'GER' });
await p('salvarFamilia', { familia: 'DETECTORES', prefixo: 'DET', tipo: 'EPC' });
await p('salvarFamilia', { familia: 'EPI MÃOS', prefixo: 'EPM', tipo: 'EPI' });
await p('salvarCentroCusto', { nome: 'MANUTENÇÃO' }); await p('salvarPessoa', { nome: 'Carlos', matricula: '1', funcao: 'operador' });
const A = 'DEP-001-A', B = 'DEP-001-B';

// colunas
let r = await p('salvarMaterial', { descricao: 'DETECTOR DE GÁS', familia: 'DETECTORES', unidade: 'UN', controle: 'Calibração', periodicidade: 180 }); ok('material com calibração', r);
const DET = r.codigo; let m = (await dados()).materiais.find(x => x['Código'] === DET);
ok('gravou nas colunas certas', v(m['Controle periódico'] === 'Calibração' && +m['Periodicidade (dias)'] === 180 && !m['Produto químico'] && !m['FDS obrigatória'], m));

// patrimônio com entrada: aviso não pode deixar unidade sem estoque; e não passa pelo RECEBIMENTO
await cfg('material fora do tipo de depósito ou da área', 'Avisar'); await cfg('tarefas na entrada (E01/E02/E05)', 'Sim');
const un = { codigo: DET, quantidade: 2, darEntrada: true, valorUnitario: 100, local: A };
ok('unidade com entrada pede confirmação', await p('salvarFerramenta', un), false, 'estratégia');
ok('nada foi criado antes de confirmar', v(!(await dados()).ferramentas.length));
r = await p('salvarFerramenta', Object.assign({ confirmarArmz: true }, un)); ok('confirmada cria as unidades', v(r.ok && r.patrimonios.length === 2 && /^EN-/.test(r.documento), r));
let d = await dados(); const e = d.movimentacoes.find(x => x['Documento'] === r.documento);
ok('entrada direto no endereço, sem tarefa', v(e['Local'] === A && +e['Quantidade'] === 2 && !d.tarefas.length, e));
ok('baixa da unidade', await p('situacaoFerramenta', { patrimonio: DET + '-P02', situacao: 'Baixada', justificativa: 'quebrou' }));
// chegada por NF de item com patrimônio: a armazenagem não pede o patrimônio
r = await mov('E01', { codigo: DET, quantidade: 1, local: B, valorUnitario: 9 }, { nf: '10', fornecedor: 'ACME', confirmarArmz: true }); ok('NF de item com patrimônio', r);
ok('armazena sem patrimônio', await p('confirmarTarefas', { confirmarArmz: true, itens: (await tarefas(r.documento)).map(t => ({ numero: t['Nº'] })) }));
await cfg('tarefas na entrada (E01/E02/E05)', 'Não'); await cfg('material fora do tipo de depósito ou da área', 'Desligado');

// NF repetida, valor negativo, fração
const G = (await p('salvarMaterial', { descricao: 'PARAFUSO', familia: 'GERAL', unidade: 'UN' })).codigo, L = (await p('salvarMaterial', { descricao: 'ÓLEO', familia: 'GERAL', unidade: 'L' })).codigo;
ok('NF 1', await mov('E01', { codigo: G, quantidade: 10, local: A, valorUnitario: 1 }, { nf: '0123', fornecedor: 'Forn X' }));
r = await mov('E02', { codigo: G, quantidade: 1, local: A, valorUnitario: 1 }); ok('devolve o nº da movimentação', v(/^M\d{6}$/.test(r.ids[0]), r)); await p('estornar', { documento: r.documento, justificativa: 'teste' });
ok('NF repetida avisa', await mov('E01', { codigo: G, quantidade: 1, local: A, valorUnitario: 1 }, { nf: '123', fornecedor: 'FORN  X' }), false, 'já foi lançada');
ok('mesma NF de outro fornecedor', await mov('E01', { codigo: G, quantidade: 1, local: B, valorUnitario: 1 }, { nf: '123', fornecedor: 'OUTRO' }));
r = await mov('E01', { codigo: G, quantidade: 1, local: B, valorUnitario: 1 }, { nf: '123', fornecedor: 'FORN X', confirmarArmz: true }); ok('NF repetida confirmada', r);
ok('aviso fica na observação', v(/Aviso aceito: A NF/.test((await dados()).movimentacoes.find(x => x['Documento'] === r.documento)['Observação'])));
ok('valor negativo', await mov('E02', { codigo: G, quantidade: 1, local: A, valorUnitario: -1 }), false, 'negativo');
ok('fração em UN', await mov('E02', { codigo: G, quantidade: 1.5, local: A, valorUnitario: 1 }), false, 'inteira');
ok('fração em L', await mov('E02', { codigo: L, quantidade: 1.5, local: A, valorUnitario: 1 }));

// EPI: pessoa e devolução
await p('salvarConfig', { parametros: { 'Assinatura na entrega de EPI': 'Não' } });
const LUV = (await p('salvarMaterial', { descricao: 'LUVA', familia: 'EPI MÃOS', unidade: 'PAR' })).codigo; await mov('E02', { codigo: LUV, quantidade: 9, local: A, valorUnitario: 1 });
const s02 = pessoa => mov('S02', { codigo: LUV, quantidade: 2, local: A }, { pessoa, destino: 'Uso individual (EPI)', motivo: 'Troca por desgaste' });
await p('salvarCentroCusto', { nome: 'Uso individual (EPI)' });
ok('entrega a pessoa não cadastrada', await s02('FULANO'), false, 'não cadastrada'); ok('entrega', await s02('CARLOS'));
ok('devolve 1 de 2', await mov('E04', { codigo: LUV, quantidade: 1 }, { pessoa: 'CARLOS' }));
ok('devolver mais que o pendente sem justificativa', await mov('E04', { codigo: LUV, quantidade: 5 }, { pessoa: 'CARLOS' }), false, 'justificativa');
ok('com justificativa avisa', await mov('E04', { codigo: LUV, quantidade: 5 }, { pessoa: 'CARLOS', justificativa: 'entregas antigas' }), false, 'a devolver');
ok('confirmada', await mov('E04', { codigo: LUV, quantidade: 5 }, { pessoa: 'CARLOS', justificativa: 'entregas antigas', confirmarArmz: true }));
{ const devs = (await dados()).movimentacoes.filter(x => x['Cód. mov.'] === 'E04');
  ok('E04 sem centro de custo vai para o uso individual', v(devs.length === 2 && devs.every(x => x['Destino'] === 'Uso individual (EPI)' && /^CC-/.test(x['Centro de custo'])), devs)); }
{ await p('salvarCentroCusto', { nome: 'VISITANTES' });
  const s3 = await mov('S03', { codigo: LUV, quantidade: 1, local: A }, { pessoa: 'JOSÉ VISITA', empresa: 'ACME', destino: 'VISITANTES', motivo: 'Convidado', confirmarArmz: true }); ok('entrega a convidado', s3);
  const evDoc = (await dados()).movimentacoes.filter(x => x['Cód. mov.'] === 'S03').pop()['Documento'];
  ok('devolução do convidado', await mov('E04', { codigo: LUV, quantidade: 1 }, { docOrigem: evDoc, pessoa: 'JOSÉ VISITA', confirmarArmz: true }));
  const dv = (await dados()).movimentacoes.filter(x => x['Cód. mov.'] === 'E04' && x['Doc. origem'] === evDoc)[0];
  ok('E04 de convidado volta ao centro de custo da entrega', v(dv && dv['Destino'] === 'VISITANTES', dv)); }

// estorno de saldo reservado (saldo de G: A 10, B 2)
await cfg('tarefas na requisição (S01)', 'Sim');
const t1 = await mov('T01', { codigo: G, quantidade: 4, local: A, localDestino: 'DEP-001-C' }); ok('transfere 4 para C', t1);
ok('fração na requisição', await p('solicitar', { prazo: '2099-01-01', pessoa: 'CARLOS', destino: 'MANUTENÇÃO', itens: [{ codigo: G, quantidade: 0.5 }] }), false, 'inteira');
const rq = await p('solicitar', { prazo: '2099-01-01', pessoa: 'CARLOS', destino: 'MANUTENÇÃO', itens: [{ codigo: G, quantidade: 12 }] }); ok('requisição reserva tudo', rq);
ok('estorno do reservado bloqueado', await p('estornar', { documento: t1.documento, justificativa: 'x' }), false, 'reservado em tarefas');
await p('cancelarSolicitacao', { numero: rq.numero }); ok('sem tarefa, estorna', await p('estornar', { documento: t1.documento, justificativa: 'x' }));

// ajuste de estoque só pelo inventário
const aj = { codigo: G, quantidade: 1, local: A };
ok('ajuste direto', await mov('A01', aj, { justificativa: 'x' }), false, 'só pelo inventário');
ok('ajuste direto fingindo inventário', await mov('A02', aj, { justificativa: 'x', inventario: 'I000001' }), false, 'só pelo inventário');
ok('ajuste pelo tipo', await p('movimentar', { tipo: 'Ajuste +', data: hoje, justificativa: 'x', itens: [aj] }), false, 'só pelo inventário');
ok('ajuste pela importação', await p('importarLancamentos', { grupos: [{ mov: 'A01', tipo: 'Ajuste +', data: hoje, justificativa: 'x', inventario: 'I000001', itens: [aj] }] }), false, 'só pelo inventário');
{ const i = await p('abrirInventario', { data: hoje, tipo: 'Item', materiais: [L], locais: [A] }); const it = x => ({ id: i.id, itens: [Object.assign({ codigo: L, local: A }, x)] });
  await p('contarInventario', it({ contado: 1 })); await p('contarInventario', it({ contado: 1 })); await p('justificarInventario', it({ justificativa: 'perda' }));
  await p('decidirInventario', { id: i.id, aprovar: true });
  ok('inventário aprovado gera o ajuste', v((await dados()).movimentacoes.some(x => x['Cód. mov.'] === 'A02' && x['Código'] === L && +x['Quantidade'] === 0.5))); }

// configurações
ok('aviso de inspeção aceita zero', await p('salvarConfig', { parametros: { 'Inspeção / calibração: avisar com antecedência (dias)': 0 } }));
ok('janela de consumo não aceita zero', await p('salvarConfig', { parametros: { 'Janela do consumo médio (dias)': 0 } }), false);
console.log(falhas ? falhas + ' FALHA(S)' : 'Tudo certo'); process.exit(falhas ? 1 : 0);
