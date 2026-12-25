/* Leitura de código de barras / QR Code pela câmera.
   Coloca um botão de câmera nos campos onde faz sentido ler um código (material, endereço, patrimônio, CA, NF, lote,
   matrícula, buscas). Usa o leitor do próprio navegador (BarcodeDetector, Android/Chrome) e, onde ele não existe
   (iPhone, Firefox), a biblioteca ZXing (licença Apache 2.0), carregada só quando a câmera é aberta. */
(function () {
  'use strict';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;

  // campos de texto que recebem leitura (id) · selects de endereço também (id ou data-scan)
  const CAMPOS = new Set(['iMat', 'sMat', 'xMat', 'nUn', 'cCA', 'caNum', 'iLote', 'lNf', 'lReq', 'lcCod', 'pMat', 'uSer', 'edSer',
    'eBusca', 'fBusca', 'llBusca', 'mBusca', 'uBusca']);
  const PESSOAS = new Set(['lPessoa', 'sPessoa', 'nPessoa', 'rfPes']); // crachá: acha pela matrícula (data-cod)
  const SELECTS = new Set([...PESSOAS, 'iLoc', 'iDest', 'eOrig', 'eLocal', 'mLocal', 'vLocal']);
  const ZXING = ['assets/vendor/zxing.min.js', 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js',
    'https://unpkg.com/@zxing/library@0.21.3/umd/index.min.js'];
  const FORMATOS = ['qr_code', 'code_128', 'code_39', 'code_93', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'itf', 'codabar', 'data_matrix', 'pdf417'];

  const icone = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M9 4.5 7.6 6.5H5A2.5 2.5 0 0 0 2.5 9v9A2.5 2.5 0 0 0 5 20.5h14a2.5 2.5 0 0 0 2.5-2.5V9A2.5 2.5 0 0 0 19 6.5h-2.6L15 4.5H9Zm3 4.3a4.6 4.6 0 1 1 0 9.2 4.6 4.6 0 0 1 0-9.2Zm0 1.8a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z"/></svg>';

  const css = document.createElement('style');
  css.textContent =
    '.cam-wrap{position:relative;display:block;width:100%;min-width:0}' +
    '.cam-wrap>input,.cam-wrap>select{width:100%;padding-right:44px}' +
    '.cam-wrap.sel{display:flex;gap:4px;align-items:stretch}.cam-wrap.sel>select{flex:1 1 auto;padding-right:8px}' +
    '.btn-cam{position:absolute;top:50%;right:4px;transform:translateY(-50%);width:36px;height:32px;border:0;border-radius:4px;background:#e7eefb;color:#0047bb;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0}' +
    '.cam-wrap.sel>input.ac-combo{padding-right:8px}' +
    '.cam-wrap.sel>.btn-cam{position:static;transform:none;height:auto;min-height:32px;flex:0 0 36px}' +
    '.btn-cam:hover{background:#d3e0f7}' +
    '.cam-wrap>input.com-limpa{padding-right:78px}' +
    '.btn-limpa{position:absolute;top:50%;right:42px;transform:translateY(-50%);width:30px;height:30px;border:0;border-radius:50%;background:transparent;color:#626261;font-size:20px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}' +
    '.btn-limpa:hover{background:#eef1f6;color:#0047bb}' +
    '.cam-wrap>input:placeholder-shown~.btn-limpa{display:none}' +
    '.cam-fundo{position:fixed;inset:0;background:rgba(0,0,0,.82);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:16px}' +
    '.cam-fundo video{width:min(92vw,520px);max-height:62vh;background:#000;border-radius:6px;object-fit:cover}' +
    '.cam-mira{position:relative}' +
    '.cam-mira::after{content:"";position:absolute;left:12%;right:12%;top:30%;bottom:30%;border:3px solid #80e0a7;border-radius:8px;pointer-events:none}' +
    '.cam-txt{color:#fff;font-size:15px;text-align:center;max-width:520px}' +
    '.cam-fundo button{font-size:16px;padding:10px 26px;border:0;border-radius:4px;background:#fff;color:#0047bb;font-weight:700;cursor:pointer}';
  document.head.appendChild(css);

  function decorar(el) {
    if (el.dataset.camOk || el.disabled || el.readOnly) return;
    el.dataset.camOk = '1';
    const w = document.createElement('span'); w.className = 'cam-wrap' + (el.tagName === 'SELECT' ? ' sel' : '');
    const pai = el.parentNode;
    if (getComputedStyle(pai).display.indexOf('flex') >= 0) w.style.flex = getComputedStyle(el).flex || '1 1 auto';
    // mover o campo para dentro do invólucro tira o foco; as buscas redesenham a tela a cada letra e põem o foco no campo novo
    const foco = document.activeElement === el;
    let ini = null, fim = null;
    try { ini = el.selectionStart; fim = el.selectionEnd; } catch (e) { /* select não tem seleção */ }
    // select com campo de busca (autocompletar.js): o campo de texto entra junto, antes do select escondido
    const combo = el._acCombo && el._acCombo.parentNode === pai ? el._acCombo : null;
    const focoCombo = combo && document.activeElement === combo, cIni = combo ? combo.selectionStart : 0, cFim = combo ? combo.selectionEnd : 0;
    pai.insertBefore(w, combo || el); if (combo) w.appendChild(combo); w.appendChild(el);
    if (foco) { el.focus({ preventScroll: true }); try { if (ini != null) el.setSelectionRange(ini, fim); } catch (e) { /* ignora */ } }
    if (focoCombo) { combo.focus({ preventScroll: true }); try { combo.setSelectionRange(cIni, cFim); } catch (e) { /* ignora */ } }
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'btn-cam'; b.title = 'Ler código de barras ou QR Code com a câmera'; b.setAttribute('aria-label', b.title);
    b.innerHTML = icone;
    b.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); ler(el); });
    w.appendChild(b);
    if (el.tagName === 'INPUT') {
      // "X" para apagar o texto: aparece só quando há algo digitado (usa :placeholder-shown)
      if (!el.placeholder) el.placeholder = ' ';
      el.classList.add('com-limpa');
      const x = document.createElement('button');
      x.type = 'button'; x.className = 'btn-limpa'; x.title = 'Apagar o texto'; x.setAttribute('aria-label', x.title); x.textContent = '×';
      x.addEventListener('mousedown', ev => ev.preventDefault());
      x.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        el.value = '';
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (el.isConnected) el.focus({ preventScroll: true });
      });
      w.insertBefore(x, b);
    }
  }
  function varrer(raiz) {
    (raiz.querySelectorAll ? raiz : document).querySelectorAll('input[type=text],input[type=search],input:not([type]),select').forEach(el => {
      if (el.tagName === 'SELECT' ? (SELECTS.has(el.id) || el.dataset.scan) : (CAMPOS.has(el.id) || el.dataset.scan)) decorar(el);
    });
  }
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType === 1) varrer(n.parentNode || n); }))).observe(document.body, { childList: true, subtree: true });
  varrer(document);

  /** Põe o texto lido no campo: em listas de material/patrimônio escolhe a opção do código; em selects, o endereço. */
  function aplicar(el, texto) {
    const v = String(texto || '').trim();
    if (!v) return;
    const V = v.toUpperCase();
    if (el.tagName === 'SELECT') {
      const pes = PESSOAS.has(el.id), mat = x => String(x || '').trim().toUpperCase().replace(/^0+(?=\d)/, ''); // crachá pode trazer zeros à esquerda
      const op = Array.from(el.options).find(o => o.value && (o.value.toUpperCase() === V || (pes ? o.dataset.cod && mat(o.dataset.cod) === mat(V) : o.textContent.trim().toUpperCase().split(' ')[0] === V)));
      if (!op) { aviso(pes ? 'Nenhuma pessoa ativa com a matrícula do crachá: ' + v : 'Endereço não encontrado nesta lista: ' + v); return; }
      el.value = op.value;
    } else {
      // DANFE: o código de barras traz a chave de acesso (44 dígitos); o número da NF está nas posições 26 a 34
      if (el.id === 'lNf' && /^\d{44}$/.test(v)) { el.value = String(parseInt(v.slice(25, 34), 10)); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.focus(); if (navigator.vibrate) navigator.vibrate(80); return; }
      const dl = el.list || (el.dataset.lista && document.getElementById(el.dataset.lista));
      const op = dl && Array.from(dl.options).find(o => o.value.split(' — ')[0].trim().toUpperCase() === V);
      el.value = op ? op.value : (el.id === 'cCA' || el.id === 'caNum' ? v.replace(/\D/g, '') : v);
    }
    el._acInterno = true; // a leitura já escolheu: a lista de busca não precisa abrir
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el._acInterno = false;
    if (el.tagName !== 'SELECT') el.focus();
    setTimeout(() => { if (window.acFechar) window.acFechar(); }, 0);
    if (navigator.vibrate) navigator.vibrate(80);
  }
  function aviso(t) {
    const box = document.getElementById('toast');
    if (!box) { alert(t); return; }
    const d = document.createElement('div'); d.className = 'msg erro'; d.textContent = t; box.appendChild(d); setTimeout(() => d.remove(), 6000);
  }

  function carregar(i) {
    return new Promise((ok, falha) => {
      if (window.ZXing) return ok(window.ZXing);
      if (i >= ZXING.length) return falha(new Error('Leitor de códigos indisponível.'));
      const s = document.createElement('script'); s.src = ZXING[i]; s.async = true;
      s.onload = () => window.ZXing ? ok(window.ZXing) : carregar(i + 1).then(ok, falha);
      s.onerror = () => { s.remove(); carregar(i + 1).then(ok, falha); };
      document.head.appendChild(s);
    });
  }

  let aberto = null;
  window.camFechar = () => { if (!aberto) return false; aberto(); return true; }; // Voltar do navegador fecha a câmera
  async function ler(el) {
    if (aberto) return;
    const fundo = document.createElement('div'); fundo.className = 'cam-fundo';
    fundo.innerHTML = '<div class="cam-mira"><video playsinline muted autoplay></video></div><div class="cam-txt">Aponte para o código de barras ou QR Code</div><button type="button">Cancelar</button>';
    document.body.appendChild(fundo);
    const video = fundo.querySelector('video'), txt = fundo.querySelector('.cam-txt');
    let fluxo = null, timer = null, zx = null, fim = false;
    const fechar = () => {
      fim = true; clearTimeout(timer);
      if (zx) try { zx.reset(); } catch (e) { /* já parado */ }
      if (fluxo) fluxo.getTracks().forEach(t => t.stop());
      fundo.remove(); aberto = null; document.removeEventListener('keydown', esc);
    };
    const esc = e => { if (e.key === 'Escape') fechar(); };
    document.addEventListener('keydown', esc);
    fundo.querySelector('button').onclick = fechar;
    aberto = fechar;
    const lido = t => { if (fim) return; fechar(); aplicar(el, t); };
    const restricoes = { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false };
    try {
      let nativo = null;
      if ('BarcodeDetector' in window) {
        try {
          const sup = await window.BarcodeDetector.getSupportedFormats();
          const f = FORMATOS.filter(x => sup.includes(x));
          if (f.length) nativo = new window.BarcodeDetector({ formats: f });
        } catch (e) { nativo = null; }
      }
      if (nativo) {
        fluxo = await navigator.mediaDevices.getUserMedia(restricoes);
        if (fim) { fluxo.getTracks().forEach(t => t.stop()); return; }
        video.srcObject = fluxo; await video.play();
        const passo = async () => {
          if (fim) return;
          try { const r = await nativo.detect(video); if (r && r.length && r[0].rawValue) return lido(r[0].rawValue); } catch (e) { /* quadro sem código */ }
          timer = setTimeout(passo, 200);
        };
        passo();
      } else {
        txt.textContent = 'Abrindo o leitor…';
        const Z = await carregar(0);
        if (fim) return;
        txt.textContent = 'Aponte para o código de barras ou QR Code';
        zx = new Z.BrowserMultiFormatReader();
        await zx.decodeFromConstraints(restricoes, video, (r) => { if (r && r.getText) lido(r.getText()); });
        fluxo = video.srcObject;
      }
    } catch (e) {
      if (fim) return;
      const n = e && e.name;
      txt.textContent = n === 'NotAllowedError' ? 'Sem permissão para usar a câmera. Libere o acesso à câmera para este site nas configurações do navegador.'
        : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'Nenhuma câmera encontrada neste aparelho.'
        : 'Não foi possível abrir a câmera: ' + (e.message || e);
    }
  }
})();
