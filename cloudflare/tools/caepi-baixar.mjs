// Baixa a base completa do CAEPI (Ministério do Trabalho) com um navegador de verdade.
// O site tem uma verificação contra robôs: só passa com Chromium aberto na tela (no GitHub, dentro do xvfb).
// Uso: xvfb-run node tools/caepi-baixar.mjs saida.csv.gz
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const URL = 'https://caepi.trabalho.gov.br/internet/ConsultaCAInternet.aspx';
const saida = process.argv[2] || 'caepi.csv.gz';
const espera = ms => new Promise(ok => setTimeout(ok, ms));

async function tentar(n) {
  const nav = await chromium.launch({ headless: false, args: ['--disable-blink-features=AutomationControlled'] });
  try {
    const ctx = await nav.newContext({ locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', acceptDownloads: true, viewport: { width: 1280, height: 900 } });
    const pag = await ctx.newPage();
    console.log('Tentativa ' + n + ': abrindo ' + URL);
    await pag.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
    // espera passar a verificação ("Um momento…") e aparecer o link da base
    const link = pag.locator('#PlaceHolderConteudo_LinkButton1, a[href*="LinkButton1"]').first();
    await link.waitFor({ state: 'attached', timeout: 180000 });
    console.log('Página aberta: ' + (await pag.title()));
    let corpo = null;
    const porResposta = new Promise(ok => pag.on('response', async r => {
      const tipo = (r.headers()['content-type'] || '') + ' ' + (r.headers()['content-disposition'] || '');
      if (/gzip|octet|csv|attachment/i.test(tipo)) { try { ok(await r.body()); } catch (e) { /* vira download */ } }
    }));
    const porDownload = pag.waitForEvent('download', { timeout: 600000 }).then(async d => {
      console.log('Download: ' + d.suggestedFilename());
      const caminho = await d.path();
      const { readFileSync } = await import('node:fs');
      return readFileSync(caminho);
    });
    await pag.evaluate(() => window.__doPostBack('ctl00$PlaceHolderConteudo$LinkButton1', ''));
    corpo = await Promise.race([porDownload, porResposta, espera(600000).then(() => null)]);
    if (!corpo || corpo.length < 1e6) throw new Error('Arquivo não veio ou veio pequeno demais (' + (corpo ? corpo.length : 0) + ' bytes).');
    if (!(corpo[0] === 0x1f && corpo[1] === 0x8b)) throw new Error('O arquivo não é gzip (começa com ' + corpo.subarray(0, 40).toString('latin1') + ').');
    writeFileSync(saida, corpo);
    console.log('Base salva: ' + saida + ' (' + (corpo.length / 1e6).toFixed(1) + ' MB)');
  } finally { await nav.close(); }
}

for (let n = 1; ; n++) {
  try { await tentar(n); break; }
  catch (e) {
    console.error('Falhou: ' + e.message);
    if (n >= 3) { console.error('::error::Não foi possível baixar a base do CAEPI depois de 3 tentativas.'); process.exit(1); }
    await espera(30000 * n);
  }
}
