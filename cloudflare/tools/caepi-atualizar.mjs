// Atualiza a base do CAEPI no banco D1 gravando só o que mudou.
// O banco gratuito da Cloudflare permite 100 mil gravações por dia; recarregar os ~43 mil CAs
// todo dia gastaria quase tudo. Ler é praticamente de graça (5 milhões por dia), então o robô
// lê a base atual, compara com o arquivo novo e grava só CAs novos, alterados ou que saíram.
// Uso: node tools/caepi-atualizar.mjs caepi.csv.gz <teste|producao>   (precisa do wrangler e do CLOUDFLARE_API_TOKEN)
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { gunzipSync } from 'node:zlib';
import { createRequire } from 'node:module';

const CSV = createRequire(import.meta.url)('../../assets/caepi-csv.js');
const { COLS } = CSV;
const lit = v => (v == null || v === '' ? 'NULL' : "'" + String(v).replace(/'/g, "''") + "'");
const igual = (a, b) => COLS.every(c => String(a[c] == null ? '' : a[c]) === String(b[c] == null ? '' : b[c]));
export const CRIAR = 'CREATE TABLE IF NOT EXISTS CaepiBase (' + COLS.map(c => c + (c === 'ca' ? ' TEXT PRIMARY KEY' : ' TEXT')).join(', ') + ') WITHOUT ROWID';

export function descompactar(buf) {
  try { return gunzipSync(CSV.cortarHtml(buf), { finishFlush: 2 }); }
  catch (e) { return gunzipSync(buf, { finishFlush: 2 }); }
}

/** Compara a base atual com a nova e devolve o SQL só das diferenças. */
export function diferencas(atual, nova) {
  const mapa = new Map(atual.map(r => [String(r.ca), r]));
  const gravar = [], vistos = new Set();
  let novos = 0, alterados = 0;
  for (const r of nova) {
    vistos.add(r.ca);
    const a = mapa.get(r.ca);
    if (!a) { novos++; gravar.push(r); } else if (!igual(a, r)) { alterados++; gravar.push(r); }
  }
  const saiu = atual.map(r => String(r.ca)).filter(ca => !vistos.has(ca));
  const sql = [];
  const cab = 'INSERT OR REPLACE INTO CaepiBase (' + COLS.join(', ') + ') VALUES ';
  let lote = [], tam = 0;
  const fechar = () => { if (lote.length) sql.push(cab + lote.join(',') + ';'); lote = []; tam = 0; };
  for (const r of gravar) {
    const v = '(' + COLS.map(c => lit(r[c])).join(',') + ')';
    if (tam + v.length > 80000) fechar();
    lote.push(v); tam += v.length;
  }
  fechar();
  for (let i = 0; i < saiu.length; i += 500) sql.push('DELETE FROM CaepiBase WHERE ca IN (' + saiu.slice(i, i + 500).map(lit).join(',') + ');');
  return { sql, novos, alterados, removidos: saiu.length };
}

function wrangler(args) {
  return execFileSync('npx', ['--yes', 'wrangler@4', 'd1', 'execute', ...args, '--remote'], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'inherit'] });
}

if (process.argv[1] && process.argv[1].endsWith('caepi-atualizar.mjs')) {
  const [, , entrada, amb] = process.argv;
  const alvo = amb === 'producao' ? ['almox-producao', '--env', 'producao'] : ['almox-teste'];
  const consulta = sql => {
    const saida = wrangler([...alvo, '--json', '--command', sql]);
    return JSON.parse(saida.slice(saida.indexOf('[')))[0].results;
  };

  const bytes = readFileSync(entrada);
  const { lidas, lista } = CSV.registros(CSV.textoDe(bytes[0] === 0x1f && bytes[1] === 0x8b ? descompactar(bytes) : bytes), console.log);
  if (lista.length < CSV.MINIMO) throw new Error('Poucos CAs no arquivo (' + lista.length + '): algo saiu errado, a base atual foi mantida.');
  console.log(lidas + ' linhas lidas · ' + lista.length + ' CAs no arquivo');

  const existe = consulta("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name = 'CaepiBase'")[0].n > 0;
  let atual = [];
  if (existe) {
    for (let ultimo = ''; ;) { // lê em páginas, pela ordem do CA
      const pag = consulta("SELECT * FROM CaepiBase WHERE ca > '" + ultimo + "' ORDER BY ca LIMIT 5000");
      atual = atual.concat(pag);
      if (pag.length < 5000) break;
      ultimo = String(pag[pag.length - 1].ca).replace(/\D/g, '');
    }
  }
  console.log('Base atual no banco: ' + atual.length + ' CAs');

  const d = diferencas(atual, lista);
  const agora = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
  const info = { data: agora, cas: lista.length, origem: 'robô diário', novos: d.novos, alterados: d.alterados, removidos: d.removidos };
  const sql = (existe ? [] : [CRIAR + ';']).concat(d.sql,
    ["INSERT OR REPLACE INTO Controle (chave, valor, expira) VALUES ('caepi:atualizado', " + lit(JSON.stringify(info)) + ', NULL);']);
  writeFileSync('caepi-dif.sql', sql.join('\n') + '\n');
  console.log('Diferenças: ' + d.novos + ' novos, ' + d.alterados + ' alterados, ' + d.removidos + ' removidos');
  wrangler([...alvo, '--yes', '--file', 'caepi-dif.sql']);
  console.log('Base do CAEPI atualizada.');
}
