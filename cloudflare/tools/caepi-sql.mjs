// Transforma a base do CAEPI (.csv.gz baixado do site) em SQL para o banco D1.
// Carrega numa tabela nova (CaepiNova) e só no fim troca pela tabela em uso (CaepiBase),
// assim uma carga que falhe no meio não estraga a base anterior.
// A leitura do arquivo é a mesma do envio manual pelo site (assets/caepi-csv.js).
// Uso: node tools/caepi-sql.mjs caepi.csv.gz caepi.sql
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

const CSV = createRequire(import.meta.url)('../../assets/caepi-csv.js');
const { COLS } = CSV;
const lit = v => (v == null || v === '' ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'");

export function descompactar(buf) {
  try { return gunzipSync(CSV.cortarHtml(buf), { finishFlush: 2 }); }
  catch (e) { return gunzipSync(buf, { finishFlush: 2 }); }
}
export const textoDe = CSV.textoDe;
export const registros = t => CSV.registros(t, console.log);

export function gerarSQL(lista, agora) {
  const out = ['DROP TABLE IF EXISTS CaepiNova;',
    'CREATE TABLE CaepiNova (' + COLS.map(c => c + (c === 'ca' ? ' TEXT PRIMARY KEY' : ' TEXT')).join(', ') + ');'];
  const cabIns = 'INSERT OR REPLACE INTO CaepiNova (' + COLS.join(', ') + ') VALUES ';
  let lote = [], tam = 0;
  const fechar = () => { if (lote.length) out.push(cabIns + lote.join(',') + ';'); lote = []; tam = 0; };
  for (const r of lista) {
    const v = '(' + COLS.map(c => lit(r[c])).join(',') + ')';
    if (tam + v.length > 80000) fechar();
    lote.push(v); tam += v.length;
  }
  fechar();
  out.push('DROP TABLE IF EXISTS CaepiBase;', 'ALTER TABLE CaepiNova RENAME TO CaepiBase;',
    "INSERT OR REPLACE INTO Controle (chave, valor, expira) VALUES ('caepi:atualizado', " + lit(JSON.stringify({ data: agora, cas: lista.length, origem: 'robô diário' })) + ', NULL);');
  return out.join('\n') + '\n';
}

if (process.argv[1] && process.argv[1].endsWith('caepi-sql.mjs')) {
  const [, , entrada, saida] = process.argv;
  const bytes = readFileSync(entrada);
  const csv = bytes[0] === 0x1f && bytes[1] === 0x8b ? descompactar(bytes) : bytes;
  const { lidas, lista } = registros(textoDe(csv));
  if (lista.length < CSV.MINIMO) throw new Error('Poucos CAs no arquivo (' + lista.length + '): algo saiu errado, a base atual foi mantida.');
  const agora = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  writeFileSync(saida || 'caepi.sql', gerarSQL(lista, agora));
  console.log(lidas + ' linhas lidas · ' + lista.length + ' CAs · SQL em ' + (saida || 'caepi.sql'));
}
