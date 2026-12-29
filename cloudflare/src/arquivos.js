// Arquivos (Gestão → Arquivos): PDFs, apresentações, planilhas etc., sempre na última versão, para baixar.
// Tabelas próprias (Repo…), fora da "planilha": o Code.gs não lê nem grava aqui.
// O arquivo sobe e desce em partes (uma por chamada), para não passar dos limites do Worker e do D1.
import { perfilSessao } from './caepi.js';

const PARTE = 1500000;               // caracteres base64 por linha (múltiplo de 4: cada parte decodifica sozinha)
const PARTE_BYTES = PARTE / 4 * 3;
const MAX_BYTES = 25 * 1024 * 1024;  // por arquivo
const MAX_TOTAL = 200 * 1024 * 1024; // soma de todas as versões (o banco gratuito tem 500 MB)
const ANTERIORES = 2;                // versões guardadas além da atual
const COLUNA = 'Arquivos (enviar e trocar)'; // coluna da tabela Perfis (MODULOS no Code.gs)
export const CATEGORIAS = ['Apresentações', 'Formulários', 'Instruções', 'Procedimentos', 'Outros'];
const TIPOS = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
};
const GRAVA = ['arqIniciar', 'arqParte', 'arqConcluir', 'arqEditar', 'arqRestaurar', 'arqExcluir'];
export const ehAcaoArquivo = a => a === 'arqListar' || a === 'arqBaixar' || GRAVA.includes(a);

const txt = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const chaveNome = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const falha = erro => ({ ok: false, erro });

let PRONTO = false;
async function garantir(db) {
  if (PRONTO) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS RepoArquivos (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, categoria TEXT, descricao TEXT, atual INTEGER)'),
    db.prepare('CREATE TABLE IF NOT EXISTS RepoVersoes (id INTEGER PRIMARY KEY AUTOINCREMENT, arquivo INTEGER, versao INTEGER, pronta INTEGER NOT NULL DEFAULT 0, ext TEXT, tamanho INTEGER, partes INTEGER, mudou TEXT, em TEXT, por TEXT, novo TEXT)'),
    db.prepare('CREATE TABLE IF NOT EXISTS RepoPartes (versao INTEGER NOT NULL, n INTEGER NOT NULL, dados TEXT NOT NULL, PRIMARY KEY (versao, n))')
  ]);
  PRONTO = true;
}

/** envia? Administrador, ou perfil com "Gravação" em Arquivos. Baixar: qualquer usuário com login. */
async function podeEnviar(db, perfil) {
  if (perfil === 'Administrador') return true;
  const r = await db.prepare('SELECT * FROM "Perfis" WHERE "Perfil" = ?').bind(perfil).first();
  return !!r && /^grav/i.test(String(r[COLUNA] || ''));
}
async function nomeRepetido(db, nome, id) {
  const r = await db.prepare('SELECT id, nome FROM RepoArquivos').all();
  return r.results.some(a => a.id !== id && chaveNome(a.nome) === chaveNome(nome));
}
function dadosArquivo(d) {
  const nome = txt(d.nome, 120), categoria = txt(d.categoria, 40), descricao = txt(d.descricao, 300);
  if (!nome) return falha('Informe o nome do arquivo.');
  if (!CATEGORIAS.includes(categoria)) return falha('Escolha a categoria.');
  return { ok: true, nome, categoria, descricao };
}

