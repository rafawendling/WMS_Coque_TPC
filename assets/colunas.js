/* Largura das colunas ajustável pelo usuário, em todas as tabelas do app.
 * Arraste a borda direita do cabeçalho para alargar ou estreitar; duplo clique na borda volta a tabela ao padrão.
 * A largura fica guardada no usuário (vale em todos os aparelhos) pelas ações lerPrefs / salvarPrefs;
 * no modo demonstração, fica no navegador.
 */
(function () {
  const css = document.createElement('style');
  css.textContent =
    'th{position:sticky;padding-right:14px;z-index:4}' +
    'th.th-fixo{box-shadow:0 2px 3px rgba(0,40,110,.12)}' +
    'th .col-res{position:absolute;top:0;right:0;width:9px;height:100%;cursor:col-resize;z-index:3;touch-action:none}' +
    'th .col-res::after{content:"";position:absolute;top:22%;bottom:22%;right:0;width:2px;border-radius:1px;background:transparent}' +
    'th:hover .col-res::after,th .col-res.ativo::after{background:#9fb3d9}' +
    '@media (pointer:coarse){th .col-res{width:16px}th .col-res::after{background:#c9d6ee}}' +
    'table.col-fixas{table-layout:fixed}' +
    'table.col-fixas td{overflow-wrap:normal}' +
    // cabeçalho de coluna estreitada: quebra em até duas linhas (a largura mínima garante que caiba)
    'table.col-fixas th{white-space:normal;line-height:1.25;vertical-align:bottom}' +
    'table.col-fixas th.th-estreita{font-size:11px}';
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
    if (!lw) { tab.classList.remove('col-fixas'); tab.style.width = ''; ths.forEach(th => { th.style.width = ''; th.classList.remove('th-estreita'); }); return; }
    let total = 0;
    ths.forEach(th => {
      let w = lw[titulo(th)] || th.offsetWidth || 100;
      if (lw[titulo(th)]) { w = Math.max(w, minimoTh(th)); th.classList.toggle('th-estreita', w < minimo(th)); }
      th.style.width = w + 'px'; total += w;
    });
    tab.classList.add('col-fixas');
    tab.style.width = total + 'px';
    tab.style.minWidth = '';
  }

  function fotografar(tab) {
    const out = {};
    tab.querySelectorAll('thead tr:first-child th').forEach(th => { out[titulo(th)] = Math.round(th.getBoundingClientRect().width); });
    return out;
  }

  // menor largura em que o título do cabeçalho cabe em até duas linhas (com o espaço da borda de ajuste)
  const medidor = document.createElement('span');
  medidor.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;white-space:normal;line-height:1.25';
  function minimo(th, fonte) {
    const cs = getComputedStyle(th);
    medidor.style.font = cs.fontWeight + ' ' + (fonte || cs.fontSize) + ' ' + cs.fontFamily;
    medidor.style.lineHeight = '1.25';
    medidor.textContent = titulo(th);
    if (!medidor.isConnected) document.body.appendChild(medidor);
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 2;
    medidor.style.width = 'auto'; medidor.style.whiteSpace = 'nowrap';
    const inteiro = medidor.getBoundingClientRect().width;
    medidor.style.whiteSpace = 'normal';
    const linha = parseFloat(fonte || cs.fontSize) * 1.25;
    let lo = 10, hi = Math.ceil(inteiro) + 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; medidor.style.width = mid + 'px'; if (medidor.scrollWidth <= mid && medidor.getBoundingClientRect().height <= linha * 2 + 1) hi = mid; else lo = mid + 1; }
    return Math.ceil(lo + pad);
  }
  // as palavras do corpo da coluna não são cortadas no meio: a coluna não fica mais estreita que a maior palavra
  const cv = document.createElement('canvas').getContext('2d');
  function maiorPalavra(th) {
    const tab = th.closest('table'), idx = Array.from(th.parentNode.children).indexOf(th);
    let max = 0;
    Array.from(tab.tBodies[0] ? tab.tBodies[0].rows : []).slice(0, 300).forEach(tr => {
      const td = tr.cells[idx]; if (!td || td.colSpan > 1) return;
      const cs = getComputedStyle(td.firstElementChild || td);
      cv.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      td.textContent.split(/\s+/).forEach(p => { if (p) max = Math.max(max, cv.measureText(p).width); });
    });
    const cs = getComputedStyle(th);
    return max ? Math.ceil(max + parseFloat(cs.paddingLeft) + 12) : 0;
  }
  function minimoTh(th) { return Math.max(minimo(th, '11px'), maiorPalavra(th)); }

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
          const piso = minimoTh(th);
          const w = Math.max(piso, Math.round(w0 + ev.clientX - x0));
          th.classList.toggle('th-estreita', w < minimo(th) );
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
  // cabeçalho das tabelas sempre visível ao rolar a página (fica logo abaixo do menu, que também é fixo)
  let agendado = false;
  function fixarCabecalhos() {
    agendado = false;
    let topo = 0;
    document.querySelectorAll('nav.abas, .aviso-teste').forEach(el => { const r = el.getBoundingClientRect(); if (r.height && getComputedStyle(el).position === 'sticky' && r.top <= 1) topo = Math.max(topo, r.bottom); });
    document.querySelectorAll('.tab-wrap > table').forEach(tab => {
      if (tab.closest('.modal')) return;
      const ths = tab.querySelectorAll('thead tr:first-child th');
      if (!ths.length) return;
      const r = tab.getBoundingClientRect();
      const alt = ths[0].offsetHeight || 0;
      const desloca = Math.max(0, Math.min(topo - r.top, r.height - alt * 2));
      const v = desloca > 0 ? 'translateY(' + Math.round(desloca) + 'px)' : '';
      ths.forEach(th => { if (th.style.transform !== v) th.style.transform = v; th.classList.toggle('th-fixo', desloca > 0); });
    });
  }
  const agendar = () => { if (!agendado) { agendado = true; requestAnimationFrame(fixarCabecalhos); } };
  window.addEventListener('scroll', agendar, { passive: true });
  window.addEventListener('resize', agendar);
  new MutationObserver(agendar).observe(document.body, { childList: true, subtree: true });

  window.almoxColunasRecarregar = () => { prefs = null; carregar().then(() => document.querySelectorAll('table[data-col-chave]').forEach(t => aplicar(t, t.dataset.colChave))); };
})();
