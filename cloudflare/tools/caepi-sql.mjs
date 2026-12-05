// Transforma a base do CAEPI (.csv.gz baixado do site) em SQL para o banco D1.
// Carrega numa tabela nova (CaepiNova) e só no fim troca pela tabela em uso (CaepiBase),
// assim uma carga que falhe no meio não estraga a base anterior.
// Uso: node tools/caepi-sql.mjs caepi.csv.gz caepi.sql
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const COLS = ['ca', 'situacao', 'validade', 'cnpj', 'fabricante', 'equipamento', 'descricao', 'marcacao', 'referencia', 'natureza', 'cor', 'aprovado_para', 'restricao'];

export function descompactar(buf) {
  // o site manda o HTML da página grudado depois do gzip: corta antes de descompactar
  const marca = buf.lastIndexOf(Buffer.from('<!DOCTYPE', 'latin1'));
  const cortes = [buf];
  if (marca > 0) {
    const crlf = buf.lastIndexOf(Buffer.from('\r\n\r\n', 'latin1'), marca);
    cortes.unshift(buf.subarray(0, crlf > 0 && marca - crlf <= 8 ? crlf : marca));
  }
  let ultimo;
  for (const b of cortes) { try { return gunzipSync(b, { finishFlush: 2 }); } catch (e) { ultimo = e; } }
  throw ultimo;
}

export function textoDe(bytes) {
  let t = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if ((t.match(/�/g) || []).length > 50) t = new TextDecoder('latin1').decode(bytes); // não era UTF-8
  return t.replace(/^(﻿|ï»¿)+/, '');
}

export function separador(primeiraLinha) {
  const c = { ';': 0, '|': 0, ',': 0, '\t': 0 };
  for (const ch of primeiraLinha) if (ch in c) c[ch]++;
  return Object.keys(c).sort((a, b) => c[b] - c[a])[0];
}

