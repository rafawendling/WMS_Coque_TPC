// EPI higienizável: cadastro (volta como), entrega com a devolução do anterior, conversão do código, pendente da pessoa e estorno ligado
// (node cloudflare/teste/teste13.mjs, depois de gerar.mjs)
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
const T = (await post('login', { usuario: 'admin', senha: 'segredo1' })).token, p = (a, d) => post(a, d, T);
let falhas = 0;
const ok = (nome, r, esperaOk = true, trecho) => {
  const passou = !!r.ok === esperaOk && (!trecho || String((r.avisosArmz || []).join(' ') + (r.erro || '')).includes(trecho));
  if (!passou) falhas++;
  console.log((passou ? 'ok   ' : 'FALHA') + ' ' + nome + (r.erro ? ' → ' + (r.avisosArmz || [r.erro]).join(' | ') : '') + (!passou ? ' ' + JSON.stringify(r).slice(0, 400) : ''));
};
const v = (c, extra) => ({ ok: !!c, extra });
const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10), ASS = 'data:image/png;base64,AAAA';
const dados = () => p('dados', {}), movs = async () => (await dados()).movimentacoes.filter(m => m['Status'] !== 'Estornado');
const saldo = async (cod, loc) => (await movs()).filter(m => m['Código'] === cod).reduce((a, m) => a + (m['Local'] === loc ? ({ 'Entrada': 1, 'Devolução': 1, 'Saída': -1 }[m['Tipo']] || 0) * +m['Quantidade'] : 0), 0);
await p('salvarArea', { area: 'DEP', descricao: 'Dep', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 3 }] });
await p('gerarEnderecos', { area: 'DEP', faixas: [{ de: '1', ate: '2' }] });
await p('salvarFamilia', { familia: 'EPI MÃOS', prefixo: 'EPM', tipo: 'EPI' }); await p('salvarFamilia', { familia: 'GERAL', prefixo: 'GER' });
for (const [n, m] of [['Carlos', '1'], ['Ana', '2'], ['Bia', '3']]) await p('salvarPessoa', { nome: n, matricula: m, funcao: 'operador' });
const A = 'DEP-001', mat = (desc, x) => p('salvarMaterial', Object.assign({ descricao: desc, familia: 'EPI MÃOS', unidade: 'PAR' }, x));
const HIG = (await mat('LUVA USADA')).codigo;
let r = await mat('LUVA NOVA', { higienizavel: true, voltaComo: HIG, custoHig: 6.8, ultimoCusto: 28 }); ok('cadastro higienizável', r); const NOVA = r.codigo;
let m = (await dados()).materiais, x = m.find(i => i['Código'] === HIG);
ok('o higienizado fica marcado, com o custo da higienização', v(x['Higienizável'] === 'Sim' && !x['Volta como'] && +x['Último custo'] === 6.8, x));
ok('volta como: outra unidade não', await mat('LUVA CAIXA', { unidade: 'CX', higienizavel: true, voltaComo: HIG }), false, 'este material é em');
ok('volta como: não encadeia', await mat('LUVA ENCADEADA', { higienizavel: true, voltaComo: NOVA }), false, 'já volta como');
ok('higienizado em uso não se desmarca', await mat('LUVA USADA', { codigo: HIG, higienizavel: false }), false, 'precisa continuar');
ok('editar sem o campo não apaga', await mat('LUVA NOVA', { codigo: NOVA }));
ok('continua higienizável', v((await dados()).materiais.find(i => i['Código'] === NOVA)['Volta como'] === HIG));
const COMUM = (await mat('LUVA COMUM')).codigo;
const mov = (mv, itens, ex) => p('movimentar', Object.assign({ mov: mv, data: hoje, itens: [].concat(itens) }, ex || {}));
ok('estoque', await mov('E02', [NOVA, HIG, COMUM].map(c => ({ codigo: c, quantidade: 20, valorUnitario: c === HIG ? 6.8 : 28, local: A }))));
const ent = (cod, pes, dev, ex) => mov('S02', { codigo: cod, quantidade: 1, local: A }, Object.assign({ pessoa: pes, motivo: 'Troca por desgaste', assinatura: ASS, declaracao: 'x', devolucoes: dev }, ex || {}));
const higi = [{ codigo: HIG, quantidade: 1, destino: 'higienizar' }];
ok('1ª entrega, sem devolução', await ent(NOVA, 'Carlos', []));
r = await ent(HIG, 'Carlos', higi); ok('troca com devolução numa gravação só', r);
let ms = await movs(), dv = ms.find(i => i['Doc. origem'] === r.documento);
ok('E04 ligada à entrega, no código higienizado', v(dv && dv['Cód. mov.'] === 'E04' && dv['Código'] === HIG && dv['Local'] === 'HIGIENIZACAO' && dv['Centro de custo'] && r.devolucoes[0].documento === dv['Documento'], dv));
ok('entrega com a assinatura', v(ms.find(i => i['Documento'] === r.documento)['Aceite']));
const docTroca = r.documento;
ok('devolver mais que o pendente pede confirmação', await ent(HIG, 'Carlos', [{ codigo: HIG, quantidade: 3, destino: 'higienizar' }]), false, 'a devolver');
const antes = (await movs()).length;
ok('erro na devolução não grava a entrega', await ent(COMUM, 'Carlos', [{ codigo: COMUM, quantidade: 1, destino: 'higienizar' }]), false, 'não é higienizável');
ok('nada gravado', v((await movs()).length === antes));
ok('devolução de outro material', await ent(COMUM, 'Carlos', higi), false, 'não corresponde');
ok('estorno da entrega desfaz as duas', await p('estornar', { documento: docTroca, justificativa: 'teste' }));
ok('higienização zerada', v(await saldo(HIG, 'HIGIENIZACAO') === 0));
r = await ent(HIG, 'Carlos', [{ codigo: HIG, quantidade: 1, destino: 'descartar' }], { motivo: 'Dano' }); ok('troca com descarte', r);
dv = (await movs()).find(i => i['Doc. origem'] === r.documento);
ok('D02 no código que a pessoa tinha, sem mexer no saldo', v(dv['Cód. mov.'] === 'D02' && dv['Código'] === NOVA && await saldo(HIG, 'HIGIENIZACAO') === 0, dv));
ok('entrega à Ana', await ent(NOVA, 'Ana', [])); ok('Ana perdeu', await ent(NOVA, 'Ana', [], { motivo: 'Perda' }));
ok('o perdido não fica pendente', await mov('E04', { codigo: NOVA, quantidade: 2 }, { pessoa: 'Ana' }), false, 'tem 1 PAR');
ok('devolução avulsa do novo', await mov('E04', { codigo: NOVA, quantidade: 1 }, { pessoa: 'Ana' }));
ok('entra como higienizado', v(await saldo(HIG, 'HIGIENIZACAO') === 1 && await saldo(NOVA, 'HIGIENIZACAO') === 0));
const cc = (await p('salvarCentroCusto', { nome: 'VISITANTES' })), cods = (await dados()).centrosCusto || [];
r = await mov('S03', { codigo: NOVA, quantidade: 1, local: A }, { pessoa: 'Visita', empresa: 'X', destino: cc.codigo || 'VISITANTES', assinatura: ASS }); ok('entrega a convidado', r);
const EV = r.documento;
ok('convidado devolve', await mov('E04', { codigo: NOVA, quantidade: 1 }, { docOrigem: EV }));
ok('não devolve duas vezes', await mov('E04', { codigo: NOVA, quantidade: 1 }, { docOrigem: EV }), false, 'Quantidade maior');
// perfil que só entrega EPI: recebe o anterior na troca, mas não lança devolução avulsa
ok('perfil só de entrega', await p('salvarPerfil', { perfil: 'EPI', modulos: { epi: 2 }, especiais: [] }));
ok('usuário do perfil', await p('salvarUsuario', { usuario: 'joao', nome: 'João', perfil: 'EPI', senha: 'segredo2', trocarSenha: false }));
{ const TJ = (await post('login', { usuario: 'joao', senha: 'segredo2' })).token, d = { mov: 'S02', data: hoje, pessoa: 'Carlos', motivo: 'Troca por desgaste', assinatura: ASS, declaracao: 'x', itens: [{ codigo: HIG, quantidade: 1, local: A }], devolucoes: higi };
  ok('faz a troca com devolução', await post('movimentar', d, TJ));
  ok('não lança E04 avulsa', await post('movimentar', { mov: 'E04', data: hoje, pessoa: 'Carlos', itens: [{ codigo: HIG, quantidade: 1 }] }, TJ), false, 'não lança E04'); }
