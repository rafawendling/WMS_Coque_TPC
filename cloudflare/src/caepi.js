// Consulta de CA na base oficial do CAEPI (Ministério do Trabalho), guardada no banco (tabela CaepiBase).
// A base é baixada todo dia pelo GitHub Actions (.github/workflows/caepi.yml), porque o site do CAEPI
// barra consultas feitas por sistema. Aqui só se lê a cópia guardada e se confere com o cadastro do item.

export const CAEPI_URL = 'https://caepi.trabalho.gov.br/internet/ConsultaCAInternet.aspx';

const semAcento = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
export const soDigitos = ca => String(ca == null ? '' : ca).replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');

// tipos de EPI: o que o nome da família / descrição do item diz × o que o equipamento do CA diz
const GRUPOS = [
  ['luva', /\bLUVAS?\b/],
  ['calçado', /CALCAD|\bBOTAS?\b|BOTINA|SAPATO/],
  ['capacete', /CAPACETE/],
  ['óculos', /OCULOS/],
  ['protetor auditivo', /AUDITIV|AURICULAR|\bPLUG|ABAFADOR|CONCHA/],
  ['proteção respiratória', /RESPIRA|\bPFF|SEMIFACIAL|FACIAL INTEIRA|PECA FACIAL|MASCARA|FILTRO/],
  ['capuz / balaclava', /CAPUZ|BALACLAVA|TOUCA|GORRO/],
  ['vestimenta', /VESTIMENTA|JAQUETA|\bCALCA\b|MACACAO|BLUSAO|CAMISA|\bCAPA\b|CONJUNTO|JALECO|ALUMINIZAD|TRONCO|AVENTAL/], // avental: o CA costuma vir como "vestimenta para proteção do tronco"
  ['avental', /AVENTAL/],
  ['perneira', /PERNEIRA/],
  ['manga / mangote', /\bMANGAS?\b|MANGOTE/],
  ['proteção contra quedas', /CINTURAO|CINTO|TALABARTE|TRAVA.?QUEDAS?/],
  ['creme protetor', /CREME/],
  ['protetor facial', /PROTETOR FACIAL|VISEIRA|ESCUDO/]
];
const grupos = txt => { const t = semAcento(txt); return GRUPOS.filter(g => g[1].test(t)).map(g => g[0]); };

// palavras da razão social que não identificam o fabricante
const VAZIAS = new Set(('LTDA ME EPP SA S A EIRELI INDUSTRIA INDUSTRIAL INDUSTRIAS COMERCIO COMERCIAL IMPORTACAO IMPORTADORA EXPORTACAO EXPORTADORA ' +
  'DE DO DA DOS DAS E EM PARA COM EQUIPAMENTOS EQUIPAMENTO PROTECAO SEGURANCA INDIVIDUAL EPI EPIS CALCADOS LUVAS ARTEFATOS PRODUTOS ' +
  'BRASIL CONFECCOES CONFECCAO SERVICOS TEXTIL TEXTEIS COUROS PLASTICOS DISTRIBUIDORA DISTRIBUICAO FABRICA TECNOLOGIA SOLUCOES GRUPO ' +
  'NACIONAL INTERNACIONAL HOLDING PARTICIPACOES LIMITADA COMPANHIA CIA MATERIAIS MATERIAL REPRESENTACOES TRABALHO PRODUCAO PRODUCOES ' +
  // palavras comuns de EPI (não servem para reconhecer marca ou modelo)
  'LUVA LUVAS BOTA BOTAS BOTINA BOTINAS SAPATO CALCADO CAPACETE OCULOS PROTETOR AUDITIVO AURICULAR PLUG RESPIRADOR MASCARA FILTRO CAPUZ ' +
  'BALACLAVA VESTIMENTA JAQUETA CALCA MACACAO BLUSAO CAMISA CAPA CONJUNTO AVENTAL PERNEIRA MANGA CINTO CINTURAO TALABARTE CREME VAQUETA ' +
  'RASPA NITRILICA NITRILO COURO ELASTICO PRETO PRETA BRANCO BRANCA AZUL CINZA AMARELO AMARELA TAM TAMANHO UNICO MOD MODELO REF CANO LONGO CURTO').split(' '));
const palavras = txt => semAcento(txt).replace(/[^A-Z0-9]+/g, ' ').trim().split(' ')
  .filter(p => (p.length >= 3 || (/\d/.test(p) && /[A-Z]/.test(p))) && !VAZIAS.has(p) && !/^\d+$/.test(p));
