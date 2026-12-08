/* Largura das colunas ajustável pelo usuário, em todas as tabelas do app.
 * Arraste a borda direita do cabeçalho para alargar ou estreitar; duplo clique na borda volta a tabela ao padrão.
 * A largura fica guardada no usuário (vale em todos os aparelhos) pelas ações lerPrefs / salvarPrefs;
 * no modo demonstração, fica no navegador.
 */
(function () {
  const css = document.createElement('style');
  css.textContent =
    'th{position:sticky;padding-right:14px}' +
    'th .col-res{position:absolute;top:0;right:0;width:9px;height:100%;cursor:col-resize;z-index:3;touch-action:none}' +
    'th .col-res::after{content:"";position:absolute;top:22%;bottom:22%;right:0;width:2px;border-radius:1px;background:transparent}' +
    'th:hover .col-res::after,th .col-res.ativo::after{background:#9fb3d9}' +
    '@media (pointer:coarse){th .col-res{width:16px}th .col-res::after{background:#c9d6ee}}' +
    'table.col-fixas{table-layout:fixed}' +
    'table.col-fixas td,table.col-fixas th{overflow-wrap:anywhere}';
  document.head.appendChild(css);

  let prefs = null, carregando = null, salvarT = null, pendente = {};
  const LS = 'almox_colunas';

  function api() { return window.almoxApi; }
  function local() { try { return JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { return {}; } }

  async function carregar() {
    if (prefs) return prefs;
    if (carregando) return carregando;
    carregando = (async () => {
      let p = null;
      if (api() && !window.almoxDemo) {
        try { const r = await api()('lerPrefs', {}); if (r && r.ok) p = (r.prefs && r.prefs.colunas) || {}; } catch (e) { /* sem rede: usa o padrão */ }
      }
      if (!p && window.almoxDemo) p = local();
      carregando = null;
      if (p) prefs = p;
      return p || {};
    })();
    return carregando;
  }

  function salvar(chave, larguras) {
    if (!prefs) prefs = {};
    if (larguras) prefs[chave] = larguras; else delete prefs[chave];
    pendente[chave] = larguras || null;
    clearTimeout(salvarT);
    salvarT = setTimeout(async () => {
      const envio = pendente; pendente = {};
      if (window.almoxDemo || !api()) { try { localStorage.setItem(LS, JSON.stringify(prefs)); } catch (e) { /* ignora */ } return; }
      try { await api()('salvarPrefs', { colunas: envio }); } catch (e) { /* tenta de novo na próxima mudança */ Object.assign(pendente, envio); }
    }, 700);
  }

  const titulo = th => (th.firstChild && th.firstChild.nodeType === 3 ? th.firstChild.nodeValue : th.textContent).replace(/[▲▼]/g, '').trim();
  function chaveDe(tab) {
    const ths = Array.from(tab.querySelectorAll('thead tr:first-child th'));
    if (!ths.length) return '';
    const id = ths[0].dataset.t;
    if (id) return 't:' + id;
    const aba = (document.querySelector('nav.abas button.ativa') || {}).dataset;
    return 'h:' + ((aba && aba.aba) || '') + ':' + ths.map(titulo).join('|');
  }

  function aplicar(tab, chave) {
    const lw = prefs && prefs[chave];
    const ths = Array.from(tab.querySelectorAll('thead tr:first-child th'));
    if (!lw) { tab.classList.remove('col-fixas'); tab.style.width = ''; ths.forEach(th => { th.style.width = ''; }); return; }
    let total = 0;
    ths.forEach(th => { const w = lw[titulo(th)]; if (w) { th.style.width = w + 'px'; total += w; } else { total += th.offsetWidth || 100; th.style.width = (th.offsetWidth || 100) + 'px'; } });
    tab.classList.add('col-fixas');
    tab.style.width = total + 'px';
    tab.style.minWidth = '';
  }

  function fotografar(tab) {
    const out = {};
    tab.querySelectorAll('thead tr:first-child th').forEach(th => { out[titulo(th)] = Math.round(th.getBoundingClientRect().width); });
    return out;
  }

  let arrastou = 0;
  document.addEventListener('click', e => { if (Date.now() - arrastou < 400 && e.target.closest('th')) { e.stopPropagation(); e.preventDefault(); } }, true);

  function preparar(tab) {
    if (tab.dataset.colOk || !tab.querySelector('thead th')) return;
    if (tab.closest('.ac-lista, .cam-fundo')) return;
    tab.dataset.colOk = '1';
    const chave = chaveDe(tab);
    tab.dataset.colChave = chave;
    const ths = Array.from(tab.querySelectorAll('thead tr:first-child th'));
    ths.forEach(th => {
      const h = document.createElement('span'); h.className = 'col-res'; h.title = 'Arraste para ajustar a largura · duplo clique volta ao padrão';
      h.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); });
      h.addEventListener('dblclick', e => { e.stopPropagation(); e.preventDefault(); salvar(chave, null); aplicarTodas(chave); });
      h.addEventListener('pointerdown', e => {
        e.preventDefault(); e.stopPropagation();
        const lw = (prefs && prefs[chave]) ? Object.assign({}, prefs[chave]) : fotografar(tab);
        if (!tab.classList.contains('col-fixas')) { if (!prefs) prefs = {}; prefs[chave] = lw; aplicar(tab, chave); }
        const nome = titulo(th), x0 = e.clientX, w0 = th.getBoundingClientRect().width;
        h.classList.add('ativo');
        try { h.setPointerCapture(e.pointerId); } catch (er) { /* ignora */ }
        const mover = ev => {
          const w = Math.max(40, Math.round(w0 + ev.clientX - x0));
          lw[nome] = w; prefs[chave] = lw; aplicar(tab, chave);
        };
        const soltar = () => {
          h.classList.remove('ativo'); arrastou = Date.now();
          h.removeEventListener('pointermove', mover); h.removeEventListener('pointerup', soltar); h.removeEventListener('pointercancel', soltar);
          salvar(chave, lw); aplicarTodas(chave);
        };
        h.addEventListener('pointermove', mover); h.addEventListener('pointerup', soltar); h.addEventListener('pointercancel', soltar);
      });
      th.appendChild(h);
    });
    if (prefs) aplicar(tab, chave);
    else carregar().then(() => { if (tab.isConnected) aplicar(tab, chave); });
  }
  function aplicarTodas(chave) { document.querySelectorAll('table[data-col-chave]').forEach(t => { if (t.dataset.colChave === chave) aplicar(t, chave); }); }

  function varrer(raiz) { (raiz && raiz.querySelectorAll ? raiz : document).querySelectorAll('table').forEach(preparar); if (raiz && raiz.tagName === 'TABLE') preparar(raiz); }
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) varrer(n); }))).observe(document.body, { childList: true, subtree: true });
  varrer(document);
  window.almoxColunasRecarregar = () => { prefs = null; carregar().then(() => document.querySelectorAll('table[data-col-chave]').forEach(t => aplicar(t, t.dataset.colChave))); };
})();