// marcas diferentes do mesmo tipo se trocam: entrega a higienizada de uma e recebe a nova da outra, no código certo
const HIG2 = (await mat('LUVA USADA B')).codigo, NOVA2 = (await mat('LUVA NOVA B', { higienizavel: true, voltaComo: HIG2, custoHig: 6.8 })).codigo;
await mov('E02', { codigo: NOVA2, quantidade: 5, valorUnitario: 30, local: A }); await p('salvarPessoa', { nome: 'Davi', matricula: '4', funcao: 'operador' });
ok('nova da marca B', await ent(NOVA2, 'Davi', []));
r = await ent(HIG, 'Davi', [{ codigo: NOVA2, quantidade: 1, destino: 'higienizar' }]); ok('troca entre marcas', r);
ok('volta no código da marca B', v((await movs()).find(i => i['Doc. origem'] === r.documento)['Código'] === HIG2));
// cadastro cria o item higienizado junto
await p('salvarFamilia', { familia: 'EPI CORPO', prefixo: 'EPC', tipo: 'EPI' });
const cria = (desc, x, h) => p('salvarMaterial', Object.assign({ descricao: desc, familia: 'EPI CORPO', unidade: 'UN', higienizavel: true, custoHig: 12.5, criarHig: Object.assign({ familia: 'EPI CORPO', descricao: desc + ' - HIG', tamanhos: 'cada' }, h) }, x));
const reg = async c => (await dados()).materiais.find(i => i['Código'] === c);
r = await cria('MACACÃO TAM G', { variacao: 'G' }); ok('cria o higienizado por tamanho', v(r.ok && r.codigo === 'EPC-001-G' && r.higienizado === 'EPC-001-G-HIG', r));
{ const n = await reg('EPC-001-G'), h = await reg('EPC-001-G-HIG'); ok('dados do criado', v(n['Volta como'] === 'EPC-001-G-HIG' && h['Higienizável'] === 'Sim' && !h['Volta como'] && +h['Último custo'] === 12.5 && h['Unidade'] === 'UN', h)); }
r = await cria('MACACÃO TAM M', { modelo: 'EPC-001', variacao: 'M' }); ok('outro tamanho, também com -HIG', v(r.higienizado === 'EPC-001-M-HIG', r));
r = await cria('MACACÃO NOVO', {}); ok('sem tamanho; os -HIG não mexem na numeração', v(r.codigo === 'EPC-002' && r.higienizado === 'EPC-002-HIG', r));
ok('variação HIG é do higienizado', await cria('MACACÃO X', { variacao: 'HIG' }), false, 'reservada');
r = await cria('LUVA C TAM 9', { variacao: '9', familia: 'EPI MÃOS' }, { tamanhos: 'todos' }); ok('um código só, em outra família', v(r.ok && r.higienizado === r.codigo.replace(/-9$/, '-HIG'), r));
const nMat = (await dados()).materiais.length;
ok('descrição repetida não cria nada', await cria('CAPUZ', {}, { descricao: 'LUVA USADA' }), false, 'já existe material com essa descrição');
ok('família que não é EPI', await cria('CAPUZ', {}, { familia: 'GERAL' }), false, 'família de EPI');
ok('nada criado', v((await dados()).materiais.length === nMat));
await mat('LUVA COMUM', { codigo: COMUM }); r = await mat('LUVA COMUM', { codigo: COMUM, higienizavel: true, criarHig: { familia: 'EPI MÃOS', descricao: 'LUVA COMUM HIG' } });
ok('cria ao editar um existente', v(r.ok && r.higienizado && (await reg(COMUM))['Volta como'] === r.higienizado, r));
ok('o higienizado não cria outro', await mat('LUVA USADA', { codigo: HIG, higienizavel: true, criarHig: { familia: 'EPI MÃOS', descricao: 'X' } }), false, 'já é o código higienizado');
// deixar para depois: a devolução é informada na confirmação
await p('salvarConfigArmazenagem', { parametros: { 'Armazenagem: tarefas na entrega de EPI (S02/S03)': 'Sim' } });
ok('entrega à Bia', await ent(NOVA, 'Bia', []));
r = await ent(HIG, 'Bia', higi, { entregarDepois: true, assinatura: '' }); ok('deixar para depois', v(r.ok && r.tipoTarefa === 'epi', r));
const t = (await dados()).tarefas.find(i => i['Requisição'] === r.documento);
const nHig = await saldo(HIG, 'HIGIENIZACAO');
r = await p('confirmarTarefas', { itens: [{ numero: t['Nº'], quantidade: 1 }], assinatura: ASS, declaracao: 'x', devolucoes: higi }); ok('confirma com devolução', r);
ok('usado entrou na higienização', v(await saldo(HIG, 'HIGIENIZACAO') === nHig + 1));
// lavagem: envio, volta parcial, reprovada, custo e proteção do local
{ const S = async (c, l) => { let q = 0; for (const m of await movs()) if (m['Código'] === c) { const s = { 'Entrada': 1, 'Devolução': 1, 'Saída': -1, 'Descarte': -1 }[m['Tipo']] || 0; if (m['Local'] === l) q += (m['Tipo'] === 'Transferência' ? -1 : s) * +m['Quantidade']; if (m['Tipo'] === 'Transferência' && m['Local destino'] === l) q += +m['Quantidade']; } return q; };
  const e04 = (await movs()).filter(m => m['Cód. mov.'] === 'E04' && m['Código'] === HIG); ok('devolução nova vale zero e não abate', v(e04.length && e04.every(m => +m['Valor total'] === 0 && m['Motivo'] === 'Higienização'), e04[0]));
  const n = await S(HIG, 'HIGIENIZACAO'), a0 = await S(HIG, A);
  ok('não envia mais do que tem', await p('enviarLavagem', { itens: [{ codigo: HIG, quantidade: n + 1 }] }), false, 'Saldo insuficiente');
  ok('só o código de higienizado', await p('enviarLavagem', { itens: [{ codigo: NOVA, quantidade: 1 }] }), false, 'não está no código de higienizado');
  r = await p('enviarLavagem', { itens: [{ codigo: HIG, quantidade: n }], observacao: 'Lavanderia X' }); ok('envia', v(r.ok && r.documento === 'LV-000001', r)); const LV = r.documento;
  ok('saldo na lavanderia, sem valor', v(n >= 4 && await S(HIG, 'LAVANDERIA') === n && await S(HIG, 'HIGIENIZACAO') === 0 && +(await movs()).find(m => m['Documento'] === LV)['Valor total'] === 0, n));
  ok('transferência comum não tira da lavanderia', await mov('T01', { codigo: HIG, quantidade: 1, local: 'LAVANDERIA', localDestino: A }, { _lavagem: true }), false, 'LAVANDERIA guarda');
  ok('entrega não sai da lavanderia', await mov('S02', { codigo: HIG, quantidade: 1, local: 'LAVANDERIA' }, { pessoa: 'Bia', motivo: 'Dano', assinatura: ASS }), false, 'LAVANDERIA guarda');
  ok('volta exige endereço de estoque', await p('receberLavagem', { itens: [{ codigo: HIG, boas: 1, local: 'HIGIENIZACAO' }] }), false, 'endereço de estoque');
  const nm = (await movs()).length; ok('recebe a mais: nada gravado', await p('receberLavagem', { itens: [{ codigo: HIG, boas: n, reprovadas: 1, local: A }] }), false, 'Saldo insuficiente'); ok('sem meia gravação', v((await movs()).length === nm));
  r = await p('receberLavagem', { itens: [{ codigo: HIG, boas: n - 2, reprovadas: 1, local: A }] }); ok('recebe parcial', r); const M = await movs(), t1 = M.find(m => m['Documento'] === r.docBoas), d1 = M.find(m => m['Documento'] === r.docReprovadas);
  ok('boas pelo custo da lavagem, reprovada sem valor', v(+t1['Valor unitário'] === 6.8 && d1['Cód. mov.'] === 'D01' && +d1['Valor total'] === 0, [t1, d1]));
  ok('saldos', v(await S(HIG, A) === a0 + n - 2 && await S(HIG, 'LAVANDERIA') === 1));
  ok('remessa já recebida não se estorna', await p('estornar', { documento: LV, justificativa: 'x' }), false, 'negativo');
  ok('perfil de higienização', await p('salvarPerfil', { perfil: 'HIG', modulos: { higienizacao: 2 }, especiais: [] })); await p('salvarUsuario', { usuario: 'rita', nome: 'Rita', perfil: 'HIG', senha: 'segredo3', trocarSenha: false });
  const TR = (await post('login', { usuario: 'rita', senha: 'segredo3' })).token; ok('recebe sem ter transferência', await post('receberLavagem', { itens: [{ codigo: HIG, boas: 1, local: A }] }, TR));
  const TJ = (await post('login', { usuario: 'joao', senha: 'segredo2' })).token; ok('quem só entrega EPI não envia', await post('enviarLavagem', { itens: [{ codigo: HIG, quantidade: 1 }] }, TJ), false); }
console.log(falhas ? falhas + ' falha(s)' : 'tudo certo'); process.exit(falhas ? 1 : 0);
