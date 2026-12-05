// Leitura da base do CAEPI (arquivo "RelatorioCA_….csv.gz" baixado do site do Ministério do Trabalho).
// Usado no site (envio manual da base, em Cadastros → CAs) e no robô diário (cloudflare/tools/caepi-sql.mjs).
(function (raiz) {
  const COLS = ['ca', 'situacao', 'validade', 'cnpj', 'fabricante', 'equipamento', 'descricao', 'marcacao', 'referencia', 'natureza', 'cor', 'aprovado_para', 'restricao'];

  function achaBytes(u8, alvo, ate) {
    for (let i = Math.min(ate == null ? u8.length : ate, u8.length) - alvo.length; i >= 0; i--) {
      let ok = true;
      for (let j = 0; j < alvo.length; j++) if (u8[i + j] !== alvo[j]) { ok = false; break; }
      if (ok) return i;
    }
    return -1;
  }
  const bytes = s => Array.from(s, c => c.charCodeAt(0));

  /** O site manda o HTML da página grudado depois do gzip: devolve só o gzip. */
  function cortarHtml(u8) {
    const marca = achaBytes(u8, bytes('<!DOCTYPE'));
    if (marca <= 0) return u8;
    const crlf = achaBytes(u8, bytes('\r\n\r\n'), marca + 4);
    return u8.subarray(0, crlf > 0 && marca - crlf <= 8 ? crlf : marca);
  }

  function textoDe(u8) {
    let t = new TextDecoder('utf-8', { fatal: false }).decode(u8);
    if ((t.match(/�/g) || []).length > 50) t = new TextDecoder('latin1').decode(u8); // não era UTF-8
    return t.replace(/^(﻿|ï»¿)+/, '');
  }

  function separador(primeiraLinha) {
    const c = { ';': 0, '|': 0, ',': 0, '\t': 0 };
    for (const ch of primeiraLinha) if (ch in c) c[ch]++;
    return Object.keys(c).sort((a, b) => c[b] - c[a])[0];
  }

  /** CSV com aspas ("" dentro de aspas) e quebras de linha dentro de campos. */
  function* linhasCSV(t, sep) {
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
  function mapear(cab) {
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
  const numCA = v => String(v || '').replace(/\D/g, '').replace(/^0+(?=\d)/, '');

  /** Texto do CSV → { lidas, lista: [{ca, situacao, …}] } (um registro por CA). */
  function registros(texto, log) {
    log = log || function () {};
    const fim = texto.indexOf('\n');
    const sep = separador(texto.slice(0, fim > 0 ? fim : 2000));
    const it = linhasCSV(texto, sep);
    const primeira = it.next().value || [];
    const cab = primeira.map(c => c.replace(/^#/, '').trim());
    const m = mapear(cab);
    log('Separador: ' + JSON.stringify(sep) + ' · colunas: ' + cab.join(' | '));
    log('Mapeamento: ' + COLS.map(c => c + '=' + (m[c] != null ? cab[m[c]] : '—')).join(', '));
    for (const c of ['ca', 'validade', 'situacao', 'fabricante']) if (m[c] == null) throw new Error('Coluna de "' + c + '" não encontrada no arquivo. Colunas: ' + cab.join(' | '));
    const porCA = new Map();
    let lidas = 0;
    for (const l of it) {
      if (l.length < 3) continue;
      lidas++;
      const r = {};
      COLS.forEach(c => { r[c] = m[c] != null ? String(l[m[c]] == null ? '' : l[m[c]]).replace(/\s+/g, ' ').trim().slice(0, 4000) : ''; });
      r.ca = numCA(r.ca); r.validade = data(r.validade);
      if (!r.ca) continue;
      const ant = porCA.get(r.ca);
      if (!ant) porCA.set(r.ca, r);
      else COLS.forEach(c => { if (!ant[c] && r[c]) ant[c] = r[c]; }); // o mesmo CA aparece em várias linhas (uma por laudo)
    }
    return { lidas, lista: Array.from(porCA.values()) };
  }

  const api = { COLS, cortarHtml, textoDe, separador, linhasCSV, mapear, registros, MINIMO: 10000 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.CaepiCSV = api;
})(typeof window !== 'undefined' ? window : globalThis);
