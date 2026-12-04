// Gera src/codigo.gen.js a partir de apps-script/Code.gs (o mesmo código roda no Apps Script e na Cloudflare).
// Uso: node cloudflare/tools/gerar.mjs   (o GitHub Actions roda antes de publicar)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const src = readFileSync(join(raiz, 'apps-script', 'Code.gs'), 'utf8');
const nomes = ['SpreadsheetApp', 'CacheService', 'PropertiesService', 'LockService', 'MailApp', 'ScriptApp', 'ContentService', 'Session', 'Utilities', 'Date'];
const saida = `// GERADO por tools/gerar.mjs a partir de apps-script/Code.gs — não edite à mão.
export function criarApp(G) {
  const { ${nomes.join(', ')} } = G;
${src}
  // na Cloudflare: abas Saldo/SaldoPorLocal são calculadas na hora e não há proteção de abas
  atualizarAbaSaldo = function () {};
  protegerAbas_ = function () {};
  return { doPost, resumoDiario, verificarAlertas_, migrarPerfis_, configurarPlanilha, salvarUsuario_, CONFIG_PADRAO, ABA };
}
`;
writeFileSync(join(raiz, 'cloudflare', 'src', 'codigo.gen.js'), saida);
console.log('codigo.gen.js gerado (' + saida.length + ' bytes)');
