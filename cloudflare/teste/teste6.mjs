// Locais: exclusão de endereços e cadastros de armazenagem, endereço fixo na estratégia e fim do local padrão
// (node cloudflare/teste/teste6.mjs, depois de gerar.mjs)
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
await p('salvarArea', { area: 'VAZ', descricao: 'Vazio', tipo: 'Armazenagem', estrutura: [{ nome: 'Rua', digitos: 2 }] });
await p('gerarEnderecos', { area: 'AL1', faixas: [{ de: 'A', ate: 'B' }, { de: '1', ate: '2' }] });
await p('gerarEnderecos', { area: 'VAZ', faixas: [{ de: '1', ate: '1' }] });
await p('salvarFamilia', { familia: 'GERAL', prefixo: 'GER' });
const m1 = (await p('salvarMaterial', { descricao: 'PARAFUSO', familia: 'GERAL', unidade: 'UN' })).codigo;
const m2 = (await p('salvarMaterial', { descricao: 'PORCA', familia: 'GERAL', unidade: 'UN' })).codigo;
const m3 = (await p('salvarMaterial', { descricao: 'ARRUELA', familia: 'GERAL', unidade: 'UN' })).codigo;
ok('materiais', { ok: m1 && m2 && m3 });

// migração: local padrão antigo (gravado direto no banco) vira endereço fixo e a coluna é apagada
sql('UPDATE Materiais SET "Local" = ? WHERE "Código" = ?', 'AL1-A-01', m1);
sql('UPDATE Materiais SET "Local" = ? WHERE "Código" = ?', 'TRANSITORIO', m2);
ok('estratégia antiga do PARAFUSO', await p('salvarEstrategia', { codigos: [m1], linhas: [{ tipoDeposito: 'AL1', limite: 80 }] }));
const d = await p('dados', {});
ok('dados (roda a migração)', d);
ok('Local dos materiais apagado', { ok: sql('SELECT COUNT(*) n FROM Materiais WHERE COALESCE("Local", \'\') <> \'\'')[0].n === 0 });
const e1 = sql('SELECT "Seq.", "Tipo de depósito", "Endereço fixo", "Limite ao juntar (%)" FROM EstrategiaMaterial WHERE "Código" = ? ORDER BY "Seq."', m1);
ok('fixo virou a linha 1 e a antiga foi para a 2', { ok: e1.length === 2 && e1[0]['Endereço fixo'] === 'AL1-A-01' && Number(e1[0]['Seq.']) === 1 && Number(e1[1]['Limite ao juntar (%)']) === 80 }, true);
ok('TRANSITORIO só foi apagado', { ok: sql('SELECT COUNT(*) n FROM EstrategiaMaterial WHERE "Código" = ?', m2)[0].n === 0 });
ok('migração não repete', await p('dados', {}));
ok('continua com 2 linhas', { ok: sql('SELECT COUNT(*) n FROM EstrategiaMaterial WHERE "Código" = ?', m1)[0].n === 2 });

// estratégia com endereço fixo
ok('fixo de outro depósito', await p('salvarEstrategia', { codigos: [m3], linhas: [{ tipoDeposito: 'AL1', enderecoFixo: 'VAZ-01' }] }), false, 'não é do tipo de depósito');
ok('fixo inexistente', await p('salvarEstrategia', { codigos: [m3], linhas: [{ tipoDeposito: 'AL1', enderecoFixo: 'AL1-Z-09' }] }), false, 'não cadastrado');
ok('fixo repetido', await p('salvarEstrategia', { codigos: [m3], linhas: [{ tipoDeposito: 'AL1', enderecoFixo: 'AL1-B-01' }, { tipoDeposito: 'AL1', enderecoFixo: 'AL1-B-01' }] }), false, 'mais de uma linha');
ok('dois fixos', await p('salvarEstrategia', { codigos: [m3], linhas: [{ tipoDeposito: 'AL1', enderecoFixo: 'AL1-B-01' }, { tipoDeposito: 'AL1', enderecoFixo: 'AL1-B-02' }] }));
const r = await p('movimentar', { mov: 'E02', data: hoje, justificativa: 't', itens: [{ codigo: m3, quantidade: 4, valorUnitario: 1 }] });
ok('entrada sem local vai para o 1º fixo', r);
ok('lançada em AL1-B-01', { ok: sql('SELECT "Local" FROM Movimentacoes WHERE "Código" = ?', m3)[0].Local === 'AL1-B-01' });

// exclusão de endereços
ok('excluir com saldo', await p('excluirLocais', { codigos: ['AL1-B-01'] }), false, 'tem saldo');
ok('excluir fixo de estratégia', await p('excluirLocais', { codigos: ['AL1-B-02'] }), false, 'endereço fixo');
ok('inativar fixo de estratégia', await p('salvarLocal', { codigo: 'AL1-B-02', descricao: '', ativo: false }), false, 'endereço fixo');
ok('excluir local do sistema', await p('excluirLocais', { codigos: ['TRANSITORIO'] }), false, 'do sistema');
ok('tudo ou nada', await p('excluirLocais', { codigos: ['AL1-A-02', 'AL1-B-01'] }), false);
ok('AL1-A-02 ainda existe', { ok: sql('SELECT COUNT(*) n FROM Locais WHERE "Código" = ?', 'AL1-A-02')[0].n === 1 });
await p('movimentar', { mov: 'T01', data: hoje, justificativa: 't', itens: [{ codigo: m3, quantidade: 4, local: 'AL1-B-01', localDestino: 'AL1-A-02' }] });
await p('movimentar', { mov: 'T01', data: hoje, justificativa: 't', itens: [{ codigo: m3, quantidade: 4, local: 'AL1-A-02', localDestino: 'AL1-B-01' }] });
ok('excluir endereço com histórico e sem saldo', await p('excluirLocais', { codigos: ['AL1-A-02', 'VAZ-01'] }));
ok('histórico mantém o código', { ok: sql('SELECT COUNT(*) n FROM Movimentacoes WHERE "Local" = ? OR "Local destino" = ?', 'AL1-A-02', 'AL1-A-02')[0].n === 2 });

// tipos de depósito, áreas e tipos de posição
ok('excluir depósito com endereços', await p('excluirArea', { area: 'AL1' }), false, 'endereço');
ok('excluir depósito vazio', await p('excluirArea', { area: 'VAZ' }));
await p('salvarTipoPosicao', { tipo: 'GA', descricao: 'gaveta', altura: 0.1, largura: 0.1, profundidade: 0.1, pesoMax: 1, novo: true });
await p('salvarAreaArm', { area: 'MEC', descricao: 'mec', tipoDeposito: 'AL1', novo: true });
await p('salvarLocal', { codigo: 'AL1-A-01', descricao: '', ativo: true, areaArm: 'MEC', tipoPos: 'GA' });
ok('excluir tipo de posição em uso', await p('excluirTipoPosicao', { tipo: 'GA' }), false, 'endereço');
ok('excluir área em uso', await p('excluirAreaArm', { area: 'MEC' }), false, 'endereço');
await p('salvarLocal', { codigo: 'AL1-A-01', descricao: '', ativo: true, areaArm: '', tipoPos: '' });
ok('excluir tipo de posição livre', await p('excluirTipoPosicao', { tipo: 'GA' }));
ok('excluir área livre', await p('excluirAreaArm', { area: 'MEC' }));
ok('renomear não existe mais', await p('renomearLocal', { de: 'AL1-A-01', para: 'AL1-A-09' }), false, 'desconhecida');

console.log(falhas ? falhas + ' falha(s)' : 'Tudo certo');
process.exit(falhas ? 1 : 0);
