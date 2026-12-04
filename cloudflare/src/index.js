// WMS TPC · servidor na Cloudflare (etapa 1: verificação da publicação e do banco).
// A regra de negócio do Code.gs entra aqui nas próximas etapas.
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/saude') {
      let tabelas = null, erro = null;
      try {
        const r = await env.DB.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").first();
        tabelas = r.n;
      } catch (e) { erro = String(e.message || e); }
      return Response.json({ ok: !erro, servico: 'WMS TPC · Almoxarifado', ambiente: env.AMBIENTE, tabelas, erro, agora: new Date().toISOString() });
    }
    if (url.pathname.startsWith('/api/')) return Response.json({ ok: false, erro: 'Ainda não migrado: ' + url.pathname }, { status: 404 });
    return env.ASSETS.fetch(req);
  }
};