/** CSV com aspas ("" dentro de aspas), quebras de linha dentro de campos. */
export function* linhasCSV(t, sep) {
  let campo = '', linha = [], aspas = false, i = 0;
  const n = t.length;
  while (i < n) {
    const ch = t[i];
    if (aspas) {
      if (ch === '"') { if (t[i + 1] === '"') { campo += '"'; i += 2; continue; } aspas = false; i++; continue; }
      campo += ch; i++; continue;
    }
    if (ch === '"' && campo === '') { aspas = true; i++; continue; }
    if (ch === sep) { linha.push(campo); campo = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { linha.push(campo); yield linha; linha = []; campo = ''; i++; continue; }
    campo += ch; i++;
  }
  if (campo !== '' || linha.length) { linha.push(campo); yield linha; }
}

const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Descobre qual coluna do arquivo é cada campo (os nomes mudam de uma versão da base para outra). */
export function mapear(cab) {
  const N = cab.map(norm), m = {};
  const achar = (campo, teste) => { if (m[campo] != null) return; const i = N.findIndex((h, k) => !Object.values(m).includes(k) && teste(h)); if (i >= 0) m[campo] = i; };
  achar('ca', h => ['CA', 'NCA', 'NRCA', 'NUMEROCA', 'NUMERODOCA', 'NDOCA', 'NRREGISTROCA', 'REGISTROCA', 'NUMEROREGISTROCA', 'NUMEROCERTIFICADO', 'CERTIFICADO'].includes(h));
  achar('ca', h => /^(N|NR|NUMERO|NO)?(DO)?(REGISTRO)?CA$/.test(h) || /REGISTROCA|NUMEROCA/.test(h));
  achar('validade', h => h.includes('VALIDADE'));
  achar('situacao', h => h.includes('SITUACAO') || h === 'STATUS');
  achar('cnpj', h => h.includes('CNPJ') && !h.includes('LAB'));
  achar('fabricante', h => (h.includes('RAZAOSOCIAL') || h.includes('FABRICANTE') || h.includes('IMPORTADOR') || h === 'EMPRESA' || h.includes('NOMEEMPRESA')) && !h.includes('LAB'));
  achar('equipamento', h => (h.includes('EQUIPAMENTO') || h === 'EPI' || h.includes('NOMEEPI')) && !h.includes('DESCRICAO'));
  achar('descricao', h => h.includes('DESCRICAO') && !h.includes('LAUDO'));
  achar('marcacao', h => h.includes('MARCA'));
  achar('referencia', h => h.includes('REFERENCIA'));
  achar('natureza', h => h.includes('NATUREZA'));
  achar('cor', h => h === 'COR' || h === 'CORES');
  achar('aprovado_para', h => h.includes('APROVADOPARA'));
  achar('restricao', h => h.includes('RESTRICAO'));
  return m;
}

const data = v => { const s = String(v || '').trim(); let x = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/); if (x) return x[3] + '-' + x[2] + '-' + x[1]; x = s.match(/^(\d{4})-(\d{2})-(\d{2})/); return x ? x[0] : (s || null); };
const ca = v => String(v || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');
const lit = v => (v == null || v === '' ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'");

export function registros(texto) {
  const fim = texto.indexOf('\n');
  const sep = separador(texto.slice(0, fim > 0 ? fim : 2000));
  const it = linhasCSV(texto, sep);
  const cab = it.next().value.map(c => c.replace(/^#/, '').trim());
  const m = mapear(cab);
  console.log('Separador: ' + JSON.stringify(sep) + ' · colunas: ' + cab.join(' | '));
  console.log('Mapeamento: ' + COLS.map(c => c + '=' + (m[c] != null ? cab[m[c]] : '—')).join(', '));
  for (const c of ['ca', 'validade', 'situacao', 'fabricante']) if (m[c] == null) throw new Error('Coluna de "' + c + '" não encontrada no arquivo. Colunas: ' + cab.join(' | '));
  const porCA = new Map();
  let lidas = 0;
  for (const l of it) {
    if (l.length < 3) continue;
    lidas++;
    const r = {};
    COLS.forEach(c => { r[c] = m[c] != null ? String(l[m[c]] == null ? '' : l[m[c]]).replace(/\s+/g, ' ').trim() : ''; });
    r.ca = ca(r.ca); r.validade = data(r.validade);
    if (!r.ca) continue;
    const ant = porCA.get(r.ca);
    if (!ant) porCA.set(r.ca, r);
    else COLS.forEach(c => { if (!ant[c] && r[c]) ant[c] = r[c]; }); // o mesmo CA aparece em várias linhas (uma por laudo)
  }
  return { lidas, lista: [...porCA.values()] };
}

export function gerarSQL(lista, agora) {
  const out = ['DROP TABLE IF EXISTS CaepiNova;',
    'CREATE TABLE CaepiNova (' + COLS.map(c => c + (c === 'ca' ? ' TEXT PRIMARY KEY' : ' TEXT')).join(', ') + ');'];
  const cabIns = 'INSERT OR REPLACE INTO CaepiNova (' + COLS.join(', ') + ') VALUES ';
  let lote = [], tam = 0;
  const fechar = () => { if (lote.length) out.push(cabIns + lote.join(',') + ';'); lote = []; tam = 0; };
  for (const r of lista) {
    const v = '(' + COLS.map(c => lit(c === 'ca' ? r[c] : String(r[c] || '').slice(0, 4000))).join(',') + ')';
    if (tam + v.length > 80000) fechar();
    lote.push(v); tam += v.length;
  }
  fechar();
  out.push('DROP TABLE IF EXISTS CaepiBase;', 'ALTER TABLE CaepiNova RENAME TO CaepiBase;',
    "INSERT OR REPLACE INTO Controle (chave, valor, expira) VALUES ('caepi:atualizado', " + lit(JSON.stringify({ data: agora, cas: lista.length })) + ', NULL);');
  return out.join('\n') + '\n';
}

if (process.argv[1] && process.argv[1].endsWith('caepi-sql.mjs')) {
  const [, , entrada, saida] = process.argv;
  const bytes = readFileSync(entrada);
  const csv = bytes[0] === 0x1f && bytes[1] === 0x8b ? descompactar(bytes) : bytes;
  const { lidas, lista } = registros(textoDe(csv));
  if (lista.length < 10000) throw new Error('Poucos CAs no arquivo (' + lista.length + '): algo saiu errado, a base atual foi mantida.');
  const agora = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  writeFileSync(saida || 'caepi.sql', gerarSQL(lista, agora));
  console.log(lidas + ' linhas lidas · ' + lista.length + ' CAs · SQL em ' + (saida || 'caepi.sql'));
}