export async function acaoArquivo(db, acao, d) {
  d = d || {};
  const p = await perfilSessao(db, d.__token);
  if (!p) return { ok: false, sessao: true, erro: 'Sessão expirada. Entre novamente.' };
  await garantir(db);
  const grava = await podeEnviar(db, p.perfil);
  if (GRAVA.includes(acao) && !grava) return falha('Seu perfil não pode enviar nem alterar arquivos.');
  const id = Number(d.id) || 0;

  if (acao === 'arqListar') {
    const [a, v] = await db.batch([
      db.prepare('SELECT id, nome, categoria, descricao, atual FROM RepoArquivos'),
      db.prepare('SELECT id, arquivo, versao, ext, tamanho, partes, mudou, em, por FROM RepoVersoes WHERE pronta = 1 ORDER BY versao DESC')
    ]);
    const arquivos = a.results.map(x => {
      const vs = v.results.filter(y => y.arquivo === x.id), at = vs.find(y => y.id === x.atual);
      return at && { id: x.id, nome: x.nome, categoria: x.categoria, descricao: x.descricao || '', atual: at, outras: grava ? vs.filter(y => y.id !== x.atual) : [] };
    }).filter(Boolean);
    return { ok: true, arquivos, grava, categorias: CATEGORIAS, usado: v.results.reduce((s, y) => s + y.tamanho, 0), limite: MAX_TOTAL };
  }

  if (acao === 'arqBaixar') { // d.versao = id da versão; d.n = parte
    const v = await db.prepare('SELECT v.id, v.partes, a.atual FROM RepoVersoes v JOIN RepoArquivos a ON a.id = v.arquivo WHERE v.id = ? AND v.pronta = 1').bind(Number(d.versao) || 0).first();
    if (!v || (v.id !== v.atual && !grava)) return falha('Este arquivo mudou ou foi excluído. Atualize a tela.');
    const r = await db.prepare('SELECT dados FROM RepoPartes WHERE versao = ? AND n = ?').bind(v.id, Number(d.n) || 0).first();
    return r ? { ok: true, dados: r.dados, partes: v.partes } : falha('Parte do arquivo não encontrada.');
  }

  // ---- envio: iniciar → partes → concluir (só aparece na lista depois de concluir)
  if (acao === 'arqIniciar') { // com id: nova versão; sem id: arquivo novo
    const ext = (String(d.arquivo || '').match(/\.([a-z0-9]+)$/i) || [])[1], e = String(ext || '').toLowerCase(), tam = Number(d.tamanho) || 0;
    if (!TIPOS[e]) return falha('Tipo não aceito. Use PDF, PowerPoint, Word, Excel ou imagem (JPG, PNG, WEBP).');
    if (!Number.isInteger(tam) || tam <= 0) return falha('O arquivo está vazio.');
    if (tam > MAX_BYTES) return falha('Arquivo grande demais (máximo 25 MB).');
    let novo = null;
    if (id) {
      if (!(await db.prepare('SELECT id FROM RepoArquivos WHERE id = ?').bind(id).first())) return falha('Arquivo não encontrado. Atualize a tela.');
    } else {
      const x = dadosArquivo(d); if (!x.ok) return x;
      if (await nomeRepetido(db, x.nome, 0)) return falha('Já existe um arquivo com este nome. Abra-o e use "Nova versão".');
      novo = JSON.stringify({ nome: x.nome, categoria: x.categoria, descricao: x.descricao });
    }
    // envios interrompidos há mais de um dia
    const velho = new Date(Date.now() - 864e5).toISOString();
    await db.batch([
      db.prepare('DELETE FROM RepoPartes WHERE versao IN (SELECT id FROM RepoVersoes WHERE pronta = 0 AND em < ?)').bind(velho),
      db.prepare('DELETE FROM RepoVersoes WHERE pronta = 0 AND em < ?').bind(velho)
    ]);
    const s = await db.prepare('SELECT COALESCE(SUM(tamanho), 0) AS t FROM RepoVersoes').first();
    if (s.t + tam > MAX_TOTAL) return falha('Sem espaço: o limite é 200 MB somando todas as versões. Exclua arquivos que não usa mais.');
    const partes = Math.ceil(tam / PARTE_BYTES);
    const r = await db.prepare('INSERT INTO RepoVersoes (arquivo, pronta, ext, tamanho, partes, mudou, em, por, novo) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id || null, e, tam, partes, txt(d.mudou, 200), new Date().toISOString(), p.usuario, novo).run();
    return { ok: true, envio: r.meta.last_row_id, partes, bytesParte: PARTE_BYTES };
  }
  if (acao === 'arqParte' || acao === 'arqConcluir') {
    const v = await db.prepare('SELECT * FROM RepoVersoes WHERE id = ? AND pronta = 0').bind(Number(d.envio) || 0).first();
    if (!v || v.por !== p.usuario) return falha('Envio não encontrado. Comece de novo.');
    const bytesDe = n => (n < v.partes - 1 ? PARTE_BYTES : v.tamanho - PARTE_BYTES * (v.partes - 1));
    if (acao === 'arqParte') {
      const n = Number(d.n), dados = String(d.dados || '');
      if (!Number.isInteger(n) || n < 0 || n >= v.partes) return falha('Parte inválida.');
      if (dados.length !== Math.ceil(bytesDe(n) / 3) * 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(dados)) return falha('O arquivo chegou incompleto. Envie de novo.');
      await db.prepare('INSERT OR REPLACE INTO RepoPartes (versao, n, dados) VALUES (?, ?, ?)').bind(v.id, n, dados).run();
      return { ok: true };
    }
    const c = await db.prepare('SELECT COUNT(*) AS n FROM RepoPartes WHERE versao = ?').bind(v.id).first();
    if (c.n !== v.partes) return falha('O arquivo chegou incompleto. Envie de novo.');
    const ops = [];
    let alvo = '?', arg = [v.arquivo];
    if (v.novo) {
      const x = JSON.parse(v.novo);
      if (await nomeRepetido(db, x.nome, 0)) return falha('Já existe um arquivo com este nome. Abra-o e use "Nova versão".');
      ops.push(db.prepare('INSERT INTO RepoArquivos (nome, categoria, descricao, atual) VALUES (?, ?, ?, ?)').bind(x.nome, x.categoria, x.descricao, v.id));
      alvo = '(SELECT id FROM RepoArquivos WHERE atual = ?)'; arg = [v.id];
    } else {
      if (!(await db.prepare('SELECT id FROM RepoArquivos WHERE id = ?').bind(v.arquivo).first())) return falha('Este arquivo foi excluído enquanto você enviava.');
      ops.push(db.prepare('UPDATE RepoArquivos SET atual = ? WHERE id = ?').bind(v.id, v.arquivo));
    }
    ops.push(db.prepare('UPDATE RepoVersoes SET arquivo = ' + alvo + ', versao = 1 + COALESCE((SELECT MAX(o.versao) FROM RepoVersoes o WHERE o.pronta = 1 AND o.arquivo = ?), 0), pronta = 1, em = ?, novo = NULL WHERE id = ?')
      .bind(...arg, v.arquivo || 0, new Date().toISOString(), v.id));
    if (!v.novo) { // guarda a atual e as 2 mais novas; o resto sai
      const fora = 'SELECT id FROM RepoVersoes WHERE arquivo = ?1 AND pronta = 1 AND id <> ?2 ORDER BY versao DESC LIMIT -1 OFFSET ' + ANTERIORES;
      ops.push(db.prepare('DELETE FROM RepoPartes WHERE versao IN (' + fora + ')').bind(v.arquivo, v.id));
      ops.push(db.prepare('DELETE FROM RepoVersoes WHERE id IN (' + fora + ')').bind(v.arquivo, v.id));
    }
    await db.batch(ops);
    const r = await db.prepare('SELECT arquivo, versao FROM RepoVersoes WHERE id = ?').bind(v.id).first();
    return { ok: true, id: r.arquivo, versao: r.versao };
  }

  if (acao === 'arqEditar') {
    const x = dadosArquivo(d); if (!x.ok) return x;
    if (await nomeRepetido(db, x.nome, id)) return falha('Já existe um arquivo com este nome.');
    const r = await db.prepare('UPDATE RepoArquivos SET nome = ?, categoria = ?, descricao = ? WHERE id = ?').bind(x.nome, x.categoria, x.descricao, id).run();
    return r.meta.changes ? { ok: true } : falha('Arquivo não encontrado. Atualize a tela.');
  }
  if (acao === 'arqRestaurar') {
    const r = await db.prepare('UPDATE RepoArquivos SET atual = ?1 WHERE id = ?2 AND EXISTS (SELECT 1 FROM RepoVersoes WHERE id = ?1 AND arquivo = ?2 AND pronta = 1)').bind(Number(d.versao) || 0, id).run();
    return r.meta.changes ? { ok: true } : falha('Versão não encontrada. Atualize a tela.');
  }
  if (acao === 'arqExcluir') {
    const r = await db.batch([
      db.prepare('DELETE FROM RepoPartes WHERE versao IN (SELECT id FROM RepoVersoes WHERE arquivo = ?)').bind(id),
      db.prepare('DELETE FROM RepoVersoes WHERE arquivo = ?').bind(id),
      db.prepare('DELETE FROM RepoArquivos WHERE id = ?').bind(id)
    ]);
    return r[2].meta.changes ? { ok: true } : falha('Arquivo não encontrado. Atualize a tela.');
  }
  return falha('Ação desconhecida.');
}
