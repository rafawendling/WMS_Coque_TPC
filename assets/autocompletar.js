/* Campos de busca com filtro na hora, iguais em todo o app.
 * - input com lista de sugestões (datalist): a lista nativa do navegador é trocada por uma lista própria,
 *   que filtra enquanto se digita, sem diferenciar acentos e maiúsculas, por todas as palavras digitadas.
 * - select com muitas opções (pessoas, locais, centros de custo, materiais...): ganha um campo de texto
 *   que filtra as opções; o select continua na página (escondido) e recebe o valor escolhido,
 *   então o resto do app lê e grava como antes.
 */
(function () {
  const MIN_OPCOES = 8; // selects com menos opções que isso continuam como lista comum
  const MAX_ITENS = 80;
  const norm = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

  const css = document.createElement('style');
  css.textContent =
    '.ac-lista{position:absolute;z-index:9000;background:#fff;border:1px solid #b9c3d6;border-radius:4px;box-shadow:0 6px 18px rgba(0,30,80,.18);' +
    'max-height:300px;overflow:auto;padding:3px 0;font-size:14px}' +
    '.ac-item{padding:6px 10px;cursor:pointer;line-height:1.25}' +
    '.ac-item small{display:block;color:#6b7280;font-size:12px}' +
    '.ac-item.ativo,.ac-item:hover{background:#e8eefb}' +
    '.ac-grupo{padding:6px 10px 2px;font-size:11px;font-weight:700;color:#0047bb;text-transform:uppercase;letter-spacing:.03em}' +
    '.ac-vazio{padding:8px 10px;color:#6b7280}' +
    '.ac-mais{padding:6px 10px;color:#6b7280;font-size:12px;border-top:1px solid #eef1f6}' +
    'input.ac-combo{width:100%;min-width:0}' +
    '.cam-wrap.sel>input.ac-combo{flex:1 1 auto}';
  document.head.appendChild(css);

  let aberta = null; // { el, caixa, itens, ativo }
  window.acFechar = () => fechar();

  function fechar() {
    if (!aberta) return;
    aberta.caixa.remove();
    aberta = null;
  }
  // A lista fica presa ao documento (position:absolute), e não à janela: no celular, com o teclado aberto,
  // a janela visível (visualViewport) se desloca da página e uma lista "fixed" aparecia longe do campo.
  function posicionar() {
    if (!aberta) return;
    const r = aberta.el.getBoundingClientRect();
    const c = aberta.caixa, vv = window.visualViewport;
    const visTopo = vv ? vv.offsetTop : 0, visBase = vv ? vv.offsetTop + vv.height : window.innerHeight;
    const visLarg = vv ? vv.width : window.innerWidth, visEsq = vv ? vv.offsetLeft : 0;
    const larg = Math.min(Math.max(r.width, 260), visLarg - 16);
    c.style.width = larg + 'px';
    c.style.left = (window.scrollX + Math.max(visEsq + 8, Math.min(r.left, visEsq + visLarg - larg - 8))) + 'px';
    const abaixo = visBase - r.bottom, acima = r.top - visTopo;
    c.style.bottom = '';
    if (abaixo < 200 && acima > abaixo) {
      const alt = Math.min(300, acima - 12);
      c.style.maxHeight = alt + 'px';
      c.style.top = (window.scrollY + r.top - 2 - Math.min(alt, c.scrollHeight || alt)) + 'px';
    } else {
      c.style.maxHeight = Math.max(120, Math.min(300, abaixo - 12)) + 'px';
      c.style.top = (window.scrollY + r.bottom + 2) + 'px';
    }
  }
  window.addEventListener('resize', posicionar);
  window.addEventListener('scroll', e => { if (aberta && !aberta.caixa.contains(e.target)) posicionar(); }, true);
  if (window.visualViewport) { window.visualViewport.addEventListener('resize', posicionar); window.visualViewport.addEventListener('scroll', posicionar); }

  /** opções de um campo: [{ valor, texto, detalhe, grupo }] */
  function opcoes(el) {
    if (el._acSelect) {
      const s = el._acSelect, out = [];
      Array.from(s.children).forEach(ch => {
        const add = (o, g) => { if (o.value === '' || o.disabled) return; out.push({ valor: o.value, texto: o.textContent.trim(), detalhe: o.dataset.detalhe || '', cod: o.dataset.cod || '', grupo: g || '' }); };
        if (ch.tagName === 'OPTGROUP') Array.from(ch.children).forEach(o => add(o, ch.label)); else add(ch);
      });
      return out;
    }
    const dl = document.getElementById(el.dataset.lista);
    if (!dl) return [];
    // sempre em ordem de código (o texto começa pelo código: ALI-001 — …)
    return Array.from(dl.options).map(o => ({ valor: o.value, texto: o.value, detalhe: (o.label && o.label !== o.value) ? o.label : (o.textContent.trim() !== o.value ? o.textContent.trim() : ''), grupo: '' })).sort((x, y) => x.valor.localeCompare(y.valor, 'pt-BR', { numeric: true, sensitivity: 'base' }));
  }

  function filtrar(el, todos) {
    const q = norm(el.value);
    // no select, o texto que já está escrito é a opção escolhida: mostra a lista toda ao abrir
    const termos = (el._acSelect && el.value === el._acTexto) || !q ? [] : q.split(/\s+/);
    return todos.filter(o => { const t = norm(o.texto + ' ' + o.detalhe + ' ' + o.valor + ' ' + o.grupo); return termos.every(p => t.includes(p)); });
  }

  function abrir(el) {
    const todos = opcoes(el);
    if (!todos.length) { fechar(); return; }
    const achados = filtrar(el, todos);
    if (!aberta || aberta.el !== el) {
      fechar();
      const caixa = document.createElement('div');
      caixa.className = 'ac-lista'; caixa.setAttribute('role', 'listbox');
      // mousedown sem padrão: o campo não perde o foco ao clicar na lista
      caixa.addEventListener('mousedown', e => e.preventDefault());
      caixa.addEventListener('click', e => {
        const it = e.target.closest('.ac-item'); if (!it || !aberta) return;
        escolher(aberta.el, aberta.itens[+it.dataset.i]);
      });
      document.body.appendChild(caixa);
      aberta = { el, caixa, itens: [], ativo: -1 };
    }
    const c = aberta.caixa;
    const mostrar = achados.slice(0, MAX_ITENS);
    aberta.itens = mostrar; aberta.ativo = -1;
    if (!mostrar.length) c.innerHTML = '<div class="ac-vazio">Nada encontrado</div>';
    else {
      let html = '', grupo = '';
      mostrar.forEach((o, i) => {
        if (o.grupo && o.grupo !== grupo) { grupo = o.grupo; html += '<div class="ac-grupo">' + esc(grupo) + '</div>'; }
        html += '<div class="ac-item" role="option" data-i="' + i + '">' + esc(o.texto) + (o.detalhe ? '<small>' + esc(o.detalhe) + '</small>' : '') + '</div>';
      });
      if (achados.length > mostrar.length) html += '<div class="ac-mais">+' + (achados.length - mostrar.length) + ' — continue digitando para filtrar</div>';
      c.innerHTML = html;
    }
    c.scrollTop = 0;
    posicionar();
  }

  function marcar(d) {
    if (!aberta || !aberta.itens.length) return;
    const n = aberta.itens.length;
    aberta.ativo = aberta.ativo < 0 ? (d > 0 ? 0 : n - 1) : (aberta.ativo + d + n) % n;
    aberta.caixa.querySelectorAll('.ac-item').forEach((it, i) => it.classList.toggle('ativo', i === aberta.ativo));
    const it = aberta.caixa.querySelector('.ac-item.ativo'); if (it) it.scrollIntoView({ block: 'nearest' });
  }

  function escolher(el, o) {
    if (!o) return;
    fechar();
    if (el._acSelect) {
      const s = el._acSelect;
      el.value = o.texto; el._acTexto = o.texto;
      if (s.value !== o.valor) { s.value = o.valor; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); }
    } else {
      el.value = o.valor;
      el._acInterno = true;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el._acInterno = false;
    }
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  function ligarTeclas(el) {
    el.setAttribute('autocomplete', 'off');
    el.addEventListener('input', () => { if (!el._acInterno) abrir(el); });
    el.addEventListener('focus', () => { if (el._acSelect) sincronizar(el); abrir(el); if (el._acSelect) el.select(); });
    el.addEventListener('click', () => { if (!aberta || aberta.el !== el) abrir(el); });
    // em captura: roda antes do Enter do app (que adiciona o item), assim o Enter na lista só escolhe a opção
    el.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); if (!aberta || aberta.el !== el) abrir(el); marcar(e.key === 'ArrowDown' ? 1 : -1); }
      else if (e.key === 'Enter' && aberta && aberta.el === el) {
        const o = aberta.ativo >= 0 ? aberta.itens[aberta.ativo] : (aberta.itens.length === 1 ? aberta.itens[0] : aberta.itens.find(x => x.cod && norm(x.cod) === norm(el.value)) || null); // código exato (matrícula) escolhe direto
        if (o) { e.preventDefault(); e.stopImmediatePropagation(); escolher(el, o); }
      } else if (e.key === 'Escape' && aberta && aberta.el === el) { e.preventDefault(); fechar(); if (el._acSelect) el.value = el._acTexto; }
      else if (e.key === 'Tab' && aberta && aberta.el === el && aberta.ativo >= 0) escolher(el, aberta.itens[aberta.ativo]);
    }, true);
    el.addEventListener('blur', () => setTimeout(() => {
      if (document.activeElement === el) return;
      if (aberta && aberta.el === el) fechar();
      // no select, texto solto que não virou escolha volta para a opção atual
      if (el._acSelect) { if (!norm(el.value)) limparSelect(el); else el.value = el._acTexto; }
    }, 120));
  }

  function limparSelect(el) {
    const s = el._acSelect;
    el._acTexto = '';
    if (s.value !== '' && Array.from(s.options).some(o => o.value === '')) { s.value = ''; s.dispatchEvent(new Event('change', { bubbles: true })); }
    else sincronizar(el);
  }

  function sincronizar(el) {
    const s = el._acSelect, o = s.options[s.selectedIndex];
    el._acTexto = o && o.value !== '' ? o.textContent.trim() : '';
    if (document.activeElement !== el || !aberta) el.value = el._acTexto;
    el.disabled = s.disabled;
  }

  function prepararLista(el) {
    if (el.dataset.lista) return;
    el.dataset.lista = el.getAttribute('list');
    el.removeAttribute('list'); // sem a lista nativa do navegador
    ligarTeclas(el);
  }

  function prepararSelect(s) {
    if (s._acCombo || s.multiple || s.size > 1 || s.dataset.semBusca !== undefined) return;
    const n = Array.from(s.options).filter(o => o.value !== '').length;
    if (n < MIN_OPCOES && s.dataset.busca === undefined) return; // data-busca: sempre com campo de busca (pessoas)
    const el = document.createElement('input');
    el.type = 'text'; el.className = 'ac-combo ' + s.className; el.style.cssText = s.style.cssText;
    const vazia = Array.from(s.options).find(o => o.value === '');
    el.placeholder = vazia ? vazia.textContent.trim() : 'Digite para buscar';
    el.title = s.title || '';
    el._acSelect = s; s._acCombo = el;
    if (s.id) el.dataset.combo = s.id;
    s.style.display = 'none';
    s.parentNode.insertBefore(el, s);
    // os labels apontam para o select: passam a abrir o campo de busca
    if (s.id) document.querySelectorAll('label[for="' + s.id + '"]').forEach(l => l.htmlFor = '');
    s.addEventListener('change', () => sincronizar(el));
    sincronizar(el);
    ligarTeclas(el);
    // o app às vezes troca o valor do select sem avisar: confere de tempos em tempos enquanto existe
    const obs = new MutationObserver(() => sincronizar(el));
    obs.observe(s, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
  }

  function varrer(raiz) {
    const r = raiz && raiz.querySelectorAll ? raiz : document;
    r.querySelectorAll('input[list]').forEach(prepararLista);
    r.querySelectorAll('select').forEach(prepararSelect);
    if (r.tagName === 'SELECT') prepararSelect(r);
  }
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) varrer(n.parentNode && n.parentNode.querySelectorAll ? n.parentNode : n); }))).observe(document.body, { childList: true, subtree: true });
  varrer(document);
  // o valor do select pode mudar por código (sem evento): ao voltar o foco para a página, confere
  setInterval(() => document.querySelectorAll('input.ac-combo').forEach(el => { if (document.activeElement !== el && el._acSelect && el.isConnected) sincronizar(el); }), 700);
  document.addEventListener('mousedown', e => { if (aberta && e.target !== aberta.el && !aberta.caixa.contains(e.target)) fechar(); });
})();