const compacto = txt => semAcento(txt).replace(/[^A-Z0-9]/g, '');
// referências do CA (ex.: "DA-36.200 (sem forro); DA-36.201") em pedaços compactos com número: DA36200, DA36201
const refs = txt => String(txt || '').split(/[;,/()]| E | OU /i).map(compacto).filter(p => p.length >= 4 && /\d/.test(p) && /[A-Z]/.test(p));

/** Confere o item com o CA oficial. Devolve a lista de problemas: nivel 'erro' (precisa corrigir) ou 'aviso'. */
export function conferir(item, base) {
  const prob = [];
  if (!base) { prob.push({ nivel: 'erro', msg: 'CA não encontrado na base oficial do CAEPI. Confira o número.' }); return prob; }
  const sit = semAcento(base.situacao);
  if (/CANCEL|SUSPEN|INATIV/.test(sit)) prob.push({ nivel: 'erro', msg: 'CA com situação "' + base.situacao + '" no CAEPI: não pode ser usado.' });
  else if (/VENCID/.test(sit) || (base.validade && base.validade < new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10)))
    prob.push({ nivel: 'aviso', msg: 'CA vencido' + (base.validade ? ' em ' + base.validade.split('-').reverse().join('/') : '') + '. Confira com a Segurança antes de entregar.' });

  const gItem = grupos((item.familia || '') + ' ' + (item.descricao || ''));
  const gCA = grupos(base.equipamento || base.descricao || '');
  if (gItem.length && gCA.length && !gItem.some(g => gCA.includes(g)))
    prob.push({ nivel: 'erro', msg: 'O CA é de outro tipo de EPI: ' + gCA.join(', ') + ' (equipamento "' + (base.equipamento || '').trim() + '"), e o item é ' + gItem.join(', ') + '. Confira o CA ou a família.' });
  else if (!gItem.length || !gCA.length)
    prob.push({ nivel: 'aviso', msg: 'Não deu para conferir o tipo de EPI automaticamente. Compare o equipamento do CA com o item.' });

  const desc = ' ' + semAcento(item.descricao).replace(/[^A-Z0-9]+/g, ' ') + ' ';
  const marcas = palavras(base.fabricante).concat(palavras(base.referencia).filter(p => p.length >= 4 || (/\d/.test(p) && /[A-Z]/.test(p))));
  const descC = compacto(item.descricao);
  if (base.fabricante && !marcas.some(p => desc.includes(' ' + p + ' ')) && !refs(base.referencia).some(r => descC.includes(r)))
    prob.push({ nivel: 'erro', msg: 'O fabricante do CA (' + base.fabricante + ') não aparece na descrição do item. Confira se é o mesmo produto e coloque a marca na descrição.' });
  return prob;
}

export async function baseInfo(db) {
  try {
    const r = await db.prepare("SELECT valor FROM Controle WHERE chave = 'caepi:atualizado'").first();
    return r ? JSON.parse(r.valor) : null;
  } catch (e) { return null; }
}

export async function buscarCA(db, ca) {
  try { return await db.prepare('SELECT * FROM CaepiBase WHERE ca = ?').bind(ca).first(); }
  catch (e) { return undefined; } // tabela ainda não existe (base nunca baixada)
}

/** Usuário da sessão (ou null). */
export async function usuarioSessao(db, token) {
  if (!token) return null;
  const s = await db.prepare("SELECT valor FROM Controle WHERE chave = ? AND (expira IS NULL OR expira > ?)").bind('cache:sess_' + token, Date.now()).first();
  if (!s) return null;
  const u = await db.prepare('SELECT "Usuário" AS u, "Ativo" AS a FROM "Usuarios" WHERE lower("Usuário") = lower(?)').bind(s.valor).first();
  return u && /^s/i.test(String(u.a)) ? u.u : null;
}

/** Ação consultarCA: { ca, familia, descricao } → dados oficiais + problemas. */
export async function consultarCA(db, d) {
  const ca = soDigitos(d.ca);
  if (!ca) return { ok: false, erro: 'Informe o número do CA.' };
  const info = await baseInfo(db);
  const base = await buscarCA(db, ca);
  if (base === undefined || !info) return { ok: true, ca, semBase: true, url: CAEPI_URL, problemas: [{ nivel: 'aviso', msg: 'A base do CAEPI ainda não foi baixada. Confira o CA no site do CAEPI.' }] };
  return { ok: true, ca, base: base || null, atualizadoEm: info.data, url: CAEPI_URL, problemas: conferir(d, base) };
}

