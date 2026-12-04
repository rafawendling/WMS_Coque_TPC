// Peças do Apps Script recriadas para rodar o Code.gs na Cloudflare.
// Hora: o Code.gs foi feito para rodar no fuso de São Paulo. Aqui o "relógio" do código é a hora de Brasília
// guardada como se fosse UTC (o Worker roda em UTC), então getHours()/getDate() devolvem a hora local.
export const DESLOC_MS = 3 * 3600 * 1000; // America/Sao_Paulo = UTC-3 (sem horário de verão desde 2019)

export class DataSP extends Date {
  constructor(...a) { if (a.length === 0) super(Date.now() - DESLOC_MS); else super(...a); }
  static now() { return Date.now() - DESLOC_MS; }
}

const p2 = n => String(n).padStart(2, '0');
export function formatarData(d, fmt) {
  const t = { yyyy: d.getUTCFullYear(), MM: p2(d.getUTCMonth() + 1), dd: p2(d.getUTCDate()), HH: p2(d.getUTCHours()), mm: p2(d.getUTCMinutes()), ss: p2(d.getUTCSeconds()) };
  let out = '', i = 0;
  while (i < fmt.length) {
    if (fmt[i] === "'") { const j = fmt.indexOf("'", i + 1); out += fmt.slice(i + 1, j < 0 ? undefined : j); i = j < 0 ? fmt.length : j + 1; continue; }
    const tok = ['yyyy', 'MM', 'dd', 'HH', 'mm', 'ss'].find(k => fmt.startsWith(k, i));
    if (tok) { out += t[tok]; i += tok.length; } else { out += fmt[i]; i++; }
  }
  return out;
}
/** Valor guardado no banco: datas viram texto (hora local), vazio vira NULL, booleano vira Sim/Não. */
export function paraBanco(v) {
  if (v === '' || v === undefined || v === null) return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    const h = v.getUTCHours() || v.getUTCMinutes() || v.getUTCSeconds();
    return formatarData(v, h ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
  }
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não';
  if (typeof v === 'number') return isFinite(v) ? v : null;
  return String(v);
}
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/, RE_HORA = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/;
/** Valor lido do banco, como o Sheets devolveria: datas como Date, vazio como ''. */
export function doBanco(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') {
    if (RE_DIA.test(v)) return new DataSP(v + 'T00:00:00Z');
    if (RE_HORA.test(v)) return new DataSP(v.replace(' ', 'T') + (v.length === 16 ? ':00Z' : 'Z'));
  }
  return v;
}

// SHA-256 síncrono (o Code.gs usa Utilities.computeDigest de forma síncrona)
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256(bytes) {
  const l = bytes.length, nb = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(nb);
  m.set(bytes); m[l] = 0x80;
  const bits = l * 8; for (let i = 0; i < 8; i++) m[nb - 1 - i] = Math.floor(bits / Math.pow(2, 8 * i)) & 255;
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]), W = new Uint32Array(64);
  const r = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < nb; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = (m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3];
    for (let i = 16; i < 64; i++) { const s0 = r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10); W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0; }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = []; for (let i = 0; i < 8; i++) out.push(H[i] >>> 24, (H[i] >>> 16) & 255, (H[i] >>> 8) & 255, H[i] & 255);
  return out.map(x => (x > 127 ? x - 256 : x)); // bytes com sinal, como no Apps Script
}
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function base64(bytes) {
  const b = (typeof bytes === 'string' ? Array.from(new TextEncoder().encode(bytes)) : bytes).map(x => x & 255);
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] || 0) << 8) | (b[i + 2] || 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < b.length ? B64[(n >> 6) & 63] : '=') + (i + 2 < b.length ? B64[n & 63] : '=');
  }
  return s;
}

/** Monta o "ambiente Apps Script" para uma requisição. ctrl = { get(k), put(k, v, seg), remove(k) } (sessões, bloqueios, propriedades). */
export function ambienteGAS(planilha, ctrl, emails) {
  const nada = () => {};
  const ui = { alert: nada, prompt: () => ({ getSelectedButton: () => 'CANCEL', getResponseText: () => '' }), Button: { OK: 'OK', CANCEL: 'CANCEL' }, ButtonSet: { OK_CANCEL: 1 }, createMenu: () => { const m = { addItem: () => m, addSeparator: () => m, addSubMenu: () => m, addToUi: nada }; return m; } };
  return {
    SpreadsheetApp: { getActive: () => planilha, getActiveSpreadsheet: () => planilha, getUi: () => ui, flush: nada },
    CacheService: { getScriptCache: () => ({ get: k => ctrl.get('cache:' + k), put: (k, v, s) => ctrl.put('cache:' + k, String(v), s || 600), remove: k => ctrl.remove('cache:' + k) }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => ctrl.get('prop:' + k), setProperty: (k, v) => ctrl.put('prop:' + k, String(v)), deleteProperty: k => ctrl.remove('prop:' + k) }) },
    LockService: { getScriptLock: () => ({ waitLock: nada, tryLock: () => true, releaseLock: nada }) },
    MailApp: { sendEmail: o => { emails.push(o); }, getRemainingDailyQuota: () => 100 },
    ScriptApp: { getProjectTriggers: () => [], deleteTrigger: nada, newTrigger: () => { const t = { timeBased: () => t, everyDays: () => t, atHour: () => t, inTimezone: () => t, create: nada }; return t; } },
    ContentService: { createTextOutput: t => ({ texto: t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
    Session: { getScriptTimeZone: () => 'America/Sao_Paulo', getActiveUser: () => ({ getEmail: () => '' }) },
    Utilities: {
      formatDate: (d, tz, f) => formatarData(d, f),
      getUuid: () => crypto.randomUUID(),
      base64Encode: base64,
      computeDigest: (alg, s) => sha256(new TextEncoder().encode(String(s))),
      DigestAlgorithm: { SHA_256: 'SHA_256' }, Charset: { UTF_8: 'UTF_8' }
    },
    Date: DataSP
  };
}