/** Antes de salvar um material de EPI com CA: confere com a base e registra o CA no cadastro de CAs. */
export async function prepararMaterial(db, d) {
  const ca = soDigitos(d.ca);
  if (!ca || !/^EPI\b/i.test(String(d.familia || '').trim())) return null;
  const info = await baseInfo(db);
  const base = await buscarCA(db, ca);
  if (base === undefined || !info) return null; // sem base: segue a regra antiga (CA precisa estar em Cadastros → CAs)
  const erros = conferir(d, base).filter(p => p.nivel === 'erro');
  if (erros.length) return { ok: false, erro: 'CA ' + ca + ': ' + erros.map(p => p.msg).join(' ') };
  const desc = [base.equipamento, base.descricao].filter(Boolean).join(' – ').slice(0, 250);
  const existe = await db.prepare('SELECT _id FROM CAs WHERE trim("CA") = ?').bind(ca).first();
  if (existe) await db.prepare('UPDATE CAs SET "Validade do CA" = ? WHERE _id = ?').bind(base.validade || null, existe._id).run();
  else await db.prepare('INSERT INTO CAs ("CA", "Tipo de EPI", "Fabricante", "Descrição", "Validade do CA", "Base do preço", "Ativo") VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(ca, d.familia, base.fabricante || '', desc, base.validade || null, 'Dados do CAEPI', 'Sim').run();
  return null;
}

const COLS = ['ca', 'situacao', 'validade', 'cnpj', 'fabricante', 'equipamento', 'descricao', 'marcacao', 'referencia', 'natureza', 'cor', 'aprovado_para', 'restricao'];

/** Perfil do usuário da sessão (ou null). */
export async function perfilSessao(db, token) {
  const u = await usuarioSessao(db, token);
  if (!u) return null;
  const r = await db.prepare('SELECT "Perfil" AS p FROM "Usuarios" WHERE lower("Usuário") = lower(?)').bind(u).first();
  return { usuario: u, perfil: r ? r.p : '' };
}

/** Envio manual da base (Cadastros → CAs): o site lê o arquivo e manda os CAs em lotes.
 *  passo 'inicio' → tabela nova; 'lote' → { registros: [...] }; 'fim' → troca a base em uso. */
export async function cargaCaepi(db, d, usuario) {
  if (d.passo === 'inicio') {
    await db.batch([db.prepare('DROP TABLE IF EXISTS CaepiNova'),
      db.prepare('CREATE TABLE CaepiNova (' + COLS.map(c => c + (c === 'ca' ? ' TEXT PRIMARY KEY' : ' TEXT')).join(', ') + ')')]);
    return { ok: true };
  }
  if (d.passo === 'lote') {
    const regs = Array.isArray(d.registros) ? d.registros.slice(0, 1000) : [];
    const sql = 'INSERT OR REPLACE INTO CaepiNova (' + COLS.join(', ') + ') VALUES (' + COLS.map(() => '?').join(', ') + ')';
    const st = regs.filter(r => r && /^\d+$/.test(String(r.ca || ''))).map(r => db.prepare(sql).bind(...COLS.map(c => (r[c] == null || r[c] === '' ? null : String(r[c]).slice(0, 4000)))));
    try { if (st.length) await db.batch(st); }
    catch (e) { return { ok: false, erro: 'Falha ao gravar o lote: ' + (e.message || e) + '. Comece o envio de novo.' }; }
    return { ok: true, gravados: st.length };
  }
  if (d.passo === 'fim') {
    let n;
    try { n = (await db.prepare('SELECT count(*) AS n FROM CaepiNova').first()).n; }
    catch (e) { return { ok: false, erro: 'O envio não foi iniciado. Comece de novo.' }; }
    if (n < 10000) return { ok: false, erro: 'Só ' + n + ' CAs chegaram: a base atual foi mantida. Comece o envio de novo.' };
    const agora = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    const info = { data: agora, cas: n, origem: 'envio manual (' + usuario + ')' + (d.arquivo ? ' · ' + String(d.arquivo).slice(0, 80) : '') };
    await db.batch([db.prepare('DROP TABLE IF EXISTS CaepiBase'), db.prepare('ALTER TABLE CaepiNova RENAME TO CaepiBase'),
      db.prepare("INSERT OR REPLACE INTO Controle (chave, valor, expira) VALUES ('caepi:atualizado', ?, NULL)").bind(JSON.stringify(info))]);
    return { ok: true, info };
  }
  return { ok: false, erro: 'Passo desconhecido.' };
}
