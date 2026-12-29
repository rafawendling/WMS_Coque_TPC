/* TPC · Controle de Estoque do Almoxarifado — front-end (GitHub Pages) */
(function () {
  'use strict';

  const CFG = window.ALMOX_CONFIG || {};
  // ambiente de testes: endereço do site com ?teste usa a planilha de testes (apiUrlTeste em config.js)
  // na Cloudflare (CFG.nuvem) o servidor é o próprio site (/api) e o ambiente vem da configuração publicada
  const TESTE = CFG.nuvem ? !!CFG.teste : /(^|[?&])teste(=|&|$)/.test(location.search.slice(1));
  if (TESTE) document.documentElement.classList.add('teste'); // faixa verde e cores vermelhas no ambiente de testes
  const API_URL = CFG.nuvem ? (CFG.apiUrl || '/api') : TESTE ? (CFG.apiUrlTeste || '') : (CFG.apiUrl || '');
  const DEMO = !API_URL && !TESTE;
  const CHAVE_TOKEN = 'almox_token' + (TESTE ? '_teste' : '');
  let DB = null;   // dados brutos da planilha
  let C = null;    // dados calculados
  const UI = {
    aba: 'inicio', pAss: 'geral',
    est: { busca: '', fam: '', sit: '', local: '' },
    mov: { preset: '', de: '', ate: '', tipo: '', fam: '', local: '', busca: '', estornados: false },
    adm: 'usuarios',
    lanc: { itens: [] }, lancs: {}, lancTela: '',
    solic: { itens: [] }, ferrs: { ferramentas: { busca: '' }, equipamentos: { busca: '' }, epc: { busca: '' } },
    inv: null, invCont: null,
    cad: 'materiais', edit: null,
    sort: {}
  };
  // estado da tela de empréstimo aberta (ferramentas, equipamentos de apoio ou EPC)
  Object.defineProperty(UI, 'ferr', { get: () => UI.ferrs[abaEmp()] });

  // ------------------------------------------------------------------ utilitários
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = v => {
    if (typeof v === 'number') return v;
    let t = String(v == null ? '' : v).replace(/\s/g, '');
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    return parseFloat(t) || 0;
  };
  const qtd = n => Number(n || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
  const semCusto = () => !!(C && C.eu && !C.eu.permissoes.includes('verCustos'));
  const brl = n => semCusto() ? 'R$ •••' : Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brlCurto = n => {
    const v = Number(n || 0);
    if (semCusto()) return 'R$ •••';
    if (Math.abs(v) >= 1e6) return 'R$ ' + (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
    if (Math.abs(v) >= 1e4) return 'R$ ' + (v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
    return brl(v);
  };
  const sim = v => String(v || '').trim().toLowerCase().startsWith('s');
  const pad = n => String(n).padStart(2, '0');
  const hojeStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dataStr = v => String(v || '').slice(0, 10);
  /** tem saldo em algum endereço (o "(sem local)" não conta) */
  const temSaldoEnd = m => Object.keys(m.locs || {}).some(k => m.locs[k] > 1e-9 && k !== '(sem local)');
  /** quantidade com o efeito no estoque: +50 (entra), −50 (sai); transferência sem sinal */
  const qtdSinal = r => r.tipo === 'Transferência' || !r.sinal ? qtd(r.q) + ' ' + esc(r.un)
    : '<span class="' + (r.sinal > 0 ? 'q-mais' : 'q-menos') + '">' + (r.sinal > 0 ? '+' : '−') + qtd(r.q) + '</span> ' + esc(r.un);
  const fmtD = s => { s = dataStr(s); return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; };
  const dias = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
  // ---- saldo por lote (WMS etapa 4), igual ao Code.gs: it.lotesLoc = { local: [{ lote, val, ent, q }] }
  const chaveLote = l => [l.lote || '', l.val || '', l.ent || ''].join('|');
  const ordemLotes = (a, b) => (!!a.val !== !!b.val ? (a.val ? -1 : 1) : String(a.val).localeCompare(String(b.val)) || String(a.ent).localeCompare(String(b.ent)) || String(a.lote).localeCompare(String(b.lote)));
  function lotesAdd(it, loc, lote, val, ent, q) {
    const ls = ((it.lotesLoc = it.lotesLoc || {})[loc] = it.lotesLoc[loc] || []), k = chaveLote({ lote, val, ent });
    let l = ls.find(x => chaveLote(x) === k);
    if (!l) { l = { lote: lote || '', val: val || '', ent: ent || '', q: 0 }; ls.push(l); }
    l.q = Math.round((l.q + q) * 1000) / 1000;
  }
  function lotesTirar(it, loc, q, f, o) {
    const ls = ((it.lotesLoc = it.lotesLoc || {})[loc] = it.lotesLoc[loc] || []); f = f || {}; o = o || {};
    const cand = ls.filter(l => l.q > 1e-9 && (!f.lote || String(l.lote).toUpperCase() === String(f.lote).toUpperCase()) && (!f.val || l.val === f.val) && (!f.ent || l.ent === f.ent) && !(o.pular && o.pular(l))).sort(ordemLotes);
    const partes = []; let resta = q;
    cand.forEach(l => { if (resta <= 1e-9) return; const t = Math.round(Math.min(l.q, resta) * 1000) / 1000; l.q = Math.round((l.q - t) * 1000) / 1000; resta = Math.round((resta - t) * 1000) / 1000; partes.push({ lote: l.lote, val: l.val, ent: l.ent, q: t }); });
    if (resta > 1e-9 && o.forcar) { lotesAdd(it, loc, f.lote || '', f.val || '', f.ent || '', -resta); partes.push({ lote: f.lote || '', val: f.val || '', ent: f.ent || '', q: resta }); resta = 0; }
    return { partes, falta: resta };
  }
  const norm = s => String(s == null ? '' : s).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const somaDias = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const PRESETS = [['30', 'Últimos 30 dias'], ['mes', 'Mês atual'], ['mesAnt', 'Mês anterior'], ['90', 'Últimos 90 dias'], ['ano', 'Ano atual'], ['tudo', 'Tudo'], ['pers', 'Personalizado']];
  function intervalo(p, de, ate) {
    const h = hojeStr(), a = +h.slice(0, 4), m = +h.slice(5, 7);
    const ultDia = (aa, mm) => new Date(aa, mm, 0).getDate();
    if (p === '30') return { de: somaDias(h, -29), ate: h };
    if (p === '90') return { de: somaDias(h, -89), ate: h };
    if (p === 'mes') return { de: h.slice(0, 8) + '01', ate: h };
    if (p === 'mesAnt') { const mm = m === 1 ? 12 : m - 1, aa = m === 1 ? a - 1 : a; return { de: aa + '-' + pad(mm) + '-01', ate: aa + '-' + pad(mm) + '-' + pad(ultDia(aa, mm)) }; }
    if (p === 'ano') return { de: a + '-01-01', ate: h };
    if (p === 'tudo') return { de: '', ate: '' };
    return { de: de || '', ate: ate || '' };
  }
  function rotIntervalo(i) { return i.de || i.ate ? (fmtD(i.de) || 'início') + ' a ' + (fmtD(i.ate) || 'hoje') : 'todo o histórico'; }
  function rotMes(ym) { return MESES[+ym.slice(5, 7) - 1] + '/' + ym.slice(2, 4); }
  function selPreset(id, atual) { return '<select id="' + id + '">' + PRESETS.map(p => '<option value="' + p[0] + '"' + (p[0] === atual ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select>'; }
  function pode(p) { return !!(C && C.eu && C.eu.permissoes.includes(p)); }
  /** Nível do perfil no módulo (tela): 0 sem acesso, 1 leitura, 2 gravação */
  const nivel = m => (C && C.eu && C.eu.modulos && C.eu.modulos[m]) || 0;
  const verMod = m => nivel(m) >= 1, gravaMod = m => nivel(m) >= 2;
  /** Tela em modo leitura: some com os formulários de gravação e avisa. */
  function somenteLeitura(el, txt) {
    $$('.rodape-form', el).forEach(r => { const p = r.closest('.painel'); (p || r).classList.add('oculto'); });
    $$('#gDet', el).forEach(d => d.classList.add('oculto'));
    $$('[data-cfg]', el).forEach(i => { i.disabled = true; });
    const ref = $('.sub-abas', el) || $('h2.secao', el);
    if (ref && !/mas não alterar/.test(el.textContent)) ref.insertAdjacentHTML('afterend', '<p class="aviso-leitura">' + (txt || 'Seu perfil tem só leitura nesta tela: você consulta, mas não grava alterações.') + '</p>');
  }
  // Códigos de movimento — código: [nome, tipo-base (regra de saldo), permissão, prefixo do documento] (igual ao Code.gs)
  const MOVS = {
    E01: ['Entrada por NF', 'Entrada', 'entrada', 'NF'], E02: ['Entrada sem NF', 'Entrada', 'entrada', 'EN'],
    E03: ['Devolução ao estoque', 'Devolução', 'devolucao', 'DV'], E04: ['Devolução de EPI p/ higienização', 'Devolução', 'higienizar', 'DV'],
    E05: ['Carga inicial', 'Entrada', 'carga', 'CI'],
    S01: ['Requisição de material', 'Saída', 'saida', 'RQ'], S02: ['Entrega de EPI', 'Saída', 'epi', 'EP'], S03: ['Entrega de EPI a convidado', 'Saída', 'epi', 'EV'],
    D01: ['Sucata / descarte', 'Descarte', 'descartar', 'DS'], D02: ['Devolução de EPI p/ descarte', 'Devolução p/ descarte', 'descartar', 'DS'],
    T01: ['Transferência entre locais', 'Transferência', 'transferir', 'TR'], T02: ['Identificação de lote', 'Transferência', 'transferir', 'TR'],
    A01: ['Ajuste de inventário: sobra', 'Ajuste +', 'ajuste', 'IV'], A02: ['Ajuste de inventário: falta', 'Ajuste -', 'ajuste', 'IV'],
    H01: ['Entrega histórica de EPI', 'Entrega histórica', 'historico', 'HI'], X01: ['Estorno', 'Estorno', 'estornar', 'ES'],
    F01: ['Empréstimo (ferramenta, EPC ou equipamento)', 'Empréstimo', 'emprestar', 'EM'], F02: ['Devolução de empréstimo', 'Retorno de empréstimo', 'emprestar', 'RE'],
    F03: ['Baixa de item emprestado (perda/extravio)', 'Baixa de empréstimo', 'emprestar', 'BX']
  };
  const GRUPOS_MOV = [['E', 'Entradas'], ['S', 'Saídas'], ['D', 'Sucata / descarte'], ['T', 'Transferência'], ['A', 'Inventário'], ['F', 'Ferramentas'], ['H', 'Histórico'], ['X', 'Estorno']];
  // telas de lançamento: quais códigos cada uma lança
  const TELAS = {
    entradas: { titulo: 'Entradas', codigos: ['E01', 'E02', 'E03', 'E04'] },
    requisicao: { titulo: 'Requisição de material', codigos: ['S01'] },
    epi: { titulo: 'Entrega de EPI', codigos: ['S02', 'S03'] },
    higienizacao: { titulo: 'Devolução de EPI p/ higienização', codigos: ['E04'] },
    descarte: { titulo: 'Sucata / descarte', codigos: ['D01', 'D02'] },
    transferencia: { titulo: 'Transferência entre locais', codigos: ['T01'] },
    ferramentas: { titulo: 'Novo empréstimo de ferramenta', codigos: ['F01'] }
  };
  const podeTela = tela => TELAS[tela].codigos.some(podeMov);
  const podeLancar = () => Object.keys(TELAS).some(podeTela);
  const exigeAprovacao = () => sim(C && C.cfg['Requisição exige aprovação']);
  // tarefas de estoque (modelo EWM): a requisição reserva o saldo e o almoxarife confirma a tarefa (WMS → Tarefas)
  const TAR_ABERTA = ['Aguardando aprovação', 'Aberta', 'Em execução'];
  const tarefasLig = () => !!(C && C.cfg['Armazenagem: tarefas na requisição (S01)'] === 'Sim');
  const tarefasEpiLig = () => !!(C && C.cfg['Armazenagem: tarefas na entrega de EPI (S02/S03)'] === 'Sim');
  const tarefasEntLig = () => !!(C && C.cfg['Armazenagem: tarefas na entrada (E01/E02/E05)'] === 'Sim');
  const algumaTarefaLig = () => tarefasLig() || tarefasEpiLig() || tarefasEntLig();
  const assinaEPI = () => sim(C.cfg['Assinatura na entrega de EPI'] == null || C.cfg['Assinatura na entrega de EPI'] === '' ? 'Sim' : C.cfg['Assinatura na entrega de EPI']);
  // tipo da família (Cadastros → Famílias): Consumo, EPI, EPC, Ferramenta ou Equipamento de apoio. Sem tipo: pelo nome (regra antiga).
  const TIPOS_FAM = ['Consumo', 'EPI', 'Acessório de EPI', 'EPC', 'Ferramenta', 'Equipamento de apoio'];
  let MAPA_FAM = {};
  const tipoPeloNome = n => { n = String(n || '').trim(); return /^EPI\b/i.test(n) ? 'EPI' : /^acess[óo]rios? de EPI\b/i.test(n) ? 'Acessório de EPI' : /^EPC\b/i.test(n) ? 'EPC' : /^ferrament/i.test(n) ? 'Ferramenta' : /^equipamentos? de apoio/i.test(n) ? 'Equipamento de apoio' : 'Consumo'; };
  const tipoFam = fam => { const t = MAPA_FAM[String(fam || '').trim().toLowerCase()]; return TIPOS_FAM.includes(t) ? t : tipoPeloNome(fam); };
  const ehFerramenta = fam => ['Ferramenta', 'EPC', 'Equipamento de apoio'].includes(tipoFam(fam));
  const ehEPC = fam => tipoFam(fam) === 'EPC';
  const ehEQ = fam => tipoFam(fam) === 'Equipamento de apoio';
  const ehEmprestimo = fam => ehFerramenta(fam) && (tipoFam(fam) !== 'Ferramenta' || /empr[eé]stimo/i.test(String(fam || '')));
  // telas de empréstimo: uma por tipo, cada uma com o seu acesso
  const ABA_EMP = {
    ferramentas: { tipo: 'Ferramenta', titulo: 'Ferramentas · patrimônio e empréstimos', item: 'ferramenta', itens: 'ferramentas', perm: 'emprestar', ex: 'FEM-001-P01' },
    equipamentos: { tipo: 'Equipamento de apoio', titulo: 'Equipamentos de apoio · patrimônio e empréstimos', item: 'equipamento', itens: 'equipamentos', perm: 'emprestarEQ', ex: 'EAP-001-P01' },
    epc: { tipo: 'EPC', titulo: 'EPC · empréstimo de equipamentos de proteção coletiva', item: 'EPC', itens: 'EPCs', perm: 'emprestarEPC', ex: 'EPC-001-P01' }
  };
  const abaEmp = () => ABA_EMP[UI.aba] ? UI.aba : 'ferramentas';
  // FDS: ativas de um material, endereço público (QR da etiqueta) e materiais químicos sem FDS
  const fdsDe = cod => C.fds.filter(f => f.cod === cod && f.ativo);
  const urlFds = cod => C.fdsLink[cod] ? location.origin + '/fds/' + C.fdsLink[cod] : '';
  const quimicosSemFds = () => C.mats.filter(m => m.ativo && m.fdsObrig && !fdsDe(m.cod).length);
  const abaDoTipo = t => Object.keys(ABA_EMP).find(a => ABA_EMP[a].tipo === t) || 'ferramentas';
  const tipoCod = cod => tipoFam((C.mapa[cod] || {}).fam);
  const abaDoCod = cod => abaDoTipo(tipoCod(cod));
  /** pode lançar o código? E04 vale com a higienização ou com Entradas (devolução) */
  const podeMov = c => c === 'E04' ? pode('higienizar') || pode('devolucao') : pode(MOVS[c][2]);
  const rotMov = c => c + ' · ' + (MOVS[c] ? MOVS[c][0] : '');
  /** código de linhas antigas (sem "Cód. mov."), deduzido pelo tipo — mesma regra do Code.gs */
  function codMovDe(m) {
    const c = String(m['Cód. mov.'] || '').trim().toUpperCase();
    if (MOVS[c]) return c;
    const tp = m['Tipo'];
    if (tp === 'Entrada') return /saldo inicial|carga inicial/i.test(String(m['Fornecedor'] || '') + ' ' + String(m['Justificativa'] || '')) ? 'E05' : (String(m['NF'] || '').trim() ? 'E01' : 'E02');
    if (tp === 'Saída') return ehEntregaEPI(m['Família']) ? 'S02' : 'S01';
    if (tp === 'Devolução') return String(m['Local'] || '').trim().toUpperCase() === 'HIGIENIZACAO' ? 'E04' : 'E03';
    return { 'Ajuste +': 'A01', 'Ajuste -': 'A02', 'Transferência': 'T01', 'Descarte': 'D01', 'Devolução p/ descarte': 'D02', 'Entrega histórica': 'H01',
      'Estorno': 'X01', 'Empréstimo': 'F01', 'Retorno de empréstimo': 'F02', 'Baixa de empréstimo': 'F03' }[tp] || '';
  }
  const MOTIVOS_EPI = ['Kit de admissão', 'Troca por desgaste', 'Perda', 'Dano', 'Outro'];
  const DESTINO_EPI = 'Uso individual (EPI)';
  function ehEPI(fam) { return tipoFam(fam) === 'EPI'; }
  /** EPI ou acessório de EPI: os dois saem pela tela Entrega de EPI (acessório sem CA) */
  function ehEntregaEPI(fam) { const t = tipoFam(fam); return t === 'EPI' || t === 'Acessório de EPI'; }
  // tipos de EPI com kit de rodízio no início (não contam como durabilidade nos 30 primeiros dias)
  const RODIZIO = /macac|jaqueta/i;

  function toast(msg, tipo) {
    const d = document.createElement('div');
    d.className = 'msg ' + (tipo || 'ok');
    d.textContent = msg;
    $('#toast').appendChild(d);
    setTimeout(() => d.remove(), tipo === 'erro' ? 7000 : 4000);
  }

  function tipoClasse(t) {
    return { 'Entrada': 't-entrada', 'Saída': 't-saida', 'Devolução': 't-devolucao', 'Ajuste +': 't-ajuste', 'Ajuste -': 't-ajuste', 'Transferência': 't-transf',
      'Descarte': 't-ajuste', 'Devolução p/ descarte': 't-devolucao', 'Entrega histórica': 't-saida', 'Estorno': 't-ajuste',
      'Empréstimo': 't-transf', 'Retorno de empréstimo': 't-entrada', 'Baixa de empréstimo': 't-ajuste' }[t] || '';
  }
  function seloSit(s) {
    const cls = { 'OK': 'ok', 'Repor': 'repor', 'Abaixo do mínimo': 'minimo', 'Zerado': 'zerado', 'Acima do máximo': 'maximo', 'Inativo': 'inativo', 'Parado': 'parado', 'Vencido': 'vencido', 'Vencendo': 'repor' }[s] || '';
    return '<span class="selo ' + cls + '">' + esc(s) + '</span>';
  }

  // ------------------------------------------------------------------ comunicação
  const token = () => localStorage.getItem(CHAVE_TOKEN) || '';
  // para os módulos à parte (largura das colunas): chamada à API com a sessão do usuário
  window.almoxApi = (acao, dados) => chamar(acao, dados);
  window.almoxDemo = !!DEMO;

  async function chamar(acao, dados) {
    try {
      if (DEMO) return window.ALMOX_DEMO.post(acao, dados, token());
      if (!API_URL) return { ok: false, erro: 'O ambiente de testes não está configurado: falta o apiUrlTeste em config.js.' };
      const r = await fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ acao, token: token(), dados }) });
      return await r.json();
    } catch (e) {
      return { ok: false, erro: 'Falha de comunicação com o servidor: ' + e.message };
    }
  }

  async function enviar(acao, dados) {
    const r = await chamar(acao, dados);
    if (r.sessao) { localStorage.removeItem(CHAVE_TOKEN); mostrarLogin(r.erro); }
    if (r.trocarSenha) trocarSenha(true);
    return r;
  }

  async function carregar() {
    if (!token()) { mostrarLogin(); return; }
    $('#carregando').classList.remove('oculto');
    $('#carregando').textContent = 'Carregando dados do almoxarifado…';
    const [r] = await Promise.all([enviar('dados', {}), carregarConj()]);
    if (!r.ok) { if (r.trocarSenha) $('#carregando').classList.add('oculto'); else if (!r.sessao) $('#carregando').innerHTML = 'Não foi possível carregar os dados.<br><span class="nota">' + esc(r.erro) + '</span>'; return; }
    DB = r;
    calcular();
    $('#carregando').classList.add('oculto');
    $('#login').classList.add('oculto');
    $('#app').classList.remove('oculto');
    montarNav();
    renderTudo();
    if (C.eu.trocarSenha) trocarSenha(true);
  }

  function mostrarLogin(msg) {
    DB = null; C = null;
    $('#app').classList.add('oculto');
    $('#carregando').classList.add('oculto');
    $('#usuarioTopo').innerHTML = '';
    $('#btnInicio').classList.add('oculto');
    $('#btnMenu').classList.add('oculto'); $('#btnIrPara').classList.add('oculto'); $('#migalhas').textContent = 'Controle de estoque · Almoxarifado';
    $('#atualizadoEm').textContent = '';
    const el = $('#login');
    el.classList.remove('oculto');
    if (TESTE && !CFG.nuvem && !CFG.apiUrlTeste && !msg) msg = 'O ambiente de testes ainda não está configurado: falta o apiUrlTeste em config.js.';
    el.innerHTML = '<div class="login-caixa"><h2 class="secao">Entrar</h2>' +
      (msg ? '<p class="msg erro" style="box-shadow:none">' + esc(msg) + '</p>' : '') +
      '<div class="campo"><label for="lgUser">Usuário</label><input type="text" id="lgUser" autocomplete="username" autocapitalize="none"></div>' +
      '<div class="campo" style="margin-top:12px"><label for="lgPass">Senha</label><input type="password" id="lgPass" autocomplete="current-password"></div>' +
      '<button class="btn prim" type="button" id="lgOk" style="width:100%;margin-top:18px">Entrar</button>' +
      '<p class="nota" style="margin-top:14px">Esqueceu a senha? Peça ao administrador do almoxarifado para redefinir.</p>' +
      (CFG.apiUrlTeste ? '<p class="nota" style="margin-top:8px">' + (TESTE ? '<strong>Ambiente de testes.</strong> <a href="' + location.pathname + '">Ir para a base real</a>' : '<a href="' + location.pathname + '?teste">Entrar no ambiente de testes</a> (lançamentos não afetam a base real)') + '</p>' : '') +
      (DEMO ? '<div class="demo-users"><strong>Demonstração</strong> · usuários de teste (senha <code>tpc123</code>):<br>' +
        [['admin', 'Administrador'], ['almox', 'Entrada e saída'], ['inventario', 'Inventário'], ['aprovador', 'Aprovador'], ['solicitante', 'Solicitante'], ['consulta', 'Consulta'], ['contador', 'Contador']].map(u => '<button type="button" class="btn peq" data-demo="' + u[0] + '">' + u[0] + ' · ' + u[1] + '</button>').join(' ') + '</div>' : '') +
      '</div>';
    const ok = async () => {
      const b = $('#lgOk'); b.disabled = true; b.textContent = 'Entrando…';
      const r = await chamar('login', { usuario: $('#lgUser').value.trim(), senha: $('#lgPass').value });
      b.disabled = false; b.textContent = 'Entrar';
      if (!r.ok) { toast(r.erro || 'Não foi possível entrar.', 'erro'); return; }
      localStorage.setItem(CHAVE_TOKEN, r.token);
      { const h = decodeURIComponent((location.hash || '').slice(1)).split('/'); UI.aba = RENDER[h[0]] ? h[0] : 'inicio'; if (h[1] && SUBROTA[h[0]]) SUBROTA[h[0]][1](h[1]); }
      if (window.almoxColunasRecarregar) window.almoxColunasRecarregar();
      carregar();
    };
    $('#lgOk').onclick = ok;
    $('#lgPass').onkeydown = e => { if (e.key === 'Enter') ok(); };
    $('#lgUser').onkeydown = e => { if (e.key === 'Enter') $('#lgPass').focus(); };
    $$('[data-demo]', el).forEach(b => b.onclick = () => { $('#lgUser').value = b.dataset.demo; $('#lgPass').value = 'tpc123'; ok(); });
    setTimeout(() => $('#lgUser').focus(), 50);
  }

  function trocarSenha(obrigatorio) {
    abrirModal(obrigatorio ? 'Crie sua senha' : 'Trocar senha',
      (obrigatorio ? '<p class="nota">Você entrou com uma senha provisória. Crie uma senha pessoal para continuar.</p>' : '') +
      '<div class="campo"><label>Senha atual' + (obrigatorio ? ' (provisória)' : '') + '</label><input type="password" id="tsAtual" autocomplete="current-password"></div>' +
      '<div class="campo" style="margin-top:10px"><label>Nova senha (mín. 6 caracteres)</label><input type="password" id="tsNova" autocomplete="new-password"></div>' +
      '<div class="campo" style="margin-top:10px"><label>Repita a nova senha</label><input type="password" id="tsNova2" autocomplete="new-password"></div>' +
      '<div class="rodape-form">' + (obrigatorio ? '<button class="btn" type="button" id="tsSair">Sair</button>' : '<button class="btn" type="button" id="tsCanc">Cancelar</button>') +
      '<button class="btn prim" type="button" id="tsOk">Salvar senha</button></div>', 'peq', obrigatorio);
    if ($('#tsCanc')) $('#tsCanc').onclick = fecharModal;
    if ($('#tsSair')) $('#tsSair').onclick = () => { fecharModal(); sair(); };
    $('#tsOk').onclick = async e => {
      const a = $('#tsAtual').value, n = $('#tsNova').value;
      if (n.length < 6) { toast('A nova senha precisa ter pelo menos 6 caracteres.', 'erro'); return; }
      if (n !== $('#tsNova2').value) { toast('As senhas não conferem.', 'erro'); return; }
      e.target.disabled = true;
      const r = await chamar('trocarSenha', { atual: a, nova: n });
      e.target.disabled = false;
      if (!r.ok) { toast(r.erro, 'erro'); return; }
      fecharModal(); toast('Senha alterada.');
      if (obrigatorio) carregar();
    };
    setTimeout(() => $('#tsAtual').focus(), 50);
  }

  async function sair() {
    await chamar('sair', {});
    localStorage.removeItem(CHAVE_TOKEN);
    mostrarLogin();
  }

  async function gravar(acao, dados, botao, msgOk) {
    if (botao) { botao.disabled = true; botao.dataset.t = botao.textContent; botao.textContent = 'Gravando…'; }
    let r = await enviar(acao, dados);
    // avisos de armazenagem (capacidade / estratégia em "Avisar"): confirma e reenvia
    if (!r.ok && r.avisosArmz && await confirmarAvisosArmz(r.avisosArmz)) r = await enviar(acao, Object.assign({}, dados, { confirmarArmz: true }));
    else if (!r.ok && r.avisosArmz) r = { ok: false, sessao: true };
    if (botao) { botao.disabled = false; botao.textContent = botao.dataset.t; }
    if (!r.ok) { if (!r.sessao && !r.trocarSenha) toast(r.erro || 'Erro ao gravar.', 'erro'); return null; }
    toast(typeof msgOk === 'function' ? msgOk(r) : msgOk);
    if (r.semMedida && r.semMedida.length) setTimeout(() => toast('Capacidade não conferida para ' + r.semMedida.length + ' item(ns) sem peso ou medidas: ' + r.semMedida.slice(0, 5).join(', ') + (r.semMedida.length > 5 ? '…' : '') + '.', 'erro'), 3500);
    await recarregar();
    return r;
  }

  /** exclusão de cadastro (endereços, depósitos…): pede confirmação, mostra a lista de impedimentos se houver */
  async function excluirCad(pergunta, acao, dados, botao, msgOk) {
    if (!confirmar(pergunta)) return null;
    if (botao) { botao.disabled = true; botao.dataset.t = botao.textContent; botao.textContent = 'Excluindo…'; }
    const r = await enviar(acao, dados);
    if (botao) { botao.disabled = false; botao.textContent = botao.dataset.t; }
    if (!r.ok) {
      if (r.erros && r.erros.length > 1) abrirModal('Não foi possível excluir', '<p>' + esc(r.erro) + '</p><ul class="nota" style="margin:0 0 10px 18px;line-height:1.7">' + r.erros.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul><div class="rodape-form"><button class="btn prim" type="button" id="exFechar">Fechar</button></div>', 'peq'), $('#exFechar').onclick = fecharModal;
      else if (!r.sessao) toast((r.erros && r.erros[0]) || r.erro || 'Erro ao excluir.', 'erro');
      return null;
    }
    toast(msgOk); UI.edit = null; await recarregar(); return r;
  }
  /** janela "Avisos de armazenagem": resolve true para lançar mesmo assim */
  function confirmarAvisosArmz(avisos) {
    return new Promise(ok => {
      abrirModal('Confira antes de lançar', '<ul class="lista-erros">' + avisos.map(a => '<li>' + esc(a) + '</li>').join('') + '</ul>' +
        '<p class="nota">Se lançar mesmo assim, o aviso fica registrado na observação da movimentação.</p>' +
        '<div class="rodape-form"><button class="btn" type="button" id="azVoltar">Voltar e corrigir</button><button class="btn prim" type="button" id="azLancar">Lançar mesmo assim</button></div>', 'peq', true);
      const fim = v => { fecharModal(); ok(v); };
      $('#azVoltar').onclick = () => fim(false);
      $('#azLancar').onclick = () => fim(true);
    });
  }

  async function recarregar() {
    const [r] = await Promise.all([enviar('dados', {}), carregarConj()]);
    if (r.ok) { DB = r; calcular(); montarNav(); renderTudo(); }
  }

  // ------------------------------------------------------------------ cálculos
  function calcular() {
    const cfg = DB.config || {};
    const diasParado = num(cfg['Dias sem saída para item parado']) || 90;
    const janela = num(cfg['Janela do consumo médio (dias)']) || 90;
    const alertaVal = num(cfg['Alerta de validade (dias)']) || 30;
    const alertaCA = num(cfg['CA de EPI: avisar vencimento com antecedência (dias)']) || 30;
    const alertaTroca = num(cfg['Troca de EPI: avisar com antecedência (dias)']) || 15;
    const alertaInsp = cfg['Inspeção / calibração: avisar com antecedência (dias)'] === '' || cfg['Inspeção / calibração: avisar com antecedência (dias)'] == null ? 30 : num(cfg['Inspeção / calibração: avisar com antecedência (dias)']);
    const prazoPad = num(cfg['Prazo de reposição padrão (dias)']) || 15;
    const hoje = hojeStr();
    const iniJanela = somaDias(hoje, -janela);

    // listas sempre em ordem alfabética (o que é cadastrado depois entra no lugar certo)
    const ordTxt = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' });
    MAPA_FAM = {}; (DB.familias || []).forEach(f => { MAPA_FAM[String(f['Família'] || '').trim().toLowerCase()] = String(f['Tipo'] || '').trim(); });
    const familias = (DB.familias || []).map(f => ({ nome: f['Família'], prefixo: f['Prefixo'], ativo: sim(f['Ativo']), tipo: tipoFam(f['Família']), chkPadrao: String(f['Checklist padrão'] || '').trim() })).sort((a, b) => ordTxt(a.nome, b.nome));
    const pessoas = (DB.pessoas || []).map(p => ({ nome: p['Nome'], matricula: p['Matrícula'], funcao: p['Função'], ativo: sim(p['Ativo']) })).sort((a, b) => ordTxt(a.nome, b.nome));
    // centros de custo (antigos destinos): código fixo, nome atual
    const destinos = (DB.destinos || []).map(d => ({ cod: String(d['Código'] || d['Destino']), nome: d['Destino'], tipo: d['Tipo'], ativo: sim(d['Ativo']) }))
      .sort((a, b) => a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }));
    const mapaCC = {}; destinos.forEach(d => { mapaCC[d.cod] = d; mapaCC['n:' + norm(d.nome)] = d; });
    const ccDe = v => mapaCC[String(v || '').trim()] || mapaCC['n:' + norm(v)] || null;
    const mats = (DB.materiais || []).map(m => ({
      cod: String(m['Código']), desc: m['Descrição'], fam: m['Família'], un: m['Unidade'], local: '', // local = 1º endereço fixo da estratégia (preenchido abaixo)

      min: num(m['Estoque mínimo']), max: num(m['Estoque máximo']),
      prazoProprio: m['Prazo de reposição (dias)'] === '' || m['Prazo de reposição (dias)'] == null ? null : num(m['Prazo de reposição (dias)']),
      val: sim(m['Controla validade']), ativo: sim(m['Ativo']), obs: m['Observação'],
      caPadrao: String(m['CA padrão'] || '').trim(), epi: ehEPI(m['Família']), ent: ehEntregaEPI(m['Família']), acess: tipoFam(m['Família']) === 'Acessório de EPI',
      uc: num(m['Último custo']), ucData: dataStr(m['Data do último custo']), ucOrigem: m['Origem do custo'] || '',
      ctl: ['Calibração', 'Inspeção', 'Teste'].includes(m['Controle periódico']) ? m['Controle periódico'] : '', per: num(m['Periodicidade (dias)']),
      quimico: sim(m['Produto químico']), fdsObrig: sim(m['Produto químico']) && sim(m['FDS obrigatória']), chk: String(m['Checklist digital'] || '').trim(),
      alt: num(m['Altura (m)']), larg: num(m['Largura (m)']), prof: num(m['Profundidade (m)']), vol: num(m['Volume (m³)']), peso: num(m['Peso (kg)']),
      ctlSaida: String(m['Controle de saída'] || '').trim().toUpperCase(),
      volta: sim(m['Higienizável']) ? String(m['Volta como'] || '').trim().toUpperCase() || String(m['Código']) : '', // higienizável: código com que o usado volta
      saldo: 0, cm: 0, ultMov: '', ultSaida: '', primeira: '', consJan: 0, lotes: [], locs: {}
    }));
    const mapa = {}; mats.forEach(m => { mapa[m.cod] = m; });
    const SINAL = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0, 'Descarte': -1, 'Empréstimo': -1, 'Retorno de empréstimo': 1 };
    const locais = (DB.locais || []).map(l => ({ cod: String(l['Código']).trim().toUpperCase(), desc: l['Descrição'] || '', area: String(l['Área'] || '').trim().toUpperCase(), ativo: sim(l['Ativo']),
      prat: l['Prateleira'] === '' || l['Prateleira'] == null ? '' : num(l['Prateleira']), nivel: l['Nível'] === '' || l['Nível'] == null ? '' : num(l['Nível']), tipoLoc: l['Tipo'] || 'Armazenagem',
      partes: [1, 2, 3, 4].map(i => String(l['Posição ' + i] == null ? '' : l['Posição ' + i]).trim()).filter(Boolean),
      aArm: String(l['Área de armazenamento'] || '').trim().toUpperCase(), tipoPos: String(l['Tipo de posição'] || '').trim().toUpperCase(),
      blEnt: sim(l['Bloqueio de entrada']), blSai: sim(l['Bloqueio de saída']), motBloq: String(l['Motivo do bloqueio'] || '').trim() }))
      .sort((a, b) => a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }));
    const mapaLoc = {}; locais.forEach(l => { mapaLoc[l.cod] = l; });

    const movs = (DB.movimentacoes || []).map(m => ({
      id: m['ID'], reg: m['Registrado em'], data: dataStr(m['Data']),
      tipo: m['Tipo'], cod: String(m['Código']), desc: m['Material'], fam: m['Família'], q: num(m['Quantidade']), un: m['Unidade'],
      vu: num(m['Valor unitário']), vt: num(m['Valor total']), resp: m['Responsável'], pessoa: m['Entregue a / Devolvido por'],
      cc: String(m['Centro de custo'] || '').trim() || ((ccDe(m['Destino']) || {}).cod || ''),
      dest: (mapaCC[String(m['Centro de custo'] || '').trim()] || {}).nome || m['Destino'] || '', nf: m['NF'], forn: m['Fornecedor'], fds: String(m['FDS'] || '').trim(), req: m['Requisição / Pedido'], lote: m['Lote'], validade: dataStr(m['Validade']),
      just: m['Justificativa'], obs: m['Observação'], status: m['Status'] || 'Ativo', inv: m['Inventário'],
      loc: String(m['Local'] || '').trim().toUpperCase() || '(sem local)', locDest: String(m['Local destino'] || '').trim().toUpperCase(),
      ca: String(m['CA'] || '').trim(), motivo: m['Motivo'] || '', aceite: String(m['Aceite'] || '').trim(),
      entL: dataStr(m['Entrada do lote']), loteD: String(m['Lote destino'] || '').trim(), valD: dataStr(m['Validade destino']),
      mov: codMovDe(m), doc: String(m['Documento'] || '').trim(), docOrig: String(m['Doc. origem'] || '').trim(), prevista: dataStr(m['Devolução prevista']), pat: String(m['Patrimônio'] || '').trim().toUpperCase(), frente: String(m['Frente'] || '').trim(),
      sinal: SINAL[m['Tipo']] || 0
    }));
    movs.forEach(m => { m.movNome = MOVS[m.mov] ? MOVS[m.mov][0] : m.tipo; if (!m.doc) m.doc = m.id; });
    movs.forEach(m => { m.ativo = m.status !== 'Estornado'; });
    // saldo de abertura (movimentações antigas arquivadas na planilha)
    const r3 = n => Math.round(n * 1000) / 1000;
    let dataBase = '';
    (DB.saldoBase || []).forEach(b => {
      const it = mapa[String(b['Código'])]; if (!it) return;
      dataBase = dataStr(b['Data base']) || dataBase;
      if (num(b['Custo médio'])) it.cm = num(b['Custo médio']);
      const q = num(b['Saldo']);
      if (q) { const l = String(b['Local'] || '').trim().toUpperCase() || '(sem local)'; it.saldo = r3(it.saldo + q); it.locs[l] = r3((it.locs[l] || 0) + q); it.base = r3((it.base || 0) + q);
        lotesAdd(it, l, String(b['Lote'] || '').trim(), dataStr(b['Validade']), dataStr(b['Entrada do lote']) || dataStr(b['Data base']), q); }
      const u = dataStr(b['Última movimentação']); if (u > it.ultMov) it.ultMov = u;
    });
    const ordem = movs.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));

    ordem.forEach(m => {
      if (!m.ativo) return;
      const it = mapa[m.cod]; if (!it) return;
      if (m.tipo === 'Entrada') {
        const base = Math.max(it.saldo, 0);
        if (base + m.q > 0) it.cm = (base * it.cm + m.q * m.vu) / (base + m.q);
        if (!it.primeira || m.data < it.primeira) it.primeira = m.data;
      }
      // saldo por lote (igual ao lotes_ do Code.gs): entrada cria o lote; saída tira do lote gravado ou do que vence primeiro / entrou antes
      if (m.sinal > 0) lotesAdd(it, m.loc, String(m.lote || '').trim(), m.validade, m.entL || m.data, m.q);
      else if (m.sinal < 0 || m.tipo === 'Transferência') {
        const partes = lotesTirar(it, m.loc, m.q, m.entL ? { lote: String(m.lote || '').trim(), val: m.validade, ent: m.entL } : null, { forcar: true }).partes;
        if (m.tipo === 'Transferência') partes.forEach(p => lotesAdd(it, m.locDest, m.mov === 'T02' ? m.loteD : p.lote, m.mov === 'T02' ? m.valD : p.val, p.ent, p.q));
      }
      it.saldo = Math.round((it.saldo + m.sinal * m.q) * 1000) / 1000;
      if (m.tipo === 'Transferência') {
        it.locs[m.loc] = Math.round(((it.locs[m.loc] || 0) - m.q) * 1000) / 1000;
        it.locs[m.locDest] = Math.round(((it.locs[m.locDest] || 0) + m.q) * 1000) / 1000;
      } else {
        it.locs[m.loc] = Math.round(((it.locs[m.loc] || 0) + m.sinal * m.q) * 1000) / 1000;
      }
      if (m.data > it.ultMov) it.ultMov = m.data;
      if ((m.tipo === 'Saída' || m.tipo === 'Entrega histórica') && m.data > it.ultSaida) it.ultSaida = m.data;
      if (m.data >= iniJanela) it.consJan += consumoMov(m) * m.q;
    });

    // valorização: último custo do cadastro → custo médio das entradas → preço de referência do CA
    const precoCA = {}; (DB.cas || []).forEach(c => { precoCA[String(c['CA']).trim()] = num(c['Preço de referência']); });
    mats.forEach(it => {
      it.cmMedio = it.cm;
      it.cm = it.uc > 0 ? it.uc : (it.cmMedio > 0 ? it.cmMedio : (precoCA[it.caPadrao] || 0));
      it.baseCusto = it.uc > 0 ? 'último custo' : (it.cmMedio > 0 ? 'custo médio' : (precoCA[it.caPadrao] ? 'preço de referência do CA' : 'sem custo'));
    });
    const lotesAlerta = [];
    mats.forEach(it => {
      it.consDia = Math.max(it.consJan, 0) / janela;
      it.prazo = it.prazoProprio != null ? it.prazoProprio : prazoPad;
      it.ponto = (it.min || it.consDia) ? Math.max(it.min, Math.round(it.min + it.consDia * it.prazo)) : 0;
      it.cobertura = it.consDia > 0 ? it.saldo / it.consDia : null;
      it.valor = Math.max(it.saldo - (it.volta === it.cod ? LOC_USADO.reduce((a, l) => a + Math.max(it.locs[l] || 0, 0), 0) : 0), 0) * it.cm;
      const ref = it.ultSaida || it.primeira;
      it.diasSemSaida = ref ? dias(ref, hoje) : null;
      it.parado = it.ativo && it.saldo > 0 && it.diasSemSaida != null && it.diasSemSaida > diasParado;
      if (!it.ativo) it.sit = 'Inativo';
      else if (it.saldo <= 0) it.sit = 'Zerado';
      else if (it.min > 0 && it.saldo < it.min) it.sit = 'Abaixo do mínimo';
      else if (it.ponto > 0 && it.saldo <= it.ponto) it.sit = 'Repor';
      else if (it.max > 0 && it.saldo > it.max) it.sit = 'Acima do máximo';
      else it.sit = 'OK';
      const alvo = it.max > 0 ? it.max : Math.max(it.ponto * 2, it.min * 2);
      it.sugestao = ['Zerado', 'Abaixo do mínimo', 'Repor'].includes(it.sit) ? Math.max(Math.ceil(alvo - Math.max(it.saldo, 0)), 0) : 0;
      // lotesTodos: todos os lotes com saldo (endereço, lote, validade, entrada); lotes: só os com validade (alertas e etiquetas)
      it.lotesTodos = [].concat(...Object.keys(it.lotesLoc || {}).map(loc => it.lotesLoc[loc].filter(l => Math.abs(l.q) > 1e-9).map(l => Object.assign({ loc }, l)))).sort((a, b) => a.loc.localeCompare(b.loc) || ordemLotes(a, b));
      it.lotes = it.val ? it.lotesTodos.filter(l => l.val && l.q > 0.0001).map(l => ({ lote: l.lote, validade: l.val, q: l.q, local: l.loc, ent: l.ent })) : [];
      Object.keys(it.locs).forEach(k => { if (Math.abs(it.locs[k]) < 1e-9) delete it.locs[k]; });
      it.locsTxt = Object.keys(it.locs).sort().map(k => k + ': ' + qtd(it.locs[k])).join(' · ');
      it.lotes.forEach(l => {
        const d = dias(hoje, l.validade);
        if (d <= alertaVal) lotesAlerta.push({ it, lote: l.lote, validade: l.validade, q: l.q, dias: d, sit: d < 0 ? 'Vencido' : 'Vencendo' });
      });
    });
    lotesAlerta.sort((a, b) => a.validade.localeCompare(b.validade));
    // tarefas de estoque: o que está reservado (disponível = saldo − reservado − em recebimento), igual ao reservarTarefas_ do Code.gs
    const tarefas = (DB.tarefas || []).map(t => ({
      num: t['Nº'], criada: t['Criada em'], criadaPor: t['Criada por'] || '', rq: t['Requisição'] || '', mov: t['Movimento'] || 'S01', cod: t['Código'],
      desc: t['Material'] || (mapa[t['Código']] || {}).desc || '', un: t['Unidade'] || (mapa[t['Código']] || {}).un || '', loc: String(t['Local'] || '').trim().toUpperCase(),
      lote: String(t['Lote'] || ''), val: dataStr(t['Validade']), ent: dataStr(t['Entrada do lote']), q: num(t['Quantidade']), pessoa: t['Retirar por'] || '',
      destCod: t['Destino'] || '', dest: (ccDe(t['Destino']) || { nome: t['Destino'] }).nome, status: t['Status'] || '', resp: t['Responsável'] || '', pegou: t['Pegou em'] || '',
      confEm: t['Confirmada em'] || '', confPor: t['Confirmada por'] || '', qc: t['Qtd confirmada'] === '' || t['Qtd confirmada'] == null ? null : num(t['Qtd confirmada']),
      motivo: t['Motivo da diferença'] || '', doc: t['Documento'] || '', obs: t['Observação'] || '', cancEm: t['Cancelada em'] || '', cancPor: t['Cancelada por'] || '',
      motCanc: t['Motivo do cancelamento'] || '', aberta: TAR_ABERTA.includes(t['Status']),
      ca: String(t['CA'] || ''), para: String(t['Local destino'] || '').trim().toUpperCase(), dados: (() => { try { return JSON.parse(t['Dados'] || '{}') || {}; } catch (e) { return {}; } })(),
      // separado para a requisição e ainda em PRONTOS (igual ao prontoDe_ do Code.gs)
      pronto: t['Status'] === 'Concluída' && (t['Movimento'] || 'S01') === 'S01' && String(t['Local destino'] || '').trim().toUpperCase() === 'PRONTOS' ? Math.max(r3(num(t['Qtd confirmada']) - num(t['Qtd entregue']) - num(t['Qtd devolvida'])), 0) : 0
    })).sort((a, b) => String(a.num).localeCompare(String(b.num)));
    mats.forEach(it => { it.res = 0; it.receb = r3((it.locs || {}).RECEBIMENTO || 0); it.resLocs = {}; it.locsDisp = it.locs; it.lotesLocDisp = it.lotesLoc || {}; it.disp = r3(it.saldo - it.receb); });
    tarefas.filter(t => t.aberta && t.q > 0).concat(tarefas.filter(t => t.pronto > 0).map(t => Object.assign({}, t, { loc: 'PRONTOS', q: t.pronto }))).forEach(t => {
      const it = mapa[t.cod]; if (!it) return;
      if (it.locsDisp === it.locs) { it.locsDisp = Object.assign({}, it.locs); it.lotesLocDisp = JSON.parse(JSON.stringify(it.lotesLoc || {})); }
      if (t.loc !== 'RECEBIMENTO') it.res = r3(it.res + t.q); it.resLocs[t.loc] = r3((it.resLocs[t.loc] || 0) + t.q);
      it.locsDisp[t.loc] = r3((it.locsDisp[t.loc] || 0) - t.q); it.disp = r3(it.saldo - it.res - it.receb);
      lotesTirar({ lotesLoc: it.lotesLocDisp }, t.loc, t.q, t.ent ? { lote: t.lote, val: t.val, ent: t.ent } : null, {});
    });


    const invs = (DB.inventarios || []).map(i => ({
      id: i['ID'], data: dataStr(i['Data']), resp: i['Responsável'], fam: i['Família'],
      contados: num(i['Itens contados']), diverg: num(i['Itens com divergência']), acur: num(i['Acuracidade (%)']),
      valor: num(i['Valor ajustado']), obs: i['Observação'], locais: i['Locais'] || '',
      status: i['Status'] || 'Concluído', tipo: i['Tipo'] || 'Geral', materiais: String(i['Materiais'] || '').split(',').map(x => x.trim()).filter(Boolean),
      c1: i['Contagem 1 por'] || '', c2: i['Contagem 2 por'] || '', decPor: i['Decidido por'] || '', decEm: i['Decidido em'] || '', motivo: i['Motivo da decisão'] || ''
    })).sort((a, b) => b.data.localeCompare(a.data) || String(b.id).localeCompare(String(a.id)));
    const invItens = (DB.inventarioItens || []);
    const INV_ABERTO = ['Em contagem', 'Recontagem', 'Ajuste de diferenças', 'Aguardando aprovação'];
    const invAbertos = invs.filter(i => INV_ABERTO.includes(i.status));
    // curva ABC (valor consumido em 12 meses) e próxima contagem do inventário rotativo
    const ini12 = somaDias(hoje, -365);
    const valor12 = {}; movs.forEach(m => { if (m.ativo && m.data >= ini12) valor12[m.cod] = (valor12[m.cod] || 0) + consumoMov(m) * m.vt; });
    const freq = String(cfg['Inventário rotativo: dias entre contagens A/B/C'] || '30/90/180').split('/').map(x => num(x) || 0);
    const ultCont = {};
    const invOk = {}; invs.forEach(i => { if (i.status === 'Concluído') invOk[i.id] = i.data; });
    invItens.forEach(x => { const d = invOk[x['Inventário']]; if (d && (!ultCont[x['Código']] || d > ultCont[x['Código']])) ultCont[x['Código']] = d; });
    const ordABC = mats.filter(m => m.ativo).map(m => ({ cod: m.cod, v: Math.max(valor12[m.cod] || 0, 0) })).sort((a, b) => b.v - a.v);
    const totABC = ordABC.reduce((s, x) => s + x.v, 0);
    let acum = 0;
    const abc = {};
    ordABC.forEach(x => {
      const ant = acum; acum += x.v;
      const cl = x.v > 0 && totABC > 0 ? (ant / totABC < 0.8 ? 'A' : ant / totABC < 0.95 ? 'B' : 'C') : 'C';
      const dias = freq['ABC'.indexOf(cl)] || 180, ult = ultCont[x.cod] || '';
      const prox = ult ? somaDias(ult, dias) : '';
      abc[x.cod] = { classe: cl, valor: x.v, ult, prox, vencido: !ult || prox <= hoje };
    });
    const areas = (DB.areas || []).map(a => ({ cod: String(a['Área']).trim().toUpperCase(), desc: a['Descrição'] || '', tipo: a['Tipo'] || 'Armazenagem', ativo: sim(a['Ativo']),
      est: String(a['Estrutura'] || '').split('|').map(x => { const p = x.split(':'); return { nome: String(p[0] || '').trim(), dig: parseInt(p[1], 10) || 0 }; }).filter(x => x.nome && x.dig) }))
      .sort((a, b) => a.cod.localeCompare(b.cod));
    // o tipo do endereço é sempre o da área
    locais.forEach(l => { const ar = areas.find(x => x.cod === l.area); if (ar) l.tipoLoc = ar.tipo; });
    // armazenagem: tipos de posição (medidas e peso máximo) e áreas de armazenamento (subdivisão do tipo de depósito)
    const tiposPos = (DB.tiposPosicao || []).map(t => ({ cod: String(t['Tipo'] || '').trim().toUpperCase(), desc: t['Descrição'] || '', alt: num(t['Altura (m)']), larg: num(t['Largura (m)']), prof: num(t['Profundidade (m)']),
      vol: num(t['Volume (m³)']), pesoMax: num(t['Peso máximo (kg)']), ativo: sim(t['Ativo']), em: t['Alterado em'] || '', por: t['Alterado por'] || '' })).filter(t => t.cod).sort((a, b) => ordTxt(a.cod, b.cod));
    const mapaTP = {}; tiposPos.forEach(t => { mapaTP[t.cod] = t; });
    const areasArm = (DB.areasArm || []).map(a => ({ cod: String(a['Área'] || '').trim().toUpperCase(), desc: a['Descrição'] || '', dep: String(a['Tipo de depósito'] || '').trim().toUpperCase(), ativo: sim(a['Ativo']),
      em: a['Alterado em'] || '', por: a['Alterado por'] || '' })).filter(a => a.cod).sort((a, b) => ordTxt(a.cod, b.cod));
    const mapaAA = {}; areasArm.forEach(a => { mapaAA[a.cod] = a; });
    // estratégia de armazenagem por material (linhas em sequência)
    const estrat = {};
    (DB.estrategias || []).map(x => ({ cod: String(x['Código'] || '').trim().toUpperCase(), seq: num(x['Seq.']), tipoDeposito: String(x['Tipo de depósito'] || '').trim().toUpperCase(),
      areaArm: String(x['Área de armazenamento'] || '').trim().toUpperCase(), areaFixa: sim(x['Área fixa']), tipoPos: String(x['Tipo de posição'] || '').trim().toUpperCase(), tipoFixo: sim(x['Tipo fixo']),
      nMax: x['Nº máx. de endereços'] === '' || x['Nº máx. de endereços'] == null ? '' : num(x['Nº máx. de endereços']), nMaxFixo: sim(x['Nº máx. fixo']),
      qtdMax: x['Quantidade máxima'] === '' || x['Quantidade máxima'] == null ? '' : num(x['Quantidade máxima']), limite: x['Limite ao juntar (%)'] === '' || x['Limite ao juntar (%)'] == null ? '' : num(x['Limite ao juntar (%)']),
      vazia: sim(x['Sempre posição vazia']), ignorar: sim(x['Ignorar na entrada']), fixo: String(x['Endereço fixo'] || '').trim().toUpperCase() }))
      .sort((a, b) => a.seq - b.seq).forEach(x => { (estrat[x.cod] = estrat[x.cod] || []).push(x); });
    // o endereço fixo da estratégia faz o papel do antigo local padrão
    mats.forEach(m => { m.fixos = (estrat[m.cod] || []).filter(x => x.fixo && !x.ignorar).map(x => x.fixo); m.local = m.fixos[0] || ''; });
    const fechamentos = (DB.fechamentos || []).map(f => ({ comp: String(f['Competência']).replace(/^'/, '').slice(0, 7), ini: dataStr(f['Início']), fim: dataStr(f['Fim']), tipo: f['Tipo'], status: f['Status'],
      em: f['Fechado em'], por: f['Fechado por'], valor: num(f['Valor do estoque']), entradas: num(f['Entradas (R$)']), consumo: num(f['Consumo (R$)']), descarte: num(f['Descarte (R$)']),
      ajustes: num(f['Ajustes de inventário (R$)']), reabEm: f['Reaberto em'] || '', reabPor: f['Reaberto por'] || '', reabJust: f['Justificativa da reabertura'] || '' }))
      .sort((a, b) => b.comp.localeCompare(a.comp));
    const fimFechado = fechamentos.filter(f => f.status === 'Fechado').reduce((x, f) => f.fim > x ? f.fim : x, '');
    const ccHist = (DB.ccHist || []);

    const usuarios = DB.usuarios || [];
    const cas = (DB.cas || []).map(c => ({ ca: String(c['CA']).trim(), tipo: c['Tipo de EPI'], fab: c['Fabricante'] || '', desc: c['Descrição'] || '',
      validade: dataStr(c['Validade do CA']), preco: num(c['Preço de referência']), base: c['Base do preço'] || '', ativo: sim(c['Ativo']) }))
      .sort((a, b) => String(a.tipo).localeCompare(String(b.tipo)) || a.ca.localeCompare(b.ca, 'pt-BR', { numeric: true }));
    const mapaCA = {}; cas.forEach(c => { mapaCA[c.ca] = c; });
    const destinatarios = (DB.destinatarios || []).map(d => ({ nome: d['Nome'], email: d['E-mail'], imediato: sim(d['Alerta imediato']), resumo: sim(d['Resumo diário']), ativo: sim(d['Ativo']) }));
    // empréstimos de ferramentas em aberto (por documento EM + ferramenta)
    const abertos = {};
    movs.forEach(m => {
      if (!m.ativo || m.mov !== 'F01') return;
      const k = m.doc + '|' + m.cod + '|' + m.pat;
      if (!abertos[k]) abertos[k] = { k, doc: m.doc, cod: m.cod, pat: m.pat, desc: m.desc, un: m.un, pessoa: m.pessoa, frente: m.frente, data: m.data, prevista: m.prevista, loc: m.loc, dest: m.dest, aceite: m.aceite, emprestado: 0, q: 0, voltou: 0, baixado: 0 };
      abertos[k].emprestado += m.q; abertos[k].q += m.q;
    });
    movs.forEach(m => {
      if (!m.ativo || (m.mov !== 'F02' && m.mov !== 'F03')) return;
      const a = abertos[m.docOrig + '|' + m.cod + '|' + m.pat]; if (!a) return;
      a.q = Math.round((a.q - m.q) * 1000) / 1000;
      if (m.mov === 'F02') a.voltou += m.q; else a.baixado += m.q;
    });
    const emprestimos = Object.values(abertos).map(a => Object.assign(a, { atraso: a.q > 1e-9 && a.prevista && a.prevista < hoje ? dias(a.prevista, hoje) : 0 }));
    const solicitacoes = (DB.solicitacoes || []).map(s => {
      let itens = []; try { itens = JSON.parse(s['Itens'] || '[]'); } catch (e) { itens = []; }
      return { num: s['Nº'], criada: s['Criada em'], solicitante: s['Solicitante'], pessoa: s['Retirar por'], dest: (ccDe(s['Destino']) || { nome: s['Destino'] }).nome, destCod: s['Destino'], itens, obs: s['Observação'] || '',
        status: s['Status'], aprovador: s['Aprovador'] || '', decidida: s['Decidida em'] || '', motivo: s['Motivo da decisão'] || '', atendPor: s['Atendida por'] || '', atendEm: s['Atendida em'] || '', doc: s['Documento'] || '',
        frente: s['Frente'] || '', para: s['Frente'] || s['Retirar por'] || '', prazo: String(s['Prazo'] || ''), prioridade: s['Prioridade'] || '', motUrg: s['Motivo da urgência'] || '', etapa: s['Etapa'] || '', pos: s['Posição'] || '',
        separadaEm: s['Separada em'] || '', prontaEm: s['Pronta em'] || '', origem: s['Origem'] || '', completaEm: s['Completa em'] || '', entregas: (() => { try { return JSON.parse(s['Entregas'] || '[]') || []; } catch (e) { return []; } })() };
    }).sort((a, b) => String(b.num).localeCompare(String(a.num)));
    const emAberto = {}; emprestimos.forEach(e => { if (e.q > 1e-9 && e.pat) emAberto[e.pat] = e; });
    const unidades = (DB.ferramentas || []).map(u => {
      const pat = String(u['Patrimônio'] || '').trim().toUpperCase(), e = emAberto[pat];
      const grav = u['Situação'] || 'Disponível';
      return { pat, cod: String(u['Código'] || ''), desc: u['Material'] || (mapa[u['Código']] || {}).desc || '', serie: u['Nº de série'] || '', modelo: u['Marca / modelo'] || '',
        local: String(u['Local'] || '').trim().toUpperCase(), gravada: grav, obs: u['Observação'] || '', motivo: u['Motivo da situação'] || '',
        sit: grav === 'Baixada' ? 'Baixada' : e ? (e.atraso > 0 ? 'Atrasada' : 'Emprestada') : grav, com: e ? (e.frente ? e.frente + ' · resp. ' + e.pessoa : e.pessoa) : '', doc: e ? e.doc : '', prevista: e ? e.prevista : '',
        ultInsp: dataStr(u['Última inspeção']), proxInsp: dataStr(u['Próxima inspeção']), cert: u['Certificado'] || '' };
    }).filter(u => u.pat).sort((a, b) => a.pat.localeCompare(b.pat, 'pt-BR', { numeric: true }));
    const mapaUn = {}; unidades.forEach(u => { mapaUn[u.pat] = u; });
    // calibração / inspeção periódica: situação de cada unidade cujo material tem controle
    unidades.forEach(u => {
      const m = mapa[u.cod]; u.ctl = m && m.ctl && m.per > 0 ? m.ctl : '';
      if (!u.ctl || u.sit === 'Baixada') { u.insp = ''; return; }
      u.diasInsp = u.proxInsp ? dias(hoje, u.proxInsp) : null;
      u.insp = !u.proxInsp ? 'sem' : u.proxInsp < hoje ? 'vencida' : u.diasInsp <= alertaInsp ? 'vence' : 'ok';
    });
    // produtos químicos: FDS ativas e histórico, link público por material
    const fds = (DB.fds || []).map(f => ({ id: f['ID'], cod: f['Código'], forn: String(f['Fornecedor'] || '').trim(), rev: f['Revisão'] || '', dataRev: dataStr(f['Data da revisão']), nome: f['Arquivo'] || '',
      tipo: f['Tipo'] || '', tam: num(f['Tamanho']), ativo: sim(f['Ativo']), em: f['Enviado em'] || '', por: f['Enviado por'] || '', subEm: f['Substituída em'] || '', subPor: f['Substituída por'] || '' }));
    const fdsLink = {}; (DB.fdsLinks || []).forEach(x => { if (x['Código'] && x['Token']) fdsLink[x['Código']] = x['Token']; });
    // checklist digital do empréstimo
    const chkModelos = (DB.checklistModelos || []).map(x => { let pg = []; try { pg = JSON.parse(x['Perguntas'] || '[]'); } catch (e) { pg = []; }
      return { nome: String(x['Modelo'] || '').trim(), usarEm: x['Usar em'] || 'Entrega e devolução', obrig: sim(x['Obrigatório']), perguntas: pg, ativo: sim(x['Ativo']), em: x['Alterado em'] || '', por: x['Alterado por'] || '' }; })
      .filter(x => x.nome).sort((a, b) => ordTxt(a.nome, b.nome));
    const chkResp = (DB.checklistRespostas || []).map(x => { let r = []; try { r = JSON.parse(x['Respostas'] || '[]'); } catch (e) { r = []; }
      return { id: x['ID'], em: x['Registrado em'], doc: x['Documento'], pat: String(x['Patrimônio'] || '').toUpperCase(), cod: x['Código'], momento: x['Momento'], modelo: x['Modelo'], resp: r, res: x['Resultado'], por: x['Registrado por'] }; });
    const frentes = (DB.frentes || []).map(f => ({ nome: String(f['Frente'] || '').trim(), desc: f['Descrição'] || '', ativo: sim(f['Ativo']) })).filter(f => f.nome).sort((a, b) => ordTxt(a.nome, b.nome));
    const inspecoes = (DB.inspecoes || []).map(i => ({ id: i['ID'], reg: i['Registrado em'], pat: String(i['Patrimônio'] || '').toUpperCase(), cod: i['Código'], tipo: i['Tipo'], data: dataStr(i['Data']), res: i['Resultado'],
      cert: i['Certificado'] || '', exec: i['Executante'] || '', prox: dataStr(i['Próxima']), obs: i['Observação'] || '', por: i['Registrado por'] || '' })).sort((a, b) => String(b.data).localeCompare(String(a.data)) || String(b.id).localeCompare(String(a.id)));
    mats.sort((x, y) => String(x.cod).localeCompare(String(y.cod), 'pt-BR', { numeric: true })); // listas de material sempre em ordem de código
    const tamEtq = (DB.tamanhosEtiqueta || []).map(x => { let cp = []; try { cp = JSON.parse(x['Campos'] || '[]'); } catch (e) { cp = []; }
      return { id: String(x['ID'] || ''), nome: String(x['Nome'] || ''), tipo: String(x['Tipo'] || ''), w: num(x['Largura']), h: num(x['Altura']), midia: String(x['Mídia'] || 'a4'), dpi: Number(x['DPI']) || 203, campos: Array.isArray(cp) ? cp : [], padrao: sim(x['Padrão']), ativo: x['Ativo'] !== 'Não', formato: String(x['Formato'] || '') }; }).filter(t => t.id && t.w > 0 && t.h > 0);
    // faltas na requisição; retidas = divergência ainda não contada (o material não sai daquele endereço)
    const faltas = (DB.faltas || []).map(f => ({ num: f['Nº'], em: f['Registrada em'], por: f['Registrada por'], rq: f['Requisição'], tipo: f['Tipo'], cod: f['Código'], desc: f['Material'], un: f['Unidade'], loc: String(f['Local'] || '').trim().toUpperCase(),
      q: num(f['Quantidade']), nova: f['Nova requisição'] || '', inv: f['Inventário'] || '', sit: f['Situação'] || '' })).sort((a, b) => String(b.num).localeCompare(String(a.num)));
    const retidas = new Set(faltas.filter(f => ['Aguardando contagem', 'Sem contagem', 'Em contagem'].includes(f.sit)).map(f => f.cod + '|' + f.loc));
    C = { faltas, retidas, tarefas, estrat, tiposPos, mapaTP, areasArm, mapaAA, tamEtq, fds, fdsLink, chkModelos, chkResp, unidades, mapaUn, frentes, inspecoes, alertaInsp, emprestimos, solicitacoes, cas, mapaCA, locais, mapaLoc, cfg, diasParado, janela, alertaVal, alertaCA, alertaTroca, prazoPad, hoje, familias, pessoas, destinos, mapaCC, ccDe, mats, mapa, movs, lotesAlerta, invs, invItens, invAbertos, abc, areas, fechamentos, fimFechado, ccHist, dataBase, eu: DB.eu, perfis: DB.perfis || [], catalogo: DB.catalogoPerfis || { modulos: [], especiais: [] }, usuarios, destinatarios };
  }

  // consumo = o que foi entregue para uso (saídas e entregas históricas) menos o que voltou ao estoque (devolução)
  function consumoMov(m) { return m.tipo === 'Saída' || m.tipo === 'Entrega histórica' ? 1 : m.tipo === 'Devolução' && !(m.mov === 'E04' && m.motivo === 'Higienização') ? -1 : 0; } // E04 de EPI higienizável (regra nova) não abate
  /** usado ainda não lavado (HIGIENIZACAO ou LAVANDERIA, no código de higienizado) vale zero; igual a semValor_ no Code.gs */
  const LOC_USADO = ['HIGIENIZACAO', 'LAVANDERIA'];
  const valorEm = (m, loc, q) => LOC_USADO.includes(loc) && m.volta === m.cod ? 0 : q * m.cm;

  // ------------------------------------------------------------------ tabelas genéricas
  function tabela(id, cols, linhas, opc) {
    opc = opc || {};
    const s = UI.sort[id] || opc.ordem || null;
    let rows = linhas.slice();
    if (s) {
      const col = cols[s.c];
      if (col && col.k) rows.sort((a, b) => {
        const x = col.k(a), y = col.k(b);
        const r = (typeof x === 'number' && typeof y === 'number') ? x - y : String(x == null ? '' : x).localeCompare(String(y == null ? '' : y), 'pt-BR', { numeric: true });
        return s.d * r;
      });
    }
    const lim = opc.limite || 500;
    const mostra = rows.slice(0, lim);
    const S = opc.sel || null;
    const todasSel = S && mostra.length && mostra.every(r => S.set.has(S.key(r)));
    const th = (S ? '<th data-t="' + id + '" class="th-sel sem-ordem">\u200b<input type="checkbox" data-selall="1"' + (todasSel ? ' checked' : '') + ' title="Selecionar todos os ' + mostra.length + ' da lista" aria-label="Selecionar todos"></th>' : '') +
      cols.map((c, i) => '<th data-t="' + id + '" data-c="' + i + '" class="' + (c.num ? 'num ' : '') + (c.k ? '' : 'sem-ordem') + '">' + esc(c.t) +
      (s && s.c === i ? (s.d > 0 ? '\u00a0▲' : '\u00a0▼') : '') + '</th>').join('');
    const tb = mostra.map((r, ri) => '<tr class="' + (opc.cls ? opc.cls(r) : '') + (opc.clique ? ' clicavel' : '') + (S && S.set.has(S.key(r)) ? ' selecionada' : '') + '" data-i="' + ri + '">' +
      (S ? '<td class="td-sel"><input type="checkbox" data-selrow="' + ri + '"' + (S.set.has(S.key(r)) ? ' checked' : '') + ' aria-label="Selecionar"></td>' : '') +
      cols.map(c => '<td class="' + (c.num ? 'num ' : '') + (c.cls || '') + '">' + c.h(r) + '</td>').join('') + '</tr>').join('');
    const html = '<div class="tab-wrap"><table><thead><tr>' + th + '</tr></thead><tbody>' +
      (tb || '<tr><td colspan="' + (cols.length + (S ? 1 : 0)) + '" class="vazio">Nenhum registro.</td></tr>') + '</tbody></table></div>' +
      (rows.length > lim ? '<p class="nota">Mostrando ' + lim + ' de ' + rows.length + ' registros. Use os filtros para refinar.</p>' : '');
    return { html, rows: mostra, todas: rows, opc };
  }
  function ligarTabela(el, t) {
    $$('th[data-t]', el).forEach(th => th.onclick = () => {
      if (th.classList.contains('th-sel')) return;
      const id = th.dataset.t, c = +th.dataset.c;
      const s = UI.sort[id];
      UI.sort[id] = s && s.c === c ? { c, d: -s.d } : { c, d: 1 };
      renderAba(UI.aba);
    });
    if (t && t.opc.clique) $$('tbody tr[data-i]', el).forEach(tr => tr.onclick = e => { if (e.target.closest('button, .td-sel, input')) return; t.opc.clique(t.rows[+tr.dataset.i]); });
    const S = t && t.opc.sel;
    if (S) {
      $$('td.td-sel', el).forEach(td => td.onclick = e => { if (e.target.tagName !== 'INPUT') { const c = $('input', td); c.checked = !c.checked; c.dispatchEvent(new Event('change')); } });
      $$('[data-selrow]', el).forEach(c => c.onchange = () => { const k = S.key(t.rows[+c.dataset.selrow]); if (c.checked) S.set.add(k); else S.set.delete(k); S.mudou(); });
      $$('[data-selall]', el).forEach(c => c.onchange = () => { $$('tbody tr[data-i]', el).filter(tr => tr.style.display !== 'none').forEach(tr => { const r = t.rows[+tr.dataset.i]; if (c.checked) S.set.add(S.key(r)); else S.set.delete(S.key(r)); }); S.mudou(); });
    }
  }
  function csv(nome, cols, rows) {
    const linhas = [cols.map(c => c.t)].concat(rows.map(r => cols.map(c => c.csv ? c.csv(r) : c.k ? c.k(r) : '')));
    const txt = linhas.map(l => l.map(v => {
      if (typeof v === 'number') v = String(v).replace('.', ',');
      v = String(v == null ? '' : v);
      return /[;"\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    }).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/csv;charset=utf-8' }));
    a.download = nome + '_' + C.hoje + '.csv';
    a.click();
  }

  // ------------------------------------------------------------------ gráficos simples
  function barras(lista, fmt, vazio) {
    if (!lista.length) return '<div class="vazio">' + (vazio || 'Sem dados no período.') + '</div>';
    const max = Math.max.apply(null, lista.map(x => x.v)) || 1;
    return '<div class="barras">' + lista.map(x =>
      '<div class="barra" data-dica="' + esc(x.r + ': ' + (x.dica || fmt(x.v))) + '"><span class="rot">' + esc(x.r) + '</span>' +
      '<span class="trilho"><span class="enche" style="display:block;width:' + Math.max(x.v / max * 100, 0.5) + '%"></span></span>' +
      '<span class="v">' + fmt(x.v) + '</span></div>').join('') + '</div>';
  }

  function agrupa(movs, chave) {
    const g = {};
    movs.forEach(m => { const k = chave(m) || '(sem informação)'; g[k] = (g[k] || 0) + consumoMov(m) * m.vt; });
    return Object.keys(g).map(k => ({ r: k, v: g[k] })).filter(x => x.v > 0.004).sort((a, b) => b.v - a.v);
  }

  // ------------------------------------------------------------------ PAINEL (BI por assuntos)
  // Cada assunto é uma rota painel/<assunto> (itens do menu Painel). Filtros globais: período (padrão 30 dias), comparação com o
  // período anterior, família, centro de custo e tipo de depósito; clique numa barra vira filtro (chip). "Agrupar por" em cada quadro.
  // Visões salvas: do usuário (lerPrefs/salvarPrefs → paineis) e compartilhadas (Config "Painel: visões compartilhadas",
  // gravada pela ação salvarVisoesPainel, só com a permissão config).
  const BI_ASSUNTOS = [
    ['geral', 'Visão geral', () => true],
    ['estoque', 'Estoque', () => true],
    ['consumo', 'Consumo', () => true],
    ['armazenagem', 'Armazenagem', () => C.locais.some(l => l.ativo)],
    ['epi', 'EPI', () => C.mats.some(m => m.epi)],
    ['emprestimos', 'Empréstimos', () => Object.keys(ABA_EMP).some(verMod)],
    ['requisicoes', 'Requisições', () => VISIVEL.requisicao()],
    ['inventario', 'Inventário', () => VISIVEL.inventario()]
  ];
  const biAssuntos = () => C ? BI_ASSUNTOS.filter(a => a[2]()) : [];
  const BI_PRESETS = [['30', 'Últimos 30 dias'], ['mes', 'Mês atual'], ['med', 'Medição atual'], ['medAnt', 'Medição anterior'], ['mesAnt', 'Mês anterior'],
    ['90', 'Últimos 90 dias'], ['ano', 'Ano atual'], ['tudo', 'Tudo'], ['pers', 'Personalizado']];
  const BI_SELECTS = ['fam', 'cc', 'dep'];
  function biEstado() { return UI.bi = UI.bi || { preset: '30', de: '', ate: '', comparar: true, f: {}, frot: {}, grp: {}, tab: {} }; }
  const compAnt = comp => { const [y, m] = comp.split('-').map(Number); const d = new Date(y, m - 2, 1, 12); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  const rotComp = c => c.slice(5) + '/' + c.slice(0, 4);
  const menorData = (a, b) => a < b ? a : b;
  function biIntervalo(B) {
    const h = C.hoje;
    if (B.preset === 'med' || B.preset === 'medAnt') {
      const c = B.preset === 'med' ? compDe(h) : compAnt(compDe(h)), p = periodoDe(c);
      return { de: p.ini, ate: B.preset === 'med' ? menorData(p.fim, h) : p.fim, comp: c, rot: 'Medição ' + rotComp(c) + ' · ' + fmtD(p.ini) + ' a ' + fmtD(p.fim) };
    }
    const i = intervalo(B.preset, B.de, B.ate);
    return Object.assign(i, { rot: B.preset === 'tudo' ? 'Todo o histórico' : rotIntervalo(i) });
  }
  /** período anterior para comparar: medição/mês anterior até o mesmo dia, mesmo trecho do ano anterior ou a janela anterior de mesmo tamanho */
  function biAnterior(B, iv) {
    if (!B.comparar || !iv.de) return null;
    const n = dias(iv.de, iv.ate || C.hoje);
    if (iv.comp) { const c = compAnt(iv.comp), p = periodoDe(c); return { de: p.ini, ate: B.preset === 'med' ? menorData(somaDias(p.ini, n), p.fim) : p.fim, rot: 'medição ' + rotComp(c) }; }
    if (B.preset === 'mes' || B.preset === 'mesAnt') { const fimM = somaDias(iv.de, -1), ini = fimM.slice(0, 8) + '01'; return { de: ini, ate: B.preset === 'mes' ? menorData(somaDias(ini, n), fimM) : fimM, rot: rotMes(ini.slice(0, 7)) }; }
    if (B.preset === 'ano') { const a = +iv.de.slice(0, 4) - 1; return { de: a + iv.de.slice(4), ate: a + iv.ate.slice(4), rot: 'mesmo período de ' + a }; }
    return { de: somaDias(iv.de, -(n + 1)), ate: somaDias(iv.de, -1), rot: (n + 1) + ' dias anteriores' };
  }
  const dentroIv = (d, iv) => !!iv && (!iv.de || d >= iv.de) && (!iv.ate || d <= iv.ate);
  const depDe = loc => ((C.mapaLoc[loc] || {}).area) || '';
  let BI_FUN = {};
  const biFuncao = p => BI_FUN[String(p || '').trim().toLowerCase()] || (p ? '(sem função)' : '');
  const semEPI = f => String(f || '').replace(/^EPI\s*-\s*/i, '');
  const periodoMes = ym => ({ de: ym + '-01', ate: somaDias(proxComp(ym) + '-01', -1) });
  const periodoComp = c => { const p = periodoDe(c); return { de: p.ini, ate: p.fim }; };
  /** dimensões das movimentações (as chaves também são as chaves dos filtros) */
  const BI_DIM = {
    comp: { rot: 'Competência', v: m => compDe(m.data), txt: rotComp, ordem: 1, periodo: periodoComp },
    mes: { rot: 'Mês', v: m => m.data.slice(0, 7), txt: rotMes, ordem: 1, periodo: periodoMes },
    fam: { rot: 'Família', v: m => m.fam || '' },
    cc: { rot: 'Centro de custo', v: m => m.dest || '' },
    mat: { rot: 'Material', v: m => m.cod, txt: c => c + ' · ' + ((C.mapa[c] || {}).desc || '') },
    pessoa: { rot: 'Pessoa', v: m => m.pessoa || '' },
    funcao: { rot: 'Função', v: m => biFuncao(m.pessoa) },
    dep: { rot: 'Tipo de depósito', v: m => depDe(m.loc) },
    loc: { rot: 'Endereço', v: m => m.loc },
    mov: { rot: 'Movimento', v: m => m.mov, txt: c => c + ' · ' + ((MOVS[c] || [c])[0]) }
  };
  /** aplica os filtros que a dimensão do assunto entende (os outros ficam como chip apagado) */
  function biAplica(fatos, D, ignorar) {
    const f = biEstado().f, ks = Object.keys(f).filter(k => f[k] && D[k] && k !== ignorar);
    return ks.length ? fatos.filter(x => ks.every(k => String(D[k].v(x)) === String(f[k]))) : fatos;
  }
  const biMovs = (iv, pred) => biAplica(C.movs.filter(m => m.ativo && dentroIv(m.data, iv) && pred(m)), BI_DIM);
  const soma = (l, fn) => l.reduce((s, x) => s + (fn(x) || 0), 0);
  /** janela das séries no tempo: os 6 últimos períodos (competência ou mês) até o fim do período escolhido */
  function biJanela(iv, porComp) {
    const fim = iv.ate || C.hoje;
    let k = porComp ? compDe(fim) : fim.slice(0, 7);
    for (let i = 0; i < 5; i++) k = compAnt(k);
    return { de: porComp ? periodoDe(k).ini : k + '-01', ate: fim };
  }

  // ---------- quadros (gráfico + tabela + CSV) ----------
  let BI_Q = {};
  function biAgrega(fatos, D, d, med) {
    const g = {};
    fatos.forEach(x => { const v = D[d].v(x), k = v == null ? '' : String(v); g[k] = (g[k] || 0) + (med(x) || 0); });
    return Object.keys(g).map(k => ({ k, r: k === '' ? '(sem informação)' : (D[d].txt ? D[d].txt(k) : k), v: g[k] }));
  }
  /** o: { id, tit, dados, D, dims, padrao, med, fmt, curto, tipo: 'barras'|'colunas'|'rosca', top, nota, agg(d) → linhas prontas, atual (chave destacada), filtra:false } */
  function quadro(o) {
    const B = biEstado(), D = o.D || BI_DIM, dims = o.dims.filter(k => D[k]);
    const d = dims.includes(B.grp[o.id]) ? B.grp[o.id] : o.padrao;
    let L = o.agg ? o.agg(d) : biAgrega(o.dados, D, d, o.med);
    const ordem = D[d] && D[d].ordem;
    L = L.filter(x => ordem || Math.abs(x.v) > 0.004);
    if (ordem) L.sort((a, b) => a.k.localeCompare(b.k, 'pt-BR', { numeric: true })); else L.sort((a, b) => b.v - a.v);
    const tipo = o.tipo || (ordem ? 'colunas' : 'barras'), lim = o.top || (tipo === 'rosca' ? 6 : 10);
    let mostra = L;
    if (!ordem && L.length > lim) { const resto = L.slice(lim - 1); mostra = L.slice(0, lim - 1).concat([{ k: null, r: 'Outros (' + resto.length + ')', v: soma(resto, x => x.v) }]); }
    if (ordem && L.length > 12) mostra = L.slice(-12);
    BI_Q[o.id] = { o, d, D, linhas: L, mostra };
    const fmt = o.fmt || qtd, curto = o.curto || fmt;
    const verTab = !!B.tab[o.id];
    const ativo = k => B.f[d] != null && String(B.f[d]) === k;
    let corpo;
    if (!L.length) corpo = '<div class="vazio">Sem dados com estes filtros.</div>';
    else if (verTab) {
      const tot = soma(L, x => x.v);
      corpo = '<div class="tab-wrap bi-tab"><table><thead><tr><th class="sem-ordem">' + esc(D[d].rot) + '</th><th class="sem-ordem num">Valor</th><th class="sem-ordem num">%</th></tr></thead><tbody>' +
        L.map(x => '<tr><td>' + esc(x.r) + '</td><td class="num">' + fmt(x.v) + '</td><td class="num">' + (tot ? qtd(Math.round(x.v / tot * 1000) / 10) + '%' : '—') + '</td></tr>').join('') + '</tbody></table></div>';
    } else if (tipo === 'colunas') {
      const max = Math.max.apply(null, mostra.map(x => x.v).concat([0])) || 1;
      corpo = '<div class="colunas bi-col">' + mostra.map((x, i) => '<div class="coluna' + (o.atual && o.atual(x.k) ? ' atual' : '') + (ativo(x.k) ? ' sel' : '') + '" data-qi="' + i + '" data-dica="' + esc(x.r + ': ' + fmt(x.v)) + '"><span class="v">' + curto(x.v) + '</span><span class="enche" style="height:' + Math.max(x.v / max * 100, 0.5) + '%"></span></div>').join('') +
        '</div><div class="rot-colunas">' + mostra.map(x => '<span>' + esc(x.r) + '</span>').join('') + '</div>';
    } else if (tipo === 'rosca') {
      const tot = soma(mostra, x => Math.max(x.v, 0)) || 1, cores = ['#0047bb', '#69b3e7', '#80e0a7', '#3a5dae', '#e0a43a', '#b3261e', '#9aa5b8'];
      let acc = 0;
      const arcos = mostra.map((x, i) => { const p = Math.max(x.v, 0) / tot * 100, a = '<circle r="15.915" cx="20" cy="20" fill="none" stroke="' + (o.cores && o.cores[x.k] || cores[i % cores.length]) + '" stroke-width="7" stroke-dasharray="' + p + ' ' + (100 - p) + '" stroke-dashoffset="' + (25 - acc) + '" data-qi="' + i + '"><title>' + esc(x.r + ': ' + fmt(x.v)) + '</title></circle>'; acc += p; return a; }).join('');
      corpo = '<div class="bi-rosca"><svg viewBox="0 0 40 40" width="150" height="150" role="img" aria-label="' + esc(o.tit) + '">' + arcos + '<text x="20" y="21.5" text-anchor="middle" class="bi-rosca-t">' + esc(curto(soma(mostra, x => x.v))) + '</text></svg>' +
        '<ul class="bi-leg">' + mostra.map((x, i) => '<li data-qi="' + i + '"' + (ativo(x.k) ? ' class="sel"' : '') + '><span class="cor" style="background:' + (o.cores && o.cores[x.k] || cores[i % cores.length]) + '"></span><span class="r">' + esc(x.r) + '</span><b>' + fmt(x.v) + '</b><span class="nota">' + qtd(Math.round(Math.max(x.v, 0) / tot * 100)) + '%</span></li>').join('') + '</ul></div>';
    } else {
      const max = Math.max.apply(null, mostra.map(x => Math.abs(x.v))) || 1;
      corpo = '<div class="barras">' + mostra.map((x, i) => '<div class="barra' + ' clicavel' + (ativo(x.k) ? ' sel' : '') + '" data-qi="' + i + '" data-dica="' + esc(x.r + ': ' + fmt(x.v)) + '"><span class="rot">' + esc(x.r) + '</span>' +
        '<span class="trilho"><span class="enche' + (x.v < 0 ? ' neg' : '') + '" style="display:block;width:' + Math.max(Math.abs(x.v) / max * 100, 0.5) + '%"></span></span><span class="v">' + fmt(x.v) + '</span></div>').join('') + '</div>';
    }
    const sel = dims.length > 1 ? '<select class="q-grp" data-q="' + o.id + '" aria-label="Agrupar por">' + dims.map(k => '<option value="' + k + '"' + (k === d ? ' selected' : '') + '>' + esc(D[k].rot) + '</option>').join('') + '</select>' : '';
    return '<div class="painel bi-q" id="q-' + o.id + '"><div class="bi-q-cab"><h3>' + esc(o.tit) + '</h3><div class="bi-q-acoes">' + (sel ? '<span class="nota">Agrupar por</span>' + sel : '') +
      '<button class="btn peq" type="button" data-qtab="' + o.id + '">' + (verTab ? 'Gráfico' : 'Tabela') + '</button><button class="btn peq" type="button" data-qcsv="' + o.id + '" title="Baixar os valores deste quadro">CSV</button></div></div>' +
      corpo + (o.nota ? '<p class="nota">' + o.nota + '</p>' : '') + '</div>';
  }
  // ---------- detalhamento (janela com os registros por trás de uma barra) ----------
  const BI_DET_Q = { gSerie: 'mov', gPor: 'mov', gEst: 'est', gEnt: 'mov', eVal: 'est', eSit: 'mat', eCob: 'mat', cSerie: 'mov', cPor1: 'mov', cPor2: 'mov', cDesc: 'mov',
    aOc: 'end', aFx: 'end', aMov: 'mov', aFora: 'mov', mPor: 'mov', mSerie: 'mov', mUn: 'uni', mAtr: 'mov', rSit: 'sol', rPor: 'sol', rSerie: 'doc', rDocs: 'doc',
    iAcur: 'inv', iAj: 'mov', iDiv: 'div', iRot: 'rot', epSerie: 'epi', epPor: 'epi', epKit: 'epi', epUni: 'epi' };
  const kardexDe = cod => { const m = C.mapa[cod]; if (m) abrirKardex(m); };
  /** colunas e clique de cada tipo de registro */
  function biDetCols(tipo) {
    const sc = semCusto(), dt = r => fmtD(r.data);
    const T = {
      mov: { cols: [{ t: 'Data', k: r => r.data, h: dt }, { t: 'Documento', k: r => r.doc, h: r => esc(r.doc) }, { t: 'Mov.', k: r => r.mov, h: r => '<span title="' + esc(r.movNome || '') + '">' + esc(r.mov) + '</span>' },
        { t: 'Material', k: r => r.cod + ' ' + r.desc, h: r => '<strong>' + esc(r.cod) + '</strong> ' + esc(r.desc) }, { t: 'Qtd.', num: 1, k: r => r.q, h: r => qtd(r.q) + ' ' + esc(r.un) }]
        .concat(sc ? [] : [{ t: 'Valor', num: 1, k: r => r.vt, h: r => brl(r.vt) }])
        .concat([{ t: 'Centro de custo', k: r => r.dest, h: r => esc(r.dest || '') }, { t: 'Pessoa / frente', k: r => r.frente || r.pessoa, h: r => esc(r.frente || r.pessoa || '') }, { t: 'Endereço', k: r => r.loc, h: r => esc(r.loc) }]),
        clique: r => kardexDe(r.cod) },
      est: { cols: [{ t: 'Material', k: x => x.m.cod, h: x => '<strong>' + esc(x.m.cod) + '</strong> ' + esc(x.m.desc) }, { t: 'Endereço', k: x => x.loc, h: x => esc(x.loc) },
        { t: 'Saldo', num: 1, k: x => x.q, h: x => qtd(x.q) + ' ' + esc(x.m.un) }].concat(sc ? [] : [{ t: 'Valor', num: 1, k: x => x.valor, h: x => brl(x.valor) }]), clique: x => abrirKardex(x.m) },
      mat: { cols: [{ t: 'Material', k: m => m.cod, h: m => '<strong>' + esc(m.cod) + '</strong> ' + esc(m.desc) }, { t: 'Família', k: m => m.fam, h: m => esc(m.fam) },
        { t: 'Saldo', num: 1, k: m => m.saldo, h: m => qtd(m.saldo) + ' ' + esc(m.un) }, { t: 'Cobertura', num: 1, k: m => m.cobertura == null ? 1e9 : m.cobertura, h: m => m.cobertura == null ? '—' : qtd(Math.floor(m.cobertura)) + ' dias' }]
        .concat(sc ? [] : [{ t: 'Valor', num: 1, k: m => m.valor, h: m => brl(m.valor) }]).concat([{ t: 'Situação', k: m => m.sit, h: m => seloSit(m.sit) }]), clique: m => abrirKardex(m) },
      end: { cols: [{ t: 'Endereço', k: l => l.cod, h: l => '<strong>' + esc(l.cod) + '</strong>' }, { t: 'Tipo de depósito', k: l => l.area, h: l => esc(l.area) },
        { t: 'Área', k: l => l.aArm, h: l => esc(l.aArm || '—') }, { t: 'Tipo de posição', k: l => l.tipoPos, h: l => esc(l.tipoPos || '—') },
        { t: 'Ocupação', k: l => { const x = ocupacao()[l.cod]; return x ? Math.max(x.pPeso || 0, x.pVol || 0) : -1; }, h: l => seloOcup(ocupacao()[l.cod]) },
        { t: 'Materiais', h: l => esc(C.mats.filter(m => (m.locs[l.cod] || 0) > 1e-9).map(m => m.cod + ' (' + qtd(m.locs[l.cod]) + ')').join(', ') || '—') },
        { t: 'Bloqueio', k: l => (l.blEnt ? 'E' : '') + (l.blSai ? 'S' : ''), h: l => l.blEnt || l.blSai ? '<span class="selo repor" title="' + esc(l.motBloq) + '">' + [l.blEnt ? 'entrada' : '', l.blSai ? 'saída' : ''].filter(Boolean).join(' e ') + '</span>' : '' }] },
      uni: { cols: [{ t: 'Patrimônio', k: u => u.pat, h: u => '<strong>' + esc(u.pat) + '</strong>' }, { t: 'Material', k: u => u.desc, h: u => esc(u.desc) }, { t: 'Situação', k: u => u.sit, h: u => esc(u.sit) },
        { t: 'Com', k: u => u.com, h: u => esc(u.com || '') }, { t: 'Devolução prevista', k: u => u.prevista, h: u => fmtD(u.prevista) }, { t: 'Próxima inspeção', k: u => u.proxInsp, h: u => fmtD(u.proxInsp) }],
        nav: 1, clique: u => irRota(abaDoCod(u.cod) + '/unidades') },
      sol: { cols: [{ t: 'Nº', k: s => s.num, h: s => '<strong>' + esc(s.num) + '</strong>' }, { t: 'Criada em', k: s => s.criada, h: s => fmtD(String(s.criada).slice(0, 10)) + ' ' + String(s.criada).slice(11, 16) },
        { t: 'Solicitante', k: s => s.solicitante, h: s => esc(s.solicitante) }, { t: 'Retirar por', k: s => s.pessoa, h: s => esc(s.pessoa || '') }, { t: 'Centro de custo', k: s => s.dest, h: s => esc(s.dest || '') },
        { t: 'Itens', h: s => s.itens.map(i => qtd(i.aprovada != null && s.status !== 'Pendente' ? i.aprovada : i.q) + ' ' + esc(i.un || '') + ' ' + esc(i.codigo)).join('<br>') }, { t: 'Situação', k: s => s.status, h: s => esc(s.status) }],
        nav: 1, clique: () => irRota(rotaReqs()) },
      doc: { cols: [{ t: 'Documento', k: d => d.doc, h: d => '<strong>' + esc(d.doc) + '</strong>' }, { t: 'Data', k: d => d.data, h: d => fmtD(d.data) }, { t: 'Centro de custo', k: d => d.dest, h: d => esc(d.dest || '') },
        { t: 'Pessoa', k: d => d.pessoa, h: d => esc(d.pessoa || '') }, { t: 'Itens', num: 1, k: d => d.n, h: d => qtd(d.n) }].concat(sc ? [] : [{ t: 'Valor', num: 1, k: d => d.vt, h: d => brl(d.vt) }]),
        nav: 1, clique: d => { UI.mov.preset = 'pers'; UI.mov.de = d.data; UI.mov.ate = d.data; UI.mov.tipo = ''; irPara('movimentacoes'); } },
      inv: { cols: [{ t: 'Inventário', k: i => i.id, h: i => '<strong>' + esc(i.id) + '</strong>' }, { t: 'Data', k: i => i.data, h: i => fmtD(i.data) }, { t: 'Tipo', k: i => i.tipo, h: i => esc(i.tipo) },
        { t: 'Contados', num: 1, k: i => i.contados, h: i => qtd(i.contados) }, { t: 'Divergências', num: 1, k: i => i.diverg, h: i => qtd(i.diverg) }, { t: 'Acuracidade', num: 1, k: i => i.acur, h: i => qtd(i.acur) + '%' }].concat(sc ? [] : [{ t: 'Valor ajustado', num: 1, k: i => i.valor, h: i => brl(i.valor) }]) },
      div: { cols: [{ t: 'Material', k: x => x.cod, h: x => '<strong>' + esc(x.cod) + '</strong> ' + esc((C.mapa[x.cod] || {}).desc || '') }, { t: 'Vezes com diferença', num: 1, k: x => x.n, h: x => qtd(x.n) }], clique: x => kardexDe(x.cod) },
      rot: { cols: [{ t: 'Classe', k: x => x.classe, h: x => '<strong>' + esc(x.classe) + '</strong>' }, { t: 'Material', k: x => x.m.cod, h: x => esc(x.m.cod + ' · ' + x.m.desc) },
        { t: 'Última contagem', k: x => x.ult || '', h: x => x.ult ? fmtD(x.ult) : 'nunca' }, { t: 'Deveria contar em', k: x => x.prox || '', h: x => fmtD(x.prox) }], clique: x => abrirKardex(x.m) },
      epi: { cols: [{ t: 'Data', k: m => m.data, h: dt }, { t: 'Pessoa', k: m => m.pessoa, h: m => '<strong>' + esc(m.pessoa) + '</strong>' }, { t: 'Função', k: m => m.funcao, h: m => esc(m.funcao || '') },
        { t: 'EPI', k: m => m.cod, h: m => esc(m.cod + ' · ' + m.desc) }, { t: 'CA', k: m => m.ca, h: m => esc(m.ca || '—') }, { t: 'Qtd.', num: 1, k: m => m.q, h: m => qtd(m.q) }]
        .concat(sc ? [] : [{ t: 'Custo', num: 1, k: m => m.custo, h: m => brl(m.custo) }]).concat([{ t: 'Motivo', k: m => m.motivo, h: m => esc(m.motivo || (m.kit ? 'Kit de admissão' : '')) }]),
        clique: m => abrirFichaEPI(m.pessoa) }
    };
    return T[tipo] || T.mov;
  }
  /** abre a janela com os registros da barra i do quadro id */
  function biDetalhe(id, i) {
    const q = BI_Q[id], x = q && q.mostra[i], B = biEstado();
    if (!x) return;
    const Dd = q.D[q.d], chave = r => { const v = Dd.v(r); return v == null ? '' : String(v); };
    const doTopo = new Set(q.mostra.filter(y => y.k != null).map(y => y.k));
    const linhas = (q.o.dados || []).filter(r => x.k == null ? !doTopo.has(chave(r)) : chave(r) === x.k);
    const tipo = q.o.det || BI_DET_Q[id] || 'mov', T = biDetCols(tipo);
    const fmt = q.o.fmt || qtd, med = q.o.med;
    const cols = T.cols.concat(med && !q.o.agg ? [{ t: 'No quadro', num: 1, k: r => med(r) || 0, h: r => '<strong>' + fmt(med(r) || 0) + '</strong>' }] : []);
    const ordem = cols.findIndex(c => c.t === 'Data' || c.t === 'Criada em');
    const t = tabela('biDet', cols, linhas, { clique: T.clique ? r => { if (T.nav) { UI.aoFecharModal = null; fecharModal(); } else UI.aoFecharModal = () => biDetalhe(id, i); T.clique(r); } : null, limite: 300, ordem: ordem >= 0 ? { c: ordem, d: -1 } : null });
    const ativo = x.k != null && B.f[q.d] != null && String(B.f[q.d]) === x.k;
    const botao = x.k == null ? '' : Dd.periodo ? '<button class="btn" type="button" id="dtAcao">Usar este período na página</button>'
      : q.o.filtra === false ? '' : '<button class="btn" type="button" id="dtAcao">' + (ativo ? 'Tirar o filtro da página' : 'Filtrar a página por isto') + '</button>';
    abrirModal(q.o.tit.replace(/…$/, '') + ' · ' + x.r,
      '<div class="dt-cab"><div><span class="nota">' + esc(Dd.rot) + '</span><br><strong>' + esc(x.r) + '</strong></div>' +
      '<div class="dt-tot"><span class="nota">Total no quadro</span><br><strong>' + fmt(x.v) + '</strong></div>' +
      '<div class="dt-tot"><span class="nota">Registros</span><br><strong>' + qtd(linhas.length) + '</strong></div>' +
      '<div class="dt-acoes">' + botao + '<button class="btn" type="button" id="dtCsv">CSV</button></div></div>' +
      '<p class="nota">' + esc(biIntervalo(B).rot) + (Object.keys(B.f).some(k => B.f[k]) ? ' · com os filtros da página' : '') + (T.clique ? ' · clique numa linha para abrir o detalhe' : '') + '</p>' +
      '<div id="dtTab">' + t.html + '</div>');
    const ligar = () => {
      $$('#dtTab th[data-t]').forEach(th => th.onclick = () => { const c = +th.dataset.c, s = UI.sort.biDet; UI.sort.biDet = s && s.c === c ? { c, d: -s.d } : { c, d: 1 }; biDetalhe(id, i); });
      if (T.clique) $$('#dtTab tbody tr[data-i]').forEach(tr => tr.onclick = () => t.opc.clique(t.rows[+tr.dataset.i]));
    };
    ligar();
    $('#dtCsv').onclick = () => csv('detalhe_' + id, cols, t.todas);
    if ($('#dtAcao')) $('#dtAcao').onclick = () => {
      if (Dd.periodo) { const p = Dd.periodo(x.k); B.preset = 'pers'; B.de = p.de; B.ate = menorData(p.ate, C.hoje); }
      else if (ativo) { delete B.f[q.d]; delete B.frot[q.d]; }
      else { B.f[q.d] = x.k; B.frot[q.d] = Dd.rot + ': ' + x.r; }
      fecharModal(); renderPainel();
    };
  }
  /** KPI com comparação (ant = valor do período anterior; inverso = subir é ruim) */
  function kpiC(rot, val, det, atual, ant, X, opc) {
    opc = opc || {};
    let v = '';
    if (X.ant && ant != null) {
      if (Math.abs(ant) < 1e-9) v = Math.abs(atual) < 1e-9 ? '<span class="var">igual a ' + esc(X.ant.rot) + '</span>' : '<span class="var">sem base em ' + esc(X.ant.rot) + '</span>';
      else { const p = (atual - ant) / Math.abs(ant) * 100, bom = opc.inverso ? p <= 0 : p >= 0; v = '<span class="var ' + (Math.abs(p) < 0.5 ? '' : bom ? 'bom' : 'ruim') + '">' + (p > 0 ? '▲ ' : p < 0 ? '▼ ' : '') + qtd(Math.round(Math.abs(p))) + '% vs ' + esc(X.ant.rot) + '</span>'; }
    }
    return '<div class="kpi ' + (opc.cls || '') + '"' + (opc.ir ? ' data-ir="' + opc.ir + '" title="Ver detalhes"' : '') + '><div class="rot">' + esc(rot) + '</div><div class="val">' + esc(val) + '</div><div class="det">' + esc(det) + '</div>' + v + '</div>';
  }
  const fmtV = () => semCusto() ? qtd : brl, curtoV = () => semCusto() ? qtd : brlCurto;
  const dur = h => h == null ? '—' : h < 48 ? qtd(Math.round(h)) + ' h' : qtd(Math.round(h / 24 * 10) / 10) + ' dias';
  const horas = (a, b) => { const x = Date.parse(String(a).replace(' ', 'T')), y = Date.parse(String(b).replace(' ', 'T')); return isNaN(x) || isNaN(y) ? null : (y - x) / 36e5; };

  // ---------- cabeçalho: filtros, chips e visões ----------
  function biCabecalho(X, extra, Dass) {
    const B = X.B, f = B.f;
    const fams = C.familias.filter(x => x.ativo || x.nome === f.fam).map(x => x.nome);
    const ccs = Array.from(new Set(C.destinos.filter(d => d.ativo || d.nome === f.cc).map(d => d.nome))).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const opt = (lista, v, todos) => '<option value="">' + todos + '</option>' + lista.map(x => '<option value="' + esc(x[0]) + '"' + (x[0] === v ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join('');
    const chips = Object.keys(f).filter(k => f[k] && !BI_SELECTS.includes(k)).map(k => '<span class="chip' + (Dass[k] ? '' : ' fora') + '"' + (Dass[k] ? '' : ' title="Este filtro não se aplica a este assunto"') + '>' + esc(B.frot[k] || k + ': ' + f[k]) + '<button type="button" data-chip="' + k + '" aria-label="Tirar o filtro">✕</button></span>').join('');
    const temFiltro = Object.keys(f).some(k => f[k]) || B.preset !== '30';
    return '<div class="filtros bi-filtros">' +
      '<div class="campo"><label>Período</label><select id="biPreset">' + BI_PRESETS.map(p => '<option value="' + p[0] + '"' + (p[0] === B.preset ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select></div>' +
      (B.preset === 'pers' ? '<div class="campo"><label>De</label><input type="date" id="biDe" value="' + esc(B.de) + '"></div><div class="campo"><label>Até</label><input type="date" id="biAte" value="' + esc(B.ate) + '"></div>' : '') +
      '<div class="campo"><label>Família</label><select id="biFam">' + opt(fams.map(x => [x, x]), f.fam, 'Todas') + '</select></div>' +
      '<div class="campo"><label>Centro de custo</label><select id="biCC">' + opt(ccs.map(x => [x, x]), f.cc, 'Todos') + '</select></div>' +
      (C.areas.length ? '<div class="campo"><label>Tipo de depósito</label><select id="biDep">' + opt(C.areas.filter(a => a.ativo || a.cod === f.dep).map(a => [a.cod, a.cod + (a.desc ? ' · ' + a.desc : '')]), f.dep, 'Todos') + '</select></div>' : '') +
      (extra || '') +
      '<label class="check bi-comp"><input type="checkbox" id="biComp"' + (B.comparar ? ' checked' : '') + (B.preset === 'tudo' ? ' disabled' : '') + '> Comparar com o período anterior</label>' +
      '<div class="bi-acoes">' + (temFiltro ? '<button class="btn" type="button" id="biLimpar">Limpar filtros</button>' : '') + '<button class="btn" type="button" id="biVisoes">Visões ▾</button></div>' +
      '</div><div class="bi-linha"><span class="nota">' + esc(X.iv.rot) + (X.ant ? ' · comparado com ' + esc(X.ant.rot) + ' (' + fmtD(X.ant.de) + ' a ' + fmtD(X.ant.ate) + ')' : '') + ' · saldos e alertas em tempo real</span>' +
      (chips ? '<span class="bi-chips">' + chips + '</span>' : '') + (Object.keys(Dass).length ? '<span class="nota bi-dica">Clique numa barra para ver o detalhamento.</span>' : '') + '</div>';
  }
  function ligarCabecalho(el) {
    const B = biEstado();
    $('#biPreset').onchange = e => { B.preset = e.target.value; if (B.preset === 'pers' && !B.de) { const x = intervalo('30'); B.de = x.de; B.ate = x.ate; } renderPainel(); };
    if ($('#biDe')) { $('#biDe').onchange = e => { B.de = e.target.value; renderPainel(); }; $('#biAte').onchange = e => { B.ate = e.target.value; renderPainel(); }; }
    const sel = (id, k) => { const s = $(id); if (s) s.onchange = e => { if (e.target.value) B.f[k] = e.target.value; else delete B.f[k]; renderPainel(); }; };
    sel('#biFam', 'fam'); sel('#biCC', 'cc'); sel('#biDep', 'dep');
    $$('[data-bisel]', el).forEach(s => s.onchange = () => { const k = s.dataset.bisel; if (s.value) { B.f[k] = s.value; B.frot[k] = s.dataset.rot + ': ' + s.options[s.selectedIndex].text; } else { delete B.f[k]; delete B.frot[k]; } renderPainel(); });
    $('#biComp').onchange = e => { B.comparar = e.target.checked; renderPainel(); };
    $$('[data-chip]', el).forEach(b => b.onclick = () => { delete B.f[b.dataset.chip]; delete B.frot[b.dataset.chip]; renderPainel(); });
    if ($('#biLimpar')) $('#biLimpar').onclick = () => { B.preset = '30'; B.de = ''; B.ate = ''; B.f = {}; B.frot = {}; renderPainel(); };
    $('#biVisoes').onclick = abrirVisoes;
    $$('.q-grp', el).forEach(s => s.onchange = () => { B.grp[s.dataset.q] = s.value; renderPainel(); });
    $$('[data-qtab]', el).forEach(b => b.onclick = () => { B.tab[b.dataset.qtab] = !B.tab[b.dataset.qtab]; renderPainel(); });
    $$('[data-qcsv]', el).forEach(b => b.onclick = () => { const q = BI_Q[b.dataset.qcsv]; csv('painel_' + b.dataset.qcsv, [{ t: q.D[q.d].rot, k: r => r.r }, { t: 'Valor', k: r => Math.round(r.v * 100) / 100 }], q.linhas); });
    $$('.bi-q', el).forEach(q => { const id = q.id.slice(2); $$('[data-qi]', q).forEach(x => x.onclick = () => biDetalhe(id, +x.dataset.qi)); });
    $$('.kpi[data-ir], .alerta-card[data-ir]', el).forEach(k => k.onclick = () => biIr(k.dataset.ir));
  }
  /** select de filtro próprio do assunto (vira chip quando muda) */
  const biSelExtra = (k, rot, lista, todos) => { const v = biEstado().f[k] || ''; return '<div class="campo"><label>' + esc(rot) + '</label><select data-bisel="' + k + '" data-rot="' + esc(rot) + '"><option value="">' + esc(todos) + '</option>' + lista.map(x => '<option value="' + esc(x[0]) + '"' + (x[0] === v ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join('') + '</select></div>'; };
  function biIr(alvo) {
    const [aba, filtro] = alvo.split(':'), B = biEstado(), iv = biIntervalo(B);
    if (aba === 'lotes') { const t = $('#tLotes'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' }); else irRota('painel/estoque'); return; }
    if (aba === 'painel') { irRota('painel/' + filtro); return; }
    if (aba === 'cadastros') { UI.cad = filtro; UI.edit = null; }
    if (aba === 'administracao') { irRota('administracao/' + filtro); return; }
    if (ABA_EMP[aba] && filtro) { irRota(aba + '/' + filtro); return; }
    if (aba === 'wmsEnderecos') { irRota('wmsEnderecos/' + (filtro || 'enderecos')); return; }
    if (aba === 'estoque') { UI.est.sit = filtro || ''; UI.est.fam = B.f.fam || ''; }
    if (aba === 'movimentacoes') { UI.mov.preset = 'pers'; UI.mov.de = iv.de; UI.mov.ate = iv.ate; UI.mov.tipo = filtro || 'Saída'; UI.mov.fam = B.f.fam || ''; }
    irPara(aba);
  }

  // ---------- visões salvas ----------
  const visoesComp = () => { try { const v = JSON.parse(C.cfg['Painel: visões compartilhadas'] || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
  async function visoesMinhas() {
    if (UI.biMinhas) return UI.biMinhas;
    let v = null;
    if (!DEMO) { try { const r = await chamar('lerPrefs', {}); if (r && r.ok) v = (r.prefs && r.prefs.paineis) || []; } catch (e) { v = null; } }
    if (!v) v = ls.get('almoxPaineis:' + chaveUs(), []);
    return UI.biMinhas = Array.isArray(v) ? v : [];
  }
  async function gravarMinhas(lista) {
    UI.biMinhas = lista;
    ls.set('almoxPaineis:' + chaveUs(), lista);
    if (DEMO) return true;
    const r = await enviar('salvarPrefs', { paineis: lista });
    if (!r.ok) { if (!r.sessao) toast(r.erro || 'Não foi possível salvar a visão.', 'erro'); return false; }
    return true;
  }
  function aplicarVisao(v) {
    const B = biEstado();
    Object.assign(B, { preset: v.preset || '30', de: v.de || '', ate: v.ate || '', comparar: v.comparar !== false, f: Object.assign({}, v.f || {}), frot: Object.assign({}, v.frot || {}), grp: Object.assign({}, v.grp || {}), tab: {} });
    fecharModal(); irRota('painel/' + (BI_ASSUNTOS.some(a => a[0] === v.ass) ? v.ass : 'geral'));
  }
  async function abrirVisoes() {
    const minhas = await visoesMinhas(), comp = visoesComp(), adm = pode('config');
    const rotA = k => (BI_ASSUNTOS.find(a => a[0] === k) || [, k])[1];
    const lista = (L, tipo, podeExcluir) => L.length ? '<table class="tab-simples"><tbody>' + L.map((v, i) => '<tr><td><strong>' + esc(v.nome) + '</strong><br><span class="nota">' + esc(rotA(v.ass) + ' · ' + ((BI_PRESETS.find(p => p[0] === v.preset) || [, ''])[1]) + (Object.keys(v.f || {}).length ? ' · ' + Object.keys(v.f).length + ' filtro(s)' : '')) + (v.por ? ' · por ' + esc(v.por) : '') + '</span></td>' +
      '<td style="text-align:right;white-space:nowrap"><button class="btn peq prim" type="button" data-vab="' + tipo + ':' + i + '">Abrir</button>' + (podeExcluir ? ' <button class="btn peq perigo" type="button" data-vex="' + tipo + ':' + i + '">Excluir</button>' : '') + '</td></tr>').join('') + '</tbody></table>' : '<p class="nota">Nenhuma.</p>';
    abrirModal('Visões do painel', '<h3>Minhas visões</h3>' + lista(minhas, 'm', true) +
      '<h3 style="margin-top:16px">Compartilhadas</h3>' + lista(comp, 'c', adm) +
      '<div class="painel" style="margin-top:16px"><h3>Salvar a visão atual</h3><p class="nota">Guarda o assunto (' + esc(rotA(UI.pAss || 'geral')) + '), o período, os filtros e os agrupamentos.</p><div class="form-grade">' +
      '<div class="campo largo"><label>Nome</label><input type="text" id="vNome" maxlength="60" placeholder="Ex.: Consumo do descoque na medição"></div>' +
      (adm ? '<label class="check"><input type="checkbox" id="vComp"> Compartilhar com todos os usuários</label>' : '') +
      '</div><div class="rodape-form"><button class="btn prim" type="button" id="vSalvar">Salvar visão</button></div></div>');
    const pega = s => { const [t, i] = s.split(':'); return { t, i: +i, v: (t === 'm' ? minhas : comp)[+i] }; };
    $$('[data-vab]').forEach(b => b.onclick = () => aplicarVisao(pega(b.dataset.vab).v));
    $$('[data-vex]').forEach(b => b.onclick = async () => {
      const x = pega(b.dataset.vex);
      if (!confirm('Excluir a visão "' + x.v.nome + '"?')) return;
      if (x.t === 'm') { if (await gravarMinhas(minhas.filter((_, i) => i !== x.i))) { toast('Visão excluída.'); abrirVisoes(); } }
      else if (await gravar('salvarVisoesPainel', { visoes: comp.filter((_, i) => i !== x.i) }, null, 'Visão compartilhada excluída.')) abrirVisoes();
    });
    $('#vSalvar').onclick = async () => {
      const nome = $('#vNome').value.trim(); if (!nome) { toast('Dê um nome para a visão.', 'erro'); return; }
      const B = biEstado(), v = { id: Date.now().toString(36), nome, ass: UI.pAss || 'geral', preset: B.preset, de: B.de, ate: B.ate, comparar: B.comparar, f: B.f, frot: B.frot, grp: B.grp };
      if ($('#vComp') && $('#vComp').checked) { v.por = C.eu.nome || ''; if (await gravar('salvarVisoesPainel', { visoes: comp.filter(x => x.nome !== nome).concat([v]) }, $('#vSalvar'), 'Visão compartilhada salva.')) fecharModal(); return; }
      if (await gravarMinhas(minhas.filter(x => x.nome !== nome).concat([v]))) { toast('Visão salva.'); fecharModal(); }
    };
  }

  // ---------- tela ----------
  function renderPainel() {
    const el = $('#aba-painel');
    const ass = biAssuntos();
    if (!ass.some(a => a[0] === UI.pAss)) UI.pAss = ass.length ? ass[0][0] : 'geral';
    const B = biEstado(), iv = biIntervalo(B);
    BI_FUN = {}; C.pessoas.forEach(p => { BI_FUN[String(p.nome).trim().toLowerCase()] = p.funcao || '(sem função)'; });
    BI_Q = {};
    const X = { B, iv, ant: biAnterior(B, iv), f: B.f };
    const R = ({ geral: biGeral, estoque: biEstoque, consumo: biConsumo, armazenagem: biArmazenagem, epi: biEPI, emprestimos: biEmprestimos, requisicoes: biRequisicoes, inventario: biInventario })[UI.pAss](X);
    el.innerHTML = '<h2 class="secao">Painel · ' + esc(ass.find(a => a[0] === UI.pAss)[1]) + '</h2>' + biCabecalho(X, R.extra, R.D || {}) + R.html;
    ligarCabecalho(el);
    if (R.ligar) R.ligar(el);
  }

  // ---------- Visão geral ----------
  function biGeral(X) {
    const V = semCusto() ? m => consumoMov(m) * m.q : m => consumoMov(m) * m.vt, VE = semCusto() ? m => m.q : m => m.vt;
    const cons = biMovs(X.iv, consumoMov), consA = X.ant ? biMovs(X.ant, consumoMov) : null;
    const ent = biMovs(X.iv, m => m.tipo === 'Entrada'), entA = X.ant ? biMovs(X.ant, m => m.tipo === 'Entrada') : null;
    const mats = biMats();
    const valorEst = soma(biEstFatos(mats), x => x.valor);
    const cob = mediana(mats.filter(m => m.saldo > 0 && m.cobertura != null).map(m => m.cobertura));
    const ultInv = C.invs.find(i => i.status === 'Concluído');
    const pendReq = exigeAprovacao() ? C.solicitacoes.filter(s => s.status === 'Pendente' || s.status === 'Aprovada').length : 0;
    const atr = C.emprestimos.filter(e => e.atraso > 0 && verMod(abaDoCod(e.cod))).length;
    const pend = pendReq + C.invAbertos.length + atr;
    const porComp = (biEstado().grp.gSerie || 'comp') === 'comp', jan = biJanela(X.iv, porComp);
    const serie = biMovs(jan, consumoMov);
    const f = X.f;
    const alertas = quadroAlertas(f.fam || '', {
      abaixo: mats.filter(m => ['Abaixo do mínimo', 'Repor'].includes(m.sit)), zerados: mats.filter(m => m.sit === 'Zerado'),
      parados: mats.filter(m => m.parado), lotes: C.lotesAlerta.filter(l => mats.includes(l.it))
    });
    const html = '<div class="kpis">' +
      kpiC('Valor em estoque', semCusto() ? qtd(mats.length) + ' itens' : brlCurto(valorEst), semCusto() ? 'itens ativos' : 'pelo último custo', 0, null, X, { ir: 'painel:estoque' }) +
      kpiC('Consumo', curtoV()(soma(cons, V)), 'saídas − devoluções', soma(cons, V), consA && soma(consA, V), X, { inverso: true, ir: 'painel:consumo' }) +
      kpiC('Entradas', curtoV()(soma(ent, VE)), qtd(new Set(ent.map(m => m.doc)).size) + ' documento(s)', soma(ent, VE), entA && soma(entA, VE), X, { ir: 'movimentacoes:Entrada' }) +
      kpiC('Cobertura mediana', cob == null ? '—' : qtd(Math.round(cob)) + ' dias', 'itens com consumo e saldo', 0, null, X) +
      kpiC('Acuracidade', ultInv ? qtd(ultInv.acur) + '%' : '—', ultInv ? 'último inventário · ' + fmtD(ultInv.data) : 'nenhum inventário ainda', 0, null, X, { cls: ultInv && ultInv.acur < 95 ? 'atencao' : '', ir: VISIVEL.inventario() ? 'painel:inventario' : '' }) +
      kpiC('Pendências', qtd(pend), [pendReq ? pendReq + ' requisição(ões)' : '', C.invAbertos.length ? C.invAbertos.length + ' inventário(s)' : '', atr ? atr + ' empréstimo(s) atrasado(s)' : ''].filter(Boolean).join(' · ') || 'nada pendente', 0, null, X, { cls: pend ? 'atencao' : '' }) +
      '</div>' + alertas +
      '<div class="grade g2" style="margin-top:16px">' +
      quadro({ id: 'gSerie', tit: 'Consumo nos últimos 6 períodos', dados: serie, dims: ['comp', 'mes'], padrao: 'comp', med: V, fmt: fmtV(), curto: curtoV(), atual: k => porComp ? k === (X.iv.comp || compDe(X.iv.ate || C.hoje)) : k === (X.iv.ate || C.hoje).slice(0, 7), nota: 'Clique numa coluna para ver o detalhamento.' }) +
      quadro({ id: 'gPor', tit: 'Consumo no período por…', dados: cons, dims: ['cc', 'fam', 'mat', 'pessoa', 'funcao', 'dep'], padrao: 'cc', med: V, fmt: fmtV() }) +
      quadro({ id: 'gEst', tit: 'Estoque por…', dados: biEstFatos(mats), D: BI_EST, dims: ['fam', 'dep', 'abc', 'sit'], padrao: 'fam', med: semCusto() ? x => x.peso : x => x.valor, fmt: semCusto() ? x => qtd(Math.round(x)) + ' itens' : brl, curto: curtoV(), tipo: 'rosca' }) +
      quadro({ id: 'gEnt', tit: 'Entradas no período por…', dados: ent, dims: ['fam', 'mat', 'dep', 'mov'], padrao: 'fam', med: VE, fmt: fmtV() }) +
      '</div>';
    return { html, D: Object.assign({}, BI_DIM, BI_EST) };
  }

  // ---------- Estoque ----------
  const FAIXAS_COB = [[15, '1 até 15 dias'], [30, '2 16 a 30 dias'], [60, '3 31 a 60 dias'], [90, '4 61 a 90 dias'], [180, '5 91 a 180 dias'], [1e12, '6 mais de 180 dias']];
  const faixaCob = m => m.cobertura == null ? '7 sem consumo' : FAIXAS_COB.find(x => m.cobertura <= x[0])[1];
  const BI_EST = {
    fam: { rot: 'Família', v: x => (x.m || x).fam || '' },
    dep: { rot: 'Tipo de depósito', v: x => x.loc ? depDe(x.loc) : depDe((x.m || x).local) },
    loc: { rot: 'Endereço', v: x => x.loc || (x.m || x).local },
    mat: { rot: 'Material', v: x => (x.m || x).cod, txt: c => c + ' · ' + ((C.mapa[c] || {}).desc || '') },
    sit: { rot: 'Situação', v: x => (x.m || x).sit },
    abc: { rot: 'Classe ABC', v: x => (C.abc[(x.m || x).cod] || {}).classe || 'Sem consumo em 12 meses', txt: c => /^[ABC]$/.test(c) ? 'Classe ' + c : c },
    cob: { rot: 'Cobertura', v: x => faixaCob(x.m || x), txt: c => c.slice(2), ordem: 1 }
  };
  /** materiais ativos que passam nos filtros (tipo de depósito: tem saldo lá ou o endereço fixo é de lá) */
  function biMats() {
    const f = biEstado().f;
    return C.mats.filter(m => m.ativo && (!f.dep || Object.keys(m.locs).some(l => m.locs[l] > 1e-9 && depDe(l) === f.dep) || (!(m.saldo > 0) && depDe(m.local) === f.dep)))
      .filter(m => ['fam', 'mat', 'sit', 'abc', 'cob', 'loc'].every(k => !f[k] || (k === 'loc' ? (m.locs[f.loc] || 0) > 1e-9 : String(BI_EST[k].v(m)) === String(f[k]))));
  }
  /** saldo por material × endereço (peso = fração do material, para contar itens sem custo) */
  function biEstFatos(mats) {
    const f = biEstado().f, L = [];
    mats.forEach(m => { const ls2 = Object.keys(m.locs).filter(l => m.locs[l] > 1e-9 && (!f.dep || depDe(l) === f.dep) && (!f.loc || l === f.loc)); ls2.forEach(l => L.push({ m, loc: l, q: m.locs[l], valor: valorEm(m, l, m.locs[l]), peso: 1 / ls2.length })); });
    return L;
  }
  function biEstoque(X) {
    const mats = biMats(), fatos = biEstFatos(mats), sc = semCusto();
    const valor = soma(fatos, x => x.valor), comSaldo = mats.filter(m => m.saldo > 0);
    const zer = mats.filter(m => m.sit === 'Zerado'), rep = mats.filter(m => ['Abaixo do mínimo', 'Repor'].includes(m.sit)), par = mats.filter(m => m.parado);
    const cons = biMovs(X.iv, consumoMov), consV = soma(cons, m => consumoMov(m) * m.vt), nd = Math.max(dias(X.iv.de || (C.movs.reduce((a, m) => !a || m.data < a ? m.data : a, '') || C.hoje), X.iv.ate || C.hoje) + 1, 1);
    const giro = valor > 0 ? consV * 365 / nd / valor : null;
    const cob = mediana(comSaldo.filter(m => m.cobertura != null).map(m => m.cobertura));
    // curva ABC
    const abcL = ['A', 'B', 'C'].map(c => { const ms = mats.filter(m => (C.abc[m.cod] || {}).classe === c); return { c, n: ms.length, v: soma(ms, m => (C.abc[m.cod] || {}).valor) }; });
    const nT = soma(abcL, x => x.n) || 1, vT = soma(abcL, x => x.v) || 1;
    const tAbc = '<div class="painel bi-q"><div class="bi-q-cab"><h3>Curva ABC</h3></div><table class="tab-simples"><thead><tr><th>Classe</th><th class="num">Itens</th><th class="num">% itens</th>' + (sc ? '' : '<th class="num">Consumo 12 meses</th>') + '<th class="num">% consumo</th></tr></thead><tbody>' +
      abcL.map(x => '<tr class="clicavel" data-abc="' + x.c + '"><td><strong>' + x.c + '</strong></td><td class="num">' + qtd(x.n) + '</td><td class="num">' + qtd(Math.round(x.n / nT * 100)) + '%</td>' + (sc ? '' : '<td class="num">' + brl(x.v) + '</td>') + '<td class="num">' + qtd(Math.round(x.v / vT * 100)) + '%</td></tr>').join('') +
      '</tbody></table><p class="nota">Pelo valor consumido nos últimos 12 meses. Clique numa classe para ver os itens.</p></div>';
    const repor = rep.concat(zer).sort((a, b) => (a.saldo / (a.ponto || 1)) - (b.saldo / (b.ponto || 1)));
    const tRepor = tabela('repor', [
      { t: 'Código', k: r => r.cod, h: r => esc(r.cod) }, { t: 'Material', k: r => r.desc, h: r => esc(r.desc) },
      { t: 'Saldo', num: 1, k: r => r.saldo, h: r => qtd(r.saldo) + ' ' + esc(r.un) }, { t: 'Mínimo', num: 1, k: r => r.min, h: r => qtd(r.min) },
      { t: 'Ponto de reposição', num: 1, k: r => r.ponto, h: r => qtd(r.ponto) },
      { t: 'Cobertura', num: 1, k: r => r.cobertura == null ? 1e9 : r.cobertura, h: r => r.cobertura == null ? '—' : qtd(Math.floor(r.cobertura)) + ' dias' },
      { t: 'Sugestão de compra', num: 1, k: r => r.sugestao, h: r => '<strong>' + qtd(r.sugestao) + ' ' + esc(r.un) + '</strong>' }, { t: 'Situação', k: r => r.sit, h: r => seloSit(r.sit) }
    ], repor, { clique: abrirKardex, limite: 50 });
    const lotes = C.lotesAlerta.filter(l => mats.includes(l.it));
    const tLotes = tabela('lotes', [
      { t: 'Material', k: r => r.it.desc, h: r => esc(r.it.cod + ' · ' + r.it.desc) }, { t: 'Lote', k: r => r.lote, h: r => esc(r.lote || '—') },
      { t: 'Validade', k: r => r.validade, h: r => fmtD(r.validade) }, { t: 'Qtd. no lote', num: 1, k: r => r.q, h: r => qtd(r.q) + ' ' + esc(r.it.un) },
      { t: 'Situação', k: r => r.dias, h: r => seloSit(r.sit) + ' <span class="nota">' + (r.dias < 0 ? 'há ' + (-r.dias) + ' dias' : 'em ' + r.dias + ' dias') + '</span>' }
    ], lotes, { clique: r => abrirKardex(r.it), limite: 30 });
    const tParados = tabela('parados', [
      { t: 'Material', k: r => r.desc, h: r => esc(r.cod + ' · ' + r.desc) }, { t: 'Saldo', num: 1, k: r => r.saldo, h: r => qtd(r.saldo) + ' ' + esc(r.un) },
      { t: 'Valor parado', num: 1, k: r => r.valor, h: r => brl(r.valor) }, { t: 'Última saída', k: r => r.ultSaida, h: r => r.ultSaida ? fmtD(r.ultSaida) : 'nunca saiu' },
      { t: 'Dias sem saída', num: 1, k: r => r.diasSemSaida, h: r => qtd(r.diasSemSaida) }
    ], par, { clique: abrirKardex, limite: 30, ordem: { c: 2, d: -1 } });
    const html = '<div class="kpis">' +
      kpiC('Valor em estoque', sc ? '—' : brlCurto(valor), 'pelo último custo', 0, null, X) +
      kpiC('Itens ativos', qtd(mats.length), qtd(comSaldo.length) + ' com saldo', 0, null, X, { ir: 'estoque' }) +
      kpiC('Zerados', qtd(zer.length), 'itens sem saldo', 0, null, X, { cls: zer.length ? 'alerta' : '', ir: 'estoque:Zerado' }) +
      kpiC('Para repor', qtd(rep.length), 'abaixo do mínimo ou no ponto', 0, null, X, { cls: rep.length ? 'atencao' : '', ir: 'estoque:baixo' }) +
      kpiC('Parados', sc ? qtd(par.length) : brlCurto(soma(par, m => m.valor)), qtd(par.length) + ' itens sem saída há ' + C.diasParado + '+ dias', 0, null, X, { ir: 'estoque:Parado' }) +
      kpiC('Giro', giro == null ? '—' : qtd(Math.round(giro * 10) / 10) + '×/ano', 'consumo do período anualizado ÷ valor em estoque', 0, null, X) +
      kpiC('Cobertura mediana', cob == null ? '—' : qtd(Math.round(cob)) + ' dias', 'itens com saldo e consumo', 0, null, X) +
      '</div><div class="grade g2">' +
      quadro({ id: 'eVal', tit: sc ? 'Itens em estoque por…' : 'Valor em estoque por…', dados: fatos, D: BI_EST, dims: ['fam', 'dep', 'loc', 'mat', 'abc', 'sit'], padrao: 'fam', med: sc ? x => x.peso : x => x.valor, fmt: sc ? x => qtd(Math.round(x)) : brl }) +
      quadro({ id: 'eSit', tit: 'Situação dos itens', dados: mats, D: BI_EST, dims: ['sit', 'abc'], padrao: 'sit', med: () => 1, tipo: 'rosca', cores: { OK: '#80e0a7', Zerado: '#b3261e', 'Abaixo do mínimo': '#e0a43a', Repor: '#f2c94c', 'Acima do máximo': '#69b3e7' } }) +
      quadro({ id: 'eCob', tit: 'Cobertura do estoque (itens com saldo)', dados: comSaldo, D: BI_EST, dims: ['cob'], padrao: 'cob', med: () => 1, tipo: 'colunas', nota: 'Saldo ÷ consumo médio diário dos últimos ' + C.janela + ' dias.' }) +
      tAbc + '</div>' +
      '<h2 class="secao" style="margin-top:28px">Para repor</h2><p class="nota">Ponto de reposição = estoque mínimo + consumo médio diário (últimos ' + C.janela + ' dias) × prazo de reposição. Sugestão = quantidade para chegar ao estoque máximo.</p><div id="tRepor">' + tRepor.html + '</div>' +
      '<div class="grade g2" style="margin-top:24px">' +
      '<div><h2 class="secao">Validade</h2><p class="nota">Lotes vencidos ou que vencem em ' + C.alertaVal + ' dias.</p><div id="tLotes">' + tLotes.html + '</div></div>' +
      '<div><h2 class="secao">Itens parados</h2><p class="nota">Itens com saldo e sem saída há mais de ' + C.diasParado + ' dias.</p><div id="tParados">' + tParados.html + '</div></div></div>';
    return { html, D: BI_EST, ligar: el => {
      ligarTabela($('#tRepor'), tRepor); ligarTabela($('#tLotes'), tLotes); ligarTabela($('#tParados'), tParados);
      $$('[data-abc]', el).forEach(tr => tr.onclick = () => {
        const c = tr.dataset.abc, lin = mats.filter(m => (C.abc[m.cod] || {}).classe === c);
        BI_Q.eAbc = { o: { id: 'eAbc', tit: 'Curva ABC', dados: lin, det: 'mat', med: m => (C.abc[m.cod] || {}).valor || 0, fmt: sc ? qtd : brl }, d: 'abc', D: BI_EST, linhas: [], mostra: [{ k: c, r: 'Classe ' + c, v: soma(lin, m => (C.abc[m.cod] || {}).valor || 0) }] };
        biDetalhe('eAbc', 0);
      });
    } };
  }

  // ---------- Consumo ----------
  function biConsumo(X) {
    const sc = semCusto(), V = sc ? m => consumoMov(m) * m.q : m => consumoMov(m) * m.vt, VA = sc ? m => m.q : m => m.vt;
    const cons = biMovs(X.iv, consumoMov), consA = X.ant ? biMovs(X.ant, consumoMov) : null;
    const sai = cons.filter(m => consumoMov(m) > 0), dev = cons.filter(m => consumoMov(m) < 0);
    const desc = biMovs(X.iv, m => m.mov === 'D01'), descA = X.ant ? biMovs(X.ant, m => m.mov === 'D01') : null;
    const ent = biMovs(X.iv, m => m.tipo === 'Entrada'), entA = X.ant ? biMovs(X.ant, m => m.tipo === 'Entrada') : null;
    const porComp = (biEstado().grp.cSerie || 'comp') === 'comp', jan = biJanela(X.iv, porComp), serie = biMovs(jan, consumoMov);
    // matriz centro de custo × competência (6 últimas)
    const jc = biJanela(X.iv, true), mz = biMovs(jc, consumoMov), comps = Array.from(new Set(mz.map(m => compDe(m.data)))).sort();
    const linhasCC = {}; mz.forEach(m => { const c = m.dest || '(sem centro de custo)', k = compDe(m.data); const l = linhasCC[c] = linhasCC[c] || { cc: c, t: 0 }; l[k] = (l[k] || 0) + V(m); l.t += V(m); });
    const lm = Object.values(linhasCC).sort((a, b) => b.t - a.t), maxC = Math.max.apply(null, lm.map(l => Math.max.apply(null, comps.map(c => l[c] || 0))).concat([1]));
    const matriz = '<div class="painel bi-q" style="margin-top:16px"><div class="bi-q-cab"><h3>Centro de custo × competência</h3><div class="bi-q-acoes"><button class="btn peq" type="button" id="cMzCsv">CSV</button></div></div>' +
      (lm.length ? '<div class="tab-wrap"><table class="bi-matriz"><thead><tr><th class="sem-ordem">Centro de custo</th>' + comps.map(c => '<th class="sem-ordem num">' + rotComp(c) + '</th>').join('') + '<th class="sem-ordem num">Total</th></tr></thead><tbody>' +
        lm.map(l => '<tr><td>' + esc(l.cc) + '</td>' + comps.map(c => { const v = l[c] || 0; return '<td class="num" style="background:rgba(0,71,187,' + (Math.max(v, 0) / maxC * 0.35).toFixed(3) + ')">' + (v ? fmtV()(v) : '<span class="nota">—</span>') + '</td>'; }).join('') + '<td class="num"><strong>' + fmtV()(l.t) + '</strong></td></tr>').join('') +
        '</tbody></table></div>' : '<div class="vazio">Sem consumo nas últimas competências.</div>') + '<p class="nota">Últimas 6 competências até o fim do período. Cor mais forte = maior consumo.</p></div>';
    const lista = cons.slice().sort((a, b) => b.data.localeCompare(a.data) || String(b.id).localeCompare(String(a.id)));
    const cols = [
      { t: 'Data', k: r => r.data, h: r => fmtD(r.data) }, { t: 'Documento', k: r => r.doc, h: r => esc(r.doc) }, { t: 'Mov.', k: r => r.mov, h: r => esc(r.mov) },
      { t: 'Material', k: r => r.cod + ' ' + r.desc, h: r => '<strong>' + esc(r.cod) + '</strong> ' + esc(r.desc) }, { t: 'Qtd.', num: 1, k: r => consumoMov(r) * r.q, h: r => qtd(consumoMov(r) * r.q) + ' ' + esc(r.un) }
    ].concat(sc ? [] : [{ t: 'Valor', num: 1, k: r => V(r), h: r => brl(V(r)) }]).concat([
      { t: 'Centro de custo', k: r => r.dest, h: r => esc(r.dest || '') }, { t: 'Pessoa', k: r => r.pessoa, h: r => esc(r.pessoa || '') }]);
    const tDet = tabela('biCons', cols, lista, { clique: r => C.mapa[r.cod] && abrirKardex(C.mapa[r.cod]), limite: 200 });
    const html = '<div class="kpis">' +
      kpiC('Consumo', curtoV()(soma(cons, V)), 'saídas − devoluções', soma(cons, V), consA && soma(consA, V), X, { inverso: true }) +
      kpiC('Saídas', curtoV()(soma(sai, V)), qtd(new Set(sai.map(m => m.doc)).size) + ' documento(s)', soma(sai, V), consA && soma(consA.filter(m => consumoMov(m) > 0), V), X, { inverso: true, ir: 'movimentacoes:Saída' }) +
      kpiC('Devoluções', curtoV()(-soma(dev, V)), 'voltaram ao estoque', -soma(dev, V), consA && -soma(consA.filter(m => consumoMov(m) < 0), V), X) +
      kpiC('Descarte', curtoV()(soma(desc, VA)), 'sucata / descarte (D01)', soma(desc, VA), descA && soma(descA, VA), X, { inverso: true }) +
      kpiC('Entradas', curtoV()(soma(ent, VA)), qtd(new Set(ent.map(m => m.doc)).size) + ' documento(s)', soma(ent, VA), entA && soma(entA, VA), X) +
      kpiC('Materiais consumidos', qtd(new Set(sai.map(m => m.cod)).size), 'itens diferentes', new Set(sai.map(m => m.cod)).size, consA && new Set(consA.filter(m => consumoMov(m) > 0).map(m => m.cod)).size, X) +
      '</div><div class="grade g2">' +
      quadro({ id: 'cSerie', tit: 'Consumo nos últimos 6 períodos', dados: serie, dims: ['comp', 'mes'], padrao: 'comp', med: V, fmt: fmtV(), curto: curtoV(), atual: k => porComp ? k === (X.iv.comp || compDe(X.iv.ate || C.hoje)) : k === (X.iv.ate || C.hoje).slice(0, 7), nota: 'Clique numa coluna para ver o detalhamento.' }) +
      quadro({ id: 'cPor1', tit: 'Consumo por…', dados: cons, dims: ['cc', 'fam', 'mat', 'pessoa', 'funcao', 'dep', 'mov'], padrao: 'cc', med: V, fmt: fmtV() }) +
      quadro({ id: 'cPor2', tit: 'Materiais mais consumidos', dados: cons, dims: ['mat', 'fam', 'cc', 'pessoa'], padrao: 'mat', med: V, fmt: fmtV() }) +
      quadro({ id: 'cDesc', tit: 'Descarte por…', dados: desc, dims: ['fam', 'mat', 'cc'], padrao: 'fam', med: VA, fmt: fmtV() }) +
      '</div>' + matriz +
      '<h2 class="secao" style="margin-top:28px">Movimentações do filtro <button class="btn peq" type="button" id="cDetCsv" style="margin-left:8px">CSV</button></h2><p class="nota">Saídas, entregas históricas e devoluções do período com os filtros. Clique para abrir o kardex.</p><div id="tBiCons">' + tDet.html + '</div>';
    return { html, D: BI_DIM, ligar: () => {
      ligarTabela($('#tBiCons'), tDet);
      $('#cDetCsv').onclick = () => csv('consumo', cols, tDet.todas);
      $('#cMzCsv').onclick = () => csv('consumo_cc_competencia', [{ t: 'Centro de custo', k: l => l.cc }].concat(comps.map(c => ({ t: rotComp(c), k: l => Math.round((l[c] || 0) * 100) / 100 }))).concat([{ t: 'Total', k: l => Math.round(l.t * 100) / 100 }]), lm);
    } };
  }

  // ---------- Armazenagem ----------
  const FAIXA_OC = ['1 Vazio', '2 Até 50%', '3 51 a 85%', '4 86 a 100%', '5 Acima de 100%', '6 Sem tipo de posição'];
  function biArmazenagem(X) {
    const occ = ocupacao(), f = X.f;
    const pctDe = x => x ? Math.max(x.pPeso == null ? -1 : x.pPeso, x.pVol == null ? -1 : x.pVol) : 0;
    const faixa = l => { const x = occ[l.cod], tp = C.mapaTP[l.tipoPos]; if (!x) return FAIXA_OC[0]; if (!tp || (!(tp.pesoMax > 0) && !(tp.vol > 0))) return FAIXA_OC[5]; const p = pctDe(x); return p > 100 ? FAIXA_OC[4] : p > 85 ? FAIXA_OC[3] : p > 50 ? FAIXA_OC[2] : FAIXA_OC[1]; };
    const D = {
      dep: { rot: 'Tipo de depósito', v: l => l.area }, aArm: { rot: 'Área de armazenamento', v: l => l.aArm }, tipoPos: { rot: 'Tipo de posição', v: l => l.tipoPos },
      faixa: { rot: 'Ocupação', v: faixa, txt: c => c.slice(2), ordem: 1 }, loc: { rot: 'Endereço', v: l => l.cod }
    };
    const ends = biAplica(C.locais.filter(endArmz), D);
    const ocup = ends.filter(l => occ[l.cod]), bloq = ends.filter(l => l.blEnt || l.blSai);
    const capV = soma(ends, l => (C.mapaTP[l.tipoPos] || {}).vol || 0), usoV = soma(ends.filter(l => (C.mapaTP[l.tipoPos] || {}).vol > 0), l => (occ[l.cod] || {}).vol || 0);
    const capP = soma(ends, l => (C.mapaTP[l.tipoPos] || {}).pesoMax || 0), usoP = soma(ends.filter(l => (C.mapaTP[l.tipoPos] || {}).pesoMax > 0), l => (occ[l.cod] || {}).peso || 0);
    const ativosSaldo = C.mats.filter(m => m.ativo && m.saldo > 0 && (!f.fam || m.fam === f.fam));
    const pend = ativosSaldo.filter(m => ['SEM_ESTRATEGIA', 'TRANSITORIO'].some(k => (m.locs[k] || 0) > 1e-9));
    const semMed = ativosSaldo.filter(m => !(m.peso > 0) || !(m.vol > 0)), semEst = ativosSaldo.filter(m => !(C.estrat[m.cod] || []).some(x => !x.ignorar));
    const acima = ends.filter(l => { const x = occ[l.cod]; return x && (pctDe(x) > 100 || x.naoPassa.length); });
    const fora = biMovs(X.iv, m => /fora da ordem/i.test(String(m.obs || ''))), foraA = X.ant ? biMovs(X.ant, m => /fora da ordem/i.test(String(m.obs || ''))) : null;
    const movsEnd = biMovs(X.iv, m => m.loc && m.loc !== '(sem local)' && C.mapaLoc[m.loc]);
    const agOc = d => { const g = {}; ends.forEach(l => { const k = String(D[d].v(l) || ''); const x = g[k] = g[k] || { cap: 0, uso: 0 }; const tp = C.mapaTP[l.tipoPos] || {}; if (tp.vol > 0) { x.cap += tp.vol; x.uso += (occ[l.cod] || {}).vol || 0; } });
      return Object.keys(g).filter(k => g[k].cap > 0).map(k => ({ k, r: k || '(sem informação)', v: g[k].uso / g[k].cap * 100 })); };
    const pct = v => qtd(Math.round(v)) + '%';
    const tAcima = tabela('biAcima', [
      { t: 'Endereço', k: l => l.cod, h: l => '<strong>' + esc(l.cod) + '</strong>' }, { t: 'Tipo de posição', k: l => l.tipoPos, h: l => esc(l.tipoPos || '—') },
      { t: 'Ocupação', k: l => pctDe(occ[l.cod]), h: l => seloOcup(occ[l.cod]) }, { t: 'Itens que não cabem', h: l => esc(occ[l.cod].naoPassa.join(', ') || '—') }
    ], acima, { limite: 50 });
    const tPend = tabela('biPendArmz', [
      { t: 'Material', k: m => m.cod, h: m => '<strong>' + esc(m.cod) + '</strong> ' + esc(m.desc) },
      { t: 'SEM_ESTRATEGIA', num: 1, k: m => m.locs.SEM_ESTRATEGIA || 0, h: m => qtd(m.locs.SEM_ESTRATEGIA || 0) },
      { t: 'TRANSITORIO', num: 1, k: m => m.locs.TRANSITORIO || 0, h: m => qtd(m.locs.TRANSITORIO || 0) }
    ], pend, { clique: abrirKardex, limite: 50 });
    const html = '<div class="kpis">' +
      kpiC('Endereços', qtd(ends.length), qtd(ocup.length) + ' ocupados · ' + qtd(ends.length - ocup.length) + ' vazios', 0, null, X, { ir: 'wmsEnderecos:enderecos' }) +
      kpiC('Ocupação em volume', capV ? pct(usoV / capV * 100) : '—', capV ? qtd(Math.round(usoV * 100) / 100) + ' de ' + qtd(Math.round(capV * 100) / 100) + ' m³' : 'sem tipo de posição com volume', 0, null, X, { cls: capV && usoV / capV > 0.85 ? 'atencao' : '' }) +
      kpiC('Ocupação em peso', capP ? pct(usoP / capP * 100) : '—', capP ? qtd(Math.round(usoP)) + ' de ' + qtd(Math.round(capP)) + ' kg' : 'sem tipo de posição com peso', 0, null, X, { cls: capP && usoP / capP > 0.85 ? 'atencao' : '' }) +
      kpiC('Bloqueados', qtd(bloq.length), qtd(bloq.filter(l => l.blEnt).length) + ' para entrada · ' + qtd(bloq.filter(l => l.blSai).length) + ' para saída', 0, null, X, { cls: bloq.length ? 'atencao' : '' }) +
      kpiC('A endereçar', qtd(pend.length), 'itens em SEM_ESTRATEGIA ou TRANSITORIO', 0, null, X, { cls: pend.length ? 'alerta' : '', ir: VISIVEL.transferencia() ? 'transferencia' : '' }) +
      kpiC('Cadastro incompleto', qtd(semMed.length + semEst.length), qtd(semMed.length) + ' sem medida · ' + qtd(semEst.length) + ' sem estratégia', 0, null, X, { cls: semMed.length + semEst.length ? 'atencao' : '', ir: VISIVEL.wmsEnderecos() ? 'wmsEnderecos:pend' : '' }) +
      kpiC('Saídas fora da ordem', qtd(fora.length), 'FIFO/FEFO/LIFO com aviso aceito', fora.length, foraA && foraA.length, X, { inverso: true }) +
      '</div><div class="grade g2">' +
      quadro({ id: 'aOc', tit: 'Ocupação em volume por…', dados: ends, D, dims: ['dep', 'aArm', 'tipoPos'], padrao: 'dep', agg: agOc, fmt: pct, nota: 'Volume ocupado ÷ volume dos tipos de posição. Itens sem medida não entram.' }) +
      quadro({ id: 'aFx', tit: 'Endereços por ocupação', dados: ends, D, dims: ['faixa', 'dep'], padrao: 'faixa', med: () => 1, tipo: 'rosca', cores: { '1 Vazio': '#d7dfee', '2 Até 50%': '#80e0a7', '3 51 a 85%': '#69b3e7', '4 86 a 100%': '#e0a43a', '5 Acima de 100%': '#b3261e', '6 Sem tipo de posição': '#9aa5b8' } }) +
      quadro({ id: 'aMov', tit: 'Endereços mais movimentados no período', dados: movsEnd, dims: ['loc', 'dep', 'mov'], padrao: 'loc', med: () => 1, fmt: v => qtd(v) + ' mov.' }) +
      quadro({ id: 'aFora', tit: 'Saídas fora da ordem por…', dados: fora, dims: ['mat', 'pessoa', 'loc'], padrao: 'mat', med: () => 1, fmt: qtd }) +
      '</div>' +
      '<div class="grade g2" style="margin-top:24px"><div><h2 class="secao">Acima da capacidade</h2><p class="nota">Endereços acima de 100% em peso ou volume, ou com item maior que a posição.</p><div id="tBiAcima">' + tAcima.html + '</div></div>' +
      '<div><h2 class="secao">A endereçar</h2><p class="nota">Saldo em locais de sistema: resolva em WMS → Transferência → Endereçar pendentes.</p><div id="tBiPend">' + tPend.html + '</div></div></div>';
    return { html, D: Object.assign({ fam: BI_DIM.fam, mat: BI_DIM.mat, pessoa: BI_DIM.pessoa, mov: BI_DIM.mov }, D), ligar: () => { ligarTabela($('#tBiAcima'), tAcima); ligarTabela($('#tBiPend'), tPend); } };
  }

  // ---------- Empréstimos ----------
  function biEmprestimos(X) {
    const abas = Object.keys(ABA_EMP).filter(verMod), f = X.f;
    const D = {
      tipoEmp: { rot: 'Tipo', v: x => abaDoCod(x.cod), txt: a => (ABA_EMP[a] || {}).tipo || a },
      mat: BI_DIM.mat, pessoa: { rot: 'Pessoa', v: x => x.pessoa || '' }, frente: { rot: 'Equipe / frente', v: x => x.frente || '' }, cc: { rot: 'Centro de custo', v: x => x.dest || '' },
      comp: BI_DIM.comp, mes: BI_DIM.mes, fam: { rot: 'Família', v: x => (C.mapa[x.cod] || {}).fam || '' }, sitU: { rot: 'Situação', v: u => u.sit }
    };
    const doTipo = x => abas.includes(abaDoCod(x.cod));
    const emp = biAplica(C.movs.filter(m => m.ativo && m.mov === 'F01' && dentroIv(m.data, X.iv) && doTipo(m)), D);
    const empA = X.ant ? biAplica(C.movs.filter(m => m.ativo && m.mov === 'F01' && dentroIv(m.data, X.ant) && doTipo(m)), D) : null;
    const f01 = {}; C.movs.forEach(m => { if (m.ativo && m.mov === 'F01') f01[m.doc + '|' + m.cod + '|' + m.pat] = m; });
    const devs = (iv) => biAplica(C.movs.filter(m => m.ativo && m.mov === 'F02' && dentroIv(m.data, iv) && doTipo(m)).map(m => { const o = f01[m.docOrig + '|' + m.cod + '|' + m.pat]; return Object.assign({}, m, { pessoa: o ? o.pessoa : m.pessoa, frente: o ? o.frente : m.frente, dias: o ? dias(o.data, m.data) : null, atrasou: !!(o && o.prevista && m.data > o.prevista) }); }), D);
    const dv = devs(X.iv), dvA = X.ant ? devs(X.ant) : null;
    const abertos = biAplica(C.emprestimos.filter(e => e.q > 1e-9 && doTipo(e)), D), atr = abertos.filter(e => e.atraso > 0);
    const uns = biAplica(C.unidades.filter(u => u.sit !== 'Baixada' && doTipo(u)), Object.assign({}, D, { pessoa: null, frente: null, cc: null }));
    const manut = uns.filter(u => /manuten/i.test(u.sit)), insp = uns.filter(u => u.insp === 'vencida' || u.insp === 'sem'), inspV = uns.filter(u => u.insp === 'vence');
    const taxa = l => l.length ? l.filter(x => x.atrasou).length / l.length * 100 : null;
    const tm = l => { const v = l.filter(x => x.dias != null).map(x => x.dias); return v.length ? media(v) : null; };
    const tAtr = tabela('biAtr', [
      { t: 'Patrimônio', k: e => e.pat, h: e => '<strong>' + esc(e.pat || e.cod) + '</strong>' }, { t: 'Material', k: e => e.desc, h: e => esc(e.desc) },
      { t: 'Com', k: e => e.frente || e.pessoa, h: e => esc(e.frente ? e.frente + ' (resp. ' + e.pessoa + ')' : e.pessoa) },
      { t: 'Devolução prevista', k: e => e.prevista, h: e => fmtD(e.prevista) }, { t: 'Atraso', num: 1, k: e => e.atraso, h: e => '<span class="selo zerado">' + e.atraso + ' dia(s)</span>' }
    ], atr.sort((a, b) => b.atraso - a.atraso), { clique: e => irRota(abaDoCod(e.cod) + '/abertos'), limite: 100 });
    const extra = abas.length > 1 ? biSelExtra('tipoEmp', 'Tipo', abas.map(a => [a, ABA_EMP[a].tipo]), 'Todos') : '';
    const html = '<div class="kpis">' +
      kpiC('Em uso agora', qtd(abertos.length), 'emprestados e não devolvidos', 0, null, X, { ir: abas[0] + ':abertos' }) +
      kpiC('Atrasados agora', qtd(atr.length), atr.length ? 'o mais antigo há ' + Math.max.apply(null, atr.map(e => e.atraso)) + ' dias' : 'nenhum', 0, null, X, { cls: atr.length ? 'alerta' : '' }) +
      kpiC('Empréstimos no período', qtd(emp.length), qtd(new Set(emp.map(m => m.doc)).size) + ' documento(s)', emp.length, empA && empA.length, X) +
      kpiC('Devolvidos com atraso', taxa(dv) == null ? '—' : qtd(Math.round(taxa(dv))) + '%', qtd(dv.length) + ' devolução(ões) no período', taxa(dv) || 0, dvA && taxa(dvA), X, { inverso: true }) +
      kpiC('Tempo médio emprestado', tm(dv) == null ? '—' : qtd(Math.round(tm(dv) * 10) / 10) + ' dias', 'dos devolvidos no período', tm(dv) || 0, dvA && tm(dvA), X) +
      kpiC('Em manutenção', qtd(manut.length), 'unidades paradas', 0, null, X, { cls: manut.length ? 'atencao' : '', ir: abas[0] + ':unidades' }) +
      kpiC('Inspeção / calibração', qtd(insp.length), qtd(inspV.length) + ' vencem em ' + C.alertaInsp + ' dias', 0, null, X, { cls: insp.length ? 'alerta' : inspV.length ? 'atencao' : '', ir: abas[0] + ':inspecoes' }) +
      '</div><div class="grade g2">' +
      quadro({ id: 'mPor', tit: 'Empréstimos no período por…', dados: emp, D, dims: ['mat', 'pessoa', 'frente', 'cc', 'fam', 'tipoEmp'], padrao: 'mat', med: () => 1, fmt: qtd }) +
      quadro({ id: 'mSerie', tit: 'Empréstimos nos últimos 6 períodos', dados: biAplica(C.movs.filter(m => m.ativo && m.mov === 'F01' && dentroIv(m.data, biJanela(X.iv, (biEstado().grp.mSerie || 'comp') === 'comp')) && doTipo(m)), D), D, dims: ['comp', 'mes'], padrao: 'comp', med: () => 1, fmt: qtd }) +
      quadro({ id: 'mUn', tit: 'Unidades por situação', dados: uns, D, dims: ['sitU', 'tipoEmp'], padrao: 'sitU', med: () => 1, tipo: 'rosca', cores: { 'Disponível': '#80e0a7', 'Emprestada': '#0047bb', 'Atrasada': '#b3261e', 'Em manutenção': '#e0a43a' } }) +
      quadro({ id: 'mAtr', tit: 'Devoluções com atraso por…', dados: dv.filter(x => x.atrasou), D, dims: ['pessoa', 'frente', 'mat'], padrao: 'pessoa', med: () => 1, fmt: qtd }) +
      '</div><h2 class="secao" style="margin-top:28px">Atrasados agora</h2><div id="tBiAtr">' + tAtr.html + '</div>';
    return { html, extra, D, ligar: () => ligarTabela($('#tBiAtr'), tAtr) };
  }

  // ---------- Requisições ----------
  function biRequisicoes(X) {
    const apr = exigeAprovacao() || tarefasLig(), etp = tarefasLig();
    const D = {
      status: { rot: 'Situação', v: s => s.status === 'Aprovada' && s.etapa ? s.etapa : s.status === 'Atendida' && s.etapa ? 'Entregue' : s.status }, para: { rot: 'Para (pessoa ou frente)', v: s => s.para || '' }, frente: { rot: 'Frente', v: s => s.frente || '(pessoa)' }, pri: { rot: 'Prioridade', v: s => s.prioridade || 'Normal' }, cc: { rot: 'Centro de custo', v: s => s.dest || '' }, solicitante: { rot: 'Solicitante', v: s => s.solicitante || '' },
      pessoa: { rot: 'Retirar por', v: s => s.pessoa || '' }, comp: { rot: 'Competência', v: s => compDe(String(s.criada).slice(0, 10)), txt: rotComp, ordem: 1, periodo: periodoComp },
      mes: { rot: 'Mês', v: s => String(s.criada).slice(0, 7), txt: rotMes, ordem: 1, periodo: periodoMes }
    };
    const sols = iv => biAplica(C.solicitacoes.filter(s => dentroIv(String(s.criada).slice(0, 10), iv)), D);
    const S = apr ? sols(X.iv) : [], SA = apr && X.ant ? sols(X.ant) : null;
    const abertas = apr ? biAplica(C.solicitacoes.filter(s => s.status === 'Pendente' || s.status === 'Aprovada'), D) : [];
    const decid = S.filter(s => s.decidida && s.status !== 'Pendente' && s.status !== 'Cancelada');
    const tAprov = media(decid.map(s => horas(s.criada, s.decidida)).filter(h => h != null && h >= 0));
    const tAtend = media(S.filter(s => s.atendEm && s.decidida).map(s => horas(s.decidida, s.atendEm)).filter(h => h != null && h >= 0));
    const aprovadas = S.filter(s => ['Aprovada', 'Atendida'].includes(s.status)), reduz = aprovadas.filter(s => s.itens.some(i => i.aprovada != null && i.aprovada < i.q));
    const rej = S.filter(s => s.status === 'Rejeitada');
    // requisições atendidas (S01), com ou sem aprovação: um fato por documento
    const docs = iv => { const g = {}; biMovs(iv, m => m.mov === 'S01').forEach(m => { const d = g[m.doc] = g[m.doc] || { doc: m.doc, data: m.data, dest: m.dest, pessoa: m.pessoa, vt: 0, n: 0 }; d.vt += m.vt; d.n++; }); return Object.values(g); };
    const rq = docs(X.iv), rqA = X.ant ? docs(X.ant) : null;
    const DR = { cc: { rot: 'Centro de custo', v: d => d.dest || '' }, pessoa: { rot: 'Pessoa', v: d => d.pessoa || '' }, comp: BI_DIM.comp, mes: BI_DIM.mes };
    const jan = biJanela(X.iv, (biEstado().grp.rSerie || 'comp') === 'comp'), rqS = docs(jan);
    // atendimento: prazo (até ficar pronta ou ser entregue), entrega completa de uma vez, tempos e pendências
    const E = etp ? S.filter(s => s.etapa || s.entregas.length) : [], EA = etp && SA ? SA.filter(s => s.etapa || s.entregas.length) : null;
    const pct = (l, f) => l.length ? l.filter(f).length / l.length * 100 : null, pc = v => v == null ? '—' : qtd(Math.round(v)) + '%';
    const noPrazo = l => pct(l.filter(s => s.prazo && (s.completaEm || reqAtrasada(s))), s => s.completaEm && s.completaEm.slice(0, 16) <= s.prazo.slice(0, 16));
    const deUma = l => pct(l.filter(s => s.status === 'Atendida'), s => s.entregas.filter(e => !e.est).length === 1 && !s.itens.some(i => i.canc > 0 || i.falta > 0));
    const tPronta = l => media(l.map(s => horas(s.criada, s.prontaEm)).filter(h => h != null && h >= 0)), tRet = l => media(l.filter(s => s.entregas.some(e => e.pos || String(e.em).slice(0, 16) !== String(s.prontaEm).slice(0, 16))).map(s => { const e = s.entregas.find(x => !x.est); return e ? horas(s.prontaEm, e.em) : null; }).filter(h => h != null && h >= 0));
    const comPend = abertas.filter(s => nPend(s)), velha = comPend.map(s => dias(String(s.criada).slice(0, 10), hojeStr())).sort((a, b) => b - a)[0];
    const fD = iv => C.faltas.filter(f => dentroIv(String(f.em).slice(0, 10), iv)), fP = fD(X.iv);
    const agora = hojeStr() + 'T' + new Date().toTimeString().slice(0, 8);
    const tAb = apr ? tabela('biReqAb', [
      { t: 'Nº', k: s => s.num, h: s => '<strong>' + esc(s.num) + '</strong>' }, { t: 'Criada em', k: s => s.criada, h: s => fmtD(String(s.criada).slice(0, 10)) + ' ' + String(s.criada).slice(11, 16) },
      { t: 'Solicitante', k: s => s.solicitante, h: s => esc(s.solicitante) }, { t: 'Centro de custo', k: s => s.dest, h: s => esc(s.dest || '') },
      { t: 'Itens', num: 1, k: s => s.itens.length, h: s => qtd(s.itens.length) }, { t: 'Situação', k: s => s.status, h: s => '<span class="selo ' + (s.status === 'Pendente' ? 'repor' : 'maximo') + '">' + esc(s.status) + '</span>' },
      { t: 'Esperando há', num: 1, k: s => horas(s.status === 'Pendente' ? s.criada : s.decidida, agora) || 0, h: s => dur(horas(s.status === 'Pendente' ? s.criada : s.decidida, agora)) }
    ], abertas, { clique: () => irRota(rotaReqs()), limite: 100 }) : null;
    const html = '<div class="kpis">' +
      (etp ? kpiC('Prontas no prazo', pc(noPrazo(E)), 'prontas ou entregues até o prazo', noPrazo(E) || 0, EA && noPrazo(EA), X) + kpiC('Completas de uma vez', pc(deUma(E)), 'entregues sem falta e sem corte', deUma(E) || 0, EA && deUma(EA), X) +
        kpiC('Do pedido até pronta', dur(tPronta(E)), 'média', tPronta(E) || 0, EA && tPronta(EA), X, { inverso: true }) + kpiC('De pronta até a retirada', dur(tRet(E)), 'média das que esperaram retirada', tRet(E) || 0, EA && tRet(EA), X, { inverso: true }) +
        kpiC('Em falta agora', qtd(comPend.length), comPend.length ? 'a mais antiga: ' + (velha ? velha + (velha > 1 ? ' dias' : ' dia') : 'de hoje') : 'nada em falta', 0, null, X, { cls: comPend.length ? 'atencao' : '' }) + kpiC('Faltas no período', qtd(fP.length), qtd(fP.filter(f => f.tipo === 'Divergência').length) + ' por divergência de estoque', fP.length, X.ant && fD(X.ant).length, X, { inverso: true }) : '') +
      (apr ? kpiC('Abertas agora', qtd(abertas.length), qtd(abertas.filter(s => s.status === 'Pendente').length) + ' para aprovar · ' + qtd(abertas.filter(s => s.status === 'Aprovada').length) + ' para atender', 0, null, X, { cls: abertas.length ? 'atencao' : '', ir: 'requisicao' }) +
        kpiC('Solicitações no período', qtd(S.length), qtd(S.filter(s => s.status === 'Atendida').length) + ' atendidas', S.length, SA && SA.length, X) +
        (!exigeAprovacao() ? '' : kpiC('Tempo até aprovar', dur(tAprov), 'média, da criação à decisão', tAprov || 0, SA && media(SA.filter(s => s.decidida && s.status !== 'Pendente').map(s => horas(s.criada, s.decidida)).filter(h => h != null && h >= 0)), X, { inverso: true })) +
        (etp ? '' : kpiC('Tempo até atender', dur(tAtend), 'média, da aprovação à entrega', tAtend || 0, SA && media(SA.filter(s => s.atendEm && s.decidida).map(s => horas(s.decidida, s.atendEm)).filter(h => h != null && h >= 0)), X, { inverso: true })) +
        (!exigeAprovacao() ? '' : kpiC('Reduzidas', aprovadas.length ? qtd(Math.round(reduz.length / aprovadas.length * 100)) + '%' : '—', qtd(reduz.length) + ' aprovadas com quantidade menor', 0, null, X) +
        kpiC('Rejeitadas', S.length ? qtd(Math.round(rej.length / S.length * 100)) + '%' : '—', qtd(rej.length) + ' no período', 0, null, X)) : '') +
      kpiC('Requisições atendidas', qtd(rq.length), 'documentos S01 no período', rq.length, rqA && rqA.length, X, { ir: 'movimentacoes:Saída' }) +
      (semCusto() ? '' : kpiC('Valor requisitado', brlCurto(soma(rq, d => d.vt)), rq.length ? 'média ' + brl(soma(rq, d => d.vt) / rq.length) + ' por requisição' : 'S01 no período', soma(rq, d => d.vt), rqA && soma(rqA, d => d.vt), X, { inverso: true })) +
      '</div><div class="grade g2">' +
      (apr ? quadro({ id: 'rSit', tit: 'Solicitações do período por situação', dados: S, D, dims: ['status'], padrao: 'status', med: () => 1, tipo: 'rosca', cores: { Atendida: '#80e0a7', Pendente: '#e0a43a', Aprovada: '#69b3e7', Rejeitada: '#b3261e', Cancelada: '#9aa5b8' } }) +
        quadro({ id: 'rPor', tit: 'Solicitações por…', dados: S, D, dims: etp ? ['cc', 'para', 'frente', 'pri', 'solicitante'] : ['cc', 'solicitante', 'pessoa'], padrao: 'cc', med: () => 1, fmt: qtd }) : '') +
      quadro({ id: 'rSerie', tit: 'Requisições atendidas nos últimos 6 períodos', dados: rqS, D: DR, dims: ['comp', 'mes'], padrao: 'comp', med: () => 1, fmt: qtd }) +
      quadro({ id: 'rDocs', tit: 'Requisições atendidas por…', dados: rq, D: DR, dims: ['cc', 'pessoa'], padrao: 'cc', med: semCusto() ? () => 1 : d => d.vt, fmt: semCusto() ? qtd : brl }) +
      '</div>' + (apr ? '<h2 class="secao" style="margin-top:28px">Abertas agora</h2><div id="tBiReqAb">' + tAb.html + '</div>' : '<p class="nota" style="margin-top:14px">A aprovação de requisições está desligada: os indicadores usam só as requisições atendidas (S01).</p>');
    return { html, D: Object.assign({}, D, DR), ligar: () => { if (tAb) ligarTabela($('#tBiReqAb'), tAb); } };
  }

  // ---------- Inventário ----------
  function biInventario(X) {
    const f = X.f;
    const conc = C.invs.filter(i => i.status === 'Concluído' && (!f.fam || !i.fam || i.fam === f.fam));
    const noP = conc.filter(i => dentroIv(i.data, X.iv)), noA = X.ant ? conc.filter(i => dentroIv(i.data, X.ant)) : null;
    const aj = biMovs(X.iv, m => m.mov === 'A01' || m.mov === 'A02'), ajA = X.ant ? biMovs(X.ant, m => m.mov === 'A01' || m.mov === 'A02') : null;
    const sc = semCusto(), VJ = sc ? m => (m.mov === 'A01' ? 1 : -1) * m.q : m => (m.mov === 'A01' ? 1 : -1) * m.vt;
    const sobra = soma(aj.filter(m => m.mov === 'A01'), VJ), falta = -soma(aj.filter(m => m.mov === 'A02'), VJ);
    const ult = conc[0];
    const DI = { inv: { rot: 'Inventário', v: i => i.data + ' ' + i.id, txt: k => fmtD(k.slice(0, 10)) + ' · ' + k.slice(11), ordem: 1 } };
    const okIds = new Set(conc.map(i => i.id)), div = {};
    C.invItens.forEach(x => { if (okIds.has(x['Inventário']) && Math.abs(num(x['Diferença'])) > 1e-9) { const c = String(x['Código']); div[c] = (div[c] || 0) + 1; } });
    const divF = Object.keys(div).filter(c => { const m = C.mapa[c]; return m && (!f.fam || m.fam === f.fam) && (!f.mat || c === f.mat); }).map(c => ({ cod: c, n: div[c] }));
    const venc = C.mats.filter(m => m.ativo && m.saldo > 0 && C.abc[m.cod] && C.abc[m.cod].vencido && (!f.fam || m.fam === f.fam)).map(m => Object.assign({ m }, C.abc[m.cod]));
    const tVenc = tabela('biRot', [
      { t: 'Classe', k: x => x.classe, h: x => '<strong>' + esc(x.classe) + '</strong>' }, { t: 'Material', k: x => x.m.cod, h: x => esc(x.m.cod + ' · ' + x.m.desc) },
      { t: 'Última contagem', k: x => x.ult || '', h: x => x.ult ? fmtD(x.ult) : '<span class="nota">nunca</span>' }, { t: 'Deveria contar em', k: x => x.prox || '', h: x => x.prox ? fmtD(x.prox) : '—' }
    ], venc, { clique: x => abrirKardex(x.m), limite: 100, ordem: { c: 3, d: 1 } });
    const html = '<div class="kpis">' +
      kpiC('Acuracidade', ult ? qtd(ult.acur) + '%' : '—', ult ? 'último inventário · ' + fmtD(ult.data) : 'nenhum inventário concluído', 0, null, X, { cls: ult && ult.acur < 95 ? 'atencao' : '', ir: 'inventario' }) +
      kpiC('Acuracidade média', noP.length ? qtd(Math.round(media(noP.map(i => i.acur)) * 10) / 10) + '%' : '—', qtd(noP.length) + ' inventário(s) no período', noP.length ? media(noP.map(i => i.acur)) : 0, noA && noA.length ? media(noA.map(i => i.acur)) : null, X) +
      kpiC('Itens com divergência', qtd(soma(noP, i => i.diverg)), 'de ' + qtd(soma(noP, i => i.contados)) + ' contados no período', soma(noP, i => i.diverg), noA && soma(noA, i => i.diverg), X, { inverso: true }) +
      kpiC('Ajuste líquido', (sc ? qtd : brlCurto)(sobra - falta), 'sobras ' + (sc ? qtd : brl)(sobra) + ' · faltas ' + (sc ? qtd : brl)(falta), sobra - falta, ajA && soma(ajA, VJ), X) +
      kpiC('Rotativo vencido', qtd(venc.length), 'itens com saldo e contagem atrasada', 0, null, X, { cls: venc.length ? 'atencao' : '' }) +
      kpiC('Em andamento', qtd(C.invAbertos.length), C.invAbertos.map(i => i.id + ' · ' + i.status).slice(0, 2).join(' · ') || 'nenhum', 0, null, X, { ir: C.invAbertos.length ? 'inventario' : '' }) +
      '</div><div class="grade g2">' +
      quadro({ id: 'iAcur', tit: 'Acuracidade por inventário', dados: conc.slice(0, 12), D: DI, dims: ['inv'], padrao: 'inv', med: i => i.acur, fmt: v => qtd(Math.round(v * 10) / 10) + '%', filtra: false, nota: 'Últimos 12 inventários concluídos.' }) +
      quadro({ id: 'iAj', tit: 'Ajustes de inventário no período por…', dados: aj, dims: ['fam', 'mat', 'dep', 'mov'], padrao: 'fam', med: VJ, fmt: sc ? qtd : brl, nota: 'Sobras (A01) positivas, faltas (A02) negativas.' }) +
      quadro({ id: 'iDiv', tit: 'Materiais que mais divergem', dados: divF, D: { mat: { rot: 'Material', v: x => x.cod, txt: BI_DIM.mat.txt } }, dims: ['mat'], padrao: 'mat', med: x => x.n, fmt: v => qtd(v) + ' vez(es)', nota: 'Quantas vezes o material teve diferença nos inventários concluídos.' }) +
      quadro({ id: 'iRot', tit: 'Rotativo vencido por classe', dados: venc, D: { classe: { rot: 'Classe', v: x => x.classe, txt: c => 'Classe ' + c } }, dims: ['classe'], padrao: 'classe', med: () => 1, tipo: 'rosca', filtra: false }) +
      '</div><h2 class="secao" style="margin-top:28px">Rotativo vencido</h2><p class="nota">Curva ABC: contagem a cada ' + esc(String(C.cfg['Inventário rotativo: dias entre contagens A/B/C'] || '30/90/180')) + ' dias.</p><div id="tBiRot">' + tVenc.html + '</div>';
    return { html, D: BI_DIM, ligar: () => ligarTabela($('#tBiRot'), tVenc) };
  }
  // ------------------------------------------------------------------ PAINEL · EPI
  function mediana(v) { if (!v.length) return null; const a = v.slice().sort((x, y) => x - y); const k = Math.floor(a.length / 2); return a.length % 2 ? a[k] : (a[k - 1] + a[k]) / 2; }
  function media(v) { return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null; }
  const d1 = v => v == null ? '—' : qtd(Math.round(v * 10) / 10);

  /** Análise de EPI: mesma regra da análise das fichas (intervalo entre entregas do mesmo tipo para a mesma pessoa ÷ quantidade). */
  function analiseEPI() {
    const funcaoDe = {}; C.pessoas.forEach(p => { funcaoDe[String(p.nome).trim().toLowerCase()] = p.funcao || '(sem função)'; });
    const ents = C.movs.filter(m => m.ativo && (m.tipo === 'Saída' || m.tipo === 'Entrega histórica') && m.pessoa && m.mov !== 'S03' && ehEPI(m.fam));
    const primeira = {};
    ents.forEach(m => { const k = m.pessoa; if (!primeira[k] || m.data < primeira[k]) primeira[k] = m.data; });
    ents.forEach(m => {
      m.funcao = funcaoDe[String(m.pessoa).trim().toLowerCase()] || '(sem função)';
      m.kit = m.motivo === 'Kit de admissão' || (!m.motivo && dias(primeira[m.pessoa], m.data) <= 15);
      const c = C.mapaCA[m.ca];
      m.custo = m.vt || (c ? c.preco * m.q : 0);
    });
    // intervalos por pessoa × tipo (família); entregas no mesmo dia viram uma só
    const grupos = {};
    ents.forEach(m => { const k = m.pessoa + '|' + m.fam; (grupos[k] = grupos[k] || []).push(m); });
    const intervalos = [], ultimas = [];
    Object.keys(grupos).forEach(k => {
      const porDia = {};
      grupos[k].forEach(m => { const g = porDia[m.data] = porDia[m.data] || { data: m.data, q: 0, cas: new Set(), pessoa: m.pessoa, fam: m.fam, funcao: m.funcao }; g.q += m.q; if (m.ca) g.cas.add(m.ca); });
      const seq = Object.values(porDia).sort((a, b) => a.data.localeCompare(b.data));
      for (let i = 0; i < seq.length - 1; i++) {
        const a = seq[i], b = seq[i + 1];
        const dd = dias(a.data, b.data);
        const rodizio = RODIZIO.test(a.fam) && dias(primeira[a.pessoa], a.data) <= 30;
        intervalos.push({ pessoa: a.pessoa, funcao: a.funcao, fam: a.fam, ca: a.cas.size === 1 ? Array.from(a.cas)[0] : '', de: a.data, ate: b.data, q: a.q, dias: dd, porUnid: dd / a.q, valido: !rodizio && a.q > 0 && dd > 0 });
      }
      const u = seq[seq.length - 1];
      ultimas.push({ pessoa: u.pessoa, funcao: u.funcao, fam: u.fam, data: u.data, q: u.q, ca: Array.from(u.cas).join(', ') });
    });
    return { ents, intervalos, ultimas, primeira };
  }

  function biEPI(X) {
    const F = { fam: X.f.fam || '', funcao: X.f.funcao || '', pessoa: X.f.pessoa || '', cc: X.f.cc || '', aberto: (UI.epiAberto = UI.epiAberto || {}) };
    const iv = X.iv;
    const dentro = d => (!iv.de || d >= iv.de) && (!iv.ate || d <= iv.ate);
    const A = analiseEPI();
    const filtroF = x => (!F.fam || x.fam === F.fam) && (!F.funcao || x.funcao === F.funcao) && (!F.pessoa || x.pessoa === F.pessoa);
    const ents = A.ents.filter(m => dentro(m.data) && filtroF(m) && (!F.cc || m.dest === F.cc));
    const ints = A.intervalos.filter(i => i.valido && dentro(i.de) && filtroF(i));
    const fams = Array.from(new Set(A.ents.map(m => m.fam))).sort();
    const funcoes = Array.from(new Set(C.pessoas.map(p => p.funcao).filter(Boolean))).sort();
    const unid = ents.reduce((s, m) => s + m.q, 0), custo = ents.reduce((s, m) => s + m.custo, 0);
    const repo = ents.filter(m => !m.kit);
    const pessoasN = new Set(ents.map(m => m.pessoa)).size;

    // durabilidade por tipo (e por CA dentro do tipo)
    const porFam = {};
    ints.forEach(i => { (porFam[i.fam] = porFam[i.fam] || []).push(i); });
    const linhasFam = Object.keys(porFam).sort().map(f => {
      const v = porFam[f].map(i => i.porUnid);
      const porCA = {};
      porFam[f].forEach(i => { if (i.ca) (porCA[i.ca] = porCA[i.ca] || []).push(i.porUnid); });
      const ue = ents.filter(m => m.fam === f);
      return { fam: f, n: v.length, med: mediana(v), avg: media(v), min: Math.min.apply(null, v), max: Math.max.apply(null, v), unid: ue.reduce((s, m) => s + m.q, 0), pessoas: new Set(ue.map(m => m.pessoa)).size,
        cas: Object.keys(porCA).map(ca => { const c = C.mapaCA[ca] || {}; const md = mediana(porCA[ca]); return { ca, fab: c.fab || '', preco: c.preco || 0, n: porCA[ca].length, med: md, avg: media(porCA[ca]), cdia: md ? (c.preco || 0) / md : null }; })
          .sort((a, b) => (a.cdia == null) - (b.cdia == null) || a.cdia - b.cdia) };
    });
    // tipos sem intervalo ainda
    fams.filter(f => (!F.fam || f === F.fam) && !porFam[f]).forEach(f => linhasFam.push({ fam: f, n: 0, med: null, avg: null, unid: ents.filter(m => m.fam === f).reduce((s, m) => s + m.q, 0), pessoas: new Set(ents.filter(m => m.fam === f).map(m => m.pessoa)).size, cas: [] }));
    const medFam = {}; linhasFam.forEach(l => { medFam[l.fam] = l.med; });

    // por função
    const porFun = {};
    ents.forEach(m => { const f = porFun[m.funcao] = porFun[m.funcao] || { funcao: m.funcao, pessoas: new Set(), unid: 0, custo: 0, repo: 0, ints: [] }; f.pessoas.add(m.pessoa); f.unid += m.q; f.custo += m.custo; if (!m.kit) f.repo += m.custo; });
    ints.forEach(i => { if (porFun[i.funcao]) porFun[i.funcao].ints.push(i.porUnid); });

    // por pessoa (custo de reposição por 30 dias no período)
    const porPes = {};
    ents.forEach(m => { const p = porPes[m.pessoa] = porPes[m.pessoa] || { pessoa: m.pessoa, funcao: m.funcao, unid: 0, custo: 0, repo: 0, repoU: 0, entregas: 0, ultima: '' }; p.unid += m.q; p.custo += m.custo; p.entregas++; if (!m.kit) { p.repo += m.custo; p.repoU += m.q; } if (m.data > p.ultima) p.ultima = m.data; });
    const fimP = iv.ate || C.hoje;
    Object.values(porPes).forEach(p => {
      const ini = [iv.de, A.primeira[p.pessoa]].filter(Boolean).sort().pop();
      p.dias = Math.max(dias(ini, fimP) + 1, 1);
      p.repo30 = p.repo / p.dias * 30;
      const meus = ints.filter(i => i.pessoa === p.pessoa).map(i => i.porUnid);
      p.dur = mediana(meus);
    });
    const mediaFun = {};
    Object.values(porPes).forEach(p => { (mediaFun[p.funcao] = mediaFun[p.funcao] || []).push(p.repo30); });
    Object.keys(mediaFun).forEach(k => { mediaFun[k] = media(mediaFun[k]); });

    // troca prevista (próximos 15 dias) pela mediana do tipo
    const ativos = new Set(C.pessoas.filter(p => p.ativo).map(p => p.nome));
    const prev = A.ultimas.filter(u => ativos.has(u.pessoa) && filtroF(u) && medFam[u.fam]).map(u => Object.assign({ prevista: somaDias(u.data, Math.round(medFam[u.fam] * u.q)) }, u))
      .filter(u => u.prevista <= somaDias(C.hoje, C.alertaTroca)).sort((a, b) => a.prevista.localeCompare(b.prevista));
    const casAlerta = C.cas.filter(c => c.ativo && c.validade && dias(C.hoje, c.validade) <= C.alertaCA);
    const casSemVal = C.cas.filter(c => c.ativo && !c.validade).length;

    const tFam = '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Tipo de EPI</th><th class="sem-ordem num">Unid. entregues</th><th class="sem-ordem num">Pessoas</th><th class="sem-ordem num">Intervalos</th><th class="sem-ordem num">Durabilidade mediana</th><th class="sem-ordem num">Média</th><th class="sem-ordem num">Mín.–máx.</th><th class="sem-ordem">CAs</th></tr></thead><tbody>' +
      linhasFam.map(l => '<tr class="clicavel" data-fam="' + esc(l.fam) + '"><td><strong>' + esc(l.fam.replace(/^EPI\s*-\s*/i, '')) + '</strong></td><td class="num">' + qtd(l.unid) + '</td><td class="num">' + qtd(l.pessoas) + '</td><td class="num">' + qtd(l.n) + (l.n && l.n < 5 ? ' <span class="nota">indicativo</span>' : '') + '</td>' +
        '<td class="num"><strong>' + (l.med == null ? '—' : d1(l.med) + ' dias') + '</strong></td><td class="num">' + (l.avg == null ? '—' : d1(l.avg)) + '</td><td class="num">' + (l.n ? d1(l.min) + '–' + d1(l.max) : '—') + '</td>' +
        '<td>' + (l.cas.length ? (F.aberto[l.fam] ? '▲ ' : '▼ ') + l.cas.length + ' CA(s)' : '<span class="nota">sem intervalo ainda</span>') + '</td></tr>' +
        (F.aberto[l.fam] ? l.cas.map(c => '<tr style="background:#f7f9fd"><td style="padding-left:28px">CA <strong>' + esc(c.ca) + '</strong> · ' + esc(c.fab) + '</td><td class="num" colspan="2">preço ref. ' + brl(c.preco) + '</td><td class="num">' + c.n + '</td><td class="num">' + d1(c.med) + ' dias</td><td class="num">' + d1(c.avg) + '</td><td class="num" colspan="2"><strong>' + (c.cdia == null ? '—' : brl(c.cdia) + '/dia') + '</strong> <span class="nota">custo por dia de uso</span></td></tr>').join('') : '')
      ).join('') + '</tbody></table></div>';

    const tFun = tabela('epiFun', [
      { t: 'Função', k: r => r.funcao, h: r => esc(r.funcao) },
      { t: 'Pessoas', num: 1, k: r => r.pessoas.size, h: r => qtd(r.pessoas.size) },
      { t: 'Unid. entregues', num: 1, k: r => r.unid, h: r => qtd(r.unid) },
      { t: 'Custo total', num: 1, k: r => r.custo, h: r => brl(r.custo) },
      { t: 'Custo reposição', num: 1, k: r => r.repo, h: r => brl(r.repo) },
      { t: 'Durabilidade mediana (todos os EPIs)', num: 1, k: r => mediana(r.ints) || 0, h: r => r.ints.length ? d1(mediana(r.ints)) + ' dias' : '—' }
    ], Object.values(porFun), { ordem: { c: 4, d: -1 } });

    const tPes = tabela('epiPes', [
      { t: 'Pessoa', k: r => r.pessoa, h: r => '<strong>' + esc(r.pessoa) + '</strong>' },
      { t: 'Função', k: r => r.funcao, h: r => esc(r.funcao) },
      { t: 'Entregas', num: 1, k: r => r.entregas, h: r => qtd(r.entregas) },
      { t: 'Unid.', num: 1, k: r => r.unid, h: r => qtd(r.unid) },
      { t: 'Custo total', num: 1, k: r => r.custo, h: r => brl(r.custo) },
      { t: 'Custo reposição / 30 dias', num: 1, k: r => r.repo30, h: r => '<strong>' + brl(r.repo30) + '</strong>' + (mediaFun[r.funcao] && r.repo30 > 1.5 * mediaFun[r.funcao] && r.repo30 > 0 ? ' <span class="selo repor" title="Mais de 1,5× a média da função">acima da função</span>' : '') },
      { t: 'Durabilidade mediana', num: 1, k: r => r.dur || 0, h: r => r.dur == null ? '—' : d1(r.dur) + ' dias' },
      { t: 'Última entrega', k: r => r.ultima, h: r => fmtD(r.ultima) },
      { t: '', h: r => '<button class="btn peq" type="button" data-ficha="' + esc(r.pessoa) + '">Ficha de EPI</button>' }
    ], Object.values(porPes), { ordem: { c: 5, d: -1 }, limite: 300 });

    const tPrev = tabela('epiPrev', [
      { t: 'Troca prevista', k: r => r.prevista, h: r => (r.prevista < C.hoje ? '<span class="selo repor">' + fmtD(r.prevista) + '</span>' : fmtD(r.prevista)) },
      { t: 'Pessoa', k: r => r.pessoa, h: r => esc(r.pessoa) },
      { t: 'Tipo de EPI', k: r => r.fam, h: r => esc(r.fam.replace(/^EPI\s*-\s*/i, '')) },
      { t: 'Última entrega', k: r => r.data, h: r => fmtD(r.data) + ' · ' + qtd(r.q) + ' unid.' + (r.ca ? ' · CA ' + esc(r.ca) : '') }
    ], prev, { limite: 100 });

    const sc = semCusto(), VC = sc ? m => m.q : m => m.custo;
    const entsA = X.ant ? A.ents.filter(m => dentroIv(m.data, X.ant) && filtroF(m) && (!F.cc || m.dest === F.cc)) : null;
    const higi = biMovs(iv, m => m.mov === 'E04'), conv = biMovs(iv, m => m.mov === 'S03');
    const porCompE = (biEstado().grp.epSerie || 'comp') === 'comp', janE = biJanela(iv, porCompE);
    const serieE = A.ents.filter(m => dentroIv(m.data, janE) && filtroF(m) && (!F.cc || m.dest === F.cc));
    const DE = {
      comp: BI_DIM.comp, mes: BI_DIM.mes, fam: { rot: 'Tipo de EPI', v: m => m.fam || '', txt: semEPI }, funcao: { rot: 'Função', v: m => m.funcao || '' },
      pessoa: { rot: 'Pessoa', v: m => m.pessoa || '' }, ca: { rot: 'CA', v: m => m.ca || '', txt: c => 'CA ' + c + (C.mapaCA[c] ? ' · ' + C.mapaCA[c].fab : '') }, cc: { rot: 'Centro de custo', v: m => m.dest || '' },
      kit: { rot: 'Motivo', v: m => m.kit ? 'Kit de admissão' : 'Reposição' }
    };
    const html = '<div class="kpis">' +
      kpiC('Entregas de EPI', qtd(ents.length), qtd(unid) + ' unidades', ents.length, entsA && entsA.length, X) +
      kpiC('Pessoas atendidas', qtd(pessoasN), 'no período', pessoasN, entsA && new Set(entsA.map(m => m.pessoa)).size, X) +
      (sc ? '' : kpiC('Custo total', brlCurto(custo), 'preço de referência do CA ou custo médio', custo, entsA && soma(entsA, m => m.custo), X, { inverso: true }) +
        kpiC('Custo de reposição', brlCurto(repo.reduce((s, m) => s + m.custo, 0)), 'sem o kit de admissão', repo.reduce((s, m) => s + m.custo, 0), entsA && soma(entsA.filter(m => !m.kit), m => m.custo), X, { inverso: true })) +
      kpiC('Higienização', qtd(soma(higi, m => m.q)), unid ? qtd(Math.round(soma(higi, m => m.q) / unid * 100)) + '% das unidades entregues voltaram (E04)' : 'devoluções E04 no período', 0, null, X) +
      kpiC('Convidados', qtd(conv.length), sc ? 'entregas S03 no período' : brl(soma(conv, m => m.vt)) + ' em entregas S03', 0, null, X) +
      kpiC('Trocas previstas', qtd(prev.length), 'nos próximos ' + C.alertaTroca + ' dias', 0, null, X, { cls: prev.length ? 'atencao' : '' }) +
      kpiC('CAs vencendo', qtd(casAlerta.length), casSemVal ? casSemVal + ' CA(s) sem validade cadastrada' : 'em ' + C.alertaCA + ' dias', 0, null, X, { cls: casAlerta.length ? 'alerta' : '' }) +
      '</div><div class="grade g2">' +
      quadro({ id: 'epSerie', tit: (sc ? 'Unidades de EPI' : 'Custo de EPI') + ' nos últimos 6 períodos', dados: serieE, D: DE, dims: ['comp', 'mes'], padrao: 'comp', med: VC, fmt: fmtV(), curto: curtoV() }) +
      quadro({ id: 'epPor', tit: (sc ? 'Unidades' : 'Custo') + ' de EPI por…', dados: ents, D: DE, dims: ['funcao', 'fam', 'pessoa', 'ca', 'cc'], padrao: 'funcao', med: VC, fmt: fmtV() }) +
      quadro({ id: 'epKit', tit: 'Kit de admissão × reposição', dados: ents, D: DE, dims: ['kit'], padrao: 'kit', med: VC, fmt: fmtV(), curto: curtoV(), tipo: 'rosca', filtra: false, cores: { 'Kit de admissão': '#69b3e7', 'Reposição': '#0047bb' } }) +
      quadro({ id: 'epUni', tit: 'Unidades entregues por…', dados: ents, D: DE, dims: ['fam', 'ca', 'funcao', 'pessoa'], padrao: 'fam', med: m => m.q, fmt: qtd }) +
      '</div><p class="nota" style="margin-top:8px">Inclui as entregas históricas das fichas; entregas a convidados (S03) ficam fora da análise por pessoa.</p>' +
      '<h2 class="secao">Durabilidade por tipo de EPI</h2><p class="nota">Dias de uso por unidade = intervalo entre duas entregas do mesmo tipo para a mesma pessoa ÷ quantidade entregue. A última entrega de cada pessoa ainda está em uso e não entra na conta. Macacão e jaqueta dos 30 primeiros dias (kit de rodízio) não contam. Clique num tipo para ver por CA e o custo por dia.</p>' +
      tFam +
      '<div class="grade g2" style="margin-top:24px">' +
      '<div><h2 class="secao">Por função</h2><div id="tEpiFun">' + tFun.html + '</div></div>' +
      '<div><h2 class="secao">Troca prevista · próximos ' + C.alertaTroca + ' dias</h2><p class="nota">Última entrega + durabilidade mediana do tipo. Ajuda a separar o material com antecedência.</p><div id="tEpiPrev">' + tPrev.html + '</div></div>' +
      '</div>' +
      '<h2 class="secao" style="margin-top:28px">Consumo por pessoa</h2><p class="nota">Custo de reposição = entregas fora do kit de admissão, por 30 dias de contrato no período. "Acima da função" = mais de 1,5× a média da mesma função.</p><div id="tEpiPes">' + tPes.html + '</div>' +
      (casAlerta.length ? '<h2 class="secao" style="margin-top:28px">CAs vencidos ou vencendo</h2>' + '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">CA</th><th class="sem-ordem">Tipo</th><th class="sem-ordem">Fabricante</th><th class="sem-ordem">Validade</th></tr></thead><tbody>' + casAlerta.map(c => '<tr><td><strong>' + esc(c.ca) + '</strong></td><td>' + esc(c.tipo) + '</td><td>' + esc(c.fab) + '</td><td>' + seloSit(c.validade < C.hoje ? 'Vencido' : 'Vencendo') + ' ' + fmtD(c.validade) + '</td></tr>').join('') + '</tbody></table></div>' : '');

    return { html, D: Object.assign({ fam: BI_DIM.fam, cc: BI_DIM.cc }, { funcao: { rot: 'Função', v: m => m.funcao || '' }, pessoa: { rot: 'Pessoa', v: m => m.pessoa || '' } }), ligar: el => {
      $$('[data-fam]', el).forEach(tr => tr.onclick = () => { F.aberto[tr.dataset.fam] = !F.aberto[tr.dataset.fam]; renderPainel(); });
      ligarTabela($('#tEpiFun'), tFun); ligarTabela($('#tEpiPrev'), tPrev); ligarTabela($('#tEpiPes'), tPes);
      $$('[data-ficha]', el).forEach(b => b.onclick = () => abrirFichaEPI(b.dataset.ficha));
    } };
  }

  // ------------------------------------------------------------------ FICHA DE EPI (NR-6) por pessoa
  // Ficha de EPI por pessoa: escolhe a pessoa e abre a ficha para imprimir
  function renderFichaEpi() {
    const el = $('#aba-fichaEpi');
    const ent = {}; C.movs.forEach(m => { if (m.ativo && ehEntregaEPI(m.fam) && m.mov !== 'S03' && (m.tipo === 'Saída' || m.tipo === 'Entrega histórica')) { const e = ent[m.pessoa] = ent[m.pessoa] || { n: 0, ult: '' }; e.n++; if (m.data > e.ult) e.ult = m.data; } });
    const lista = C.pessoas.filter(p => p.ativo || ent[p.nome]);
    el.innerHTML = '<div class="painel"><h3>Ficha de EPI</h3><div class="form-grade">' +
      '<div class="campo largo"><label>Pessoa</label><select id="fiPessoa"><option value="">Selecione…</option>' + lista.map(p => '<option value="' + esc(p.nome) + '">' + esc(p.nome + (p.funcao ? ' · ' + p.funcao : '') + (ent[p.nome] ? ' · ' + ent[p.nome].n + ' entrega(s)' : ' · sem entregas')) + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>&nbsp;</label><button class="btn prim" type="button" id="fiAbrir">Abrir ficha</button></div></div>' +
      '<p class="nota">A ficha mostra todas as entregas e devoluções de EPI da pessoa, com CA e assinatura, pronta para imprimir ou salvar em PDF.</p></div>' +
      '<div class="tab-wrap" style="margin-top:16px"><table><thead><tr><th class="sem-ordem">Pessoa</th><th class="sem-ordem">Função</th><th class="sem-ordem num">Entregas</th><th class="sem-ordem">Última entrega</th><th class="sem-ordem"></th></tr></thead><tbody>' +
      lista.filter(p => ent[p.nome]).map(p => '<tr><td><strong>' + esc(p.nome) + '</strong></td><td>' + esc(p.funcao || '') + '</td><td class="num">' + ent[p.nome].n + '</td><td>' + fmtD(ent[p.nome].ult) + '</td><td><button class="btn peq" type="button" data-ficha="' + esc(p.nome) + '">Ficha de EPI</button></td></tr>').join('') +
      '</tbody></table></div>';
    $('#fiAbrir').onclick = () => { const p = $('#fiPessoa').value; if (!p) { toast('Escolha a pessoa.', 'erro'); return; } abrirFichaEPI(p); };
    $$('[data-ficha]', el).forEach(b => b.onclick = () => abrirFichaEPI(b.dataset.ficha));
  }

  async function abrirFichaEPI(pessoa) {
    const p = C.pessoas.find(x => x.nome === pessoa) || { nome: pessoa };
    const movs = C.movs.filter(m => m.ativo && m.pessoa === pessoa && ehEntregaEPI(m.fam) && ['Saída', 'Entrega histórica', 'Devolução', 'Devolução p/ descarte'].includes(m.tipo))
      .sort((a, b) => a.data.localeCompare(b.data) || String(a.id).localeCompare(String(b.id)));
    const ids = Array.from(new Set(movs.map(m => m.aceite).filter(a => /^A\d+$/.test(a))));
    let ass = {};
    if (ids.length) { const r = await enviar('assinaturas', { ids }); if (r.ok) ass = r.assinaturas || {}; }
    const linhas = movs.map(m => {
      const a = ass[m.aceite];
      const aceite = a ? '<img class="assin-img" src="' + a.imagem + '" alt="assinatura"><span class="nota">' + esc(fmtD(a.data) + ' ' + String(a.data || '').slice(11, 16)) + '</span>'
        : m.aceite ? esc(m.aceite) : (m.tipo.startsWith('Devolução') ? '<span class="nota">—</span>' : '<span class="nota">sem aceite</span>');
      return '<tr><td>' + fmtD(m.data) + '</td><td>' + esc(({ H01: 'Entrega (histórico)', S02: 'Entrega', S03: 'Entrega a convidado', S01: 'Requisição' })[m.mov] || (m.tipo === 'Entrega histórica' ? 'Entrega (histórico)' : m.tipo)) + '</td><td>' + esc(m.desc) + '</td><td>' + esc(m.ca || '—') + '</td><td class="num">' + qtd(m.q) + ' ' + esc(m.un) + '</td><td>' + esc(m.motivo || '') + '</td><td>' + aceite + '</td></tr>';
    }).join('');
    const html = '<div class="ficha-epi">' +
      '<div style="background:#fff;color:#0047bb;padding:12px 4px;display:flex;align-items:center;gap:16px;border-bottom:3px solid #80e0a7"><img src="assets/tpc-logo-azul.png" style="height:34px" alt="TPC"><div><div style="font-weight:700;letter-spacing:.04em">FICHA DE CONTROLE DE ENTREGA DE EPI</div><div style="font-size:12px;color:#1d1d1b">Pronto Express Logística S.A. · ' + esc(C.cfg['Nome da operação'] || '') + '</div></div></div>' +
      '<table style="margin:12px 0"><tbody><tr><td><strong>Funcionário:</strong> ' + esc(p.nome) + '</td><td><strong>Matrícula:</strong> ' + esc(p.matricula || '') + '</td><td><strong>Função:</strong> ' + esc(p.funcao || '') + '</td></tr></tbody></table>' +
      '<p class="nota">Declaração (NR-6): o funcionário declara ter recebido gratuitamente os EPIs abaixo, comprometendo-se a usá-los apenas para a finalidade a que se destinam, responsabilizar-se por sua guarda e conservação, comunicar qualquer alteração que os torne impróprios ao uso e devolvê-los quando solicitado. O aceite de cada entrega feita pelo sistema é a assinatura na tela, com data e hora; as entregas anteriores estão nas fichas físicas indicadas.</p>' +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Data</th><th class="sem-ordem">Movimento</th><th class="sem-ordem">EPI</th><th class="sem-ordem">CA</th><th class="sem-ordem num">Qtd.</th><th class="sem-ordem">Motivo</th><th class="sem-ordem">Aceite</th></tr></thead><tbody>' +
      (linhas || '<tr><td colspan="7" class="vazio">Nenhuma entrega de EPI.</td></tr>') + '</tbody></table></div>' +
      '<p class="nota" style="margin-top:10px">Emitida em ' + fmtD(C.hoje) + ' pelo sistema de almoxarifado TPC.</p></div>';
    abrirModal('Ficha de EPI · ' + p.nome, html + '<div class="rodape-form"><button class="btn prim" type="button" id="fImp">Imprimir / salvar PDF</button></div>');
    $('#fImp').onclick = () => {
      const w = window.open('', '_blank');
      w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ficha de EPI · ' + esc(p.nome) + '</title><base href="' + location.href.replace(/[^/]*$/, '') + '"><link rel="stylesheet" href="assets/styles.css"><style>body{background:#fff;padding:16px}.tab-wrap{border:0}th{position:static}@page{size:A4 landscape;margin:10mm}</style></head><body>' + html + '</body></html>');
      w.document.close(); setTimeout(() => w.print(), 600);
    };
  }

  /** Trocas de EPI previstas (última entrega + durabilidade mediana do tipo × quantidade), para pessoas ativas. */
  function trocasPrevistas(diasAntes) {
    const A = analiseEPI(), porFam = {};
    A.intervalos.filter(i => i.valido).forEach(i => { (porFam[i.fam] = porFam[i.fam] || []).push(i.porUnid); });
    const ativos = new Set(C.pessoas.filter(p => p.ativo).map(p => p.nome)), lim = somaDias(C.hoje, diasAntes);
    return A.ultimas.filter(u => ativos.has(u.pessoa) && porFam[u.fam]).map(u => Object.assign({ prevista: somaDias(u.data, Math.round(mediana(porFam[u.fam]) * u.q)) }, u))
      .filter(u => u.prevista <= lim).sort((a, b) => a.prevista.localeCompare(b.prevista));
  }
  function casVencendo() { return C.cas.filter(c => c.ativo && c.validade && dias(C.hoje, c.validade) <= C.alertaCA).sort((a, b) => a.validade.localeCompare(b.validade)); }
  /** Quadro "Alertas de estoque" do painel: cada card some quando é zero. */
  function quadroAlertas(fam, x) {
    const cas = fam ? [] : casVencendo(), trocas = fam ? [] : trocasPrevistas(C.alertaTroca);
    const casVenc = cas.filter(c => c.validade < C.hoje).length;
    const card = (n, cls, rot, det, ir, acao) => n ? '<div class="alerta-card ' + cls + '"' + (ir ? ' data-ir="' + ir + '"' : '') + '><span class="n">' + qtd(n) + '</span><span class="l">' + esc(rot) + '</span><span class="d">' + esc(det) + '</span>' + (ir ? '<span class="v">' + esc(acao) + ' →</span>' : '') + '</div>' : '';
    const cards = card(x.zerados.length, 'vermelho', 'Zerados', 'itens sem saldo', 'estoque:Zerado', 'Ver itens') +
      card(x.abaixo.length, 'amarelo', 'Repor / abaixo do mínimo', 'no ponto de reposição', 'estoque:baixo', 'Ver itens') +
      card(x.lotes.length, x.lotes.some(l => l.dias < 0) ? 'vermelho' : 'amarelo', 'Lotes vencendo', 'vencidos ou em ' + C.alertaVal + ' dias', 'lotes', 'Ver lotes') +
      card(cas.length, casVenc ? 'vermelho' : 'amarelo', casVenc ? 'CA de EPI vencido' : 'CA de EPI vencendo', cas.slice(0, 2).map(c => 'CA ' + c.ca + ' · ' + fmtD(c.validade)).join(' · ') + (cas.length > 2 ? '…' : ''), verMod('cad_materiais') ? 'cadastros:cas' : '', 'Ver CAs') +
      card(trocas.length, 'azul', 'Troca de EPI prevista', 'próximos ' + C.alertaTroca + ' dias, pela durabilidade', 'painel:epi', 'Ver pessoas') +
      card(x.parados.length, 'azul', 'Itens parados', 'sem saída há ' + C.diasParado + '+ dias', 'estoque:Parado', 'Ver itens') +
      (verMod('quimicos') || verMod('cad_materiais') ? card(quimicosSemFds().length, 'vermelho', 'Químicos sem FDS', 'FDS obrigatória e nenhuma cadastrada: ' + quimicosSemFds().slice(0, 3).map(m => m.cod).join(', ') + (quimicosSemFds().length > 3 ? '…' : ''), verMod('quimicos') ? 'quimicos' : '', 'Ver') : '') +
      (fam ? '' : (() => {
        // só os tipos de empréstimo que o perfil acessa (ferramentas, equipamentos de apoio, EPC)
        const dvi = devolverInsp().filter(e => verMod(abaDoCod(e.cod)));
        const ui = C.unidades.filter(u => u.insp && u.insp !== 'ok' && verMod(abaDoCod(u.cod)));
        const prim = l => l.length ? abaDoCod(l[0].cod) + ':inspecoes' : '';
        return card(dvi.length, 'vermelho', 'Solicitar devolução', 'emprestados com inspeção/calibração vencida: ' + dvi.slice(0, 2).map(e => e.pat + ' · ' + (e.frente || e.pessoa)).join(' · ') + (dvi.length > 2 ? '…' : ''), prim(dvi), 'Ver') +
          card(ui.length, ui.some(u => inspBloq(u)) ? 'vermelho' : 'amarelo', 'Inspeção / calibração', ui.filter(u => inspBloq(u)).length + ' vencida(s) ou sem registro · ' + ui.filter(u => u.insp === 'vence').length + ' vencem em ' + C.alertaInsp + ' dias', prim(ui.filter(u => inspBloq(u)).concat(ui)), 'Ver unidades');
      })());
    return '<h3 class="alertas-tit">Alertas de estoque</h3>' + (cards ? '<div class="alertas-grade">' + cards + '</div>' : '<p class="nota">Nenhum alerta de estoque' + (fam ? ' nesta família' : '') + '.</p>');
  }
  // ------------------------------------------------------------------ SINO: o que precisa da ação de cada perfil
  function avisos() {
    const L = [];
    // atrasos e pedidos de devolução, separados por tela (cada perfil só vê o que acessa)
    Object.keys(ABA_EMP).filter(verMod).forEach(a => {
      const A = ABA_EMP[a];
      const atr = C.emprestimos.filter(e => e.atraso > 0 && abaDoCod(e.cod) === a).sort((x, y) => y.atraso - x.atraso);
      if (atr.length) L.push({ cls: 'vermelho', ic: 'ferr', tit: atr.length + ' ' + (atr.length > 1 ? A.itens : A.item) + ' com devolução atrasada',
        det: atr.slice(0, 2).map(e => (e.pat || e.cod) + ' · ' + (e.frente || e.pessoa) + ' · ' + e.atraso + (e.atraso > 1 ? ' dias' : ' dia')).join(' — ') + (atr.length > 2 ? '…' : ''), ir: a, acao: 'Ver' });
      const dvi = devolverInsp().filter(e => abaDoCod(e.cod) === a);
      if (dvi.length) L.push({ cls: 'vermelho', ic: 'ferr', tit: 'Solicitar devolução: ' + dvi.length + ' ' + (dvi.length > 1 ? A.itens : A.item) + ' com inspeção/calibração vencida',
        det: dvi.slice(0, 2).map(e => e.pat + ' · ' + (e.frente ? e.frente + ' (resp. ' + e.pessoa + ')' : e.pessoa)).join(' — ') + (dvi.length > 2 ? '…' : ''), ir: a, acao: 'Ver' });
    });
    if (exigeAprovacao()) { const pend = pode('aprovar') ? C.solicitacoes.filter(x => x.status === 'Pendente') : [];
      if (pend.length) L.push({ cls: 'amarelo', ic: 'aprov', tit: pend.length + (pend.length > 1 ? ' solicitações para aprovar' : ' solicitação para aprovar'), det: pend.slice(0, 2).map(x => x.num + ' · ' + x.solicitante).join(' — '), ir: rotaReqs('aprovar'), acao: 'Aprovar' });
      const comTar = new Set(C.tarefas.map(t => t.rq));
      const apr = pode('saida') ? C.solicitacoes.filter(x => x.status === 'Aprovada' && !x.etapa && !comTar.has(x.num)) : [];
      if (apr.length) L.push({ cls: 'azul', ic: 'pacote', tit: apr.length + (apr.length > 1 ? ' solicitações aprovadas para atender' : ' solicitação aprovada para atender'), det: apr.slice(0, 2).map(x => x.num + ' · ' + (x.pessoa || x.solicitante)).join(' — '), ir: 'requisicao', acao: 'Atender' });
    }
    if (tarefasLig()) {
      const lst = l => l.slice(0, 3).map(x => x.num + ' · ' + x.para + (x.pos ? ' · ' + x.pos : '')).join(' — ') + (l.length > 3 ? '…' : '');
      const ab = C.solicitacoes.filter(x => x.status === 'Aprovada' && x.etapa), par = gravaMod('tarefas') ? ab.filter(reqParada) : [], minhas = ab.filter(x => x.etapa === 'Pronta' && x.solicitante === C.eu.nome), at = pode('saida') ? ab.filter(x => x.etapa === 'Pedida').sort(ordemFila) : [], sc = pode('inventario') ? C.faltas.filter(f => f.sit === 'Sem contagem') : [];
      if (par.length) L.push({ cls: 'vermelho', ic: 'pacote', tit: par.length + (par.length > 1 ? ' requisições prontas e não retiradas' : ' requisição pronta e não retirada') + ' há mais de ' + qtd(num(cfgReq('limite de dias em prontos'))) + ' dias', det: lst(par), ir: 'entregar', acao: 'Ver' });
      if (minhas.length) L.push({ cls: 'azul', ic: 'pacote', tit: minhas.length > 1 ? minhas.length + ' requisições suas prontas para retirar' : 'Sua requisição está pronta para retirar', det: lst(minhas), ir: 'requisicao', acao: 'Ver' });
      if (at.length) L.push({ cls: at.some(x => x.prioridade === 'Urgente' || reqAtrasada(x)) ? 'vermelho' : 'azul', ic: 'pacote', tit: at.length + (at.length > 1 ? ' requisições para separar' : ' requisição para separar'), det: lst(at), ir: 'separar', acao: 'Separar' });
      if (sc.length) L.push({ cls: 'amarelo', ic: 'inv', tit: sc.length + (sc.length > 1 ? ' divergências sem contagem' : ' divergência sem contagem'), det: sc.slice(0, 2).map(f => f.desc + ' em ' + f.loc).join(' — ') + (sc.length > 2 ? '…' : ''), ir: 'requisicoes/faltas', acao: 'Ver' });
    }
    if (pode('tarefas')) [['arm', 'armazenar', ' entradas para armazenar', ' entrada para armazenar', 'Armazenar'], ['epi', 'epiPedidos', ' entregas de EPI na fila', ' entrega de EPI na fila', 'Entregar']].forEach(x => {
      const G = docsTar(x[0]); if (!G.length) return;
      L.push({ cls: 'azul', ic: 'pacote', tit: G.length + (G.length > 1 ? x[2] : x[3]), det: G.slice(0, 3).map(ts => ts[0].rq + (x[0] === 'epi' ? ' · ' + ts[0].pessoa : '')).join(' — ') + (G.length > 3 ? '…' : ''), ir: x[1], acao: x[4] }); });
    if (pode('higienizar')) { const lim = diasHig(), H = filaLavagem('HIGIENIZACAO', lim), V = filaLavagem('LAVANDERIA', lim);
      [[H, ' para enviar à lavagem', 'Enviar'], [V, ' na lavanderia', 'Receber']].forEach(x => { if (x[0].atraso) L.push({ cls: 'amarelo', ic: 'pacote', tit: 'EPI usado parado' + x[1] + ' há mais de ' + qtd(lim) + ' dias',
        det: x[0].itens.filter(i => i.dias > lim).slice(0, 3).map(i => i.m.cod + ' · ' + qtd(i.q) + ' ' + i.m.un + ' · ' + i.dias + ' dias').join(' — '), ir: 'higienizacao/painel', acao: x[2] }); }); }
    const inv = (st, ok) => ok ? C.invAbertos.filter(i => st.includes(i.status)) : [];
    const cp = pode('inventario') ? contPedidas() : [];
    if (cp.length) L.push({ cls: 'amarelo', ic: 'inv', tit: cp.length + (cp.length > 1 ? ' contagens pedidas pela separação' : ' contagem pedida pela separação'), det: cp.slice(0, 2).map(f => f.desc + ' em ' + f.loc).join(' — ') + (cp.length > 2 ? '…' : ''), ir: 'inventario', acao: 'Abrir' });
    const cont = inv(['Em contagem', 'Recontagem'], pode('contar'));
    if (cont.length) L.push({ cls: 'azul', ic: 'inv', tit: cont.length + (cont.length > 1 ? ' inventários para contar' : ' inventário para contar'), det: cont.map(i => i.id + ' · ' + (i.status === 'Recontagem' ? '2ª contagem' : '1ª contagem')).join(' — '), ir: 'inventario', acao: 'Contar' });
    const aj = inv(['Ajuste de diferenças'], pode('inventario'));
    if (aj.length) L.push({ cls: 'amarelo', ic: 'inv', tit: aj.length + (aj.length > 1 ? ' inventários com diferenças para justificar' : ' inventário com diferenças para justificar'), det: aj.map(i => i.id).join(' — '), ir: 'inventario', acao: 'Ajustar' });
    const ap = inv(['Aguardando aprovação'], pode('aprovarInventario'));
    if (ap.length) L.push({ cls: 'amarelo', ic: 'inv', tit: ap.length + (ap.length > 1 ? ' inventários aguardando aprovação' : ' inventário aguardando aprovação'), det: ap.map(i => i.id).join(' — '), ir: 'inventario', acao: 'Analisar' });
    if (pode('fechar')) {
      const fech = C.fechamentos.filter(f => f.status === 'Fechado').sort((a, b) => a.comp.localeCompare(b.comp)), ult = fech[fech.length - 1];
      if (ult) { const comp = proxComp(ult.comp), p = periodoDe(comp); if (p.fim < C.hoje) L.push({ cls: 'amarelo', ic: 'fech', tit: 'Período ' + comp.slice(5) + '/' + comp.slice(0, 4) + ' terminou e não foi fechado', det: 'de ' + fmtD(p.ini) + ' a ' + fmtD(p.fim), ir: 'fechamento', acao: 'Fechar' }); }
    }
    return L;
  }
  const ICONES_AVISO = { ferr: '🔧', aprov: '✔', pacote: '📦', inv: '📋', fech: '📅' };
  function htmlSino() {
    const L = avisos();
    return '<span class="sino-wrap"><button type="button" class="sino" id="btnSino" aria-label="Avisos (' + L.length + ')" title="Avisos">' +
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>' +
      (L.length ? '<span class="sino-n">' + L.length + '</span>' : '') + '</button>' +
      '<div class="sino-pop oculto" id="sinoPop"><div class="sino-cab"><strong>Precisa da sua ação</strong><span>' + L.length + '</span></div>' +
      (L.length ? L.map((a, i) => '<button type="button" class="sino-item" data-aviso="' + i + '"><span class="ic ' + a.cls + '">' + ICONES_AVISO[a.ic] + '</span><span class="tx"><b>' + esc(a.tit) + '</b><small>' + esc(a.det) + '</small></span><span class="go">' + esc(a.acao) + ' →</span></button>').join('')
        : '<p class="sino-vazio">Nada pendente para você. 👍</p>') + '</div></span>';
  }
  function ligarSino() {
    const L = avisos(), b = $('#btnSino'), pop = $('#sinoPop');
    if (!b) return;
    b.onclick = e => { e.stopPropagation(); pop.classList.toggle('oculto'); };
    $$('[data-aviso]', pop).forEach(x => x.onclick = () => { const a = L[+x.dataset.aviso]; pop.classList.add('oculto'); if (ABA_EMP[a.ir]) UI.ferrs[a.ir].vista = 'abertos'; irRota(a.ir); });
  }
  document.addEventListener('click', e => { const p = $('#sinoPop'); if (p && !p.classList.contains('oculto') && !e.target.closest('.sino-wrap')) p.classList.add('oculto'); });
  function kpi(rot, val, det, cls, ir) {
    return '<div class="kpi ' + (cls || '') + '"' + (ir ? ' data-ir="' + ir + '" title="Ver detalhes"' : '') + '><div class="rot">' + esc(rot) + '</div><div class="val">' + esc(val) + '</div><div class="det">' + esc(det) + '</div></div>';
  }

  // ------------------------------------------------------------------ ESTOQUE
  function rotLocal(cod) { const l = C.mapaLoc[cod]; return cod + (l && l.desc ? ' · ' + l.desc : ''); }
  /** opc: { todos: 'rótulo da opção vazia', soAtivos, saldoDe: material (só locais com saldo, mostrando o saldo) } */
  function selLocal(id, valor, opc) {
    opc = opc || {};
    let lista = C.locais.filter(l => !opc.soAtivos || l.ativo || l.cod === valor);
    if (opc.saldoDe) {
      const it = opc.saldoDe;
      lista = Object.keys(locsD(it)).filter(k => locsD(it)[k] > 1e-9).sort().map(k => C.mapaLoc[k] || { cod: k, desc: '' });
    }
    // PRONTOS só recebe e entrega material pela requisição (em filtro, com "todos", continua aparecendo)
    if (opc.todos == null) lista = lista.filter(l => l.cod !== 'PRONTOS' && l.cod !== 'LAVANDERIA');
    const vazio = opc.todos != null ? '<option value="">' + esc(opc.todos) + '</option>' : '<option value="">Selecione…</option>';
    return '<select id="' + id + '">' + vazio + lista.map(l => '<option value="' + esc(l.cod) + '"' + (l.cod === valor ? ' selected' : '') + '>' +
      esc(l.cod + (l.desc ? ' · ' + l.desc : '') + (opc.saldoDe ? ' — ' + ((opc.saldoDe.resLocs || {})[l.cod] ? 'disp. ' : 'saldo ') + qtd(locsD(opc.saldoDe)[l.cod]) + ' ' + opc.saldoDe.un : '') + (l.ativo === false ? ' (inativo)' : '')) + '</option>').join('') + '</select>';
  }

  function colsEstoque() {
    return [
      { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
      { t: 'Material', k: r => r.desc, h: r => esc(r.desc) + (r.val ? ' <span class="nota">· validade</span>' : '') + (r.epi ? ' <span class="nota">· EPI' + (r.caPadrao ? ' CA ' + esc(r.caPadrao) : '') + '</span>' : r.acess ? ' <span class="nota">· acessório de EPI</span>' : '') },
      { t: 'Família', k: r => r.fam, h: r => esc(r.fam) },
      { t: 'Locais com saldo', k: r => r.locsTxt, h: r => '<span class="locs">' + (r.locsTxt ? r.locsTxt.split(' · ').map(x => UI.est.local && x.startsWith(UI.est.local + ':') ? '<strong style="color:var(--blue-2728)">' + esc(x) + '</strong>' : esc(x)).join('<br>') : '—') + '</span>', csv: r => r.locsTxt },
      { t: 'Saldo total', num: 1, k: r => r.saldo,
        h: r => '<strong>' + qtd(r.saldo) + '</strong> ' + esc(r.un), csv: r => r.saldo },
      ...(algumaTarefaLig() || C.tarefas.some(x => x.aberta) ? [
        { t: 'Reservado', num: 1, k: r => r.res || 0, h: r => r.res > 0 ? '<span class="q-menos" data-dica="Reservado por tarefas de estoque abertas">' + qtd(r.res) + '</span>' : '<span class="nota">0</span>', csv: r => r.res || 0 },
        { t: 'Em recebimento', num: 1, k: r => r.receb || 0, h: r => r.receb > 0 ? '<span class="selo repor" data-dica="Chegou e ainda não foi armazenado">' + qtd(r.receb) + '</span>' : '<span class="nota">0</span>', csv: r => r.receb || 0 },
        { t: 'Disponível', num: 1, k: r => r.disp, h: r => qtd(r.disp), csv: r => r.disp }] : []),
      { t: 'Unidade', k: r => r.un, h: r => esc(r.un) },
      { t: 'Mín.', num: 1, k: r => r.min, h: r => qtd(r.min) },
      { t: 'Máx.', num: 1, k: r => r.max, h: r => qtd(r.max) },
      { t: 'Ponto rep.', num: 1, k: r => r.ponto, h: r => qtd(r.ponto) },
      { t: 'Consumo/dia', num: 1, k: r => r.consDia, h: r => r.consDia ? qtd(Math.round(r.consDia * 100) / 100) : '—', csv: r => Math.round(r.consDia * 1000) / 1000 },
      { t: 'Cobertura (dias)', num: 1, k: r => r.cobertura == null ? 1e9 : r.cobertura, h: r => r.cobertura == null ? '—' : qtd(Math.floor(r.cobertura)), csv: r => r.cobertura == null ? '' : Math.floor(r.cobertura) },
      { t: 'Último custo', num: 1, k: r => r.cm, h: r => r.uc > 0 ? brl(r.cm) : '<span class="nota" title="' + esc(r.baseCusto) + '">' + brl(r.cm) + '*</span>', csv: r => Math.round(r.cm * 100) / 100 },
      { t: 'Valor', num: 1, k: r => r.valor, h: r => brl(r.valor), csv: r => Math.round(r.valor * 100) / 100 },
      { t: 'Última saída', k: r => r.ultSaida, h: r => fmtD(r.ultSaida) || '—', csv: r => fmtD(r.ultSaida) },
      { t: 'Situação', k: r => r.sit, h: r => seloSit(r.sit) + (r.parado ? ' ' + seloSit('Parado') : ''), csv: r => r.sit + (r.parado ? ' / Parado' : '') }
    ].filter(c => c.t !== 'Unidade');
  }
  function renderEstoque() {
    const el = $('#aba-estoque');
    const f = UI.est;
    const b = norm(f.busca);
    const linhas = C.mats.filter(m =>
      (!f.fam || m.fam === f.fam) &&
      (!f.local || (m.locs[f.local] || 0) !== 0) &&
      (!f.sit || (f.sit === 'baixo' ? ['Abaixo do mínimo', 'Repor'].includes(m.sit) : f.sit === 'Parado' ? m.parado : m.sit === f.sit)) &&
      (f.sit === 'Inativo' || f.sit === '' ? true : m.ativo) &&
      (!b || norm(m.cod + ' ' + m.desc + ' ' + m.locsTxt).includes(b)));
    const cols = colsEstoque();
    const t = tabela('estoque', cols, linhas, { clique: abrirKardex, ordem: { c: 0, d: 1 }, cls: r => r.ativo ? '' : 'estornado' });
    const tot = linhas.reduce((s, m) => s + (f.local ? valorEm(m, f.local, Math.max(m.locs[f.local] || 0, 0)) : m.valor), 0);
    const sits = ['OK', 'Repor', 'Abaixo do mínimo', 'Zerado', 'Acima do máximo', 'Parado', 'Inativo'];
    el.innerHTML = '<h2 class="secao">Saldo do estoque</h2>' +
      '<div class="filtros">' +
      '<div class="campo" style="flex:1;min-width:220px"><label>Buscar</label><input type="search" id="eBusca" placeholder="Código, descrição ou local" value="' + esc(f.busca) + '"></div>' +
      '<div class="campo"><label>Local</label>' + selLocal('eLocal', f.local, { todos: 'Todos os locais' }) + '</div>' +
      '<div class="campo"><label>Família</label><select id="eFam"><option value="">Todas</option>' + C.familias.map(x => '<option' + (x.nome === f.fam ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>Situação</label><select id="eSit"><option value="">Todas</option><option value="baixo"' + (f.sit === 'baixo' ? ' selected' : '') + '>Repor + abaixo do mínimo</option>' + sits.map(s => '<option' + (s === f.sit ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
      '<button class="btn" id="eCsv" type="button">Exportar CSV</button>' +
      '<button class="btn" id="eEtq" type="button">Etiquetas (' + linhas.length + ')</button>' +
      '</div>' +
      '<div class="linha-acoes"><span class="nota">' + linhas.length + ' itens · valor total ' + brl(tot) + ' · clique num item para ver o extrato (kardex)</span></div>' +
      '<div id="tEst">' + t.html + '</div>';
    const busca = $('#eBusca');
    busca.oninput = () => { f.busca = busca.value; const pos = busca.selectionStart; renderEstoque(); const nb = $('#eBusca'); nb.focus(); nb.setSelectionRange(pos, pos); };
    $('#eFam').onchange = e => { f.fam = e.target.value; renderEstoque(); };
    $('#eLocal').onchange = e => { f.local = e.target.value; renderEstoque(); };
    $('#eSit').onchange = e => { f.sit = e.target.value; renderEstoque(); };
    $('#eCsv').onclick = () => csv('estoque', cols, t.todas);
    $('#eEtq').onclick = () => { if (t.todas.length > 300) { toast('Filtre até 300 itens para gerar etiquetas.', 'erro'); return; } abrirEtiquetasMaterial([].concat.apply([], t.todas.map(m => linhasEtiqueta(m)))); };
    ligarTabela($('#tEst'), t);
  }

  function abrirKardex(it) {
    const movs = C.movs.filter(m => m.cod === it.cod).sort((a, b) => chaveMov(a).localeCompare(chaveMov(b)));
    let s = it.base || 0;
    const linhas = movs.map(m => { if (m.ativo) s = Math.round((s + m.sinal * m.q) * 1000) / 1000; return Object.assign({ saldoApos: m.ativo ? s : null }, m); }).reverse();
    const abertura = C.dataBase ? '<p class="nota">Saldo de abertura em ' + fmtD(C.dataBase) + ': ' + qtd(it.base || 0) + ' ' + esc(it.un) + ' (as movimentações até essa data estão ' + (CFG.nuvem ? 'arquivadas' : 'na aba MovArquivo da planilha') + ').</p>' : '';
    const lotes = abertura + (loteLig() ? htmlLotesMat(it) : it.lotes.length ? '<p class="nota">Lotes em estoque (lote · validade · local): ' + it.lotes.map(l => esc((l.lote || 's/ lote') + ' · vence ' + fmtD(l.validade) + ' · ' + l.local + ' · ' + qtd(l.q) + ' ' + it.un)).join(' | ') + '</p>' : '');
    abrirModal(it.cod + ' · ' + it.desc,
      '<div class="linha-acoes" style="margin:0 0 8px"><span></span><button class="btn" type="button" id="kEtq">Imprimir etiqueta</button></div>' +
      '<div class="kpis" style="margin-top:0">' +
      kpi('Saldo total', qtd(it.saldo) + ' ' + it.un, Object.keys(it.locs).length ? Object.keys(it.locs).length + (Object.keys(it.locs).length > 1 ? ' locais' : ' local') + ' com saldo' : 'sem saldo em nenhum local', it.sit === 'Zerado' ? 'alerta' : '') +
      (it.res > 0 ? kpi('Reservado em tarefas', qtd(it.res) + ' ' + it.un, 'disponível ' + qtd(it.disp) + ' ' + it.un + '', '') : '') + (it.receb > 0 ? kpi('Em recebimento', qtd(it.receb) + ' ' + it.un, 'falta armazenar (WMS → Tarefas)', '') : '') +
      kpi('Último custo', brl(it.cm), (it.uc > 0 ? (fmtD(it.ucData) || '') + (it.ucOrigem ? ' · ' + it.ucOrigem : '') : it.baseCusto) + ' · valor ' + brl(it.valor) + ' · médio ' + brl(it.cmMedio), '') +
      kpi('Consumo médio', it.consDia ? qtd(Math.round(it.consDia * 100) / 100) + ' /dia' : '—', 'últimos ' + C.janela + ' dias', '') +
      kpi('Mín. · Máx. · Ponto', qtd(it.min) + ' · ' + qtd(it.max) + ' · ' + qtd(it.ponto), 'prazo de reposição ' + it.prazo + ' dias', '') +
      '</div>' +
      '<p><strong style="color:var(--blue-2728)">Locais com saldo:</strong> ' + (Object.keys(it.locs).length ? Object.keys(it.locs).sort().map(k => '<span class="selo maximo" style="margin-right:4px">' + esc(rotLocal(k)) + ': ' + qtd(it.locs[k]) + ' ' + esc(it.un) + (it.resLocs && it.resLocs[k] && k !== 'RECEBIMENTO' ? ' · reservado ' + qtd(it.resLocs[k]) : '') + '</span>').join('') : '<span class="nota">sem saldo</span>') + '</p>' +
      lotes +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Data</th><th class="sem-ordem">Tipo</th><th class="sem-ordem">Local</th><th class="sem-ordem num">Qtd.</th><th class="sem-ordem num">Saldo após</th><th class="sem-ordem num">Valor</th><th class="sem-ordem">Responsável</th><th class="sem-ordem">Entregue a / devolvido por</th><th class="sem-ordem">Destino / documento</th></tr></thead><tbody>' +
      (linhas.map(m => '<tr class="' + (m.ativo ? '' : 'estornado') + '"><td>' + fmtD(m.data) + '</td><td class="st">' + '<span class="selo ' + tipoClasse(m.tipo) + '">' + esc(m.tipo) + '</span>' + (m.ativo ? '' : ' <span class="selo inativo">Estornado</span>') + '</td><td>' + esc(m.tipo === 'Transferência' ? m.loc + ' → ' + m.locDest : m.loc) + '</td><td class="num">' + (m.sinal > 0 ? '+' : m.sinal < 0 ? '−' : '⇄ ') + qtd(m.q) + '</td><td class="num">' + (m.saldoApos == null ? '—' : qtd(m.saldoApos)) + '</td><td class="num">' + brl(m.vt) + '</td><td>' + esc(m.resp) + '</td><td>' + esc(m.pessoa) + '</td><td>' + esc([m.dest, m.nf && 'NF ' + m.nf, m.req && 'Req. ' + m.req, m.just].filter(Boolean).join(' · ')) + '</td></tr>').join('') || '<tr><td colspan="9" class="vazio">Sem movimentações.</td></tr>') +
      '</tbody></table></div>');
    $('#kEtq').onclick = () => abrirEtiquetasMaterial(linhasEtiqueta(it), 'Etiquetas · ' + it.cod);
    $$('[data-idlote]').forEach(b => b.onclick = () => identificarLote(it, it.lotesTodos[+b.dataset.idlote]));
  }
  /** saldo por lote no detalhe do material: endereço, lote, validade, entrada e saldo */
  function htmlLotesMat(it) {
    const ls = (it.lotesTodos || []).filter(l => l.q > 1e-9);
    if (!ls.length) return '';
    const pd = pode('transferir') && it.val;
    return '<h3 style="margin:12px 0 6px">Saldo por lote</h3><div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Endereço</th><th class="sem-ordem">Lote</th><th class="sem-ordem">Validade</th><th class="sem-ordem">Entrada</th><th class="sem-ordem num">Saldo</th>' + (pd ? '<th class="sem-ordem"></th>' : '') + '</tr></thead><tbody>' +
      ls.map(l => '<tr><td>' + esc(l.loc) + '</td><td>' + esc(l.lote || '—') + '</td><td>' + (l.val ? fmtD(l.val) + (l.val < C.hoje ? ' <span class="selo vencido">vencido</span>' : '') : (it.val ? '<span class="nota">sem validade</span>' : '—')) + '</td><td>' + fmtD(l.ent) + '</td>' +
        '<td class="num">' + qtd(l.q) + ' ' + esc(it.un) + '</td>' + (pd ? '<td><button class="btn peq" type="button" data-idlote="' + it.lotesTodos.indexOf(l) + '">Informar lote/validade</button></td>' : '') + '</tr>').join('') +
      '</tbody></table></div>';
  }
  /** T02: separa parte do saldo de um lote com o lote e a validade certos (mesmo endereço, sem ajuste em R$) */
  function identificarLote(it, l) {
    abrirModal('Informar lote / validade · ' + it.cod,
      '<p class="nota">' + esc(l.loc) + ' · atual: ' + esc(textoLote(l, C.hoje)) + '. Fica no mesmo endereço, com a mesma data de entrada; não gera ajuste de inventário.</p>' +
      '<div class="form-grade"><div class="campo"><label>Quantidade</label><input type="number" id="tlQ" min="0" step="any" value="' + l.q + '"></div>' +
      '<div class="campo"><label>Lote</label><input type="text" id="tlLote" value="' + esc(l.lote) + '" style="text-transform:uppercase"></div>' +
      '<div class="campo"><label>Validade <span class="obr">*</span></label><input type="date" id="tlVal" value="' + esc(l.val) + '"></div></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="tlCanc">Cancelar</button><button class="btn prim" type="button" id="tlOk">Registrar T02</button></div>', 'peq', true);
    $('#tlCanc').onclick = fecharModal;
    $('#tlOk').onclick = async e => {
      const q = num($('#tlQ').value), lote = $('#tlLote').value.trim().toUpperCase(), val = $('#tlVal').value;
      if (!(q > 0) || q > l.q + 1e-9) { toast('Quantidade entre 0 e ' + qtd(l.q) + '.', 'erro'); return; }
      if (!val) { toast('Informe a validade.', 'erro'); return; }
      if (lote === l.lote && val === l.val) { toast('Lote e validade iguais aos atuais.', 'erro'); return; }
      const ok = await gravar('movimentar', { mov: 'T02', data: hojeStr(), justificativa: 'Identificação de lote', itens: [{ codigo: it.cod, quantidade: q, local: l.loc, lote: l.lote, validade: l.val, entradaLote: l.ent, loteNovo: lote, validadeNovo: val }] }, e.target, 'Lote informado (T02).');
      if (ok) { fecharModal(); }
    };
  }

  // ------------------------------------------------------------------ POSIÇÕES HISTÓRICAS
  /**
   * WMS → Posições históricas: por onde o material passou (ou o que passou por um endereço), pelas movimentações ativas,
   * inclusive endereços já excluídos ou inativos. Entrada/saída por endereço: transferência conta como saída da origem e entrada no destino.
   */
  function posicoesHistoricas() {
    const P = {};
    const add = (cod, loc, q, m) => {
      if (!loc || loc === '(sem local)') return;
      const k = cod + '|' + loc, x = P[k] = P[k] || { cod, loc, ent: 0, sai: 0, n: 0, prim: '', ult: '' };
      if (q > 0) x.ent += q; else x.sai -= q;
      x.n++; if (!x.prim || m.data < x.prim) x.prim = m.data; if (m.data > x.ult) x.ult = m.data;
    };
    C.movs.forEach(m => {
      if (!m.ativo) return;
      if (m.tipo === 'Transferência') { if (m.locDest && m.locDest !== m.loc) { add(m.cod, m.loc, -m.q, m); add(m.cod, m.locDest, m.q, m); } return; }
      if (m.sinal) add(m.cod, m.loc, m.sinal * m.q, m);
    });
    return Object.keys(P).map(k => P[k]);
  }
  function renderHistPos() {
    const el = $('#aba-wmsHistorico');
    const V = UI.hp = UI.hp || { modo: 'mat', mat: '', loc: '' };
    const todas = posicoesHistoricas();
    const sitLoc = c => { const l = C.mapaLoc[c]; return !l ? 'Excluído' : l.ativo ? 'Ativo' : 'Inativo'; };
    const seloLoc = c => { const s = sitLoc(c); return s === 'Ativo' ? 'Ativo' : '<span class="selo ' + (s === 'Excluído' ? 'zerado' : 'baixo') + '">' + s + '</span>'; };
    const saldoDe = r => { const m = C.mapa[r.cod]; return m ? (m.locs[r.loc] || 0) : 0; };
    const codsLoc = Array.from(new Set(todas.map(r => r.loc).concat(C.locais.map(l => l.cod)))).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }));
    const mSel = C.mapa[V.mat] || null;
    const linhas = V.modo === 'mat' ? (mSel ? todas.filter(r => r.cod === mSel.cod) : []) : (V.loc ? todas.filter(r => r.loc === V.loc) : []);
    linhas.forEach(r => { r.saldo = saldoDe(r); r.sit = sitLoc(r.loc); const m = C.mapa[r.cod]; r.desc = m ? m.desc : ''; r.un = m ? m.un : ''; r.dep = (C.mapaLoc[r.loc] || {}).area || r.loc.split('-')[0]; });
    const porMat = V.modo === 'mat';
    const t = tabela('tHistPos', (porMat ? [
      { t: 'Endereço', k: r => r.loc, h: r => '<strong>' + esc(r.loc) + '</strong>', csv: r => r.loc },
      { t: 'Tipo de depósito', k: r => r.dep, h: r => esc(r.dep), csv: r => r.dep },
      { t: 'Endereço hoje', k: r => r.sit, h: r => seloLoc(r.loc), csv: r => r.sit }
    ] : [
      { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>', csv: r => r.cod },
      { t: 'Material', k: r => r.desc, h: r => esc(r.desc), csv: r => r.desc }
    ]).concat([
      { t: 'Primeira mov.', k: r => r.prim, h: r => fmtD(r.prim), csv: r => r.prim },
      { t: 'Última mov.', k: r => r.ult, h: r => fmtD(r.ult), csv: r => r.ult },
      { t: 'Movimentações', num: 1, k: r => r.n, h: r => qtd(r.n), csv: r => r.n },
      { t: 'Entrou', num: 1, k: r => r.ent, h: r => qtd(Math.round(r.ent * 1000) / 1000) + ' ' + esc(r.un), csv: r => r.ent },
      { t: 'Saiu', num: 1, k: r => r.sai, h: r => qtd(Math.round(r.sai * 1000) / 1000) + ' ' + esc(r.un), csv: r => r.sai },
      { t: 'Saldo hoje', num: 1, k: r => r.saldo, h: r => r.saldo > 1e-9 ? '<strong>' + qtd(r.saldo) + '</strong> ' + esc(r.un) : '<span class="nota">0</span>', csv: r => r.saldo }
    ]), linhas, { ordem: { c: porMat ? 4 : 3, d: -1 }, clique: r => abrirKardex(C.mapa[r.cod]) });
    const nAtual = linhas.filter(r => r.saldo > 1e-9).length, nFora = new Set(linhas.filter(r => r.sit !== 'Ativo').map(r => r.loc)).size;
    el.innerHTML = '<h2 class="secao">WMS · Posições históricas</h2>' +
      '<div class="filtros"><div class="campo"><label for="hpModo">Ver</label><select id="hpModo"><option value="mat"' + (porMat ? ' selected' : '') + '>Por material</option><option value="loc"' + (porMat ? '' : ' selected') + '>Por endereço</option></select></div>' +
      (porMat ? '<div class="campo largo" style="min-width:min(420px,100%)"><label for="hpMat">Material</label><input type="text" id="hpMat" list="dlMatHp" placeholder="Digite código ou descrição" value="' + esc(mSel ? mSel.cod + ' — ' + mSel.desc : '') + '">' +
          '<datalist id="dlMatHp">' + C.mats.map(m => '<option value="' + esc(m.cod + ' — ' + m.desc) + '">' + esc(m.fam + (m.ativo ? '' : ' · inativo')) + '</option>').join('') + '</datalist></div>'
        : '<div class="campo largo" style="min-width:min(320px,100%)"><label for="hpLoc">Endereço <span class="nota">(inclui os excluídos)</span></label><input type="text" id="hpLoc" list="dlLocHp" style="text-transform:uppercase" placeholder="Ex.: AL1-A-01" value="' + esc(V.loc) + '">' +
          '<datalist id="dlLocHp">' + codsLoc.map(c => '<option value="' + esc(c) + '">' + esc(sitLoc(c)) + '</option>').join('') + '</datalist></div>') +
      (linhas.length ? '<div class="campo"><label>&nbsp;</label><button class="btn" type="button" id="hpCsv">Baixar CSV</button></div>' : '') + '</div>' +
      (porMat && !mSel || !porMat && !V.loc ? '<p class="nota">' + (porMat ? 'Escolha um material para ver todos os endereços por onde ele passou, inclusive os já excluídos.' : 'Escolha um endereço para ver todos os materiais que passaram por ele.') + '</p>' :
        '<div class="kpis">' + kpi(porMat ? 'Endereços por onde passou' : 'Materiais que passaram', qtd(linhas.length), porMat ? 'pelas movimentações ativas' : sitLoc(V.loc) === 'Ativo' ? 'endereço ativo' : 'endereço ' + sitLoc(V.loc).toLowerCase(), '') +
        kpi(porMat ? 'Com saldo hoje' : 'Com saldo hoje aqui', qtd(nAtual), porMat && mSel ? qtd(mSel.saldo) + ' ' + mSel.un + ' no total' : '', '') +
        (porMat ? kpi('Endereços excluídos ou inativos', qtd(nFora), 'ficam só no histórico', nFora ? 'alerta' : '') : '') + '</div>' +
        '<div id="tHp">' + t.html + '</div><p class="nota">Clique numa linha para abrir o kardex do material. Transferência conta como saída da origem e entrada no destino; movimentações estornadas e arquivadas não entram.</p>');
    $('#hpModo').onchange = e => { V.modo = e.target.value; renderHistPos(); };
    const achaMat = v => { v = String(v || '').trim(); const cod = v.split(' — ')[0].trim().toUpperCase(); return C.mapa[cod] ? cod : (C.mats.find(m => norm(m.desc) === norm(v)) || {}).cod || ''; };
    if ($('#hpMat')) $('#hpMat').onchange = e => { const c = achaMat(e.target.value); if (c || !e.target.value) { V.mat = c; renderHistPos(); } else toast('Material não encontrado.', 'erro'); };
    if ($('#hpLoc')) $('#hpLoc').onchange = e => { V.loc = e.target.value.trim().toUpperCase(); renderHistPos(); };
    if ($('#hpCsv')) $('#hpCsv').onclick = () => csv('posicoes_historicas_' + (porMat ? V.mat : V.loc), colsCsvHp(porMat), t.todas);
    if ($('#tHp')) ligarTabela($('#tHp'), t);
    function colsCsvHp(pm) { return (pm ? [{ t: 'Endereço', k: r => r.loc }, { t: 'Tipo de depósito', k: r => r.dep }, { t: 'Endereço hoje', k: r => r.sit }] : [{ t: 'Código', k: r => r.cod }, { t: 'Material', k: r => r.desc }])
      .concat([{ t: 'Primeira mov.', k: r => r.prim }, { t: 'Última mov.', k: r => r.ult }, { t: 'Movimentações', k: r => r.n }, { t: 'Entrou', k: r => Math.round(r.ent * 1000) / 1000 }, { t: 'Saiu', k: r => Math.round(r.sai * 1000) / 1000 }, { t: 'Saldo hoje', k: r => r.saldo }, { t: 'Unidade', k: r => r.un }]); }
  }

  // ------------------------------------------------------------------ MOVIMENTAÇÕES
  // data e hora do movimento: a data é a do lançamento (pode ser retroativa); a hora é a do registro no sistema
  const horaMov = r => String(r.reg || '').slice(11, 16);
  const chaveMov = r => r.data + ' ' + String(r.reg || '').slice(11, 19) + ' ' + String(r.reg || '') + ' ' + String(r.doc || '') + ' ' + String(r.id || '');
  function renderMov() {
    const el = $('#aba-movimentacoes');
    const f = UI.mov;
    if (f.preset && f.preset !== 'pers') { const x = intervalo(f.preset); f.de = x.de; f.ate = x.ate; }
    const b = norm(f.busca);
    const linhas = C.movs.filter(m =>
      (f.estornados || m.ativo) && (!f.de || m.data >= f.de) && (!f.ate || m.data <= f.ate) &&
      (!f.tipo || (f.tipo.length === 1 ? m.mov.startsWith(f.tipo) : m.mov === f.tipo)) && (!f.fam || m.fam === f.fam) &&
      (!f.local || m.loc === f.local || m.locDest === f.local) &&
      (!b || norm([m.cod, m.desc, m.resp, m.pessoa, m.dest, m.nf, m.forn, m.req, m.id, m.loc, m.locDest, m.doc, m.docOrig, m.mov, m.pat].join(' ')).includes(b)));
    const cols = [
      { t: 'Data e hora', k: chaveMov, h: r => fmtD(r.data) + ' <span class="nota">' + horaMov(r) + '</span>' + (r.reg && dataStr(r.reg) !== r.data ? '<br><span class="nota" data-dica="' + esc('Lançado em ' + fmtD(dataStr(r.reg)) + ' ' + horaMov(r) + ' com data de ' + fmtD(r.data)) + '">lançado ' + fmtD(dataStr(r.reg)) + '</span>' : ''),
        csv: r => fmtD(r.data) + ' ' + horaMov(r) },
      { t: 'ID', k: r => r.id, h: r => '<span class="nota" data-dica="' + esc('Registrado em ' + fmtD(r.reg) + ' ' + String(r.reg || '').slice(11, 16)) + '">' + esc(r.id) + '</span>' },
      { t: 'Doc.', k: r => r.doc, h: r => '<strong>' + esc(r.doc) + '</strong>' + (r.docOrig ? '<br><span class="nota">ref. ' + esc(r.docOrig) + '</span>' : ''), csv: r => r.doc },
      { t: 'Movimento', k: r => r.mov, h: r => '<span class="selo ' + tipoClasse(r.tipo) + '" data-dica="' + esc(r.movNome) + '">' + esc(r.mov || r.tipo) + '</span> <span class="nota">' + esc(r.movNome) + '</span>', csv: r => r.mov },
      { t: 'Material', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong> ' + esc(r.desc) + (r.pat ? ' <span class="selo maximo">' + esc(r.pat) + '</span>' : ''), csv: r => r.cod + ' - ' + r.desc + (r.pat ? ' [' + r.pat + ']' : '') },
      { t: 'Qtd.', num: 1, k: r => r.q * (r.tipo === 'Transferência' ? 1 : r.sinal || 1), h: r => qtdSinal(r), csv: r => r.tipo === 'Transferência' ? r.q : (r.sinal || 1) * r.q },
      { t: 'Local', k: r => r.loc, h: r => esc(r.tipo === 'Transferência' ? r.loc + ' → ' + r.locDest : r.loc), csv: r => r.tipo === 'Transferência' ? r.loc + ' -> ' + r.locDest : r.loc },
      { t: 'Valor', num: 1, k: r => r.vt, h: r => brl(r.vt), csv: r => r.vt },
      { t: 'Responsável', k: r => r.resp, h: r => esc(r.resp) },
      { t: 'Entregue a / devolvido por', k: r => r.pessoa, h: r => esc(r.pessoa) },
      { t: 'Centro de custo', k: r => r.cc + ' ' + r.dest, h: r => r.cc ? '<strong>' + esc(r.cc) + '</strong> ' + esc(r.dest) : esc(r.dest), csv: r => (r.cc ? r.cc + ' · ' : '') + r.dest },
      { t: 'NF / pedido', k: r => [r.nf, r.req].join(), h: r => esc([r.nf && 'NF ' + r.nf, r.forn, r.req && 'Req. ' + r.req].filter(Boolean).join(' · ')), csv: r => [r.nf && 'NF ' + r.nf, r.forn, r.req && 'Req. ' + r.req].filter(Boolean).join(' / ') },
      { t: 'CA', k: r => r.ca, h: r => esc(r.ca) },
      { t: 'Aceite', k: r => r.aceite, h: r => /^A\d+$/.test(r.aceite) ? '<button class="btn peq" type="button" data-assin="' + esc(r.aceite) + '">assinado ✓</button>' : esc(r.aceite), csv: r => r.aceite },
      { t: 'Lote / validade', k: r => r.validade, h: r => esc([r.lote, r.validade && fmtD(r.validade), r.entL && r.sinal <= 0 && 'entrou ' + fmtD(r.entL)].filter(Boolean).join(' · ')), csv: r => [r.lote, fmtD(r.validade)].filter(Boolean).join(' / ') },
      { t: 'Justificativa / obs.', k: r => r.just, h: r => esc([r.just, r.obs].filter(Boolean).join(' · ')), csv: r => [r.just, r.obs].filter(Boolean).join(' / ') },
      { t: 'Devolução prevista', k: r => r.prevista, h: r => fmtD(r.prevista), csv: r => fmtD(r.prevista) },
      { t: '', h: r => r.ativo ? (pode('estornar') && r.mov !== 'X01' ? '<button class="btn peq perigo" data-estorno="' + esc(r.id) + '" type="button">Estornar</button>' : '') : '<span class="selo inativo">Estornado</span>', cls: 'st' }
    ];
    const t = tabela('mov', cols, linhas, { ordem: { c: 0, d: -1 }, cls: r => r.ativo ? '' : 'estornado' });
    const somaQ = linhas.filter(m => m.ativo).reduce((s, m) => s + consumoMov(m) * m.vt, 0);
    el.innerHTML = '<h2 class="secao">Histórico de movimentações</h2>' +
      '<div class="filtros">' +
      '<div class="campo"><label>Intervalo</label><select id="mPreset"><option value="">Escolha…</option>' + PRESETS.map(p => '<option value="' + p[0] + '"' + (p[0] === f.preset ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>De</label><input type="date" id="mDe" value="' + esc(f.de) + '"></div>' +
      '<div class="campo"><label>Até</label><input type="date" id="mAte" value="' + esc(f.ate) + '"></div>' +
      '<div class="campo"><label>Movimento</label><select id="mTipo"><option value="">Todos</option>' + GRUPOS_MOV.map(g => '<optgroup label="' + esc(g[1]) + '"><option value="' + g[0] + '"' + (g[0] === f.tipo ? ' selected' : '') + '>' + g[0] + '** · todos de ' + esc(g[1].toLowerCase()) + '</option>' +
        Object.keys(MOVS).filter(x => x[0] === g[0]).map(x => '<option value="' + x + '"' + (x === f.tipo ? ' selected' : '') + '>' + esc(rotMov(x)) + '</option>').join('') + '</optgroup>').join('') + '</select></div>' +
      '<div class="campo"><label>Local</label>' + selLocal('mLocal', f.local, { todos: 'Todos' }) + '</div>' +
      '<div class="campo"><label>Família</label><select id="mFam"><option value="">Todas</option>' + C.familias.map(x => '<option' + (x.nome === f.fam ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></div>' +
      '<div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="mBusca" placeholder="Documento, material, pessoa, NF…" value="' + esc(f.busca) + '"></div>' +
      '<label class="check"><input type="checkbox" id="mEst"' + (f.estornados ? ' checked' : '') + '> Mostrar estornados</label>' +
      '<button class="btn" id="mLimpar" type="button">Limpar</button>' +
      '<button class="btn" id="mCsv" type="button">Exportar CSV</button>' +
      '</div>' +
      '<div class="linha-acoes"><span class="nota">' + linhas.length + ' lançamentos · consumo líquido no filtro (saídas − devoluções): ' + brl(somaQ) + '</span></div>' +
      '<div id="tMov">' + t.html + '</div>';
    $('#mPreset').onchange = e => { f.preset = e.target.value; renderMov(); };
    $('#mDe').onchange = e => { f.de = e.target.value; f.preset = 'pers'; renderMov(); };
    $('#mAte').onchange = e => { f.ate = e.target.value; f.preset = 'pers'; renderMov(); };
    $('#mTipo').onchange = e => { f.tipo = e.target.value; renderMov(); };
    $('#mFam').onchange = e => { f.fam = e.target.value; renderMov(); };
    $('#mLocal').onchange = e => { f.local = e.target.value; renderMov(); };
    $('#mEst').onchange = e => { f.estornados = e.target.checked; renderMov(); };
    const busca = $('#mBusca');
    busca.oninput = () => { f.busca = busca.value; const pos = busca.selectionStart; renderMov(); const nb = $('#mBusca'); nb.focus(); nb.setSelectionRange(pos, pos); };
    $('#mLimpar').onclick = () => { UI.mov = { preset: '', de: '', ate: '', tipo: '', fam: '', local: '', busca: '', estornados: false }; renderMov(); };
    $('#mCsv').onclick = () => csv('movimentacoes', cols.slice(0, -1).concat([{ t: 'Nome do movimento', csv: r => r.movNome }, { t: 'Registrado em', csv: r => fmtD(r.reg) + ' ' + String(r.reg || '').slice(11, 16) }, { t: 'Status', csv: r => r.status }]), t.todas);
    ligarTabela($('#tMov'), t);
    $$('[data-estorno]', el).forEach(bt => bt.onclick = () => abrirEstorno(C.movs.find(m => m.id === bt.dataset.estorno)));
    $$('#tMov tbody tr', el).forEach(tr => { const d = tr.querySelector('td:nth-child(3) strong'); if (d) { d.style.cursor = 'pointer'; d.title = 'Filtrar este documento'; d.onclick = () => { f.busca = d.textContent; renderMov(); }; } });
    $$('[data-assin]', el).forEach(bt => bt.onclick = () => verAssinatura(bt.dataset.assin));
  }

  function abrirEstorno(m) {
    const linhas = C.movs.filter(x => x.ativo && (m.doc && m.doc !== m.id ? x.doc === m.doc : x.id === m.id));
    const dep = C.movs.filter(x => x.ativo && x.docOrig === m.doc && ['F02', 'F03'].includes(x.mov));
    abrirModal('Estornar documento ' + m.doc,
      '<p><span class="selo ' + tipoClasse(m.tipo) + '">' + esc(rotMov(m.mov)) + '</span> ' + fmtD(m.data) + (m.pessoa ? ' · ' + esc(m.pessoa) : '') + '</p>' +
      '<div class="tab-wrap"><table><tbody>' + linhas.map(x => '<tr><td class="nota">' + esc(x.id) + '</td><td><strong>' + esc(x.cod) + '</strong> ' + esc(x.desc) + '</td><td class="num">' + qtd(x.q) + ' ' + esc(x.un) + '</td><td>' + esc(x.tipo === 'Transferência' ? x.loc + ' → ' + x.locDest : x.loc) + '</td></tr>').join('') + '</tbody></table></div>' +
      (dep.length ? '<p class="msg erro" style="box-shadow:none">Este empréstimo já tem devolução/baixa (' + esc(dep.map(x => x.doc).join(', ')) + '). Estorne essa antes.</p>' : '') +
      '<p class="nota">O documento inteiro (' + linhas.length + ' ' + (linhas.length > 1 ? 'linhas' : 'linha') + ') é estornado: as linhas continuam no histórico, riscadas, deixam de contar no saldo, e é gravado um documento de estorno (X01) apontando para ' + esc(m.doc) + '.</p>' +
      '<div class="form-grade"><div class="campo largo"><label>Motivo <span class="obr">*</span></label><textarea id="xJust"></textarea></div></div>' +
      '<p class="nota">Estorno registrado em nome de ' + esc(C.eu.nome) + '.</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="xCanc">Cancelar</button><button class="btn prim" type="button" id="xOk"' + (dep.length ? ' disabled' : '') + '>Confirmar estorno</button></div>', 'peq');
    $('#xCanc').onclick = fecharModal;
    $('#xOk').onclick = async e => {
      const d = { documento: m.doc !== m.id ? m.doc : '', id: m.id, justificativa: $('#xJust').value.trim() };
      if (!d.justificativa) { toast('Informe o motivo do estorno.', 'erro'); return; }
      const r = await gravar('estornar', d, e.target, r => 'Documento ' + m.doc + ' estornado (estorno ' + r.documento + ').');
      if (r) fecharModal();
    };
  }

  // ------------------------------------------------------------------ LANÇAR
  /** Entregas a convidados (S03) com EPI ainda não devolvido: { doc, pessoa, empresa, data, pend: {cod: q} } */
  function convidadosAbertos() {
    const docs = {};
    C.movs.forEach(m => { if (!m.ativo || m.mov !== 'S03') return; const d = docs[m.doc] = docs[m.doc] || { doc: m.doc, pessoa: m.pessoa, empresa: (String(m.obs || '').match(/^Empresa: ([^|]+)/) || [])[1] || '', data: m.data, pend: {} }; d.pend[m.cod] = (d.pend[m.cod] || 0) + m.q; });
    C.movs.forEach(m => { if (m.ativo && docs[m.docOrig] && (m.mov === 'E03' || m.mov === 'E04')) { const p = docs[m.docOrig].pend, k = m.cod in p ? m.cod : Object.keys(p).find(x => (C.mapa[x] || {}).volta === m.cod) || m.cod; p[k] = (p[k] || 0) - m.q; } });
    return Object.values(docs).filter(d => Object.values(d.pend).some(q => q > 1e-9)).sort((a, b) => b.data.localeCompare(a.data));
  }
  /** "Devolvido por": funcionários + convidados com EPI pendente (valor "EV:documento") */
  function selDevolvidoPor(id, valor) {
    const conv = convidadosAbertos();
    return '<select id="' + id + '" data-busca><option value="">Selecione…</option><optgroup label="Funcionários">' +
      C.pessoas.filter(p => p.ativo).map(p => opPessoa(p, valor)).join('') + '</optgroup>' +
      (conv.length ? '<optgroup label="Convidados (EPI entregue em S03)">' + conv.map(d => '<option value="EV:' + esc(d.doc) + '"' + ('EV:' + d.doc === valor ? ' selected' : '') + '>' +
        esc(d.pessoa + (d.empresa ? ' · ' + d.empresa.trim() : '') + ' · ' + d.doc + ' · ' + Object.keys(d.pend).filter(k => d.pend[k] > 1e-9).map(k => k + ' (' + qtd(d.pend[k]) + ')').join(', ')) + '</option>').join('') + '</optgroup>' : '') + '</select>';
  }
  /** matrícula e função da pessoa: aparecem na lista de busca e servem para achar pela matrícula ou pelo crachá */
  const detPessoa = p => [p.matricula ? 'Matrícula ' + p.matricula : '', p.funcao].filter(Boolean).join(' · ');
  const opPessoa = (p, valor) => '<option' + (p.nome === valor ? ' selected' : '') + ' data-detalhe="' + esc(detPessoa(p)) + '" data-cod="' + esc(p.matricula || '') + '">' + esc(p.nome) + '</option>';
  function selPessoas(id, valor) {
    const lista = C.pessoas.filter(p => p.ativo);
    return '<select id="' + id + '" data-busca><option value="">Selecione…</option>' + lista.map(p => opPessoa(p, valor)).join('') + '</select>';
  }
  function selDestinos(id, valor) {
    const grupos = {};
    C.destinos.filter(d => d.ativo).forEach(d => { (grupos[d.tipo || 'Outros'] = grupos[d.tipo || 'Outros'] || []).push(d); });
    const sel = C.ccDe(valor);
    return '<select id="' + id + '"><option value="">Selecione…</option>' + Object.keys(grupos).map(g => '<optgroup label="' + esc(g) + '">' + grupos[g].map(d => '<option value="' + esc(d.cod) + '"' + (sel && sel.cod === d.cod ? ' selected' : '') + '>' + esc(d.cod + ' · ' + d.nome) + '</option>').join('') + '</optgroup>').join('') + '</select>';
  }
  function dlMateriais(filtro) {
    return '<datalist id="dlMat">' + C.mats.filter(m => m.ativo && (!filtro || filtro(m))).map(m => '<option value="' + esc(m.cod + ' — ' + m.desc) + '">' + esc((m.caPadrao ? 'CA ' + m.caPadrao + ' · ' : '') + m.fam + ' · saldo ' + qtd(m.saldo) + ' ' + m.un) + '</option>').join('') + '</datalist>';
  }
  function matDoTexto(v) { const cod = String(v || '').split(' — ')[0].trim().toUpperCase(); return C.mapa[cod] || null; }

  /** Tela de lançamento com perfil só de leitura: lista os lançamentos dela, sem formulário. */
  function renderLancLeitura(tela, el) {
    const cods = TELAS[tela].codigos;
    UI.lancLe = UI.lancLe || {};
    const b = norm(UI.lancLe[tela]);
    const linhas = C.movs.filter(m => cods.includes(m.mov) && (!b || norm([m.doc, m.cod, m.desc, m.pessoa, m.nf, m.forn, m.loc, m.dest].join(' ')).includes(b)));
    const t = tabela('lancLe' + tela, [
      { t: 'Data', k: r => r.data + r.id, h: r => fmtD(r.data) },
      { t: 'Doc.', k: r => r.doc, h: r => '<strong>' + esc(r.doc) + '</strong>' },
      { t: 'Movimento', k: r => r.mov, h: r => '<span class="selo ' + tipoClasse(r.tipo) + '">' + esc(r.mov) + '</span> <span class="nota">' + esc(r.movNome) + '</span>' },
      { t: 'Material', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong> ' + esc(r.desc) },
      { t: 'Qtd.', num: 1, k: r => r.q * (r.tipo === 'Transferência' ? 1 : r.sinal || 1), h: r => qtdSinal(r) },
      { t: 'Local', k: r => r.loc, h: r => esc(r.tipo === 'Transferência' ? r.loc + ' → ' + r.locDest : r.loc) },
      { t: 'Pessoa', k: r => r.pessoa, h: r => esc(r.pessoa) },
      { t: 'NF / CC', k: r => r.nf + r.dest, h: r => esc([r.nf && 'NF ' + r.nf, r.forn, r.dest].filter(Boolean).join(' · ')) },
      { t: 'Situação', k: r => r.ativo, h: r => r.ativo ? '' : '<span class="selo inativo">Estornado</span>' }
    ].concat(semCusto() ? [] : [{ t: 'Valor', num: 1, k: r => r.vt, h: r => brl(r.vt) }]), linhas, { ordem: { c: 0, d: -1 } });
    el.innerHTML = '<h2 class="secao">' + esc(TELAS[tela].titulo) + '</h2><p class="aviso-leitura">Seu perfil tem só leitura nesta tela: você vê os lançamentos (' + cods.join(', ') + '), mas não registra.</p>' +
      '<div class="filtros"><div class="campo" style="flex:1;min-width:220px"><label>Buscar</label><input type="search" id="llBusca" value="' + esc(UI.lancLe[tela] || '') + '" placeholder="Documento, material, pessoa, NF…"></div></div>' +
      '<p class="nota">' + linhas.length + ' lançamento(s)</p><div id="tLancLe">' + t.html + '</div>';
    $('#llBusca').oninput = e => { UI.lancLe[tela] = e.target.value; clearTimeout(UI.llT); UI.llT = setTimeout(() => { renderLancLeitura(tela, el); const i = $('#llBusca'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
    ligarTabela($('#tLancLe'), t);
  }
  function renderLancar(tela, alvo) {
    const el = alvo || $('#aba-' + tela);
    UI.lancTela = tela;
    const L = UI.lanc = UI.lancs[tela] = UI.lancs[tela] || { itens: [] };
    // a data escolhida só vale no dia em que foi escolhida: no dia seguinte o lançamento volta para hoje
    if (L.data && L.dataEm !== hojeStr()) { L.data = ''; L.dataEm = ''; }
    const codsOk = TELAS[tela].codigos.filter(podeMov);
    if (!codsOk.length) return renderLancLeitura(tela, el);
    if (!codsOk.includes(L.mov)) { L.mov = codsOk[0]; L.itens = []; }
    const c = L.mov;
    const t = L.tipo = MOVS[c][1];
    const semPessoas = !C.pessoas.some(p => p.ativo) && ['S01', 'S02', 'E03', 'E04', 'F01', 'D02'].includes(c);
    const ccVisitantes = () => { const d = (C.destinos || []).find(x => x.ativo && /^visitante/i.test(String(x.nome || ''))); return d ? d.cod : ''; };
    const prazoEmp = num(C.cfg['Prazo padrão de empréstimo (dias)']) || 1;
    const ajuda = {
      E01: 'Recebimento de compra com nota fiscal. Informe NF, fornecedor e o local onde o material foi guardado. O valor unitário forma o custo médio.',
      E02: 'Entrada sem nota fiscal (bonificação, doação, material vindo de outra unidade). Informe a origem na observação.',
      E03: 'Material que saiu e voltou sem uso. Volta ao saldo do local escolhido. Para EPI de convidado, escolha a entrega (EV) em "Devolvido por".',
      E04: 'EPI devolvido pelo funcionário ou pelo convidado (escolha a entrega EV em "Devolvido por") para higienizar. Entra no local HIGIENIZACAO; o envio e a volta da lavagem ficam em Segurança → Higienização → Painel.',
      S01: 'Entrega de material para uso (não EPI). Escolha de qual local o material saiu; não é possível tirar mais do que o saldo daquele local.',
      S02: 'Entrega de EPI ao funcionário, com CA e (se ativada na Configuração) assinatura na tela. Vale como ficha de EPI (NR-6).',
      S03: 'EPI para convidado ou visitante, sem cadastro: informe o nome e a empresa. Sai para o centro de custo de visitantes e não entra na ficha de EPI nem na durabilidade dos funcionários.',
      D01: 'Material do estoque que vai para sucata ou lixo (avariado, vencido, contaminado, obsoleto). Sai do saldo do local, sem contar como consumo.',
      D02: 'O funcionário devolve um EPI/material usado que vai para o lixo. Registra a devolução, mas não volta ao saldo.',
      T01: 'Muda material de um local para outro sem alterar o saldo total. Use "Tudo" para transferir o saldo inteiro do item no local, ou "Esvaziar um local" para mover tudo o que há num local.',
      F01: 'Saída de ferramenta emprestada. Ela sai do saldo disponível até voltar (F02) ou ser baixada por perda (F03) na lista de empréstimos em aberto.'
    }[c];
    const semLocal = t === 'Devolução p/ descarte';
    const ent = t === 'Entrada', transf = t === 'Transferência';
    el.innerHTML = '<h2 class="secao">' + esc(TELAS[tela].titulo) + '</h2>' +
      (semPessoas ? '<p class="msg erro" style="box-shadow:none">Cadastre as pessoas que recebem material (aba Cadastros → Pessoas) antes de lançar saídas.</p>' : '') +
      (!C.locais.some(l => l.ativo) ? '<p class="msg erro" style="box-shadow:none">Nenhum local cadastrado. Cadastre em WMS → Endereços.</p>' : '') +
      (codsOk.length > 1 ? '<div class="tipos">' + codsOk.map(x => '<button type="button" data-mov="' + x + '" class="' + (x === c ? 'ativa' : '') + '"><strong>' + x + '</strong> · ' + esc(MOVS[x][0]) + '</button>').join('') + '</div>' :
        '<p><span class="selo t-transf">' + esc(rotMov(c)) + '</span></p>') +
      '<p class="nota">' + esc(ajuda) + '</p>' +
      '<div class="painel"><div class="form-grade">' +
      '<div class="campo"><label>Data <span class="obr">*</span></label><input type="date" id="lData" max="' + hojeStr() + '"' + (C.fimFechado ? ' min="' + somaDias(C.fimFechado, 1) + '"' : '') + ' value="' + esc(L.data || hojeStr()) + '"><span class="nota" id="lDataAv" style="color:#b3261e;font-weight:700">' + (L.data && L.data !== hojeStr() ? '⚠ Data retroativa: ' + fmtD(L.data) : '') + '</span>' + (C.fimFechado ? '<span class="nota">Fechado até ' + fmtD(C.fimFechado) + '</span>' : '') + '</div>' +
      '<div class="campo"><label>Responsável pela movimentação</label><input type="text" value="' + esc(C.eu.nome) + '" readonly title="Usuário conectado"></div>' +
      (c === 'S03' ? '<div class="campo"><label>Nome do convidado <span class="obr">*</span></label><input type="text" id="lPessoa" value="' + esc(L.pessoa || '') + '" placeholder="Nome completo" style="text-transform:uppercase"></div>' +
        '<div class="campo"><label>Empresa <span class="obr">*</span></label><input type="text" id="lEmpresa" value="' + esc(L.empresa || '') + '" placeholder="Ex.: PETROBRAS" style="text-transform:uppercase"></div>'
        : t === 'Saída' || t.startsWith('Devolução') || t === 'Empréstimo' ? '<div class="campo"><label>' + (t === 'Saída' ? 'Entregue a' : t === 'Empréstimo' ? 'Retirado por' : 'Devolvido por') + ' <span class="obr">*</span></label>' + (c === 'E03' || c === 'E04' ? selDevolvidoPor('lPessoa', L.pessoa) + '<span class="nota">Convidado: escolha a entrega (EV) no fim da lista</span>' : selPessoas('lPessoa', L.pessoa)) + '</div>' : '') +
      (['S01', 'S03', 'E03', 'F01'].includes(c) ? '<div class="campo"><label>Centro de custo' + (c === 'S01' || c === 'S03' ? ' <span class="obr">*</span>' : '') + '</label>' + selDestinos('lDest', L.dest || (c === 'S03' ? ccVisitantes() : '')) + '</div>' : '') +
      (c === 'S02' ? '<div class="campo"><label>Motivo da entrega <span class="obr">*</span></label><select id="lMotivo"><option value="">—</option>' + MOTIVOS_EPI.map(x => '<option' + (x === L.motivo ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' : '') +
      (c === 'F01' ? '<div class="campo"><label>Devolução prevista <span class="obr">*</span></label><input type="date" id="lPrev" min="' + esc(L.data || C.hoje) + '" value="' + esc(L.prev || somaDias(C.hoje, prazoEmp)) + '"></div>' : '') +
      (c === 'E01' ? '<div class="campo"><label>Nota fiscal <span class="obr">*</span></label><input type="text" id="lNf" value="' + esc(L.nf || '') + '"></div>' : '') +
      (ent ? '<div class="campo"><label>' + (c === 'E01' ? 'Fornecedor <span class="obr">*</span>' : 'Origem / fornecedor') + '</label><input type="text" id="lForn" value="' + esc(L.forn || '') + '"></div>' : '') +
      (ent || c === 'S01' ? '<div class="campo"><label>' + (ent ? 'Pedido de compra' : 'Requisição em papel (se houver)') + '</label><input type="text" id="lReq" value="' + esc(L.req || '') + '"></div>' : '') +
      '<div class="campo largo"><label>' + (transf ? 'Motivo da transferência' : t === 'Descarte' ? 'Motivo do descarte' : c === 'D02' ? 'Motivo (rasgado, contaminado…)' : 'Justificativa') + (t.startsWith('Ajuste') || t === 'Descarte' ? ' <span class="obr">*</span>' : '') + '</label><input type="text" id="lJust" value="' + esc(L.just || '') + '"' + (transf ? ' placeholder="Ex.: reorganização da prateleira B"' : '') + '></div>' +
      '<div class="campo largo"><label>Observação</label><input type="text" id="lObs" value="' + esc(L.obs || '') + '"></div>' +
      '</div></div>' +
      '<h3 style="margin-top:20px">Itens</h3>' + dlMateriais(filtroMat(c)) +
      '<div class="painel">' +
      '<div class="itens-add2">' +
      '<div class="campo mat"><label>Material</label><input type="text" id="iMat" list="dlMat" placeholder="Digite código ou descrição"></div>' +
      (semLocal ? '<input type="hidden" id="iLoc" value="-"><span id="iLocBox"></span>' :
      '<div class="campo"><label>' + (transf ? 'Local de origem' : (SIN_T[t] > 0 ? 'Local (onde vai ficar)' : 'Local (de onde sai)')) + '</label><span id="iLocBox"><select id="iLoc"><option value="">Escolha o material</option></select></span></div>') +
      (loteLig() && (SIN_T[t] < 0 || transf) ? '<div class="campo oculto" id="iLoteWrap"><label>Lote</label><span id="iLoteBox"></span></div>' : '') +
      (loteLig() && t === 'Devolução' ? '<div class="campo oculto" id="iDevLoteWrap"><label>Lote devolvido</label><input type="text" id="iLoteD" style="text-transform:uppercase"></div>' +
        '<div class="campo oculto" id="iDevValWrap"><label>Validade</label><input type="date" id="iValD"></div>' : '') +
      (t === 'Entrada' || t === 'Saída' ? '<div class="campo oculto" id="iCaWrap"><label>CA (EPI)</label><span id="iCaBox"></span></div>' : '') +
      (c === 'E01' || c === 'E02' ? '<div class="campo oculto" id="iFdsWrap"><label>FDS · fornecedor / fabricante</label><span id="iFdsBox"></span></div>' : '') +
      (transf ? '<div class="campo"><label>Local de destino</label>' + selLocal('iDest', '', { soAtivos: true }) + '</div>' : '') +
      '<div class="campo"><label>Quantidade</label><div style="display:flex;gap:6px"><input type="number" id="iQ" min="0" step="any" style="flex:1;min-width:80px">' +
      (SIN_T[t] < 0 || transf ? '<button class="btn peq" type="button" id="iTudo" title="Usar todo o saldo do item neste local">Tudo</button>' : '') + '</div></div>' +
      (ent ? '<div class="campo"><label>Valor unitário (R$)</label><input type="number" id="iVu" min="0" min="0" step="0.01"></div>' +
        '<div class="campo"><label>Lote</label><input type="text" id="iLote"></div>' +
        '<div class="campo"><label>Validade</label><input type="date" id="iVal"></div>' : '') +
      '<button class="btn" type="button" id="iAdd">Adicionar</button>' +
      '<button class="btn" type="button" id="iLimpa" title="Apaga o que foi digitado nesta linha (os itens já adicionados ficam)">Limpar linha</button>' +
      '</div><div class="info-saldo" id="iInfo"></div>' +
      (transf ? '<details style="margin-top:10px"><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">Esvaziar um local (transferir tudo o que há nele)</summary>' +
        '<div class="itens-add2" style="margin-top:10px"><div class="campo"><label>Local de origem</label>' + selLocal('eOrig', '', {}) + '</div>' +
        '<div class="campo"><label>Local de destino</label>' + selLocal('eDest', '', { soAtivos: true }) + '</div>' +
        '<button class="btn" type="button" id="eAdd">Adicionar todos os itens</button></div></details>' +
        '<p style="margin-top:10px"><button class="btn" type="button" id="eEnd">Endereçar pendentes (SEM_ESTRATEGIA e TRANSITORIO)</button></p>' : '') +
      '<div id="tItens" style="margin-top:12px"></div>' +
      '</div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="lLimpar">Limpar</button><button class="btn prim" type="button" id="lGravar">Registrar ' + esc(c + ' · ' + MOVS[c][0].toLowerCase()) + '</button></div>';

    renderItensLanc();
    $$('.tipos button', el).forEach(b => b.onclick = () => { guardaLanc(); L.mov = b.dataset.mov; L.itens = []; renderLancar(tela, alvo); });
    const iMat = $('#iMat');
    const atualizaCA = m => {
      if (!$('#iCaWrap')) return;
      $('#iCaWrap').classList.toggle('oculto', !(m && m.epi));
      if (!m || !m.epi) { $('#iCaBox').innerHTML = ''; return; }
      if (m.caPadrao) {
        const c = C.mapaCA[m.caPadrao] || { fab: '' };
        $('#iCaBox').innerHTML = '<select id="iCa"><option value="' + esc(m.caPadrao) + '" selected>' + esc(m.caPadrao + ' · ' + c.fab + (c.validade && c.validade < C.hoje ? ' (VENCIDO)' : '')) + '</option></select>' +
          '<span class="nota">CA do material. Outro CA ou fabricante = outro material (WMS → Materiais).</span>';
        return;
      }
      const usados = new Set(C.mats.filter(x => x.caPadrao).map(x => x.caPadrao));
      const lista = C.cas.filter(c => c.ativo && c.tipo === m.fam && !usados.has(c.ca));
      const outros = C.cas.filter(c => c.ativo && c.tipo !== m.fam && !usados.has(c.ca));
      const opt = c => '<option value="' + esc(c.ca) + '"' + (c.ca === m.caPadrao ? ' selected' : '') + '>' + esc(c.ca + ' · ' + c.fab + (c.validade && c.validade < C.hoje ? ' (VENCIDO)' : '')) + '</option>';
      $('#iCaBox').innerHTML = '<select id="iCa"><option value="">Sem CA (material sem CA no cadastro)</option>' + lista.map(opt).join('') +
        (outros.length ? '<optgroup label="Outros tipos de EPI">' + outros.map(opt).join('') + '</optgroup>' : '') + '</select>' +
        '<span class="nota">Este material não tem CA no cadastro: pode sair sem CA ou com o CA escolhido.</span>';
    };
    const atualizaFds = m => {
      if (!$('#iFdsWrap')) return;
      $('#iFdsWrap').classList.toggle('oculto', !(m && m.quimico));
      if (!m || !m.quimico) { $('#iFdsBox').innerHTML = ''; return; }
      const fs = fdsDe(m.cod);
      $('#iFdsBox').innerHTML = fs.length ? '<select id="iFds"><option value="">' + (m.fdsObrig ? 'Escolha…' : 'Não informar') + '</option>' + fs.map(f => '<option>' + esc(f.forn) + '</option>').join('') + '</select>' +
        '<span class="nota">De qual fornecedor / fabricante é o produto recebido</span>' :
        '<span class="msg ' + (m.fdsObrig ? 'erro' : 'aviso') + '" style="box-shadow:none;display:block;margin:0">Sem FDS cadastrada' + (m.fdsObrig ? ': a entrada fica bloqueada. Cadastre em Segurança → Químicos e FDS.' : '.') + '</span>';
    };
    // o que a pessoa já escolheu na linha: a sugestão não passa por cima quando muda a quantidade ou outro campo
    let escolheu = { dest: false, loc: false, lote: '' }, sugerindo = false;
    if ($('#iDest')) $('#iDest').addEventListener('change', () => { if (!sugerindo) escolheu.dest = !!$('#iDest').value; });
    const atualizaLocal = () => {
      const m = matDoTexto(iMat.value);
      atualizaCA(m); atualizaFds(m);
      if (semLocal) { info(); return; }
      if (!m) { $('#iLocBox').innerHTML = '<select id="iLoc"><option value="">Escolha o material</option></select>'; $('#iInfo').textContent = ''; return; }
      escolheu = { dest: false, loc: false, lote: '' }; // outro material: volta a valer a sugestão
      if (c === 'E04') $('#iLocBox').innerHTML = '<select id="iLoc"><option value="HIGIENIZACAO">HIGIENIZACAO</option></select>';
      else if (SIN_T[t] > 0 && estrLigada() && ['E01', 'E02', 'E03', 'E05'].includes(c)) {
        const sg = planoEstrategia(m, num($('#iQ').value) || 1, { pend: pendenteLanc(L) });
        UI.lancSug = { cod: m.cod, local: sg[0].local };
        $('#iLocBox').innerHTML = selLocal('iLoc', sg[0].local, { soAtivos: true }) + '<span class="nota" id="iSug">' + esc(notaSug(sg)) + '</span>';
      }
      else if (SIN_T[t] > 0) { const sg = sugerirEndereco(m); $('#iLocBox').innerHTML = selLocal('iLoc', sg.cod, { soAtivos: true }) + (sg.cod ? '<span class="nota">Sugestão: ' + esc(sg.cod) + ' (' + esc(sg.motivo) + ')</span>' : ''); }
      else {
        const com = Object.keys(locsD(m)).filter(k => locsD(m)[k] > 1e-9);
        let pref = locsD(m)[m.local] > 1e-9 ? m.local : (com.length === 1 ? com[0] : '');
        const pl = MOV_SUG_SAIDA.includes(c) ? planoSaida(m, num($('#iQ').value) || 1) : null;
        if (pl && pl.ctl && pl.partes.length) pref = pl.partes[0].loc;
        UI.saiSug = pl && pl.ctl ? { cod: m.cod, loc: pref } : null;
        $('#iLocBox').innerHTML = com.length ? selLocal('iLoc', pref, { saldoDe: m }) + (UI.saiSug ? '<span class="nota" id="iSugS">' + esc(textoPlanoSaida(m, pl)) + '</span>' : '') : '<select id="iLoc"><option value="">Sem saldo em nenhum local</option></select>';
      }
      $('#iLoc').onchange = () => { escolheu.loc = true; escolheu.lote = ''; info(); };
      if (transf && estrLigada()) sugerirDestino();
      info();
    };
    /** transferência: destino sugerido pela estratégia (sem a origem) */
    const sugerirDestino = () => {
      const m = matDoTexto(iMat.value), o = $('#iLoc') ? $('#iLoc').value : '';
      if (!m || !o || !$('#iDest')) return;
      const sg = planoEstrategia(m, num($('#iQ').value) || 1, { excluir: o, pend: pendenteLanc(L) });
      const mantem = escolheu.dest && $('#iDest').value && $('#iDest').value !== o;
      UI.lancSug = { cod: m.cod, local: mantem && $('#iDest').value !== sg[0].local ? '' : sg[0].local, origem: o };
      if (!mantem) { escolheu.dest = false; sugerindo = true; $('#iDest').value = sg[0].local; $('#iDest').dispatchEvent(new Event('change', { bubbles: true })); sugerindo = false; }
      $('#iInfo').dataset.sug = notaSug(sg);
    };
    /** quantidade digitada muda a sugestão de saída (FIFO/FEFO/LIFO) */
    if ($('#iQ')) $('#iQ').addEventListener('input', () => {
      const m = matDoTexto(iMat.value); if (!m || !UI.saiSug || UI.saiSug.cod !== m.cod || !$('#iSugS')) return;
      const pl = planoSaida(m, num($('#iQ').value) || 1);
      if (!escolheu.loc && !escolheu.lote && $('#iLoc').value === UI.saiSug.loc && pl.partes.length && pl.partes[0].loc !== UI.saiSug.loc) { UI.saiSug.loc = pl.partes[0].loc; $('#iLoc').value = UI.saiSug.loc; info(); }
      $('#iSugS').textContent = textoPlanoSaida(m, pl);
    });
    /** quantidade digitada muda a divisão sugerida */
    if ($('#iQ')) $('#iQ').addEventListener('input', () => {
      const m = matDoTexto(iMat.value); if (!m || !estrLigada() || !UI.lancSug || UI.lancSug.cod !== m.cod) return;
      if (transf) { sugerirDestino(); info(); return; }
      if (!['E01', 'E02', 'E03', 'E05'].includes(c)) return;
      const manual = escolheu.loc || $('#iLoc').value !== UI.lancSug.local;
      const sg = planoEstrategia(m, num($('#iQ').value) || 1, { pend: pendenteLanc(L) });
      if (!manual) { UI.lancSug.local = sg[0].local; $('#iLoc').value = sg[0].local; }
      if ($('#iSug')) $('#iSug').textContent = notaSug(sg);
    });
    const info = () => {
      const m = matDoTexto(iMat.value); if (!m) return;
      const loc = semLocal ? '' : $('#iLoc').value;
      if (loc && transf && estrLigada() && (!UI.lancSug || UI.lancSug.origem !== loc)) { sugerirDestino(); }
      $('#iInfo').textContent = (transf && $('#iInfo').dataset.sug ? 'Destino pela estratégia: ' + $('#iInfo').dataset.sug + ' · ' : '') + (m.epi ? 'EPI · CA padrão ' + (m.caPadrao || '—') + ' · ' : m.acess ? 'Acessório de EPI · ' : '') + 'Saldo total: ' + qtd(m.saldo) + ' ' + m.un + (m.locsTxt ? ' (' + m.locsTxt + ')' : '') +
        (loc ? ' · disponível em ' + loc + ' considerando a lista: ' + qtd(dispLocal(m.cod, loc)) + ' ' + m.un : '') +
        (t === 'Entrada' && m.local ? ' · endereço fixo ' + m.fixos.join(', ') : '') + ' · último custo ' + brl(m.cm) + (m.val ? ' · controla validade' : '');
      atualizaLote(m, loc);
    };
    /** saldo por lote: na saída e na transferência, escolhe o lote quando o endereço tem mais de um */
    const atualizaLote = (m, loc) => {
      if ($('#iDevLoteWrap')) {
        const d = m.val ? ultimaEntregaLote(m.cod, $('#lPessoa') ? $('#lPessoa').value : '') : null;
        $('#iDevLoteWrap').classList.toggle('oculto', !m.val); $('#iDevValWrap').classList.toggle('oculto', !m.val);
        UI.devLote = d ? Object.assign({ cod: m.cod }, d) : null;
        const quem = m.cod + '|' + ($('#lPessoa') ? $('#lPessoa').value : ''); // só preenche de novo se mudar o material ou a pessoa
        if ($('#iDevLoteWrap').dataset.quem !== quem) { $('#iDevLoteWrap').dataset.quem = quem; $('#iLoteD').value = d ? d.lote : ''; $('#iValD').value = d ? d.val : ''; }
      }
      if (!$('#iLoteWrap')) return;
      const ls = loc ? dispLotes(m.cod, loc) : [];
      $('#iLoteWrap').classList.toggle('oculto', ls.length < 2);
      if (ls.length < 2) { $('#iLoteBox').innerHTML = ''; return; }
      const hoje = UI.lanc.data || C.hoje, pular = UI.lanc.tipo === 'Saída' && modoVenc() !== 'Liberar';
      const ctl = UI.lanc.tipo === 'Saída' ? ctlSaida(m) : '';
      if (ctl) ls.sort(ordemSaida(ctl));
      const sugL = ls.find(l => !(pular && l.val && l.val < hoje)) || ls[0], pad = ls.find(l => chaveLote(l) === escolheu.lote) || sugL;
      if (UI.saiSug && UI.saiSug.cod === m.cod) UI.saiSug.lote = loc === UI.saiSug.loc ? chaveLote(sugL) : '';
      $('#iLoteBox').innerHTML = '<select id="iLote">' + ls.map(l => '<option value="' + esc(chaveLote(l)) + '"' + (l === pad ? ' selected' : '') + '>' + esc(textoLote(l, hoje)) + '</option>').join('') + '</select>' +
        '<span class="nota">Se faltar, completa com o próximo lote (' + (ctl ? ctl + ': ' + NOME_CTL[ctl] : 'vence primeiro') + ')</span>';
      $('#iLote').onchange = () => { escolheu.lote = $('#iLote').value; };
    };
    iMat.oninput = atualizaLocal;
    if ($('#iTudo')) $('#iTudo').onclick = () => {
      const m = matDoTexto(iMat.value), loc = $('#iLoc').value;
      if (!m || !loc) { toast('Escolha o material e o local.', 'erro'); return; }
      $('#iQ').value = Math.max(dispLocal(m.cod, loc), 0);
    };
    $('#iAdd').onclick = adicionarItem;
    $('#iLimpa').onclick = () => limparLinhaItem();
    if ($('#lData')) $('#lData').addEventListener('input', () => { const d = $('#lData').value; $('#lDataAv').textContent = d && d !== hojeStr() ? '⚠ Data retroativa: ' + fmtD(d) : ''; });
    if ($('#lPrev')) $('#lData').addEventListener('change', () => { $('#lPrev').min = $('#lData').value; if ($('#lPrev').value < $('#lData').value) $('#lPrev').value = $('#lData').value; });
    $('#iQ').onkeydown = e => { if (e.key === 'Enter') adicionarItem(); };
    if ($('#eAdd')) $('#eAdd').onclick = () => {
      const o = $('#eOrig').value, d = $('#eDest').value;
      if (!o || !d) { toast('Escolha o local de origem e o de destino.', 'erro'); return; }
      if (o === d) { toast('Origem e destino iguais.', 'erro'); return; }
      let n = 0;
      C.mats.forEach(m => {
        const q = Math.round(dispLocal(m.cod, o) * 1000) / 1000;
        if (q > 1e-9) { L.itens.push({ codigo: m.cod, quantidade: q, local: o, localDestino: d }); n++; }
      });
      toast(n ? n + ' item(ns) de ' + o + ' adicionados. Confira e registre.' : 'O local ' + o + ' não tem saldo.', n ? 'ok' : 'erro');
      renderItensLanc();
    };
    if ($('#eEnd')) $('#eEnd').onclick = enderecarPendentes;
    $('#lLimpar').onclick = () => { UI.lanc = UI.lancs[tela] = { mov: c, itens: [] }; renderLancar(tela, alvo); };
    $('#lGravar').onclick = e => gravarLanc(e.target, tela, alvo);
  }
  function baixarListaMateriais() {
    csv('lista_materiais', [
      { t: 'Código', csv: r => r.cod }, { t: 'Material', csv: r => r.desc }, { t: 'Família', csv: r => r.fam },
      { t: 'Unidade', csv: r => r.un }, { t: 'Saldo', csv: r => r.saldo }, { t: 'Locais com saldo', csv: r => r.locsTxt }, { t: 'Endereço fixo (estratégia)', csv: r => (r.fixos || []).join(' ') }
    ], C.mats.filter(m => m.ativo).sort((a, b) => a.cod.localeCompare(b.cod)));
  }
  const assinaEpi = () => sim(C.cfg['Assinatura na entrega de EPI'] == null || C.cfg['Assinatura na entrega de EPI'] === '' ? 'Sim' : C.cfg['Assinatura na entrega de EPI']);
  /** quais materiais cada código aceita */
  function filtroMat(c) {
    if (c === 'S02' || c === 'S03') return m => m.ent;
    if (c === 'E04') return m => m.epi;
    if (c === 'S01') return m => !m.ent && !(C.unidades || []).some(u => u.cod === m.cod);
    if (c === 'F01') return m => ehFerramenta(m.fam);
    return null;
  }
  const SIN_T = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0, 'Descarte': -1, 'Devolução p/ descarte': 0, 'Empréstimo': -1 };

  /** Saldo do material no local, já descontando/somando o que está na lista do lançamento em andamento. */
  function dispLocal(cod, loc) {
    const m = C.mapa[cod];
    let q = (m && locsD(m)[loc]) || 0;
    const sin = SIN_T[UI.lanc.tipo];
    UI.lanc.itens.forEach(i => {
      if (i.codigo !== cod) return;
      if (UI.lanc.tipo === 'Transferência') { if (i.local === loc) q -= i.quantidade; if (i.localDestino === loc) q += i.quantidade; }
      else if (i.local === loc) q += sin * i.quantidade;
    });
    return Math.round(q * 1000) / 1000;
  }

  // ---- saldo por lote no lançamento (WMS etapa 4)
  const loteLig = () => C.cfg['Armazenagem: saldo por lote e validade'] === 'Sim';
  // saldo disponível (sem o reservado pelas tarefas de estoque) para as saídas e transferências
  const locsD = m => (m && m.locsDisp) || (m && m.locs) || {};
  const lotesD = m => (m && m.lotesLocDisp) || (m && m.lotesLoc) || {};
  const modoVenc = () => C.cfg['Armazenagem: saída de lote vencido'] || 'Bloquear';
  const fmtCurto = d => d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(2, 4) : '';
  const textoLote = (l, hoje) => (l.lote || 's/ lote') + (l.val ? ' · val ' + fmtCurto(l.val) + (hoje && l.val < hoje ? ' VENCIDO' : '') : '') + (l.ent ? ' · entrou ' + fmtCurto(l.ent) : '') + ' · saldo ' + qtd(l.q);
  // ---- sugestão de saída (WMS etapa 5), igual ao Code.gs: FIFO / FEFO / LIFO em todos os endereços; empate: menor saldo
  const sugSaiLig = () => C.cfg['Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)'] === 'Sim';
  const ctlSaida = m => m && sugSaiLig() && ['FIFO', 'FEFO', 'LIFO'].includes(m.ctlSaida) ? m.ctlSaida : '';
  const MOV_SUG_SAIDA = ['S01', 'S02', 'S03'];
  const LOC_SISTEMA = ['SEM_ESTRATEGIA', 'TRANSITORIO', 'RECEBIMENTO', 'PRONTOS'];
  const LOC_FORA_SAIDA = ['SEM_ESTRATEGIA', 'TRANSITORIO', 'RECEBIMENTO', 'PRONTOS', 'HIGIENIZACAO', 'LAVANDERIA', 'SUCATA', '(sem local)'];
  const NOME_CTL = { FIFO: 'entrada mais antiga', FEFO: 'vence primeiro', LIFO: 'última entrada' };
  function cmpSaida(ctl, a, b) {
    const va = String(a.val || ''), vb = String(b.val || ''), ea = String(a.ent || ''), eb = String(b.ent || '');
    if (ctl === 'FIFO') return ea.localeCompare(eb);
    if (ctl === 'LIFO') return eb.localeCompare(ea);
    if (!!va !== !!vb) return va ? -1 : 1;
    return va.localeCompare(vb) || ea.localeCompare(eb);
  }
  const ordemSaida = ctl => (a, b) => cmpSaida(ctl, a, b) || (a.q - b.q) || String(a.loc || '').localeCompare(String(b.loc || '')) || String(a.lote || '').localeCompare(String(b.lote || ''));
  /** inventário aberto que trava o material no endereço (mesma regra do bloqueioInv_) */
  function invTrava(m, loc) {
    return (C.invAbertos || []).some(i => {
      const ls = String(i.locais || '').split(',').map(x => x.trim().toUpperCase()).filter(Boolean);
      if (ls.length && !ls.includes('TODOS') && !ls.includes(loc)) return false;
      if ((i.materiais || []).length) return i.materiais.includes(m.cod);
      return !i.fam || i.fam === 'Todas' || i.fam === m.fam;
    });
  }
  /** lotes do endereço para a sugestão: com saldo por lote, os da lista; sem, os do histórico menos o que já está na lista */
  function lotesSug(m, loc, cru) {
    if (cru) return (lotesD(m)[loc] || []).filter(l => l.q > 1e-9).map(l => Object.assign({}, l));
    if (loteLig()) return dispLotes(m.cod, loc);
    const it = { lotesLoc: { [loc]: (lotesD(m)[loc] || []).map(l => Object.assign({}, l)) } };
    UI.lanc.itens.forEach(i => { if (i.codigo === m.cod && i.local === loc) lotesTirar(it, loc, i.quantidade, null, {}); });
    return it.lotesLoc[loc].filter(l => l.q > 1e-9);
  }
  /** plano de saída: [{ loc, lote, val, ent, q }] e o que falta; opc.cru = sem descontar a lista; opc.hoje = data da saída */
  function planoSaida(m, q, opc) {
    opc = opc || {};
    const ctl = ctlSaida(m), hoje = opc.hoje || UI.lanc.data || C.hoje, pular = modoVenc() !== 'Liberar', cands = [];
    if (!ctl) return { ctl: '', partes: [], falta: q };
    Object.keys(lotesD(m)).forEach(loc => {
      const lc = C.mapaLoc[loc];
      if (LOC_FORA_SAIDA.includes(loc) || !lc || lc.blSai || invTrava(m, loc) || C.retidas.has(m.cod + '|' + loc)) return;
      lotesSug(m, loc, opc.cru).forEach(l => { if (!(pular && l.val && l.val < hoje)) cands.push(Object.assign({ loc }, l)); });
    });
    cands.sort(ordemSaida(ctl));
    const partes = []; let resta = q;
    cands.forEach(l => { if (resta <= 1e-9) return; const t = Math.round(Math.min(l.q, resta) * 1000) / 1000; resta = Math.round((resta - t) * 1000) / 1000; partes.push({ loc: l.loc, lote: l.lote, val: l.val, ent: l.ent, q: t }); });
    return { ctl, partes, falta: resta };
  }
  /** texto da sugestão: "FIFO (entrada mais antiga): 8 de ALM-01 (L2311, entrou 03/11/26) + 4 de EPI-02" */
  function textoPlanoSaida(m, pl) {
    if (!pl.partes.length) return pl.ctl + ': sem saldo disponível para sugerir';
    const comLote = loteLig();
    return pl.ctl + ' (' + NOME_CTL[pl.ctl] + '): ' + pl.partes.map(p => qtd(p.q) + ' de ' + p.loc +
      (comLote ? ' (' + (p.lote || 's/ lote') + (p.val ? ', val ' + fmtCurto(p.val) : '') + (p.ent ? ', entrou ' + fmtCurto(p.ent) : '') + ')' : (p.ent ? ' (entrou ' + fmtCurto(p.ent) + ')' : ''))).join(' + ') +
      (pl.falta > 1e-9 ? ' · faltam ' + qtd(pl.falta) + ' ' + m.un : '') + (pl.partes.length > 1 ? ' · divide ao adicionar' : '');
  }
  /** lotes do material no endereço, descontando o que já está na lista do lançamento */
  function dispLotes(cod, loc) {
    const m = C.mapa[cod]; if (!m) return [];
    const ls = (lotesD(m)[loc] || []).map(l => Object.assign({}, l));
    const transf = UI.lanc.tipo === 'Transferência', sin = SIN_T[UI.lanc.tipo];
    UI.lanc.itens.forEach(i => {
      if (i.codigo !== cod || !i.entradaLote) return;
      const k = chaveLote({ lote: i.lote, val: i.validade, ent: i.entradaLote });
      let l = ls.find(x => chaveLote(x) === k);
      const d = i.local === loc ? (transf ? -1 : sin) : (transf && i.localDestino === loc ? 1 : 0);
      if (!d) return;
      if (!l) { l = { lote: i.lote || '', val: i.validade || '', ent: i.entradaLote, q: 0 }; ls.push(l); }
      l.q = Math.round((l.q + d * i.quantidade) * 1000) / 1000;
    });
    return ls.filter(l => l.q > 1e-9).sort(ordemLotes);
  }
  /** divide as linhas pelos lotes: primeiro o escolhido, depois a ordem padrão (vence primeiro, entrada mais antiga) */
  function dividirPorLote(m, loc, itens, t) {
    const ls = dispLotes(m.cod, loc), hoje = UI.lanc.data || C.hoje, modo = modoVenc(), saida = t === 'Saída';
    if (!ls.length) return itens;
    const venc = l => l.val && l.val < hoje;
    const selK = $('#iLote') ? $('#iLote').value : '', sel = ls.find(l => chaveLote(l) === selK);
    if (sel && saida && venc(sel) && modo === 'Bloquear') { toast('Lote ' + (sel.lote || 's/ lote') + ' vencido em ' + fmtD(sel.val) + ': saída bloqueada. Lance o descarte (D01).', 'erro'); return null; }
    const ctl = saida ? ctlSaida(m) : '';
    if (ctl) ls.sort(ordemSaida(ctl));
    const ordem = (sel ? [sel] : []).concat(ls.filter(l => l !== sel && !(saida && modo !== 'Liberar' && venc(l))));
    const out = [];
    for (const it of itens) {
      let resta = it.quantidade;
      for (const l of ordem) {
        if (resta <= 1e-9) break;
        const q = Math.round(Math.min(l.q, resta) * 1000) / 1000; if (q <= 0) continue;
        l.q = Math.round((l.q - q) * 1000) / 1000; resta = Math.round((resta - q) * 1000) / 1000;
        out.push(Object.assign({}, it, { quantidade: q, lote: l.lote, validade: l.val, entradaLote: l.ent }));
      }
      if (resta > 1e-9) { toast('Saldo não vencido insuficiente de ' + m.cod + ' em ' + loc + ': faltam ' + qtd(resta) + ' ' + m.un + (modo === 'Bloquear' ? '. O restante está vencido e não pode sair (descarte, D01).' : '. Para usar o lote vencido, escolha-o na lista.'), 'erro'); return null; }
    }
    if (out.length > itens.length) toast(m.cod + ' dividido por lote: ' + out.map(x => (x.lote || 's/ lote') + ' (' + qtd(x.quantidade) + ')').join(', ') + '.', 'ok');
    return out;
  }
  /** lote da última entrega do material à pessoa (a devolução volta para ele) */
  function ultimaEntregaLote(cod, pessoa) {
    const p = String(pessoa || '').trim().toUpperCase(), ev = /^EV:/.test(p) ? p.slice(3) : '';
    const m = C.movs.filter(x => x.ativo && x.tipo === 'Saída' && x.cod === cod && (ev ? x.doc.toUpperCase() === ev : String(x.pessoa || '').trim().toUpperCase() === p))
      .sort((a, b) => String(b.id).localeCompare(String(a.id)))[0];
    return m && (m.entL || m.lote || m.validade) ? { lote: String(m.lote || '').trim(), val: m.validade || '', ent: m.entL || '' } : null;
  }

  function guardaLanc() {
    const L = UI.lanc, v = id => { const x = $('#' + id); return x ? x.value : undefined; };
    if (v('lData') !== undefined && v('lData') !== L.data) { L.data = v('lData'); L.dataEm = hojeStr(); } L.pessoa = v('lPessoa'); L.dest = v('lDest'); L.empresa = v('lEmpresa');
    L.nf = v('lNf'); L.forn = v('lForn'); L.req = v('lReq'); L.just = v('lJust'); L.obs = v('lObs'); L.motivo = v('lMotivo'); L.prev = v('lPrev');
  }

  function adicionarItem() {
    const L = UI.lanc, t = L.tipo;
    const m = matDoTexto($('#iMat').value);
    if (!m) { toast('Escolha um material da lista.', 'erro'); return; }
    const f = filtroMat(L.mov);
    if (f && !f(m)) { toast(L.mov === 'S01' ? 'EPI e acessório de EPI se entregam na tela Entrega de EPI (S02).' : L.mov === 'F01' ? 'Empréstimo só de materiais de famílias de ferramentas.' : (L.mov === 'S02' || L.mov === 'S03' ? 'Este lançamento aceita só EPI e acessório de EPI.' : 'Este lançamento aceita só EPI.'), 'erro'); return; }
    const loc = $('#iLoc').value;
    if (!loc) { toast(SIN_T[t] > 0 ? 'Escolha o local.' : 'Este material não tem saldo no local escolhido.', 'erro'); return; }
    const q = num($('#iQ').value);
    if (!(q > 0)) { toast('Informe a quantidade.', 'erro'); return; }
    const it = { codigo: m.cod, quantidade: q, local: loc === '-' ? '' : loc };
    if (m.epi && (t === 'Entrada' || t === 'Saída')) {
      it.ca = $('#iCa') ? $('#iCa').value : '';
      // EPI sem CA no cadastro (ex.: luva usada higienizada) sai sem CA; com CA no cadastro, o CA é obrigatório
      if (!it.ca && m.caPadrao) { toast('Escolha o CA do EPI.', 'erro'); return; }
      if (!it.ca) delete it.ca;
      const c = it.ca && C.mapaCA[it.ca];
      if (t === 'Saída' && c && c.validade && c.validade < (L.data || C.hoje)) { toast('CA ' + it.ca + ' vencido em ' + fmtD(c.validade) + '. Não é permitido entregar EPI com CA vencido.', 'erro'); return; }
    }
    if (m.quimico && (L.mov === 'E01' || L.mov === 'E02')) {
      it.fds = $('#iFds') ? $('#iFds').value : '';
      if (m.fdsObrig && !it.fds) { toast(fdsDe(m.cod).length ? 'Escolha de qual fornecedor / fabricante é a FDS do produto.' : m.cod + ' não tem FDS cadastrada (Segurança → Químicos e FDS).', 'erro'); return; }
      if (!it.fds) delete it.fds;
    }
    if (m.quimico && L.mov === 'S01' && m.fdsObrig && !fdsDe(m.cod).length) { toast(m.cod + ' é produto químico sem FDS cadastrada: cadastre a FDS antes da saída (Segurança → Químicos e FDS).', 'erro'); return; }
    if (t === 'Entrada') {
      it.valorUnitario = num($('#iVu').value); if (it.valorUnitario < 0) { toast('O valor unitário não pode ser negativo.', 'erro'); return; } it.lote = $('#iLote').value.trim(); it.validade = $('#iVal').value;
      if (m.val && !it.validade) { toast('Este material controla validade: informe a data de validade.', 'erro'); return; }
    }
    if ($('#iDevLoteWrap') && m.val) {
      it.lote = $('#iLoteD').value.trim().toUpperCase(); it.validade = $('#iValD').value;
      const d = UI.devLote;
      if (d && d.cod === m.cod && d.lote === it.lote && d.val === it.validade) it.entradaLote = d.ent; // mesmo lote da entrega: volta com a data de entrada original
    }
    if (t === 'Transferência') {
      it.localDestino = $('#iDest').value;
      if (!it.localDestino) { toast('Escolha o local de destino.', 'erro'); return; }
      if (it.localDestino === loc) { toast('Origem e destino iguais.', 'erro'); return; }
    }
    if (['Saída', 'Descarte', 'Empréstimo'].includes(t) && LOC_SISTEMA.includes(loc)) { toast(loc + ' é um local de sistema: transfira o saldo para um endereço antes de dar saída (WMS → Transferência → Endereçar pendentes).', 'erro'); return; }
    // sugestão de saída mantida (endereço e lote sugeridos): divide a quantidade pelos endereços e lotes do plano
    if (MOV_SUG_SAIDA.includes(L.mov) && UI.saiSug && UI.saiSug.cod === m.cod && loc === UI.saiSug.loc && (!$('#iLote') || !UI.saiSug.lote || $('#iLote').value === UI.saiSug.lote)) {
      const pl = planoSaida(m, q);
      if (pl.partes.length && pl.falta <= 1e-9) {
        const novos = pl.partes.map(p => Object.assign({}, it, { local: p.loc, quantidade: p.q }, loteLig() ? { lote: p.lote, validade: p.val, entradaLote: p.ent } : {}));
        if (novos.length > 1) toast(m.cod + ' dividido pela sugestão ' + pl.ctl + ': ' + novos.map(x => qtd(x.quantidade) + ' de ' + x.local + (loteLig() ? ' (' + (x.lote || 's/ lote') + ')' : '')).join(', ') + '.', 'ok');
        novos.forEach(x => L.itens.push(x));
        UI.saiSug = null; limparLinhaItem(true); renderItensLanc();
        return;
      }
    }
    if (SIN_T[t] < 0 || t === 'Transferência') {
      const disp = dispLocal(m.cod, loc);
      if (q > disp + 1e-9) { toast('Saldo insuficiente em ' + loc + ': ' + qtd(Math.max(disp, 0)) + ' ' + m.un + ' disponível (considerando a lista).', 'erro'); return; }
    }
    // estratégia de entrada: se o endereço sugerido foi mantido, divide a quantidade pelos endereços do plano
    const destIt = t === 'Transferência' ? it.localDestino : it.local;
    let novos = [it];
    if (estrLigada() && UI.lancSug && UI.lancSug.cod === m.cod && destIt === UI.lancSug.local && (['E01', 'E02', 'E03', 'E05'].includes(L.mov) || t === 'Transferência')) {
      const plano = planoEstrategia(m, q, { excluir: t === 'Transferência' ? it.local : '', pend: pendenteLanc(L) });
      novos = plano.map(x => Object.assign({}, it, t === 'Transferência' ? { localDestino: x.local } : { local: x.local }, { quantidade: x.q }));
      if (plano.length > 1) toast(m.cod + ' dividido pela estratégia: ' + textoPlano(plano) + '.', 'ok');
    }
    if (loteLig() && (SIN_T[t] < 0 || t === 'Transferência')) { novos = dividirPorLote(m, loc, novos, t); if (!novos) return; }
    novos.forEach(x => L.itens.push(x));
    UI.lancSug = null;
    limparLinhaItem(true);
    renderItensLanc();
  }
  const notaSug = sg => 'Estratégia: ' + (sg.length > 1 ? textoPlano(sg) : sg[0].local) + ' (' + sg[0].motivo + (sg.length > 1 ? '; divide ao adicionar' : '') + ')';
  /** apaga os campos da linha de inclusão de item (material, local, quantidade, valor, lote…) */
  function limparLinhaItem(depoisDeAdicionar) {
    $('#iMat').value = ''; $('#iQ').value = ''; $('#iInfo').textContent = '';
    if ($('#iLoc') && $('#iLoc').tagName === 'SELECT') $('#iLocBox').innerHTML = '<select id="iLoc"><option value="">Escolha o material</option></select>';
    if ($('#iVu')) { $('#iVu').value = ''; $('#iLote').value = ''; $('#iVal').value = ''; }
    if ($('#iCaWrap')) { $('#iCaWrap').classList.add('oculto'); $('#iCaBox').innerHTML = ''; }
    if ($('#iFdsWrap')) { $('#iFdsWrap').classList.add('oculto'); $('#iFdsBox').innerHTML = ''; }
    if ($('#iLoteWrap')) { $('#iLoteWrap').classList.add('oculto'); $('#iLoteBox').innerHTML = ''; }
    if ($('#iDevLoteWrap')) { $('#iDevLoteWrap').classList.add('oculto'); $('#iDevValWrap').classList.add('oculto'); $('#iLoteD').value = ''; $('#iValD').value = ''; UI.devLote = null; }
    if (!depoisDeAdicionar && $('#iDest')) { $('#iDest').value = ''; $('#iDest').dispatchEvent(new Event('change', { bubbles: true })); }
    $('#iMat').focus();
  }

  function renderItensLanc() {
    const L = UI.lanc, ent = L.tipo === 'Entrada', transf = L.tipo === 'Transferência';
    const comLote = !ent && L.itens.some(i => i.lote || i.validade || i.entradaLote);
    const box = $('#tItens');
    if (!L.itens.length) { box.innerHTML = '<div class="vazio">Nenhum item adicionado. Você pode lançar vários materiais de uma vez.</div>'; return; }
    let total = 0;
    // saldo no local depois de cada linha (na ordem da lista)
    const sim = {};
    const pega = (cod, loc) => { const k = cod + '|' + loc; if (!(k in sim)) sim[k] = (locsD(C.mapa[cod])[loc] || 0); return k; };
    // armazenagem: ocupação do destino antes → depois e estratégia (quando algum controle está ligado)
    const az = ['E01', 'E02', 'E03', 'E05', 'T01', 'F02'].includes(L.mov) && armzLigado() ? { occ: ocupacao(), add: {} } : null;
    box.innerHTML = '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Material</th><th class="sem-ordem">' + (transf ? 'Origem → destino' : 'Local') + '</th><th class="sem-ordem num">Quantidade</th>' +
      (ent ? '<th class="sem-ordem num">Valor unit.</th><th class="sem-ordem">Lote</th><th class="sem-ordem">Validade</th>' : '') +
      (comLote ? '<th class="sem-ordem">Lote</th><th class="sem-ordem">Validade</th><th class="sem-ordem">Entrada</th>' : '') +
      '<th class="sem-ordem num">' + (transf ? 'Fica na origem' : 'Saldo no local após') + '</th>' + (az ? '<th class="sem-ordem">Armazenagem no destino</th>' : '') + '<th class="sem-ordem num">Valor</th><th class="sem-ordem"></th></tr></thead><tbody>' +
      L.itens.map((i, k) => {
        const m = C.mapa[i.codigo];
        const vu = ent ? i.valorUnitario : L.mov === 'E04' && m.volta ? 0 : valorEm(m, i.localDestino || i.local, 1);
        total += vu * i.quantidade;
        const ko = pega(i.codigo, i.local);
        if (transf) { sim[ko] -= i.quantidade; const kd = pega(i.codigo, i.localDestino); sim[kd] += i.quantidade; }
        else sim[ko] += SIN_T[L.tipo] * i.quantidade;
        return '<tr><td><strong>' + esc(m.cod) + '</strong> ' + esc(m.desc) + (i.ca ? ' <span class="selo maximo">CA ' + esc(i.ca) + '</span>' : '') + '</td><td>' + esc(transf ? i.local + ' → ' + i.localDestino : (i.local || '—')) + (i.atualizarPadrao ? ' <span class="nota">(vira padrão)</span>' : '') + '</td>' +
          '<td class="num">' + qtd(i.quantidade) + ' ' + esc(m.un) + (transf && Math.abs(sim[ko]) < 1e-9 ? ' <span class="selo maximo">total</span>' : '') + '</td>' +
          (ent ? '<td class="num">' + brl(i.valorUnitario) + '</td><td>' + esc(i.lote || '') + '</td><td>' + fmtD(i.validade) + '</td>' : '') +
          (comLote ? '<td>' + esc(i.lote || (i.entradaLote ? 's/ lote' : '')) + '</td><td>' + (i.validade ? fmtD(i.validade) + (i.validade < (L.data || C.hoje) ? ' <span class="selo zerado">vencido</span>' : '') : '') + '</td><td>' + fmtD(i.entradaLote) + '</td>' : '') +
          '<td class="num">' + qtd(Math.round(sim[ko] * 1000) / 1000) + '</td>' +
          (az ? '<td>' + celulaArmzLanc(az, m, transf ? i.localDestino : i.local, i.quantidade) + '</td>' : '') +
          '<td class="num">' + brl(vu * i.quantidade) + '</td><td><button class="btn peq perigo" type="button" data-rm="' + k + '">Remover</button></td></tr>';
      }).join('') + '</tbody></table></div><p class="nota" style="text-align:right">' + L.itens.length + ' itens · ' + brl(total) + (ent ? '' : ' (pelo último custo)') + '</p>';
    $$('[data-rm]', box).forEach(b => b.onclick = () => { L.itens.splice(+b.dataset.rm, 1); renderItensLanc(); });
  }

  // ---- Devolução do anterior na entrega de EPI higienizável (S02)
  /** tipo do EPI higienizável = família do código de higienizado (igual a tipoHig_ no Code.gs) */
  const tipoHig = cod => { const v = (C.mapa[cod] || {}).volta; return v ? (C.mapa[v] || {}).fam || v : ''; };
  /** o que a pessoa tem em mãos do mesmo tipo, novo e higienizado juntos: { q, cods, ult: última entrega { cod, q, data } } (mesma conta de pendenteEPI_ no Code.gs) */
  function pendenteEPI(pessoa, tipo) {
    let ult = null; const cods = {}, r3 = x => Math.round(x * 1000) / 1000;
    const vol = k => (C.mapa[k] || {}).volta;
    const tira = (c, q) => [c].concat(Object.keys(cods).filter(k => vol(k) === vol(c)), Object.keys(cods).filter(k => vol(k) !== vol(c))).forEach(k => { const x = Math.min(cods[k] || 0, q); if (x > 0) { cods[k] = r3(cods[k] - x); q = r3(q - x); } });
    const ms = C.movs.filter(m => m.ativo && m.pessoa === pessoa && tipoHig(m.cod) === tipo), comDev = new Set(ms.map(m => m.docOrig).filter(Boolean));
    ms.sort((a, b) => a.data.localeCompare(b.data) || String(a.id).localeCompare(String(b.id))).forEach(m => {
      if (['S01', 'S02', 'H01'].includes(m.mov)) { if (m.mov === 'S02' && m.motivo === 'Perda' && !comDev.has(m.doc)) tira(m.cod, m.q); cods[m.cod] = r3((cods[m.cod] || 0) + m.q); ult = m; }
      else if (['E03', 'E04', 'D02'].includes(m.mov)) tira(m.cod, m.q);
    });
    const q = r3(Object.values(cods).reduce((a, x) => a + x, 0));
    return { q, cods, ult: q > 0 ? ult : null };
  }
  /** o que o motivo da entrega sugere */
  const DEV_SUG = { 'Troca por desgaste': 'higienizar', 'Dano': 'descartar', 'Perda': 'nao' };
  const DEV_ROT = { higienizar: 'Devolveu, vai higienizar', descartar: 'Devolveu, vai descartar', nao: 'Não devolveu' };
  /** grupos higienizáveis da entrega, com a resposta de cada um. est guarda só o que a pessoa escolheu: { <tipo>: { dest, q, cod } } */
  function gruposDev(est, x) {
    if (!x.pessoa || x.motivo === 'Kit de admissão') return [];
    const g = {};
    x.itens.forEach(i => { const m = C.mapa[i.codigo]; if (!m || !m.volta || !(i.quantidade > 0)) return; const t = tipoHig(m.cod); (g[t] = g[t] || { tipo: t, cod: m.cod, un: m.un, desc: m.desc, q: 0 }).q += i.quantidade; });
    return Object.values(g).map(o => { const p = pendenteEPI(x.pessoa, o.tipo), e = est[o.tipo] || {}, tem = Object.keys(p.cods).filter(k => p.cods[k] > 1e-9);
      // o que voltou: o último entregue que ainda está com a pessoa; dá para trocar por outro do mesmo tipo
      const sug = p.ult && tem.includes(p.ult.cod) ? p.ult.cod : tem[0] || o.cod, dev = e.cod && C.mapa[e.cod] ? e.cod : sug;
      const ops = [...new Set(tem.concat(o.cod, C.mats.filter(m => m.ativo && m.volta && tipoHig(m.cod) === o.tipo).map(m => m.cod)))];
      return Object.assign(o, { pend: p, dev, ops, volta: C.mapa[dev].volta, dest: e.dest || (p.q > 0 ? DEV_SUG[x.motivo] || '' : 'nao'), qd: e.q != null ? e.q : Math.min(p.q || o.q, o.q) }); });
  }
  function desenharDev(box, est, x) {
    const gs = gruposDev(est, x); box.classList.toggle('oculto', !gs.length);
    box.innerHTML = gs.map((g, k) => '<div class="dev-ant"><h4 class="doc-tit">Devolução do anterior' + (gs.length > 1 ? ' · ' + esc(g.desc) : '') + ' <span class="obr">*</span></h4><p class="nota">' +
      (g.pend.ult ? 'Última entrega: ' + qtd(g.pend.ult.q) + ' ' + esc(g.un) + ' de ' + esc(g.pend.ult.cod) + ' em ' + fmtD(g.pend.ult.data) + ' · pendente com a pessoa: ' + qtd(g.pend.q) + ' ' + esc(g.un) : 'Nenhum anterior pendente com a pessoa.') + '</p>' +
      '<div class="op-botoes" role="group" aria-label="Devolução do anterior">' + Object.keys(DEV_ROT).map(d => '<button type="button" class="btn' + (g.dest === d ? ' prim' : '') + '" aria-pressed="' + (g.dest === d) + '" data-dv="' + k + '" data-dd="' + d + '">' + DEV_ROT[d] + '</button>').join('') + '</div>' +
      (g.dest && g.dest !== 'nao' ? (g.ops.length > 1 ? '<div class="campo dev-o"><label for="dvC' + k + '">O que devolveu</label><select id="dvC' + k + '" data-sem-busca="1">' + g.ops.map(c => '<option value="' + esc(c) + '"' + (c === g.dev ? ' selected' : '') + '>' + esc(c + ' · ' + C.mapa[c].desc) + (g.pend.cods[c] > 0 ? ' (com a pessoa)' : '') + '</option>').join('') + '</select></div>' : '') + '<div class="campo dev-q"><label for="dvQ' + k + '">Quantidade devolvida (' + esc(g.un) + ')</label><input type="number" id="dvQ' + k + '" min="0" step="any" inputmode="decimal" value="' + g.qd + '"></div>' : '') +
      '<p class="nota">' + (g.dest === 'higienizar' ? 'Volta como ' + esc(g.volta) + ', em HIGIENIZACAO.' : g.dest === 'descartar' ? 'Fica registrado como devolvido para descarte. Não volta ao saldo.' : g.dest === 'nao' && g.pend.q > 0 && x.motivo !== 'Perda' ? 'Continua pendente no nome da pessoa.' : '') + '</p></div>').join('');
    $$('[data-dv]', box).forEach(b => b.onclick = e => { e.stopPropagation(); const g = gs[+b.dataset.dv]; est[g.tipo] = Object.assign({}, est[g.tipo], { dest: b.dataset.dd }); desenharDev(box, est, x); });
    gs.forEach((g, k) => { const c = $('#dvC' + k, box); if (c) c.onchange = () => { est[g.tipo] = Object.assign({}, est[g.tipo], { cod: c.value }); desenharDev(box, est, x); };
      const i = $('#dvQ' + k, box); if (i) i.oninput = () => { est[g.tipo] = Object.assign({}, est[g.tipo], { q: i.value === '' ? 0 : num(i.value) }); }; });
  }
  /** devoluções para enviar com a entrega; null = falta resposta (avisa) */
  function lerDev(est, x) {
    const out = [];
    for (const g of gruposDev(est, x)) {
      if (!g.dest) { toast('Devolução do anterior: diga se a pessoa devolveu.', 'erro'); return null; }
      if (g.dest === 'nao') continue;
      if (!(g.qd > 0)) { toast('Informe a quantidade devolvida, ou marque "Não devolveu".', 'erro'); return null; }
      out.push({ codigo: g.dev, quantidade: g.qd, destino: g.dest });
    }
    return out;
  }
  const textoDocDev = r => (r.devolucoes || []).map(d => ' Devolução ' + d.documento + (d.destino === 'descartar' ? ' para descarte.' : ' para higienização.')).join('');
  const textoDev = devs => devs.length ? ' Devolvi nesta data: ' + devs.map(d => { const m = C.mapa[d.codigo]; return qtd(d.quantidade) + ' ' + m.un + ' de ' + m.desc + ', usado' + (d.destino === 'descartar' ? ' (para descarte)' : ' (para higienização)'); }).join('; ') + '.' : '';

  async function gravarLanc(botao, tela, alvo, depois) {
    guardaLanc();
    // entrega de EPI: o material que ainda está na linha entra na lista sozinho
    if (['S02', 'S03'].includes(UI.lanc.mov) && $('#iMat') && $('#iMat').value.trim()) { const n = UI.lanc.itens.length; adicionarItem(); if (UI.lanc.itens.length === n) return; if (document.activeElement) document.activeElement.blur(); }
    const L = UI.lanc, t = L.tipo, c = L.mov;
    const falta = [];
    if (!L.data) falta.push('data');
    if ((t === 'Saída' || t.startsWith('Devolução') || c === 'F01') && !String(L.pessoa || '').trim()) falta.push(c === 'S03' ? 'nome do convidado' : t === 'Saída' ? 'entregue a' : c === 'F01' ? 'retirado por' : 'devolvido por');
    if ((c === 'S01' || c === 'S03') && !L.dest) falta.push('centro de custo');
    if (c === 'S03' && !String(L.empresa || '').trim()) falta.push('empresa');
    if (L.data && C.fimFechado && L.data <= C.fimFechado) { toast('Período fechado até ' + fmtD(C.fimFechado) + '. Use uma data posterior.', 'erro'); return; }
    if (c === 'S02' && !L.motivo) falta.push('motivo da entrega');
    if (c === 'E01' && (!String(L.nf || '').trim() || !String(L.forn || '').trim())) falta.push('nota fiscal e fornecedor');
    if (c === 'F01' && !L.prev) falta.push('devolução prevista');
    if ((t.startsWith('Ajuste') || t === 'Descarte') && !String(L.just || '').trim()) falta.push(t === 'Descarte' ? 'motivo do descarte' : 'justificativa');
    if (!L.itens.length) falta.push('itens');
    if (falta.length) { toast('Preencha: ' + falta.join(', ') + '.', 'erro'); return; }
    const dados = { mov: c, tipo: t, data: L.data, pessoa: c === 'S03' ? String(L.pessoa || '').trim().toUpperCase() : (L.pessoa || ''), destino: L.dest || (c === 'S02' ? DESTINO_EPI : ''), nf: L.nf || '', fornecedor: L.forn || '', requisicao: L.req || '',
      justificativa: L.just || '', observacao: L.obs || '', motivo: c === 'S02' ? (L.motivo || '') : c === 'S03' ? 'Convidado' : '', prevista: c === 'F01' ? L.prev : '', itens: L.itens,
      empresa: c === 'S03' ? String(L.empresa || '').trim().toUpperCase() : '' };
    if ((c === 'E03' || c === 'E04') && /^EV:/.test(dados.pessoa)) {
      const conv = convidadosAbertos().find(d => 'EV:' + d.doc === dados.pessoa);
      dados.docOrigem = dados.pessoa.slice(3); dados.pessoa = conv ? conv.pessoa : '';
    }
    if (c === 'S02' && !depois) { const dv = lerDev(L.devs || {}, { pessoa: L.pessoa, motivo: L.motivo, itens: L.itens }); if (!dv) return; dados.devolucoes = dv; }
    if (((c === 'S02' || c === 'S03') && !depois && assinaEpi()) || (c === 'F01' && sim(C.cfg['Assinatura no empréstimo de ferramentas'] == null ? 'Sim' : C.cfg['Assinatura no empréstimo de ferramentas']))) {
      const ass = await coletarAssinatura(L.pessoa, L.itens, L.data, L.motivo, c === 'F01' ? textoTermo(L.pessoa, L.itens, L.data, L.prev) : null, textoDev(dados.devolucoes || []));
      if (!ass) return;
      dados.assinatura = ass.imagem; dados.declaracao = ass.declaracao; dados.dispositivo = navigator.userAgent;
    }
    if (depois) dados.entregarDepois = true;
    const r = await gravar('movimentar', dados, botao, r => r.tipoTarefa === 'epi' ? 'Entrega ' + r.documento + ' na fila (WMS → Tarefas → EPI). A pessoa assina ao receber.' :
      r.tipoTarefa === 'armazenagem' ? 'Entrada ' + r.documento + ' gravada no RECEBIMENTO: ' + r.tarefas + (r.tarefas > 1 ? ' tarefas' : ' tarefa') + ' de armazenagem (WMS → Tarefas → Armazenar).' : 'Documento ' + (r.documento || '') + ' registrado (' + c + ' · ' + MOVS[c][0] + '): ' + L.itens.length + ' ' + (L.itens.length > 1 ? 'itens' : 'item') + (dados.assinatura ? ', com assinatura do funcionário.' : '.') + textoDocDev(r));
    if (r) {
      UI.lanc = UI.lancs[tela] = { mov: c, itens: [], data: L.data, dataEm: L.dataEm }; if (UI.aba === tela) renderAba(tela);
      if (t === 'Entrada') {
        const linhas = dados.itens.map(i => { const m = C.mapa[i.codigo]; return m ? linhasEtiqueta(m, { lote: i.lote || '', validade: i.validade || '', entrada: dados.data, ca: i.ca || '', copias: Math.min(500, Math.max(1, Math.ceil(i.quantidade))) })[0] : null; }).filter(Boolean);
        if (linhas.length) abrirEtiquetasMaterial(linhas, 'Etiquetas da entrada ' + (r.documento || ''));
      }
    }
  }

  async function verAssinatura(id) {
    const r = await enviar('assinaturas', { ids: [id] });
    const a = r.ok && r.assinaturas[id];
    if (!a) { toast('Assinatura não encontrada.', 'erro'); return; }
    abrirModal('Aceite ' + id, '<p style="font-size:13px">' + esc(a.declaracao) + '</p><div class="assin-box"><img src="' + a.imagem + '" style="width:100%" alt="assinatura"></div><p class="nota">Assinado por ' + esc(a.pessoa) + ' em ' + esc(fmtD(a.data) + ' ' + String(a.data || '').slice(11, 16)) + ' · registrado por ' + esc(a.registradoPor) + '</p>');
  }

  // ------------------------------------------------------------------ HIGIENIZAÇÃO (Segurança): onde está cada EPI usado
  // A higienizar (HIGIENIZACAO) → Enviar (remessa LV) → Na lavanderia (LAVANDERIA) → Receber → Prontos (endereços). Servidor: enviarLavagem / receberLavagem.
  const diasHig = () => num(C.cfg['Higienização: avisar peça parada há (dias)']) || 7;
  /** o que está no local, do mais antigo para o mais novo (sai primeiro o que entrou antes): { itens: [{ m, q, dias, partes: [{ doc, data, q }] }], atraso } */
  function filaLavagem(loc, lim) {
    const ms = C.mats.filter(m => m.locs[loc] > 1e-9), cods = new Set(ms.map(m => m.cod)), ent = {}, sai = {};
    if (ms.length) C.movs.forEach(m => { if (!m.ativo || !cods.has(m.cod) || m.mov === 'T02') return;
      if (m.tipo === 'Transferência' ? m.locDest === loc : m.sinal > 0 && m.loc === loc) (ent[m.cod] = ent[m.cod] || []).push({ doc: m.doc, data: m.data, id: String(m.id), q: m.q });
      if (m.loc === loc && (m.tipo === 'Transferência' || m.sinal < 0)) sai[m.cod] = (sai[m.cod] || 0) + m.q; });
    const itens = ms.map(m => { let resta = m.locs[loc]; const partes = [];
      // o saldo atual é das entradas mais novas; o que não aparece nelas é anterior (arquivado)
      (ent[m.cod] || []).sort((a, b) => (b.data + b.id).localeCompare(a.data + a.id)).forEach(e => { const q = Math.min(e.q, resta); if (q > 1e-9) { partes.unshift({ doc: e.doc, data: e.data, q }); resta = Math.round((resta - q) * 1000) / 1000; } });
      return { m, q: m.locs[loc], partes, dias: partes.length ? dias(partes[0].data, C.hoje) : 0 }; }).sort((a, b) => a.m.cod.localeCompare(b.m.cod, 'pt-BR', { numeric: true }));
    return { itens, atraso: itens.some(i => i.dias > lim) };
  }
  const haDias = n => n > 0 ? 'há ' + n + (n > 1 ? ' dias' : ' dia') : 'hoje';
  function renderHigienizacao() {
    if (UI.higV === 'avulsa') return renderLancar('higienizacao');
    const el = $('#aba-higienizacao'), lim = diasHig(), grava = pode('higienizar'), ciclo = i => i.m.volta === i.m.cod;
    const A = filaLavagem('HIGIENIZACAO', lim), H = A.itens.filter(ciclo), fora = A.itens.filter(i => !ciclo(i)), V = filaLavagem('LAVANDERIA', lim).itens;
    const P = C.mats.filter(m => m.volta === m.cod).map(m => ({ m, ls: Object.keys(m.locs).filter(l => m.locs[l] > 1e-9 && !LOC_FORA_SAIDA.includes(l)) })).filter(x => x.ls.length || x.m.ativo).map(x => Object.assign(x, { q: x.ls.reduce((a, l) => a + x.m.locs[l], 0) }));
    const rem = {}; V.forEach(i => i.partes.forEach(p => { (rem[p.doc] = rem[p.doc] || { doc: p.doc, data: p.data, L: [] }).L.push(qtd(p.q) + ' ' + i.m.un + ' de ' + i.m.cod); }));
    const R = Object.values(rem).sort((a, b) => (a.data + a.doc).localeCompare(b.data + b.doc));
    const lin = (i, extra) => '<li><span><strong>' + esc(i.m.cod) + '</strong><small>' + esc(i.m.desc) + (extra ? ' · ' + extra : '') + '</small></span><b>' + qtd(i.q) + ' ' + esc(i.m.un) + '</b></li>';
    const col = (tit, nota, L, vazio, bot, alerta) => '<div class="hig-col"><h3>' + tit + '</h3><p class="nota' + (alerta ? ' hig-alerta' : '') + '">' + nota + '</p>' + (L.length ? '<ul>' + L.join('') + '</ul>' : '<div class="vazio">' + vazio + '</div>') + (bot || '') + '</div>';
    const mx = L => L.reduce((a, i) => Math.max(a, i.dias), 0), mH = mx(H), mV = mx(V);
    el.innerHTML = '<div class="fila-cab"><h2 class="secao">Higienização de EPI</h2>' + (podeMov('E04') ? '<button type="button" class="btn" data-ir="higienizacao/avulsa">Devolução avulsa</button>' : '') + '</div><div class="hig-cols">' +
      col('A higienizar', H.length ? 'mais antigo: ' + haDias(mH) : 'usados devolvidos', H.map(i => lin(i)), 'Nada para enviar.', H.length && grava ? '<button type="button" class="btn prim" id="hgEnv">Enviar para lavagem</button>' : '', mH > lim) +
      col('Na lavanderia', R.length ? R.length + (R.length > 1 ? ' remessas abertas' : ' remessa aberta') + ', ' + haDias(mV) : 'enviados e ainda não recebidos', V.map(i => lin(i)), 'Nada na lavanderia.', V.length && grava ? '<button type="button" class="btn prim" id="hgRec">Receber da lavagem</button>' : '', mV > lim) +
      col('Prontos para entregar', 'saldo nos endereços', P.map(i => lin(i, esc(i.ls.join(', ')))), 'Nenhum item higienizável cadastrado.') + '</div>' +
      (R.length ? '<h3 class="hig-tit">Remessas abertas</h3><div class="hig-rem">' + R.map(r => '<div><span><strong>' + esc(r.doc) + '</strong> · ' + fmtD(r.data) + '<small>falta voltar: ' + esc(r.L.join(', ')) + '</small></span>' + (/^LV-/.test(r.doc) ? '<button type="button" class="btn" data-rem="' + esc(r.doc) + '">Imprimir</button>' : '') + '</div>').join('') + '</div>' : '') +
      (fora.length ? '<h3 class="hig-tit">Fora do ciclo</h3><p class="nota">Estão em HIGIENIZACAO, mas o código não é o de um item higienizado. Transfira para um endereço ou descarte.</p><div class="hig-rem">' + fora.map(i => '<div><span><strong>' + esc(i.m.cod) + '</strong> · ' + esc(i.m.desc) + '<small>' + haDias(i.dias) + '</small></span><b>' + qtd(i.q) + ' ' + esc(i.m.un) + '</b></div>').join('') + '</div>' : '');
    ligarIr(el);
    if ($('#hgEnv')) $('#hgEnv').onclick = () => enviarLavagemUI(H);
    if ($('#hgRec')) $('#hgRec').onclick = () => receberLavagemUI(V);
    $$('[data-rem]', el).forEach(b => b.onclick = () => imprimirRemessa(b.dataset.rem));
  }
  const campoQ = (id, rot, v, max) => '<div class="campo"><label for="' + id + '">' + rot + '</label><input type="number" id="' + id + '" min="0" max="' + max + '" step="any" inputmode="decimal" value="' + v + '"></div>';
  function enviarLavagemUI(H) {
    abrirModal('Enviar para lavagem', H.map((i, k) => '<div class="req-item"><div><span><strong>' + esc(i.m.desc) + '</strong><br><span class="nota">' + esc(i.m.cod) + ' · ' + qtd(i.q) + ' ' + esc(i.m.un) + ' a higienizar</span></span></div><div class="hig-campos">' + campoQ('evQ' + k, 'Enviar (' + esc(i.m.un) + ')', i.q, i.q) + '</div></div>').join('') +
      '<div class="campo" style="margin-top:12px"><label for="evObs">Lavanderia / observação</label><input type="text" id="evObs" maxlength="300"></div><div class="rodape-form"><button class="btn" type="button" id="evNao">Cancelar</button><button class="btn prim" type="button" id="evOk">Enviar</button></div>');
    $('#evNao').onclick = fecharModal;
    $('#evOk').onclick = async e => {
      const itens = H.map((i, k) => ({ codigo: i.m.cod, quantidade: num($('#evQ' + k).value), i }));
      const er = itens.find(x => !(x.quantidade >= 0) || x.quantidade > x.i.q + 1e-9); if (er) { toast(er.codigo + ': de 0 a ' + qtd(er.i.q) + '.', 'erro'); return; }
      const vai = itens.filter(x => x.quantidade > 0).map(x => ({ codigo: x.codigo, quantidade: x.quantidade })); if (!vai.length) { toast('Informe a quantidade a enviar.', 'erro'); return; }
      const r = await gravar('enviarLavagem', { itens: vai, observacao: $('#evObs').value.trim() }, e.target, r => 'Remessa ' + r.documento + ' enviada.'); if (!r) return;
      abrirModal('Remessa ' + r.documento, '<p>Remessa registrada. Imprima para acompanhar as peças: a lavanderia assina no recebimento.</p><div class="rodape-form"><button class="btn" type="button" id="rmNao">Fechar</button><button class="btn prim" type="button" id="rmImp">Imprimir remessa</button></div>', 'peq');
      $('#rmNao').onclick = fecharModal; $('#rmImp').onclick = () => { imprimirRemessa(r.documento); fecharModal(); };
    };
  }
  function receberLavagemUI(V) {
    const ends = C.locais.filter(l => l.ativo && !LOC_FORA_SAIDA.includes(l.cod));
    const sug = m => { const p = estrLigada() ? planoEstrategia(m, 1)[0].local : m.local || sugerirEndereco(m).cod; return p && !LOC_FORA_SAIDA.includes(p) ? p : Object.keys(m.locs).find(l => m.locs[l] > 1e-9 && !LOC_FORA_SAIDA.includes(l)) || ''; };
    abrirModal('Receber da lavagem', V.map((i, k) => { const s = sug(i.m); return '<div class="req-item"><div><span><strong>' + esc(i.m.desc) + '</strong><br><span class="nota">' + esc(i.m.cod) + '</span></span><b>' + qtd(i.q) + ' ' + esc(i.m.un) + '</b></div><div class="hig-campos">' + campoQ('rcB' + k, 'Voltaram boas', i.q, i.q) + campoQ('rcR' + k, 'Reprovadas', 0, i.q) +
      '<div class="campo"><label for="rcL' + k + '">Guardar em</label><select id="rcL' + k + '" data-busca><option value="">Selecione…</option>' + ends.map(l => '<option value="' + esc(l.cod) + '"' + (l.cod === s ? ' selected' : '') + '>' + esc(l.cod) + '</option>').join('') + '</select></div></div><p class="nota" id="rcN' + k + '"></p></div>'; }).join('') +
      '<div class="campo" style="margin-top:12px"><label for="rcObs">Observação</label><input type="text" id="rcObs" maxlength="300"></div><p class="nota">As boas entram no endereço pelo custo da lavagem. As reprovadas vão para descarte.</p><div class="rodape-form"><button class="btn" type="button" id="rcNao">Cancelar</button><button class="btn prim" type="button" id="rcOk">Receber</button></div>');
    const le = k => ({ b: num($('#rcB' + k).value), r: num($('#rcR' + k).value) });
    V.forEach((i, k) => { const B = $('#rcB' + k), R = $('#rcR' + k); let mexeu = false;
      const nota = () => { const x = le(k), f = Math.round((i.q - x.b - x.r) * 1000) / 1000; $('#rcN' + k).textContent = f > 0 ? qtd(f) + ' ' + i.m.un + (f > 1 ? ' continuam' : ' continua') + ' na lavanderia.' : f < 0 ? 'Passa do que está na lavanderia (' + qtd(i.q) + ').' : ''; };
      B.oninput = () => { mexeu = true; nota(); }; R.oninput = () => { if (!mexeu) B.value = Math.max(i.q - num(R.value), 0); nota(); }; });
    $('#rcNao').onclick = fecharModal;
    $('#rcOk').onclick = async e => {
      const itens = [];
      for (let k = 0; k < V.length; k++) { const i = V[k], x = le(k), loc = $('#rcL' + k).value;
        if (!(x.b >= 0) || !(x.r >= 0) || x.b + x.r > i.q + 1e-9) { toast(i.m.cod + ': boas mais reprovadas, de 0 a ' + qtd(i.q) + '.', 'erro'); return; }
        if (x.b > 0 && !loc) { toast('Informe onde guardar ' + i.m.cod + '.', 'erro'); return; }
        if (x.b + x.r > 0) itens.push({ codigo: i.m.cod, boas: x.b, reprovadas: x.r, local: loc }); }
      if (!itens.length) { toast('Informe quantas peças voltaram.', 'erro'); return; }
      const r = await gravar('receberLavagem', { itens, observacao: $('#rcObs').value.trim() }, e.target, r => 'Recebido.' + (r.docBoas ? ' Entrada ' + r.docBoas + '.' : '') + (r.docReprovadas ? ' Descarte ' + r.docReprovadas + '.' : ''));
      if (r) fecharModal();
    };
  }
  /** remessa para a lavanderia (documento LV): vai com as peças e volta assinada */
  function imprimirRemessa(doc) {
    const L = C.movs.filter(m => m.ativo && m.doc === doc); if (!L.length) { toast('Remessa não encontrada.', 'erro'); return; }
    const w = window.open('', '_blank'); if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return; }
    const por = {}; L.forEach(m => { const x = por[m.cod] = por[m.cod] || { m, q: 0 }; x.q += m.q; });
    w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Remessa ' + esc(doc) + '</title><style>@page{size:A4;margin:12mm}body{font-family:Raleway,Arial,sans-serif;font-size:10.5pt;color:#1d1d1b}h1{font-size:15pt;color:#0047bb;margin:0}' +
      'table{width:100%;border-collapse:collapse;margin-top:10px}th{background:#0047bb;color:#fff;text-align:left;padding:5px;-webkit-print-color-adjust:exact;print-color-adjust:exact}td{border:1px solid #ccc;padding:8px 5px}td.n{text-align:right;font-weight:700}td.q{width:24mm}.ass{display:flex;gap:14mm;margin-top:22mm}.ass div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:9pt}</style></head><body>' +
      '<h1>Remessa para lavagem · ' + esc(doc) + '</h1><p>' + esc(C.cfg['Nome da operação'] || 'TPC') + ' · enviada em ' + fmtD(L[0].data) + ' por ' + esc(L[0].resp || '') + (L[0].obs ? '<br>' + esc(L[0].obs) : '') + '</p>' +
      '<table><thead><tr><th>Código</th><th>EPI</th><th>CA</th><th>Enviado</th><th>UN</th><th>Voltou bom</th><th>Reprovado</th></tr></thead><tbody>' +
      Object.values(por).map(x => '<tr><td><strong>' + esc(x.m.cod) + '</strong></td><td>' + esc(x.m.desc) + '</td><td>' + esc((C.mapa[x.m.cod] || {}).caPadrao || '') + '</td><td class="n">' + qtd(x.q) + '</td><td>' + esc(x.m.un) + '</td><td class="q"></td><td class="q"></td></tr>').join('') + '</tbody></table>' +
      '<div class="ass"><div>Entregue por (almoxarifado) · data</div><div>Recebido por (lavanderia) · data</div></div><div class="ass"><div>Devolvido por (lavanderia) · data</div><div>Conferido por (almoxarifado) · data</div></div>' +
      '<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>');
    w.document.close();
  }

  // ------------------------------------------------------------------ REQUISIÇÃO (com ou sem aprovação)
  function renderRequisicao() {
    const el = $('#aba-requisicao');
    if (tarefasLig() && !UI.reqAntiga) return renderReqEtapas();
    if (!exigeAprovacao() && !tarefasLig()) { if (podeTela('requisicao') || verMod('requisicao')) renderLancar('requisicao'); else el.innerHTML = '<p class="nota">A requisição está sem aprovação: só o almoxarifado lança (S01).</p>'; return; }
    const S = C.solicitacoes.filter(s => !tarefasLig() || !s.etapa), Q = UI.solic, tar = tarefasLig(), aprovLig = exigeAprovacao();
    const tarDe = n => C.tarefas.filter(t => t.rq === n);
    const podeCriar = !tar && pode('solicitar');
    const reservaDe = (n, cod) => tarDe(n).filter(t => t.aberta && t.cod === cod).reduce((a, t) => a + t.q, 0);
    const pend = S.filter(s => s.status === 'Pendente'), aprov = S.filter(s => s.status === 'Aprovada');
    const hist = S.filter(s => !['Pendente', 'Aprovada'].includes(s.status)).slice(0, 60);
    const podeCanc = s => s.solicitante === C.eu.nome || pode('aprovar');
    const itensTxt = s => s.itens.map(i => {
      const v = s.status !== 'Pendente' && i.aprovada != null ? i.aprovada : i.q;
      return qtd(v) + ' ' + esc(i.un) + ' · <strong>' + esc(i.codigo) + '</strong> ' + esc(i.desc) + (v !== i.q ? ' <span class="nota">(pedido ' + qtd(i.q) + ')</span>' : '');
    }).join('<br>');
    const corSt = { Atendida: 'ok', Rejeitada: 'zerado', Cancelada: 'inativo', Pendente: 'repor', Aprovada: 'maximo' };
    const tab = (titulo, lista, acoes, vazio) => '<h3 style="margin-top:22px">' + titulo + ' <span class="nota">(' + lista.length + ')</span></h3>' + (lista.length ?
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Nº</th><th class="sem-ordem">Pedido por</th><th class="sem-ordem">Retirar por · destino</th><th class="sem-ordem">Itens</th><th class="sem-ordem"></th></tr></thead><tbody>' +
      lista.map(s => '<tr><td><strong>' + esc(s.num) + '</strong><br><span class="nota">' + fmtD(s.criada) + ' ' + String(s.criada || '').slice(11, 16) + '</span></td><td>' + esc(s.solicitante) + '</td>' +
        '<td>' + esc(s.pessoa) + '<br><span class="nota">' + esc(s.dest) + '</span></td><td>' + itensTxt(s) + (s.obs ? '<br><span class="nota">Obs.: ' + esc(s.obs) + '</span>' : '') + '</td><td>' + acoes(s) + '</td></tr>').join('') +
      '</tbody></table></div>' : '<div class="vazio">' + vazio + '</div>');
    el.innerHTML = '<h2 class="secao">Requisição de material</h2>' +
      (tar ? '<p><button class="btn" type="button" id="rqVolta">← Voltar às requisições</button></p>' : '') + (tar ? '<p class="nota">Tarefas ligadas: a requisição reserva o saldo e vira tarefas de separação para o almoxarifado (WMS → Tarefas)' + (aprovLig ? ', liberadas depois da aprovação (o aprovador pode reduzir quantidades)' : '') +
        '. A saída S01 é gravada com o mesmo número RQ quando a tarefa é confirmada.</p>'
        : '<p class="nota">Aprovação ligada: quem precisa pede → o aprovador aprova (pode reduzir quantidades) → o almoxarifado atende e o sistema grava a saída S01 com o mesmo número RQ. ' +
      'Para desligar: Administração → Configurações → "Requisição exige aprovação".</p>') +
      (podeCriar ? '<div class="painel"><h3>' + (tar ? 'Nova requisição' : 'Nova solicitação') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Retirar por <span class="obr">*</span></label>' + selPessoas('sPessoa', Q.pessoa) + '</div>' +
        '<div class="campo"><label>Centro de custo <span class="obr">*</span></label>' + selDestinos('sDest', Q.dest) + '</div>' +
        '<div class="campo largo"><label>Observação</label><input type="text" id="sObs" value="' + esc(Q.obs || '') + '"></div></div>' +
        dlMateriais(m => !m.ent) + '<div class="itens-add2" style="margin-top:10px"><div class="campo mat"><label>Material</label><input type="text" id="sMat" list="dlMat" placeholder="Digite código ou descrição"></div>' +
        '<div class="campo"><label>Quantidade</label><input type="number" id="sQ" min="0" step="any"></div><button class="btn" type="button" id="sAdd">Adicionar</button></div>' +
        '<div class="info-saldo" id="sInfo"></div><div id="sItens" style="margin-top:10px">' + (Q.itens.length ? '<div class="tab-wrap"><table><tbody>' + Q.itens.map((i, k) => {
          const m = C.mapa[i.codigo];
          return '<tr><td><strong>' + esc(m.cod) + '</strong> ' + esc(m.desc) + '</td><td class="num">' + qtd(i.quantidade) + ' ' + esc(m.un) + '</td><td class="nota">' + (m.disp !== m.saldo ? 'disponível ' + qtd(m.disp) : 'saldo ' + qtd(m.saldo)) + '</td><td><button class="btn peq perigo" type="button" data-srm="' + k + '">Remover</button></td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="vazio">Nenhum item.</div>') + '</div>' +
        '<div class="rodape-form"><button class="btn prim" type="button" id="sEnviar">' + (tar ? 'Criar requisição' : 'Enviar solicitação') + '</button></div></div>' : '') +
      (aprovLig || pend.length ? tab('Aguardando aprovação', pend, s => (pode('aprovar') ? '<button class="btn peq prim" type="button" data-decidir="' + esc(s.num) + '">Analisar</button> ' : '') +
        (podeCanc(s) ? '<button class="btn peq" type="button" data-scanc="' + esc(s.num) + '">Cancelar</button>' : ''), 'Nenhuma solicitação pendente.') : '') +
      tab(tar ? 'Em separação · aguardando o almoxarifado' : 'Aprovadas · aguardando atendimento', aprov, s => tarDe(s.num).length ? (() => {
        const ts = tarDe(s.num), feitas = ts.filter(t => t.status === 'Concluída').length, vivas = ts.filter(t => t.status !== 'Cancelada').length;
        return (s.aprovador ? '<span class="nota">aprovada por ' + esc(s.aprovador) + '</span><br>' : '') + '<span class="selo maximo">Tarefas: ' + feitas + ' de ' + vivas + ' concluída(s)</span><br>' +
          (verMod('tarefas') ? '<button class="btn peq prim" type="button" data-vertar="' + esc(s.num) + '">Ver tarefas</button> ' : '') +
          (podeCanc(s) ? '<button class="btn peq" type="button" data-scanc="' + esc(s.num) + '">Cancelar</button>' : '');
      })() : '<span class="nota">aprovada por ' + esc(s.aprovador) + '</span><br>' + (pode('saida') ? '<button class="btn peq prim" type="button" data-atender="' + esc(s.num) + '">Atender</button> <button class="btn peq" type="button" data-separar="' + esc(s.num) + '">Lista de separação</button> ' : '') +
        (podeCanc(s) ? '<button class="btn peq" type="button" data-scanc="' + esc(s.num) + '">Cancelar</button>' : ''), 'Nada para atender.') +
      tab('Histórico recente', hist, s => '<span class="selo ' + (corSt[s.status] || '') + '">' + esc(s.status) + '</span>' + (s.aprovador ? '<br><span class="nota">' + esc(s.aprovador) + '</span>' : '') +
        (s.motivo ? '<br><span class="nota">' + esc(s.motivo) + '</span>' : '') + (s.atendPor ? '<br><span class="nota">atendida por ' + esc(s.atendPor) + ' · ' + esc(s.doc) + '</span>' : ''), 'Sem histórico.');
    if ($('#rqVolta')) $('#rqVolta').onclick = () => { UI.reqAntiga = false; renderRequisicao(); };
    const guarda = () => { if ($('#sPessoa')) { Q.pessoa = $('#sPessoa').value; Q.dest = $('#sDest').value; Q.obs = $('#sObs').value; } };
    if ($('#sAdd')) {
      $('#sMat').oninput = () => { const m = matDoTexto($('#sMat').value); $('#sInfo').textContent = m ? 'Saldo ' + qtd(m.saldo) + ' ' + m.un + (m.locsTxt ? ' (' + m.locsTxt + ')' : '') + (m.res > 0 ? ' · reservado ' + qtd(m.res) : '') + (m.receb > 0 ? ' · em recebimento ' + qtd(m.receb) : '') + (m.disp !== m.saldo ? ' · disponível ' + qtd(m.disp) : '') : ''; };
      const add = () => {
        const m = matDoTexto($('#sMat').value), q = num($('#sQ').value);
        if (!m) { toast('Escolha um material da lista.', 'erro'); return; }
        if (m.ent) { toast('EPI e acessório de EPI são entregues na tela Entrega de EPI.', 'erro'); return; }
        if (!(q > 0)) { toast('Informe a quantidade.', 'erro'); return; }
        guarda(); Q.itens.push({ codigo: m.cod, quantidade: q }); renderRequisicao(); $('#sMat').focus();
      };
      $('#sAdd').onclick = add; $('#sQ').onkeydown = e => { if (e.key === 'Enter') add(); };
      $$('[data-srm]', el).forEach(b => b.onclick = () => { guarda(); Q.itens.splice(+b.dataset.srm, 1); renderRequisicao(); });
      $('#sEnviar').onclick = async e => {
        guarda();
        if (!Q.pessoa || !Q.dest || !Q.itens.length) { toast('Preencha quem retira, o centro de custo e pelo menos um item.', 'erro'); return; }
        const r = await gravar('solicitar', { pessoa: Q.pessoa, destino: Q.dest, observacao: Q.obs || '', itens: Q.itens }, e.target, r => r.tarefas ?
          'Requisição ' + r.numero + ' criada: ' + r.tarefas + (r.tarefas > 1 ? ' tarefas' : ' tarefa') + ' de separação' + (r.aprovacao ? ', liberadas depois da aprovação.' : ' para o almoxarifado.') : 'Solicitação ' + r.numero + ' enviada para aprovação.');
        if (r) { UI.solic = { itens: [] }; renderRequisicao(); }
      };
    }
    const achar = n => S.find(s => s.num === n);
    $$('[data-vertar]', el).forEach(b => b.onclick = () => { irRota('separar'); });
    $$('[data-scanc]', el).forEach(b => b.onclick = async () => {
      const motivo = window.prompt('Cancelar a solicitação ' + b.dataset.scanc + '? Motivo (opcional):', '');
      if (motivo === null) return;
      await gravar('cancelarSolicitacao', { numero: b.dataset.scanc, motivo }, b, 'Solicitação ' + b.dataset.scanc + ' cancelada.');
    });
    $$('[data-decidir]', el).forEach(b => b.onclick = () => {
      const s = achar(b.dataset.decidir);
      abrirModal('Analisar solicitação ' + s.num, '<p>Pedido por <strong>' + esc(s.solicitante) + '</strong> · retirar por ' + esc(s.pessoa) + ' · ' + esc(s.dest) + (s.obs ? '<br><span class="nota">' + esc(s.obs) + '</span>' : '') + '</p>' +
        '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Material</th><th class="sem-ordem num">Pedido</th><th class="sem-ordem num">Saldo</th><th class="sem-ordem num">Aprovar</th></tr></thead><tbody>' +
        s.itens.map((i, k) => { const m = C.mapa[i.codigo] || { saldo: 0 }; return '<tr><td><strong>' + esc(i.codigo) + '</strong> ' + esc(i.desc) + '</td><td class="num">' + qtd(i.q) + ' ' + esc(i.un) + '</td><td class="num">' + (m.res > 0 ? qtd((m.disp || 0) + reservaDe(s.num, i.codigo)) + ' <span class="nota">disp.</span>' : qtd(m.saldo)) + '</td>' +
          '<td class="num"><input type="number" data-apr="' + k + '" min="0" max="' + i.q + '" step="any" value="' + i.q + '" style="width:90px"></td></tr>'; }).join('') + '</tbody></table></div>' +
        '<div class="campo" style="margin-top:10px"><label>Comentário (obrigatório para rejeitar)</label><textarea id="dMot"></textarea></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="dCanc">Fechar</button><button class="btn perigo" type="button" id="dRej">Rejeitar</button><button class="btn prim" type="button" id="dApr">Aprovar</button></div>');
      $('#dCanc').onclick = fecharModal;
      $('#dRej').onclick = async e => { const r = await gravar('decidirSolicitacao', { numero: s.num, aprovar: false, motivo: $('#dMot').value.trim() }, e.target, 'Solicitação ' + s.num + ' rejeitada.'); if (r) fecharModal(); };
      $('#dApr').onclick = async e => {
        const itens = $$('[data-apr]').map(x => ({ codigo: s.itens[+x.dataset.apr].codigo, aprovada: num(x.value) }));
        const r = await gravar('decidirSolicitacao', { numero: s.num, aprovar: true, motivo: $('#dMot').value.trim(), itens }, e.target, 'Solicitação ' + s.num + ' aprovada. O almoxarifado já pode atender.');
        if (r) fecharModal();
      };
    });
    $$('[data-separar]', el).forEach(b => b.onclick = () => { const s = achar(b.dataset.separar); imprimirSeparacao(s.num, s.pessoa + ' · ' + s.dest, s.itens.filter(i => i.aprovada > 0).map(i => ({ codigo: i.codigo, q: i.aprovada }))); });
    $$('[data-atender]', el).forEach(b => b.onclick = () => {
      const s = achar(b.dataset.atender);
      const linhas = [];
      s.itens.filter(i => i.aprovada > 0).forEach(i => {
        const m = C.mapa[i.codigo], pl = m && ctlSaida(m) ? planoSaida(m, Math.min(i.aprovada, Math.max(m.saldo, 0)), { cru: true }) : null;
        if (pl && pl.partes.length) pl.partes.forEach((p, j) => linhas.push(Object.assign({}, i, { _sug: p, _prim: j === 0, _txt: j === 0 ? textoPlanoSaida(m, pl).replace(' · divide ao adicionar', '') : '' })));
        else linhas.push(Object.assign({}, i, { _prim: true }));
      });
      abrirModal('Atender solicitação ' + s.num, '<p>Entregar para <strong>' + esc(s.pessoa) + '</strong> · ' + esc(s.dest) + '. A saída é gravada como <strong>S01 · ' + esc(s.num) + '</strong>.</p>' +
        '<div class="campo" style="max-width:200px"><label>Data</label><input type="date" id="atData" max="' + C.hoje + '" value="' + C.hoje + '"></div>' +
        '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Material</th><th class="sem-ordem num">Aprovado</th><th class="sem-ordem">Sai do local</th>' + (loteLig() ? '<th class="sem-ordem">Lote</th>' : '') + '<th class="sem-ordem num">Entregar</th></tr></thead><tbody>' +
        linhas.map((i, k) => {
          const m = C.mapa[i.codigo];
          const com = m ? Object.keys(m.locs).filter(x => m.locs[x] > 1e-9) : [];
          const pref = i._sug ? i._sug.loc : m && m.locs[m.local] > 1e-9 ? m.local : (com.length === 1 ? com[0] : '');
          return '<tr><td>' + (i._prim ? '<strong>' + esc(i.codigo) + '</strong> ' + esc(i.desc) + (i._txt ? '<br><span class="nota">' + esc(i._txt) + '</span>' : '') : '<span class="nota">↳ ' + esc(i.codigo) + ' (continuação)</span>') + '</td><td class="num">' + (i._prim ? qtd(i.aprovada) + ' ' + esc(i.un) : '') + '</td><td>' + (m && com.length ? selLocal('atL' + k, pref, { saldoDe: m }) : '<span class="selo zerado">sem saldo</span>') + '</td>' +
            (loteLig() ? '<td id="atLtBox' + k + '"></td>' : '') +
            '<td class="num"><input type="number" data-atq="' + k + '" min="0" max="' + i.aprovada + '" step="any" value="' + (i._sug ? i._sug.q : com.length ? Math.min(i.aprovada, m.saldo) : 0) + '" style="width:90px"></td></tr>';
        }).join('') + '</tbody></table></div><p class="nota">Pode entregar menos que o aprovado (fica registrado como atendimento parcial).</p>' +
        '<div class="rodape-form"><button class="btn" type="button" id="atCanc">Cancelar</button><button class="btn prim" type="button" id="atOk">Registrar entrega</button></div>');
      $('#atCanc').onclick = fecharModal;
      // saldo por lote: escolhe o lote em cada item (padrão: o que vence primeiro, sem os vencidos)
      const lotesAt = k => { const m = C.mapa[linhas[k].codigo], loc = $('#atL' + k) ? $('#atL' + k).value : ''; return m && loc ? ((m.lotesLoc || {})[loc] || []).filter(l => l.q > 1e-9).sort(ordemLotes) : []; };
      const montaLoteAt = k => {
        const box = $('#atLtBox' + k); if (!box) return;
        const ls = lotesAt(k), hoje = $('#atData').value || C.hoje, sg = linhas[k]._sug;
        const jSug = sg && $('#atL' + k) && $('#atL' + k).value === sg.loc ? ls.findIndex(l => chaveLote(l) === chaveLote(sg)) : -1;
        const ctlA = ctlSaida(C.mapa[linhas[k].codigo]);
        box.innerHTML = ls.length > 1 ? '<select id="atLt' + k + '"><option value="">Automático (' + (ctlA ? ctlA + ': ' + NOME_CTL[ctlA] : 'vence primeiro') + ')</option>' + ls.map((l, j) => '<option value="' + j + '"' + (j === jSug ? ' selected' : '') + '>' + esc(textoLote(l, hoje)) + '</option>').join('') + '</select>' : '<span class="nota">' + (ls[0] ? esc(textoLote(ls[0], hoje)) : '—') + '</span>';
      };
      linhas.forEach((i, k) => { montaLoteAt(k); if ($('#atL' + k)) $('#atL' + k).addEventListener('change', () => montaLoteAt(k)); });
      $('#atOk').onclick = async e => {
        let itens = linhas.map((i, k) => ({ codigo: i.codigo, quantidade: num(($('[data-atq="' + k + '"]') || {}).value), local: $('#atL' + k) ? $('#atL' + k).value : '', _k: k })).filter(i => i.quantidade > 0);
        let bloq = false;
        itens = [].concat(...itens.map(i => {
          const sel = $('#atLt' + i._k) && $('#atLt' + i._k).value !== '' ? lotesAt(i._k)[+$('#atLt' + i._k).value] : null; delete i._k;
          if (!sel) return [i];
          if (sel.val && sel.val < ($('#atData').value || C.hoje) && modoVenc() === 'Bloquear') { bloq = true; return []; }
          const q1 = Math.min(sel.q, i.quantidade), um = Object.assign({}, i, { quantidade: q1, lote: sel.lote, validade: sel.val, entradaLote: sel.ent });
          return i.quantidade - q1 > 1e-9 ? [um, Object.assign({}, i, { quantidade: Math.round((i.quantidade - q1) * 1000) / 1000 })] : [um];
        }));
        if (bloq) { toast('Lote vencido escolhido: saída bloqueada (WMS → Estratégia).', 'erro'); return; }
        if (!itens.length) { toast('Informe a quantidade entregue.', 'erro'); return; }
        if (itens.some(i => !i.local)) { toast('Escolha o local de onde sai cada item.', 'erro'); return; }
        const r = await gravar('atenderSolicitacao', { numero: s.num, data: $('#atData').value, itens }, e.target, r => 'Solicitação ' + s.num + ' atendida' + (r.parcial ? ' (parcial)' : '') + '. Saída S01 gravada.');
        if (r) fecharModal();
      };
    });
  }

  // ------------------------------------------------------------------ ATENDIMENTO DA REQUISIÇÃO (tarefas ligadas)
  // Uma fila por vez: Atender (separa e entrega na hora, ou deixa pronta) → Entregar (só o que ficou pronto) → encerrada, que não reabre. Sem saldo: Em falta.
  // Os números de cada item (res, pronto, ent, canc, falta, pend) vêm prontos do servidor (recalcularReq_ no Code.gs).
  const REQ_PADRAO = { 'assinatura na retirada': 'Sim', 'outra pessoa pode retirar': 'Sim', 'limite de dias em prontos': 3, 'depois da falta': 'Nova requisição', 'divergência pede inventário': 'Sim',
    'posição em prontos': 'Não', 'posições de prontos': 'P-01, P-02, P-03, P-04' };
  const MOT_FALTA = 'Não achei no endereço', MOT_MENOS = 'Não precisa de tudo';
  const cfgReq = n => { const v = C.cfg['Requisição: ' + n]; return v == null || String(v).trim() === '' ? REQ_PADRAO[n] : v; };
  const usaPosicao = () => sim(cfgReq('posição em prontos')), geraReqFalta = () => cfgReq('depois da falta') !== 'Encerrar';
  const posicoesReq = () => String(cfgReq('posições de prontos')).split(/[,;\n]/).map(x => x.trim().toUpperCase()).filter(Boolean);
  const reqDe = rq => C.solicitacoes.find(s => s.num === rq);
  const reqAberta = s => s.status === 'Pendente' || s.status === 'Aprovada';
  const agoraStr = () => { const d = new Date(), p = n => String(n).padStart(2, '0'); return hojeStr() + 'T' + p(d.getHours()) + ':' + p(d.getMinutes()); };
  const reqAtrasada = s => reqAberta(s) && !!s.prazo && !s.completaEm && s.prazo.slice(0, 16) < agoraStr();
  const fmtPrazo = p => { if (!p) return ''; const d = p.slice(0, 10), h = p.slice(11, 16) === '23:59' ? '' : ' ' + p.slice(11, 16); return (d === hojeStr() ? 'hoje' : fmtCurto(d)) + h; };
  /** mesma ordem do servidor (ordemFila_): urgente, prazo mais próximo, quem pediu antes */
  const ordemFila = (a, b) => (a.prioridade === 'Urgente' ? 0 : 1) - (b.prioridade === 'Urgente' ? 0 : 1) || (a.prazo || '9999').localeCompare(b.prazo || '9999') || String(a.criada).localeCompare(String(b.criada)) || a.num.localeCompare(b.num);
  const tarProntas = rq => C.tarefas.filter(t => t.rq === rq && t.pronto > 0);
  const tarSeparar = rq => C.tarefas.filter(t => t.rq === rq && t.mov === 'S01' && (t.status === 'Aberta' || t.status === 'Em execução'));
  /** há quantos dias o material está em prontos (pela última separação ainda não retirada) */
  const diasPronta = s => { const d = tarProntas(s.num).map(t => String(t.confEm).slice(0, 10)).filter(Boolean).sort().pop(); return d ? Math.max(dias(d, hojeStr()), 0) : 0; };
  const reqParada = s => s.itens.some(i => i.pronto > 0) && diasPronta(s) > num(cfgReq('limite de dias em prontos'));
  /** em que fila a requisição aberta está */
  const filaReq = s => !reqAberta(s) ? '' : s.etapa === 'Pronta' ? 'entregar' : s.etapa === 'Em falta' ? 'falta' : 'atender';
  const COR_ETAPA = { 'Pedida': 'maximo', 'Pronta': 'ok', 'Em falta': 'repor', 'Aguardando aprovação': 'inativo', 'Entregue': 'ok', 'Cancelada': 'inativo', 'Estornada': 'inativo', 'Rejeitada': 'zerado' };
  const etapaDe = s => s.status === 'Atendida' ? 'Entregue' : s.etapa === 'Estornada' ? 'Estornada' : s.status === 'Cancelada' || s.status === 'Rejeitada' ? s.status : s.etapa || s.status;
  const seloEtapa = s => { const e = etapaDe(s), par = reqAberta(s) && reqParada(s);
    return '<span class="selo ' + (par ? 'zerado' : COR_ETAPA[e] || '') + '">' + esc(par ? 'Pronta há ' + diasPronta(s) + ' dias' : e) + (e === 'Pronta' && s.pos ? ' · ' + esc(s.pos) : '') + '</span>'; };
  const seloPrazo = s => (s.prioridade === 'Urgente' ? ' <span class="selo zerado">Urgente</span>' : '') + (reqAtrasada(s) ? ' <span class="selo zerado">Atrasada</span>' : '');
  const nPend = s => s.itens.filter(i => i.pend > 0).length;
  /** o próximo passo da requisição para este usuário: [ação, texto] ou null */
  const passoReq = s => s.status === 'Pendente' ? (pode('aprovar') ? ['analisar', 'Aprovar'] : null) : !reqAberta(s) ? null :
    s.etapa === 'Pronta' ? (pode('saida') ? ['entregar', 'Entregar'] : null) : s.etapa === 'Pedida' && tarSeparar(s.num).length && (pode('saida') || gravaMod('tarefas')) ? ['atender', 'Separar'] : null;
  const acaoReq = (a, s) => ({ analisar: analisarReq, atender: atenderReqUI, entregar: entregarReqUI, cancelar: cancelarReqUI, imprimir: imprimirReq })[a](s);

  // Uma tela para cada tarefa: Pedir material (Lançar) → Separar → Entregar (abertas pelo painel WMS → Tarefas). Consultar → Requisições tem o resto (aprovar, em falta, encerradas, faltas).
  const reqAbertas = () => C.solicitacoes.filter(s => reqAberta(s) && s.etapa).sort(ordemFila);
  const naFila = f => reqAbertas().filter(s => filaReq(s) === f && s.status === 'Aprovada');
  /** tela das requisições em geral: com as tarefas desligadas, é a própria Requisição */
  const rotaReqs = v => tarefasLig() ? 'requisicoes' + (v ? '/' + v : '') : 'requisicao';
  /** cabeçalho das filas do painel WMS → Tarefas, com a volta ao painel */
  const cabFila = (tit, acao) => '<div class="fila-cab">' + (VISIVEL.wmsTarefas() ? '<button type="button" class="btn" data-ir="wmsTarefas">← Tarefas</button>' : '') + '<h2 class="secao">' + tit + '</h2>' + (acao || '') + '</div>';
  const ligarIr = el => $$('[data-ir]', el).forEach(b => b.onclick = () => irRota(b.dataset.ir));
  /** cartão da requisição. o = { botao: [ação, texto] | null, etapa: mostra a etapa, enderecos: mostra de onde sai } */
  function cartaoReq(s, o) {
    const ab = reqAberta(s), ts = o.enderecos ? tarSeparar(s.num) : [];
    const its = ts.length ? ts.slice().sort((a, b) => a.loc.localeCompare(b.loc, 'pt-BR', { numeric: true })).map(t => '<b class="req-end2">' + esc(t.loc) + '</b> ' + esc(t.desc) + ' <b>' + qtd(t.q) + ' ' + esc(t.un) + '</b>') :
      s.itens.map(i => { const base = num(i.aprovada != null ? i.aprovada : i.q), q = !ab ? base : i.pronto || i.res || i.pend || base; return esc(i.desc) + ' <b>' + (etapaDe(s) === 'Entregue' && i.ent != null && i.ent !== base ? qtd(i.ent) + '</b> de ' + qtd(base) + ' ' + esc(i.un) : qtd(q) + ' ' + esc(i.un) + '</b>'); });
    return '<div class="req-card' + (o.ativa ? ' ativa' : '') + '" data-card="' + esc(s.num) + '"><div class="req-c1"><button type="button" class="req-num" data-ver="' + esc(s.num) + '">' + esc(s.num) + '</button>' + (o.etapa || s.pos || (ab && reqParada(s)) ? seloEtapa(s) : '') + (ab ? seloPrazo(s) : '') + '</div>' +
      '<div class="req-c2"><strong>' + esc(s.para) + '</strong><span class="nota">' + esc(s.dest) + ' · ' + (ab && s.prazo ? 'até ' + esc(fmtPrazo(s.prazo)) : 'pedida ' + esc(hmCurto(s.criada))) + '</span></div>' +
      '<div class="req-c3">' + its.slice(0, 4).join('<br>') + (its.length > 4 ? '<br><span class="nota">e mais ' + (its.length - 4) + '</span>' : '') + (ab && s.etapa === 'Pedida' && nPend(s) ? '<br><span class="selo repor">' + nPend(s) + (nPend(s) > 1 ? ' itens com falta' : ' item com falta') + '</span>' : '') + '</div>' +
      (o.botao ? '<button type="button" class="btn prim" data-passo="' + o.botao[0] + '" data-n="' + esc(s.num) + '">' + o.botao[1] + '</button>' : '') + '</div>';
  }
  /** liga os cartões; abrir(num) = o que o toque no cartão faz (sem abrir, faz o mesmo que o botão) */
  function ligarCartoes(el, abrir) {
    $$('[data-passo]', el).forEach(x => x.onclick = e => { e.stopPropagation(); const s = reqDe(x.dataset.n); if (s) acaoReq(x.dataset.passo, s); });
    $$('[data-card]', el).forEach(x => x.onclick = () => { if (abrir) return abrir(x.dataset.card); const b = $('[data-passo]', x); if (b) b.click(); });
  }
  const buscaReq = (s, b) => !b || norm([s.num, s.para, s.solicitante, s.dest, s.pos, s.obs].concat(s.itens.map(i => i.codigo + ' ' + i.desc)).join(' ')).includes(b);
  function ligarBusca(id, V, redesenha) { const i = $(id); if (!i) return; i.oninput = e => { V.busca = e.target.value; const p = e.target.selectionStart; redesenha(); const n = $(id); n.focus(); try { n.setSelectionRange(p, p); } catch (x) { } }; }

  // ---- 1. Pedir material: o formulário e os meus pedidos
  function renderReqEtapas() {
    const el = $('#aba-requisicao'), V = UI.req = Object.assign({ num: '' }, UI.req || {}), podeCriar = pode('solicitar') || pode('saida');
    const antigas = C.solicitacoes.filter(s => reqAberta(s) && !s.etapa), lim = somaDias(C.hoje, -7);
    const meus = C.solicitacoes.filter(s => s.solicitante === C.eu.nome && s.etapa && (reqAberta(s) || String(s.criada).slice(0, 10) >= lim)).sort((a, b) => (reqAberta(b) ? 1 : 0) - (reqAberta(a) ? 1 : 0) || b.num.localeCompare(a.num));
    const sel = V.num && reqDe(V.num);
    if (sel) {
      el.innerHTML = '<h2 class="secao">Pedir material</h2><div class="req-sozinha">' + fichaReq(sel) + '</div>';
      $('.req-ficha [data-lf="voltar"]', el).onclick = () => { V.num = ''; renderReqEtapas(); }; return;
    }
    el.innerHTML = '<h2 class="secao">Pedir material</h2>' +
      (antigas.length ? '<p class="nota">Há ' + antigas.length + ' solicitação(ões) do modo antigo. <button class="btn peq" type="button" id="rqAnt">Ver e atender</button></p>' : '') +
      '<div class="req-pedir">' + (podeCriar ? '<div id="rqForm"></div>' : '') + '<section class="req-meus"><h3 class="req-tit">Meus pedidos</h3><div class="req-cards">' +
      (meus.length ? meus.slice(0, 30).map(s => cartaoReq(s, { etapa: 1 })).join('') : '<div class="vazio">Você ainda não fez pedidos.</div>') + '</div><p class="nota">Em aberto e dos últimos 7 dias.</p></section></div>';
    if ($('#rqAnt')) $('#rqAnt').onclick = () => { UI.reqAntiga = true; renderRequisicao(); };
    if (podeCriar) renderReqNova($('#rqForm'));
    ligarIr(el); ligarCartoes(el, n => { V.num = n; renderReqEtapas(); window.scrollTo(0, 0); });
  }
  // ---- 2. Separar: só a fila do almoxarife, com os endereços
  function renderSeparar() {
    const el = $('#aba-separar'), L = naFila('atender'), pend = pode('aprovar') ? reqAbertas().filter(s => s.status === 'Pendente').length : 0;
    el.innerHTML = cabFila('Separar') +
      (pend ? '<p class="nota">' + pend + (pend > 1 ? ' pedidos esperam' : ' pedido espera') + ' aprovação. <button class="btn peq" type="button" id="spApr">Aprovar</button></p>' : '') +
      '<div class="req-cards">' + (L.length ? L.map(s => cartaoReq(s, { enderecos: 1, botao: ['atender', 'Separar'] })).join('') : '<div class="vazio">Nada para separar.</div>') + '</div>';
    if ($('#spApr')) $('#spApr').onclick = () => irRota('requisicoes/aprovar');
    ligarIr(el); ligarCartoes(el);
  }
  // ---- 3. Entregar: só o que está pronto
  function renderEntregar() {
    const el = $('#aba-entregar'), V = UI.ent = UI.ent || { busca: '' }, b = norm(V.busca), T = naFila('entregar'), L = T.filter(s => buscaReq(s, b));
    el.innerHTML = cabFila('Entregar') +
      (T.length > 3 || V.busca ? '<div class="req-topo"><input type="search" id="enBusca" aria-label="Buscar" placeholder="Buscar pessoa, número ou material…" value="' + esc(V.busca) + '"></div>' : '') +
      '<div class="req-cards">' + (L.length ? L.map(s => cartaoReq(s, { botao: ['entregar', 'Entregar'] })).join('') : '<div class="vazio">' + (b ? 'Nada com essa busca.' : 'Nada esperando retirada.') + '</div>') + '</div>';
    ligarBusca('#enBusca', V, renderEntregar); ligarIr(el); ligarCartoes(el);
  }
  // ---- Consultar → Requisições
  const REQ_VISTAS = [['abertas', 'Em aberto'], ['aprovar', 'Aprovar'], ['falta', 'Em falta'], ['encerradas', 'Encerradas'], ['faltas', 'Registro de faltas']];
  function renderRequisicoes() {
    const el = $('#aba-requisicoes'), V = UI.reqs = Object.assign({ vista: 'abertas', busca: '', num: '' }, UI.reqs || {}), ab = reqAbertas(), b = norm(V.busca);
    const LS = { abertas: ab, aprovar: ab.filter(s => s.status === 'Pendente'), falta: ab.filter(s => filaReq(s) === 'falta'), encerradas: C.solicitacoes.filter(s => !reqAberta(s)) };
    const vis = REQ_VISTAS.filter(v => v[0] !== 'aprovar' || pode('aprovar') && (exigeAprovacao() || LS.aprovar.length)); if (!vis.some(v => v[0] === V.vista)) V.vista = 'abertas';
    const falt = V.vista === 'faltas', lista = falt ? [] : LS[V.vista].filter(s => buscaReq(s, b)), T = falt ? tabelaFaltas(b) : null, sel = !falt && V.num ? reqDe(V.num) : null;
    const nRet = C.faltas.filter(f => f.sit === 'Sem contagem').length;
    el.innerHTML = '<h2 class="secao">Requisições</h2><div class="req-tela' + (sel ? ' com-ficha' : '') + '"><div class="req-lista">' +
      '<div class="sub-abas req-abas">' + vis.map(v => { const n = v[0] === 'encerradas' ? 0 : v[0] === 'faltas' ? nRet : LS[v[0]].length; return '<button type="button" data-rv="' + v[0] + '" class="' + (v[0] === V.vista ? 'ativa' : '') + '" aria-pressed="' + (v[0] === V.vista) + '">' + v[1] + (n ? ' (' + n + ')' : '') + '</button>'; }).join('') + '</div>' +
      '<div class="req-topo"><input type="search" id="rqBusca" aria-label="Buscar requisição" placeholder="Buscar nº, pessoa, frente, material…" value="' + esc(V.busca) + '"></div>' +
      (falt ? '<p class="nota">Divergência = tinha no sistema e não foi achado. O material fica retido só naquele endereço até a contagem.</p><div id="rqTab">' + (T.n ? T.t.html : '<div class="vazio">Nenhuma falta registrada' + (b ? ' com essa busca' : '') + '.</div>') + '</div>' :
        '<div class="req-cards">' + (lista.length ? lista.slice(0, 200).map(s => cartaoReq(s, { etapa: 1, ativa: s.num === V.num, botao: V.vista === 'aprovar' ? ['analisar', 'Aprovar'] : null })).join('') : '<div class="vazio">' + (b ? 'Nada com essa busca.' : 'Nenhuma requisição aqui.') + '</div>') + '</div>') + '</div>' +
      (sel ? fichaReq(sel) : '') + '</div>';
    $$('[data-rv]', el).forEach(x => x.onclick = () => { V.num = ''; V.busca = ''; irRota('requisicoes/' + x.dataset.rv); });
    ligarBusca('#rqBusca', V, renderRequisicoes);
    if (T && T.n) { ligarTabela($('#rqTab'), T.t); ligarFaltas(el); }
    ligarCartoes(el, n => { V.num = n; renderRequisicoes(); if (window.innerWidth <= 900) window.scrollTo(0, 0); });
    if (sel) $('.req-ficha [data-lf="voltar"]', el).onclick = () => { V.num = ''; renderRequisicoes(); };
  }
  /** registro de faltas: sem saldo no pedido, ou divergência apontada por quem separou */
  const COR_FALTA = { 'Aguardando contagem': 'repor', 'Em contagem': 'maximo', 'Sem contagem': 'zerado', 'Encerrada': 'ok', 'Registrada': 'inativo' };
  function tabelaFaltas(b) {
    const L = C.faltas.filter(f => !b || norm([f.num, f.rq, f.nova, f.cod, f.desc, f.loc, f.tipo, f.sit].join(' ')).includes(b));
    return { n: L.length, t: tabela('reqFaltas', [
      { t: 'Falta', k: f => f.num, h: f => '<strong>' + esc(f.num) + '</strong><br><span class="nota">' + esc(hmCurto(f.em)) + '</span>' },
      { t: 'Material', k: f => f.desc, h: f => esc(f.desc) + '<br><span class="nota">' + esc(f.cod) + '</span>' },
      { t: 'Faltou', num: 1, k: f => f.q, h: f => '<strong>' + qtd(f.q) + '</strong> ' + esc(f.un) },
      { t: 'Tipo', k: f => f.tipo, h: f => esc(f.tipo) + (f.loc ? '<br><span class="nota">em ' + esc(f.loc) + '</span>' : '') },
      { t: 'Documento', k: f => f.rq, h: f => esc(f.rq) + (f.nova ? '<br><span class="nota">falta na ' + esc(f.nova) + '</span>' : '') },
      { t: 'Situação', k: f => f.sit, h: f => '<span class="selo ' + (COR_FALTA[f.sit] || '') + '">' + esc(f.sit) + '</span>' + (f.inv ? '<br><span class="nota">inventário ' + esc(f.inv) + '</span>' : '') },
      { t: '', h: f => (f.sit === 'Sem contagem' && pode('inventario') ? '<button class="btn peq prim" type="button" data-fcontar="' + esc(f.num) + '">Pedir contagem</button> ' : '') +
        (['Sem contagem', 'Aguardando contagem'].includes(f.sit) && pode('ajuste') && pode('inventario') ? '<button class="btn peq" type="button" data-fliberar="' + esc(f.num) + '">Liberar</button>' : '') }
    ], L, { limite: 200 }) };
  }
  function ligarFaltas(el) {
    $$('[data-fcontar]', el).forEach(b => b.onclick = () => gravar('tratarFalta', { numero: b.dataset.fcontar, acao: 'contar' }, b, 'Contagem pedida: está em WMS → Inventário.'));
    $$('[data-fliberar]', el).forEach(b => b.onclick = () => pedirMotivo('Liberar sem contar · ' + b.dataset.fliberar, 'O material deste endereço volta a ser oferecido com o saldo que está no sistema.', 'Liberar', (motivo, x) => gravar('tratarFalta', { numero: b.dataset.fliberar, acao: 'liberar', motivo }, x, 'Material liberado.')));
  }

  /** ficha da requisição: onde está, itens, entregas e o próximo passo */
  function fichaReq(s) {
    const ab = reqAberta(s), ents = s.entregas, vivas = ents.filter(e => !e.est), p = passoReq(s), filha = C.solicitacoes.find(x => x.origem === s.num);
    const passo = (n, em, feito) => '<div class="' + (feito ? 'feito' : '') + '"><i></i><b>' + n + '</b><span>' + (em ? esc(hmCurto(em)) : '&nbsp;') + '</span></div>';
    const B = p ? [[p[0], p[1], 1]] : [];
    if (s.etapa === 'Pedida' && ab) B.push(['imprimir', 'Imprimir lista', 0]);
    if (ab && (s.solicitante === C.eu.nome || pode('aprovar') || (s.etapa === 'Pronta' && gravaMod('tarefas')))) B.push(['cancelar', 'Cancelar requisição', 0]);
    const pl = v => v > 1 ? 's' : '';
    setTimeout(() => $$('.req-ficha [data-rq]').forEach(b => b.onclick = () => acaoReq(b.dataset.rq, s)), 0);
    return '<section class="painel req-ficha" aria-label="Requisição ' + esc(s.num) + '"><div class="ficha-cab"><button type="button" class="btn" data-lf="voltar">← Voltar à lista</button><div class="ficha-tit"><small>' + esc(s.frente ? 'Frente' : 'Pessoa') + ' · ' + esc(s.dest) + '</small><b>' + esc(s.num) + ' · ' + esc(s.para) + '</b></div></div>' +
      '<p class="req-selos">' + seloEtapa(s) + (ab ? seloPrazo(s) : '') + (s.prazo ? ' <span class="selo inativo">Até ' + esc(fmtPrazo(s.prazo)) + '</span>' : '') + '</p>' +
      '<div class="req-passos">' + passo('Pedida', s.criada, 1) + passo('Pronta', s.prontaEm, !!s.prontaEm) + passo('Entregue', vivas.length ? vivas[vivas.length - 1].em : '', vivas.length > 0) + '</div>' +
      '<p class="nota">Pedida por ' + esc(s.solicitante) + (s.motUrg ? ' · urgente: ' + esc(s.motUrg) : '') + (s.obs ? ' · ' + esc(s.obs) : '') + (s.motivo && s.motivo !== 'Sem aprovação (tarefas)' ? '<br>' + esc(s.motivo) : '') + (filha ? '<br>O que faltou está na ' + esc(filha.num) + '.' : '') + '</p>' +
      '<div class="req-itens">' + s.itens.map(i => { const base = i.aprovada != null ? i.aprovada : i.q;
        const x = [[i.res, 'reservado' + pl(i.res), 'maximo'], [i.pronto, 'pronto' + pl(i.pronto), 'ok'], [i.ent, 'entregue' + pl(i.ent), 'ok'], [i.est, 'estornado' + pl(i.est), 'inativo'], [i.pend, 'em falta', 'repor'], [i.falta, 'não atendido' + pl(i.falta) + ' (falta)', 'repor'], [i.canc, 'cancelado' + pl(i.canc), 'inativo']].filter(y => y[0] > 0);
        return '<div class="req-item"><div><span><strong>' + esc(i.desc) + '</strong><br><span class="nota">' + esc(i.codigo) + '</span></span><b>' + (etapaDe(s) === 'Entregue' && i.ent != null && i.ent !== base ? qtd(i.ent) + ' de ' : '') + qtd(base) + ' ' + esc(i.un) + '</b></div>' + (base !== i.q ? '<span class="nota">pedido ' + qtd(i.q) + ', aprovado ' + qtd(base) + '</span>' : '') +
          '<div class="req-selos">' + x.map(y => '<span class="selo ' + y[2] + '">' + qtd(y[0]) + ' ' + y[1] + '</span>').join(' ') + '</div></div>'; }).join('') + '</div>' +
      (ents.length ? '<h4>Entrega</h4>' + ents.map(e => '<div class="req-item"><div><strong>' + esc(e.doc) + '</strong><span>' + esc(hmCurto(e.em)) + '</span></div><span class="nota">Retirado por ' + esc(e.quem) + (e.ass ? ', com assinatura' : '') + ' · entregue por ' + esc(e.por) + '</span>' + (e.est ? '<span class="selo zerado">Estornada (' + esc(e.est) + ')</span>' : '') + '</div>').join('') : '') +
      (B.length ? '<div class="rodape-form req-acoes">' + B.map(x => '<button class="btn' + (x[2] ? ' prim' : '') + '" type="button" data-rq="' + x[0] + '">' + x[1] + '</button>').join('') + '</div>' : '') + '</section>';
  }
  const hmCurto = s => { s = String(s || ''); return s ? fmtCurto(s.slice(0, 10)) + ' ' + s.slice(11, 16) : ''; };
  function pedirMotivo(titulo, texto, rotulo, fazer) {
    abrirModal(titulo, '<p>' + esc(texto) + '</p><div class="campo"><label for="pmTxt">Motivo <span class="obr">*</span></label><input type="text" id="pmTxt" maxlength="300"></div><div class="rodape-form"><button class="btn" type="button" id="pmNao">Voltar</button><button class="btn perigo" type="button" id="pmSim">' + esc(rotulo) + '</button></div>', 'peq');
    $('#pmNao').onclick = fecharModal; $('#pmTxt').focus();
    $('#pmSim').onclick = async e => { const m = $('#pmTxt').value.trim(); if (!m) { toast('Informe o motivo.', 'erro'); return; } if (await fazer(m, e.target)) fecharModal(); };
  }
  function imprimirReq(s) {
    imprimirSeparacao(s.num, s.para + ' · ' + s.dest, [], tarSeparar(s.num).map(t => ({ loc: t.loc, m: C.mapa[t.cod] || { cod: t.cod, desc: t.desc, un: t.un }, q: t.q,
      saldo: (C.mapa[t.cod] || { locs: {} }).locs[t.loc] || 0, lote: t.lote || t.val ? (t.lote || 's/ lote') + (t.val ? ' · val ' + fmtCurto(t.val) : '') : '', tarefa: t.num })));
  }
  /** cancelar: o que está pronto volta para o endereço no mesmo passo */
  function cancelarReqUI(s) {
    const ts = tarProntas(s.num);
    if (!ts.length) return pedirMotivo('Cancelar a requisição ' + s.num, 'O saldo reservado fica livre para outros pedidos.', 'Cancelar requisição', (motivo, b) => gravar('cancelarSolicitacao', { numero: s.num, motivo }, b, 'Requisição ' + s.num + ' cancelada.'));
    abrirModal('Cancelar a requisição ' + s.num, '<p>O material já está separado. Guarde de volta e confirme.</p>' + ts.map((t, k) => htmlVolta(t, t.pronto, 'cv' + k)).join('') +
      '<div class="campo"><label for="pmTxt">Motivo <span class="obr">*</span></label><input type="text" id="pmTxt" maxlength="300"></div><div class="rodape-form"><button class="btn" type="button" id="pmNao">Voltar</button><button class="btn perigo" type="button" id="pmSim">Guardei e cancelar</button></div>', 'peq');
    $('#pmNao').onclick = fecharModal;
    $('#pmSim').onclick = async e => {
      const motivo = $('#pmTxt').value.trim(); if (!motivo) { toast('Informe o motivo.', 'erro'); return; }
      if (await gravar('cancelarSolicitacao', { numero: s.num, motivo, itens: ts.map((t, k) => ({ numero: t.num, destino: $('#cv' + k).value.trim().toUpperCase() })) }, e.target, 'Requisição ' + s.num + ' cancelada e material guardado.')) fecharModal();
    };
  }
  const htmlVolta = (t, q, id) => '<div class="req-item"><div><span><strong>' + esc(t.desc) + '</strong><span class="nota">' + esc(textoLoteTar(t)) + '</span></span><b>' + qtd(q) + ' ' + esc(t.un) + '</b></div><div class="campo"><label for="' + id + '">Guardar em</label><input type="text" id="' + id + '" data-scan="1" autocomplete="off" value="' + esc(t.loc) + '"></div></div>';

  /** nova requisição: para uma pessoa OU uma frente, com prazo e prioridade; o que não tem saldo entra como pendente */
  function renderReqNova(el) {
    const Q = UI.solic = Object.assign({ itens: [], para: 'pessoa', prioridade: 'Normal' }, UI.solic), frentes = C.frentes.filter(f => f.ativo);
    if (!frentes.length) Q.para = 'pessoa';
    const op = (nome, v, atual, dis) => '<button type="button" class="btn' + (v === atual ? ' prim' : '') + '" data-' + nome + '="' + v + '" aria-pressed="' + (v === atual) + '"' + (dis ? ' disabled' : '') + '>' + v.charAt(0).toUpperCase() + v.slice(1) + '</button>';
    const usado = {};
    const linhas = Q.itens.map((i, k) => { const m = C.mapa[i.codigo], livre = Math.max((m.disp) - (usado[i.codigo] || 0), 0), r = Math.min(livre, i.quantidade), f = Math.round((i.quantidade - r) * 1000) / 1000; usado[i.codigo] = (usado[i.codigo] || 0) + r;
      return '<div class="req-item"><div><span><strong>' + esc(m.desc) + '</strong><br><span class="nota">' + esc(m.cod) + '</span></span><b>' + qtd(i.quantidade) + ' ' + esc(m.un) + '</b></div><div class="req-selos">' + (r > 0 ? '<span class="selo ok">' + qtd(r) + ' com saldo</span> ' : '') +
        (f > 0 ? '<span class="selo repor">' + qtd(f) + ' em falta' + '</span> ' : '') + '<button class="btn peq perigo" type="button" data-srm="' + k + '">Remover</button></div></div>'; }).join('');
    el.innerHTML = '<div class="painel ficha req-nova"><h3 class="req-tit">Novo pedido</h3>' +
      '<div class="form-grade"><div class="campo largo"><label>Para <span class="obr">*</span></label><div class="op-botoes req-2" role="group" aria-label="Para quem é">' + op('para', 'pessoa', Q.para) + op('para', 'frente', Q.para, !frentes.length) + '</div>' +
        (frentes.length ? '' : '<span class="nota">Para pedir para uma frente, cadastre em Cadastros → Equipes / frentes.</span>') + '</div>' +
      (Q.para === 'frente' ? '<div class="campo"><label for="sFrente">Qual frente <span class="obr">*</span></label><select id="sFrente"><option value="">Selecione…</option>' + frentes.map(f => '<option' + (f.nome === Q.frente ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select></div>'
        : '<div class="campo"><label for="sPessoa">Qual pessoa <span class="obr">*</span></label>' + selPessoas('sPessoa', Q.pessoa) + '</div>') +
      '<div class="campo"><label for="sDest">Centro de custo <span class="obr">*</span></label>' + selDestinos('sDest', Q.dest) + '</div>' +
      '<div class="campo largo"><label>Prioridade</label><div class="op-botoes req-2" role="group" aria-label="Prioridade">' + op('pri', 'Normal', Q.prioridade) + op('pri', 'Urgente', Q.prioridade) + '</div></div>' +
      (Q.prioridade === 'Urgente' ? '<div class="campo largo"><label for="sUrg">Motivo da urgência <span class="obr">*</span></label><input type="text" id="sUrg" maxlength="300" value="' + esc(Q.motUrg || '') + '"></div>' +
      '<div class="campo"><label for="sPrazo">Preciso até <span class="obr">*</span></label><input type="date" id="sPrazo" min="' + hojeStr() + '" value="' + esc(Q.prazo || '') + '"></div>' +
      '<div class="campo"><label for="sHora">Hora</label><input type="time" id="sHora" value="' + esc(Q.hora || '') + '"></div>' : '<div class="campo largo"><span class="nota">Entra na fila por ordem de chegada. Prazo só no urgente.</span></div>') +
      '<div class="campo largo"><label for="sObs">Observação</label><input type="text" id="sObs" maxlength="500" value="' + esc(Q.obs || '') + '"></div></div>' +
      '<h4 class="doc-tit">Itens</h4>' + dlMateriais(m => !m.ent) + '<div class="itens-add2"><div class="campo mat"><label for="sMat">Material</label><input type="text" id="sMat" list="dlMat" placeholder="Digite código ou descrição"></div>' +
      '<div class="campo"><label for="sQ">Quantidade</label><input type="number" id="sQ" min="0" step="any" inputmode="decimal"></div><button class="btn" type="button" id="sAdd">Adicionar</button></div><div class="info-saldo" id="sInfo"></div>' +
      '<div class="req-itens">' + (linhas || '<div class="vazio">Nenhum item.</div>') + '</div>' + (/ em falta</.test(linhas) ? '<p class="nota">' + (geraReqFalta() ? 'O que não tem saldo fica em falta e entra na fila sozinho quando o material chegar.' : 'O que não tem saldo fica só no registro de faltas.') + '</p>' : '') +
      '<div class="rodape-form ficha-rodape"><button class="btn prim" type="button" id="sEnviar">Enviar pedido</button></div></div>';
    const guarda = () => { const x = (k, id) => { if ($(id)) Q[k] = $(id).value; }; x('pessoa', '#sPessoa'); x('frente', '#sFrente'); x('dest', '#sDest'); x('prazo', '#sPrazo'); x('hora', '#sHora'); x('motUrg', '#sUrg'); x('obs', '#sObs'); };
    const redes = () => { guarda(); renderReqNova(el); };
    $$('[data-para]', el).forEach(b => b.onclick = () => { guarda(); Q.para = b.dataset.para; renderReqNova(el); });
    $$('[data-pri]', el).forEach(b => b.onclick = () => { guarda(); Q.prioridade = b.dataset.pri; renderReqNova(el); if ($('#sUrg')) $('#sUrg').focus(); });
    $('#sMat').oninput = () => { const m = matDoTexto($('#sMat').value); $('#sInfo').textContent = m ? 'Disponível ' + qtd(Math.max(m.disp, 0)) + ' ' + m.un : ''; };
    const add = () => {
      const m = matDoTexto($('#sMat').value), q = num($('#sQ').value);
      if (!m) { toast('Escolha um material da lista.', 'erro'); return false; }
      if (m.ent) { toast('EPI e acessório de EPI são entregues na tela Entrega de EPI.', 'erro'); return false; }
      if ((C.unidades || []).some(u => u.cod === m.cod)) { toast(m.cod + ' é item com patrimônio: use o empréstimo.', 'erro'); return false; }
      if (!(q > 0)) { toast('Informe a quantidade.', 'erro'); return false; }
      const ja = Q.itens.find(i => i.codigo === m.cod); if (ja) ja.quantidade = Math.round((ja.quantidade + q) * 1000) / 1000; else Q.itens.push({ codigo: m.cod, quantidade: q });
      return true;
    };
    $('#sAdd').onclick = () => { if (add()) { redes(); $('#sMat').focus(); } }; $('#sQ').onkeydown = e => { if (e.key === 'Enter') $('#sAdd').onclick(); };
    $$('[data-srm]', el).forEach(b => b.onclick = () => { Q.itens.splice(+b.dataset.srm, 1); redes(); });
    $('#sEnviar').onclick = async e => {
      guarda();
      if ($('#sMat').value.trim()) { if (!add()) return; $('#sMat').value = ''; }
      const falta = [Q.para === 'frente' ? (!Q.frente && 'a frente') : (!Q.pessoa && 'a pessoa'), !Q.dest && 'o centro de custo', Q.prioridade === 'Urgente' && !Q.prazo && 'até quando precisa', Q.prioridade === 'Urgente' && !String(Q.motUrg || '').trim() && 'o motivo da urgência', !Q.itens.length && 'pelo menos um item'].filter(Boolean);
      if (falta.length) { toast('Informe ' + falta.join(', ') + '.', 'erro'); return; }
      const r = await gravar('solicitar', { pessoa: Q.para === 'pessoa' ? Q.pessoa : '', frente: Q.para === 'frente' ? Q.frente : '', destino: Q.dest, prazo: Q.prioridade === 'Urgente' ? Q.prazo + (Q.hora ? 'T' + Q.hora : '') : '', prioridade: Q.prioridade, motivoUrgencia: Q.motUrg || '', observacao: Q.obs || '', itens: Q.itens }, e.target,
        r => { UI.solic = { itens: [] }; return 'Requisição ' + r.numero + (r.aprovacao ? ' enviada para aprovação.' : r.etapa === 'Em falta' ? ' em falta: entra na fila quando o material chegar.' : r.etapa === 'Cancelada' ? ' encerrada: sem saldo, falta registrada.' : ' na fila de separação.') + (r.pendentes && r.etapa === 'Pedida' ? ' ' + r.pendentes + (r.pendentes > 1 ? ' itens sem saldo.' : ' item sem saldo.') : ''); });
      if (r) window.scrollTo(0, 0);
    };
  }
  /** aprovação: mostra o que tem saldo e o que falta; ao reduzir, o que falta sai primeiro */
  function analisarReq(s) {
    abrirModal('Analisar requisição ' + s.num, '<p>Pedida por <strong>' + esc(s.solicitante) + '</strong> · para ' + esc(s.para) + ' · ' + esc(s.dest) + (s.prazo ? ' · até ' + esc(fmtPrazo(s.prazo)) : '') + seloPrazo(s) + (s.motUrg ? '<br><span class="nota">Urgente: ' + esc(s.motUrg) + '</span>' : '') + (s.obs ? '<br><span class="nota">' + esc(s.obs) + '</span>' : '') + '</p>' +
      s.itens.map((i, k) => '<div class="req-item"><div><span><strong>' + esc(i.desc) + '</strong><br><span class="nota">' + esc(i.codigo) + '</span></span><b>' + qtd(i.q) + ' ' + esc(i.un) + '</b></div><div class="req-selos">' + (i.res > 0 ? '<span class="selo ok">' + qtd(i.res) + ' com saldo</span> ' : '') + (i.pend > 0 ? '<span class="selo repor">' + qtd(i.pend) + ' sem saldo</span>' : '') +
        '</div><div class="campo"><label for="apr' + k + '">Aprovar</label><input type="number" id="apr' + k + '" min="0" max="' + i.q + '" step="any" value="' + i.q + '"></div></div>').join('') +
      '<p class="nota">Se reduzir, o que está sem saldo sai primeiro.</p><div class="campo"><label for="dMot">Comentário (obrigatório para rejeitar)</label><textarea id="dMot"></textarea></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="dCanc">Fechar</button><button class="btn perigo" type="button" id="dRej">Rejeitar</button><button class="btn prim" type="button" id="dApr">Aprovar</button></div>');
    $('#dCanc').onclick = fecharModal;
    $('#dRej').onclick = async e => { if (await gravar('decidirSolicitacao', { numero: s.num, aprovar: false, motivo: $('#dMot').value.trim() }, e.target, 'Requisição ' + s.num + ' rejeitada.')) fecharModal(); };
    $('#dApr').onclick = async e => { if (await gravar('decidirSolicitacao', { numero: s.num, aprovar: true, motivo: $('#dMot').value.trim(), itens: s.itens.map((i, k) => ({ codigo: i.codigo, aprovada: num($('#apr' + k).value) })) }, e.target, 'Requisição ' + s.num + ' aprovada.')) fecharModal(); };
  }
  /** botões das posições de PRONTOS; mostra as que já têm outra requisição */
  function htmlPosicoes(rq, atual) {
    const ocup = {}; C.solicitacoes.forEach(s => { if (reqAberta(s) && s.pos && s.num !== rq) (ocup[s.pos] = ocup[s.pos] || []).push(s.num); });
    return '<div class="req-pos" role="group" aria-label="Posição em prontos">' + posicoesReq().map(p => '<button type="button" class="btn' + (p === atual ? ' prim' : '') + '" data-pos="' + esc(p) + '" aria-pressed="' + (p === atual) + '">' + esc(p) + (ocup[p] ? '<small>' + esc(ocup[p][0]) + '</small>' : '') + '</button>').join('') + '</div>' +
      '<div class="campo"><label for="rqPos">Ou leia o QR da posição</label><input type="text" id="rqPos" data-scan="1" value="' + esc(atual || '') + '" autocomplete="off" placeholder="' + esc(posicoesReq()[0] || '') + '"></div>';
  }
  function ligarPosicoes() {
    const i = $('#rqPos'), marca = () => { const v = i.value.trim().toUpperCase(); $$('#modal [data-pos]').forEach(b => { b.classList.toggle('prim', b.dataset.pos === v); b.setAttribute('aria-pressed', b.dataset.pos === v); }); };
    i.addEventListener('input', marca); i.addEventListener('change', marca);
    $$('#modal [data-pos]').forEach(b => b.onclick = () => { i.value = i.value.trim().toUpperCase() === b.dataset.pos ? '' : b.dataset.pos; marca(); });
    marca();
  }
  /** quem retira e a assinatura: usado na entrega na hora e na das prontas */
  function htmlAceite(s) {
    const soEla = s.pessoa && !sim(cfgReq('outra pessoa pode retirar'));
    return '<div class="campo"><label for="rePes">Quem está retirando <span class="obr">*</span></label>' + (soEla ? '<input type="text" id="rePes" readonly value="' + esc(s.pessoa) + '"><span class="nota">Só a pessoa do pedido pode retirar.</span>' : selPessoas('rePes', s.pessoa)) + '</div>' +
      (sim(cfgReq('assinatura na retirada')) ? '<div class="campo"><label>Assinatura</label><div class="assin-box"><canvas id="assCanvas" width="600" height="220"></canvas><span class="assin-linha">Assine aqui</span></div><button class="btn peq" type="button" id="assLimpar">Limpar</button></div>' : '') +
      '<p class="nota">Recebi os materiais nas quantidades indicadas.</p>';
  }
  /** devolve a função que lê o aceite: linhas = [{ desc, q, un }] → campos para o servidor, ou null */
  function ligarAceite(s) {
    const A = $('#assCanvas') ? quadroAssinatura($('#assCanvas')) : null; if (A) $('#assLimpar').onclick = A.limpar;
    return linhas => {
      const quem = $('#rePes').value; if (!quem) { toast('Informe quem está retirando.', 'erro'); return null; }
      const d = { pessoa: quem };
      if (A) { const img = A.imagem(); if (!img) return null; Object.assign(d, { assinatura: img, dispositivo: navigator.userAgent, declaracao: 'Eu, ' + quem + ', recebi em ' + fmtD(hojeStr()) + ' os materiais da requisição ' + s.num + ': ' + linhas.map(x => x.desc + ' ' + qtd(x.q) + ' ' + x.un).join('; ') + '.' }); }
      return d;
    };
  }
  /** onde mais há saldo disponível do material (fora dos endereços da requisição que falharam), na ordem da sugestão */
  function outrosEnderecos(cod, fora) {
    const m = C.mapa[cod], out = []; if (!m) return out;
    Object.keys(locsD(m)).forEach(loc => {
      const lc = C.mapaLoc[loc]; if (!(locsD(m)[loc] > 1e-9) || LOC_FORA_SAIDA.includes(loc) || fora.has(loc) || !lc || lc.blSai || invTrava(m, loc) || C.retidas.has(cod + '|' + loc)) return;
      if (!loteLig()) { out.push({ loc, q: locsD(m)[loc] }); return; }
      (lotesD(m)[loc] || []).forEach(l => { if (l.q > 1e-9 && !(l.val && l.val < C.hoje && modoVenc() !== 'Liberar')) out.push(Object.assign({ loc }, l)); });
    });
    return out.sort(ordemSaida(ctlSaida(m))).slice(0, 4);
  }
  /** Separar: confere as quantidades (e diz por que veio menos). No fim, oferece ir direto para a entrega. */
  function atenderReqUI(s) {
    const ts = tarSeparar(s.num).sort((a, b) => a.loc.localeCompare(b.loc, 'pt-BR', { numeric: true })), semSaldo = s.itens.filter(i => i.pend > 0);
    if (!ts.length) return;
    const r3 = x => Math.round(x * 1000) / 1000, est = ts.map(t => ({ q: t.q, mot: '', extra: {} }));
    abrirModal('Separar ' + s.num, '<p class="req-para"><strong>' + esc(s.para) + '</strong> · ' + esc(s.dest) + (s.prazo ? ' · até ' + esc(fmtPrazo(s.prazo)) : '') + seloPrazo(s) + (s.obs ? '<br><span class="nota">' + esc(s.obs) + '</span>' : '') + '</p>' +
      ts.map((t, k) => '<div class="req-item" id="atL' + k + '"><div><span><strong>' + esc(t.desc) + '</strong><br><span class="nota">' + esc(t.cod) + esc(textoLoteTar(t)) + '</span></span><b class="req-end">' + esc(t.loc) + '</b></div>' +
        '<div class="req-qtd"><button class="btn" type="button" data-men="' + k + '" aria-label="Diminuir">−</button><input type="number" id="atQ' + k + '" min="0" max="' + t.q + '" step="any" inputmode="decimal" value="' + t.q + '" aria-label="Quantidade separada de ' + esc(t.desc) + '"><button class="btn" type="button" data-mai="' + k + '" aria-label="Aumentar">+</button><span>de ' + qtd(t.q) + ' ' + esc(t.un) + '</span></div>' +
        '<div class="req-porque oculto" id="atP' + k + '"></div></div>').join('') +
      (semSaldo.length ? '<div class="req-item falta"><strong>Sem saldo</strong><span class="nota">' + semSaldo.map(i => esc(i.desc) + ' ' + qtd(i.pend) + ' ' + esc(i.un)).join(' · ') + '. ' + (geraReqFalta() ? 'Fica em falta, em outra requisição.' : 'Fica só o registro da falta.') + '</span></div>' : '') +
      (usaPosicao() ? '<div id="atPos"><h4>Onde você deixou?</h4>' + htmlPosicoes(s.num, '') + '</div>' : '') +
      '<div class="rodape-form req-acoes" id="atBot"><button class="btn" type="button" id="atImp">Imprimir lista</button><button class="btn prim" type="button" id="atOk"></button></div>');
    if (usaPosicao()) ligarPosicoes();
    const total = () => r3(est.reduce((a, x) => a + x.q + Object.values(x.extra).reduce((b, y) => b + y.q, 0), 0));
    const confere = () => { for (let k = 0; k < ts.length; k++) { const t = ts[k], x = est[k];
      if (!(x.q >= 0) || x.q > t.q + 1e-9) return t.desc + ': de 0 a ' + qtd(t.q) + ' ' + t.un + '.';
      if (x.q < t.q - 1e-9 && !x.mot) return t.desc + ': diga por que separou ' + qtd(x.q) + ' de ' + qtd(t.q) + '.';
      const ex = r3(Object.values(x.extra).reduce((b, y) => b + y.q, 0)); if (ex > r3(t.q - x.q) + 1e-9) return t.desc + ': do outro endereço, no máximo ' + qtd(r3(t.q - x.q)) + ' ' + t.un + '.';
      const passou = Object.values(x.extra).find(y => y.q > y.o.q + 1e-9 || y.q < 0); if (passou) return t.desc + ': em ' + passou.o.loc + ' há ' + qtd(passou.o.q) + ' ' + t.un + '.'; } return ''; };
    const botao = () => { const tem = !(total() <= 0); $('#atOk').textContent = tem ? 'Separado' : 'Encerrar sem separar'; if ($('#atPos')) $('#atPos').classList.toggle('oculto', !tem); };
    // motivo de ter separado menos e, na falta, os outros endereços com saldo
    const porque = k => {
      const t = ts[k], x = est[k], p = $('#atP' + k), menos = r3(t.q - x.q);
      if (!(menos > 1e-9)) { x.mot = ''; x.extra = {}; p.classList.add('oculto'); p.innerHTML = ''; return; }
      if (x.mot !== MOT_FALTA) x.extra = {};
      const fora = new Set(ts.filter((y, j) => y.cod === t.cod && (j === k || est[j].mot === MOT_FALTA)).map(y => y.loc)), O = x.mot === MOT_FALTA ? outrosEnderecos(t.cod, fora) : [];
      p.classList.remove('oculto');
      p.innerHTML = '<b>Por que ' + (menos === t.q ? 'nenhum' : 'só ' + qtd(x.q)) + '?</b><div class="op-botoes req-2" role="group" aria-label="Motivo">' + [MOT_FALTA, MOT_MENOS].map(m => '<button type="button" class="btn' + (x.mot === m ? ' prim' : '') + '" data-mot="' + m + '" aria-pressed="' + (x.mot === m) + '">' + m + '</button>').join('') + '</div>' +
        (O.length ? '<span class="nota">Tem em outro endereço. Se pegar de lá, informe quanto:</span>' + O.map((o, j) => '<label class="req-outro"><span><b>' + esc(o.loc) + '</b> · ' + qtd(o.q) + ' ' + esc(t.un) + (o.lote || o.val ? ' · lote ' + esc(o.lote || 's/ lote') : '') + '</span><input type="number" min="0" max="' + Math.min(o.q, menos) + '" step="any" inputmode="decimal" placeholder="0" data-ex="' + j + '" value="' + ((x.extra[o.loc + '|' + (o.lote || '') + '|' + (o.ent || '')] || {}).q || '') + '"></label>').join('') : '') +
        (x.mot === MOT_FALTA ? '<span class="nota">A falta fica registrada' + (sim(cfgReq('divergência pede inventário')) ? ' e a contagem deste material em ' + esc(t.loc) + ' é pedida ao inventário.' : '.') + '</span>' : '');
      $$('[data-mot]', p).forEach(b => b.onclick = () => { x.mot = b.dataset.mot; porque(k); botao(); });
      $$('[data-ex]', p).forEach(i => i.oninput = () => { const o = O[+i.dataset.ex], c = o.loc + '|' + (o.lote || '') + '|' + (o.ent || ''), q = num(i.value); if (q) x.extra[c] = { o, q }; else delete x.extra[c]; botao(); });
    };
    ts.forEach((t, k) => { const i = $('#atQ' + k), ler = () => { est[k].q = i.value === '' ? NaN : r3(num(i.value)); porque(k); botao(); };
      i.oninput = ler;
      $('#atL' + k + ' [data-men]').onclick = () => { i.value = Math.max(r3((num(i.value) || 0) - 1), 0); ler(); };
      $('#atL' + k + ' [data-mai]').onclick = () => { i.value = Math.min(r3((num(i.value) || 0) + 1), t.q); ler(); }; });
    $('#atImp').onclick = () => imprimirReq(s);
    $('#atOk').onclick = async e => {
      const er = confere(); if (er) { toast(er, 'erro'); return; }
      const d = { numero: s.num, modo: 'pronta', itens: ts.map((t, k) => ({ numero: t.num, quantidade: est[k].q, motivo: est[k].mot })), extras: [] };
      ts.forEach((t, k) => Object.values(est[k].extra).forEach(y => d.extras.push({ codigo: t.cod, local: y.o.loc, quantidade: y.q, lote: y.o.lote || '', validade: y.o.val || '', entradaLote: loteLig() ? y.o.ent || '' : '' })));
      if (usaPosicao() && total() > 0) { d.posicao = $('#rqPos').value.trim().toUpperCase(); if (!d.posicao) { toast('Escolha a posição.', 'erro'); return; } }
      const r = await gravar('atenderRequisicao', d, e.target, r => s.num + (r.etapa === 'Pronta' ? ' separada.' : r.etapa === 'Em falta' ? ' ficou em falta.' : ' encerrada.'));
      if (r) depoisDeSeparar(s.num, r);
    };
    botao();
  }
  /** separou: mostra o que faltou e oferece a entrega na hora, para quem está esperando no balcão */
  function depoisDeSeparar(rq, r) {
    const s = reqDe(rq), pronta = r.etapa === 'Pronta', F = C.faltas.filter(f => (r.faltas || []).includes(f.num)), N = r.nova ? reqDe(r.nova) : null, foi = N ? filaReq(N) : '';
    if (!pronta && !F.length && !N) { fecharModal(); return; }
    const bl = (tit, txt) => '<div class="req-item"><strong>' + tit + '</strong><span class="nota">' + txt + '</span></div>', ent = pronta && pode('saida');
    abrirModal(rq + (pronta ? ' separada' : r.etapa === 'Em falta' ? ' em falta' : ' encerrada'),
      (pronta ? '<p class="req-para">Para <strong>' + esc(s.para) + '</strong>' + (s.pos ? ' · posição <b>' + esc(s.pos) + '</b>' : '') + '</p>' : '') +
      F.map(f => bl('Falta registrada', esc(f.desc) + ': ' + qtd(f.q) + ' ' + esc(f.un) + ' em ' + esc(f.loc) + (f.sit === 'Em contagem' ? '. Já está em contagem: ' + esc(f.inv) + '.' : f.sit === 'Aguardando contagem' ? '. Contagem pedida em WMS → Inventário.' : '.'))).join('') +
      (N ? bl(esc(N.num) + (foi === 'atender' ? ' já na fila de separação' : ' em falta'), N.itens.map(i => esc(i.desc) + ' ' + qtd(i.q) + ' ' + esc(i.un)).join(' · ') + ' para ' + esc(N.para) + (foi === 'atender' ? '. Já há saldo para separar.' : ', esperando saldo.')) : '') +
      (ent ? '<p>A pessoa está esperando no balcão?</p>' : '') +
      '<div class="rodape-form req-acoes" id="atBot">' + (ent ? '<button class="btn" type="button" id="atFim">Não, retira depois</button><button class="btn prim" type="button" id="atEnt">Sim, entregar agora</button>' : '<button class="btn prim" type="button" id="atFim">Entendi</button>') + '</div>', 'peq');
    $('#atFim').onclick = fecharModal;
    if (ent) $('#atEnt').onclick = () => { fecharModal(); irRota('entregar'); entregarReqUI(reqDe(rq)); };
  }
  /** entrega do que ficou pronto; se levar menos, o resto volta ao endereço e a requisição conclui */
  function entregarReqUI(s) {
    const its = s.itens.filter(i => i.pronto > 0), ts = tarProntas(s.num).sort((a, b) => a.num.localeCompare(b.num)), onde = {}; if (!its.length) return;
    abrirModal('Entregar ' + s.num, '<div class="req-entrega"><div><p class="req-para">' + (s.pos ? '<b class="req-end">' + esc(s.pos) + '</b> ' : '') + '<strong>' + esc(s.para) + '</strong> · ' + esc(s.dest) + '</p>' +
      its.map((i, k) => '<div class="req-item"><div><span><strong>' + esc(i.desc) + '</strong><br><span class="nota">' + esc(i.codigo) + '</span></span></div><div class="req-qtd"><input type="number" id="reQ' + k + '" min="0" max="' + i.pronto + '" step="any" inputmode="decimal" value="' + i.pronto + '" aria-label="Quantidade entregue de ' + esc(i.desc) + '"><span>de ' + qtd(i.pronto) + ' ' + esc(i.un) + '</span></div></div>').join('') + '<div id="reVolta"></div></div>' +
      '<div>' + htmlAceite(s) + '</div></div><div class="rodape-form"><button class="btn" type="button" id="reNao">Voltar</button><button class="btn prim" type="button" id="reSim">Confirmar entrega</button></div>');
    const aceite = ligarAceite(s), le = () => its.map((i, k) => ({ i, codigo: i.codigo, quantidade: num($('#reQ' + k).value) }));
    const volta = () => { // mesma divisão do servidor: a entrega consome as separações na ordem do número
      const resta = {}; le().forEach(x => { resta[x.codigo] = x.quantidade; });
      const V = ts.map(t => { const q = Math.min(t.pronto, Math.max(resta[t.cod] || 0, 0)); resta[t.cod] = (resta[t.cod] || 0) - q; return [t, Math.round((t.pronto - q) * 1000) / 1000]; }).filter(x => x[1] > 1e-9);
      $('#reVolta').innerHTML = V.length ? '<h4>O que não vai volta para o endereço</h4>' + V.map(x => htmlVolta(x[0], x[1], 'rv' + x[0].num)).join('') : '';
      V.forEach(x => { const i = document.getElementById('rv' + x[0].num); if (onde[x[0].num]) i.value = onde[x[0].num]; const g = () => { onde[x[0].num] = i.value.trim().toUpperCase(); }; i.addEventListener('input', g); i.addEventListener('change', g); });
    };
    its.forEach((i, k) => { $('#reQ' + k).oninput = volta; });
    $('#reNao').onclick = fecharModal;
    $('#reSim').onclick = async e => {
      const L = le(), ruim = L.find(x => !(x.quantidade >= 0) || x.quantidade > x.i.pronto + 1e-9), vai = L.filter(x => x.quantidade > 0);
      if (ruim) { toast(ruim.i.desc + ': de 0 a ' + qtd(ruim.i.pronto) + ' ' + ruim.i.un + '.', 'erro'); return; }
      if (!vai.length) { toast('Se ninguém vai retirar, cancele a requisição.', 'erro'); return; }
      const a = aceite(vai.map(x => ({ desc: x.i.desc, q: x.quantidade, un: x.i.un }))); if (!a) return;
      const r = await gravar('entregarRequisicao', Object.assign({ numero: s.num, itens: vai.map(x => ({ codigo: x.codigo, quantidade: x.quantidade })), destinos: onde }, a), e.target, r => s.num + ' entregue para ' + a.pessoa + '.' + (r.voltou ? ' O resto voltou ao endereço.' : ''));
      if (r) fecharModal();
    };
  }

  // ------------------------------------------------------------------ TAREFAS DE ESTOQUE (WMS → Tarefas)
  // Painel com um cartão por tipo (Separar, Entregar, EPI, Armazenar, Contar); cada cartão abre só a sua fila, com um cartão por documento e um botão.
  // Aqui: o painel, as filas de EPI pedido para depois (S02/S03) e de armazenagem (T01) e as tarefas concluídas. A requisição (S01) está em renderSeparar / renderEntregar.
  // Servidor: confirmarTarefas (módulo tarefas) e cancelarTarefas (especial cancelarTarefa).
  const tipoTar = t => t.mov === 'T01' ? 'arm' : t.mov === 'S02' || t.mov === 'S03' ? 'epi' : 'sep';
  const hm = s => { const t = String(s || ''); return t ? fmtD(t) + ' ' + t.slice(11, 16) : ''; };
  const textoLoteTar = t => t.lote || t.val ? ' · lote ' + (t.lote || 's/ lote') + (t.val ? ' · vence ' + fmtCurto(t.val) : '') : '';
  const TAR_MOTIVOS = { epi: [MOT_FALTA, MOT_MENOS], arm: ['Armazenar o resto depois', 'Falta no recebimento'] };
  /** documentos com tarefa aberta do tipo, do mais antigo para o mais novo: [[tarefas do documento]] */
  function docsTar(tp) {
    const G = {}; C.tarefas.filter(t => tipoTar(t) === tp && (t.status === 'Aberta' || t.status === 'Em execução')).forEach(t => { (G[t.rq] = G[t.rq] || []).push(t); });
    return Object.values(G).map(ts => ts.sort((a, b) => (a.para || a.loc).localeCompare(b.para || b.loc, 'pt-BR', { numeric: true }))).sort((a, b) => String(a[0].criada).localeCompare(String(b[0].criada)) || a[0].num.localeCompare(b[0].num));
  }
  const quemTar = t => tipoTar(t) === 'arm' ? [t.dados.nf ? 'NF ' + t.dados.nf : 'Entrada ' + (t.dados.entrada || ''), t.dados.fornecedor || ''] : [t.pessoa, t.mov === 'S03' ? 'convidado' + (t.dados.empresa ? ', ' + t.dados.empresa : '') : t.dados.motivo || ''];
  function renderTarefas() {
    const el = $('#aba-wmsTarefas'), n = (q, um, mais) => q + ' ' + (q > 1 ? mais : um), T = [];
    if (VISIVEL.separar()) { const L = naFila('atender'), u = L.filter(s => s.prioridade === 'Urgente').length, a = L.filter(s => s.prioridade !== 'Urgente' && reqAtrasada(s)).length;
      T.push(['separar', 'Separar', 'separar', L.length, [u ? n(u, 'urgente', 'urgentes') : '', a ? n(a, 'atrasada', 'atrasadas') : ''].filter(Boolean).join(' · ') || 'requisições', u || a]); }
    if (VISIVEL.entregar()) { const L = naFila('entregar'), p = L.filter(reqParada).length; T.push(['entregar', 'Entregar', 'entregar', L.length, p ? n(p, 'parada', 'paradas') + ' há dias' : 'aguardando retirada', p]); }
    if (VISIVEL.epiPedidos()) T.push(['epiPedidos', 'EPI', 'seguranca', docsTar('epi').length, 'pedidos para depois', 0, VISIVEL.epi() && gravaMod('epi') ? ['epi', 'Entregar agora'] : null]);
    if (VISIVEL.armazenar()) T.push(['armazenar', 'Armazenar', 'wms', docsTar('arm').length, 'em recebimento', 0]);
    if (tarefasLig() && pode('inventario')) T.push(['inventario', 'Contar', 'contar', contPedidas().length, 'pedido por falta', 0]);
    el.innerHTML = '<h2 class="secao">Tarefas de estoque</h2><div class="tar-painel">' + T.map(x => '<div class="tar-tipo' + (x[3] ? ' tem' : '') + '"><button type="button" class="tar-abre" data-ir="' + x[0] + '">' + svg(x[2], 22) + '<b>' + x[1] + '</b><strong>' + x[3] + '</strong><small' + (x[5] ? ' class="alerta"' : '') + '>' + x[4] + '</small></button>' +
      (x[6] ? '<button type="button" class="btn" data-ir="' + x[6][0] + '">' + x[6][1] + '</button>' : '') + '</div>').join('') + '</div>';
    ligarIr(el);
  }
  /** fila de um tipo: um cartão por documento, com um botão só */
  function renderFilaTar(tp) {
    const arm = tp === 'arm', el = $(arm ? '#aba-armazenar' : '#aba-epiPedidos'), G = docsTar(tp), grava = gravaMod('tarefas'), verbo = arm ? 'Armazenar' : 'Entregar';
    el.innerHTML = cabFila(arm ? 'Armazenar' : 'EPI', !arm && VISIVEL.epi() && gravaMod('epi') ? '<button type="button" class="btn" data-ir="epi">Entregar agora</button>' : '') +
      '<div class="req-cards">' + (G.length ? G.map(ts => { const t0 = ts[0], q = quemTar(t0);
        return '<div class="req-card" data-doc="' + esc(t0.rq) + '"><div class="req-c1"><b class="req-num">' + esc(t0.rq) + '</b></div><div class="req-c2"><strong>' + esc(q[0]) + '</strong><span class="nota">' + (q[1] ? esc(q[1]) + ' · ' : '') + (arm ? 'chegou ' : 'pedido ') + esc(hmCurto(t0.criada)) + '</span></div>' +
          '<div class="req-c3">' + ts.slice(0, 4).map(t => (arm ? esc(t.desc) + ' <b>' + qtd(t.q) + ' ' + esc(t.un) + '</b> → <b class="req-end2">' + esc(t.para || 'a definir') + '</b>' : '<b class="req-end2">' + esc(t.loc) + '</b> ' + esc(t.desc) + ' <b>' + qtd(t.q) + ' ' + esc(t.un) + '</b>')).join('<br>') + (ts.length > 4 ? '<br><span class="nota">e mais ' + (ts.length - 4) + '</span>' : '') + '</div>' +
          (grava ? '<button type="button" class="btn prim">' + verbo + '</button>' : '') + '</div>'; }).join('') : '<div class="vazio">' + (arm ? 'Nada para armazenar.' : 'Nenhuma entrega de EPI na fila.') + '</div>') + '</div>';
    ligarIr(el);
    if (grava) $$('[data-doc]', el).forEach(x => x.onclick = () => { const ts = docsTar(tp).find(g => g[0].rq === x.dataset.doc); if (ts) confirmarTarefasUI(ts); });
  }
  /** Consultar → Tarefas concluídas: todas as confirmadas e canceladas (últimos 60 dias) */
  function renderTarefasFeitas() {
    const el = $('#aba-tarefasFeitas'), V = UI.tarF = UI.tarF || { busca: '' }, b = norm(V.busca), NOME = { arm: 'Armazenar', epi: 'EPI', sep: 'Separar' };
    const L = C.tarefas.filter(t => (t.status === 'Concluída' || t.status === 'Cancelada') && (!b || norm([t.rq, t.num, t.cod, t.desc, t.loc, t.para, t.pessoa, t.confPor, t.lote].join(' ')).includes(b)));
    el.innerHTML = '<h2 class="secao">Tarefas concluídas</h2><div class="tar-barra"><input type="search" id="tfBusca" aria-label="Buscar" placeholder="Buscar documento, material, endereço, pessoa…" value="' + esc(V.busca) + '"></div>' + '<div id="tfTab"></div>';
    const T = tabela('tarFeitas', [
      { t: 'Tarefa', k: t => t.num, h: t => '<strong>' + esc(t.num) + '</strong><br><span class="nota">' + esc(t.rq) + '</span>' },
      { t: 'Tipo', k: t => NOME[tipoTar(t)], h: t => NOME[tipoTar(t)] },
      { t: 'Material', k: t => t.desc, h: t => esc(t.desc) + '<br><span class="nota">' + esc(t.cod) + esc(textoLoteTar(t)) + '</span>' },
      { t: 'De', k: t => t.loc, h: t => esc(t.loc) }, { t: 'Para', k: t => t.para || t.pessoa, h: t => esc(tipoTar(t) === 'arm' ? t.para : t.pessoa) },
      { t: 'Feito', num: 1, k: t => t.qc, h: t => t.status === 'Cancelada' ? '—' : '<strong>' + qtd(t.qc) + '</strong> de ' + qtd(t.q) + ' ' + esc(t.un) + (t.motivo ? '<br><span class="nota">' + esc(t.motivo) + '</span>' : '') },
      { t: 'Situação', k: t => t.status, h: t => '<span class="selo ' + (t.status === 'Concluída' ? 'ok' : 'inativo') + '">' + esc(t.status) + '</span>' + (t.status === 'Cancelada' ? '<br><span class="nota">' + esc(t.motCanc) + '</span>' : '') },
      { t: 'Quem e quando', k: t => t.confEm || t.num, h: t => esc(t.status === 'Cancelada' ? t.cancPor : t.confPor) + (t.confEm ? '<br><span class="nota">' + esc(hm(t.confEm)) + '</span>' : '') }
    ], L.slice().reverse(), { limite: 200 });
    $('#tfTab').innerHTML = L.length ? T.html : '<div class="vazio">Nenhuma tarefa' + (b ? ' com essa busca' : ' concluída') + '.</div>'; if (L.length) ligarTabela($('#tfTab'), T);
    ligarBusca('#tfBusca', V, renderTarefasFeitas);
  }
  function imprimirTar(ts) {
    const arm = tipoTar(ts[0]) === 'arm';
    imprimirSeparacao(ts[0].rq + (arm ? ' (armazenagem)' : ''), quemTar(ts[0]).filter(Boolean).join(' · '), [], ts.map(t => ({ loc: arm ? t.para || '?' : t.loc, m: C.mapa[t.cod] || { cod: t.cod, desc: t.desc, un: t.un }, q: t.q,
      saldo: (C.mapa[t.cod] || { locs: {} }).locs[arm ? t.para : t.loc] || 0, lote: t.lote || t.val ? (t.lote || 's/ lote') + (t.val ? ' · val ' + fmtCurto(t.val) : '') : '', tarefa: t.num + (arm ? ' · de ' + t.loc : '') })));
  }
  /** janela Armazenar / Entregar EPI: igual à de Separar (− e +, motivo em botões). Armazenagem: endereço de destino; EPI: assinatura */
  function confirmarTarefasUI(ts) {
    const tp = tipoTar(ts[0]), arm = tp === 'arm', rq = ts[0].rq, q0 = quemTar(ts[0]), r3 = x => Math.round(x * 1000) / 1000, est = ts.map(t => ({ q: t.q, mot: '' })), assina = !arm && assinaEPI();
    abrirModal((arm ? 'Armazenar ' : 'Entregar EPI ') + rq, '<p class="req-para"><strong>' + esc(q0[0]) + '</strong>' + (q0[1] ? ' · ' + esc(q0[1]) : '') + '</p>' +
      ts.map((t, k) => '<div class="req-item" id="tcL' + k + '"><div><span><strong>' + esc(t.desc) + '</strong><br><span class="nota">' + esc(t.cod) + (t.ca ? ' · CA ' + esc(t.ca) : '') + esc(textoLoteTar(t)) + '</span></span>' + (arm ? '' : '<b class="req-end">' + esc(t.loc) + '</b>') + '</div>' +
        '<div class="req-qtd"><button class="btn" type="button" data-men aria-label="Diminuir">−</button><input type="number" id="tcQ' + k + '" min="0" max="' + t.q + '" step="any" inputmode="decimal" value="' + t.q + '" aria-label="Quantidade de ' + esc(t.desc) + '"><button class="btn" type="button" data-mai aria-label="Aumentar">+</button><span>de ' + qtd(t.q) + ' ' + esc(t.un) + '</span></div>' +
        (arm ? '<div class="tar-dest"><label for="tcEnd' + k + '">Guardar em</label><input type="text" id="tcEnd' + k + '" data-scan="1" value="' + esc(t.para) + '" autocomplete="off"></div>' : '') +
        '<div class="req-porque oculto" id="tcP' + k + '"></div></div>').join('') + '<div id="tcDev" class="epi-dev oculto"></div>' +
      '<div class="rodape-form req-acoes" id="atBot">' + (pode('cancelarTarefa') ? '<button class="btn perigo" type="button" id="tcDes">' + (arm ? 'Desistir da armazenagem' : 'Cancelar entrega') + '</button>' : '') + '<button class="btn" type="button" id="tcImp">Imprimir lista</button><button class="btn prim" type="button" id="tcOk"></button></div>');
    const devT = {}, xDev = () => ({ pessoa: ts[0].pessoa, motivo: ts[0].dados.motivo || '', itens: ts.map((t, k) => ({ codigo: t.cod, quantidade: est[k].q })) });
    const botao = () => { if (ts[0].mov === 'S02') desenharDev($('#tcDev'), devT, xDev()); const tem = est.some(x => !(x.q <= 0)); $('#tcOk').textContent = !tem ? (arm ? 'Encerrar sem armazenar' : 'Encerrar sem entregar') : arm ? 'Armazenado' : assina ? 'Assinar e entregar' : 'Entregar'; };
    const porque = k => { const t = ts[k], x = est[k], p = $('#tcP' + k);
      if (!(r3(t.q - x.q) > 1e-9)) { x.mot = ''; p.classList.add('oculto'); p.innerHTML = ''; return; }
      p.classList.remove('oculto');
      p.innerHTML = '<b>Por que ' + (x.q ? 'só ' + qtd(x.q) : 'nenhum') + '?</b><div class="op-botoes req-2" role="group" aria-label="Motivo">' + TAR_MOTIVOS[tp].map(m => '<button type="button" class="btn' + (x.mot === m ? ' prim' : '') + '" data-mot="' + m + '" aria-pressed="' + (x.mot === m) + '">' + m + '</button>').join('') + '</div>' +
        (x.mot === MOT_FALTA ? '<span class="nota">A falta fica registrada' + (sim(cfgReq('divergência pede inventário')) ? ' e a contagem deste material em ' + esc(t.loc) + ' é pedida ao inventário.' : '.') + (geraReqFalta() ? ' Se houver em outro endereço, o que faltou volta para a fila com o novo endereço.' : '') + '</span>' : x.mot === 'Falta no recebimento' ? '<span class="nota">O resto continua no RECEBIMENTO.</span>' : '');
      $$('[data-mot]', p).forEach(b => b.onclick = () => { x.mot = b.dataset.mot; porque(k); }); };
    ts.forEach((t, k) => { const i = $('#tcQ' + k), ler = () => { est[k].q = i.value === '' ? NaN : r3(num(i.value)); porque(k); botao(); }; i.oninput = ler;
      $('#tcL' + k + ' [data-men]').onclick = () => { i.value = Math.max(r3((num(i.value) || 0) - 1), 0); ler(); };
      $('#tcL' + k + ' [data-mai]').onclick = () => { i.value = Math.min(r3((num(i.value) || 0) + 1), t.q); ler(); }; });
    botao();
    $('#tcImp').onclick = () => imprimirTar(ts);
    if ($('#tcDes')) $('#tcDes').onclick = () => pedirMotivo((arm ? 'Desistir da armazenagem · ' : 'Cancelar entrega · ') + rq, arm ? 'O material continua no RECEBIMENTO. Para guardar depois, use WMS → Transferência.' : 'O material reservado volta a ficar disponível.', 'Confirmar',
      (motivo, x) => gravar('cancelarTarefas', { numeros: ts.map(t => t.num), motivo }, x, rq + (arm ? ': armazenagem cancelada.' : ' cancelada.')));
    $('#tcOk').onclick = async e => {
      const itens = [];
      for (let k = 0; k < ts.length; k++) { const t = ts[k], x = est[k], end = arm ? $('#tcEnd' + k).value.trim().toUpperCase() : '';
        const er = !(x.q >= 0) || x.q > t.q + 1e-9 ? 'de 0 a ' + qtd(t.q) + ' ' + t.un + '.' : x.q < t.q - 1e-9 && !x.mot ? 'diga por que ' + (arm ? 'guardou ' : 'entregou ') + qtd(x.q) + ' de ' + qtd(t.q) + '.' :
          arm && x.q > 0 && (!end ? 'informe onde guardou.' : !C.mapaLoc[end] ? 'endereço não cadastrado: ' + end + '.' : ['RECEBIMENTO', 'PRONTOS'].includes(end) ? 'o destino não pode ser o ' + end + '.' : '');
        if (er) { toast(t.desc + ': ' + er, 'erro'); return; }
        itens.push({ numero: t.num, quantidade: x.q, motivo: x.mot, destino: end }); }
      const dados = { itens }, vai = itens.filter(i => i.quantidade > 0);
      if (ts[0].mov === 'S02' && vai.length) { const dv = lerDev(devT, xDev()); if (!dv) return; dados.devolucoes = dv; }
      if (assina && vai.length) {
        const ass = await coletarAssinatura(ts[0].pessoa, vai.map(i => { const t = ts.find(x => x.num === i.numero); return { codigo: t.cod, quantidade: i.quantidade, ca: t.ca || '—' }; }), C.hoje, ts[0].dados.motivo || '', null, textoDev(dados.devolucoes || []));
        if (!ass) return;
        Object.assign(dados, { assinatura: ass.imagem, declaracao: ass.declaracao, dispositivo: navigator.userAgent });
      }
      const r = await gravar('confirmarTarefas', dados, document.body.contains(e.target) ? e.target : null, r => (r.documento ? rq + (arm ? ' armazenada (' + r.documento + ').' : ' entregue.') : rq + ' encerrada sem movimento.') + (r.restos ? ' O resto continua na fila.' : '') +
        ((r.faltas || []).length ? ' Falta registrada' + ((r.outras || []).length ? '; o que faltou está na fila em ' + r.outras.map(o => o.local).join(', ') : '; sem saldo em outro endereço') + '.' : ''));
      if (r) fecharModal();
    };
  }

  // ------------------------------------------------------------------ CONJUNTOS E FOTOS DE FERRAMENTAS
  // fotos: 'M:<código do material>' (vale para todas as unidades) e 'U:<patrimônio>' (opcional, da unidade)
  let CONJ = { fotos: {}, comp: [], faltas: [] };
  async function carregarConj() { try { const r = await chamar('conjLer', {}); if (r && r.ok) CONJ = { fotos: r.fotos || {}, comp: r.comp || [], faltas: r.faltas || [] }; } catch (e) { /* segue sem */ } }
  const compConj = cod => CONJ.comp.filter(c => c.conjunto === cod);
  const faltasAb = pat => CONJ.faltas.filter(f => f.pat === pat && !f.reposta_em);
  const miniDe = (cod, pat) => (pat && CONJ.fotos['U:' + pat]) || CONJ.fotos['M:' + cod] || '';
  const faltaTxt = pat => { const m = {}; faltasAb(pat).forEach(f => { m[f.peca] = (m[f.peca] || 0) + f.qtd; }); return Object.keys(m).map(k => k + (m[k] !== 1 ? ' ×' + qtd(m[k]) : '')).join(', '); };
  const thumb = (cod, pat, tam) => { const m = miniDe(cod, pat); tam = tam || 44;
    return m ? '<img class="ft-mini" src="' + m + '" alt="" style="width:' + tam + 'px;height:' + tam + 'px" data-verfoto="' + esc((pat && CONJ.fotos['U:' + pat] ? 'U:' + pat : 'M:' + cod)) + '" title="Ver foto">'
      : '<span class="ft-sem" style="width:' + tam + 'px;height:' + tam + 'px" title="Sem foto">sem<br>foto</span>'; };
  /** reduz a imagem: foto (até 1280 px) e miniatura (200 px), em JPEG */
  function lerImagem(arq) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(arq), img = new Image();
      img.onload = () => {
        const fazer = (max, q) => { const k = Math.min(1, max / Math.max(img.width, img.height)), cv = document.createElement('canvas');
          cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); return cv.toDataURL('image/jpeg', q); };
        const out = { foto: fazer(1280, 0.8), mini: fazer(200, 0.7) }; URL.revokeObjectURL(url); res(out);
      };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Não consegui abrir a imagem.')); };
      img.src = url;
    });
  }
  /** botão que abre câmera/galeria e devolve { foto, mini } */
  function escolherFoto() {
    return new Promise(res => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
      inp.onchange = async () => { const f = inp.files && inp.files[0]; if (!f) return res(null); try { res(await lerImagem(f)); } catch (e) { toast(e.message, 'erro'); res(null); } };
      inp.click();
    });
  }
  /** certificado: imagem (reduzida) ou PDF (até 10 MB, sem alteração) */
  function escolherCertificado() {
    return new Promise(res => {
      const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*,application/pdf,.pdf';
      inp.onchange = async () => {
        const f = inp.files && inp.files[0]; if (!f) return res(null);
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          if (f.size > 10 * 1024 * 1024) { toast('PDF grande demais (máximo 10 MB).', 'erro'); return res(null); }
          const fr = new FileReader();
          fr.onload = () => res({ foto: String(fr.result).replace(/^data:[^;]*;/, 'data:application/pdf;'), mini: 'pdf', pdf: true, nome: f.name });
          fr.onerror = () => { toast('Não consegui ler o PDF.', 'erro'); res(null); };
          fr.readAsDataURL(f); return;
        }
        try { res(await lerImagem(f)); } catch (e) { toast(e.message, 'erro'); res(null); }
      };
      inp.click();
    });
  }
  function abrirPdfDataUrl(du) {
    const b = atob(du.slice(du.indexOf(',') + 1)), u8 = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i);
    return URL.createObjectURL(new Blob([u8], { type: 'application/pdf' }));
  }
  /** foto ampliada numa camada própria (por cima de qualquer janela aberta) */
  async function verFoto(chave, titulo) {
    let z = $('#fotoZoom'); if (z) z.remove();
    z = document.createElement('div'); z.id = 'fotoZoom'; z.className = 'modal-fundo foto-zoom';
    z.innerHTML = '<div class="modal"><header><h3>' + esc(titulo || 'Foto') + '</h3><button class="fechar" type="button" aria-label="Fechar">×</button></header><div class="corpo"><p class="nota">Carregando a foto…</p></div></div>';
    document.body.appendChild(z);
    const fechar = () => z.remove();
    $('.fechar', z).onclick = fechar; z.onclick = e => { if (e.target === z) fechar(); };
    const r = await chamar('conjFoto', { chave });
    if (!z.isConnected) return;
    if (r && r.foto && /^data:application\/pdf/.test(r.foto)) {
      const url = abrirPdfDataUrl(r.foto);
      $('.corpo', z).innerHTML = '<iframe src="' + url + '" title="PDF" style="display:block;width:min(900px,85vw);height:75vh;border:0"></iframe>' +
        '<p class="nota" style="text-align:center"><a href="' + url + '" target="_blank" rel="noopener">Abrir o PDF em nova aba</a>' +
        (r.atualizado ? ' · enviado por ' + esc(r.por || '') + ' · ' + fmtD(String(r.atualizado).slice(0, 10)) : '') + '</p>';
      return;
    }
    $('.corpo', z).innerHTML = r && r.foto ? '<img src="' + r.foto + '" alt="" style="display:block;max-width:100%;max-height:75vh;margin:0 auto">' +
      (r.atualizado ? '<p class="nota" style="text-align:center">Foto de ' + esc(r.por || '') + ' · ' + fmtD(String(r.atualizado).slice(0, 10)) + '</p>' : '') : '<p class="nota">Sem foto cadastrada.</p>';
  }
  function ligarFotos(raiz) { $$('[data-verfoto]', raiz || document).forEach(i => i.onclick = ev => { ev.stopPropagation(); verFoto(i.dataset.verfoto, i.dataset.verfoto.slice(2)); }); }
  async function conjGravar(acao, dados, botao) {
    if (botao) { botao.disabled = true; botao.dataset.t = botao.textContent; botao.textContent = 'Gravando…'; }
    const r = await enviar(acao, dados);
    if (botao) { botao.disabled = false; botao.textContent = botao.dataset.t; }
    if (!r.ok) { if (!r.sessao) toast(r.erro || 'Erro ao gravar.', 'erro'); return null; }
    return r;
  }

  /** Cadastro de material (família de ferramentas): foto obrigatória e composição do conjunto */
  function montarFerrCad(E) {
    const painel = $('#cSalvar') && $('#cSalvar').closest('.painel'); if (!painel) return;
    const chave = E ? E.cod : '__novo';
    if (!UI.cf || UI.cf.chave !== chave) UI.cf = { chave, foto: null, mini: E ? CONJ.fotos['M:' + E.cod] || '' : '', mudouFoto: false, pecas: E ? compConj(E.cod).map(c => ({ peca: c.peca, qtd: c.qtd })) : [], mudouComp: false };
    let box = $('#cFerr', painel);
    if (!box) { box = document.createElement('div'); box.id = 'cFerr'; box.className = 'ferr-cad'; painel.insertBefore(box, $('.rodape-form', painel)); }
    const fam = E ? E.fam : ($('#cFam') ? $('#cFam').value : '');
    if (!ehFerramenta(fam)) { box.innerHTML = ''; box.classList.add('oculto'); return; }
    box.classList.remove('oculto');
    const S = UI.cf;
    box.innerHTML = '<div class="ferr-cols"><div><h4>Foto do item' + (ehEmprestimo(fam) ? ' <span class="obr">*</span>' : '') + '</h4>' +
      '<div class="ft-cad">' + (S.mini ? '<img src="' + S.mini + '" alt="">' : '<span class="ft-sem" style="width:120px;height:120px">sem foto</span>') + '</div>' +
      '<div class="linha-acoes" style="justify-content:flex-start;gap:6px;margin-top:6px"><button class="btn peq" type="button" id="cfFoto">' + (S.mini ? 'Trocar foto' : 'Tirar / escolher foto') + '</button>' +
      (S.mini ? '<button class="btn peq" type="button" id="cfSemFoto">Remover</button>' : '') + '</div><p class="nota">Vale para todas as unidades deste material. Em conjunto, fotografe a maleta aberta e completa.</p></div>' +
      '<div><h4>Composição <span class="nota">(só se for conjunto: jogo de chaves, soquetes…)</span></h4>' +
      (S.pecas.length ? '<table class="comp-ed"><thead><tr><th>Peça</th><th style="width:90px">Qtd</th><th style="width:36px"></th></tr></thead><tbody>' +
        S.pecas.map((x, i) => '<tr><td><input type="text" data-cpp="' + i + '" value="' + esc(x.peca) + '" placeholder="Ex.: Soquete 13 mm"></td><td><input type="number" min="1" step="1" data-cpq="' + i + '" value="' + x.qtd + '"></td>' +
          '<td><button class="btn peq perigo" type="button" data-cpx="' + i + '" title="Tirar peça">×</button></td></tr>').join('') + '</tbody></table>' : '<p class="nota">Sem composição: é uma ferramenta avulsa.</p>') +
      '<div class="linha-acoes" style="justify-content:flex-start;gap:6px;margin-top:6px"><button class="btn peq" type="button" id="cfAdd">Adicionar peça</button><button class="btn peq" type="button" id="cfLista">Colar lista</button></div>' +
      '<p class="nota">A composição vale para todas as maletas deste material e é conferida na devolução.</p></div></div>';
    const redesenhar = () => montarFerrCad(E);
    $('#cfFoto', box).onclick = async () => { const f = await escolherFoto(); if (!f) return; Object.assign(S, f, { mudouFoto: true }); redesenhar(); };
    if ($('#cfSemFoto', box)) $('#cfSemFoto', box).onclick = () => { Object.assign(S, { foto: null, mini: '', mudouFoto: true }); redesenhar(); };
    $$('[data-cpp]', box).forEach(x => x.oninput = () => { S.pecas[+x.dataset.cpp].peca = x.value; S.mudouComp = true; });
    $$('[data-cpq]', box).forEach(x => x.oninput = () => { S.pecas[+x.dataset.cpq].qtd = num(x.value); S.mudouComp = true; });
    $$('[data-cpx]', box).forEach(x => x.onclick = () => { S.pecas.splice(+x.dataset.cpx, 1); S.mudouComp = true; redesenhar(); });
    $('#cfAdd', box).onclick = () => { S.pecas.push({ peca: '', qtd: 1 }); S.mudouComp = true; redesenhar(); const ult = $$('[data-cpp]', box).pop(); if (ult) ult.focus(); };
    $('#cfLista', box).onclick = () => {
      if ($('#cfTxtBox', box)) return;
      const d = document.createElement('div'); d.id = 'cfTxtBox'; d.style.marginTop = '8px';
      d.innerHTML = '<p class="nota" style="margin:0 0 4px">Uma peça por linha. Para quantidade, termine a linha com "x" e o número (ex.: "Extensão 5 pol x2").</p><textarea id="cfTxt" rows="8" style="width:100%"></textarea>' +
        '<div class="linha-acoes" style="justify-content:flex-start;gap:6px;margin-top:4px"><button class="btn peq" type="button" id="cfTC">Cancelar</button><button class="btn peq prim" type="button" id="cfTO">Adicionar à composição</button></div>';
      $('#cfLista', box).closest('.linha-acoes').after(d); $('#cfTxt', box).focus();
      $('#cfTC', box).onclick = () => d.remove();
      $('#cfTO', box).onclick = () => {
        $('#cfTxt', box).value.split(/\r?\n/).map(l => l.trim()).filter(Boolean).forEach(l => { const m = l.match(/^(.*?)[\s;,-]*[x×]\s*(\d+)$/i); S.pecas.push(m ? { peca: m[1].trim(), qtd: +m[2] } : { peca: l, qtd: 1 }); });
        S.mudouComp = true; redesenhar();
      };
    };
  }
  async function posSalvarFerr(cod) {
    const S = UI.cf; if (!S || !cod) return;
    const erros = [];
    if (S.mudouFoto) { const r = await enviar('conjSalvarFoto', { chave: 'M:' + cod, foto: S.foto, mini: S.mini }); if (!r.ok) erros.push('foto: ' + (r.erro || 'erro')); }
    if (S.mudouComp) { const r = await enviar('conjSalvarComp', { conjunto: cod, pecas: S.pecas }); if (!r.ok) erros.push('composição: ' + (r.erro || 'erro')); }
    UI.cf = null;
    if (erros.length) toast('Material salvo, mas não gravei a ' + erros.join(' e a '), 'erro');
    await carregarConj(); renderAba(UI.aba);
  }

  /** Janela das peças de um patrimônio: composição, faltas abertas, registrar falta e repor */
  function abrirConjunto(pat) {
    const u = C.mapaUn[pat]; if (!u) return;
    const comp = compConj(u.cod), ab = faltasAb(pat), rep = CONJ.faltas.filter(f => f.pat === pat && f.reposta_em).slice(0, 15), ed = pode(ABA_EMP[abaDoCod(u.cod)].perm);
    const falt = {}; ab.forEach(f => { falt[f.peca] = (falt[f.peca] || 0) + f.qtd; });
    const html = '<div class="conj-topo">' + thumb(u.cod, pat, 96) + '<div><p style="margin:0"><strong>' + esc(pat) + '</strong> ' + esc(u.desc) + '</p>' +
      '<p class="nota" style="margin:2px 0">' + esc([u.modelo, u.serie && 'série ' + u.serie, u.com ? 'com ' + u.com : u.local].filter(Boolean).join(' · ')) + '</p>' +
      (ab.length ? '<span class="selo repor">Incompleto</span>' : comp.length ? '<span class="selo ok">Completo</span>' : '') + '</div></div>' +
      (comp.length ? '<h4>Composição</h4><table class="comp-ed"><thead><tr><th>Peça</th><th class="num">Qtd</th><th class="num">Faltando</th></tr></thead><tbody>' +
        comp.map(c => '<tr><td>' + esc(c.peca) + '</td><td class="num">' + qtd(c.qtd) + '</td><td class="num">' + (falt[c.peca] ? '<strong style="color:var(--red)">' + qtd(falt[c.peca]) + '</strong>' : '—') + '</td></tr>').join('') + '</tbody></table>'
        : '<p class="nota">Este material não tem composição cadastrada (WMS → Materiais → editar ' + esc(u.cod) + ').</p>') +
      (ab.length ? '<h4>Peças faltando</h4><table class="comp-ed"><tbody>' + ab.map(f => '<tr><td>' + (ed ? '<input type="checkbox" data-rp="' + f.id + '"> ' : '') + esc(f.peca) + (f.qtd !== 1 ? ' ×' + qtd(f.qtd) : '') + '</td><td class="nota">' +
        esc([fmtD(f.data), f.doc, f.pessoa && 'com ' + f.pessoa].filter(Boolean).join(' · ')) + '</td></tr>').join('') + '</tbody></table>' : '') +
      '<div class="linha-acoes" style="justify-content:flex-start;gap:6px;margin-top:10px"><button class="btn" type="button" id="cjChk">Imprimir checklist</button>' + (ed ? '<button class="btn" type="button" id="cjFalta">Registrar falta</button>' +
        (ab.length ? '<button class="btn prim" type="button" id="cjRepor">Repor peças marcadas</button>' : '') : '') + '</div>' +
      (rep.length ? '<details style="margin-top:10px"><summary class="nota" style="cursor:pointer">Reposições anteriores (' + rep.length + ')</summary><table class="comp-ed"><tbody>' +
        rep.map(f => '<tr><td>' + esc(f.peca) + (f.qtd !== 1 ? ' ×' + qtd(f.qtd) : '') + '</td><td class="nota">faltou ' + esc([fmtD(f.data), f.pessoa].filter(Boolean).join(' · ')) + ' → reposta ' + esc([fmtD(f.reposta_em), f.rep_nf && 'NF ' + f.rep_nf, f.rep_fornecedor, f.rep_valor ? brl(f.rep_valor) : ''].filter(Boolean).join(' · ')) + '</td></tr>').join('') + '</tbody></table></details>' : '');
    abrirModal('Peças · ' + pat, html);
    ligarFotos($('#modal'));
    $('#cjChk').onclick = () => imprimirChecklist(pat);
    if ($('#cjFalta')) $('#cjFalta').onclick = () => registrarFalta(pat);
    if ($('#cjRepor')) $('#cjRepor').onclick = () => {
      const ids = $$('[data-rp]:checked').map(x => +x.dataset.rp);
      if (!ids.length) { toast('Marque as peças que foram repostas.', 'erro'); return; }
      reporPecas(pat, ids);
    };
  }
  /** Checklist impresso de entrega e devolução: cadastro do patrimônio, empréstimo atual, peças e assinaturas */
  function imprimirChecklist(pat) {
    const u = C.mapaUn[pat]; if (!u) return;
    const m = C.mapa[u.cod] || {}, comp = compConj(u.cod), ab = faltasAb(pat), mini = miniDe(u.cod, pat);
    const e = C.emprestimos.find(x => x.pat === pat && x.q > 1e-9) || null;
    const p = e ? C.pessoas.find(x => x.nome === e.pessoa) || {} : {};
    const falt = {}; ab.forEach(f => { (falt[f.peca] = falt[f.peca] || { q: 0, d: f.data }).q += f.qtd; });
    const itens = comp.length ? comp.map(c => ({ peca: c.peca, qtd: c.qtd, falta: falt[c.peca] })) : [{ peca: u.desc + ' (unidade completa)', qtd: 1, falta: null }];
    Object.keys(falt).filter(k => !comp.some(c => c.peca === k)).forEach(k => itens.push({ peca: k, qtd: falt[k].q, falta: falt[k] }));
    const totPecas = itens.reduce((s, i) => s + i.qtd, 0), longa = itens.length > 34;
    const w = window.open('', '_blank');
    if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return; }
    const logo = new URL('assets/tpc-logo-azul.png', location.href).href;
    const agora = new Date(), emitido = agora.toLocaleDateString('pt-BR') + ' ' + agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    const cx = '<span class="cx"></span>';
    const linhaItem = (it, n) => '<tr' + (it.falta ? ' class="falta"' : '') + '><td class="n">' + n + '</td><td>' + esc(it.peca) + (it.falta ? '<div class="fl">FALTANDO' + (it.falta.q !== it.qtd || it.qtd !== 1 ? ' ' + qtd(it.falta.q) : '') + ' desde ' + fmtD(it.falta.d) + '</div>' : '') + '</td><td class="q">' + qtd(it.qtd) + '</td><td class="c">' + cx + '</td><td class="c">' + cx + '</td>' + (longa ? '' : '<td class="ob"></td>') + '</tr>';
    const cab = '<thead><tr><th class="n">#</th><th>Peça / componente</th><th class="q">Qtd</th><th class="c">Entrega</th><th class="c">Devol.</th>' + (longa ? '' : '<th class="ob">Observação</th>') + '</tr></thead>';
    let tabela;
    if (longa) { // lista longa: duas peças por linha, lendo da esquerda para a direita (as páginas seguem em ordem)
      const cel = (it, n) => it ? '<td class="n">' + n + '</td><td' + (it.falta ? ' class="fz"' : '') + '>' + esc(it.peca) + (it.falta ? '<div class="fl">FALTANDO desde ' + fmtD(it.falta.d) + '</div>' : '') + '</td><td class="q">' + qtd(it.qtd) + '</td><td class="c">' + cx + '</td><td class="c sep">' + cx + '</td>' : '<td colspan="5" class="sep"></td>';
      const h1 = '<th class="n">#</th><th>Peça / componente</th><th class="q">Qtd</th><th class="c">Entrega</th><th class="c sep">Devol.</th>';
      let lin = ''; for (let i = 0; i < itens.length; i += 2) lin += '<tr>' + cel(itens[i], i + 1) + cel(itens[i + 1], i + 2) + '</tr>';
      tabela = '<table class="dupla"><thead><tr>' + h1 + h1 + '</tr></thead><tbody>' + lin + '</tbody></table>';
    } else tabela = '<table>' + cab + '<tbody>' + itens.map((it, i) => linhaItem(it, i + 1)).join('') + '</tbody></table>';
    const campo = (r, v) => '<div class="cp"><span>' + r + '</span><b>' + (v ? esc(v) : '&nbsp;') + '</b></div>';
    const assin = (titulo, a, b) => '<div class="as"><h4>' + titulo + '</h4><div class="as2">' + [a, b].map(x => '<div><div class="ln"></div><p><b>' + x + '</b></p><p>Nome: ____________________________</p><p>Data: ____/____/______ &nbsp; Hora: ____:____</p></div>').join('') + '</div></div>';
    w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Checklist ' + esc(pat) + '</title><style>' +
      '@page{size:A4;margin:11mm 11mm 12mm}*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:Arial,Helvetica,sans-serif;color:#1d2433;font-size:9pt;margin:0}' +
      '.topo{display:flex;align-items:center;gap:5mm;border-bottom:1mm solid #0047bb;padding-bottom:2.5mm}.topo img{height:9mm}.topo .t{flex:1}.topo h1{font-size:13pt;margin:0;color:#0047bb;letter-spacing:.02em}.topo p{margin:.5mm 0 0;color:#626261;font-size:8pt}' +
      '.topo .qr{text-align:center;font-size:7pt;color:#626261}.topo .qr svg{display:block;margin:0 auto}' +
      '.bloco{border:.3mm solid #b9c3d6;margin-top:3mm;break-inside:avoid}.bloco.comp{break-inside:auto}.duas table{align-self:start}.bloco h3{margin:0;background:#0047bb;color:#fff;font-size:8.5pt;padding:1.2mm 2.5mm;letter-spacing:.04em}' +
      '.cad{display:flex;gap:3mm;padding:2.5mm}.cad .ft{width:30mm;height:30mm;flex:0 0 auto;border:.3mm solid #dfe4ee;display:flex;align-items:center;justify-content:center;color:#8a96ad;font-size:7pt;text-align:center;overflow:hidden}.cad .ft img{width:100%;height:100%;object-fit:cover}' +
      '.gr{flex:1;display:grid;grid-template-columns:repeat(3,1fr);gap:1.6mm 3mm}.gr .lg{grid-column:span 2}.gr .tt{grid-column:span 3}' +
      '.cp span{display:block;font-size:6.8pt;color:#6b7280;text-transform:uppercase;letter-spacing:.04em}.cp b{display:block;font-size:9pt;border-bottom:.25mm solid #dfe4ee;padding-bottom:.6mm;min-height:4.6mm}' +
      '.emp{display:grid;grid-template-columns:repeat(4,1fr);gap:1.6mm 3mm;padding:2.5mm}' +
      'table{width:100%;border-collapse:collapse;font-size:8.4pt}th{background:#eef3fc;color:#0047bb;text-align:left;font-size:7.4pt;padding:1.2mm 1.5mm;border-bottom:.35mm solid #0047bb}' +
      'td{padding:1.1mm 1.5mm;border-bottom:.25mm solid #dfe4ee;vertical-align:middle}tr{break-inside:avoid}.n{width:7mm;color:#6b7280;text-align:right}.q{width:9mm;text-align:center}.c{width:13mm;text-align:center}.ob{width:38mm}' +
      '.cx{display:inline-block;width:3.6mm;height:3.6mm;border:.35mm solid #1d2433}tr.falta td{background:#fff4d6}.fl{font-size:6.8pt;font-weight:700;color:#a35a00}' +
      'table.dupla{font-size:7.6pt}table.dupla td{padding:.8mm 1.2mm}table.dupla .c{width:11mm}table.dupla .sep{border-right:.35mm solid #b9c3d6}td.fz{background:#fff4d6}' +
      '.res{display:flex;gap:5mm;padding:1.6mm 2.5mm;font-size:8pt;background:#f6f8fc;border-top:.25mm solid #dfe4ee}' +
      '.obs{padding:2mm 2.5mm}.obs .l{border-bottom:.25mm solid #b9c3d6;height:6mm}' +
      '.decl{font-size:7.8pt;color:#3b3b3b;padding:2mm 2.5mm 0;margin:0}' +
      '.as{padding:2mm 2.5mm 2.5mm}.as h4{margin:0 0 1mm;font-size:8pt;color:#0047bb}.as2{display:grid;grid-template-columns:1fr 1fr;gap:8mm}.as .ln{border-bottom:.35mm solid #1d2433;height:11mm}.as p{margin:.8mm 0 0;font-size:7.6pt}' +
      '.rod{margin-top:2mm;font-size:7pt;color:#8a96ad;text-align:center}' +
      '</style></head><body>' +
      '<div class="topo"><img src="' + logo + '" alt="TPC"><div class="t"><h1>CHECKLIST DE ENTREGA E DEVOLUÇÃO DE FERRAMENTA</h1><p>Almoxarifado · Operação de Coque REFAP · emitido em ' + emitido + '</p></div><div class="qr">' + qrSVG(pat, '17mm') + esc(pat) + '</div></div>' +
      '<div class="bloco"><h3>CADASTRO DO ITEM / PATRIMÔNIO</h3><div class="cad"><div class="ft">' + (mini ? '<img src="' + mini + '" alt="">' : 'sem foto') + '</div><div class="gr">' +
        campo('Patrimônio', pat) + campo('Material', u.cod) + campo('Unidade', m.un || '') +
        '<div class="cp tt"><span>Descrição</span><b>' + esc(u.desc) + '</b></div>' +
        campo('Marca / modelo', u.modelo) + campo('Nº de série', u.serie) + campo('Local de guarda', u.local) +
        campo('Situação', u.sit + (ab.length ? ' · INCOMPLETO' : '')) + campo('Composição', comp.length ? comp.length + ' itens · ' + qtd(comp.reduce((s, c) => s + c.qtd, 0)) + ' peças' : 'ferramenta avulsa') + campo('Faltas registradas', ab.length ? faltaTxt(pat) : 'nenhuma') +
      '</div></div></div>' +
      '<div class="bloco"><h3>EMPRÉSTIMO</h3><div class="emp">' + campo('Documento', e ? e.doc : '') + campo('Data da entrega', e ? fmtD(e.data) : '') + campo('Devolver até', e ? fmtD(e.prevista) : '') + campo('Centro de custo', e ? (e.dest || '') : '') +
        '<div class="cp" style="grid-column:span 2"><span>Retirado por</span><b>' + (e ? esc(e.pessoa) : '&nbsp;') + '</b></div>' + campo('Matrícula', p.matricula || '') + campo('Função', p.funcao || '') + '</div></div>' +
      '<div class="bloco comp"><h3>COMPONENTES · marque ✓ na entrega e na devolução</h3>' + tabela +
        '<div class="res"><span><b>' + itens.length + '</b> itens · <b>' + qtd(totPecas) + '</b> peças</span>' + (ab.length ? '<span>Já faltando (não conta contra o colaborador): <b>' + esc(faltaTxt(pat)) + '</b></span>' : '') + '</div></div>' +
      (() => {
        // checklist digital: respostas da entrega deste empréstimo (e da devolução, se houver); sem resposta, caixas para marcar à mão
        const mod = modeloChk(u.cod); if (!mod) return '';
        const ent = e ? C.chkResp.find(x => x.pat === pat && x.doc === e.doc && x.momento === 'Entrega') : null;
        const cel = a => a && a.r ? '<b>' + esc(a.r) + '</b>' + (a.obs ? ' <span style="color:#626261">' + esc(a.obs) + '</span>' : '') : '<span style="color:#8a96ad">☐ OK &nbsp; ☐ Não OK</span>';
        return '<div class="bloco"><h3>CHECKLIST · ' + esc(mod.nome.toUpperCase()) + '</h3><table style="width:100%;border-collapse:collapse;font-size:8pt"><thead><tr style="background:#eef2fa;color:#0047bb">' +
          '<th style="text-align:left;padding:1.2mm 2.5mm">Pergunta</th><th style="text-align:left;padding:1.2mm 2mm;width:32%">Entrega</th><th style="text-align:left;padding:1.2mm 2mm;width:32%">Devolução</th></tr></thead><tbody>' +
          mod.perguntas.map((q, i) => '<tr style="border-top:.2mm solid #dfe4ee"><td style="padding:1.2mm 2.5mm">' + esc(q.t) + '</td><td style="padding:1.2mm 2mm">' + (q.tipo === 'foto' ? (ent ? '📷 no sistema' : '') : cel(ent && ent.resp[i])) +
            '</td><td style="padding:1.2mm 2mm">' + (q.tipo === 'foto' ? '' : cel(null)) + '</td></tr>').join('') + '</tbody></table></div>';
      })() +
      '<div class="bloco"><h3>OBSERVAÇÕES (avarias, peças faltando, condição na devolução)</h3><div class="obs"><div class="l"></div><div class="l"></div><div class="l"></div></div></div>' +
      '<div class="bloco"><h3>ASSINATURAS</h3><p class="decl">Declaro que recebi a ferramenta acima, conferida peça por peça conforme marcado, e me responsabilizo pela guarda, uso adequado e devolução completa ao almoxarifado. Peças faltantes na devolução serão registradas em meu nome.</p>' +
        assin('ENTREGA', 'Entregue por (almoxarifado)', 'Recebido por (colaborador)') + assin('DEVOLUÇÃO', 'Devolvido por (colaborador)', 'Recebido e conferido por (almoxarifado)') + '</div>' +
      '<div class="rod">TPC · Logística Inteligente — Pronto Express Logística S.A. · ' + esc(pat) + '</div>' +
      '<script>window.onload=()=>setTimeout(()=>window.print(),400)<\/script></body></html>');
    w.document.close();
  }
  function registrarFalta(pat) {
    const u = C.mapaUn[pat], comp = compConj(u.cod);
    abrirModal('Registrar falta · ' + pat, '<p class="nota">Use quando notar a falta fora da devolução (ex.: na conferência do almoxarifado). A maleta continua disponível para empréstimo, marcada como incompleta.</p>' +
      '<div class="form-grade"><div class="campo largo"><label>Peça <span class="obr">*</span></label><input type="text" id="rfPeca" list="dlRfP" placeholder="Escolha da composição ou digite"><datalist id="dlRfP">' + comp.map(c => '<option value="' + esc(c.peca) + '">').join('') + '</datalist></div>' +
      '<div class="campo"><label>Qtd <span class="obr">*</span></label><input type="number" id="rfQtd" min="1" step="1" value="1"></div>' +
      '<div class="campo"><label>Data</label><input type="date" id="rfData" max="' + C.hoje + '" value="' + C.hoje + '"></div>' +
      '<div class="campo largo"><label>Com quem estava <span class="nota">(se souber)</span></label>' + selPessoas('rfPes', '') + '</div></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="rfC">Voltar</button><button class="btn prim" type="button" id="rfO">Registrar falta</button></div>', 'peq');
    $('#rfC').onclick = () => abrirConjunto(pat);
    $('#rfO').onclick = async ev => {
      const peca = $('#rfPeca').value.trim(), q = num($('#rfQtd').value);
      if (!peca || !(q > 0)) { toast('Informe a peça e a quantidade.', 'erro'); return; }
      const r = await conjGravar('conjFalta', { pat, conjunto: u.cod, itens: [{ peca, qtd: q }], data: $('#rfData').value, pessoa: $('#rfPes').value }, ev.target);
      if (r) { toast('Falta registrada em ' + pat + '.', 'ok'); await carregarConj(); renderAba(UI.aba); abrirConjunto(pat); }
    };
  }
  function reporPecas(pat, ids) {
    const fs = CONJ.faltas.filter(f => ids.includes(f.id));
    abrirModal('Repor peças · ' + pat, '<p><strong>' + esc(fs.map(f => f.peca + (f.qtd !== 1 ? ' ×' + qtd(f.qtd) : '')).join(', ')) + '</strong></p>' +
      '<p class="nota">Registre a peça comprada avulsa que completou o conjunto. Ela não passa pelo estoque.</p>' +
      '<div class="form-grade"><div class="campo"><label>Data <span class="obr">*</span></label><input type="date" id="rpData" max="' + C.hoje + '" value="' + C.hoje + '"></div>' +
      '<div class="campo"><label>Nota fiscal</label><input type="text" id="rpNf"></div>' +
      '<div class="campo largo"><label>Fornecedor</label><input type="text" id="rpForn"></div>' +
      '<div class="campo"><label>Valor total (R$)</label><input type="number" id="rpVal" min="0" step="0.01"></div>' +
      '<div class="campo largo"><label>Observação</label><input type="text" id="rpObs"></div></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="rpC">Voltar</button><button class="btn prim" type="button" id="rpO">Registrar reposição</button></div>', 'peq');
    $('#rpC').onclick = () => abrirConjunto(pat);
    $('#rpO').onclick = async ev => {
      if (!$('#rpData').value) { toast('Informe a data.', 'erro'); return; }
      const r = await conjGravar('conjRepor', { ids, data: $('#rpData').value, nf: $('#rpNf').value, fornecedor: $('#rpForn').value, valor: $('#rpVal').value, obs: $('#rpObs').value }, ev.target);
      if (r) { toast(r.repostas + ' peça(s) reposta(s) em ' + pat + '.', 'ok'); await carregarConj(); renderAba(UI.aba); abrirConjunto(pat); }
    };
  }

  // ------------------------------------------------------------------ FERRAMENTAS (patrimônio por unidade + empréstimo)
  const COND_RETORNO = ['Em bom estado', 'Avariada', 'Precisa de manutenção'];
  const bloqueioAtraso = () => { const v = C.cfg['Bloquear empréstimo com atraso']; return v == null || v === '' ? true : sim(v); };
  const atrasosDe = pessoa => C.emprestimos.filter(e => e.q > 1e-9 && e.atraso > 0 && String(e.pessoa).trim().toLowerCase() === String(pessoa || '').trim().toLowerCase());
  const seloUn = u => '<span class="selo ' + ({ 'Disponível': 'ok', 'Emprestada': 'maximo', 'Atrasada': 'zerado', 'Em manutenção': 'repor', 'Baixada': 'inativo' }[u.sit] || '') + '">' + esc(u.sit) + '</span>';

  // selo da calibração / inspeção periódica da unidade
  const seloInsp = u => !u.insp ? '<span class="nota">—</span>' :
    u.insp === 'sem' ? '<span class="selo zerado">Sem ' + esc(u.ctl.toLowerCase()) + ' registrada</span>' :
    u.insp === 'vencida' ? '<span class="selo zerado">Vencida desde ' + fmtD(u.proxInsp) + '</span>' :
    u.insp === 'vence' ? '<span class="selo repor">Vence em ' + u.diasInsp + ' dia(s) · ' + fmtD(u.proxInsp) + '</span>' :
    '<span class="selo ok">Válida até ' + fmtD(u.proxInsp) + '</span>';
  const inspBloq = u => u && (u.insp === 'vencida' || u.insp === 'sem');
  // empréstimos em aberto com a inspeção vencida: pedir a devolução
  const devolverInsp = () => C.emprestimos.filter(e => e.q > 1e-9 && e.pat && C.mapaUn[e.pat] && C.mapaUn[e.pat].insp === 'vencida');
  const comQuem = e => e.frente ? esc(e.frente) + '<br><span class="nota">resp. ' + esc(e.pessoa) + '</span>' : esc(e.pessoa);

  function renderFerramentas() {
    const A = ABA_EMP[abaEmp()], el = $('#aba-' + abaEmp()), doTipo = cod => tipoCod(cod) === A.tipo;
    const F = UI.ferr, ed = pode(A.perm);
    if (!F.vista) F.vista = 'abertos';
    const UT = C.unidades.filter(u => doTipo(u.cod));
    const U = UT.filter(u => u.sit !== 'Baixada');
    const ab = C.emprestimos.filter(e => e.q > 1e-9 && doTipo(e.cod));
    const atr = ab.filter(e => e.atraso > 0);
    const pessoasAtr = [...new Set(atr.map(e => e.pessoa))];
    const faltasT = CONJ.faltas.filter(f => C.mapaUn[f.pat] && doTipo(C.mapaUn[f.pat].cod));
    const nFaltas = new Set(faltasT.filter(f => !f.reposta_em).map(f => f.pat)).size;
    const nInsp = U.filter(u => u.insp && u.insp !== 'ok').length;
    const vistas = [['abertos', 'Empréstimos em aberto (' + ab.length + ')'], ['novo', 'Novo empréstimo', 1], ['unidades', 'Unidades / patrimônio (' + U.length + ')'], ['inspecoes', 'Inspeções' + (nInsp ? ' (' + nInsp + ')' : '')], ['faltas', 'Conjuntos incompletos (' + nFaltas + ')']].filter(v => !v[2] || ed);
    if (!vistas.some(v => v[0] === F.vista)) F.vista = 'abertos';
    let corpo = '';
    if (F.vista === 'abertos') {
      const b = norm(F.busca);
      const lista = ab.filter(e => !b || norm([e.doc, e.cod, e.pat, e.desc, e.pessoa, e.frente].join(' ')).includes(b));
      const t = tabela('empr', [
        { t: 'Foto', h: r => thumb(r.cod, r.pat) },
        { t: 'Patrimônio', k: r => r.pat || r.cod, h: r => '<strong>' + esc(r.pat || r.cod) + '</strong><br><span class="nota">' + esc(r.desc) + '</span>' + (r.pat && faltasAb(r.pat).length ? '<br><span class="selo repor">Incompleto</span> <span class="nota">falta: ' + esc(faltaTxt(r.pat)) + '</span>' : '') },
        { t: 'Documento', k: r => r.doc, h: r => esc(r.doc) },
        { t: 'Com', k: r => (r.frente || '') + r.pessoa, h: r => comQuem(r) + (r.dest ? '<br><span class="nota">' + esc(r.dest) + '</span>' : '') + (r.pat && C.mapaUn[r.pat] && C.mapaUn[r.pat].insp === 'vencida' ? '<br><span class="selo zerado">Devolver: ' + esc(C.mapaUn[r.pat].ctl.toLowerCase()) + ' vencida</span>' : '') },
        { t: 'Retirada', k: r => r.data, h: r => fmtD(r.data) },
        { t: 'Devolver até', k: r => r.prevista, h: r => fmtD(r.prevista) + (r.atraso ? ' <span class="selo zerado">' + r.atraso + ' dia(s) de atraso</span>' : '') },
        { t: 'Termo', k: r => r.aceite, h: r => /^A\d+$/.test(r.aceite) ? '<button class="btn peq" type="button" data-assin="' + esc(r.aceite) + '">assinado ✓</button>' : esc(r.aceite) },
        { t: '', h: r => (ed ? '<button class="btn peq prim" type="button" data-dev="' + esc(r.k) + '">Devolver</button> <button class="btn peq perigo" type="button" data-bx="' + esc(r.k) + '">Baixar</button>' : '') + (r.pat ? ' <button class="btn peq" type="button" data-chk="' + esc(r.pat) + '">Checklist</button>' : '') }
      ], lista, { ordem: { c: 5, d: 1 } });
      F._t = t;
      const dvi = devolverInsp();
      corpo = (dvi.length ? '<p class="msg erro" style="box-shadow:none">Solicitar a devolução (inspeção/calibração vencida): <strong>' + esc(dvi.map(e => e.pat + ' com ' + (e.frente ? e.frente + ' (resp. ' + e.pessoa + ')' : e.pessoa)).join(' · ')) + '</strong></p>' : '') +
        (pessoasAtr.length ? '<p class="msg erro" style="box-shadow:none">Com devolução atrasada: <strong>' + esc(pessoasAtr.join(', ')) + '</strong>' +
          (bloqueioAtraso() ? ' — bloqueado(s) para novo empréstimo até devolver' + (pode('liberarAtraso') ? ' (o administrador pode liberar com justificativa).' : '.') : '.') + '</p>' : '') +
        '<div class="filtros"><div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="fBusca" placeholder="Patrimônio, ' + A.item + ', pessoa, equipe, documento…" value="' + esc(F.busca || '') + '"></div>' +
        (verMod('movimentacoes') ? '<button class="btn" type="button" id="fHist">Histórico (F01–F03) em Movimentações</button>' : '') + '</div><div id="tEmpr">' + t.html + '</div>';
    } else if (F.vista === 'novo') {
      const N = F.novo = F.novo || { itens: [] };
      const prazo = num(C.cfg['Prazo padrão de empréstimo (dias)']) || 1;
      const disp = U.filter(u => u.sit === 'Disponível' && !N.itens.includes(u.pat));
      const avisos = N.pessoa ? atrasosDe(N.pessoa) : [];
      const paraEq = N.para === 'equipe';
      const vencAntes = N.itens.map(p => C.mapaUn[p]).filter(u => u && u.proxInsp && u.proxInsp < (N.prev || somaDias(C.hoje, prazo)));
      corpo = '<p class="nota">Saída de ' + A.item + ' por unidade (patrimônio). Ela sai do saldo disponível até a devolução (F02) ou a baixa por perda (F03). ' +
        (bloqueioAtraso() ? 'Quem está com devolução atrasada não retira outra (bloqueio ligado em Configurações).' : 'Bloqueio por atraso desligado em Configurações.') + '</p>' +
        '<div class="painel"><div class="form-grade">' +
        '<div class="campo"><label>Data <span class="obr">*</span></label><input type="date" id="nData" max="' + C.hoje + '" value="' + esc(N.data || C.hoje) + '"></div>' +
        '<div class="campo largo"><label>Entregar para</label><div class="seg-op" id="nPara"><button type="button" data-para="pessoa" class="' + (paraEq ? '' : 'on') + '">Pessoa</button><button type="button" data-para="equipe" class="' + (paraEq ? 'on' : '') + '">Equipe / frente</button></div></div>' +
        (paraEq ? '<div class="campo"><label>Equipe / frente <span class="obr">*</span></label><select id="nFrente"><option value="">Selecione…</option>' + C.frentes.filter(f => f.ativo).map(f => '<option' + (f.nome === N.frente ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select>' +
          (C.frentes.some(f => f.ativo) ? '' : '<span class="nota">Cadastre em Cadastros → Equipes / frentes</span>') + '</div>' : '') +
        '<div class="campo"><label>' + (paraEq ? 'Responsável (assina)' : 'Retirado por') + ' <span class="obr">*</span></label>' + selPessoas('nPessoa', N.pessoa) + '</div>' +
        '<div class="campo"><label>Centro de custo</label>' + selDestinos('nDest', N.dest) + '</div>' +
        '<div class="campo"><label>Devolver até <span class="obr">*</span></label><input type="date" id="nPrev" min="' + esc(N.data || C.hoje) + '" value="' + esc(N.prev || somaDias(C.hoje, prazo)) + '"></div>' +
        '<div class="campo largo"><label>Observação</label><input type="text" id="nObs" value="' + esc(N.obs || '') + '"></div></div>' +
        (vencAntes.length ? '<p class="msg aviso" style="box-shadow:none;max-width:none">A inspeção/calibração vence antes da devolução prevista: ' + esc(vencAntes.map(u => u.pat + ' (' + fmtD(u.proxInsp) + ')').join(', ')) + '. Combine a devolução até essa data.</p>' : '') +
        (avisos.length ? '<p class="msg erro" style="box-shadow:none">' + esc(N.pessoa) + ' está com devolução atrasada: ' + esc(avisos.map(e => (e.pat || e.cod) + ' (' + e.doc + ', ' + e.atraso + ' dia(s))').join(', ')) + '.' +
          (bloqueioAtraso() ? (pode('liberarAtraso') ? ' Para emprestar mesmo assim, você precisará justificar a liberação.' : ' Novo empréstimo bloqueado até a devolução.') : '') + '</p>' : '') +
        '<datalist id="dlUn">' + disp.map(u => '<option value="' + esc(u.pat + ' — ' + u.desc) + '">' + esc(u.local + (u.modelo ? ' · ' + u.modelo : '') + (faltasAb(u.pat).length ? ' · INCOMPLETO (falta: ' + faltaTxt(u.pat) + ')' : '') + (inspBloq(u) ? ' · BLOQUEADA: ' + u.ctl.toUpperCase() + (u.insp === 'sem' ? ' NÃO REGISTRADA' : ' VENCIDA') : '')) + '</option>').join('') + '</datalist>' +
        '<div class="itens-add2" style="margin-top:10px"><div class="campo mat"><label>' + esc(A.item.charAt(0).toUpperCase() + A.item.slice(1)) + ' (patrimônio) — ' + disp.length + ' disponível(is)</label><input type="text" id="nUn" list="dlUn" placeholder="Digite o patrimônio ou o nome (ex.: ' + A.ex + ')"></div>' +
        '<button class="btn" type="button" id="nAdd">Adicionar</button><button class="btn" type="button" id="nLimpa" title="Apaga o que foi digitado nesta linha">Limpar linha</button></div>' +
        '<div style="margin-top:10px">' + (N.itens.length ? '<div class="tab-wrap"><table><tbody>' + N.itens.map((p, k) => { const u = C.mapaUn[p]; return '<tr><td style="width:52px">' + thumb(u.cod, p) + '</td><td><strong>' + esc(p) + '</strong> ' + esc(u.desc) + (faltasAb(p).length ? '<br><span class="selo repor">Incompleto</span> <span class="nota">sai sem: ' + esc(faltaTxt(p)) + '</span>' : '') + (N.chk && N.chk[p] ? '<br><span class="selo ' + (N.chk[p].nok ? 'repor' : 'ok') + '">Checklist ' + (N.chk[p].nok ? 'com Não OK' : 'OK') + '</span>' : '') + '</td><td>' + esc(u.local) + '</td><td class="nota">' + esc([u.modelo, u.serie && 'série ' + u.serie].filter(Boolean).join(' · ')) + '</td><td><button class="btn peq perigo" type="button" data-nrm="' + k + '">Remover</button></td></tr>'; }).join('') + '</tbody></table></div>' : '<div class="vazio">Nenhum item adicionado.</div>') + '</div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="nLimpar">Limpar</button><button class="btn prim" type="button" id="nGravar">Registrar F01 · empréstimo</button></div></div>';
    } else if (F.vista === 'inspecoes') {
      const fi = F.fltInsp || 'pend', b = norm(F.buscaIn);
      const comCtl = U.filter(u => u.insp);
      const lista = comCtl.filter(u => (fi === 'todas' || (fi === 'pend' ? u.insp !== 'ok' : u.insp === fi)) && (!b || norm([u.pat, u.cod, u.desc, u.com, u.local, u.ctl].join(' ')).includes(b)));
      const t = tabela('insp', [
        { t: 'Situação', k: r => ({ sem: 0, vencida: 1, vence: 2, ok: 3 }[r.insp]) + (r.proxInsp || ''), h: r => seloInsp(r) },
        { t: 'Patrimônio', k: r => r.pat, h: r => '<strong>' + esc(r.pat) + '</strong><br><span class="nota">' + esc(r.desc) + '</span>' },
        { t: 'Tipo', k: r => r.ctl, h: r => esc(r.ctl) + '<br><span class="nota">a cada ' + qtd((C.mapa[r.cod] || {}).per || 0) + ' dias</span>' },
        { t: 'Última', k: r => r.ultInsp, h: r => r.ultInsp ? fmtD(r.ultInsp) + (r.cert ? '<br><span class="nota">cert. ' + esc(r.cert) + '</span>' : '') : '<span class="nota">—</span>' },
        { t: 'Vencimento', k: r => r.proxInsp || '0', h: r => r.proxInsp ? fmtD(r.proxInsp) : '<span class="nota">—</span>' },
        { t: 'Onde está', k: r => r.com || r.local, h: r => r.com ? esc(r.com) + '<br><span class="nota">' + esc(r.doc) + (r.insp === 'vencida' ? ' · <strong style="color:var(--red)">solicitar devolução</strong>' : '') + '</span>' : esc(r.local) },
        { t: '', h: r => (ed ? '<button class="btn peq prim" type="button" data-insp="' + esc(r.pat) + '">Registrar ' + esc(r.ctl.toLowerCase()) + '</button> ' : '') + (C.inspecoes.some(i => i.pat === r.pat) ? '<button class="btn peq" type="button" data-hinsp="' + esc(r.pat) + '">Histórico</button>' : '') }
      ], lista, { ordem: { c: 0, d: 1 } });
      F._t = t;
      corpo = '<p class="nota">Calibração, inspeção ou teste periódico das ferramentas e EPC. O controle e a periodicidade ficam no cadastro do material (WMS → Materiais). ' +
        'Unidade vencida ou sem registro fica bloqueada para empréstimo; aviso ' + C.alertaInsp + ' dias antes de vencer (Administração → Configurações).</p>' +
        '<div class="filtros"><div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="inBusca" placeholder="Patrimônio, item, equipe, local…" value="' + esc(F.buscaIn || '') + '"></div>' +
        '<div class="campo"><label>Mostrar</label><select id="inSit">' + [['pend', 'Vencidas, a vencer e sem registro'], ['vencida', 'Vencidas'], ['vence', 'A vencer'], ['sem', 'Sem registro'], ['ok', 'Em dia'], ['todas', 'Todas']].map(x => '<option value="' + x[0] + '"' + (x[0] === fi ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div></div>' +
        (comCtl.length ? '<div id="tInsp">' + t.html + '</div>' : '<div class="vazio">Nenhum material com controle periódico. Configure em WMS → Materiais → editar a ferramenta ou o EPC → Controle periódico.</div>');
    } else if (F.vista === 'faltas') {
      const fl = F.fltSit || 'abertas', b = norm(F.buscaFl);
      const lista = faltasT.filter(f => (fl === 'todas' || (fl === 'abertas' ? !f.reposta_em : f.reposta_em)) && (!b || norm([f.pat, f.peca, f.pessoa, f.doc, (C.mapaUn[f.pat] || {}).desc].join(' ')).includes(b)));
      const t = tabela('faltas', [
        { t: 'Foto', h: r => thumb(r.conjunto || (C.mapaUn[r.pat] || {}).cod, r.pat) },
        { t: 'Patrimônio', k: r => r.pat, h: r => '<strong>' + esc(r.pat) + '</strong><br><span class="nota">' + esc((C.mapaUn[r.pat] || {}).desc || '') + '</span>' },
        { t: 'Peça', k: r => r.peca, h: r => esc(r.peca) + (r.qtd !== 1 ? ' ×' + qtd(r.qtd) : '') },
        { t: 'Faltou em', k: r => r.data, h: r => fmtD(r.data) + (r.doc ? '<br><span class="nota">' + esc(r.doc) + '</span>' : '') },
        { t: 'Com quem estava', k: r => r.pessoa, h: r => esc(r.pessoa || '—') },
        { t: 'Situação', k: r => r.reposta_em || '', h: r => r.reposta_em ? '<span class="selo ok">Reposta</span><br><span class="nota">' + esc([fmtD(r.reposta_em), r.rep_nf && 'NF ' + r.rep_nf, r.rep_valor ? brl(r.rep_valor) : ''].filter(Boolean).join(' · ')) + '</span>' : '<span class="selo repor">Faltando</span>' }
      ], lista, { ordem: { c: 3, d: -1 }, clique: r => abrirConjunto(r.pat) });
      F._t = t;
      corpo = '<p class="nota">Peças que faltaram nos conjuntos (na devolução ou em conferência). Clique numa linha para ver o conjunto, registrar falta ou repor.</p>' +
        '<div class="filtros"><div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="flBusca" placeholder="Patrimônio, peça, pessoa, documento…" value="' + esc(F.buscaFl || '') + '"></div>' +
        '<div class="campo"><label>Mostrar</label><select id="flSit">' + [['abertas', 'Faltando'], ['repostas', 'Repostas'], ['todas', 'Todas']].map(x => '<option value="' + x[0] + '"' + (x[0] === fl ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div></div>' +
        '<div id="tFlt">' + t.html + '</div>';
    } else {
      const b = norm(F.buscaUn), fs = F.sitUn || '';
      const lista = UT.filter(u => (!fs ? u.sit !== 'Baixada' : u.sit === fs) && (!b || norm([u.pat, u.cod, u.desc, u.modelo, u.serie, u.local, u.com].join(' ')).includes(b)));
      const t = tabela('unid', [
        { t: 'Foto', h: r => thumb(r.cod, r.pat) },
        { t: 'Patrimônio', k: r => r.pat, h: r => '<strong>' + esc(r.pat) + '</strong>' + (compConj(r.cod).length ? '<br><span class="nota">conjunto · ' + compConj(r.cod).length + ' itens</span>' : '') },
        { t: A.item.charAt(0).toUpperCase() + A.item.slice(1), k: r => r.desc, h: r => esc(r.desc) + (r.modelo || r.serie ? '<br><span class="nota">' + esc([r.modelo, r.serie && 'série ' + r.serie].filter(Boolean).join(' · ')) + '</span>' : '') },
        { t: 'Situação', k: r => r.sit, h: r => seloUn(r) + (r.sit === 'Em manutenção' || r.sit === 'Baixada' ? '<br><span class="nota">' + esc(r.motivo) + '</span>' : '') +
          (faltasAb(r.pat).length ? '<br><span class="selo repor">Incompleto</span><br><span class="nota">falta: ' + esc(faltaTxt(r.pat)) + '</span>' : '') },
        { t: 'Calibração / inspeção', k: r => r.insp ? ({ sem: 0, vencida: 1, vence: 2, ok: 3 }[r.insp] + (r.proxInsp || '')) : '9', h: r => seloInsp(r) + (r.insp && r.insp !== 'sem' ? '<br><span class="nota">' + esc(r.ctl + (r.cert ? ' · cert. ' + r.cert : '')) + '</span>' : '') },
        { t: 'Onde está', k: r => r.com || r.local, h: r => r.com ? esc(r.com) + '<br><span class="nota">' + esc(r.doc) + ' · até ' + fmtD(r.prevista) + '</span>' : esc(r.local) },
        { t: '', h: r => (ed && r.ctl && r.sit !== 'Baixada' ? '<button class="btn peq" type="button" data-insp="' + esc(r.pat) + '">Registrar ' + esc(r.ctl.toLowerCase()) + '</button> ' : '') + (r.ctl && C.inspecoes.some(i => i.pat === r.pat) ? '<button class="btn peq" type="button" data-hinsp="' + esc(r.pat) + '">Histórico</button> ' : '') + (C.chkResp.some(x => x.pat === r.pat) ? '<button class="btn peq" type="button" data-hchk="' + esc(r.pat) + '">Checklists</button> ' : '') + (ed && r.sit !== 'Baixada' ? (r.sit === 'Em manutenção' ? '<button class="btn peq prim" type="button" data-lib="' + esc(r.pat) + '">Liberar</button> ' : '') +
          (r.sit === 'Disponível' ? '<button class="btn peq" type="button" data-man="' + esc(r.pat) + '">Manutenção</button> <button class="btn peq perigo" type="button" data-bxu="' + esc(r.pat) + '">Baixar</button> ' : '') +
          '<button class="btn peq" type="button" data-edu="' + esc(r.pat) + '">Editar</button>' : '') +
          ' <button class="btn peq" type="button" data-pc="' + esc(r.pat) + '">' + (compConj(r.cod).length || faltasAb(r.pat).length ? 'Peças / checklist' : 'Checklist') + '</button>' }
      ], lista, { ordem: { c: 1, d: 1 } });
      F._t = t;
      const ferMats = C.mats.filter(m => m.ativo && tipoFam(m.fam) === A.tipo);
      const conf = ferMats.map(m => { const n = C.unidades.filter(u => u.cod === m.cod && u.sit !== 'Baixada').length; const emp = ab.filter(e => e.cod === m.cod).reduce((s, e) => s + e.q, 0); return { m, n, total: Math.round(m.saldo + emp) }; }).filter(x => x.n > 0 && x.n !== x.total);
      corpo = (ed ? '<details class="painel"' + (F.abrirCad ? ' open' : '') + '><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">Cadastrar unidades (gera os códigos de patrimônio)</summary><div class="form-grade" style="margin-top:12px">' +
          '<div class="campo largo"><label>' + esc(A.item.charAt(0).toUpperCase() + A.item.slice(1)) + ' (material) <span class="obr">*</span></label><select id="uMat"><option value="">Selecione…</option>' + ferMats.map(m => '<option value="' + esc(m.cod) + '">' + esc(m.cod + ' — ' + m.desc + ' · saldo ' + qtd(m.saldo)) + '</option>').join('') + '</select></div>' +
          '<div class="campo"><label>Quantidade de unidades <span class="obr">*</span></label><input type="number" id="uQ" min="1" max="200" step="1" value="1"></div>' +
          '<div class="campo"><label>Local</label>' + selLocal('uLoc', '', { soAtivos: true }) + '</div>' +
          '<div class="campo"><label>Marca / modelo</label><input type="text" id="uMod"></div>' +
          '<div class="campo"><label>Nº de série <span class="nota">(se for 1 unidade)</span></label><input type="text" id="uSer"></div>' +
          '<div class="campo largo"><label>Observação</label><input type="text" id="uObs"></div>' +
          '<label class="check"><input type="checkbox" id="uEnt"> Dar entrada no estoque (E02) destas unidades</label>' +
          '<div class="campo"><label>Valor unitário (R$) <span class="nota">(com entrada)</span></label><input type="number" id="uVu" min="0" step="0.01"></div></div>' +
          '<p class="nota">Sem "dar entrada", as unidades precisam caber no saldo que já existe (ex.: entrou por NF). O patrimônio é o código do material + P + número: FEM-001-P01, FEM-001-P02…</p>' +
          '<div class="rodape-form"><button class="btn prim" type="button" id="uGerar">Gerar patrimônios</button></div></details>' : '') +
        (ferMats.filter(m => ehEmprestimo(m.fam) && !CONJ.fotos['M:' + m.cod]).length ? '<p class="msg aviso" style="box-shadow:none;max-width:none">Sem foto (' + ferMats.filter(m => ehEmprestimo(m.fam) && !CONJ.fotos['M:' + m.cod]).length + '): ' +
          esc(ferMats.filter(m => ehEmprestimo(m.fam) && !CONJ.fotos['M:' + m.cod]).map(m => m.cod).join(', ')) + '. Cadastre em WMS → Materiais → editar o item.</p>' : '') +
        (conf.length ? '<p class="msg erro" style="box-shadow:none">Conferir: ' + conf.map(x => esc(x.m.cod) + ' tem ' + x.n + ' unidade(s) cadastrada(s) para ' + x.total + ' no estoque/emprestadas').join(' · ') + '.</p>' : '') +
        '<div class="filtros"><div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="uBusca" placeholder="Patrimônio, ' + A.item + ', modelo, série, local, pessoa…" value="' + esc(F.buscaUn || '') + '"></div>' +
        '<div class="campo"><label>Situação</label><select id="uSit"><option value="">Ativas</option>' + ['Disponível', 'Emprestada', 'Atrasada', 'Em manutenção', 'Baixada'].map(s => '<option' + (s === fs ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
        '<button class="btn" type="button" id="uEtiq">Imprimir etiquetas (' + lista.length + ')</button></div><div id="tUnid">' + t.html + '</div>';
    }
    const n = s => UT.filter(u => u.sit === s).length;
    el.innerHTML = '<h2 class="secao">' + esc(A.titulo) + '</h2>' +
      '<div class="kpis" style="margin-top:0">' +
      kpi('Unidades ativas', String(U.length), UT.length - U.length ? (UT.length - U.length) + ' baixada(s)' : 'por patrimônio') +
      kpi('Disponíveis', String(n('Disponível')), 'para emprestar') +
      kpi('Emprestadas', String(n('Emprestada') + n('Atrasada')), ab.length + ' em aberto') +
      kpi('Atrasadas', String(atr.length), pessoasAtr.length ? pessoasAtr.length + ' pessoa(s)' : 'nenhuma', atr.length ? 'alerta' : '') +
      kpi('Em manutenção', String(n('Em manutenção')), 'bloqueadas até liberar', n('Em manutenção') ? 'aviso' : '') +
      (U.some(u => u.insp) ? kpi('Inspeção vencida', String(U.filter(u => inspBloq(u)).length), U.filter(u => u.insp === 'vence').length + ' a vencer em ' + C.alertaInsp + ' dias', U.some(u => inspBloq(u)) ? 'alerta' : U.some(u => u.insp === 'vence') ? 'aviso' : '') : '') +
      '</div><div class="sub-abas">' + vistas.map(v => '<button type="button" data-fv="' + v[0] + '" class="' + (v[0] === F.vista ? 'ativa' : '') + '">' + esc(v[1]) + '</button>').join('') + '</div>' + corpo;
    $$('[data-fv]', el).forEach(b => b.onclick = () => { guardaNovo(); F.vista = b.dataset.fv; renderFerramentas(); });
    if (F._t && $('#tEmpr')) ligarTabela($('#tEmpr'), F._t);
    if (F._t && $('#tUnid')) ligarTabela($('#tUnid'), F._t);
    if (F._t && $('#tFlt')) ligarTabela($('#tFlt'), F._t);
    if (F._t && $('#tInsp')) ligarTabela($('#tInsp'), F._t);
    if ($('#inSit')) $('#inSit').onchange = e => { F.fltInsp = e.target.value; renderFerramentas(); };
    if ($('#flSit')) $('#flSit').onchange = e => { F.fltSit = e.target.value; renderFerramentas(); };
    ligarFotos(el);
    $$('[data-pc]', el).forEach(b => b.onclick = () => abrirConjunto(b.dataset.pc));
    $$('[data-chk]', el).forEach(b => b.onclick = () => imprimirChecklist(b.dataset.chk));
    const busca = (id, campo) => { const x = $('#' + id); if (!x) return; x.oninput = () => { F[campo] = x.value; const pos = x.selectionStart; renderFerramentas(); const nb = $('#' + id); nb.focus(); nb.setSelectionRange(pos, pos); }; };
    busca('fBusca', 'busca'); busca('uBusca', 'buscaUn'); busca('flBusca', 'buscaFl'); busca('inBusca', 'buscaIn');
    if ($('#uSit')) $('#uSit').onchange = e => { F.sitUn = e.target.value; renderFerramentas(); };
    if ($('#fHist')) $('#fHist').onclick = () => { UI.mov = Object.assign(UI.mov, { tipo: 'F', busca: '', preset: 'tudo' }); irPara('movimentacoes'); };
    if ($('#uEtiq')) $('#uEtiq').onclick = () => imprimirEtiquetas(F._t.todas);
    $$('[data-assin]', el).forEach(bt => bt.onclick = () => verAssinatura(bt.dataset.assin));
    ligarNovoEmprestimo();
    ligarUnidades();
    ligarDevolucao(el);
  }

  function guardaNovo() {
    const N = UI.ferr.novo; if (!N || !$('#nData')) return;
    N.data = $('#nData').value; N.pessoa = $('#nPessoa').value; N.frente = $('#nFrente') ? $('#nFrente').value : ''; N.dest = $('#nDest').value; N.prev = $('#nPrev').value; N.obs = $('#nObs').value;
  }
  function ligarNovoEmprestimo() {
    if (!$('#nGravar')) return;
    const N = UI.ferr.novo, A = ABA_EMP[abaEmp()], doTipo = cod => tipoCod(cod) === A.tipo;
    N.chk = N.chk || {};
    $('#nPessoa').onchange = () => { guardaNovo(); renderFerramentas(); };
    $$('[data-para]').forEach(b => b.onclick = () => { guardaNovo(); N.para = b.dataset.para; renderFerramentas(); });
    $('#nData').onchange = () => { $('#nPrev').min = $('#nData').value; if ($('#nPrev').value < $('#nData').value) $('#nPrev').value = $('#nData').value; };
    const add = () => {
      const p = String($('#nUn').value || '').split(' — ')[0].trim().toUpperCase();
      const u = C.mapaUn[p];
      if (!u || !doTipo(u.cod)) { toast('Escolha ' + (A.tipo === 'EPC' ? 'um EPC' : A.tipo === 'Ferramenta' ? 'uma ferramenta' : 'um equipamento') + ' da lista (patrimônio).', 'erro'); return; }
      if (u.sit !== 'Disponível') { toast(p + ' está ' + u.sit.toLowerCase() + '.', 'erro'); return; }
      if (inspBloq(u)) { toast(p + ' bloqueada: ' + u.ctl.toLowerCase() + (u.insp === 'sem' ? ' não registrada' : ' vencida desde ' + fmtD(u.proxInsp)) + '. Registre a ' + u.ctl.toLowerCase() + ' antes de emprestar.', 'erro'); return; }
      guardaNovo();
      const incluir = () => { N.itens.push(p); renderFerramentas(); $('#nUn').focus();
        if (faltasAb(p).length) toast(p + ' está incompleto (falta: ' + faltaTxt(p) + '). Vai registrado assim no empréstimo.', 'aviso'); };
      // checklist digital de entrega: responde antes de entrar na lista
      const mod = modeloChk(u.cod);
      if (mod && mod.usarEm !== 'Só devolução') formChecklist(u, mod, 'Entrega', null, r => { if (r) N.chk[p] = r; else delete N.chk[p]; incluir(); });
      else incluir();
    };
    $('#nAdd').onclick = add; $('#nUn').onkeydown = e => { if (e.key === 'Enter') add(); };
    $('#nLimpa').onclick = () => { $('#nUn').value = ''; $('#nUn').focus(); };
    $$('[data-nrm]').forEach(b => b.onclick = () => { guardaNovo(); delete N.chk[N.itens[+b.dataset.nrm]]; N.itens.splice(+b.dataset.nrm, 1); renderFerramentas(); });
    $('#nLimpar').onclick = () => { UI.ferr.novo = { itens: [] }; renderFerramentas(); };
    $('#nGravar').onclick = async e => {
      guardaNovo();
      const paraEq = N.para === 'equipe';
      if (paraEq && !N.frente) { toast('Escolha a equipe / frente.', 'erro'); return; }
      if (!N.data || !N.pessoa || !N.prev || !N.itens.length) { toast('Preencha data, ' + (paraEq ? 'responsável' : 'quem retira') + ', devolver até e pelo menos um item.', 'erro'); return; }
      const inc = N.itens.filter(p => faltasAb(p).length).map(p => p + ' sem ' + faltaTxt(p));
      const dados = { mov: 'F01', tipo: 'Empréstimo', data: N.data, pessoa: N.pessoa, frente: paraEq ? N.frente : '', destino: N.dest || '', prevista: N.prev, observacao: [N.obs || '', inc.length ? 'Saiu incompleto: ' + inc.join('; ') : ''].filter(Boolean).join(' · '),
        itens: N.itens.map(p => ({ codigo: C.mapaUn[p].cod, patrimonio: p, quantidade: 1, local: C.mapaUn[p].local })) };
      const semChk = N.itens.filter(p => { const m = modeloChk(C.mapaUn[p].cod); return m && m.obrig && m.usarEm !== 'Só devolução' && !N.chk[p]; });
      if (semChk.length) { toast('Responda o checklist de entrega de ' + semChk.join(', ') + ' (remova e adicione de novo).', 'erro'); return; }
      const chkEnv = {}; N.itens.forEach(p => { if (N.chk[p]) chkEnv[p] = { respostas: N.chk[p].respostas }; });
      if (Object.keys(chkEnv).length) dados.checklists = chkEnv;
      const atr = atrasosDe(N.pessoa);
      if (atr.length && bloqueioAtraso()) {
        if (!pode('liberarAtraso')) { toast(N.pessoa + ' está com devolução atrasada. Novo empréstimo bloqueado até devolver (ou liberação do administrador).', 'erro'); return; }
        const just = await new Promise(res => {
          abrirModal('Liberar empréstimo com atraso', '<p><strong>' + esc(N.pessoa) + '</strong> está com: ' + esc(atr.map(x => (x.pat || x.cod) + ' (' + x.doc + ', ' + x.atraso + ' dia(s) de atraso)').join(', ')) + '.</p>' +
            '<div class="campo"><label>Justificativa da liberação <span class="obr">*</span></label><textarea id="ljJust"></textarea></div><p class="nota">Fica registrada no empréstimo, com o seu nome.</p>' +
            '<div class="rodape-form"><button class="btn" type="button" id="ljCanc">Cancelar</button><button class="btn prim" type="button" id="ljOk">Liberar e continuar</button></div>', 'peq');
          $('#ljCanc').onclick = () => { fecharModal(); res(null); };
          $('#ljOk').onclick = () => { const v = $('#ljJust').value.trim(); if (!v) { toast('Informe a justificativa.', 'erro'); return; } fecharModal(); res(v); };
        });
        if (!just) return;
        dados.liberarAtraso = true; dados.justificativaLiberacao = just;
      }
      if (sim(C.cfg['Assinatura no empréstimo de ferramentas'] == null ? 'Sim' : C.cfg['Assinatura no empréstimo de ferramentas'])) {
        const ass = await coletarAssinatura(N.pessoa, dados.itens, N.data, '', textoTermo(N.pessoa, dados.itens, N.data, N.prev, dados.frente));
        if (!ass) return;
        dados.assinatura = ass.imagem; dados.declaracao = ass.declaracao; dados.dispositivo = navigator.userAgent;
      }
      const r = await gravar('movimentar', dados, e.target, r => 'Empréstimo ' + r.documento + ' registrado: ' + dados.itens.map(i => i.patrimonio).join(', ') + '.');
      if (r) await enviarFotosChk(r, N.chk);
      if (r) { UI.ferr.novo = { itens: [], data: N.data, para: N.para }; UI.ferr.vista = 'abertos'; if (ABA_EMP[UI.aba]) renderFerramentas(); }
    };
  }
  // ------------------------------------------------------------------ CHECKLIST DIGITAL DO EMPRÉSTIMO
  const CHK_TIPOS = { ok: 'OK / Não OK', okna: 'OK / Não OK / N.A.', foto: 'Foto' };
  const CHK_SE = { bloqueia: 'Bloqueia a entrega', obs: 'Exige observação', registra: 'Só registra' };
  const chkLigado = () => sim(C.cfg['Checklist digital no empréstimo'] == null || C.cfg['Checklist digital no empréstimo'] === '' ? 'Sim' : C.cfg['Checklist digital no empréstimo']);
  /** modelo que vale para o material: o do material, senão o padrão da família ("Não usa" desliga) */
  function modeloChk(cod) {
    if (!chkLigado()) return null;
    const m = C.mapa[cod]; if (!m) return null;
    let nome = m.chk;
    if (nome === 'Não usa') return null;
    if (!nome) nome = (C.familias.find(f => f.nome === m.fam) || {}).chkPadrao || '';
    const mod = nome && C.chkModelos.find(x => x.nome === nome && x.ativo);
    return mod && mod.perguntas.length ? mod : null;
  }
  /** formulário do checklist (entrega ou devolução); ent = respostas da entrega, para comparar na devolução */
  function htmlChecklist(mod, momento, ent, st) {
    return '<div class="chk-dig"><h4>Checklist de ' + momento.toLowerCase() + ' · ' + esc(mod.nome) + (mod.obrig ? '' : ' <span class="nota">(opcional)</span>') + '</h4><table><thead><tr><th>Pergunta</th>' +
      (ent ? '<th>Entrega</th>' : '') + '<th>' + momento + '</th></tr></thead><tbody>' +
      mod.perguntas.map((q, i) => {
        const a = st.r[i] || {}, e = ent && ent.resp[i];
        const ops = q.tipo === 'okna' ? ['OK', 'Não OK', 'N.A.'] : ['OK', 'Não OK'];
        const resp = q.tipo === 'foto' ? '<button class="btn peq" type="button" data-ckfoto="' + i + '">' + (st.fotos[i] ? '📷 Trocar foto' : '📷 Tirar foto') + '</button>' + (st.fotos[i] ? ' <img src="' + st.fotos[i].mini + '" alt="" style="height:34px;vertical-align:middle">' : '') :
          '<div class="seg-op ck">' + ops.map(o => '<button type="button" data-ck="' + i + '" data-v="' + o + '" class="' + (a.r === o ? 'on ' + (o === 'OK' ? 'v-ok' : o === 'Não OK' ? 'v-nok' : 'v-na') : '') + '">' + o + '</button>').join('') + '</div>' +
          (a.r === 'Não OK' && q.se !== 'bloqueia' || (a.r === 'Não OK' && momento === 'Devolução') ? '<input type="text" data-ckobs="' + i + '" value="' + esc(a.obs || '') + '" placeholder="Observação' + (q.se === 'obs' ? ' (obrigatória)' : '') + '" style="margin-top:4px;width:100%">' : '') +
          (a.r === 'Não OK' && q.se === 'bloqueia' && momento === 'Entrega' ? '<span class="nota" style="color:var(--red)">Bloqueia a entrega</span>' : '');
        const piorou = ent && e && e.r === 'OK' && a.r === 'Não OK';
        return '<tr' + (piorou ? ' class="ck-piorou"' : '') + '><td>' + esc(q.t) + (piorou ? '<br><span class="selo zerado">Piorou desde a entrega</span>' : '') + '</td>' +
          (ent ? '<td>' + (e ? (e.r === 'Foto' ? '📷' : '<span class="ck-v ' + (e.r === 'OK' ? 'v-ok' : e.r === 'Não OK' ? 'v-nok' : 'v-na') + '">' + esc(e.r || '—') + '</span>') + (e.obs ? '<br><span class="nota">' + esc(e.obs) + '</span>' : '') : '—') + '</td>' : '') +
          '<td>' + resp + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function ligarChecklist(box, mod, momento, ent, st, aoMudar) {
    const redes = () => { box.innerHTML = htmlChecklist(mod, momento, ent, st); ligarChecklist(box, mod, momento, ent, st, aoMudar); if (aoMudar) aoMudar(); };
    $$('[data-ck]', box).forEach(b => b.onclick = () => { const i = +b.dataset.ck; st.r[i] = Object.assign({}, st.r[i], { r: b.dataset.v }); redes(); });
    $$('[data-ckobs]', box).forEach(x => x.oninput = () => { const i = +x.dataset.ckobs; st.r[i] = Object.assign({}, st.r[i], { obs: x.value }); });
    $$('[data-ckfoto]', box).forEach(b => b.onclick = async () => { const f = await escolherFoto(); if (!f) return; const i = +b.dataset.ckfoto; st.fotos[i] = f; st.r[i] = { r: 'Foto' }; redes(); });
  }
  /** confere e monta as respostas; null = falta algo (já avisou) */
  function coletarChecklist(mod, momento, st, pat) {
    const out = []; let nok = false;
    for (let i = 0; i < mod.perguntas.length; i++) {
      const q = mod.perguntas[i], a = st.r[i] || {};
      if (q.tipo === 'foto') { out.push({ r: st.fotos[i] ? 'Foto' : '' }); continue; }
      if (!a.r) { toast(pat + ': responda "' + q.t + '".', 'erro'); return null; }
      if (a.r === 'Não OK') {
        nok = true;
        if (momento === 'Entrega' && q.se === 'bloqueia') { toast(pat + ': "' + q.t + '" está Não OK — o item não pode ser entregue.', 'erro'); return null; }
        if (q.se === 'obs' && !String(a.obs || '').trim()) { toast(pat + ': explique o Não OK em "' + q.t + '".', 'erro'); return null; }
      }
      out.push({ r: a.r, obs: String(a.obs || '').trim() });
    }
    return { respostas: out, fotos: st.fotos, nok };
  }
  /** checklist de entrega em janela: devolve as respostas (ou null se pulou um opcional) */
  function formChecklist(u, mod, momento, ent, pronto) {
    const st = { r: [], fotos: {} };
    abrirModal('Checklist de ' + momento.toLowerCase() + ' · ' + u.pat, '<p><strong>' + esc(u.pat) + '</strong> ' + esc(u.desc) + '</p><div id="ckBox"></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="ckCanc">Cancelar</button>' + (mod.obrig ? '' : '<button class="btn" type="button" id="ckPular">Pular (opcional)</button>') +
      '<button class="btn prim" type="button" id="ckOk">Confirmar e incluir</button></div>');
    const box = $('#ckBox'); box.innerHTML = htmlChecklist(mod, momento, ent, st); ligarChecklist(box, mod, momento, ent, st);
    $('#ckCanc').onclick = fecharModal;
    if ($('#ckPular')) $('#ckPular').onclick = () => { fecharModal(); pronto(null); };
    $('#ckOk').onclick = () => { const r = coletarChecklist(mod, momento, st, u.pat); if (!r) return; fecharModal(); pronto(r); };
  }
  /** fotos das respostas: depois de gravar, cada uma com a chave C:<id do checklist>-<pergunta> */
  async function enviarFotosChk(r, porPat) {
    const lista = (r && r.checklists) || [];
    let falhou = 0;
    for (const x of lista) {
      const st = porPat[x.patrimonio]; if (!st || !st.fotos) continue;
      for (const i of Object.keys(st.fotos)) {
        const f = st.fotos[i]; const rf = await enviar('conjSalvarFoto', { chave: 'C:' + x.id + '-' + i, foto: f.foto, mini: f.mini });
        if (!rf.ok) falhou++;
      }
    }
    if (falhou) toast(falhou + ' foto(s) do checklist não foram salvas.', 'erro'); else if (lista.length) await carregarConj();
  }
  const chkUltima = (pat, momento) => C.chkResp.filter(x => x.pat === pat && (!momento || x.momento === momento)).sort((a, b) => String(b.id).localeCompare(String(a.id)))[0] || null;
  function historicoChecklist(pat) {
    const u = C.mapaUn[pat], L = C.chkResp.filter(x => x.pat === pat).sort((a, b) => String(b.id).localeCompare(String(a.id)));
    abrirModal('Checklists · ' + pat, '<p><strong>' + esc(pat) + '</strong> ' + esc(u ? u.desc : '') + '</p>' + (L.length ? L.map(x =>
      '<div class="painel" style="padding:10px 12px;margin-bottom:8px"><strong>' + esc(x.momento) + '</strong> · ' + esc(x.doc) + ' · ' + esc(String(x.em).slice(0, 16).replace('T', ' ').split(' ')[0].split('-').reverse().join('/')) + ' · ' + esc(x.por) +
      ' · <span class="selo ' + (x.res === 'OK' ? 'ok' : 'repor') + '">' + esc(x.res) + '</span> <span class="nota">' + esc(x.modelo) + '</span><ul style="margin:6px 0 0;padding-left:18px">' +
      x.resp.map((a, i) => '<li>' + esc(a.p) + ': <strong>' + esc(a.r || '—') + '</strong>' + (a.obs ? ' <span class="nota">' + esc(a.obs) + '</span>' : '') +
        (CONJ.fotos['C:' + x.id + '-' + i] ? ' <button class="btn peq" type="button" data-ckvf="' + esc('C:' + x.id + '-' + i) + '">Ver foto</button>' : '') + '</li>').join('') + '</ul></div>').join('') : '<div class="vazio">Nenhum checklist respondido.</div>'));
    $$('[data-ckvf]').forEach(b => b.onclick = () => verFoto(b.dataset.ckvf, 'Checklist · ' + pat));
  }

  // ------------------------------------------------------------------ QUÍMICOS E FDS (Segurança)
  function renderQuimicos() {
    const el = $('#aba-quimicos'), Q = UI.quim = UI.quim || { busca: '', sit: '' }, ed = pode('quimicos');
    // fornecedores conhecidos (entradas e FDS): sugestão ao cadastrar, para o nome bater com o da entrada
    const forns = [...new Set(C.movs.map(m => String(m.forn || '').trim()).concat(C.fds.map(f => f.forn)).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const qs = C.mats.filter(m => m.quimico);
    const situ = m => { const n = fdsDe(m.cod).length; return !n ? (m.fdsObrig ? 'falta' : 'sem') : 'ok'; };
    const b = norm(Q.busca);
    const lista = qs.filter(m => (!Q.sit || situ(m) === Q.sit) && (!b || norm([m.cod, m.desc, m.fam].concat(fdsDe(m.cod).map(f => f.forn)).join(' ')).includes(b)));
    const recebidos = cod => [...new Set(C.movs.filter(x => x.cod === cod && x.tipo === 'Entrada' && x.fds).map(x => x.fds))];
    el.innerHTML = '<h2 class="secao">Químicos e FDS</h2>' +
      '<div class="kpis">' + kpi('Produtos químicos', String(qs.length), 'materiais marcados') + kpi('Com FDS', String(qs.filter(m => situ(m) === 'ok').length), 'pelo menos uma ativa') +
      kpi('Sem FDS (obrigatória)', String(qs.filter(m => situ(m) === 'falta').length), 'entrada e saída bloqueadas', qs.some(m => situ(m) === 'falta') ? 'alerta' : '') + '</div>' +
      '<p class="nota">Cada fornecedor / fabricante tem a sua FDS (PDF ou foto, até 10 MB). A etiqueta do material traz um 2º QR que abre a lista das FDS no celular, sem login. ' +
      'Com FDS obrigatória, a entrada (E01/E02) exige escolher de qual fornecedor é a FDS e a saída (S01) fica bloqueada enquanto não houver nenhuma.</p>' +
      (ed ? '<div class="painel"><div class="itens-add2"><div class="campo mat"><label>Marcar material como produto químico</label><input type="text" id="qMat" list="dlQMat" placeholder="Digite código ou descrição">' +
        '<datalist id="dlQMat">' + C.mats.filter(m => m.ativo && !m.quimico).map(m => '<option value="' + esc(m.cod + ' — ' + m.desc) + '"></option>').join('') + '</datalist></div>' +
        '<label class="check" style="min-height:auto"><input type="checkbox" id="qObr" checked> FDS obrigatória</label><button class="btn prim" type="button" id="qAdd">Marcar</button></div></div>' : '') +
      '<div class="filtros"><div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="qBusca" value="' + esc(Q.busca) + '" placeholder="Código, produto, fornecedor…"></div>' +
      '<div class="campo"><label>Situação</label><select id="qSit">' + [['', 'Todos'], ['falta', 'Sem FDS (obrigatória)'], ['sem', 'Sem FDS (não obrigatória)'], ['ok', 'Com FDS']].map(x => '<option value="' + x[0] + '"' + (x[0] === Q.sit ? ' selected' : '') + '>' + x[1] + '</option>').join('') + '</select></div></div>' +
      (lista.length ? lista.map(m => {
        const fs = fdsDe(m.cod), hist = C.fds.filter(f => f.cod === m.cod && !f.ativo), rec = recebidos(m.cod);
        const semFdsRec = rec.filter(r => !fs.some(f => f.forn.toLowerCase() === r.toLowerCase()));
        return '<div class="painel quim"><div class="linha-acoes" style="margin:0"><div><strong>' + esc(m.cod) + '</strong> ' + esc(m.desc) + ' <span class="nota">· ' + esc(m.fam) + '</span><br>' +
          (situ(m) === 'falta' ? '<span class="selo zerado">Sem FDS · obrigatória</span>' : situ(m) === 'sem' ? '<span class="selo repor">Sem FDS</span>' : '<span class="selo ok">' + fs.length + ' FDS ativa(s)</span>') +
          (m.fdsObrig ? ' <span class="nota">FDS obrigatória</span>' : ' <span class="nota">FDS não obrigatória</span>') +
          (semFdsRec.length ? ' <span class="selo repor">Recebido de ' + esc(semFdsRec.join(', ')) + ' sem FDS ativa</span>' : '') + '</div>' +
          '<div>' + (urlFds(m.cod) ? '<a class="btn peq" href="' + esc(urlFds(m.cod)) + '" target="_blank" rel="noopener">Página do QR</a> ' : '') +
          '<button class="btn peq" type="button" data-qetq="' + esc(m.cod) + '">Etiqueta</button> ' +
          (ed ? '<button class="btn peq" type="button" data-qobr="' + esc(m.cod) + '">' + (m.fdsObrig ? 'Tornar não obrigatória' : 'Tornar obrigatória') + '</button> <button class="btn peq perigo" type="button" data-qdes="' + esc(m.cod) + '">Desmarcar químico</button>' : '') + '</div></div>' +
          '<div class="tab-wrap" style="margin-top:8px"><table><thead><tr><th>Fornecedor / fabricante</th><th>Revisão</th><th>Arquivo</th><th>Enviada</th><th></th></tr></thead><tbody>' +
          (fs.length ? fs.map(f => '<tr><td><strong>' + esc(f.forn) + '</strong></td><td>' + esc([f.rev, f.dataRev && fmtD(f.dataRev)].filter(Boolean).join(' · ') || '—') + '</td><td>' + esc(f.nome) + ' <span class="nota">(' + (f.tam > 1048576 ? (f.tam / 1048576).toFixed(1) + ' MB' : Math.ceil(f.tam / 1024) + ' KB') + ')</span></td>' +
            '<td>' + esc(String(f.em).slice(0, 10).split('-').reverse().join('/')) + ' <span class="nota">' + esc(f.por) + '</span></td><td>' +
            (urlFds(m.cod) ? '<a class="btn peq" href="' + esc(urlFds(m.cod) + '/' + f.id) + '" target="_blank" rel="noopener">Ver</a> ' : '') +
            (ed ? '<button class="btn peq" type="button" data-qnova="' + esc(m.cod) + '" data-qforn="' + esc(f.forn) + '">Substituir</button> <button class="btn peq perigo" type="button" data-qret="' + esc(f.id) + '">Retirar</button>' : '') + '</td></tr>').join('') :
            '<tr><td colspan="5" class="nota">Nenhuma FDS ativa.</td></tr>') + '</tbody></table></div>' +
          (ed ? '<button class="btn peq prim" type="button" data-qnova="' + esc(m.cod) + '" style="margin-top:8px">+ FDS de ' + (fs.length ? 'outro ' : '') + 'fornecedor</button>' : '') +
          (hist.length ? '<details style="margin-top:8px"><summary class="nota" style="cursor:pointer">Histórico (' + hist.length + ' FDS substituída(s) ou retirada(s))</summary><ul class="nota">' +
            hist.map(f => '<li>' + esc(f.forn + ' · ' + (f.rev || 's/ rev.') + ' · ' + f.nome + ' · ' + String(f.subEm).slice(0, 10).split('-').reverse().join('/') + ' (' + (/^FDS-/.test(f.subPor) ? 'substituída por ' : '') + f.subPor + ')') +
              (urlFds(m.cod) ? ' <a href="' + esc(urlFds(m.cod) + '/' + f.id) + '" target="_blank" rel="noopener">ver</a>' : '') + '</li>').join('') + '</ul></details>' : '') + '</div>';
      }).join('') : '<div class="vazio">' + (qs.length ? 'Nenhum produto químico neste filtro.' : 'Nenhum material marcado como produto químico.') + '</div>') +
      '<datalist id="dlForn">' + forns.map(f => '<option value="' + esc(f) + '"></option>').join('') + '</datalist>';
    if (!ed) somenteLeitura(el, 'Químicos e FDS');
    const bq = $('#qBusca'); bq.oninput = () => { Q.busca = bq.value; const pos = bq.selectionStart; renderQuimicos(); const nb = $('#qBusca'); nb.focus(); nb.setSelectionRange(pos, pos); };
    $('#qSit').onchange = e => { Q.sit = e.target.value; renderQuimicos(); };
    const marcar = async (cod, quimico, obrig, bt) => { const r = await gravar('salvarQuimico', { codigo: cod, quimico, obrigatoria: obrig }, bt, cod + (quimico ? ' marcado como produto químico.' : ' deixou de ser produto químico.')); if (r && UI.aba === 'quimicos') renderQuimicos(); };
    if ($('#qAdd')) $('#qAdd').onclick = ev => { const m = matDoTexto($('#qMat').value); if (!m) { toast('Escolha um material da lista.', 'erro'); return; } marcar(m.cod, true, $('#qObr').checked, ev.target); };
    $$('[data-qobr]').forEach(bt => bt.onclick = ev => { const m = C.mapa[bt.dataset.qobr]; marcar(m.cod, true, !m.fdsObrig, ev.target); });
    $$('[data-qdes]').forEach(bt => bt.onclick = ev => { if (confirmar('Desmarcar ' + bt.dataset.qdes + ' como produto químico? As FDS cadastradas continuam guardadas.')) marcar(bt.dataset.qdes, false, false, ev.target); });
    $$('[data-qetq]').forEach(bt => bt.onclick = () => { const m = C.mapa[bt.dataset.qetq]; abrirEtiquetasMaterial(linhasEtiqueta(m), 'Etiqueta · ' + m.cod); });
    $$('[data-qret]').forEach(bt => bt.onclick = async ev => {
      if (!confirmar('Retirar a FDS ' + bt.dataset.qret + '? Ela sai da página do QR e fica no histórico.')) return;
      const r = await enviar('fdsInativar', { id: bt.dataset.qret }); if (!r.ok) { toast(r.erro || 'Não foi possível retirar.', 'erro'); return; }
      toast('FDS retirada.'); await recarregar();
    });
    $$('[data-qnova]').forEach(bt => bt.onclick = () => novaFds(bt.dataset.qnova, bt.dataset.qforn || ''));
  }
  function novaFds(cod, forn) {
    const m = C.mapa[cod];
    abrirModal((forn ? 'Substituir FDS · ' : 'Nova FDS · ') + cod, '<p><strong>' + esc(cod) + '</strong> ' + esc(m.desc) + '</p>' +
      '<div class="form-grade"><div class="campo largo"><label>Fornecedor / fabricante <span class="obr">*</span></label><input type="text" id="fdForn" list="dlForn" value="' + esc(forn) + '"' + (forn ? ' readonly' : '') + ' placeholder="Como aparece na FDS (fabricante)"></div>' +
      '<div class="campo"><label>Revisão</label><input type="text" id="fdRev" placeholder="Ex.: 04"></div>' +
      '<div class="campo"><label>Data da revisão</label><input type="date" id="fdData" max="' + C.hoje + '"></div>' +
      '<div class="campo largo"><label>Arquivo (PDF ou foto) <span class="obr">*</span></label><input type="file" id="fdArq" accept="application/pdf,image/jpeg,image/png,image/webp"></div></div>' +
      (forn ? '<p class="nota">A FDS atual de ' + esc(forn) + ' vai para o histórico.</p>' : '<p class="nota">Já existe FDS deste fornecedor? Ela é substituída e vai para o histórico.</p>') +
      '<div class="rodape-form"><button class="btn" type="button" id="fdCanc">Cancelar</button><button class="btn prim" type="button" id="fdOk">Enviar FDS</button></div>');
    $('#fdCanc').onclick = fecharModal;
    $('#fdOk').onclick = async ev => {
      const f = $('#fdArq').files[0], fo = $('#fdForn').value.trim();
      if (!fo) { toast('Informe o fornecedor / fabricante.', 'erro'); return; }
      if (!f) { toast('Escolha o arquivo da FDS.', 'erro'); return; }
      if (f.size > 10 * 1024 * 1024) { toast('Arquivo grande demais (máximo 10 MB).', 'erro'); return; }
      if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(f.type)) { toast('A FDS deve ser PDF ou foto (JPG, PNG).', 'erro'); return; }
      const bt = ev.target; bt.disabled = true; const txt0 = bt.textContent; bt.textContent = 'Enviando…';
      try {
        const dados = await new Promise((ok, erro) => { const rd = new FileReader(); rd.onload = () => ok(rd.result); rd.onerror = erro; rd.readAsDataURL(f); });
        const r = await enviar('fdsEnviar', { codigo: cod, fornecedor: fo, revisao: $('#fdRev').value.trim(), data: $('#fdData').value, nome: f.name, tipo: f.type, dados });
        if (!r.ok) { toast(r.erro || 'Não foi possível enviar.', 'erro'); return; }
        toast('FDS de ' + fo + ' cadastrada (' + r.id + ').'); fecharModal(); await recarregar();
      } finally { bt.disabled = false; bt.textContent = txt0; }
    };
  }

  // ---- calibração / inspeção / teste periódico de uma unidade
  function registrarInspecao(pat) {
    const u = C.mapaUn[pat], m = C.mapa[u.cod] || {}; if (!u || !u.ctl) return;
    const tipo = u.ctl.toLowerCase(), FC = { foto: null, mini: '' };
    abrirModal('Registrar ' + tipo + ' · ' + pat, '<p><strong>' + esc(pat) + '</strong> ' + esc(u.desc) + ' · ' + esc(u.ctl) + ' a cada ' + qtd(m.per) + ' dias' +
      (u.proxInsp ? ' · atual vence em ' + fmtD(u.proxInsp) : '') + '</p>' +
      '<div class="form-grade"><div class="campo"><label>Data <span class="obr">*</span></label><input type="date" id="ipData" max="' + C.hoje + '" value="' + C.hoje + '"></div>' +
      '<div class="campo"><label>Resultado <span class="obr">*</span></label><select id="ipRes"><option>Aprovado</option><option>Reprovado</option></select></div>' +
      '<div class="campo"><label>Certificado / laudo nº</label><input type="text" id="ipCert"></div>' +
      '<div class="campo"><label>Empresa / executante</label><input type="text" id="ipExec"></div>' +
      '<div class="campo"><label>Próxima ' + esc(tipo) + '</label><input type="date" id="ipProx" value="' + somaDias(C.hoje, m.per) + '"><span class="nota">Calculada pela periodicidade; pode ajustar (ex.: data do certificado)</span></div>' +
      '<div class="campo"><label>Certificado (foto ou PDF)</label><div style="display:flex;gap:8px;align-items:center"><button class="btn peq" type="button" id="ipFoto">Anexar foto ou PDF</button><span id="ipFotoOk" class="nota"></span></div></div>' +
      '<div class="campo largo"><label>Observação</label><input type="text" id="ipObs"></div></div>' +
      '<p class="nota" id="ipNota">Reprovado: a unidade vai para "Em manutenção" (se estiver emprestada, fica bloqueada e aparece para devolução).</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="ipCanc">Cancelar</button><button class="btn prim" type="button" id="ipOk">Registrar</button></div>');
    $('#ipData').onchange = () => { if ($('#ipData').value) $('#ipProx').value = somaDias($('#ipData').value, m.per); };
    $('#ipRes').onchange = () => { $('#ipProx').disabled = $('#ipRes').value === 'Reprovado'; };
    $('#ipFoto').onclick = async () => { const f = await escolherCertificado(); if (!f) return; FC.foto = f.foto; FC.mini = f.mini;
      $('#ipFotoOk').innerHTML = f.pdf ? '<span class="selo ok">PDF</span> ' + esc(f.nome) + ' anexado' : '<img src="' + f.mini + '" alt="" style="height:40px;vertical-align:middle"> anexada'; };
    $('#ipCanc').onclick = fecharModal;
    $('#ipOk').onclick = async ev => {
      const d = { patrimonio: pat, data: $('#ipData').value, resultado: $('#ipRes').value, certificado: $('#ipCert').value.trim(), executante: $('#ipExec').value.trim(),
        proxima: $('#ipRes').value === 'Aprovado' ? $('#ipProx').value : '', observacao: $('#ipObs').value.trim() };
      if (!d.data) { toast('Informe a data.', 'erro'); return; }
      if (d.resultado === 'Aprovado' && !d.proxima) { toast('Informe a próxima ' + tipo + '.', 'erro'); return; }
      const r = await gravar('registrarInspecao', d, ev.target, r => pat + ': ' + tipo + ' ' + d.resultado.toLowerCase() + (r.proxima ? ' · próxima em ' + fmtD(r.proxima) : '') + '.');
      if (!r) return;
      if (r.aviso) toast(r.aviso, 'aviso');
      if (FC.foto) { const rf = await enviar('conjSalvarFoto', { chave: 'I:' + r.id, foto: FC.foto, mini: FC.mini }); if (!rf.ok) toast('A inspeção foi registrada, mas o certificado não: ' + (rf.erro || 'erro'), 'erro'); else await carregarConj(); }
      fecharModal(); if (ABA_EMP[UI.aba]) renderFerramentas();
    };
  }
  function historicoInspecao(pat) {
    const u = C.mapaUn[pat]; const L = C.inspecoes.filter(i => i.pat === pat);
    abrirModal('Histórico de inspeção · ' + pat, '<p><strong>' + esc(pat) + '</strong> ' + esc(u ? u.desc : '') + '</p>' +
      (L.length ? '<div class="tab-wrap"><table><thead><tr><th>Data</th><th>Tipo</th><th>Resultado</th><th>Certificado</th><th>Executante</th><th>Próxima</th><th>Registrado por</th><th></th></tr></thead><tbody>' +
        L.map(i => '<tr><td>' + fmtD(i.data) + '</td><td>' + esc(i.tipo) + '</td><td>' + (i.res === 'Aprovado' ? '<span class="selo ok">Aprovado</span>' : '<span class="selo zerado">Reprovado</span>') + '</td><td>' + esc(i.cert) + '</td><td>' + esc(i.exec) +
          '</td><td>' + (i.prox ? fmtD(i.prox) : '—') + '</td><td>' + esc(i.por) + (i.obs ? '<br><span class="nota">' + esc(i.obs) + '</span>' : '') + '</td><td>' + (CONJ.fotos['I:' + i.id] ? '<button class="btn peq" type="button" data-fcert="' + esc(i.id) + '">Certificado</button>' : '') + '</td></tr>').join('') +
        '</tbody></table></div>' : '<div class="vazio">Nenhum registro.</div>'));
    $$('[data-fcert]').forEach(b => b.onclick = () => verFoto('I:' + b.dataset.fcert, 'Certificado · ' + b.dataset.fcert));
  }

  function ligarUnidades() {
    const achar = p => C.mapaUn[p];
    $$('[data-insp]').forEach(b => b.onclick = () => registrarInspecao(b.dataset.insp));
    $$('[data-hinsp]').forEach(b => b.onclick = () => historicoInspecao(b.dataset.hinsp));
    $$('[data-hchk]').forEach(b => b.onclick = () => historicoChecklist(b.dataset.hchk));
    if ($('#uGerar')) $('#uGerar').onclick = async e => {
      const d = { codigo: $('#uMat').value, quantidade: num($('#uQ').value), local: $('#uLoc').value, modelo: $('#uMod').value.trim(), serie: $('#uSer').value.trim(),
        observacao: $('#uObs').value.trim(), darEntrada: $('#uEnt').checked, valorUnitario: num($('#uVu').value) };
      if (!d.codigo || !(d.quantidade >= 1)) { toast('Escolha o material e a quantidade.', 'erro'); return; }
      UI.ferr.abrirCad = true;
      await gravar('salvarFerramenta', d, e.target, r => 'Patrimônio(s) gerado(s): ' + r.patrimonios.join(', ') + (r.documento ? ' · entrada ' + r.documento : '') + '.');
    };
    const situacao = (p, sit, titulo, texto, rotulo) => {
      abrirModal(titulo + ' · ' + p, '<p><strong>' + esc(p) + '</strong> ' + esc(achar(p).desc) + '</p><p class="nota">' + texto + '</p>' +
        '<div class="campo"><label>Motivo <span class="obr">*</span></label><textarea id="suJust"></textarea></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="suCanc">Cancelar</button><button class="btn ' + (sit === 'Baixada' ? 'perigo' : 'prim') + '" type="button" id="suOk">' + rotulo + '</button></div>', 'peq');
      $('#suCanc').onclick = fecharModal;
      $('#suOk').onclick = async ev => {
        const j = $('#suJust').value.trim(); if (!j) { toast('Informe o motivo.', 'erro'); return; }
        const r = await gravar('situacaoFerramenta', { patrimonio: p, situacao: sit, justificativa: j }, ev.target, p + ': ' + (sit === 'Baixada' ? 'baixada (sucata D01).' : sit === 'Disponível' ? 'liberada para empréstimo.' : 'em manutenção.'));
        if (r) fecharModal();
      };
    };
    $$('[data-lib]').forEach(b => b.onclick = () => situacao(b.dataset.lib, 'Disponível', 'Liberar unidade', 'A unidade volta a ficar disponível para empréstimo.', 'Liberar'));
    $$('[data-man]').forEach(b => b.onclick = () => situacao(b.dataset.man, 'Em manutenção', 'Enviar para manutenção', 'A unidade fica bloqueada para empréstimo até alguém liberar.', 'Confirmar'));
    $$('[data-bxu]').forEach(b => b.onclick = () => situacao(b.dataset.bxu, 'Baixada', 'Baixar unidade', 'A unidade sai do estoque como sucata/descarte (D01) e deixa de ser emprestável. Para desfazer, estorne o documento DS.', 'Baixar'));
    $$('[data-edu]').forEach(b => b.onclick = () => {
      const u = achar(b.dataset.edu);
      const FU = { mini: CONJ.fotos['U:' + u.pat] || '', foto: null, mudou: false };
      abrirModal('Editar ' + u.pat, '<div class="ft-un" id="edFt"></div><div class="form-grade"><div class="campo"><label>Marca / modelo</label><input type="text" id="edMod" value="' + esc(u.modelo) + '"></div>' +
        '<div class="campo"><label>Nº de série</label><input type="text" id="edSer" value="' + esc(u.serie) + '"></div><div class="campo largo"><label>Observação</label><input type="text" id="edObs" value="' + esc(u.obs) + '"></div></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="edCanc">Cancelar</button><button class="btn prim" type="button" id="edOk">Salvar</button></div>', 'peq');
      const fotoUn = () => {
        $('#edFt').innerHTML = '<div style="display:flex;gap:10px;align-items:center;margin-bottom:10px">' + (FU.mini ? '<img src="' + FU.mini + '" alt="" style="width:72px;height:72px;object-fit:cover">' : thumb(u.cod, '', 72)) +
          '<div><p class="nota" style="margin:0 0 4px">' + (FU.mini ? 'Foto própria desta unidade.' : CONJ.fotos['M:' + u.cod] ? 'Usando a foto do material. Foto própria é opcional (ex.: estado da maleta).' : 'Sem foto: cadastre a do material em WMS → Materiais.') + '</p>' +
          '<button class="btn peq" type="button" id="edFtB">' + (FU.mini ? 'Trocar foto da unidade' : 'Foto própria da unidade') + '</button>' + (FU.mini ? ' <button class="btn peq" type="button" id="edFtX">Usar a do material</button>' : '') + '</div></div>';
        $('#edFtB').onclick = async () => { const f = await escolherFoto(); if (!f) return; Object.assign(FU, f, { mudou: true }); fotoUn(); };
        if ($('#edFtX')) $('#edFtX').onclick = () => { Object.assign(FU, { mini: '', foto: null, mudou: true }); fotoUn(); };
      };
      fotoUn();
      $('#edCanc').onclick = fecharModal;
      $('#edOk').onclick = async ev => {
        if (FU.mudou) { const rf = await conjGravar('conjSalvarFoto', { chave: 'U:' + u.pat, foto: FU.foto, mini: FU.mini }, ev.target); if (!rf) return; await carregarConj(); }
        const r = await gravar('salvarFerramenta', { patrimonio: u.pat, modelo: $('#edMod').value.trim(), serie: $('#edSer').value.trim(), observacao: $('#edObs').value.trim() }, ev.target, u.pat + ' atualizado.'); if (r) fecharModal(); };
    });
  }
  /** conferência das peças do conjunto na devolução: { html, faltas() → [{peca, qtd}] ou null se inválido } */
  function checklistDev(e) {
    const comp = e.pat ? compConj(e.cod) : [];
    if (!comp.length) return { html: '', faltas: () => [] };
    const ja = {}; faltasAb(e.pat).forEach(f => { ja[f.peca] = (ja[f.peca] || 0) + f.qtd; });
    const linhas = comp.map((c, i) => ({ i, peca: c.peca, esp: Math.max(0, c.qtd - (ja[c.peca] || 0)), ja: ja[c.peca] || 0 }));
    const html = '<div class="dev-chk"><div style="display:flex;gap:10px;align-items:center">' + thumb(e.cod, e.pat, 64) + '<div><strong>Conferência do conjunto</strong><br><span class="nota">Confira as peças com a maleta aberta. Desmarque (ou diminua a quantidade) do que não voltou: a falta fica registrada em nome de ' + esc(e.pessoa) + '.</span></div></div>' +
      '<div class="linha-acoes" style="justify-content:flex-start;gap:6px;margin:6px 0"><button class="btn peq" type="button" id="dvTudo">Voltou tudo</button></div>' +
      '<table class="comp-ed"><thead><tr><th>Peça</th><th class="num" style="width:110px">Voltou</th></tr></thead><tbody>' +
      linhas.map(l => '<tr><td>' + (l.esp ? '<label class="check" style="margin:0"><input type="checkbox" data-dvc="' + l.i + '" checked> ' + esc(l.peca) + '</label>' : '<span class="nota">' + esc(l.peca) + '</span>') +
        (l.ja ? ' <span class="nota">(já faltava ' + qtd(l.ja) + ')</span>' : '') + '</td><td class="num">' + (l.esp ? (l.esp > 1 ? '<input type="number" min="0" max="' + l.esp + '" step="1" data-dvq="' + l.i + '" value="' + l.esp + '" style="width:70px"> de ' + qtd(l.esp) : '1 de 1') : '—') + '</td></tr>').join('') +
      '</tbody></table></div>';
    setTimeout(() => {
      $$('[data-dvc]').forEach(c => c.onchange = () => { const q = $('[data-dvq="' + c.dataset.dvc + '"]'); if (q) q.value = c.checked ? q.max : 0; });
      $$('[data-dvq]').forEach(q => q.oninput = () => { const c = $('[data-dvc="' + q.dataset.dvq + '"]'); if (c) c.checked = num(q.value) >= num(q.max); });
      if ($('#dvTudo')) $('#dvTudo').onclick = () => { $$('[data-dvc]').forEach(c => { c.checked = true; c.onchange(); }); };
    }, 0);
    return { html, faltas: () => {
      const out = [];
      for (const l of linhas) {
        if (!l.esp) continue;
        const c = $('[data-dvc="' + l.i + '"]'), q = $('[data-dvq="' + l.i + '"]');
        const volta = q ? num(q.value) : (c && c.checked ? 1 : 0);
        if (volta < 0 || volta > l.esp) { toast('Quantidade inválida em ' + l.peca + '.', 'erro'); return null; }
        if (volta < l.esp) out.push({ peca: l.peca, qtd: l.esp - volta });
      }
      return out;
    } };
  }
  function ligarDevolucao(el) {
    const achar = k => C.emprestimos.find(e => e.k === k);
    $$('[data-dev]', el).forEach(bt => bt.onclick = () => {
      const e = achar(bt.dataset.dev);
      const chk = checklistDev(e);
      const modD = e.pat ? modeloChk(e.cod) : null, stD = { r: [], fotos: {} };
      const entD = modD ? C.chkResp.filter(x => x.pat === e.pat && x.doc === e.doc && x.momento === 'Entrega')[0] || null : null;
      abrirModal('Devolução · ' + (e.pat || e.cod), '<p><strong>' + esc((e.pat || e.cod) + ' ' + e.desc) + '</strong> com ' + esc(e.pessoa) + ' · ' + esc(e.doc) + '</p>' +
        '<div class="form-grade"><div class="campo"><label>Data</label><input type="date" id="dvData" max="' + C.hoje + '" value="' + C.hoje + '"></div>' +
        '<div class="campo"><label>Volta para o local</label>' + selLocal('dvLoc', e.loc, { soAtivos: true }) + '</div>' +
        '<div class="campo"><label>Condição</label><select id="dvCond">' + COND_RETORNO.map(x => '<option>' + x + '</option>').join('') + '</select></div>' +
        '<div class="campo largo"><label>Observação</label><input type="text" id="dvObs"></div></div>' +
        '<p class="nota">Avariada ou precisando de manutenção: a unidade fica <strong>Em manutenção</strong> e só volta a ser emprestada depois de liberada (aba Unidades).</p>' + (modD ? '<div id="dvChk"></div><p class="nota" id="dvSug"></p>' : '') + chk.html +
        '<div class="rodape-form"><button class="btn" type="button" id="dvCanc">Cancelar</button><button class="btn prim" type="button" id="dvOk">Registrar devolução (F02)</button></div>', chk.html || modD ? '' : 'peq');
      ligarFotos($('#modal'));
      if (modD) {
        // devolução com checklist: "Não OK" sugere manutenção (quem recebe confirma a condição)
        const sug = () => { const nok = Object.values(stD.r).some(a => a && a.r === 'Não OK');
          if (nok && $('#dvCond').value === 'Em bom estado') { $('#dvCond').value = 'Precisa de manutenção'; $('#dvSug').textContent = 'Há item Não OK: a condição foi sugerida como "Precisa de manutenção". Confira antes de registrar.'; }
          if (!nok) $('#dvSug').textContent = ''; };
        ligarChecklist(Object.assign($('#dvChk'), { innerHTML: htmlChecklist(modD, 'Devolução', entD, stD) }), modD, 'Devolução', entD, stD, sug);
      }
      $('#dvCanc').onclick = fecharModal;
      $('#dvOk').onclick = async ev => {
        if (!$('#dvLoc').value) { toast('Escolha o local.', 'erro'); return; }
        const falt = chk.faltas();
        if (falt === null) return;
        let chkD = null;
        if (modD) {
          const vazio = !Object.keys(stD.r).length && !Object.keys(stD.fotos).length;
          if (!(vazio && !modD.obrig)) { chkD = coletarChecklist(modD, 'Devolução', stD, e.pat); if (!chkD) return; }
        }
        const obsF = falt.length ? 'Voltou sem: ' + falt.map(x => x.peca + (x.qtd !== 1 ? ' ×' + x.qtd : '')).join(', ') : '';
        const r = await gravar('movimentar', { mov: 'F02', data: $('#dvData').value, docOrigem: e.doc, pessoa: e.pessoa, motivo: $('#dvCond').value, observacao: [$('#dvObs').value.trim(), obsF].filter(Boolean).join(' · '),
          itens: [{ codigo: e.cod, patrimonio: e.pat, quantidade: e.q, local: $('#dvLoc').value }], checklists: chkD ? { [e.pat]: { respostas: chkD.respostas } } : undefined }, ev.target, r => 'Devolução ' + r.documento + ' registrada.' + (falt.length ? ' Falta de peça registrada em nome de ' + e.pessoa + '.' : ''));
        if (r && chkD) await enviarFotosChk(r, { [e.pat]: chkD });
        if (r && falt.length) { await conjGravar('conjFalta', { pat: e.pat, conjunto: e.cod, itens: falt, data: $('#dvData').value, doc: r.documento, pessoa: e.pessoa }); await carregarConj(); renderAba(UI.aba); }
        if (r) fecharModal();
      };
    });
    $$('[data-bx]', el).forEach(bt => bt.onclick = () => {
      const e = achar(bt.dataset.bx);
      abrirModal('Baixa de ferramenta emprestada · ' + (e.pat || e.cod), '<p><strong>' + esc((e.pat || e.cod) + ' ' + e.desc) + '</strong> com ' + esc(e.pessoa) + ' · ' + esc(e.doc) + '</p>' +
        '<p class="nota">Use quando a ferramenta não vai voltar (perda, extravio, quebra em uso). Encerra o empréstimo sem devolver ao estoque (F03) e a unidade fica baixada.</p>' +
        '<div class="form-grade"><div class="campo"><label>Data</label><input type="date" id="bxData" max="' + C.hoje + '" value="' + C.hoje + '"></div>' +
        '<div class="campo largo"><label>Motivo <span class="obr">*</span></label><input type="text" id="bxMot" placeholder="Ex.: extraviada na área do descoque"></div></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="bxCanc">Cancelar</button><button class="btn perigo" type="button" id="bxOk">Registrar baixa (F03)</button></div>', 'peq');
      $('#bxCanc').onclick = fecharModal;
      $('#bxOk').onclick = async ev => {
        const mot = $('#bxMot').value.trim();
        if (!mot) { toast('Informe o motivo.', 'erro'); return; }
        const r = await gravar('movimentar', { mov: 'F03', data: $('#bxData').value, docOrigem: e.doc, pessoa: e.pessoa, justificativa: mot,
          itens: [{ codigo: e.cod, patrimonio: e.pat, quantidade: e.q }] }, ev.target, r => 'Baixa ' + r.documento + ' registrada.');
        if (r) fecharModal();
      };
    });
  }

  // ------------------------------------------------------------------ ETIQUETAS (material 8×5, endereço 6,3×3, patrimônio 5×2 · A4, rolo PDF ou Zebra/ZPL, sempre com QR Code)
  const soNumCA = ca => String(ca || '').replace(/\D/g, '');
  /** Linhas de etiqueta de um material: uma por lote (se controla validade e tem lotes) ou uma só. extra: { lote, validade, entrada, ca, copias } */
  function linhasEtiqueta(it, extra) {
    const base = { cod: it.cod, desc: it.desc, fam: it.fam, un: it.un, ca: soNumCA(it.caPadrao), local: it.local, val: it.val, lote: '', validade: '', entrada: '', copias: 1, fds: it.quimico ? urlFds(it.cod) : '' };
    if (extra) return [Object.assign(base, extra, { ca: soNumCA(extra.ca || it.caPadrao) })];
    if (it.val && it.lotes.length) {
      const m = {}; it.lotes.forEach(l => { const k = (l.lote || '') + '|' + l.validade; if (!m[k]) m[k] = Object.assign({}, base, { lote: l.lote || '', validade: l.validade }); });
      return Object.keys(m).sort().map(k => m[k]);
    }
    return [base];
  }
  // Tamanhos (mm), colunas no A4 e o que cada tipo mostra
  const ETQ = {
    material: { w: 80, h: 50, cols: 2, nome: 'material', zw: 640, zh: 400 },
    endereco: { w: 63, h: 30, cols: 3, nome: 'endereço', zw: 504, zh: 240 },
    patrimonio: { w: 50, h: 20, cols: 3, nome: 'patrimônio', zw: 400, zh: 160 }
  };
  function abrirEtiquetasMaterial(linhas, titulo) { abrirEtiquetas('material', linhas, titulo); }
  function abrirEtiquetas(tipo, linhas, titulo) {
    if (!linhas.length) { toast('Nada para etiquetar no filtro.', 'erro'); return; }
    const mat = tipo === 'material';
    UI.etq = { tipo, linhas, i: 0 };
    const tams = tamanhosEtq(tipo);
    const idPadrao = (tams.find(t => t.padrao) || tams[0] || { id: 'outro' }).id;
    const preferido = () => { const p = (UI.tamPref || {})[tipo]; return tams.some(t => t.id === p) ? p : idPadrao; }; // último usado pelo usuário (vale em todos os aparelhos)
    const opcoesHtml = sel => tams.map(t => '<option value="' + esc(t.id) + '"' + (t.id === sel ? ' selected' : '') + '>' + (t.padrao ? '★ ' : '') + esc(t.nome) +
      (t.midia === 'folha' ? ' · ' + esc(UI.folhaRotulo || 'A4354 (22 × 99 × 25,4 mm)') + (medidaFolha(t).corte ? ' · sai ' + nmmEtq(medidaFolha(t).w) + ' × ' + nmmEtq(medidaFolha(t).h) + ' mm' : '') : new RegExp(t.midia === 'a4' ? 'A4' : t.midia, 'i').test(t.nome) ? '' : ' · ' + MIDIA_ETQ[t.midia].replace(' (PDF)', '').replace(' (arquivo ZPL)', '')) +
      (t.midia === 'zebra' ? ' · ' + (t.dpi || 203) + ' dpi' : '') + (t.padrao ? ' · padrão' : t.id === (UI.tamPref || {})[tipo] ? ' · último usado' : '') + '</option>').join('') +
      '<option value="outro"' + (sel === 'outro' ? ' selected' : '') + '>+ Outro tamanho (só desta vez)…</option>';
    const opcoes = opcoesHtml(preferido());
    abrirModal(titulo || 'Etiquetas', '<p class="nota">Ajuste as cópias (0 = não imprime), escolha o tamanho e confira a prévia.</p>' +
      '<div class="linha-acoes" style="margin:0 0 6px"><span class="nota" id="etqTot"></span><span><button class="btn peq" type="button" data-etqtodas="1">Todas = 1</button> <button class="btn peq" type="button" data-etqtodas="0">Todas = 0</button></span></div>' +
      '<div class="tab-wrap" style="max-height:30vh;overflow:auto"><table><thead><tr><th class="sem-ordem">' + (mat ? 'Material' : tipo === 'endereco' ? 'Endereço' : 'Patrimônio') + '</th>' +
      (mat ? '<th class="sem-ordem">CA</th><th class="sem-ordem">Lote · validade</th>' : '') + '<th class="sem-ordem num">Cópias</th></tr></thead><tbody>' +
      linhas.map((l, i) => '<tr><td><strong>' + esc(l.cod) + '</strong> ' + esc(mat ? l.desc : tipo === 'endereco' ? l.pos : l.desc) + (l.fds ? ' <span class="selo" style="background:#e8590c;color:#fff">FDS</span>' : '') + '</td>' +
        (mat ? '<td>' + (l.ca ? 'CA ' + esc(l.ca) : '<span class="nota">—</span>') + '</td><td>' + (l.lote || l.validade ? esc((l.lote || 's/ lote') + (l.validade ? ' · ' + fmtD(l.validade) : '')) : '<span class="nota">—</span>') + '</td>' : '') +
        '<td class="num"><input type="number" min="0" max="500" step="1" data-etqc="' + i + '" value="' + (l.copias == null ? 1 : l.copias) + '" style="width:80px"></td></tr>').join('') + '</tbody></table></div>' +
      '<div class="campo" style="margin-top:12px"><label>Tamanho da etiqueta</label><select id="etqTam">' + opcoes + '</select></div>' +
      '<div id="etqOutro" class="form-grade grade4" style="display:none"><div class="campo"><label>Largura (mm)</label><input type="number" id="etqW" min="15" max="200" step="0.1" value="' + (ETQ[tipo] ? ETQ[tipo].w : 80) + '"></div>' +
      '<div class="campo"><label>Altura (mm)</label><input type="number" id="etqH" min="10" max="150" step="0.1" value="' + (ETQ[tipo] ? ETQ[tipo].h : 50) + '"></div>' +
      '<div class="campo"><label>Onde imprimir</label><select id="etqM"><option value="a4">A4 para recortar</option><option value="rolo">Rolo (PDF)</option><option value="zebra">Zebra (ZPL)</option></select></div>' +
      '<div class="campo" id="etqDw"><label>Resolução (Zebra)</label><select id="etqD"><option>203</option><option>300</option></select></div></div>' +
      '<div class="etq-prev"><div class="etq-prev-cab"><button class="btn peq" type="button" id="etqAnt" aria-label="Anterior">‹</button><span id="etqPvT"></span><button class="btn peq" type="button" id="etqProx" aria-label="Próxima">›</button></div><div id="etqPv"></div><div id="etqAv"></div></div>' +
      '<div class="rodape-form" style="justify-content:space-between">' + (verMod('config') && gravaMod('config') ? '<button class="btn" type="button" id="etqGer">Gerenciar tamanhos</button>' : '<span></span>') +
      '<button class="btn prim" type="button" id="etqImp">Imprimir</button></div>');
    const logo = new URL('assets/tpc-logo-azul.png', location.href).href;
    const copias = () => UI.etq.linhas.map((l, i) => Math.max(0, Math.min(500, Math.floor(num($('[data-etqc="' + i + '"]').value)))));
    const tamAtual = () => {
      const v = $('#etqTam').value;
      if (v === 'outro') { const w = num($('#etqW').value), h = num($('#etqH').value); return { id: 'outro', nome: 'Outro tamanho', w, h, midia: $('#etqM').value, dpi: Number($('#etqD').value), campos: [], avulso: true }; }
      return medidaFolha(tams.find(t => t.id === v));
    };
    const atualizar = () => {
      const T = tamAtual(), cp = copias(), tot = cp.reduce((s, n) => s + n, 0);
      $('#etqOutro').style.display = T.id === 'outro' ? '' : 'none'; $('#etqDw').style.display = $('#etqM').value === 'zebra' ? '' : 'none';
      $('#etqTot').textContent = UI.etq.linhas.length + ' item(ns) · ' + tot + ' etiqueta(s)';
      const ok = T.w >= 15 && T.w <= 200 && T.h >= 10 && T.h <= 150;
      const idx = UI.etq.linhas.map((l, i) => i).filter(i => cp[i] > 0), lista = idx.length ? idx : UI.etq.linhas.map((l, i) => i);
      UI.etq.i = Math.max(0, Math.min(UI.etq.i, lista.length - 1));
      const l = UI.etq.linhas[lista[UI.etq.i]];
      $('#etqPvT').textContent = 'Prévia · ' + l.cod + ' (' + (UI.etq.i + 1) + ' de ' + lista.length + ') · ' + nmmEtq(T.w) + ' × ' + nmmEtq(T.h) + ' mm';
      $('#etqAnt').disabled = UI.etq.i === 0; $('#etqProx').disabled = UI.etq.i >= lista.length - 1;
      if (!ok) { $('#etqPv').innerHTML = '<p class="nota">Informe largura entre 15 e 200 mm e altura entre 10 e 150 mm.</p>'; $('#etqAv').innerHTML = ''; $('#etqImp').disabled = true; return; }
      $('#etqImp').disabled = !tot;
      const usa = camposOn(T), esc1 = Math.min(1.6, 430 / (T.w * 3.78), 230 / (T.h * 3.78));
      $('#etqPv').innerHTML = '<div style="width:' + (T.w * 3.78 * esc1).toFixed(0) + 'px;height:' + (T.h * 3.78 * esc1).toFixed(0) + 'px;margin:0 auto"><div style="transform:scale(' + esc1.toFixed(3) + ');transform-origin:0 0;width:' + T.w + 'mm">' +
        htmlLayout(layoutEtq(tipo, l, T.w, T.h, usa), T.w, T.h, logo, ' data-prev="1"') + '</div></div>';
      const falta = []; UI.etq.linhas.forEach((x, i) => { if (!cp[i]) return; const om = layoutEtq(tipo, x, T.w, T.h, usa).om; if (om.length) falta.push('<strong>' + esc(x.cod) + '</strong>: ' + esc(om.join(', '))); });
      $('#etqAv').innerHTML = falta.length ? '<div class="aviso-etq">⚠ Neste tamanho fica de fora: ' + falta.slice(0, 6).join(' · ') + (falta.length > 6 ? ' · e mais ' + (falta.length - 6) + ' item(ns)' : '') +
        (UI.etq.linhas.some((x, i) => cp[i] && x.fds) && falta.some(f => f.includes('FDS')) ? '<br>Para produtos químicos, use um tamanho com 60 mm ou mais de largura.' : '') + '</div>' : '<p class="ok-etq">✓ Todas as etiquetas cabem completas neste tamanho.</p>';
      $('#etqImp').textContent = T.midia === 'zebra' ? 'Gerar arquivo Zebra (' + tot + ' etiqueta(s))' : T.midia === 'folha' ? 'Continuar na folha adesiva (' + tot + ')' : 'Imprimir ' + tot + ' etiqueta(s) (PDF)';
    };
    $$('[data-etqtodas]').forEach(b => b.onclick = () => { $$('[data-etqc]').forEach(x => { x.value = b.dataset.etqtodas; }); atualizar(); });
    $$('[data-etqc]').forEach(x => x.oninput = atualizar);
    ['#etqTam', '#etqW', '#etqH', '#etqM', '#etqD'].forEach(s => { $(s).onchange = atualizar; $(s).oninput = atualizar; });
    $('#etqAnt').onclick = () => { UI.etq.i--; atualizar(); };
    $('#etqProx').onclick = () => { UI.etq.i++; atualizar(); };
    if ($('#etqGer')) $('#etqGer').onclick = () => { fecharModal(); UI.adm = 'etiquetas'; UI.edit = null; irPara('administracao'); };
    let mexeu = false; $('#etqTam').addEventListener('change', () => { mexeu = true; });
    const selEl = $('#etqTam');
    lerFolha().then(() => { if ($('#etqTam') !== selEl) return; selEl.innerHTML = opcoesHtml(mexeu ? selEl.value : preferido()); atualizar(); });
    $('#etqImp').onclick = async () => {
      const T = tamAtual(), cp = copias();
      const lista = []; UI.etq.linhas.forEach((l, i) => { if (cp[i]) lista.push(Object.assign({}, l, { copias: cp[i] })); });
      if (!lista.length) { toast('Todas as cópias estão em 0.', 'erro'); return; }
      if (!T.avulso) guardarTamPref(tipo, T.id);
      if (T.midia === 'folha') abrirFolhaEtiquetas(UI.etq.tipo, lista, T);
      else await imprimirEtqLivre(UI.etq.tipo, lista, T);
    };
    atualizar();
  }

  // EPC: tarja e rodapé verde TPC claro (353) com texto azul TPC, no lugar do azul de patrimônio
  const COR_EPC = 'background:#80e0a7;color:#0047bb';
  // tarja por tipo: ferramenta = azul PATRIMÔNIO (padrão), EPC = verde EPI / EPC, equipamento de apoio = preta EQUIPAMENTO
  const tarja = l => l.epc ? { txt: 'EPI / EPC', cor: COR_EPC, linha: '#2fa865' } : l.eq ? { txt: 'EQUIPAMENTO', cor: 'background:#1d1d1b;color:#fff', linha: '#1d1d1b' } : { txt: 'PATRIMÔNIO', cor: '', linha: '' };
  // ------------------------------------------------------------------ GERADOR ÚNICO DE ETIQUETAS (tamanho livre)
  // Um só desenho (em mm) para A4, rolo, folha adesiva e Zebra: o layout se ajusta à largura × altura
  // e, se faltar espaço, tira primeiro o que é menos importante (código e QR ficam sempre).
  const PT = 0.3528, LOGO_AR = 900 / 167;
  const CAMPOS_ETQ = {
    material: [['fds2', '2º QR da FDS (químicos)'], ['ca', 'CA (EPI)'], ['desc', 'Descrição'], ['famun', 'Família e unidade'], ['logo', 'Logo TPC'], ['lote', 'Lote e validade']],
    patrimonio: [['desc', 'Descrição'], ['ms', 'Modelo e série'], ['logo', 'Logo TPC'], ['rod', 'Faixa “Não remova”']],
    endereco: [['desc', 'Posição'], ['famun', 'Depósito e finalidade'], ['logo', 'Logo TPC']]
  };
  const MIDIA_ETQ = { a4: 'A4 para recortar (PDF)', rolo: 'Rolo (PDF)', zebra: 'Zebra (arquivo ZPL)', folha: 'Folha adesiva' };
  // tamanhos de fábrica: valem enquanto ninguém cadastrar os da operação (Admin. → Tamanhos de etiqueta)
  const TAM_PADRAO = [['material', 80, 50], ['patrimonio', 50, 20], ['endereco', 63, 30]].reduce((a, x) => a.concat([
    { id: 'P-' + x[0] + '-a4', nome: 'A4 para recortar · ' + x[1] + ' × ' + x[2], tipo: x[0], w: x[1], h: x[2], midia: 'a4', dpi: '', campos: [], padrao: true, ativo: true, fabrica: true },
    { id: 'P-' + x[0] + '-rolo', nome: 'Rolo ' + x[1] + ' × ' + x[2], tipo: x[0], w: x[1], h: x[2], midia: 'rolo', dpi: '', campos: [], padrao: false, ativo: true, fabrica: true },
    { id: 'P-' + x[0] + '-zebra', nome: 'Zebra ' + x[1] + ' × ' + x[2], tipo: x[0], w: x[1], h: x[2], midia: 'zebra', dpi: 203, campos: [], padrao: false, ativo: true, fabrica: true }]), []);
  // folha adesiva de fábrica: é o padrão até alguém gravar um tamanho do tipo (aí o servidor cria o cadastro com os mesmos IDs)
  const FOLHA_PADRAO = ['material', 'patrimonio', 'endereco'].reduce((a, tp) => a.concat(
    [{ id: 'P-' + tp + '-folha', nome: 'Folha adesiva', tipo: tp, w: 99, h: 25.4, midia: 'folha', formato: 'inteira', dpi: '', campos: [], padrao: true, ativo: true }],
    tp === 'patrimonio' ? [{ id: 'P-' + tp + '-folha-compacta', nome: 'Folha adesiva compacta', tipo: tp, w: 49.5, h: 25.4, midia: 'folha', formato: 'compacta', dpi: '', campos: [], padrao: false, ativo: true },
      { id: 'P-' + tp + '-folha-micro', nome: 'Folha adesiva micro', tipo: tp, w: 30, h: 20, midia: 'folha', formato: 'micro', dpi: '', campos: [], padrao: false, ativo: true }] : []), []);
  /** todos os tamanhos de um tipo (inclusive inativos): cadastrados ou, na falta, os de fábrica */
  const tamanhosTodos = tipo => {
    const s = (C.tamEtq || []).filter(t => t.tipo === tipo), f = s.filter(t => t.midia === 'folha'), o = s.filter(t => t.midia !== 'folha');
    const folhas = f.length ? f : FOLHA_PADRAO.filter(t => t.tipo === tipo), outros = o.length ? o : TAM_PADRAO.filter(t => t.tipo === tipo);
    return folhas.concat(folhas.some(t => t.padrao) ? outros.map(t => Object.assign({}, t, { padrao: false })) : outros);
  };
  const tamanhosEtq = tipo => tamanhosTodos(tipo).filter(t => t.ativo).sort((a, b) => (b.padrao - a.padrao) || a.nome.localeCompare(b.nome, 'pt-BR'));
  // formatos na folha adesiva: compacta = metade da largura (etiqueta com 80 mm ou mais); micro = 30 × 20 mm. Saem no canto de cima à esquerda, com linha de recorte.
  const FORMATOS_FOLHA = { inteira: 'Inteira (uma por etiqueta)', compacta: 'Compacta (metade da etiqueta)', micro: 'Micro (30 × 20 mm)' };
  const corteFolha = (formato, g) => formato === 'compacta' && g.w >= 80 ? { w: g.w / 2, h: g.h } : formato === 'micro' && g.w >= 30 && g.h >= 20 ? { w: 30, h: 20 } : null;
  /** folha adesiva: a medida vem do modelo da folha do usuário e do formato; corte = sai menor que a etiqueta */
  const medidaFolha = t => { if (!t || t.midia !== 'folha') return t; const g = UI.folhaGeo || { w: 99, h: 25.4 }, c = corteFolha(t.formato, g); return Object.assign({}, t, { w: (c || g).w, h: (c || g).h, corte: !!c }); };
  function guardarTamPref(tipo, id) {
    UI.tamPref = Object.assign({}, UI.tamPref, { [tipo]: id });
    if (DEMO) { try { localStorage.setItem('almox_tam_etq', JSON.stringify(UI.tamPref)); } catch (e) { /* sem armazenamento */ } return; }
    chamar('salvarPrefs', { tamEtq: { [tipo]: id } }).catch(() => {});
  }
  const nmmEtq = v => String(Math.round(v * 10) / 10).replace('.', ',');
  const camposOn = t => { const s = new Set(t && t.campos || []); return k => !s.size || s.has(k); };
  const lhEtq = pt => pt * PT * 1.18;
  const largTxt = (t, pt, b) => String(t || '').length * pt * PT * (b ? 0.6 : 0.54);
  const fitEtq = (t, w, max, min, b) => Math.max(min, Math.min(max, w / Math.max(1, String(t || '').length * PT * (b ? 0.6 : 0.54))));
  const nLin = (t, pt, w, b) => Math.max(1, Math.ceil(largTxt(t, pt, b) / Math.max(1, w) - 0.08));
  const tx = (x, y, w, pt, t, o) => Object.assign({ k: 'txt', x, y, w, pt, t: String(t == null ? '' : t), ln: 1, b: false, cor: '#111', al: 'L' }, o || {});

  /** Desenho de uma etiqueta: { els: [...], om: [o que ficou de fora] } (tudo em mm). */
  function layoutEtq(tipo, l, w, h, usa) {
    usa = usa || (() => true);
    const om = [], pad = Math.max(1.2, Math.min(2.5, Math.min(w, h) * 0.06));
    if (tipo === 'patrimonio') return layoutPat(l, w, h, usa, om, pad);
    const end = tipo === 'endereco';
    const o = end ? { cod: l.cod, desc: l.pos || '', linha3: 'Depósito ' + (l.area || '—') + ' · ' + (l.tipo || ''), rot: 'ENDEREÇO', curto: 'ENDEREÇO' }
      : { cod: l.cod, desc: l.desc || '', linha3: [l.fam ? 'Família ' + l.fam : '', l.un ? 'Unidade ' + l.un : ''].filter(Boolean).join(' · '), rot: 'IDENTIFICAÇÃO DE MATERIAL', curto: 'MATERIAL',
        ca: l.ca || '', aviso: !!l.fds, fds: l.fds || '', lote: [l.lote ? 'Lote ' + l.lote : '', l.validade ? 'Validade ' + fmtD(l.validade) : '', l.entrada ? 'Entrada ' + fmtD(l.entrada) : ''].filter(Boolean).join(' · ') };
    const E = [], r = w / h, logoOk = usa('logo');
    const nomes = { desc: end ? 'posição' : 'descrição', linha3: end ? 'depósito e finalidade' : 'família e unidade', ca: 'CA', aviso: 'aviso de químico', lote: 'lote e validade' };
    // itens de texto em ordem de exibição; pri = ordem em que saem quando falta espaço (maior sai primeiro)
    const itens = (tw, fsD) => {
      const it = [];
      if (o.desc && usa('desc')) it.push({ id: 'desc', pri: 3, pt: fsD, ln: Math.min(2, nLin(o.desc, fsD, tw, true)), b: true, t: o.desc });
      if (o.ca && usa('ca')) it.push({ id: 'ca', pri: 2, ca: true, alt: 8 * PT * 1.3 + 0.6, t: 'CA ' + o.ca });
      if (o.aviso) it.push({ id: 'aviso', pri: 1, pt: 6.4, ln: Math.min(2, nLin('⚠ PRODUTO QUÍMICO · LEIA A FDS', 6.4, tw, true)), b: true, cor: '#b3261e', t: 'PRODUTO QUÍMICO · LEIA A FDS', ic: '⚠ ' });
      if (o.linha3 && usa('famun')) it.push({ id: 'linha3', pri: 4, pt: 6.4, ln: 1, cor: '#444', t: o.linha3 });
      if (o.lote && usa('lote')) it.push({ id: 'lote', pri: 6, pt: 6.6, ln: 1, t: o.lote, sep: true });
      it.forEach(x => { if (!x.alt) x.alt = x.ln * lhEtq(x.pt) + (x.sep ? 0.8 : 0); });
      return it;
    };
    const caber = (it, H0) => { // tira o que não cabe, do menos importante para o mais importante
      const tot = () => it.reduce((s, x) => s + x.alt + 0.5, 0);
      while (tot() > H0 + 0.01 && it.length) {
        const d = it.find(x => x.id === 'desc' && x.ln > 1);
        if (d && tot() - lhEtq(d.pt) <= H0) { d.ln = 1; d.alt = lhEtq(d.pt); continue; }
        const pior = it.reduce((a, x) => x.pri > a.pri ? x : a, it[0]); it.splice(it.indexOf(pior), 1); om.push(nomes[pior.id]);
      }
      return tot();
    };
    const emitir = (it, x, y, tw, al) => it.forEach(i => {
      if (i.ca) { const bw = Math.min(tw, largTxt(i.t, 8, true) + 2.4); E.push({ k: 'box', x: al === 'C' ? x + (tw - bw) / 2 : x, y: y + 0.2, w: bw, h: i.alt - 0.6 }); E.push(tx(al === 'C' ? x + (tw - bw) / 2 : x, y + 0.45, bw, 8, i.t, { b: true, al: 'C' })); }
      else { if (i.sep) E.push({ k: 'hl', x, y, w: tw, t: 0.25, cor: '#999' }); E.push(tx(x, y + (i.sep ? 0.8 : 0), tw, i.pt, i.t, { ln: i.ln, b: !!i.b, cor: i.cor || '#111', al: al || 'L', ic: i.ic })); }
      y += i.alt + 0.5;
    });
    if (r < 1.15) { // etiqueta alta e estreita: QR em cima, texto embaixo
      let y = pad;
      if (logoOk && h >= 28) { const lh = Math.min(4, h * 0.08); E.push({ k: 'logo', x: (w - lh * LOGO_AR) / 2, y, h: lh }); y += lh + 1; } else if (logoOk) om.push('logo');
      if (o.fds && usa('fds2')) om.push('2º QR da FDS');
      const fsC = fitEtq(o.cod, w - 2 * pad, 14, 6.5, true);
      const q = Math.max(8, Math.min(w - 2 * pad, (h - y - pad - lhEtq(fsC)) * 0.62));
      E.push({ k: 'qr', x: (w - q) / 2, y, s: q, d: o.cod }); y += q + 0.5;
      E.push(tx(pad, y, w - 2 * pad, fsC, o.cod, { b: true, al: 'C' })); y += lhEtq(fsC) + 0.4;
      const it = itens(w - 2 * pad, Math.max(6.2, Math.min(7.5, w * 0.2))).filter(i => i.id !== 'linha3' || (om.push(nomes.linha3), false));
      caber(it, h - pad - y); emitir(it, pad, y, w - 2 * pad, 'C');
      return { els: E, om };
    }
    const cartao = h >= 34 && r < 2.6;
    let y0 = pad;
    if (cartao) { // cabeçalho com logo e "IDENTIFICAÇÃO DE MATERIAL"
      const hh = Math.max(5, Math.min(7, h * 0.13));
      if (logoOk) E.push({ k: 'logo', x: pad, y: pad, h: hh - 2.2 });
      const rotT = w >= 62 ? o.rot : o.curto;
      E.push(tx(logoOk ? pad + (hh - 2.2) * LOGO_AR + 2 : pad, pad + (hh - 2.2) / 2 - Math.min(6.5, hh) * PT * 0.55, w - 2 * pad - (logoOk ? (hh - 2.2) * LOGO_AR + 2 : 0), Math.min(6.5, hh), rotT, { b: true, cor: '#0047bb', al: logoOk ? 'R' : 'L' }));
      E.push({ k: 'hl', x: pad, y: pad + hh - 1, w: w - 2 * pad, t: 0.5, cor: '#0047bb' });
      y0 = pad + hh + 0.6;
    }
    const H = h - y0 - pad, gap = Math.max(1.2, Math.min(2.5, w * 0.025));
    let q = Math.max(Math.min(H, 9), Math.min(H, w * (o.fds ? 0.24 : 0.36), 42));
    let qf = 0;
    if (o.fds && usa('fds2')) { if (w >= 58 && H >= 11) qf = Math.min(q, H - 3.2); else om.push('2º QR da FDS'); }
    const codSob = cartao && H - q >= 3.4;
    if (codSob) q = Math.min(q, H - 3.4);
    const qy = y0 + (H - q - (codSob ? 3.2 : 0)) / 2;
    E.push({ k: 'qr', x: pad, y: qy, s: q, d: o.cod });
    if (codSob) E.push(tx(pad, qy + q + 0.4, q, 7, o.cod, { b: true, al: 'C' }));
    if (qf) { const fx = w - pad - qf, fy = y0 + (H - qf - 3.2) / 2; E.push({ k: 'qr', x: fx, y: fy, s: qf, d: o.fds }); E.push(tx(fx, fy + qf + 0.4, qf, 6.5, 'FDS', { b: true, al: 'C', cor: '#fff', fundo: '#e8590c' })); }
    const tx0 = pad + q + gap, tw = w - pad - tx0 - (qf ? qf + gap : 0);
    const lgH0 = Math.max(2.2, Math.min(3.2, h * 0.11));
    // o logo só entra se não espremer o código (código abaixo de 9 pt com logo, mas legível sem ele)
    const logoFx = !cartao && logoOk && w >= 55 && tw >= 30 && !(fitEtq(o.cod, tw - lgH0 * LOGO_AR - 1.5, 13, 0, true) < 9 && fitEtq(o.cod, tw, 13, 0, true) >= 9);
    if (!cartao && logoOk && !logoFx) om.push('logo');
    const lgH = logoFx ? lgH0 : 0, lgW = lgH * LOGO_AR;
    const fsC = fitEtq(o.cod, tw - (logoFx ? lgW + 1.5 : 0), cartao ? 16 : 13, 6.5, true);
    const altCod = lhEtq(fsC) + (cartao ? 0.4 : 1.2);
    const it = itens(tw, Math.max(6.4, Math.min(9, h * 0.17)));
    const tot = caber(it, H - altCod);
    let y = y0 + Math.max(0, (H - altCod - tot) / 2);
    E.push(tx(tx0, y, tw - (logoFx ? lgW + 1.5 : 0), fsC, o.cod, { b: true }));
    if (logoFx) E.push({ k: 'logo', x: tx0 + tw - lgW, y: y + (lhEtq(fsC) - lgH) / 2, h: lgH });
    if (!cartao) E.push({ k: 'hl', x: tx0, y: y + lhEtq(fsC) + 0.2, w: tw, t: 0.4, cor: '#0047bb' });
    emitir(it, tx0, y + altCod, tw, 'L');
    return { els: E, om };
  }
  function layoutPat(l, w, h, usa, om, pad) {
    const E = [], T = tarja(l), corT = l.epc ? '#80e0a7' : l.eq ? '#1d1d1b' : '#0047bb', txtT = l.epc ? '#0047bb' : '#fff', linha = T.linha || '#0047bb';
    const tj = Math.max(2.6, Math.min(5, h * 0.17));
    const rod = usa('rod') && h >= 17 && w >= 38 ? Math.max(2.6, Math.min(4.2, h * 0.14)) : 0;
    if (usa('rod') && !rod) om.push('faixa “Não remova”');
    E.push({ k: 'rect', x: 0, y: 0, w: tj, h, cor: corT });
    E.push({ k: 'vtxt', x: 0, y: 0, w: tj, h: h - rod, pt: Math.min(7, tj * 1.5), t: T.txt, cor: txtT });
    if (rod) { E.push({ k: 'rect', x: tj, y: h - rod, w: w - tj, h: rod, cor: corT });
      E.push(tx(tj, h - rod + (rod - Math.min(6.5, rod * 1.6) * PT * 1.18) / 2, w - tj, Math.min(6.5, rod * 1.6), w >= 80 ? 'NÃO REMOVA · EMPRÉSTIMO CONTROLADO · DEVOLVER AO ALMOXARIFADO' : w >= 58 ? 'NÃO REMOVA · DEVOLVER AO ALMOXARIFADO' : 'NÃO REMOVA · DEVOLVER', { b: true, cor: txtT, al: 'C' })); }
    const H = h - rod - 2 * pad, x0 = tj + pad;
    const q = Math.max(Math.min(H, 8), Math.min(H, (w - tj) * 0.34, 40));
    E.push({ k: 'qr', x: x0, y: pad + (H - q) / 2, s: q, d: l.cod });
    const tx0 = x0 + q + pad, tw = w - pad - tx0;
    const lgH0 = Math.max(2.2, Math.min(3, h * 0.1));
    const logo = usa('logo') && w >= 66 && tw >= 30 && !(fitEtq(l.cod, tw - lgH0 * LOGO_AR - 1.5, 13, 0, true) < 8 && fitEtq(l.cod, tw, 13, 0, true) >= 8); if (usa('logo') && !logo) om.push('logo');
    const lgH = logo ? lgH0 : 0, lgW = lgH * LOGO_AR;
    const fsC = fitEtq(l.cod, tw - (logo ? lgW + 1.5 : 0), 13, 6, true);
    const ms = [l.modelo, l.serie ? 'série ' + l.serie : ''].filter(Boolean).join(' · ');
    const fsD = Math.max(5.6, Math.min(7.5, h * 0.3));
    let it = [];
    if (l.desc && usa('desc')) it.push({ id: 'descrição', pri: 1, pt: fsD, ln: Math.min(3, nLin(l.desc, fsD, tw, true)), b: true, t: l.desc });
    if (ms && usa('ms')) it.push({ id: 'modelo e série', pri: 2, pt: Math.max(5.4, fsD - 1), ln: 1, cor: '#444', t: ms });
    const altCod = lhEtq(fsC) + 1.1;
    const tot = () => it.reduce((s, x) => s + x.ln * lhEtq(x.pt) + 0.4, 0);
    while (tot() > H - altCod + 0.01 && it.length) {
      const d = it.find(x => x.ln > 1); if (d && it.length === 1) { d.ln--; continue; }
      if (it.length > 1) { om.push(it[it.length - 1].id); it.pop(); } else { d ? d.ln-- : (om.push(it[0].id), it.pop()); }
    }
    let y = pad + Math.max(0, (H - altCod - tot()) / 2);
    E.push(tx(tx0, y, tw - (logo ? lgW + 1.5 : 0), fsC, l.cod, { b: true }));
    if (logo) E.push({ k: 'logo', x: tx0 + tw - lgW, y: y + (lhEtq(fsC) - lgH) / 2, h: lgH });
    E.push({ k: 'hl', x: tx0, y: y + lhEtq(fsC) + 0.2, w: tw, t: 0.4, cor: linha });
    y += altCod;
    it.forEach(i => { E.push(tx(tx0, y, tw, i.pt, i.t, { ln: i.ln, b: !!i.b, cor: i.cor || '#111' })); y += i.ln * lhEtq(i.pt) + 0.4; });
    return { els: E, om };
  }
  /** HTML (posições em mm) de um desenho */
  function htmlLayout(L, w, h, logo, extra) {
    const mm = v => (Math.round(v * 100) / 100) + 'mm';
    return '<div class="ev"' + (extra || '') + ' style="width:' + mm(w) + ';height:' + mm(h) + '">' + L.els.map(e => {
      const p = 'position:absolute;left:' + mm(e.x) + ';top:' + mm(e.y) + ';';
      if (e.k === 'qr') return '<div style="' + p + '">' + qrSVG(e.d, mm(e.s)) + '</div>';
      if (e.k === 'logo') return '<img src="' + logo + '" alt="TPC" style="' + p + 'height:' + mm(e.h) + '">';
      if (e.k === 'hl') return '<div style="' + p + 'width:' + mm(e.w) + ';height:' + mm(e.t) + ';background:' + e.cor + '"></div>';
      if (e.k === 'rect') return '<div style="' + p + 'width:' + mm(e.w) + ';height:' + mm(e.h) + ';background:' + e.cor + '"></div>';
      if (e.k === 'box') return '<div style="' + p + 'width:' + mm(e.w) + ';height:' + mm(e.h) + ';border:.35mm solid #111;border-radius:.7mm;box-sizing:border-box"></div>';
      if (e.k === 'vtxt') return '<div style="' + p + 'width:' + mm(e.w) + ';height:' + mm(e.h) + ';color:' + e.cor + ';font-size:' + e.pt.toFixed(1) + 'pt;font-weight:700;letter-spacing:.06em;writing-mode:vertical-rl;transform:rotate(180deg);display:flex;align-items:center;justify-content:center;white-space:nowrap;overflow:hidden">' + esc(e.t) + '</div>';
      return '<div style="' + p + 'width:' + mm(e.w) + ';font-size:' + e.pt.toFixed(1) + 'pt;line-height:1.18;font-weight:' + (e.b ? 700 : 400) + ';color:' + e.cor + ';text-align:' + ({ L: 'left', C: 'center', R: 'right' })[e.al] + ';overflow:hidden;' +
        (e.fundo ? 'background:' + e.fundo + ';' : '') + (e.ln === 1 ? 'white-space:nowrap;text-overflow:ellipsis;padding-top:.3em;margin-top:-.3em' : 'display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:' + e.ln + ';max-height:' + mm(e.ln * e.pt * PT * 1.18)) + '">' + (e.ic ? e.ic : '') + esc(e.t) + '</div>';
    }).join('') + '</div>';
  }
  const CSS_EV = '.ev{position:relative;overflow:hidden;background:#fff;font-family:Arial,Helvetica,sans-serif;color:#111;box-sizing:border-box}.ev svg{display:block}.ev img{display:block}';
  /** ZPL de um desenho (203 ou 300 dpi) */
  function zplLayout(L, w, h, dpi, copias, logos) {
    const k = dpi / 25.4, d = v => Math.max(0, Math.round(v * k));
    let z = '^XA^CI28^PW' + d(w) + '^LL' + d(h) + '^LH0,0';
    L.els.forEach(e => {
      if (e.k === 'rect') { if (e.cor !== '#fff') z += '^FO' + d(e.x) + ',' + d(e.y) + '^GB' + d(e.w) + ',' + d(e.h) + ',' + Math.min(d(e.w), d(e.h)) + '^FS'; }
      else if (e.k === 'hl') z += '^FO' + d(e.x) + ',' + d(e.y) + '^GB' + d(e.w) + ',' + Math.max(1, d(e.t)) + ',' + Math.max(1, d(e.t)) + '^FS';
      else if (e.k === 'box') z += '^FO' + d(e.x) + ',' + d(e.y) + '^GB' + d(e.w) + ',' + d(e.h) + ',' + Math.max(2, d(0.35)) + '^FS';
      else if (e.k === 'qr') { const n = qrMatriz(e.d).length, mag = Math.max(1, Math.min(10, Math.floor(d(e.s) / (n + 2)))), off = Math.max(0, Math.round((d(e.s) - mag * n) / 2));
        z += '^FO' + (d(e.x) + off) + ',' + Math.max(0, d(e.y) + off - 2 * mag) + '^BQN,2,' + mag + '^FDMA,' + zt(e.d) + '^FS'; }
      else if (e.k === 'logo') { const W = d(e.h * LOGO_AR); if (logos[W]) z += '^FO' + d(e.x) + ',' + d(e.y) + logos[W]; }
      else if (e.k === 'vtxt') { const hd = d(e.pt * PT * 1.05); z += '^FO' + d(e.x + (e.w - e.pt * PT) / 2) + ',' + d(e.y) + '^A0B,' + hd + ',' + Math.round(hd * 0.85) + '^FB' + d(e.h) + ',1,0,C^FR^FD' + zt(e.t) + '^FS'; }
      else if (e.k === 'txt') {
        const hd = Math.max(10, d(e.pt * PT * 1.05)), wd = Math.round(hd * (e.b ? 0.9 : 0.8));
        let t = e.t; const cab = Math.floor(e.w * e.ln / (e.pt * PT * 0.56)); if (t.length > cab) t = t.slice(0, Math.max(1, cab - 3)) + '...';
        if (e.fundo) z += '^FO' + d(e.x) + ',' + d(e.y - 0.2) + '^GB' + d(e.w) + ',' + d(e.pt * PT * 1.3) + ',' + d(e.pt * PT * 1.3) + '^FS';
        z += '^FO' + d(e.x) + ',' + d(e.y) + '^A0N,' + hd + ',' + wd + '^FB' + d(e.w) + ',' + e.ln + ',' + Math.round(hd * 0.15) + ',' + e.al + (e.fundo ? '^FR' : '') + '^FD' + zt((e.ic ? '! ' : '') + t) + '^FS';
      }
    });
    return z + '^PQ' + copias + ',0,1,Y^XZ';
  }
  /** imprime / gera arquivo no tamanho escolhido. T = { w, h, midia, dpi, campos, nome } */
  async function imprimirEtqLivre(tipo, lista, T) {
    const usa = camposOn(T);
    if (T.midia === 'zebra') {
      const dpi = Number(T.dpi) === 300 ? 300 : 203, k = dpi / 25.4;
      const Ls = lista.map(l => layoutEtq(tipo, l, T.w, T.h, usa));
      const ws = new Set(); Ls.forEach(L => L.els.forEach(e => { if (e.k === 'logo') ws.add(Math.round(e.h * LOGO_AR * k)); }));
      const logos = {}; for (const W of ws) logos[W] = await logoZPL(W);
      const txt = Ls.map((L, i) => zplLayout(L, T.w, T.h, dpi, lista[i].copias, logos)).join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([txt], { type: 'application/octet-stream' }));
      a.download = 'etiquetas-' + tipo + '-' + nmmEtq(T.w) + 'x' + nmmEtq(T.h) + '-' + hojeStr() + '.zpl'; document.body.appendChild(a); a.click(); a.remove();
      toast(lista.reduce((s, l) => s + l.copias, 0) + ' etiqueta(s) no arquivo ZPL (' + nmmEtq(T.w) + ' × ' + nmmEtq(T.h) + ' mm, ' + dpi + ' dpi).', 'ok');
      return true;
    }
    const w = window.open('', '_blank');
    if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return false; }
    const logo = new URL('assets/tpc-logo-azul.png', location.href).href, rolo = T.midia === 'rolo';
    const todas = []; lista.forEach(l => { const hh = htmlLayout(layoutEtq(tipo, l, T.w, T.h, usa), T.w, T.h, logo); for (let i = 0; i < l.copias; i++) todas.push(hh); });
    const cols = Math.max(1, Math.floor((194 + 4) / (T.w + 4)));
    w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas · ' + esc(T.nome || '') + ' · TPC</title><style>' +
      (rolo ? '@page{size:' + T.w + 'mm ' + T.h + 'mm;margin:0}' : '@page{size:A4;margin:8mm}') +
      '*{-webkit-print-color-adjust:exact;print-color-adjust:exact;box-sizing:border-box}body{margin:0;font-family:Arial,Helvetica,sans-serif}' + CSS_EV +
      '.gr{display:grid;grid-template-columns:repeat(' + cols + ',' + T.w + 'mm);gap:2mm 4mm;justify-content:center}.gr .ev{outline:.25mm dashed #999;outline-offset:-.12mm;break-inside:avoid}' +
      (rolo ? '.ev{break-after:page}' : '') + 'p.n{font-size:9pt;color:#626261;font-family:Arial}@media print{p.n{display:none}}</style></head><body><p class="n">' + todas.length + ' etiqueta(s) · ' + nmmEtq(T.w) + ' × ' + nmmEtq(T.h) + ' mm · ' +
      (rolo ? 'rolo: escolha esse tamanho de papel no driver da impressora.' : 'A4: imprima em 100% (sem ajustar à página) e recorte na linha tracejada.') + '</p>' +
      (rolo ? todas.join('') : '<div class="gr">' + todas.join('') + '</div>') + '<script>window.onload=()=>setTimeout(()=>window.print(),400)<\/script></body></html>');
    w.document.close();
    return true;
  }
  // ---- Folha adesiva A4 (Maxprint A4354 ou modelo personalizado).
  // Modelo, margens e posições já usadas (por modelo) ficam guardados no usuário: a próxima impressão começa nas livres.
  const MODELOS_FOLHA = {
    a4354: { nome: 'Maxprint A4354', w: 99, h: 25.4, cols: 2, rows: 11, top: 9.16, left: 5, gap: 2.14, gapY: 0 },
    pers: { nome: 'Personalizado', w: 99, h: 25.4, cols: 2, rows: 11, top: 9.16, left: 5, gap: 2.14, gapY: 0 }
  };
  const CAMPOS_TAM = ['w', 'h', 'cols', 'rows'], CAMPOS_MG = ['top', 'left', 'gap', 'gapY'];
  const nmm = v => String(Math.round(v * 100) / 100).replace('.', ',');
  const geoFolha = (mod, cfg) => { const P = MODELOS_FOLHA[mod], g = {}; CAMPOS_TAM.concat(CAMPOS_MG).forEach(k => { const v = cfg && cfg[k]; g[k] = (mod === 'pers' || CAMPOS_MG.includes(k)) && v != null && v !== '' && !isNaN(Number(v)) ? Number(v) : P[k]; }); g.cols = Math.max(1, Math.round(g.cols)); g.rows = Math.max(1, Math.round(g.rows)); g.n = g.cols * g.rows; return g; };
  const rotuloFolha = (mod, g) => (mod === 'pers' ? 'Personalizada' : MODELOS_FOLHA[mod].nome.replace('Maxprint ', '')) + ' (' + g.n + ' × ' + nmm(g.w) + ' × ' + nmm(g.h) + ' mm)';
  async function lerFolha() {
    let F = {};
    if (DEMO) { try { F = JSON.parse(localStorage.getItem('almox_folha') || '{}'); UI.tamPref = JSON.parse(localStorage.getItem('almox_tam_etq') || '{}'); } catch (e) { F = {}; } }
    else { try { const r = await chamar('lerPrefs', {}); F = (r && r.ok && r.prefs && r.prefs.etiquetas) || {}; if (r && r.ok) UI.tamPref = (r.prefs && r.prefs.tamEtq) || {}; } catch (e) { F = {}; } }
    if (!F.modelos) F = { modelo: 'a4354', modelos: { a4354: { usadas: F.usadas || [], top: F.top, left: F.left, gap: F.gap } } };
    if (!MODELOS_FOLHA[F.modelo]) F.modelo = 'a4354';
    UI.folhaGeo = geoFolha(F.modelo, F.modelos[F.modelo]);
    UI.folhaRotulo = rotuloFolha(F.modelo, UI.folhaGeo);
    return F;
  }
  async function gravarFolha(F) {
    UI.folhaGeo = geoFolha(F.modelo, F.modelos[F.modelo]);
    UI.folhaRotulo = rotuloFolha(F.modelo, UI.folhaGeo);
    if (DEMO) { localStorage.setItem('almox_folha', JSON.stringify(F)); return true; }
    try { const r = await chamar('salvarPrefs', { etiquetas: F }); return !!(r && r.ok); } catch (e) { return false; }
  }
  /** onde cada etiqueta vai: [{ folha, pos }]. A 1ª folha usa só as livres (ordem de leitura); as seguintes são folhas novas. */
  function planoFolha(total, usadas, n) {
    const u = new Set(usadas || []), livres = []; for (let i = 0; i < n; i++) if (!u.has(i)) livres.push(i);
    const out = [];
    for (let k = 0; k < total; k++) {
      if (k < livres.length) out.push({ folha: 0, pos: livres[k] });
      else { const r = k - livres.length; out.push({ folha: 1 + Math.floor(r / n), pos: r % n }); }
    }
    return out;
  }
  /** T = tamanho escolhido (formato e campos). Sem lista: só ajusta a folha (modelo, margens e posições usadas). */
  async function abrirFolhaEtiquetas(tipo, lista, T) {
    const soAjuste = !lista.length, usa = camposOn(T);
    let formato = T && FORMATOS_FOLHA[T.formato] ? T.formato : 'inteira';
    const total = lista.reduce((s, l) => s + l.copias, 0);
    abrirModal('Folha adesiva A4', '<p class="nota">Carregando a folha em uso…</p>');
    const F = await lerFolha();
    let abertoCfg = soAjuste;
    const cfgDe = m => (F.modelos[m] = F.modelos[m] || { usadas: [] });
    const salvar = () => gravarFolha(F);
    const desenhar = () => {
      const mod = F.modelo, cfg = cfgDe(mod), g = geoFolha(mod, cfg), N = g.n;
      cfg.usadas = (cfg.usadas || []).filter(i => i >= 0 && i < N);
      const plano = planoFolha(total, cfg.usadas, N), novas = plano.length ? Math.max(...plano.map(p => p.folha)) : 0;
      const nestas = new Set(plano.filter(p => p.folha === 0).map(p => p.pos)), u = new Set(cfg.usadas);
      const cw = Math.max(18, Math.min(132, Math.floor((272 - (g.cols - 1) * 4) / g.cols))), ch = Math.max(12, Math.min(70, Math.round(cw * g.h / g.w)));
      let mapa = '';
      for (let i = 0; i < N; i++) mapa += '<button type="button" class="fp ' + (u.has(i) ? 'usada' : nestas.has(i) ? 'vai' : '') + '" data-fp="' + i + '" style="font-size:' + (cw < 40 ? 9 : 12) + 'px" title="Posição ' + (i + 1) + (u.has(i) ? ' · já usada (clique para liberar)' : ' · livre (clique para marcar como usada)') + '">' + (u.has(i) ? '' : nestas.has(i) ? (plano.findIndex(p => p.folha === 0 && p.pos === i) + 1) : '') + '</button>';
      const campo = (k, rot, step, ed) => '<div class="campo"><label>' + rot + '</label><input type="number" step="' + step + '" min="0" data-fcfg="' + k + '" value="' + g[k] + '"' + (ed ? '' : ' disabled') + '></div>';
      const pers = mod === 'pers', fmts = ['compacta', 'micro'].filter(k => corteFolha(k, g)), comp = !soAjuste && fmts.length > 0, corte = comp ? corteFolha(formato, g) : null;
      const fmt = comp ? '<div class="campo" style="max-width:420px;margin-bottom:8px"><label>Formato da etiqueta</label><select id="fpFmt">' +
        '<option value="inteira"' + (corte ? '' : ' selected') + '>Inteira · ' + nmm(g.w) + ' × ' + nmm(g.h) + ' mm</option>' +
        fmts.map(k => { const c = corteFolha(k, g); return '<option value="' + k + '"' + (corte && formato === k ? ' selected' : '') + '>' + (k === 'micro' ? 'Micro' : 'Compacta') + ' · ' + nmm(c.w) + ' × ' + nmm(c.h) + ' mm' + (k === 'compacta' ? ' (metade da etiqueta)' : '') + '</option>'; }).join('') + '</select>' +
        (corte ? '<p class="nota" style="margin-top:4px">' + (formato === 'micro' ? 'Sai no canto de cima, à esquerda, de cada etiqueta; o resto' : 'Sai na metade esquerda de cada etiqueta; a outra metade') + ' fica em branco (recorte na linha clara). A etiqueta inteira conta como usada.</p>' : '') + '</div>' : '';
      const html = fmt + '<p class="nota">Marque na folha as posições que <strong>já foram usadas</strong> (cinza). ' + (soAjuste ? 'Modelo e margens valem para as suas impressões, em qualquer computador.</p>' : 'As ' + total + ' etiqueta(s) saem nas posições livres, na ordem dos números' +
        (novas ? ', e o restante continua em <strong>' + novas + ' folha(s) nova(s)</strong>' : '') + '. Depois de imprimir, confirme para o sistema guardar quais posições foram usadas.</p>') +
        '<div class="folha-wrap"><div class="folha-mapa" style="grid-template-columns:repeat(' + g.cols + ',' + cw + 'px);grid-auto-rows:' + ch + 'px">' + mapa + '</div><div class="folha-leg">' +
        '<p><strong>' + esc(rotuloFolha(mod, g)) + '</strong></p>' +
        '<p><span class="fp usada"></span> já usada</p><p><span class="fp vai">1</span> vai imprimir aqui</p><p><span class="fp"></span> continua livre</p>' +
        '<p class="nota" style="margin-top:10px">' + (N - cfg.usadas.length) + ' livre(s) nesta folha</p>' +
        '<div class="linha-acoes" style="margin:8px 0;justify-content:flex-start;gap:6px"><button class="btn peq" type="button" id="fpNova">Folha nova</button><button class="btn peq" type="button" id="fpTodas">Marcar todas usadas</button></div>' +
        '<details' + (abertoCfg ? ' open' : '') + '><summary class="nota" style="cursor:pointer">Modelo e margens da folha</summary>' +
        '<div class="campo" style="margin-top:6px"><label>Modelo</label><select id="fpMod">' + Object.keys(MODELOS_FOLHA).map(k => '<option value="' + k + '"' + (k === mod ? ' selected' : '') + '>' + (k === 'pers' ? 'Personalizado' : esc(MODELOS_FOLHA[k].nome) + ' · ' + MODELOS_FOLHA[k].cols * MODELOS_FOLHA[k].rows + ' por folha · ' + nmm(MODELOS_FOLHA[k].w) + ' × ' + nmm(MODELOS_FOLHA[k].h) + ' mm') + '</option>').join('') + '</select></div>' +
        '<p class="nota" style="margin:8px 0 2px">Etiqueta' + (pers ? '' : ' (fixo no modelo)') + '</p><div class="form-grade grade4">' + campo('w', 'Largura (mm)', 0.1, pers) + campo('h', 'Altura (mm)', 0.1, pers) + campo('cols', 'Colunas', 1, pers) + campo('rows', 'Linhas', 1, pers) + '</div>' +
        '<p class="nota" style="margin:8px 0 2px">Margens (mm)</p><div class="form-grade grade4">' + campo('top', 'Superior', 0.1, true) + campo('left', 'Esquerda', 0.1, true) + campo('gap', 'Entre colunas', 0.1, true) + campo('gapY', 'Entre linhas', 0.1, true) + '</div>' +
        '<p class="nota">' + (pers ? 'Meça a folha com régua (margens a partir da borda do papel até a 1ª etiqueta). ' : 'Padrão Maxprint A4354: superior ' + nmm(MODELOS_FOLHA.a4354.top) + ', esquerda ' + nmm(MODELOS_FOLHA.a4354.left) + ', entre colunas ' + nmm(MODELOS_FOLHA.a4354.gap) + ' mm. ') + 'Imprima a folha de teste numa folha comum, coloque contra a luz sobre a folha de etiquetas e ajuste se precisar.</p>' +
        '<div class="linha-acoes" style="margin:6px 0;justify-content:flex-start;gap:6px"><button class="btn peq" type="button" id="fpTeste">Imprimir folha de teste</button><button class="btn peq" type="button" id="fpPadrao">Voltar ao padrão</button></div></details></div></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="fpCanc">Cancelar</button><button class="btn prim" type="button" id="fpImp">' + (soAjuste ? 'Guardar folha' : 'Imprimir ' + total + ' etiqueta(s)') + '</button></div>';
      abrirModal('Folha adesiva A4 · ' + rotuloFolha(mod, g), html);
      $('#modal details').ontoggle = e => { abertoCfg = e.target.open; };
      $$('[data-fp]').forEach(b => b.onclick = () => { const i = +b.dataset.fp; cfg.usadas = u.has(i) ? cfg.usadas.filter(x => x !== i) : cfg.usadas.concat(i); desenhar(); });
      $('#fpNova').onclick = () => { cfg.usadas = []; desenhar(); };
      $('#fpTodas').onclick = () => { cfg.usadas = Array.from({ length: N }, (_, i) => i); desenhar(); };
      if ($('#fpFmt')) $('#fpFmt').onchange = () => { formato = $('#fpFmt').value; setTimeout(desenhar, 0); };
      $('#fpMod').onchange = () => { F.modelo = $('#fpMod').value; salvar(); setTimeout(desenhar, 0); };
      $$('[data-fcfg]').forEach(x => x.onchange = () => { const v = num(x.value); if (x.value !== '' && v >= 0) { cfg[x.dataset.fcfg] = v; salvar(); } setTimeout(desenhar, 0); });
      $('#fpPadrao').onclick = () => { (pers ? CAMPOS_TAM.concat(CAMPOS_MG) : CAMPOS_MG).forEach(k => { delete cfg[k]; }); salvar(); desenhar(); };
      $('#fpTeste').onclick = () => imprimirFolhaEtiquetas(tipo, [], [], g, true);
      $('#fpCanc').onclick = fecharModal;
      $('#fpImp').onclick = async () => {
        if (soAjuste) { const ok = await salvar(); if (ok) fecharModal(); toast(ok ? 'Folha guardada.' : 'Não consegui guardar a folha. Tente de novo.', ok ? 'ok' : 'erro'); return; }
        if (!imprimirFolhaEtiquetas(tipo, lista, plano, g, false, corte, usa)) return;
        const ult = novas ? plano.filter(p => p.folha === novas).map(p => p.pos) : cfg.usadas.concat([...nestas]);
        const depois = ult.length >= N ? [] : ult;
        abrirModal('A impressão saiu certa?', '<p>Se as etiquetas saíram nas posições certas, confirme para o sistema guardar a folha' + (novas ? ' (a última folha impressa)' : '') + ' com <strong>' + depois.length + ' posição(ões) usada(s)</strong>' +
          (depois.length ? '' : ' — a folha acabou, a próxima começa numa folha nova') + '.</p><p class="nota">Se precisar reimprimir, clique em "Não, voltar" e a folha continua como estava.</p>' +
          '<div class="rodape-form"><button class="btn" type="button" id="fpNao">Não, voltar</button><button class="btn prim" type="button" id="fpSim">Sim, guardar a folha</button></div>', 'peq');
        $('#fpNao').onclick = () => desenhar();
        $('#fpSim').onclick = async () => {
          cfg.usadas = depois; const ok = await salvar();
          fecharModal(); toast(ok ? 'Folha guardada: ' + (N - depois.length) + ' etiqueta(s) livre(s) para a próxima impressão.' : 'Não consegui guardar a folha. Marque as posições na próxima vez.', ok ? 'ok' : 'erro');
        };
      };
    };
    desenhar();
  }
  function imprimirFolhaEtiquetas(tipo, lista, plano, g, teste, corte, usa) {
    const w = window.open('', '_blank');
    if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return false; }
    const logo = new URL('assets/tpc-logo-azul.png', location.href).href;
    const todas = []; const gE = corte ? Object.assign({}, g, corte) : g;
    lista.forEach(l => { const h = htmlLayout(layoutEtq(tipo, l, gE.w, gE.h, usa), gE.w, gE.h, logo); for (let i = 0; i < l.copias; i++) todas.push(h); });
    const folhas = [];
    plano.forEach((p, k) => { (folhas[p.folha] = folhas[p.folha] || []).push({ pos: p.pos, h: todas[k] }); });
    if (teste) folhas[0] = Array.from({ length: g.n }, (_, i) => ({ pos: i, h: '<div class="tst">' + (i + 1) + (g.h >= 15 ? '<br><small>' + nmm(g.w) + ' × ' + nmm(g.h) + ' mm</small>' : '') + '</div>' }));
    const pag = (itens) => '<div class="pg">' + itens.map(it => {
      const c = it.pos % g.cols, r = Math.floor(it.pos / g.cols);
      const x = g.left + c * (g.w + g.gap), y = g.top + r * (g.h + g.gapY);
      return '<div class="e' + (teste ? ' borda' : '') + '" style="left:' + x.toFixed(2) + 'mm;top:' + y.toFixed(2) + 'mm' + (corte && !teste ? ';width:' + gE.w.toFixed(2) + 'mm;height:' + gE.h.toFixed(2) + 'mm;border-right:.15mm dashed #c8c8c8' + (gE.h < g.h ? ';border-bottom:.15mm dashed #c8c8c8' : '') : '') + '">' + it.h + '</div>';
    }).join('') + '</div>';
    w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Etiquetas · folha adesiva A4 · TPC</title><style>' +
      '@page{size:A4;margin:0}*{-webkit-print-color-adjust:exact;print-color-adjust:exact;box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,Helvetica,sans-serif;color:#111}' +
      '.pg{position:relative;width:210mm;height:297mm;overflow:hidden;break-after:page}.pg:last-child{break-after:auto}' +
      '.e{position:absolute;width:' + g.w + 'mm;height:' + g.h + 'mm;overflow:hidden}' + CSS_EV +
      '.e.borda{display:flex;align-items:center;justify-content:center}' +
      '.e.borda{outline:.2mm solid #0047bb;outline-offset:-.1mm;justify-content:center}.tst{text-align:center;font-size:10pt;font-weight:700;color:#0047bb}.tst small{font-weight:400;color:#626261}' +
      'p.n{position:fixed;top:2mm;left:0;right:0;text-align:center;font-size:9pt;color:#626261}@media print{p.n{display:none}}' +
      '</style></head><body><p class="n">' + (teste ? 'Folha de teste: imprima em papel comum e compare com a folha de etiquetas contra a luz' : todas.length + ' etiqueta(s) em ' + folhas.length + ' folha(s)') + ' · imprima em 100% (tamanho real), sem ajustar à página</p>' +
      folhas.map(pag).join('') + '<script>window.onload=()=>setTimeout(()=>window.print(),400)<\/script></body></html>');
    w.document.close();
    return true;
  }
  const LOGO_ZPL = {};
  function logoZPL(W) {
    if (LOGO_ZPL[W] != null) return Promise.resolve(LOGO_ZPL[W]);
    return new Promise(res => {
      const img = new Image();
      img.onload = () => {
        const H = Math.round(img.height * W / img.width), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, W, H); cx.drawImage(img, 0, 0, W, H);
        const px = cx.getImageData(0, 0, W, H).data, bpr = Math.ceil(W / 8); let hex = '';
        for (let y = 0; y < H; y++) for (let b = 0; b < bpr; b++) { let v = 0; for (let k = 0; k < 8; k++) { const x = b * 8 + k; if (x < W) { const i = (y * W + x) * 4; if ((px[i] + px[i + 1] + px[i + 2]) / 3 < 160) v |= 128 >> k; } } hex += v.toString(16).toUpperCase().padStart(2, '0'); }
        LOGO_ZPL[W] = '^GFA,' + bpr * H + ',' + bpr * H + ',' + bpr + ',' + hex + '^FS'; res(LOGO_ZPL[W]);
      };
      img.onerror = () => res('');
      img.src = new URL('assets/tpc-logo-azul.png', location.href).href;
    });
  }
  const zt = v => String(v == null ? '' : v).replace(/[\^~]/g, ' ');
  function imprimirEtiquetas(lista) {
    abrirEtiquetas('patrimonio', lista.map(u => ({ cod: u.pat, desc: u.desc, modelo: u.modelo || '', serie: u.serie || '', epc: ehEPC((C.mapa[u.cod] || {}).fam), eq: ehEQ((C.mapa[u.cod] || {}).fam), copias: 1 })), 'Etiquetas de patrimônio');
  }

  // ------------------------------------------------------------------ ASSINATURA NA TELA (aceite da entrega de EPI)
  function textoDeclaracao(pessoa, itens, data, motivo) {
    return 'Eu, ' + pessoa + ', declaro que recebi em ' + fmtD(data) + ' da Pronto Express Logística S.A. (TPC), gratuitamente, os EPIs abaixo' +
      (motivo ? ' (motivo: ' + motivo.toLowerCase() + ')' : '') + ': ' + itens.map(i => { const m = C.mapa[i.codigo]; return qtd(i.quantidade) + ' ' + m.un + ' ' + m.desc + (i.ca ? ' (CA ' + i.ca + ')' : ''); }).join('; ') +
      '. Comprometo-me a usá-los apenas para a finalidade a que se destinam, responsabilizar-me por sua guarda e conservação, comunicar qualquer alteração que os torne impróprios ao uso e devolvê-los quando solicitado, conforme a NR-6.';
  }
  function textoTermo(pessoa, itens, data, prevista, frente) {
    return 'Eu, ' + pessoa + ', declaro que recebi em ' + fmtD(data) + ' da Pronto Express Logística S.A. (TPC), por empréstimo' + (frente ? ', como responsável pela equipe / frente ' + frente + ',' : '') + ' os itens abaixo, que devolverei até ' + fmtD(prevista) + ': ' +
      itens.map(i => { const m = C.mapa[i.codigo]; return qtd(i.quantidade) + ' ' + m.un + ' ' + m.cod + ' ' + m.desc; }).join('; ') +
      '. Comprometo-me a usá-los somente no trabalho, zelar pela sua guarda e conservação e comunicar imediatamente qualquer dano, perda ou extravio.';
  }
  function coletarAssinatura(pessoa, itens, data, motivo, textoPronto, extra) {
    return new Promise(res => {
      const decl = (textoPronto || textoDeclaracao(pessoa, itens, data, motivo)) + (extra || '');
      abrirModal(textoPronto ? 'Termo de responsabilidade · empréstimo de ' + ABA_EMP[abaEmp()].item : 'Aceite da entrega de EPI', '<p style="font-size:13px;line-height:1.5">' + esc(decl) + '</p>' +
        '<p class="nota">Peça para <strong>' + esc(pessoa) + '</strong> assinar com o dedo (ou caneta) no quadro abaixo.</p>' +
        '<div class="assin-box"><canvas id="assCanvas" width="600" height="220"></canvas><span class="assin-linha">Assinatura de ' + esc(pessoa) + '</span></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="assLimpar">Limpar</button><button class="btn" type="button" id="assCanc">Cancelar</button><button class="btn prim" type="button" id="assOk">Confirmar entrega</button></div>', 'assin', true);
      const A = quadroAssinatura($('#assCanvas'));
      $('#assLimpar').onclick = A.limpar;
      $('#assCanc').onclick = () => { fecharModal(); res(null); };
      $('#assOk').onclick = () => { const img = A.imagem(); if (img) { fecharModal(); res({ imagem: img, declaracao: decl }); } };
    });
  }
  /** quadro de assinatura com o dedo ou a caneta: limpar() e imagem() (PNG pequeno; avisa e devolve '' se não serve) */
  function quadroAssinatura(cv) {
    const ctx = cv.getContext('2d');
    ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1f4d';
    let desenhando = false, tracos = 0, ult = null;
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: (e.clientX - r.left) * cv.width / r.width, y: (e.clientY - r.top) * cv.height / r.height }; };
    cv.addEventListener('pointerdown', e => { desenhando = true; ult = pos(e); cv.setPointerCapture(e.pointerId); e.preventDefault(); });
    cv.addEventListener('pointermove', e => { if (!desenhando) return; const p = pos(e); ctx.beginPath(); ctx.moveTo(ult.x, ult.y); ctx.lineTo(p.x, p.y); ctx.stroke(); ult = p; tracos++; e.preventDefault(); });
    const fim = () => { desenhando = false; };
    cv.addEventListener('pointerup', fim); cv.addEventListener('pointercancel', fim);
    return {
      limpar: () => { ctx.clearRect(0, 0, cv.width, cv.height); tracos = 0; },
      imagem: () => {
        if (tracos < 15) { toast(tracos ? 'A assinatura está muito curta. Peça para assinar de novo.' : 'Falta a assinatura.', 'erro'); return ''; }
        // reduz para caber no banco (máx. ~48 mil caracteres)
        const peq = document.createElement('canvas'); peq.width = 400; peq.height = 147;
        const pc = peq.getContext('2d'); pc.fillStyle = '#ffffff'; pc.fillRect(0, 0, 400, 147); pc.drawImage(cv, 0, 0, 400, 147);
        const img = peq.toDataURL('image/png');
        if (img.length > 47000) { toast('Assinatura muito detalhada. Limpe e assine de forma mais simples.', 'erro'); return ''; }
        return img;
      }
    };
  }

  // ------------------------------------------------------------------ IMPORTAÇÃO DE LANÇAMENTOS MANUAIS (.xlsx / .csv)
  async function lerXlsx(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf), dec = new TextDecoder();
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('O arquivo não é um .xlsx válido.');
    const n = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const arqs = {};
    for (let k = 0; k < n; k++) {
      const metodo = dv.getUint16(p + 10, true), tam = dv.getUint32(p + 20, true);
      const ln = dv.getUint16(p + 28, true), le = dv.getUint16(p + 30, true), lc = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      arqs[dec.decode(u8.subarray(p + 46, p + 46 + ln))] = { metodo, tam, off };
      p += 46 + ln + le + lc;
    }
    async function texto(nome) {
      const a = arqs[nome]; if (!a) return null;
      const ini = a.off + 30 + dv.getUint16(a.off + 26, true) + dv.getUint16(a.off + 28, true);
      const dados = u8.subarray(ini, ini + a.tam);
      if (a.metodo === 0) return dec.decode(dados);
      const out = await new Response(new Blob([dados]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
      return dec.decode(out);
    }
    const xml = s => new DOMParser().parseFromString(s, 'application/xml');
    const tags = (el, t) => Array.from(el.getElementsByTagName(t));
    const ss = [];
    const tSS = await texto('xl/sharedStrings.xml');
    if (tSS) tags(xml(tSS), 'si').forEach(si => ss.push(tags(si, 't').map(t => t.textContent).join('')));
    const wb = xml(await texto('xl/workbook.xml'));
    const rels = {};
    tags(xml(await texto('xl/_rels/workbook.xml.rels')), 'Relationship').forEach(r => { rels[r.getAttribute('Id')] = r.getAttribute('Target'); });
    const planilhas = {};
    for (const sh of tags(wb, 'sheet')) {
      let alvo = rels[sh.getAttribute('r:id')] || '';
      alvo = alvo.startsWith('/') ? alvo.slice(1) : 'xl/' + alvo;
      const t = await texto(alvo); if (!t) continue;
      const linhas = [];
      tags(xml(t), 'row').forEach(row => {
        tags(row, 'c').forEach(c => {
          const ref = c.getAttribute('r') || '';
          const m = ref.match(/^([A-Z]+)(\d+)$/); if (!m) return;
          let col = 0; for (const ch of m[1]) col = col * 26 + ch.charCodeAt(0) - 64;
          const lin = +m[2] - 1, tipo = c.getAttribute('t');
          const v = tags(c, 'v')[0];
          let val = '';
          if (tipo === 's') val = v ? ss[+v.textContent] : '';
          else if (tipo === 'inlineStr') val = tags(c, 't').map(x => x.textContent).join('');
          else if (tipo === 'str' || tipo === 'e') val = v ? v.textContent : '';
          else if (tipo === 'b') val = v ? v.textContent === '1' : '';
          else val = v ? Number(v.textContent) : '';
          (linhas[lin] = linhas[lin] || [])[col - 1] = val;
        });
      });
      planilhas[sh.getAttribute('name')] = Array.from(linhas, l => Array.from(l || [], x => x === undefined ? '' : x));
    }
    return planilhas;
  }

  function lerCsv(txt) {
    const sep = (txt.split('\n')[0].match(/;/g) || []).length >= (txt.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
    const linhas = []; let campo = '', linha = [], aspas = false;
    for (let i = 0; i < txt.length; i++) {
      const ch = txt[i];
      if (aspas) { if (ch === '"' && txt[i + 1] === '"') { campo += '"'; i++; } else if (ch === '"') aspas = false; else campo += ch; }
      else if (ch === '"') aspas = true;
      else if (ch === sep) { linha.push(campo); campo = ''; }
      else if (ch === '\n') { linha.push(campo.replace(/\r$/, '')); linhas.push(linha); linha = []; campo = ''; }
      else campo += ch;
    }
    if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
    return { 'CSV': linhas };
  }

  function dataImp(v) {
    if (v === '' || v == null) return '';
    if (typeof v === 'number') { const d = new Date(Math.round((v - 25569) * 864e5)); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
    const s = String(v).trim();
    let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
    if (m) { const a = m[3].length === 2 ? '20' + m[3] : m[3]; return a + '-' + pad(+m[2]) + '-' + pad(+m[1]); }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[0] : 'inválida';
  }

  const IMPORTAVEIS = ['E01', 'E02', 'E03', 'E04', 'S01', 'S02', 'D01', 'D02', 'T01'];
  function prepararImportacao(planilhas) {
    const norm = s => String(s == null ? '' : s).trim().toLowerCase();
    let linhas = null;
    for (const nome of ['Lançamentos'].concat(Object.keys(planilhas))) {
      const ls = planilhas[nome]; if (!ls) continue;
      const h = ls.findIndex(l => l && norm(l[0]) === 'nº da ficha');
      if (h >= 0) { linhas = { cab: ls[h].map(norm), dados: ls.slice(h + 1), base: h + 2, aba: nome }; break; }
    }
    if (!linhas) throw new Error('Não encontrei a aba "Lançamentos" com a coluna "Nº da ficha". Use a planilha TPC_Solicitacao_Material.xlsx.');
    const col = nome => linhas.cab.findIndex(c => c.startsWith(norm(nome)));
    const colEx = nome => linhas.cab.findIndex(c => c === norm(nome));
    const ix = {
      ficha: col('Nº da ficha'), data: col('Data'), tipo: col('Tipo'), cod: col('Código'), desc: col('Descrição'), q: col('Quantidade'),
      pessoa: col('Entregue a'), dest: col('Destino'), atend: col('Atendido por'), nf: col('NF'), forn: col('Fornecedor'),
      vu: col('Valor unitário'), lote: col('Lote'), val: col('Validade'), just: col('Justificativa'), obs: col('Observação'),
      loc: colEx('Local'), locDest: colEx('Local destino'), ca: colEx('CA'), motivo: colEx('Motivo')
    };
    const porDesc = {}; C.mats.forEach(m => { porDesc[norm(m.desc)] = m; });
    const pessoas = new Set(C.pessoas.filter(p => p.ativo).map(p => norm(p.nome)));
    const destinos = new Set(C.destinos.filter(d => d.ativo).flatMap(d => [norm(d.nome), norm(d.cod)]));
    const tiposOk = { 'saída': 'Saída', 'saida': 'Saída', 'devolução': 'Devolução', 'devolucao': 'Devolução', 'entrada': 'Entrada', 'ajuste +': 'Ajuste +', 'ajuste -': 'Ajuste -', 'ajuste −': 'Ajuste -', 'transferência': 'Transferência', 'transferencia': 'Transferência',
      'descarte': 'Descarte', 'devolução p/ descarte': 'Devolução p/ descarte', 'devolucao p/ descarte': 'Devolução p/ descarte' };
    const itens = [];
    linhas.dados.forEach((l, k) => {
      const g = i => i >= 0 && l ? l[i] : '';
      const txt = i => String(g(i) == null ? '' : g(i)).trim();
      const ficha = txt(ix.ficha);
      if (!l || (!ficha && !txt(ix.cod) && !txt(ix.desc) && !txt(ix.q))) return;
      if (norm(ficha) === 'exemplo') return;
      const codTxt = txt(ix.tipo).slice(0, 3).toUpperCase();
      const it = { linha: linhas.base + k, ficha, data: dataImp(g(ix.data)), tipo: MOVS[codTxt] ? MOVS[codTxt][1] : (tiposOk[norm(g(ix.tipo))] || txt(ix.tipo)), mov: MOVS[codTxt] ? codTxt : '', q: num(g(ix.q)),
        pessoa: txt(ix.pessoa), dest: txt(ix.dest), atend: txt(ix.atend), nf: txt(ix.nf), forn: txt(ix.forn), vu: num(g(ix.vu)),
        lote: txt(ix.lote), validade: dataImp(g(ix.val)), just: txt(ix.just), obs: txt(ix.obs), erros: [],
        loc: txt(ix.loc).toUpperCase(), locDest: txt(ix.locDest).toUpperCase(), ca: txt(ix.ca), motivo: txt(ix.motivo) };
      it.mat = txt(ix.cod) ? C.mapa[txt(ix.cod).toUpperCase()] : porDesc[norm(g(ix.desc))];
      const e = it.erros;
      if (!ficha) e.push('sem Nº da ficha');
      if (!it.data || it.data === 'inválida') e.push('data inválida'); else if (it.data > C.hoje) e.push('data futura');
      if (it.mat && !it.mov) it.mov = codMovDe({ 'Tipo': it.tipo, 'NF': it.nf, 'Fornecedor': it.forn, 'Justificativa': it.just, 'Família': it.mat.fam, 'Local': it.loc });
      if (!IMPORTAVEIS.includes(it.mov)) e.push('tipo inválido (use E01, E02, E03, E04, S01, S02, D01, D02 ou T01)'); else if (!podeMov(it.mov)) e.push('seu perfil não lança ' + it.mov);
      if (it.mov === 'E01' && (!it.nf || !it.forn)) e.push('E01 exige NF e fornecedor');
      if (it.mov === 'S01' && it.mat && it.mat.ent) e.push('EPI e acessório de EPI são S02');
      if (it.mov === 'S02' && it.mat && !it.mat.ent) e.push('S02 só para EPI e acessório de EPI');
      if (it.mov === 'E04' && it.mat && !it.mat.epi) e.push('E04 só para EPI');
      if (it.mov === 'E04') it.loc = 'HIGIENIZACAO';
      if (!it.mat) e.push(txt(ix.cod) ? 'código ' + txt(ix.cod) + ' não existe' : 'material não encontrado: "' + txt(ix.desc) + '"');
      else if (!it.mat.ativo && it.tipo !== 'Ajuste -') e.push('material inativo');
      if (!(it.q > 0)) e.push('quantidade inválida');
      if (it.tipo === 'Saída' && !it.pessoa) e.push('falta "Entregue a"');
      if (it.tipo === 'Saída' && !it.dest && !(it.mat && it.mat.ent)) e.push('falta centro de custo');
      if (it.tipo === 'Devolução' && !it.pessoa) e.push('falta "Devolvido por"');
      if (it.pessoa && !pessoas.has(norm(it.pessoa))) e.push('pessoa "' + it.pessoa + '" não cadastrada');
      if (it.dest && !destinos.has(norm(it.dest)) && !(it.tipo === 'Entrega histórica' && C.ccDe(it.dest))) e.push('centro de custo "' + it.dest + '" não cadastrado ou inativo');
      if (it.tipo.startsWith('Ajuste') && !it.just) e.push('ajuste sem justificativa');
      if (it.tipo === 'Entrada' && it.mat && it.mat.val && (!it.validade || it.validade === 'inválida')) e.push('informe a validade');
      if (it.loc && !C.mapaLoc[it.loc]) e.push('local "' + it.loc + '" não cadastrado');
      if (it.mat && it.mat.epi && (it.tipo === 'Entrada' || it.tipo === 'Saída')) {
        if (it.ca && it.mat.caPadrao && it.ca !== it.mat.caPadrao) e.push('CA ' + it.ca + ' não é o CA do material (' + it.mat.caPadrao + '): outro CA = outro código');
        it.ca = it.ca || it.mat.caPadrao;
        if (!it.ca) { /* EPI sem CA no cadastro: permitido */ }
        else if (!C.mapaCA[it.ca]) e.push('CA ' + it.ca + ' não cadastrado');
        else if (it.tipo === 'Saída' && C.mapaCA[it.ca].validade && C.mapaCA[it.ca].validade < it.data) e.push('CA ' + it.ca + ' vencido');
        if (it.tipo === 'Saída' && it.motivo && !MOTIVOS_EPI.includes(it.motivo)) e.push('motivo inválido (use: ' + MOTIVOS_EPI.join(', ') + ')');
      }
      if (it.tipo === 'Saída' && it.mat && it.mat.ent && !it.dest) it.dest = DESTINO_EPI;
      if (it.tipo === 'Descarte' && !it.just) e.push('descarte sem motivo (coluna Justificativa)');
      if (it.tipo === 'Devolução p/ descarte' && !it.pessoa) e.push('falta "Devolvido por"');
      if (it.tipo === 'Transferência') {
        if (!it.locDest) e.push('falta "Local destino"');
        else if (!C.mapaLoc[it.locDest]) e.push('local destino "' + it.locDest + '" não cadastrado');
        else if (it.locDest === it.loc) e.push('origem e destino iguais');
      }
      if (it.pessoa) { const p = C.pessoas.find(x => norm(x.nome) === norm(it.pessoa)); if (p) it.pessoa = p.nome; }
      if (it.dest) { const d = C.ccDe(it.dest); if (d) it.dest = d.cod; }
      itens.push(it);
    });
    if (!itens.length) throw new Error('A planilha não tem lançamentos preenchidos (a linha de EXEMPLO é ignorada).');

    // agrupa por ficha (mesma ficha, data, tipo, pessoa, destino...)
    const grupos = [], mapa = {};
    itens.forEach(it => {
      const k = [it.ficha, it.data, it.mov, it.pessoa, it.dest, it.atend, it.nf, it.forn, it.just, it.obs, it.motivo].join('|');
      if (!mapa[k]) { mapa[k] = { ficha: it.ficha, data: it.data, tipo: it.tipo, mov: it.mov, pessoa: it.pessoa, dest: it.dest, atend: it.atend, nf: it.nf, forn: it.forn, just: it.just, obs: it.obs, motivo: it.motivo, itens: [] }; grupos.push(mapa[k]); }
      mapa[k].itens.push(it);
    });
    const SIN = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0, 'Descarte': -1, 'Devolução p/ descarte': 0 };
    grupos.sort((a, b) => a.data.localeCompare(b.data) || (SIN[b.tipo] || 0) - (SIN[a.tipo] || 0) || a.ficha.localeCompare(b.ficha, 'pt-BR', { numeric: true }));

    // fichas já lançadas
    const ja = new Set(C.movs.filter(m => m.ativo && m.req).map(m => m.tipo + '|' + norm(m.req)));
    grupos.forEach(g => { if (ja.has(g.tipo + '|' + norm('Ficha ' + g.ficha))) g.itens.forEach(it => it.erros.push('ficha ' + g.ficha + ' (' + g.tipo + ') já foi lançada')); });

    // saldo POR LOCAL simulado na ordem de gravação (mesma regra do servidor para escolher o local quando vazio)
    const saldo = {}; C.mats.forEach(m => { saldo[m.cod] = Object.assign({}, m.locs); });
    grupos.forEach(g => g.itens.forEach(it => {
      if (!it.mat || !(g.tipo in SIN)) return;
      if (g.tipo === 'Devolução p/ descarte') { it.loc = ''; return; }
      const sl = saldo[it.mat.cod];
      const transf = g.tipo === 'Transferência';
      if (!it.loc) {
        if (SIN[g.tipo] > 0) it.loc = it.mat.local;
        else { const com = Object.keys(sl).filter(k => sl[k] > 1e-9); it.loc = com.length === 1 ? com[0] : ((sl[it.mat.local] || 0) > 1e-9 ? it.mat.local : ''); }
        if (!it.loc) { it.erros.push('informe o local (o material está em mais de um local ou não tem endereço fixo na estratégia)'); return; }
      }
      const disp = sl[it.loc] || 0;
      if ((SIN[g.tipo] < 0 || transf) && it.q > disp + 1e-9) it.erros.push('saldo insuficiente em ' + it.loc + ' (' + qtd(Math.max(disp, 0)) + ' ' + it.mat.un + ')');
      sl[it.loc] = Math.round((disp + (transf ? -1 : SIN[g.tipo]) * it.q) * 1000) / 1000;
      if (transf && it.locDest) sl[it.locDest] = Math.round(((sl[it.locDest] || 0) + it.q) * 1000) / 1000;
      it.saldoApos = sl[it.loc];
    }));
    return { aba: linhas.aba, itens, grupos, erros: itens.filter(i => i.erros.length).length };
  }

  function abrirImportacao() {
    abrirModal('Importar lançamentos manuais',
      '<p class="nota">Escolha a planilha <strong>TPC_Solicitacao_Material.xlsx</strong> preenchida (aba "Lançamentos"). Nada é gravado antes de você conferir a prévia e confirmar.</p>' +
      '<div class="campo"><label>Arquivo (.xlsx ou .csv)</label><input type="file" id="impArq" accept=".xlsx,.csv"></div>' +
      '<div id="impPrev" style="margin-top:14px"></div>');
    $('#impArq').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      const box = $('#impPrev');
      box.innerHTML = '<p class="nota">Lendo o arquivo…</p>';
      let P;
      try {
        const planilhas = /\.csv$/i.test(f.name) ? lerCsv(await f.text()) : await lerXlsx(await f.arrayBuffer());
        P = prepararImportacao(planilhas);
      } catch (err) { box.innerHTML = '<p class="msg erro" style="box-shadow:none">' + esc(err.message) + '</p>'; return; }
      const nFichas = new Set(P.grupos.map(g => g.ficha + '|' + g.tipo)).size;
      box.innerHTML = (P.erros ? '<p class="msg erro" style="box-shadow:none">' + P.erros + ' linha(s) com problema. Corrija na planilha e escolha o arquivo de novo. Nada foi gravado.</p>'
        : '<p class="msg ok" style="box-shadow:none">Tudo certo: ' + nFichas + ' ficha(s), ' + P.itens.length + ' item(ns). Confira e confirme.</p>') +
        '<div class="tab-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th class="sem-ordem">Linha</th><th class="sem-ordem">Ficha</th><th class="sem-ordem">Data</th><th class="sem-ordem">Tipo</th><th class="sem-ordem">Material</th><th class="sem-ordem">Local</th><th class="sem-ordem num">Qtd.</th><th class="sem-ordem">Pessoa / destino</th><th class="sem-ordem num">Saldo no local após</th><th class="sem-ordem">Situação</th></tr></thead><tbody>' +
        P.grupos.map(g => g.itens.map(it => '<tr><td class="nota">' + it.linha + '</td><td>' + esc(g.ficha) + '</td><td>' + fmtD(g.data) + '</td><td><span class="selo ' + tipoClasse(g.tipo) + '">' + esc(g.mov ? rotMov(g.mov) : g.tipo) + '</span></td>' +
          '<td>' + (it.mat ? '<strong>' + esc(it.mat.cod) + '</strong> ' + esc(it.mat.desc) : '—') + '</td><td>' + esc(g.tipo === 'Transferência' ? (it.loc || '?') + ' → ' + (it.locDest || '?') : (it.loc || '—')) + '</td><td class="num">' + qtd(it.q) + (it.mat ? ' ' + esc(it.mat.un) : '') + '</td>' +
          '<td>' + esc([g.pessoa, g.dest].filter(Boolean).join(' · ')) + '</td><td class="num">' + (it.saldoApos == null ? '—' : qtd(it.saldoApos)) + '</td>' +
          '<td>' + (it.erros.length ? '<span style="color:var(--red);font-weight:600">⚠ ' + esc(it.erros.join('; ')) + '</span>' : '<span class="selo ok">OK</span>') + '</td></tr>').join('')).join('') +
        '</tbody></table></div>' +
        '<p class="nota">Você (' + esc(C.eu.nome) + ') fica como responsável no sistema; o "Atendido por" e o nº da ficha ficam registrados no lançamento.</p>' +
        '<div class="rodape-form"><button class="btn" type="button" id="impCanc">Cancelar</button><button class="btn prim" type="button" id="impOk"' + (P.erros ? ' disabled' : '') + '>Importar ' + P.itens.length + ' item(ns)</button></div>';
      $('#impCanc').onclick = fecharModal;
      $('#impOk').onclick = async ev => {
        const grupos = P.grupos.map(g => ({
          mov: g.mov, tipo: g.tipo, data: g.data, pessoa: g.pessoa, destino: g.dest, nf: g.nf, fornecedor: g.forn, requisicao: 'Ficha ' + g.ficha,
          justificativa: g.just, observacao: ['Lançamento manual', g.atend && 'atendido por ' + g.atend, g.obs].filter(Boolean).join(' · '),
          motivo: g.tipo === 'Saída' && g.itens.some(it => it.mat.ent) ? (g.motivo || 'Troca por desgaste') : '',
          aceite: g.tipo === 'Saída' && g.itens.some(it => it.mat.ent) ? 'Ficha física nº ' + g.ficha : '',
          itens: g.itens.map(it => ({ codigo: it.mat.cod, quantidade: it.q, valorUnitario: it.vu, lote: it.lote, validade: it.validade === 'inválida' ? '' : it.validade, local: it.loc, localDestino: it.locDest, ca: it.ca || '' }))
        }));
        const r = await gravar('importarLancamentos', { grupos }, ev.target, r => 'Importação concluída: ' + r.ids.length + ' lançamento(s) de ' + nFichas + ' ficha(s).');
        if (r) fecharModal();
        else if (!$('#impOk')) return;
      };
    };
  }

  // ------------------------------------------------------------------ INVENTÁRIO
  // sugestão de endereço para guardar (estratégia desligada): endereço fixo → onde já tem saldo → endereço vazio da mesma área
  function sugerirEndereco(m) {
    const at = c => C.mapaLoc[c] && C.mapaLoc[c].ativo && C.mapaLoc[c].tipoLoc === 'Armazenagem';
    if (m.local && at(m.local)) return { cod: m.local, motivo: 'endereço fixo da estratégia' };
    const com = Object.keys(m.locs).filter(k => m.locs[k] > 1e-9 && at(k)).sort((a, b) => m.locs[b] - m.locs[a]);
    if (com.length) return { cod: com[0], motivo: 'já tem saldo deste material' };
    const ocup = {}; C.mats.forEach(x => Object.keys(x.locs).forEach(k => { if (x.locs[k] > 1e-9) ocup[k] = true; }));
    const fam = C.mats.find(x => x.fam === m.fam && x.local && C.mapaLoc[x.local]);
    const area = fam ? C.mapaLoc[fam.local].area : '';
    const livre = C.locais.filter(l => l.ativo && l.tipoLoc === 'Armazenagem' && (l.partes.length || l.prat !== '') && !ocup[l.cod]).sort((a, b) => (b.area === area) - (a.area === area) || a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }))[0];
    return livre ? { cod: livre.cod, motivo: 'endereço vazio' + (livre.area === area ? ' na área da família' : '') } : { cod: '', motivo: '' };
  }
  // lista de separação: endereços com saldo de cada item (maior saldo primeiro)
  function imprimirSeparacao(doc, para, itens, prontas) {
    const w = window.open('', '_blank');
    if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return; }
    const linhas = prontas ? prontas.slice() : []; // prontas: linhas das tarefas de estoque (endereço e lote já definidos)
    itens.forEach(i => {
      const m = C.mapa[i.codigo]; if (!m) return;
      const pl = ctlSaida(m) ? planoSaida(m, i.q, { cru: true }) : null;
      if (pl && pl.partes.length) {
        pl.partes.forEach(p => linhas.push({ loc: p.loc, m, q: p.q, saldo: m.locs[p.loc] || 0, lote: loteLig() ? (p.lote || 's/ lote') + (p.val ? ' · val ' + fmtCurto(p.val) : '') : '' }));
        if (pl.falta > 1e-9) linhas.push({ loc: 'SEM SALDO', m, q: pl.falta, saldo: 0 });
        return;
      }
      let resta = i.q;
      Object.keys(m.locs).filter(k => m.locs[k] > 1e-9).sort((a, b) => m.locs[b] - m.locs[a]).forEach(k => {
        if (resta <= 1e-9) return;
        const t = Math.min(resta, m.locs[k]); resta -= t;
        linhas.push({ loc: k, m, q: t, saldo: m.locs[k] });
      });
      if (resta > 1e-9) linhas.push({ loc: 'SEM SALDO', m, q: resta, saldo: 0 });
    });
    linhas.sort((a, b) => a.loc.localeCompare(b.loc, 'pt-BR', { numeric: true }));
    w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Separação ' + esc(doc) + '</title><style>@page{size:A4;margin:10mm}body{font-family:Raleway,Arial,sans-serif;font-size:10pt;color:#1d1d1b}' +
      'h1{font-size:14pt;color:#0047bb;margin:0}table{width:100%;border-collapse:collapse;margin-top:8px}th{background:#0047bb;color:#fff;text-align:left;padding:4px}td{border-bottom:1px solid #ccc;padding:6px 4px}td.n{text-align:right}td.q{width:22mm;border:1px solid #999}</style></head><body>' +
      '<h1>Lista de separação · ' + esc(doc) + '</h1><p>' + esc(para) + ' · ordenada por endereço</p><table><thead><tr><th>Endereço</th><th>Código</th><th>Material</th><th>Separar</th><th>UN</th><th>Saldo no endereço</th><th>Separado</th></tr></thead><tbody>' +
      linhas.map(l => '<tr><td><strong>' + esc(l.loc) + '</strong></td><td>' + esc(l.m.cod) + (l.tarefa ? '<br><small>' + esc(l.tarefa) + '</small>' : '') + '</td><td>' + esc(l.m.desc) + (l.lote ? '<br><small>Lote ' + esc(l.lote) + '</small>' : '') + '</td><td class="n"><strong>' + qtd(l.q) + '</strong></td><td>' + esc(l.m.un) + '</td><td class="n">' + qtd(l.saldo) + '</td><td class="q"></td></tr>').join('') +
      '</tbody></table><p style="margin-top:14px">Separado por: ______________________ Data: ___/___/______</p><script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>');
    w.document.close();
  }

  // ------------------------------------------------------------------ FECHAMENTO MENSAL
  function compDe(ymd) {
    const civil = (C.cfg['Tipo de fechamento'] || 'Período de medição') === 'Mês civil';
    const dia = Math.round(num(C.cfg['Dia de início do período de medição'])) || 1;
    if (civil || dia <= 1 || +ymd.slice(8, 10) < dia) return ymd.slice(0, 7);
    return somaDias(ymd.slice(0, 8) + '01', 32).slice(0, 7);
  }
  function periodoDe(comp) {
    const civil = (C.cfg['Tipo de fechamento'] || 'Período de medição') === 'Mês civil';
    const dia = Math.round(num(C.cfg['Dia de início do período de medição'])) || 1;
    const [y, m] = comp.split('-').map(Number);
    const f = (yy, mm, dd) => { const d = new Date(yy, mm - 1, dd, 12); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
    if (civil || dia <= 1) return { ini: f(y, m, 1), fim: f(y, m + 1, 0) };
    return { ini: f(y, m - 1, dia), fim: f(y, m, dia - 1) };
  }
  function proxComp(comp) { const [y, m] = comp.split('-').map(Number); const d = new Date(y, m, 1, 12); return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
  function renderFechamento() {
    const el = $('#aba-fechamento');
    const F = C.fechamentos, fech = F.filter(f => f.status === 'Fechado').sort((a, b) => a.comp.localeCompare(b.comp));
    const ult = fech[fech.length - 1];
    const sug = UI.fechComp || (ult ? proxComp(ult.comp) : compDe(somaDias(C.hoje, -35)));
    const p = periodoDe(sug);
    const tipoTxt = (C.cfg['Tipo de fechamento'] || 'Período de medição') + ((C.cfg['Tipo de fechamento'] || 'Período de medição') === 'Mês civil' ? '' : ' (início dia ' + (C.cfg['Dia de início do período de medição'] || 26) + ')');
    const t = tabela('fech', [
      { t: 'Competência', k: r => r.comp, h: r => '<strong>' + esc(r.comp.slice(5) + '/' + r.comp.slice(0, 4)) + '</strong>' },
      { t: 'Período', k: r => r.ini, h: r => fmtD(r.ini) + ' a ' + fmtD(r.fim) },
      { t: 'Situação', k: r => r.status, h: r => r.status === 'Fechado' ? '<span class="selo ok">Fechado</span>' : '<span class="selo repor">Reaberto</span>' + (r.reabJust ? '<br><span class="nota">' + esc(r.reabPor + ': ' + r.reabJust) + '</span>' : '') },
      { t: 'Estoque no fim', num: 1, k: r => r.valor, h: r => brl(r.valor) },
      { t: 'Entradas', num: 1, k: r => r.entradas, h: r => brl(r.entradas) },
      { t: 'Consumo', num: 1, k: r => r.consumo, h: r => '<strong>' + brl(r.consumo) + '</strong>' },
      { t: 'Descarte', num: 1, k: r => r.descarte, h: r => brl(r.descarte) },
      { t: 'Ajustes inv.', num: 1, k: r => r.ajustes, h: r => brl(r.ajustes) },
      { t: 'Fechado por', k: r => r.por, h: r => esc(r.por) + '<br><span class="nota">' + fmtD(dataStr(r.em)) + '</span>' }
    ], F, { ordem: { c: 0, d: -1 }, clique: r => abrirFechamento(r) });
    el.innerHTML = '<h2 class="secao">Fechamento mensal</h2>' +
      '<p class="nota">Tipo: <strong>' + esc(tipoTxt) + '</strong> (Administração → Configurações). Fechar grava a foto do saldo e do valor do estoque no fim do período e o consumo por centro de custo, e <strong>bloqueia</strong> lançamentos e estornos com data até o fim do período. ' +
      'Os fechamentos são em sequência; só o último pode ser reaberto, pelo administrador, com justificativa.' + (C.fimFechado ? ' Fechado até <strong>' + fmtD(C.fimFechado) + '</strong>.' : ' Nenhum período fechado ainda.') + '</p>' +
      (pode('fechar') ? '<div class="painel"><h3>Fechar período</h3><div class="form-grade">' +
        '<div class="campo"><label>Competência</label>' + (ult ? '<input type="month" id="fComp" value="' + esc(sug) + '" readonly>' : '<input type="month" id="fComp" value="' + esc(sug) + '">') + '<span class="nota">' + (ult ? 'Próxima da sequência.' : 'Escolha o primeiro período a fechar.') + '</span></div>' +
        '<div class="campo"><label>Período</label><input type="text" readonly value="' + fmtD(p.ini) + ' a ' + fmtD(p.fim) + '"></div>' +
        '</div>' + (p.fim >= C.hoje ? '<p class="msg erro" style="box-shadow:none">Este período termina em ' + fmtD(p.fim) + ': só pode ser fechado depois disso.</p>' : '') +
        (C.invAbertos.some(i => i.data <= p.fim) ? '<p class="msg erro" style="box-shadow:none">Há inventário em andamento com data dentro do período. Conclua ou cancele antes.</p>' : '') +
        '<div class="rodape-form">' + (ult ? '<button class="btn" type="button" id="fReabrir">Reabrir ' + esc(ult.comp.slice(5) + '/' + ult.comp.slice(0, 4)) + '</button>' : '') + '<button class="btn prim" type="button" id="fFechar"' + (p.fim >= C.hoje ? ' disabled' : '') + '>Fechar ' + esc(sug.slice(5) + '/' + sug.slice(0, 4)) + '</button></div></div>' : '') +
      '<div style="margin-top:16px" id="tFech">' + t.html + '</div><p class="nota">Clique numa competência para ver o consumo por centro de custo e o saldo do fechamento (com exportação CSV).</p>' +
      (pode('config') ? '<div class="painel" style="margin-top:16px"><h3>Arquivar movimentações antigas</h3><p class="nota">Deixa o site ' + (CFG.nuvem ? 'e o banco de dados leves' : 'e a planilha leves') + ': as movimentações até o fim de uma competência fechada há mais de ' + esc(C.cfg['Meses mantidos no site'] || 12) +
        ' meses vão para a aba <strong>MovArquivo</strong>, e o saldo daquela data vira o saldo de abertura. Nada é apagado. ' + (C.dataBase ? 'Já arquivado até <strong>' + fmtD(C.dataBase) + '</strong>.' : 'Nada arquivado ainda.') + '</p>' +
        '<div class="form-grade"><div class="campo"><label>Arquivar até a competência</label><select id="arqComp"><option value="">Selecione…</option>' +
        fech.filter(f => (!C.dataBase || f.fim > C.dataBase) && f.fim <= somaDias(C.hoje, -30 * (num(C.cfg['Meses mantidos no site']) || 12))).map(f => '<option value="' + f.comp + '">' + f.comp.slice(5) + '/' + f.comp.slice(0, 4) + ' (até ' + fmtD(f.fim) + ')</option>').join('') +
        '</select></div></div><div class="rodape-form"><button class="btn" type="button" id="arqOk">Arquivar</button></div></div>' : '');
    ligarTabela($('#tFech'), t);
    if ($('#fComp') && !ult) $('#fComp').onchange = e => { UI.fechComp = e.target.value; renderFechamento(); };
    if ($('#fFechar')) $('#fFechar').onclick = async e => {
      if (!confirmar('Fechar ' + sug + ' (' + fmtD(p.ini) + ' a ' + fmtD(p.fim) + ')? Lançamentos com data até ' + fmtD(p.fim) + ' ficarão bloqueados.')) return;
      if (await gravar('fecharPeriodo', { competencia: sug }, e.target, r => 'Período ' + r.competencia + ' fechado: estoque ' + brl(r.valorEstoque) + ', consumo ' + brl(r.consumo) + '.')) { UI.fechComp = null; renderFechamento(); }
    };
    if ($('#arqOk')) $('#arqOk').onclick = async e => {
      const c = $('#arqComp').value; if (!c) { toast('Escolha a competência.', 'erro'); return; }
      if (!confirmar('Arquivar as movimentações até o fim de ' + c + '? Elas saem do site (continuam na aba MovArquivo) e o período não poderá mais ser reaberto.')) return;
      if (await gravar('arquivar', { competencia: c }, e.target, r => r.linhas + ' movimentações arquivadas até ' + fmtD(r.ate) + '.')) renderFechamento();
    };
    if ($('#fReabrir')) $('#fReabrir').onclick = async e => {
      const j = window.prompt('Justificativa para reabrir ' + ult.comp + ':');
      if (!j) return;
      if (await gravar('reabrirPeriodo', { competencia: ult.comp, justificativa: j }, e.target, 'Período ' + ult.comp + ' reaberto.')) renderFechamento();
    };
  }
  async function abrirFechamento(f) {
    if (f.status !== 'Fechado') { toast('Período reaberto: feche de novo para gerar a foto.', 'erro'); return; }
    const r = await chamar('fechamento', { competencia: f.comp });
    if (!r || !r.ok) { toast((r && r.erro) || 'Não foi possível carregar o fechamento.', 'erro'); return; }
    const porCC = {};
    r.consumo.forEach(x => { const k = (x['Centro de custo'] || '—') + '|' + x['Nome do centro de custo']; const g = porCC[k] = porCC[k] || { cc: x['Centro de custo'] || '—', nome: x['Nome do centro de custo'], cons: 0, hist: 0, desc: 0, outros: 0 };
      const v = num(x['Valor']); if (x['Tipo'] === 'Consumo') g.cons += v; else if (x['Tipo'] === 'Entrega histórica') g.hist += v; else if (x['Tipo'] === 'Descarte') g.desc += v; else g.outros += v; });
    const lin = Object.values(porCC).sort((a, b) => (b.cons + b.hist) - (a.cons + a.hist));
    const porFam = {}; r.saldo.forEach(x => { porFam[x['Família'] || '—'] = (porFam[x['Família'] || '—'] || 0) + num(x['Valor']); });
    abrirModal('Fechamento ' + f.comp.slice(5) + '/' + f.comp.slice(0, 4) + ' · ' + fmtD(f.ini) + ' a ' + fmtD(f.fim),
      '<div class="kpis" style="margin-top:0">' + kpi('Estoque no fim', brl(f.valor), r.saldo.length + ' linhas (material × endereço)', '') + kpi('Consumo', brl(f.consumo), 'saídas − devoluções + entregas históricas', '') +
      kpi('Entradas', brl(f.entradas), 'E01 + E02', '') + kpi('Descarte', brl(f.descarte), 'ajustes inv. ' + brl(f.ajustes), '') + '</div>' +
      '<h3>Consumo por centro de custo</h3><div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Centro de custo</th><th class="sem-ordem num">Consumo</th><th class="sem-ordem num">Entrega histórica</th><th class="sem-ordem num">Descarte</th><th class="sem-ordem num">Outros</th></tr></thead><tbody>' +
      lin.map(g => '<tr><td><strong>' + esc(g.cc) + '</strong> ' + esc(g.nome) + '</td><td class="num">' + brl(g.cons) + '</td><td class="num">' + brl(g.hist) + '</td><td class="num">' + brl(g.desc) + '</td><td class="num">' + brl(g.outros) + '</td></tr>').join('') +
      '</tbody></table></div><h3 style="margin-top:16px">Estoque no fim por família</h3><div class="tab-wrap"><table><tbody>' +
      Object.keys(porFam).sort((a, b) => porFam[b] - porFam[a]).map(k => '<tr><td>' + esc(k) + '</td><td class="num">' + brl(porFam[k]) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="fCsvC">CSV do consumo</button><button class="btn" type="button" id="fCsvS">CSV do saldo</button></div>', 'largo');
    const cs = (nome, rows) => { if (!rows.length) { toast('Sem linhas.', 'erro'); return; } const cols = Object.keys(rows[0]); csv(nome, cols.map(c => ({ t: c, csv: x => x[c] })), rows); };
    $('#fCsvC').onclick = () => cs('consumo_' + f.comp, r.consumo);
    $('#fCsvS').onclick = () => cs('saldo_' + f.comp, r.saldo);
  }

  // ------------------------------------------------------------------ INVENTÁRIO EM ETAPAS
  // abrir (bloqueia os locais) → 1ª contagem cega → 2ª contagem só das divergências → aprovação do administrador → ajustes A01/A02
  function rotEscopoInv(i) {
    if (i.tipo === 'Rotativo') return 'Rotativo · ' + (i.materiais.length === 1 ? i.materiais[0] + (String(i.locais || '').trim() && i.locais !== 'Todos' ? ' · ' + i.locais : '') : i.materiais.length + ' materiais');
    if (i.tipo === 'Item') return 'Por item · ' + i.materiais.join(', ') + (String(i.locais || '').trim() && i.locais !== 'Todos' ? ' · ' + i.locais : '');
    const ls = String(i.locais || '').split(',').map(x => x.trim()).filter(x => x && x !== 'Todos');
    return (ls.length ? (ls.length > 3 ? ls.slice(0, 2).join(', ') + ' … (' + ls.length + ' endereços)' : ls.join(', ')) : 'Todos os locais') + (i.fam && i.fam !== 'Todas' ? ' · ' + i.fam : '');
  }
  function seloInv(st) {
    const cls = { 'Em contagem': 'repor', 'Recontagem': 'repor', 'Ajuste de diferenças': 'repor', 'Aguardando aprovação': 'maximo', 'Concluído': 'ok', 'Rejeitado': 'zerado', 'Cancelado': 'inativo' }[st] || 'ok';
    return '<span class="selo ' + cls + '">' + esc(st) + '</span>';
  }
  /** demandas de contagem vindas da separação (material não achado no endereço): quem abre é o inventariante */
  const contPedidas = () => C.faltas.filter(f => f.sit === 'Aguardando contagem').slice().reverse();
  function htmlContPedidas() {
    const L = pode('inventario') ? contPedidas() : []; if (!L.length) return '';
    return '<div class="painel"><h3>Contagens pedidas (rotativo)</h3><p class="nota">Quem separou não achou o material no endereço. Ele não sai daí até a contagem. Abra quando for contar.</p><div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Material</th><th class="sem-ordem">Endereço</th><th class="sem-ordem">Pedida</th><th class="sem-ordem">Ações</th></tr></thead><tbody>' +
      L.map(f => '<tr><td><strong>' + esc(f.cod) + '</strong> ' + esc(f.desc) + '</td><td><strong>' + esc(f.loc) + '</strong></td><td>' + esc(hmCurto(f.em)) + '<br><span class="nota">' + esc(f.num) + ' · ' + esc(f.rq) + ' · ' + esc(f.por) + '</span></td><td><button class="btn peq prim" type="button" data-fabrir="' + esc(f.num) + '">Abrir contagem</button></td></tr>').join('') + '</tbody></table></div></div>';
  }
  function itensDoInv(id) { return C.invItens.filter(x => x['Inventário'] === id); }
  function precisaRecontar(x) {
    if (x['Recontar'] !== undefined) return x['Recontar'] === 'Sim' && String(x['Contagem 2']) === '';
    return String(x['Contagem 1']) !== '' && String(x['Contagem 2']) === '' && Math.abs(num(x['Contagem 1']) - num(x['Saldo no sistema'])) > 1e-9;
  }

  function renderInventario() {
    const el = $('#aba-inventario');
    const K = UI.invCont;
    if (K && C.invAbertos.some(i => i.id === K.id)) return renderContagem(el, C.invAbertos.find(i => i.id === K.id));
    UI.invCont = null;
    const I = UI.inv = UI.inv && UI.inv.v7 ? UI.inv : { v7: 1, aba: 'geral', area: '', local: '', fam: '', sel: {} };
    const abertos = C.invAbertos.map(i => {
      const itens = itensDoInv(i.id);
      const acoes = [];
      if (i.status === 'Em contagem' && pode('contar')) acoes.push('<button class="btn peq prim" type="button" data-contar="' + esc(i.id) + '">Digitar 1ª contagem</button>');
      if (i.status === 'Recontagem' && pode('contar')) acoes.push('<button class="btn peq prim" type="button" data-contar="' + esc(i.id) + '">Digitar 2ª contagem (' + itens.filter(precisaRecontar).length + ')</button>');
      if (i.status === 'Ajuste de diferenças' && pode('inventario')) acoes.push('<button class="btn peq prim" type="button" data-ajustar="' + esc(i.id) + '">Ajustar diferenças</button>');
      if (i.status === 'Aguardando aprovação' && pode('aprovarInventario')) acoes.push('<button class="btn peq prim" type="button" data-aprovar="' + esc(i.id) + '">Analisar e aprovar</button>');
      acoes.push('<button class="btn peq" type="button" data-folha="' + esc(i.id) + '">Folha de contagem</button>');
      if (pode('inventario')) acoes.push('<button class="btn peq" type="button" data-cancinv="' + esc(i.id) + '">Cancelar</button>');
      return '<tr><td><strong>' + esc(i.id) + '</strong><br><span class="nota">' + fmtD(i.data) + '</span></td><td>' + esc(rotEscopoInv(i)) + '</td><td class="num">' + qtd(itens.length) + '</td><td>' + seloInv(i.status) +
        (i.c1 ? '<br><span class="nota">1ª: ' + esc(i.c1) + (i.c2 ? ' · 2ª: ' + esc(i.c2) : '') + '</span>' : '') + '</td><td>' + acoes.join(' ') + '</td></tr>';
    }).join('');
    let abrir = '';
    if (pode('inventario')) {
      const areasLoc = C.areas.filter(a => C.locais.some(l => l.area === a.cod && l.ativo));
      const locsArea = C.locais.filter(l => l.ativo && (!I.area || l.area === I.area));
      if (I.aba === 'geral') {
        abrir = '<div class="form-grade">' +
          '<div class="campo"><label>Tipo de depósito</label><select id="vArea"><option value="">Todos</option>' + areasLoc.map(a => '<option' + (a.cod === I.area ? ' selected' : '') + '>' + esc(a.cod) + '</option>').join('') + '</select></div>' +
          '<div class="campo"><label>Endereço</label><select id="vLocal"><option value="">' + (I.area ? 'Todos do tipo de depósito ' + esc(I.area) : 'Todos os endereços') + '</option>' + locsArea.map(l => '<option' + (l.cod === I.local ? ' selected' : '') + '>' + esc(l.cod) + '</option>').join('') + '</select></div>' +
          '<div class="campo"><label>Família</label><select id="vFam"><option value="">Todas</option>' + C.familias.map(f => '<option' + (f.nome === I.fam ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select></div>' +
          '<div class="campo"><label>Data da contagem</label><input type="date" id="vData" max="' + C.hoje + '"' + (C.fimFechado ? ' min="' + somaDias(C.fimFechado, 1) + '"' : '') + ' value="' + esc(I.data || C.hoje) + '"></div>' +
          '<div class="campo largo"><label>Observação</label><input type="text" id="vObs" value="' + esc(I.obs || '') + '"></div></div>';
      } else if (I.aba === 'item') {
        const m = I.mat && C.mapa[I.mat];
        I.locsX = I.locsX || []; I.locsOff = I.locsOff || {};
        let tabelaLoc = '';
        if (m) {
          const comSaldo = Object.keys(m.locs).filter(k => m.locs[k] > 1e-9 && k !== '(sem local)').sort();
          const todos = comSaldo.concat(I.locsX.filter(l => !comSaldo.includes(l)));
          const marcados = todos.filter(l => !I.locsOff[l]);
          tabelaLoc = '<table class="comp-ed" style="margin-top:8px"><thead><tr><th style="width:34px"></th><th>Endereço</th><th class="num">Saldo no sistema</th><th></th></tr></thead><tbody>' +
            (todos.length ? todos.map(l => '<tr><td><input type="checkbox" data-vil="' + esc(l) + '"' + (I.locsOff[l] ? '' : ' checked') + '></td><td><strong>' + esc(l) + '</strong>' + (m.fixos.includes(l) ? ' <span class="nota">(endereço fixo)</span>' : '') + '</td><td class="num">' + qtd(m.locs[l] || 0) + ' ' + esc(m.un) + '</td><td>' +
              (comSaldo.includes(l) ? '' : '<button class="btn peq" type="button" data-vilx="' + esc(l) + '">Tirar</button>') + '</td></tr>').join('') : '<tr><td colspan="4" class="nota">Sem saldo em nenhum endereço.</td></tr>') + '</tbody></table>' +
            '<div class="linha-acoes" style="justify-content:flex-start;gap:6px;margin-top:8px"><span style="min-width:260px">' + selLocal('vLocAdd', m.local && !todos.includes(m.local) ? m.local : '', { soAtivos: true, todos: 'Escolha o endereço…' }) + '</span><button class="btn peq" type="button" id="vLocAddB">Adicionar endereço</button></div>' +
            '<p class="nota">' + (marcados.length ? 'Serão contados <strong>' + marcados.length + '</strong> endereço(s). O que for encontrado num endereço sem saldo entra como sobra (A01); o que não for encontrado num endereço com saldo sai como falta (A02).'
              : '<strong>Nenhum endereço marcado:</strong> a contagem fica registrada como <strong>zero</strong>, sem endereço' + (m.saldo ? ' (o saldo sem endereço, se houver, é ajustado)' : '') + '. Se encontrar o material, adicione o endereço onde ele está.') + '</p>';
        }
        abrir = '<p class="nota">Conte um material em todos os endereços onde ele tem saldo e, se quiser, em outros endereços. Material sem saldo também pode ser contado aqui.</p>' +
          '<div class="form-grade"><div class="campo largo"><label>Material <span class="obr">*</span></label><input type="text" id="vMat" list="dlMatInv" placeholder="Digite código ou descrição" value="' + esc(m ? m.cod + ' — ' + m.desc : '') + '">' +
          '<datalist id="dlMatInv">' + C.mats.filter(x => x.ativo).map(x => '<option value="' + esc(x.cod + ' — ' + x.desc) + '">' + esc((x.caPadrao ? 'CA ' + x.caPadrao + ' · ' : '') + x.fam + ' · saldo ' + qtd(x.saldo) + ' ' + x.un) + '</option>').join('') + '</datalist></div>' +
          '<div class="campo"><label>Data da contagem</label><input type="date" id="vData" max="' + C.hoje + '" value="' + esc(I.data || C.hoje) + '"></div>' +
          '<div class="campo largo"><label>Observação</label><input type="text" id="vObs" value="' + esc(I.obs || '') + '"></div></div>' + tabelaLoc;
      } else {
        const lista = C.mats.filter(m => m.ativo && C.abc[m.cod] && temSaldoEnd(m)).map(m => Object.assign({ m }, C.abc[m.cod]))
          .sort((a, b) => (b.vencido - a.vencido) || a.classe.localeCompare(b.classe) || b.valor - a.valor);
        Object.keys(I.sel).forEach(k => { if (!C.mapa[k] || !temSaldoEnd(C.mapa[k])) delete I.sel[k]; });
        if (!Object.keys(I.sel).length) lista.filter(x => x.vencido && x.classe === 'A').slice(0, 30).forEach(x => { I.sel[x.m.cod] = true; });
        const nVenc = lista.filter(x => x.vencido).length;
        abrir = '<p class="nota">Curva ABC pelo valor consumido nos últimos 12 meses (A = 80% do valor, B = próximos 15%, C = resto). Intervalo entre contagens (A/B/C): ' + esc(C.cfg['Inventário rotativo: dias entre contagens A/B/C'] || '30/90/180') + ' dias. ' +
          nVenc + ' materiais com contagem vencida. Só aparecem materiais com saldo em algum endereço. Marque os que vai contar agora: eles ficam bloqueados em todos os endereços até a conclusão.</p>' +
          '<div class="form-grade"><div class="campo"><label>Data da contagem</label><input type="date" id="vData" max="' + C.hoje + '" value="' + esc(I.data || C.hoje) + '"></div>' +
          '<div class="campo largo"><label>Observação</label><input type="text" id="vObs" value="' + esc(I.obs || '') + '"></div></div>' +
          '<div class="busca-cad" style="margin-top:10px"><input type="search" id="vBusca" placeholder="Filtrar material: código, descrição, endereço… (várias palavras)" value="' + esc(I.busca || '') + '" autocomplete="off"><span class="nota" id="vBuscaN"></span></div>' +
          '<div class="linha-acoes"><span class="nota" id="vNsel"></span><span><button class="btn peq" type="button" id="vSelVenc">Marcar vencidos</button> <button class="btn peq" type="button" id="vSelNada">Desmarcar todos</button></span></div>' +
          '<div class="tab-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th class="sem-ordem"></th><th class="sem-ordem">Classe</th><th class="sem-ordem">Material</th><th class="sem-ordem num">Consumo 12 meses</th><th class="sem-ordem">Última contagem</th><th class="sem-ordem">Próxima</th><th class="sem-ordem">Endereços</th></tr></thead><tbody>' +
          lista.map(x => '<tr data-vtx="' + esc(norm([x.m.cod, x.m.desc, x.m.fam, x.m.caPadrao || '', x.classe, Object.keys(x.m.locs).filter(k => x.m.locs[k] > 1e-9).join(' '), x.m.local].join(' '))) + '"><td><input type="checkbox" data-abc="' + esc(x.m.cod) + '"' + (I.sel[x.m.cod] ? ' checked' : '') + '></td><td><strong>' + x.classe + '</strong></td><td><strong>' + esc(x.m.cod) + '</strong> ' + esc(x.m.desc) + '</td><td class="num">' + brl(x.valor) + '</td><td>' + (fmtD(x.ult) || '<span class="nota">nunca</span>') + '</td><td>' +
            (x.vencido ? '<strong style="color:var(--red)">' + (x.prox ? fmtD(x.prox) : 'agora') + '</strong>' : fmtD(x.prox)) + '</td><td class="nota">' + esc(Object.keys(x.m.locs).filter(k => x.m.locs[k] > 1e-9).join(', ') || x.m.local || '—') + '</td></tr>').join('') +
          '</tbody></table></div>';
      }
      abrir = '<h2 class="secao" style="margin-top:24px">Abrir inventário</h2><div class="painel">' +
        '<div class="tipos" style="margin-bottom:12px">' + [['geral', 'Geral (por endereço / família)'], ['rotativo', 'Rotativo (curva ABC)'], ['item', 'Por item']].map(x => '<button type="button" data-invaba="' + x[0] + '" class="' + (I.aba === x[0] ? 'ativa' : '') + '">' + x[1] + '</button>').join('') + '</div>' +
        abrir + '<p class="nota">Ao abrir, o sistema grava o saldo de cada material × endereço e <strong>bloqueia</strong> entradas, saídas, transferências e estornos desses itens até o inventário terminar. A contagem é cega: quem conta não vê o saldo do sistema.</p>' +
        '<div class="rodape-form"><button class="btn prim" type="button" id="vAbrir">Abrir inventário e bloquear</button></div></div>';
    }
    const fechados = C.invs.filter(i => !C.invAbertos.includes(i));
    const hist = tabela('invs', [
      { t: 'Data', k: r => r.data, h: r => fmtD(r.data) },
      { t: 'ID', k: r => r.id, h: r => esc(r.id) },
      { t: 'Escopo', k: r => rotEscopoInv(r), h: r => esc(rotEscopoInv(r)) },
      { t: 'Status', k: r => r.status, h: r => seloInv(r.status) },
      { t: 'Itens', num: 1, k: r => r.contados, h: r => qtd(r.contados) },
      { t: 'Com divergência', num: 1, k: r => r.diverg, h: r => qtd(r.diverg) },
      { t: 'Acuracidade', num: 1, k: r => r.acur, h: r => r.status === 'Cancelado' ? '—' : '<strong>' + qtd(r.acur) + '%</strong>' },
      { t: 'Valor ajustado', num: 1, k: r => r.valor, h: r => brl(r.valor) },
      { t: 'Aprovado / decidido por', k: r => r.decPor, h: r => esc(r.decPor || r.resp) }
    ], fechados, { clique: abrirInv, ordem: { c: 0, d: -1 } });
    el.innerHTML = '<h2 class="secao">Inventário</h2>' +
      '<div class="painel"><h3>Em andamento</h3>' + (abertos ? '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Inventário</th><th class="sem-ordem">Escopo</th><th class="sem-ordem num">Itens</th><th class="sem-ordem">Situação</th><th class="sem-ordem">Ações</th></tr></thead><tbody>' + abertos + '</tbody></table></div>'
        : '<p class="nota">Nenhum inventário em andamento.</p>') + '</div>' + htmlContPedidas() +
      abrir + (pode('consultar') ? '<h2 class="secao" style="margin-top:28px">Inventários encerrados</h2><div id="tInv">' + hist.html + '</div>' : '');
    $$('[data-fabrir]', el).forEach(b => b.onclick = async () => { if (await gravar('tratarFalta', { numero: b.dataset.fabrir, acao: 'abrir' }, b, r => 'Inventário ' + r.id + ' aberto. O material está bloqueado neste endereço até a conclusão.')) renderInventario(); });
    $$('[data-contar]', el).forEach(b => b.onclick = () => { UI.invCont = { id: b.dataset.contar, cont: {}, just: {}, extras: [] }; renderInventario(); window.scrollTo(0, 0); });
    $$('[data-aprovar]', el).forEach(b => b.onclick = () => abrirAprovacaoInv(C.invAbertos.find(i => i.id === b.dataset.aprovar)));
    $$('[data-ajustar]', el).forEach(b => b.onclick = () => abrirAjusteInv(C.invAbertos.find(i => i.id === b.dataset.ajustar)));
    $$('[data-folha]', el).forEach(b => b.onclick = () => imprimirFolhaInv(C.invAbertos.find(i => i.id === b.dataset.folha)));
    $$('[data-cancinv]', el).forEach(b => b.onclick = async () => {
      const motivo = window.prompt('Motivo do cancelamento do inventário ' + b.dataset.cancinv + ':');
      if (!motivo) return;
      if (await gravar('cancelarInventario', { id: b.dataset.cancinv, motivo }, b, 'Inventário cancelado. Os itens foram liberados.')) renderInventario();
    });
    $$('[data-invaba]', el).forEach(b => b.onclick = () => { guardaI(); I.aba = b.dataset.invaba; renderInventario(); });
    function guardaI() { if ($('#vData')) I.data = $('#vData').value; if ($('#vObs')) I.obs = $('#vObs').value; }
    if ($('#vArea')) $('#vArea').onchange = e => { guardaI(); I.area = e.target.value; I.local = ''; renderInventario(); };
    if ($('#vLocal')) $('#vLocal').onchange = e => { I.local = e.target.value; };
    if ($('#vFam')) $('#vFam').onchange = e => { I.fam = e.target.value; };
    if ($('#vMat')) $('#vMat').onchange = e => { const cod = String(e.target.value).split(' — ')[0].trim().toUpperCase(); if (cod === (I.mat || '')) return; guardaI(); I.mat = C.mapa[cod] ? cod : ''; I.locsX = []; I.locsOff = {}; renderInventario(); };
    $$('[data-vil]', el).forEach(c => c.onchange = () => { if (c.checked) delete I.locsOff[c.dataset.vil]; else I.locsOff[c.dataset.vil] = true; guardaI(); renderInventario(); });
    $$('[data-vilx]', el).forEach(b => b.onclick = () => { I.locsX = I.locsX.filter(l => l !== b.dataset.vilx); guardaI(); renderInventario(); });
    if ($('#vLocAddB')) $('#vLocAddB').onclick = () => { const l = $('#vLocAdd').value; if (!l) { toast('Escolha o endereço.', 'erro'); return; } if (!I.locsX.includes(l)) I.locsX.push(l); delete I.locsOff[l]; guardaI(); renderInventario(); };
    const nSel = () => { if ($('#vNsel')) $('#vNsel').textContent = Object.keys(I.sel).filter(k => I.sel[k]).length + ' materiais marcados'; };
    $$('[data-abc]', el).forEach(c => c.onchange = () => { I.sel[c.dataset.abc] = c.checked; nSel(); });
    nSel();
    if ($('#vBusca')) {
      const fb = () => { const ps = norm($('#vBusca').value).split(/\s+/).filter(Boolean); I.busca = $('#vBusca').value; let n = 0; const trs = $$('tr[data-vtx]');
        trs.forEach(tr => { const ok = !ps.length || ps.every(p => tr.dataset.vtx.includes(p)); tr.style.display = ok ? '' : 'none'; if (ok) n++; });
        $('#vBuscaN').textContent = ps.length ? n + ' de ' + trs.length : ''; };
      $('#vBusca').oninput = fb; fb();
    }
    if ($('#vSelVenc')) $('#vSelVenc').onclick = () => { guardaI(); I.sel = {}; Object.keys(C.abc).forEach(k => { if (C.abc[k].vencido && C.mapa[k] && C.mapa[k].ativo && temSaldoEnd(C.mapa[k])) I.sel[k] = true; }); renderInventario(); };
    if ($('#vSelNada')) $('#vSelNada').onclick = () => { guardaI(); I.sel = { _: false }; renderInventario(); };
    if ($('#vAbrir')) $('#vAbrir').onclick = async e => {
      guardaI();
      let dados;
      if (I.aba === 'geral') {
        const locais = I.local ? [I.local] : (I.area ? C.locais.filter(l => l.ativo && l.area === I.area).map(l => l.cod) : []);
        dados = { tipo: 'Geral', data: I.data || C.hoje, locais, familia: I.fam || 'Todas', observacao: I.obs || '' };
      } else if (I.aba === 'item') {
        const m = I.mat && C.mapa[I.mat];
        if (!m) { toast('Escolha o material.', 'erro'); return; }
        const comSaldo = Object.keys(m.locs).filter(k => m.locs[k] > 1e-9 && k !== '(sem local)');
        const locais = comSaldo.concat((I.locsX || []).filter(l => !comSaldo.includes(l))).filter(l => !(I.locsOff || {})[l]);
        dados = { tipo: 'Item', data: I.data || C.hoje, materiais: [m.cod], locais, observacao: I.obs || '' };
      } else {
        const materiais = Object.keys(I.sel).filter(k => I.sel[k] && C.mapa[k]);
        if (!materiais.length) { toast('Marque pelo menos um material.', 'erro'); return; }
        dados = { tipo: 'Rotativo', data: I.data || C.hoje, materiais, observacao: I.obs || '' };
      }
      const r = await gravar('abrirInventario', dados, e.target, r => 'Inventário ' + r.id + ' aberto com ' + r.itens + ' itens. Os itens estão bloqueados até a conclusão.');
      if (r) { I.sel = {}; I.mat = ''; I.locsX = []; I.locsOff = {}; renderInventario(); }
    };
    if ($('#tInv')) ligarTabela($('#tInv'), hist);
  }

  /** linha do inventário por lote: chave igual à do Code.gs (chaveInv_) */
  function chaveInv(cod, loc, lote, val, ent) { const l = [String(lote || '').trim().toUpperCase(), val || '', ent || '']; return String(cod) + '|' + String(loc || '').toUpperCase() + (l.join('') ? '|' + l.join('|') : ''); }
  function loteInv(x) { const lote = String(x['Lote'] || '').trim(), val = dataStr(x['Validade']), ent = dataStr(x['Entrada do lote']); return { lote, val, ent, k: chaveInv(x['Código'], x['Local'], lote, val, ent) }; }
  function txtLoteInv(x) { const l = loteInv(x); return l.lote || l.val || l.ent ? '<br><span class="nota">lote ' + esc(l.lote || 's/ lote') + (l.val ? ' · val ' + fmtD(l.val) : '') + (l.ent ? ' · entrou ' + fmtD(l.ent) : '') + '</span>' : ''; }
  // contagem cega: não mostra saldo do sistema nem diferença
  function renderContagem(el, inv) {
    const K = UI.invCont;
    const etapa = inv.status === 'Em contagem' ? 1 : 2;
    const linhas = itensDoInv(inv.id).filter(x => etapa === 1 || precisaRecontar(x))
      .map(x => Object.assign({ cod: String(x['Código']), desc: x['Material'], loc: String(x['Local']).toUpperCase() }, loteInv(x)))
      .concat(K.extras.map(x => ({ cod: x.cod, desc: (C.mapa[x.cod] || {}).desc || '', loc: x.loc, lote: x.lote || '', val: x.val || '', ent: '', k: chaveInv(x.cod, x.loc, x.lote, x.val, ''), extra: true })))
      .sort((a, b) => a.loc.localeCompare(b.loc, 'pt-BR', { numeric: true }) || a.cod.localeCompare(b.cod));
    const feitos = linhas.filter(r => K.cont[r.k] !== undefined && K.cont[r.k] !== '').length;
    const porLote = loteLig() || linhas.some(r => r.lote || r.val || r.ent);
    el.innerHTML = '<h2 class="secao">' + esc(inv.id) + ' · ' + (etapa === 1 ? '1ª contagem' : '2ª contagem') + '</h2>' +
      '<p class="nota">' + esc(rotEscopoInv(inv)) + ' · data ' + fmtD(inv.data) + '. Contagem cega: conte o que está fisicamente em cada endereço e digite a quantidade. Item não encontrado = 0.' +
      (etapa === 2 ? ' Reconte estes itens com atenção.' : '') + '</p>' +
      '<div class="linha-acoes"><span class="nota">' + feitos + ' de ' + linhas.length + ' digitados · ordenado por endereço</span><span><button class="btn" type="button" id="kVoltar">Voltar</button> <button class="btn prim" type="button" id="kGravar">Registrar ' + etapa + 'ª contagem</button></span></div>' +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Endereço</th><th class="sem-ordem">Material</th>' + (porLote ? '<th class="sem-ordem">Lote</th><th class="sem-ordem">Validade</th><th class="sem-ordem">Entrada</th>' : '') + '<th class="sem-ordem">UN</th><th class="sem-ordem num">Contado</th></tr></thead><tbody>' +
      linhas.map(r => '<tr><td><strong>' + esc(r.loc) + '</strong></td><td><strong>' + esc(r.cod) + '</strong> ' + esc(r.desc) + (r.extra ? ' <span class="selo maximo">encontrado fora da lista</span>' : '') + '</td>' +
        (porLote ? '<td>' + esc(r.lote || (r.val || r.ent ? 's/ lote' : '')) + '</td><td>' + fmtD(r.val) + '</td><td>' + fmtD(r.ent) + '</td>' : '') + '<td>' + esc((C.mapa[r.cod] || {}).un || '') + '</td>' +
        '<td class="num"><input type="number" min="0" step="any" style="width:110px;text-align:right" data-cont="' + esc(r.k) + '" value="' + esc(K.cont[r.k] == null ? '' : K.cont[r.k]) + '"></td></tr>').join('') +
      '</tbody></table></div>' +
      (etapa === 1 ? '<details class="painel" style="margin-top:12px"><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">Achou um material que não está na lista?</summary>' + dlMateriais() +
        '<div class="itens-add2" style="margin-top:10px"><div class="campo mat"><label>Material</label><input type="text" id="xMat" list="dlMat" placeholder="Digite código ou descrição"></div>' +
        '<div class="campo"><label>Endereço onde foi encontrado</label>' + selLocal('xLoc', '', { soAtivos: true }) + '</div>' +
        (loteLig() ? '<div class="campo"><label>Lote</label><input type="text" id="xLote" style="text-transform:uppercase"></div><div class="campo"><label>Validade</label><input type="date" id="xVal"></div>' : '') +
        '<button class="btn" type="button" id="xAdd">Incluir na contagem</button></div>' +
        (loteLig() ? '<p class="nota">Material que controla validade: informe o lote e a validade do que achou (um lote que não está na lista entra com saldo 0 no sistema).</p>' : '') + '</details>' : '');
    $$('[data-cont]', el).forEach(i => i.oninput = () => { K.cont[i.dataset.cont] = i.value; });
    $$('[data-just]', el).forEach(i => i.oninput = () => { K.just[i.dataset.just] = i.value; });
    $('#kVoltar').onclick = () => { UI.invCont = null; renderInventario(); };
    if ($('#xAdd')) $('#xAdd').onclick = () => {
      const m = matDoTexto($('#xMat').value), loc = $('#xLoc').value;
      if (!m || !loc) { toast('Escolha o material e o endereço.', 'erro'); return; }
      const porL = loteLig() && m.val, lote = porL ? $('#xLote').value.trim().toUpperCase() : '', val = porL ? $('#xVal').value : '';
      if (porL && !val) { toast('Informe a validade (material controla validade).', 'erro'); return; }
      if (porL ? linhas.some(r => r.cod === m.cod && r.loc === loc && (r.lote || '') === lote && (r.val || '') === val) : linhas.some(r => r.k === m.cod + '|' + loc)) { toast('Este item já está na lista.', 'erro'); return; }
      K.extras.push({ cod: m.cod, loc, lote, val }); renderInventario();
    };
    $('#kGravar').onclick = async e => {
      const falta = linhas.filter(r => K.cont[r.k] === undefined || K.cont[r.k] === '');
      if (falta.length) { toast('Faltam ' + falta.length + ' itens sem contagem. Digite 0 para o que não foi encontrado.', 'erro'); return; }
      const lista = linhas.filter(r => !r.extra).map(r => ({ codigo: r.cod, local: r.loc, lote: r.lote, validade: r.val, entradaLote: r.ent, contado: num(K.cont[r.k]), justificativa: K.just[r.k] || '' }));
      const extras = linhas.filter(r => r.extra).map(r => ({ codigo: r.cod, local: r.loc, lote: r.lote, validade: r.val, contado: num(K.cont[r.k]) }));
      if (!confirmar('Registrar a ' + etapa + 'ª contagem de ' + linhas.length + ' itens? Depois de registrada, a contagem não pode ser alterada.')) return;
      const r = await gravar('contarInventario', { id: inv.id, itens: lista, extras }, e.target, etapa + 'ª contagem registrada.');
      if (r) { UI.invCont = null; renderInventario(); }
    };
  }

  // ajuste de diferenças (perfil Inventário): vê sistema × contado e informa o motivo de cada diferença
  function abrirAjusteInv(inv) {
    const dif = itensDoInv(inv.id).filter(x => num(x['Diferença']));
    const tot = dif.reduce((s, x) => s + num(x['Valor da diferença']), 0);
    abrirModal('Ajuste de diferenças · ' + inv.id,
      '<p>' + esc(rotEscopoInv(inv)) + ' · data ' + fmtD(inv.data) + ' · 1ª contagem: ' + esc(inv.c1) + ' · 2ª: ' + esc(inv.c2) + '<br><strong>' + dif.length + ' diferença(s)</strong> confirmadas na 2ª contagem, ajuste líquido <strong>' + brl(tot) + '</strong>. ' +
      'Informe o motivo de cada uma e envie para a aprovação do administrador.</p>' +
      '<div class="tab-wrap" style="max-height:380px;overflow:auto"><table><thead><tr><th class="sem-ordem">Endereço</th><th class="sem-ordem">Material</th><th class="sem-ordem num">Sistema</th><th class="sem-ordem num">1ª</th><th class="sem-ordem num">2ª</th><th class="sem-ordem num">Diferença</th><th class="sem-ordem num">Valor</th><th class="sem-ordem">Motivo <span class="obr">*</span></th></tr></thead><tbody>' +
      dif.map((x, i) => '<tr><td>' + esc(x['Local']) + '</td><td><strong>' + esc(x['Código']) + '</strong> ' + esc(x['Material']) + txtLoteInv(x) + '</td><td class="num">' + qtd(x['Saldo no sistema']) + '</td><td class="num">' + qtd(x['Contagem 1']) + '</td><td class="num">' + qtd(x['Contagem 2']) + '</td>' +
        '<td class="num"><strong style="color:var(--red)">' + (num(x['Diferença']) > 0 ? '+' : '') + qtd(x['Diferença']) + '</strong></td><td class="num">' + brl(x['Valor da diferença']) + '</td>' +
        '<td><input type="text" style="min-width:220px;width:100%" data-mot="' + i + '" value="' + esc(x['Justificativa'] || '') + '" placeholder="Ex.: perda, consumo sem registro, erro de lançamento"></td></tr>').join('') +
      '</tbody></table></div><div class="rodape-form"><button class="btn prim" type="button" id="ajEnviar">Enviar para aprovação</button></div>', 'largo');
    $('#ajEnviar').onclick = async e => {
      const itens = dif.map((x, i) => { const l = loteInv(x); return { codigo: x['Código'], local: x['Local'], lote: l.lote, validade: l.val, entradaLote: l.ent, justificativa: $('[data-mot="' + i + '"]').value.trim() }; });
      const falta = itens.filter(x => !x.justificativa);
      if (falta.length) { toast('Informe o motivo de todas as diferenças (' + falta.length + ' sem motivo).', 'erro'); return; }
      if (await gravar('justificarInventario', { id: inv.id, itens }, e.target, r => r.status === 'Concluído' ? 'Ajustes lançados (abaixo do limite de aprovação). Inventário concluído.' : 'Enviado para a aprovação do administrador.')) { fecharModal(); renderInventario(); }
    };
  }

  function abrirAprovacaoInv(inv) {
    const itens = itensDoInv(inv.id);
    const dif = itens.filter(x => num(x['Diferença']));
    const tot = dif.reduce((s, x) => s + num(x['Valor da diferença']), 0);
    abrirModal('Aprovar ajustes · ' + inv.id,
      '<p>' + esc(rotEscopoInv(inv)) + ' · data ' + fmtD(inv.data) + ' · 1ª contagem: ' + esc(inv.c1) + ' · 2ª: ' + esc(inv.c2) + '<br>' + qtd(itens.length) + ' itens contados, <strong>' + dif.length + ' com diferença</strong>, ajuste líquido <strong>' + brl(tot) + '</strong>. ' +
      'Aprovando, o sistema lança A01 (sobra) e A02 (falta) com o documento IV e libera os itens.</p>' +
      '<div class="tab-wrap" style="max-height:360px;overflow:auto"><table><thead><tr><th class="sem-ordem">Endereço</th><th class="sem-ordem">Material</th><th class="sem-ordem num">Sistema</th><th class="sem-ordem num">1ª</th><th class="sem-ordem num">2ª</th><th class="sem-ordem num">Diferença</th><th class="sem-ordem num">Valor</th><th class="sem-ordem">Motivo</th></tr></thead><tbody>' +
      dif.map(x => '<tr><td>' + esc(x['Local']) + '</td><td><strong>' + esc(x['Código']) + '</strong> ' + esc(x['Material']) + txtLoteInv(x) + '</td><td class="num">' + qtd(x['Saldo no sistema']) + '</td><td class="num">' + qtd(x['Contagem 1']) + '</td><td class="num">' + qtd(x['Contagem 2']) + '</td>' +
        '<td class="num"><strong style="color:var(--red)">' + (num(x['Diferença']) > 0 ? '+' : '') + qtd(x['Diferença']) + '</strong></td><td class="num">' + brl(x['Valor da diferença']) + '</td><td>' + esc(x['Justificativa']) + '</td></tr>').join('') +
      '</tbody></table></div><div class="campo" style="margin-top:12px"><label>Observação / motivo (obrigatório para rejeitar)</label><input type="text" id="apMot"></div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="apRej">Rejeitar (não ajusta)</button><button class="btn prim" type="button" id="apOk">Aprovar e lançar ajustes</button></div>');
    $('#apOk').onclick = async e => { if (await gravar('decidirInventario', { id: inv.id, aprovar: true, motivo: $('#apMot').value.trim() }, e.target, 'Ajustes lançados. Inventário concluído.')) { fecharModal(); renderInventario(); } };
    $('#apRej').onclick = async e => {
      if (!$('#apMot').value.trim()) { toast('Informe o motivo da rejeição.', 'erro'); return; }
      if (await gravar('decidirInventario', { id: inv.id, aprovar: false, motivo: $('#apMot').value.trim() }, e.target, 'Inventário rejeitado: nenhum ajuste lançado, itens liberados.')) { fecharModal(); renderInventario(); }
    };
  }

  function imprimirFolhaInv(inv) {
    const etapa = inv.status === 'Em contagem' ? 1 : 2;
    const itens = itensDoInv(inv.id).filter(x => etapa === 1 || precisaRecontar(x)).sort((a, b) => String(a['Local']).localeCompare(String(b['Local']), 'pt-BR', { numeric: true }) || String(a['Código']).localeCompare(String(b['Código'])));
    const w = window.open('', '_blank');
    if (!w) { toast('O navegador bloqueou a janela de impressão. Libere pop-ups para este site.', 'erro'); return; }
    w.document.write('<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>Folha de contagem ' + esc(inv.id) + '</title><style>@page{size:A4;margin:10mm}body{font-family:Raleway,Arial,sans-serif;font-size:10pt;color:#1d1d1b}' +
      'h1{font-size:14pt;color:#0047bb;margin:0}table{width:100%;border-collapse:collapse;margin-top:8px}th{background:#0047bb;color:#fff;text-align:left;padding:4px}td{border-bottom:1px solid #ccc;padding:6px 4px}td.q{width:28mm;border:1px solid #999}</style></head><body>' +
      '<h1>Folha de contagem · ' + esc(inv.id) + ' · ' + etapa + 'ª contagem</h1><p>' + esc(rotEscopoInv(inv)) + ' · data ' + fmtD(inv.data) + ' · contagem cega (sem saldo do sistema)</p>' +
      '<table><thead><tr><th>Endereço</th><th>Código</th><th>Material</th><th>UN</th><th>Contado</th>' + (etapa === 2 ? '<th>Motivo</th>' : '') + '</tr></thead><tbody>' +
      itens.map(x => '<tr><td>' + esc(x['Local']) + '</td><td>' + esc(x['Código']) + '</td><td>' + esc(x['Material']) + '</td><td>' + esc((C.mapa[x['Código']] || {}).un || '') + '</td><td class="q"></td>' + (etapa === 2 ? '<td class="q" style="width:50mm"></td>' : '') + '</tr>').join('') +
      '</tbody></table><p style="margin-top:14px">Itens encontrados fora da lista: ____________________________________________</p><p>Contado por: ______________________ Data: ___/___/______</p>' +
      '<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>');
    w.document.close();
  }

  function abrirInv(inv) {
    const itens = itensDoInv(inv.id);
    abrirModal('Inventário ' + inv.id + ' · ' + fmtD(inv.data),
      '<p>' + esc(rotEscopoInv(inv)) + ' · ' + seloInv(inv.status) + ' · aberto por ' + esc(inv.resp) + (inv.c1 ? ' · 1ª contagem ' + esc(inv.c1) : '') + (inv.c2 ? ' · 2ª ' + esc(inv.c2) : '') +
      (inv.decPor ? ' · decidido por ' + esc(inv.decPor) : '') + ' · acuracidade <strong>' + qtd(inv.acur) + '%</strong> · ajuste ' + brl(inv.valor) +
      (inv.motivo ? '<br><span class="nota">Motivo: ' + esc(inv.motivo) + '</span>' : '') + (inv.obs ? '<br><span class="nota">' + esc(inv.obs) + '</span>' : '') + '</p>' +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Endereço</th><th class="sem-ordem">Material</th><th class="sem-ordem num">Sistema</th><th class="sem-ordem num">1ª</th><th class="sem-ordem num">2ª</th><th class="sem-ordem num">Diferença</th><th class="sem-ordem num">Valor</th><th class="sem-ordem">Justificativa</th></tr></thead><tbody>' +
      itens.map(i => '<tr><td>' + esc(i['Local'] || '') + '</td><td><strong>' + esc(i['Código']) + '</strong> ' + esc(i['Material']) + '</td><td class="num">' + qtd(i['Saldo no sistema']) + '</td><td class="num">' + (i['Contagem 1'] === '' || i['Contagem 1'] == null ? qtd(i['Contado']) : qtd(i['Contagem 1'])) + '</td><td class="num">' + (i['Contagem 2'] === '' || i['Contagem 2'] == null ? '—' : qtd(i['Contagem 2'])) + '</td><td class="num">' +
        (num(i['Diferença']) ? '<strong style="color:var(--red)">' + (num(i['Diferença']) > 0 ? '+' : '') + qtd(i['Diferença']) + '</strong>' : '<span class="selo ok">OK</span>') + '</td><td class="num">' + (num(i['Valor da diferença']) ? brl(i['Valor da diferença']) : '') + '</td><td>' + esc(i['Justificativa']) + '</td></tr>').join('') +
      '</tbody></table></div>');
  }

  // ------------------------------------------------------------------ CADASTROS
  // ---- Filtro de texto em qualquer cadastro (procura em todas as colunas, sem acento)
  function buscaCad() {
    UI.cadBusca = UI.cadBusca || {};
    return '<div class="busca-cad"><input type="search" id="cadBusca" placeholder="Filtrar: digite código, descrição, CA, área, nome… (várias palavras)" value="' + esc(UI.cadBusca[UI.cad] || '') + '" autocomplete="off"><span class="nota" id="cadCont"></span></div>';
  }
  function ligarBuscaCad(el) {
    const inp = $('#cadBusca', el); if (!inp) return;
    const aplicar = () => {
      const ps = norm(inp.value).split(/\s+/).filter(Boolean); UI.cadBusca[UI.cad] = inp.value;
      const trs = $$('#tCad tbody tr[data-i]', el); let n = 0;
      trs.forEach(tr => { const ok = !ps.length || ps.every(p => norm(tr.textContent).includes(p)); tr.style.display = ok ? '' : 'none'; if (ok) n++; });
      $('#cadCont', el).textContent = ps.length ? n + ' de ' + trs.length : trs.length + ' registro(s)';
      const all = $('[data-selall]', el); if (all) all.title = 'Selecionar os ' + n + ' da lista';
    };
    inp.oninput = aplicar; aplicar();
  }

  // ---- Seleção de várias linhas e edição em lote (endereços e materiais)
  function selCad(id) { UI.sel = UI.sel || {}; const set = UI.sel[id] = UI.sel[id] || new Set(); return { id, set, key: r => r.cod, mudou: renderCadastros }; }
  function barraSel(t) {
    const S = t && t.opc.sel; if (!S || !S.set.size) return '';
    return '<div class="barra-sel"><strong>' + S.set.size + ' selecionado(s)</strong><button class="btn prim peq" type="button" id="selEditar">Editar selecionados</button>' + (S.id === 'cadMat' ? '<button class="btn peq" type="button" id="selEst">Aplicar estratégia</button>' : '') + (S.id === 'cadLoc' ? '<button class="btn perigo peq" type="button" id="selExcl">Excluir selecionados (' + S.set.size + ')</button>' : '') + '<button class="btn peq" type="button" id="selEtq">Imprimir etiquetas dos selecionados (' + S.set.size + ')</button><button class="btn peq" type="button" id="selLimpar">Limpar seleção</button></div>';
  }
  function ligarBarraSel(el, t) {
    const S = t && t.opc.sel; if (!S) return;
    if ($('#selLimpar', el)) $('#selLimpar', el).onclick = () => { S.set.clear(); renderCadastros(); };
    if ($('#selEditar', el)) $('#selEditar', el).onclick = () => S.id === 'cadLoc' ? editarLoteLocais(S.set) : editarLoteMateriais(S.set);
    if ($('#selEst', el)) $('#selEst', el).onclick = () => aplicarEstLote(S.set);
    if ($('#selExcl', el)) $('#selExcl', el).onclick = async e => {
      const cods = [...S.set];
      if (await excluirCad('Excluir ' + cods.length + ' endereço(s)? Eles saem do cadastro de vez; o código continua só no histórico das movimentações.\n\n' + cods.slice(0, 30).join(', ') + (cods.length > 30 ? '…' : ''),
        'excluirLocais', { codigos: cods }, e.target, r => r.excluidos + ' endereço(s) excluído(s).')) S.set.clear();
    };
    if ($('#selEtq', el)) $('#selEtq', el).onclick = () => {
      if (S.id === 'cadLoc') imprimirEtiquetasEnd(C.locais.filter(l => S.set.has(l.cod)));
      else { const ms = C.mats.filter(m => S.set.has(m.cod)).map(m => C.mapa[m.cod] || m); if (ms.length > 300) { toast('Selecione até 300 itens para gerar etiquetas.', 'erro'); return; } abrirEtiquetasMaterial([].concat.apply([], ms.map(m => linhasEtiqueta(m))), 'Etiquetas · ' + ms.length + ' material(is) selecionado(s)'); }
    };
  }
  /** valor comum a todos (ou undefined se forem diferentes) */
  const comum = (lista, f) => { const v = lista.map(f); return v.every(x => x === v[0]) ? v[0] : undefined; };
  const campoLote = (id, rot, tipo, v, extra) => '<div class="campo"><label>' + rot + '</label><input type="' + tipo + '" id="' + id + '"' + (extra || '') +
    ' data-orig="' + esc(v === undefined || v === null ? '' : v) + '" value="' + esc(v === undefined || v === null ? '' : v) + '"' + (v === undefined ? ' placeholder="Vários · manter como está"' : '') + '></div>';
  const simNaoLote = (id, rot, v, sim, nao) => '<div class="campo"><label>' + rot + '</label><select id="' + id + '" data-orig="' + (v === undefined ? '' : v ? '1' : '0') + '">' +
    (v === undefined ? '<option value="">Vários · manter como está</option>' : '') + '<option value="1"' + (v === true ? ' selected' : '') + '>' + sim + '</option><option value="0"' + (v === false ? ' selected' : '') + '>' + nao + '</option></select></div>';
  /** lista de opções no lote: com "Vários · manter como está" quando os valores são diferentes */
  const selLoteOpc = (id, rot, v, opts) => '<div class="campo"><label for="' + id + '">' + rot + '</label><select id="' + id + '" data-orig="' + esc(v === undefined ? '' : v) + '">' +
    (v === undefined ? '<option value="" selected>Vários · manter como está</option>' + opts('').replace(' selected', '') : opts(v)) + '</select></div>';
  /** campos que mudaram: { id: valor } */
  const mudados = ids => { const o = {}; ids.forEach(id => { const x = $('#' + id); if (x && x.value !== x.dataset.orig && !(x.value === '' && x.dataset.orig === '' )) o[id] = x.value; }); return o; };
  /** "O CA não confere": devolve true em "Salvar mesmo assim" */
  const confirmarAvisoCA = (avisos, nota) => new Promise(res => {
    const caixa = document.createElement('div'); caixa.className = 'modal-fundo'; caixa.id = 'caAviso'; caixa.style.zIndex = '300';
    caixa.innerHTML = '<div class="modal peq"><header><h3>O CA não confere com o item</h3><button class="fechar" type="button" aria-label="Fechar">×</button></header><div class="corpo">' +
      avisos + '<p class="nota">' + esc(nota) + '</p>' +
      '<div class="rodape-form"><button class="btn" type="button" data-r="0">Voltar e corrigir</button><button class="btn prim" type="button" data-r="1">Salvar mesmo assim</button></div></div></div>';
    document.body.appendChild(caixa);
    const fim = v => { caixa.remove(); res(v); };
    caixa.querySelector('.fechar').onclick = () => fim(false);
    caixa.querySelectorAll('[data-r]').forEach(b => b.onclick = () => fim(b.dataset.r === '1'));
  });
  /** antes do lote: confere o CA de cada EPI e junta, por motivo, o que dá para confirmar. CA bloqueado fica para o servidor recusar */
  async function conferirCALote(dados, aviso) {
    const porMsg = new Map(), cods = new Set(), feitos = {};
    for (let i = 0; i < dados.length; i++) {
      const d = dados[i], ca = String(d.ca || '').replace(/\D/g, '');
      if (!ca || !ehEPI(d.familia)) continue;
      aviso('Conferindo CA ' + (i + 1) + ' de ' + dados.length + '…');
      const chave = [ca, d.familia, d.descricao].join('|');
      const r = feitos[chave] || (feitos[chave] = await enviar('consultarCA', { ca, familia: d.familia, descricao: d.descricao }));
      if (!r.ok) continue;
      const erros = (r.problemas || []).filter(p => p.nivel === 'erro');
      if (!erros.length || erros.some(p => !p.confirmavel)) continue;
      cods.add(d.codigo);
      erros.forEach(p => { const msg = 'CA ' + ca + ': ' + p.msg; porMsg.set(msg, (porMsg.get(msg) || []).concat(d.codigo)); });
    }
    return { porMsg, cods };
  }
  async function gravarLote(titulo, lista, acao, montar, set) {
    const erros = []; let ok = 0;
    abrirModal(titulo, '<p id="loteProg">Gravando 0 de ' + lista.length + '…</p>', 'peq', true);
    for (let i = 0; i < lista.length; i++) {
      const it = lista[i], d = montar(it);
      if (typeof d === 'string') { erros.push(it.cod + ': ' + d); continue; }
      const r = await enviar(acao, d);
      if (r && r.ok) { ok++; set.delete(it.cod); } else erros.push(it.cod + ': ' + ((r && r.erro) || 'erro ao gravar'));
      if ($('#loteProg')) $('#loteProg').textContent = 'Gravando ' + (i + 1) + ' de ' + lista.length + '…';
    }
    await recarregar();
    abrirModal(titulo, '<p><strong>' + ok + '</strong> de ' + lista.length + ' alterado(s).</p>' + (erros.length ? '<p class="nota">Não alterados (continuam selecionados):</p><ul class="lista-erros">' + erros.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
      '<div class="rodape-form"><button class="btn prim" type="button" id="loteOk">OK</button></div>', 'peq');
    $('#loteOk').onclick = fecharModal;
    if (ok) toast(ok + ' registro(s) alterado(s).', 'ok');
  }
  function editarLoteLocais(set) {
    const lista = C.locais.filter(l => set.has(l.cod));
    if (!lista.length) { set.clear(); renderCadastros(); return; }
    const areas = Array.from(new Set(lista.map(l => l.area)));
    abrirModal('Editar ' + lista.length + ' endereço(s)', '<p class="nota">' + esc(lista.slice(0, 12).map(l => l.cod).join(', ') + (lista.length > 12 ? ' e mais ' + (lista.length - 12) : '')) + '</p>' +
      '<div class="form-grade">' + campoLote('loDesc', 'Descrição', 'text', comum(lista, l => l.desc || '')) + simNaoLote('loAtivo', 'Situação', comum(lista, l => !!l.ativo), 'Ativo', 'Inativo') +
      selLoteOpc('loTP', 'Tipo de posição', comum(lista, l => l.tipoPos), optsTP) +
      (areas.length === 1 ? selLoteOpc('loAArm', 'Área de armazenamento', comum(lista, l => l.aArm), v => optsAArm(areas[0], v)) : '') +
      simNaoLote('loBlE', 'Bloqueio de entrada', comum(lista, l => !!l.blEnt), 'Bloqueado', 'Livre') + simNaoLote('loBlS', 'Bloqueio de saída', comum(lista, l => !!l.blSai), 'Bloqueado', 'Livre') +
      campoLote('loMot', 'Motivo do bloqueio', 'text', comum(lista, l => l.motBloq || '')) + '</div>' +
      (areas.length > 1 ? '<p class="nota">A área de armazenamento só aparece quando todos os endereços são do mesmo tipo de depósito.</p>' : '') +
      '<p class="nota">Só aparecem os campos que podem ser iguais para todos. ' + (areas.length > 1 ? 'Tipo de depósito e finalidade não mudam (são ' + areas.length + ' tipos de depósito diferentes). ' : 'Tipo de depósito e finalidade não mudam. ') + 'Campos que você não alterar ficam como estão em cada endereço.</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="loCanc">Cancelar</button><button class="btn prim" type="button" id="loOk">Salvar em ' + lista.length + ' endereço(s)</button></div>');
    $('#loCanc').onclick = fecharModal;
    $('#loOk').onclick = () => {
      const m = mudados(['loDesc', 'loAtivo', 'loTP', 'loAArm', 'loBlE', 'loBlS', 'loMot']);
      if (!Object.keys(m).length) { toast('Nada foi alterado.', 'erro'); return; }
      const semMotivo = lista.filter(l => ('loBlE' in m ? m.loBlE === '1' : l.blEnt) || ('loBlS' in m ? m.loBlS === '1' : l.blSai)).some(l => !('loMot' in m ? m.loMot.trim() : l.motBloq));
      if (('loBlE' in m || 'loBlS' in m || 'loMot' in m) && semMotivo) { toast('Informe o motivo do bloqueio.', 'erro'); if ($('#loMot')) $('#loMot').focus(); return; }
      gravarLote('Editar endereços', lista, 'salvarLocal', l => {
        const d = { codigo: l.cod, descricao: 'loDesc' in m ? m.loDesc.trim() : (l.desc || ''), ativo: 'loAtivo' in m ? m.loAtivo === '1' : !!l.ativo };
        if ('loTP' in m) d.tipoPos = m.loTP;
        if ('loAArm' in m) d.areaArm = m.loAArm;
        if ('loBlE' in m || 'loBlS' in m || 'loMot' in m) {
          d.bloqEnt = 'loBlE' in m ? m.loBlE === '1' : l.blEnt; d.bloqSai = 'loBlS' in m ? m.loBlS === '1' : l.blSai; d.motivoBloq = 'loMot' in m ? m.loMot.trim() : l.motBloq;
          if ((d.bloqEnt || d.bloqSai) && !d.motivoBloq) return 'informe o motivo do bloqueio';
        }
        return d;
      }, set);
    };
  }
  function editarLoteMateriais(set) {
    const lista = C.mats.filter(m => set.has(m.cod));
    if (!lista.length) { set.clear(); renderCadastros(); return; }
    abrirModal('Editar ' + lista.length + ' material(is)', '<p class="nota">' + esc(lista.slice(0, 12).map(m => m.cod).join(', ') + (lista.length > 12 ? ' e mais ' + (lista.length - 12) : '')) + '</p>' +
      '<div class="form-grade">' +
      campoLote('lmUn', 'Unidade', 'text', comum(lista, m => m.un), ' list="dlUnL" style="text-transform:uppercase"') +
      campoLote('lmMin', 'Estoque mínimo', 'number', comum(lista, m => m.min), ' min="0" step="any"') +
      campoLote('lmMax', 'Estoque máximo', 'number', comum(lista, m => m.max), ' min="0" step="any"') +
      campoLote('lmPrazo', 'Prazo de reposição (dias)', 'number', comum(lista, m => m.prazoProprio == null ? '' : m.prazoProprio), ' min="0" step="1"') +
      simNaoLote('lmVal', 'Validade / lote', comum(lista, m => !!m.val), 'Controla', 'Não controla') +
      simNaoLote('lmAtivo', 'Situação', comum(lista, m => !!m.ativo), 'Ativo', 'Inativo') +
      campoLote('lmObs', 'Observação', 'text', comum(lista, m => m.obs || '')) +

      selLoteOpc('lmCtlS', 'Controle de saída', comum(lista, m => m.ctlSaida), optsCtl) +
      '</div><datalist id="dlUnL">' + ['UN', 'CJ', 'JG', 'PCT', 'CX', 'L', 'ML', 'KG', 'G', 'M', 'PAR', 'RL', 'GL', 'FD'].map(u => '<option value="' + u + '">').join('') + '</datalist>' +
      '<p class="nota">Só aparecem os campos que podem ser iguais para todos: descrição, família, CA e custo são de cada item e não aparecem aqui. Campos que você não alterar ficam como estão em cada material.' +
      ' Onde guardar fica em WMS → Estratégia.</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="lmCanc">Cancelar</button><button class="btn prim" type="button" id="lmOk">Salvar em ' + lista.length + ' material(is)</button></div>');
    $('#lmCanc').onclick = fecharModal;
    $('#lmOk').onclick = async () => {
      const m = mudados(['lmUn', 'lmMin', 'lmMax', 'lmPrazo', 'lmVal', 'lmAtivo', 'lmObs', 'lmCtlS']);
      if (!Object.keys(m).length) { toast('Nada foi alterado.', 'erro'); return; }
      if ('lmUn' in m && !m.lmUn.trim()) { toast('A unidade não pode ficar vazia.', 'erro'); return; }
      const montar = it => {
        const d = { codigo: it.cod, descricao: it.desc, familia: it.fam, unidade: 'lmUn' in m ? m.lmUn.trim().toUpperCase() : it.un,
          minimo: 'lmMin' in m ? num(m.lmMin) : it.min, maximo: 'lmMax' in m ? num(m.lmMax) : it.max, ca: it.caPadrao || '', prazo: 'lmPrazo' in m ? m.lmPrazo : (it.prazoProprio == null ? '' : it.prazoProprio),
          ultimoCusto: it.uc > 0 ? it.uc.toFixed(2) : '', validade: 'lmVal' in m ? m.lmVal === '1' : !!it.val, ativo: 'lmAtivo' in m ? m.lmAtivo === '1' : !!it.ativo,
          observacao: 'lmObs' in m ? m.lmObs.trim() : (it.obs || ''), modelo: '', variacao: '' };
        if (d.maximo && d.minimo > d.maximo) return 'mínimo maior que o máximo';
        if ('lmCtlS' in m) d.armaz = { altura: it.alt || '', largura: it.larg || '', profundidade: it.prof || '', peso: it.peso || '', controleSaida: m.lmCtlS };
        return d;
      };
      const dados = lista.map(montar), bt = $('#lmOk'), rotulo = bt.textContent;
      if (CFG.nuvem) {
        bt.disabled = true;
        const conf = await conferirCALote(dados.filter(d => typeof d !== 'string'), t => { bt.textContent = t; });
        if (!bt.isConnected) return; // fechou a janela durante a conferência: não grava
        bt.disabled = false; bt.textContent = rotulo;
        if (conf.cods.size) {
          const avisos = Array.from(conf.porMsg, ([msg, cods]) => '<div class="msg aviso" style="box-shadow:none;max-width:none">' + esc(msg) + '<br><strong>' + esc(cods.join(', ')) + '</strong></div>').join('');
          if (!await confirmarAvisoCA(avisos, 'Se você conferiu e o CA está certo para estes itens, pode salvar mesmo assim.')) return;
          dados.forEach(d => { if (conf.cods.has(d.codigo)) d.confirmarCA = true; });
        }
        if (!bt.isConnected) return;
      }
      gravarLote('Editar materiais', lista, 'salvarMaterial', it => dados[lista.indexOf(it)], set);
    };
  }

  /** Materiais e Endereços ficam no menu WMS; o resto em Gestão → Cadastros (mesma função de desenho) */
  function cadWms() { return UI.aba === 'wmsMateriais' ? 'materiais' : UI.aba === 'wmsEnderecos' ? 'locais' : ''; }
  function renderCadastros() {
    const wms = cadWms();
    const el = $('#aba-' + (wms ? UI.aba : 'cadastros'));
    const todas = { materiais: 'Materiais', cas: 'CAs (EPI)', locais: 'Endereços', pessoas: 'Pessoas', frentes: 'Equipes / frentes', checklists: 'Checklists', destinos: 'Centros de custo', familias: 'Famílias' }, subs = {};
    Object.keys(todas).forEach(k => { if ((wms ? k === wms : k !== 'materiais' && k !== 'locais') && (verMod(CAD_MOD[k]) || (k === 'locais' && wms && verMod('cad_armazenagem')))) subs[k] = todas[k]; });
    if (wms) UI.cad = wms;
    if (!Object.keys(subs).length) { el.innerHTML = '<p class="nota">Sem acesso.</p>'; return; }
    if (!subs[UI.cad]) { UI.cad = Object.keys(subs)[0]; UI.edit = null; }
    renderCadastrosCore(el, subs);
    if (!gravaMod(CAD_MOD[UI.cad])) somenteLeitura(el);
    listaFicha(el, renderCadastros);
  }
  function renderCadastrosCore(el, subs) {
    const sub = UI.cad;
    if (sub === 'locais') return renderCadLocais(el, subs);
    if (sub === 'destinos') return renderCadCC(el, subs);
    let corpo = '';
    let t = null;
    const E = UI.edit && UI.edit.tipo === sub ? UI.edit.reg : null;

    if (sub === 'materiais') {
      const famAtivas = C.familias.filter(f => f.ativo || (E && f.nome === E.fam));
      t = tabela('cadMat', [
        { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Família', k: r => r.fam, h: r => esc(r.fam) },
        { t: 'UN', k: r => r.un, h: r => esc(r.un) },
        { t: 'Mín.', num: 1, k: r => r.min, h: r => qtd(r.min) },
        { t: 'Máx.', num: 1, k: r => r.max, h: r => qtd(r.max) },
        { t: 'Último custo', num: 1, k: r => r.uc, h: r => r.uc > 0 ? brl(r.uc) : '<span class="nota">—</span>' },
        { t: 'Prazo', num: 1, k: r => r.prazo, h: r => r.prazoProprio == null ? '<span class="nota">' + r.prazo + ' (padrão)</span>' : qtd(r.prazo) },
        { t: 'Validade', k: r => r.val, h: r => r.val ? 'Sim' : 'Não' },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.mats, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'materiais', reg: r }; renderCadastros(); }, sel: pode('materiais') ? selCad('cadMat') : null });
      corpo = '<div class="painel"><div class="topo-mat"><h3>' + (E ? 'Editar material' : 'Novo material') + '</h3>' +
        '<div class="cod-quadro"><span class="rot">Código' + (E ? '' : ' (prévia)') + '</span><strong id="cPrev">' + esc(E ? E.cod : '—') + '</strong>' + (E ? '' : '<span class="nota-prev">Escolha a família</span>') + '</div></div><div class="form-grade form-mat">' +
        '<div class="campo largo"><label>Descrição <span class="obr">*</span></label><input type="text" id="cDesc" style="text-transform:uppercase" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: Detergente neutro 5 L"></div>' +
        '<div class="campo"><label>Família <span class="obr">*</span></label><select id="cFam"' + (E ? ' disabled' : '') + '><option value="">Selecione…</option>' + famAtivas.map(f => '<option' + (E && f.nome === E.fam ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select></div>' +
        (E ? '' : '<div class="campo"><label>Modelo</label><select id="cModelo"><option value="">Novo modelo</option></select><span class="nota">Para outro tamanho ou cor de um item já cadastrado, escolha o modelo dele</span><div id="cModAviso" class="aviso-leitura oculto"></div></div>' +
          '<div class="campo"><label>Variação <span class="nota">(tamanho ou cor)</span></label><input type="text" id="cVar" list="dlVar" maxlength="3" style="text-transform:uppercase" placeholder="Ex.: 42, G, AZ"><datalist id="dlVar">' + ['PP', 'P', 'M', 'G', 'GG', 'XG', 'XXG', 'AZ', 'BR', 'CZ', 'AM', 'VM'].map(v => '<option>' + v + '</option>').join('') + '</datalist></div>') +
        '<div class="campo"><label>Unidade <span class="obr">*</span></label><input type="text" id="cUn" list="dlUn" value="' + esc(E ? E.un : '') + '" placeholder="UN, CJ, JG, L, KG, PCT, CX, M, PAR"><datalist id="dlUn">' + ['UN', 'CJ', 'JG', 'PCT', 'CX', 'L', 'ML', 'KG', 'G', 'M', 'PAR', 'RL', 'GL', 'FD'].map(u => '<option>' + u + '</option>').join('') + '</datalist></div>' +
        (CFG.nuvem
          ? '<div class="campo"><label>CA padrão <span class="nota">(só EPI)</span></label><div class="campo-ca"><input type="text" id="cCA" inputmode="numeric" value="' + esc(E ? E.caPadrao : '') + '" placeholder="Nº do CA"><button class="btn" type="button" id="cCAok">Consultar</button></div><span class="nota">Confere com a base oficial do CAEPI</span></div>'
          : '<div class="campo"><label>CA padrão <span class="nota">(só EPI)</span></label><select id="cCA"><option value="">—</option>' + C.cas.filter(c => c.ativo || (E && c.ca === E.caPadrao)).map(c => '<option value="' + esc(c.ca) + '"' + (E && E.caPadrao === c.ca ? ' selected' : '') + '>' + esc(c.ca + ' · ' + String(c.tipo).replace(/^EPI\s*-\s*/i, '') + ' · ' + c.fab) + '</option>').join('') + '</select></div>') +
        '<div class="campo"><label>Último custo (R$)</label><input type="number" min="0" step="0.01" id="cUC" value="' + (E && E.uc > 0 ? E.uc.toFixed(2) : '') + '" placeholder="Atualiza sozinho nas entradas"><span class="nota">' + (E && E.uc > 0 ? esc((fmtD(E.ucData) || '') + (E.ucOrigem ? ' · ' + E.ucOrigem : '')) : '') + '</span></div>' +
        '<div class="campo"><label>Estoque mínimo</label><input type="number" min="0" step="any" id="cMin" value="' + (E ? E.min : '') + '"></div>' +
        '<div class="campo"><label>Estoque máximo</label><input type="number" min="0" step="any" id="cMax" value="' + (E ? E.max : '') + '"></div>' +
        '<div class="campo"><label>Prazo de reposição (dias)</label><input type="number" min="0" step="1" id="cPrazo" value="' + (E && E.prazoProprio != null ? E.prazoProprio : '') + '" placeholder="Padrão: ' + C.prazoPad + '"></div>' +
        '<div class="campo' + (E && ehFerramenta(E.fam) ? '' : ' oculto') + '" data-ctl><label>Controle periódico <span class="nota">(itens de empréstimo)</span></label><select id="cCtl">' + ['Não tem', 'Calibração', 'Inspeção', 'Teste'].map(x => '<option' + ((E && E.ctl ? E.ctl : 'Não tem') === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
        '<div class="campo' + (E && ehFerramenta(E.fam) ? '' : ' oculto') + '" data-ctl><label>Periodicidade (dias)</label><input type="number" id="cPer" min="1" max="3650" step="1" value="' + (E && E.ctl ? E.per : '') + '" placeholder="Ex.: 180"></div>' +
        '<div class="campo' + (E && ehFerramenta(E.fam) ? '' : ' oculto') + '" data-ctl><label>Checklist digital</label><select id="cChk"><option value="">' + esc('Padrão da família' + (E && (C.familias.find(f => f.nome === E.fam) || {}).chkPadrao ? ' (' + (C.familias.find(f => f.nome === E.fam) || {}).chkPadrao + ')' : '')) + '</option><option' + (E && E.chk === 'Não usa' ? ' selected' : '') + '>Não usa</option>' +
          C.chkModelos.filter(x => x.ativo || (E && E.chk === x.nome)).map(x => '<option' + (E && E.chk === x.nome ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></div>' +
        '<div class="campo' + (E && E.epi ? '' : ' oculto') + '" data-hig><label>Higienização</label><label class="check"><input type="checkbox" id="cHig"' + (E && E.volta ? ' checked' : '') + '> Pode ser higienizado</label><span class="nota">Na entrega, o sistema pergunta pela devolução do anterior</span></div>' +
        '<div class="campo largo oculto" data-higs><label>Item higienizado</label><select id="cHigModo" data-sem-busca="1"><option value="criar">Criar automaticamente</option><option value="usar">Usar um já cadastrado</option><option value="mesmo">Não criar: volta como ele mesmo</option></select><span class="nota" id="cHigNota"></span></div>' +
        '<div class="campo largo oculto" data-hign><div class="cod-quadro hig-prev" id="cHigPrevQ"><span class="rot">Código do higienizado (prévia)</span><strong id="cHigPrev" aria-live="polite">—</strong><span class="nota-prev" id="cHigPrevN"></span></div></div>' +
        '<div class="campo largo oculto" data-hign><label>Descrição do higienizado</label><input type="text" id="cHigDesc" style="text-transform:uppercase"></div>' +
        '<div class="campo oculto" data-hign><label>Família do higienizado</label><select id="cHigFam">' + C.familias.filter(f => f.ativo && ehEPI(f.nome)).map(f => '<option>' + esc(f.nome) + '</option>').join('') + '</select></div>' +
        '<div class="campo oculto" data-higt><label>Tamanhos</label><select id="cHigTam" data-sem-busca="1"><option value="cada">Um código para cada tamanho</option><option value="todos">Um código só, tamanhos misturados</option></select></div>' +
        '<div class="campo largo oculto" data-higu><label>Volta como</label><select id="cVolta"><option value="">Selecione…</option>' + C.mats.filter(m => m.epi && (m.ativo || (E && E.volta === m.cod)) && !(E && m.cod === E.cod) && (!m.volta || m.volta === m.cod)).map(m => '<option value="' + esc(m.cod) + '"' + (E && E.volta === m.cod ? ' selected' : '') + '>' + esc(m.cod + ' · ' + m.desc) + '</option>').join('') + '</select><span class="nota">Código do usado higienizado, com o mesmo CA</span></div>' +
        '<div class="campo oculto" data-higc><label>Custo da higienização (R$)</label><input type="number" min="0" step="0.01" id="cHigC"><span class="nota">Vira o último custo do higienizado</span></div>' +
        '<div class="campo obs"><label>Observação</label><input type="text" id="cObs" value="' + esc(E ? E.obs : '') + '"></div>' +
        '<div class="marcas"><label class="check"><input type="checkbox" id="cVal"' + (E && E.val ? ' checked' : '') + '> Controla validade / lote</label>' +
        (E ? '<label class="check"><input type="checkbox" id="cAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' : '') + '</div>' +
        blocoArmzMaterial(E) +
        (CFG.nuvem ? '<div class="campo largo oculto" id="caRes"></div>' : '') +
        '</div><p class="nota">O código segue TIPO-MODELO-VARIAÇÃO (ex.: BOT-001-42): o tipo vem da família, o modelo é o produto (fabricante, referência e CA) e a variação é o tamanho ou a cor, quando houver. A família não muda depois do cadastro. Onde o material fica (endereço fixo) é definido na seção Estratégia de armazenagem. O saldo pode estar em vários locais (veja no Estoque). Para lançar o saldo inicial, use uma Entrada' + (CFG.nuvem ? '' : ' (ou a aba CargaInicial da planilha)') + '.</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button><button class="btn" type="button" id="cEtq">Imprimir etiqueta</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">' + (E ? 'Salvar alterações' : 'Cadastrar material') + '</button></div></div>';
    }
    if (sub === 'cas') {
      const usos = {};
      C.movs.forEach(m => { if (m.ca && m.ativo && (m.tipo === 'Saída' || m.tipo === 'Entrega histórica')) usos[m.ca] = (usos[m.ca] || 0) + m.q; });
      const tipos = C.familias.filter(f => ehEPI(f.nome)).map(f => f.nome);
      t = tabela('cadCA', [
        { t: 'CA', k: r => r.ca, h: r => '<strong>' + esc(r.ca) + '</strong>' },
        { t: 'Tipo de EPI', k: r => r.tipo, h: r => esc(String(r.tipo).replace(/^EPI\s*-\s*/i, '')) },
        { t: 'Fabricante', k: r => r.fab, h: r => esc(r.fab) },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Validade do CA', k: r => r.validade || '9', h: r => r.validade ? (r.validade < C.hoje ? seloSit('Vencido') + ' ' : dias(C.hoje, r.validade) <= C.alertaVal ? seloSit('Vencendo') + ' ' : '') + fmtD(r.validade) : '<span class="nota">não informada</span>' },
        { t: 'Preço de referência', num: 1, k: r => r.preco, h: r => brl(r.preco) },
        { t: 'Unid. entregues', num: 1, k: r => usos[r.ca] || 0, h: r => qtd(usos[r.ca] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.cas, { ordem: { c: 1, d: 1 }, clique: r => { UI.edit = { tipo: 'cas', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar CA ' + esc(E.ca) : 'Novo CA') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Número do CA <span class="obr">*</span></label><input type="text" id="caNum" inputmode="numeric" value="' + esc(E ? E.ca : '') + '"' + (E ? ' readonly' : '') + '></div>' +
        '<div class="campo"><label>Tipo de EPI <span class="obr">*</span></label><select id="caTipo"><option value="">Selecione…</option>' + tipos.map(x => '<option' + (E && E.tipo === x ? ' selected' : '') + '>' + esc(x) + '</option>').join('') + '</select></div>' +
        '<div class="campo"><label>Fabricante / importador</label><input type="text" id="caFab" value="' + esc(E ? E.fab : '') + '"></div>' +
        '<div class="campo"><label>Validade do CA</label><input type="date" id="caVal" value="' + esc(E ? E.validade : '') + '"></div>' +
        '<div class="campo"><label>Preço de referência (R$)</label><input type="number" id="caPreco" min="0" step="0.01" value="' + (E ? E.preco : '') + '"></div>' +
        '<div class="campo largo"><label>Descrição (como no CAEPI)</label><input type="text" id="caDesc" value="' + esc(E ? E.desc : '') + '"></div>' +
        '<div class="campo"><label>Base do preço</label><input type="text" id="caBase" value="' + esc(E ? E.base : '') + '" placeholder="Ex.: NF 1234, pesquisa online"></div>' +
        (E ? '<label class="check"><input type="checkbox" id="caAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' : '') +
        '</div><p class="nota">O preço de referência é usado no custo das entregas enquanto o EPI não tiver entrada com nota fiscal. Com a validade preenchida, o sistema bloqueia entrega com CA vencido e avisa no painel de EPI. Consulte a validade no site do CAEPI (Ministério do Trabalho).</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">' + (E ? 'Salvar alterações' : 'Cadastrar CA') + '</button></div></div>';
      if (CFG.nuvem && pode('materiais')) corpo += '<div class="painel" style="margin-top:16px"><h3>Base oficial do CAEPI</h3>' +
        '<p id="cbInfo" class="nota">Consultando…</p>' +
        '<p class="nota">A base é baixada sozinha todo dia às 21h17. Se precisar atualizar na hora (ou se o robô falhar), baixe a base no site do CAEPI ' +
        '(<a href="https://caepi.trabalho.gov.br/internet/ConsultaCAInternet.aspx" target="_blank" rel="noopener">Consulta CA</a> → "Base de dados do sistema CAEPI (Download)") e envie o arquivo aqui, do jeito que veio (.csv.gz) ou descompactado (.csv). Leva alguns minutos; use um computador.</p>' +
        (C.eu.perfil === 'Administrador'
          ? '<div class="form-grade"><div class="campo largo"><label>Arquivo da base</label><input type="file" id="cbArq" accept=".gz,.csv,.txt"></div></div>' +
            '<p id="cbProg" class="nota"></p><div class="rodape-form"><button class="btn prim" type="button" id="cbEnviar">Enviar base</button></div>'
          : '<p class="nota">Só o Administrador pode enviar a base.</p>') + '</div>';
    }
    if (sub === 'locais') {
      const nMat = {}, nSaldo = {}, valor = {};
      C.mats.forEach(m => {
        if (m.ativo) m.fixos.forEach(f => { nMat[f] = (nMat[f] || 0) + 1; });
        Object.keys(m.locs).forEach(k => { if (m.locs[k] > 1e-9) { nSaldo[k] = (nSaldo[k] || 0) + 1; valor[k] = (valor[k] || 0) + valorEm(m, k, m.locs[k]); } });
      });
      t = tabela('cadLoc', [
        { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Área', k: r => r.area, h: r => esc(r.area) },
        { t: 'Itens com saldo', num: 1, k: r => nSaldo[r.cod] || 0, h: r => qtd(nSaldo[r.cod] || 0) },
        { t: 'Endereço fixo de', num: 1, k: r => nMat[r.cod] || 0, h: r => qtd(nMat[r.cod] || 0) + ' mat.' },
        { t: 'Valor no local', num: 1, k: r => valor[r.cod] || 0, h: r => brl(valor[r.cod] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') },
        { t: '', h: r => (nSaldo[r.cod] ? '<button class="btn peq" type="button" data-verloc="' + esc(r.cod) + '">Ver estoque</button>' : '') }
      ], C.locais, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'locais', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar local ' + esc(E.cod) : 'Novo local') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Código <span class="obr">*</span></label><input type="text" id="lcCod" value="' + esc(E ? E.cod : '') + '"' + (E ? ' readonly' : '') + ' placeholder="Ex.: A-01-1" style="text-transform:uppercase"></div>' +
        '<div class="campo largo"><label>Descrição</label><input type="text" id="lcDesc" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: Rua A, estante 01, prateleira 1"></div>' +
        '<div class="campo"><label>Área</label><input type="text" id="lcArea" list="dlArea" value="' + esc(E ? E.area : '') + '" placeholder="Ex.: Limpeza, Lubrificantes, Pátio"><datalist id="dlArea">' + Array.from(new Set(C.locais.map(l => l.area).filter(Boolean))).map(a => '<option>' + esc(a) + '</option>').join('') + '</datalist></div>' +
        (E ? '<label class="check"><input type="checkbox" id="lcAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' : '') +
        '</div><p class="nota">Use um padrão de endereço e mantenha sempre igual, por exemplo Rua-Estante-Prateleira (A-01-1, A-01-2, B-03-4). O código não pode ser alterado depois de cadastrado. ' +
        'Para inativar um local, transfira antes o saldo dele (Lançar → Transferência → Esvaziar um local).</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">' + (E ? 'Salvar alterações' : 'Cadastrar local') + '</button></div></div>';
    }
    if (sub === 'pessoas') {
      t = tabela('cadPes', [
        { t: 'Nome', k: r => r.nome, h: r => esc(r.nome) },
        { t: 'Matrícula', k: r => r.matricula, h: r => esc(r.matricula) },
        { t: 'Função', k: r => r.funcao, h: r => esc(r.funcao) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.pessoas, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'pessoas', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar pessoa' : 'Nova pessoa') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Nome <span class="obr">*</span></label><input type="text" id="pNome" style="text-transform:uppercase" value="' + esc(E ? E.nome : '') + '"' + (E ? ' readonly' : '') + '></div>' +
        '<div class="campo"><label>Matrícula</label><input type="text" id="pMat" value="' + esc(E ? E.matricula : '') + '"></div>' +
        '<div class="campo"><label>Função</label><input type="text" id="pFunc" style="text-transform:uppercase" value="' + esc(E ? E.funcao : '') + '"></div>' +
        '<label class="check"><input type="checkbox" id="pAtivo"' + (!E || E.ativo ? ' checked' : '') + '> Ativo</label>' +
        '</div><p class="nota">Pessoas que recebem ou devolvem material. Quem faz o lançamento é o usuário conectado (cadastrado em Administração → Usuários). Este cadastro também será usado no empréstimo de ferramentas.</p><div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
    }
    if (sub === 'checklists') {
      const usoM = n => C.mats.filter(m => m.ativo && (m.chk === n || (!m.chk && (C.familias.find(f => f.nome === m.fam) || {}).chkPadrao === n))).length;
      t = tabela('cadChk', [
        { t: 'Modelo', k: r => r.nome, h: r => '<strong>' + esc(r.nome) + '</strong>' },
        { t: 'Usar em', k: r => r.usarEm, h: r => esc(r.usarEm) },
        { t: 'Obrigatório', k: r => r.obrig, h: r => r.obrig ? 'Sim' : 'Opcional' },
        { t: 'Perguntas', num: 1, k: r => r.perguntas.length, h: r => qtd(r.perguntas.length) },
        { t: 'Materiais', num: 1, k: r => usoM(r.nome), h: r => qtd(usoM(r.nome)) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.chkModelos, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'checklists', reg: r }; UI.chkEd = null; renderCadastros(); } });
      UI.chkEd = UI.chkEd || { perguntas: E ? E.perguntas.map(q => Object.assign({}, q)) : [{ t: '', tipo: 'ok', se: 'registra' }] };
      corpo = '<div class="painel"><h3>' + (E ? 'Editar checklist' : 'Novo modelo de checklist') + '</h3><div class="form-grade">' +
        '<div class="campo largo"><label>Nome do modelo <span class="obr">*</span></label><input type="text" id="ckNome" value="' + esc(E ? E.nome : '') + '" placeholder="Ex.: Escada extensível"></div>' +
        '<div class="campo"><label>Usar em</label><select id="ckUso">' + ['Entrega e devolução', 'Só devolução'].map(x => '<option' + ((E ? E.usarEm : '') === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
        '<label class="check"><input type="checkbox" id="ckObr"' + (!E || E.obrig ? ' checked' : '') + '> Obrigatório</label>' +
        (E ? '<label class="check"><input type="checkbox" id="ckAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' : '') + '</div>' +
        '<div id="ckPerg"></div>' +
        '<p class="nota">Ligue o modelo a cada material (WMS → Materiais → Checklist digital) ou como padrão da família (Cadastros → Famílias). Alterar o modelo não muda checklists já respondidos. ' +
        (chkLigado() ? '' : '<strong>O checklist digital está desligado em Admin. → Configurações.</strong>') + '</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
    }
    if (sub === 'frentes') {
      const usoF = {}; C.emprestimos.forEach(e => { if (e.frente && e.q > 1e-9) usoF[e.frente] = (usoF[e.frente] || 0) + 1; });
      t = tabela('cadFrente', [
        { t: 'Equipe / frente', k: r => r.nome, h: r => '<strong>' + esc(r.nome) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Itens emprestados agora', num: 1, k: r => usoF[r.nome] || 0, h: r => qtd(usoF[r.nome] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.frentes, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'frentes', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar equipe / frente' : 'Nova equipe / frente') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Equipe / frente <span class="obr">*</span></label><input type="text" id="frNome" value="' + esc(E ? E.nome : '') + '"' + (E ? ' readonly' : '') + ' placeholder="Ex.: Descoque R-650001 A"></div>' +
        '<div class="campo largo"><label>Descrição</label><input type="text" id="frDesc" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: equipe de descoque do reator A, turno A"></div>' +
        (E ? '<label class="check"><input type="checkbox" id="frAtivo"' + (E.ativo ? ' checked' : '') + '> Ativa</label>' : '') +
        '</div><p class="nota">Equipes ou frentes de trabalho que recebem EPC e ferramentas por empréstimo. No empréstimo para equipe, o responsável escolhido assina o termo e responde pela devolução. O nome não muda depois de cadastrado.</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
    }
    if (sub === 'destinos') {
      t = tabela('cadDest', [
        { t: 'Destino', k: r => r.nome, h: r => esc(r.nome) },
        { t: 'Tipo', k: r => r.tipo, h: r => esc(r.tipo) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.destinos, { ordem: { c: 1, d: 1 }, clique: r => { UI.edit = { tipo: 'destinos', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar destino' : 'Novo destino') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Destino <span class="obr">*</span></label><input type="text" id="dNome" value="' + esc(E ? E.nome : '') + '"' + (E ? ' readonly' : '') + ' placeholder="Equipamento, área ou atividade"></div>' +
        '<div class="campo"><label>Tipo</label><select id="dTipo">' + ['Equipamento', 'Área', 'Atividade'].map(x => '<option' + (E && E.tipo === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
        '<label class="check"><input type="checkbox" id="dAtivo"' + (!E || E.ativo ? ' checked' : '') + '> Ativo</label>' +
        '</div><div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
    }
    if (sub === 'familias') {
      const cont = {}; C.mats.forEach(m => { cont[m.fam] = (cont[m.fam] || 0) + 1; });
      t = tabela('cadFam', [
        { t: 'Família', k: r => r.nome, h: r => esc(r.nome) },
        { t: 'Prefixo do código', k: r => r.prefixo, h: r => '<strong>' + esc(r.prefixo) + '</strong>' },
        { t: 'Tipo', k: r => r.tipo, h: r => esc(r.tipo) },
        { t: 'Materiais', num: 1, k: r => cont[r.nome] || 0, h: r => qtd(cont[r.nome] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.familias, { clique: r => { UI.edit = { tipo: 'familias', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar família' : 'Nova família') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Família <span class="obr">*</span></label><input type="text" id="fNome" value="' + esc(E ? E.nome : '') + '"' + (E ? ' readonly' : '') + '></div>' +
        '<div class="campo"><label>Prefixo (2 a 4 letras) <span class="obr">*</span></label><input type="text" id="fPre" maxlength="4" style="text-transform:uppercase" value="' + esc(E ? E.prefixo : '') + '"' + (E && cont[E.nome] ? ' readonly' : '') + '></div>' +
        '<div class="campo"><label>Tipo <span class="obr">*</span></label><select id="fTipo">' + TIPOS_FAM.map(x => '<option' + ((E ? E.tipo : 'Consumo') === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
        '<div class="campo"><label>Checklist padrão <span class="nota">(itens de empréstimo)</span></label><select id="fChk"><option value="">Nenhum</option>' + C.chkModelos.filter(x => x.ativo || (E && E.chkPadrao === x.nome)).map(x => '<option' + (E && E.chkPadrao === x.nome ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></div>' +
        '<label class="check"><input type="checkbox" id="fAtivo"' + (!E || E.ativo ? ' checked' : '') + '> Ativa</label>' +
        '</div><p class="nota">O tipo decide onde o material aparece: <strong>EPI</strong> (Entrega de EPI, com CA e ficha), <strong>Acessório de EPI</strong> (sai junto com o EPI na Entrega de EPI, sem CA), <strong>EPC</strong> (Segurança → Empréstimo EPC), <strong>Ferramenta</strong> (Lançar → Ferramentas), <strong>Equipamento de apoio</strong> (Lançar → Equip. de apoio) ou <strong>Consumo</strong> (requisição comum). EPC, ferramenta e equipamento de apoio têm patrimônio e empréstimo.' +
        (E && cont[E.nome] ? ' Esta família já tem ' + cont[E.nome] + ' material(is): mudar o tipo muda a tela e as regras deles.' : '') + '</p><div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
    }

    const permSub = { materiais: 'materiais', cas: 'materiais', locais: 'locais', pessoas: 'pessoas', frentes: 'pessoas', checklists: 'materiais', destinos: 'destinos', familias: 'familias' }[sub];
    const editavel = pode(permSub);
    if (!editavel) { corpo = '<p class="nota">Seu perfil pode consultar este cadastro, mas não alterar.</p>'; t.opc.clique = null; }
    el.innerHTML = subAbasCad(subs) +
      corpo + '<div style="margin-top:16px" id="tCad">' + buscaCad() + (editavel ? barraSel(t) : '') + t.html.replace(/ clicavel/g, editavel ? ' clicavel' : '') + '</div>' + (editavel ? '<p class="nota">Clique numa linha para editar' + (t.opc.sel ? ', ou marque várias para editar de uma vez' : '') + '.</p>' : '');
    ligarBarraSel(el, t); ligarBuscaCad(el);

    $$('[data-sub]', el).forEach(b => b.onclick = () => { UI.cad = b.dataset.sub; UI.edit = null; renderCadastros(); });
    if ($('#cNovo')) $('#cNovo').onclick = () => { UI.edit = null; renderCadastros(); };
    ligarTabela($('#tCad'), t);
    $$('[data-verloc]', el).forEach(b => b.onclick = () => { UI.est.local = b.dataset.verloc; irPara('estoque'); });
    if (!editavel) return;
    if ($('#cModelo')) {
      const encheModelos = () => {
        const fam = $('#cFam').value, vistos = {};
        C.mats.filter(m => m.fam === fam).forEach(m => { const mod = String(m.cod).split('-').slice(0, 2).join('-'); if (!vistos[mod]) vistos[mod] = m.desc; });
        $('#cModelo').innerHTML = '<option value="">Novo modelo</option>' + Object.keys(vistos).sort().map(k => '<option value="' + esc(k) + '">' + esc(k + ' · ' + vistos[k]) + '</option>').join('');
      };
      // prévia do código: TIPO (prefixo da família) - MODELO (próximo número ou o escolhido) - VARIAÇÃO
      const prevCodigo = () => {
        const f = C.familias.find(x => x.nome === $('#cFam').value), out = $('#cPrev'), q = out && out.parentNode, nt = q && q.querySelector('.nota-prev');
        if (!nt) return;
        q.classList.remove('erro'); nt.textContent = '';
        if (!f || !f.prefixo) { out.textContent = '—'; nt.textContent = f ? 'Família sem prefixo de código.' : 'Escolha a família'; return; }
        const pre = String(f.prefixo).trim().toUpperCase(), vari = $('#cVar').value.trim().toUpperCase();
        let base = $('#cModelo').value;
        if (!base) { let max = 0; C.mats.forEach(m => { const p = String(m.cod).split('-'); if (p[0] === pre) max = Math.max(max, parseInt(p[1], 10) || 0); }); base = pre + '-' + String(max + 1).padStart(3, '0'); }
        const cod = base + (vari ? '-' + vari : '');
        out.textContent = cod;
        if (vari && (!/^[A-Z0-9]{1,3}$/.test(vari) || /^P\d+$/.test(vari))) { q.classList.add('erro'); nt.textContent = 'Variação inválida: até 3 letras ou números.'; }
        else if ($('#cModelo').value && !vari) { q.classList.add('erro'); nt.textContent = 'Informe a variação para este modelo.'; }
        else if (C.mats.some(m => m.cod === cod)) { q.classList.add('erro'); nt.textContent = 'Já existe o código ' + cod + '.'; }
        else if (!$('#cModelo').value) nt.textContent = 'Novo modelo · o número é confirmado ao salvar.';
      };
      $('#cFam').addEventListener('change', () => setTimeout(prevCodigo, 0)); $('#cVar').addEventListener('input', prevCodigo); $('#cModelo').addEventListener('change', prevCodigo);
      $('#cFam').addEventListener('change', encheModelos); encheModelos(); prevCodigo();
      const avisoModelo = () => {
        const box = $('#cModAviso'), lista = $('#cModelo').value ? [] : modelosParecidos().slice(0, 3);
        box.classList.toggle('oculto', !lista.length);
        // só redesenha se mudou: sair de um campo para clicar no botão não pode trocar o botão no meio do clique
        const chave = lista.map(x => x.mod + x.motivo).join('|');
        if (box.dataset.chave === chave) return;
        box.dataset.chave = chave;
        box.innerHTML = lista.map(x => '<p style="margin:0 0 6px">⚠ Já existe o modelo <strong>' + esc(x.mod) + '</strong> ' + esc(x.motivo) + '<br>' + esc(x.desc) + '</p><button type="button" class="btn peq" data-usarmod="' + esc(x.mod) + '">Usar ' + esc(x.mod) + '</button>').join('');
        $$('[data-usarmod]', box).forEach(b => b.onclick = () => { $('#cModelo').value = b.dataset.usarmod; $('#cModelo').dispatchEvent(new Event('change')); });
      };
      ['cFam', 'cModelo', 'cCA', 'cDesc', 'cVar'].forEach(id => ['input', 'change'].forEach(ev => $('#' + id).addEventListener(ev, avisoModelo)));
      $('#cModelo').onchange = () => {
        const mod = $('#cModelo').value; if (!mod) return;
        const irmao = C.mats.find(m => String(m.cod).split('-').slice(0, 2).join('-') === mod);
        if (irmao) { if (!$('#cUn').value) $('#cUn').value = irmao.un || ''; if (!$('#cCA').value && irmao.caPadrao) $('#cCA').value = irmao.caPadrao; if (!$('#cDesc').value) $('#cDesc').value = String(irmao.desc || '').replace(/\s*TAM\.?\s*\S+\s*$/i, ' TAM '); }
        $('#cVar').focus();
      };
    }
    // CA: consulta na base oficial do CAEPI e conferência com o item (tipo de EPI e fabricante)
    const caChave = () => [String($('#cCA').value).replace(/\D/g, ''), E ? E.fam : $('#cFam').value, $('#cDesc').value.trim().toUpperCase()].join('|');
    const consultarCA = async () => {
      const ca = String($('#cCA').value).replace(/\D/g, ''), fam = E ? E.fam : $('#cFam').value, desc = $('#cDesc').value.trim().toUpperCase();
      const box = $('#caRes');
      if (!ca) { box.classList.add('oculto'); UI.caConf = null; return { ok: true, erros: 0 }; }
      box.classList.remove('oculto'); box.innerHTML = '<div class="ca-oficial">Consultando o CA ' + esc(ca) + '…</div>';
      const r = await enviar('consultarCA', { ca, familia: fam, descricao: desc });
      if (!r.ok) { box.innerHTML = '<div class="ca-oficial"><div class="prob erro">' + esc(r.erro) + '</div></div>'; return { ok: false, erros: 1 }; }
      const b = r.base, probs = r.problemas || [], erros = probs.filter(p => p.nivel === 'erro').length, bloqueios = probs.filter(p => p.nivel === 'erro' && !p.confirmavel).length;
      const linha = (t, v) => v ? '<dt>' + t + '</dt><dd>' + esc(v) + '</dd>' : '';
      box.innerHTML = '<div class="ca-oficial"><strong>CA ' + esc(r.ca) + ' no CAEPI</strong>' + (r.atualizadoEm ? ' <span class="nota">(base de ' + esc(String(r.atualizadoEm).slice(0, 10).split('-').reverse().join('/')) + ')</span>' : '') +
        (b ? '<dl>' + linha('Situação', b.situacao) + linha('Validade', b.validade ? b.validade.split('-').reverse().join('/') : '') + linha('Fabricante', b.fabricante + (b.cnpj ? ' · CNPJ ' + b.cnpj : '')) +
          linha('Equipamento', b.equipamento) + linha('Descrição', String(b.descricao || '').slice(0, 400)) + linha('Referência', b.referencia) + linha('Cor', b.cor) + linha('Aprovado para', b.aprovado_para) + '</dl>' : '') +
        probs.map(p => p.confirmavel ? '<div class="prob aviso">Confira: ' + esc(p.msg) + ' Se estiver certo, dá para salvar mesmo assim.</div>' : '<div class="prob ' + p.nivel + '">' + (p.nivel === 'erro' ? 'Corrija: ' : 'Atenção: ') + esc(p.msg) + '</div>').join('') +
        (b && !probs.length ? '<div class="prob ok">O CA confere com o item.</div>' : '') +
        '<p class="nota" style="margin:8px 0 0"><a href="' + esc(r.url) + '" target="_blank" rel="noopener">Ver no site do CAEPI</a></p></div>';
      UI.caConf = { chave: caChave(), erros, bloqueios, msgs: probs.filter(p => p.nivel === 'erro').map(p => p.msg) };
      return UI.caConf;
    };
    if ($('#cCAok')) {
      $('#cCAok').onclick = consultarCA;
      $('#cCA').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); consultarCA(); } });
      UI.caConf = null;
      if (E && E.caPadrao && ehEPI(E.fam)) consultarCA();
    }
    // base do CAEPI: situação e envio manual (Cadastros → CAs)
    if ($('#cbInfo')) {
      const infoTxt = i => i ? 'Base de ' + esc(String(i.data).slice(0, 10).split('-').reverse().join('/') + String(i.data).slice(10)) + ' · ' + Number(i.cas).toLocaleString('pt-BR') + ' CAs' + (i.origem ? ' · ' + esc(i.origem) : '') +
        (i.novos != null ? ' · última atualização: ' + i.novos + ' novos, ' + i.alterados + ' alterados, ' + i.removidos + ' removidos' : '') : 'A base ainda não foi carregada.';
      enviar('caepiInfo', {}).then(r => { if ($('#cbInfo')) $('#cbInfo').innerHTML = r.ok ? infoTxt(r.info) : esc(r.erro); });
      if ($('#cbEnviar')) $('#cbEnviar').onclick = async () => {
        const arq = $('#cbArq').files[0], prog = $('#cbProg'), bt = $('#cbEnviar');
        if (!arq) { toast('Escolha o arquivo da base.', 'erro'); return; }
        const passo = t => { prog.textContent = t; };
        bt.disabled = true;
        try {
          passo('Lendo o arquivo…');
          let u8 = new Uint8Array(await arq.arrayBuffer());
          if (u8[0] === 0x50 && u8[1] === 0x4b) throw new Error('Arquivo .zip: descompacte e envie o .csv, ou envie o .csv.gz como veio do site.');
          if (u8[0] === 0x1f && u8[1] === 0x8b) {
            passo('Descompactando…');
            const abrir = b => new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
            try { u8 = new Uint8Array(await abrir(window.CaepiCSV.cortarHtml(u8))); } catch (e) { u8 = new Uint8Array(await abrir(u8)); }
          }
          passo('Lendo os CAs…');
          await new Promise(ok => setTimeout(ok, 30));
          const { lista } = window.CaepiCSV.registros(window.CaepiCSV.textoDe(u8));
          if (lista.length < window.CaepiCSV.MINIMO) throw new Error('Só ' + lista.length + ' CAs no arquivo: não parece a base completa do CAEPI.');
          let r = await enviar('caepiCarga', { passo: 'inicio' });
          if (!r.ok) throw new Error(r.erro);
          const LOTE = 500;
          let novos = 0, alterados = 0;
          for (let i = 0; i < lista.length; i += LOTE) {
            passo('Comparando ' + Math.min(i + LOTE, lista.length).toLocaleString('pt-BR') + ' de ' + lista.length.toLocaleString('pt-BR') + ' CAs (grava só o que mudou)…');
            for (let t = 0; ; t++) {
              r = await enviar('caepiCarga', { passo: 'lote', registros: lista.slice(i, i + LOTE) });
              if (r.ok) break;
              if (t >= 2) throw new Error(r.erro);
              await new Promise(ok => setTimeout(ok, 1500));
            }
            novos += r.novos || 0; alterados += r.alterados || 0;
          }
          passo('Concluindo…');
          r = await enviar('caepiCarga', { passo: 'fim', arquivo: arq.name, cas: lista.map(x => x.ca), novos, alterados });
          if (!r.ok) throw new Error(r.erro);
          passo('');
          $('#cbInfo').innerHTML = infoTxt(r.info);
          toast('Base do CAEPI atualizada: ' + r.info.novos + ' novos, ' + r.info.alterados + ' alterados, ' + r.info.removidos + ' removidos.', 'ok');
        } catch (e) { passo(''); toast('Base do CAEPI não atualizada: ' + e.message, 'erro'); }
        bt.disabled = false;
      };
    }
    if (sub === 'materiais' && $('#cSalvar')) {
      montarFerrCad(E); ligarArmzMaterial();
      const ctlVis = () => $$('[data-ctl]').forEach(x => x.classList.toggle('oculto', !ehFerramenta(E ? E.fam : $('#cFam').value)));
      const higVis = ligarHigCad(E);
      if (!E && $('#cFam')) $('#cFam').addEventListener('change', () => { montarFerrCad(null); ctlVis(); higVis(); });
    }
    if (sub === 'checklists') desenharPerguntasChk();
    if ($('#cEtq')) $('#cEtq').onclick = () => { const it = C.mapa[UI.edit.reg.cod] || UI.edit.reg; abrirEtiquetasMaterial(linhasEtiqueta(it), 'Etiquetas · ' + it.cod); };
    $('#cSalvar').onclick = async e => {
      let acao, dados, msg;
      if (sub === 'materiais') {
        acao = 'salvarMaterial';
        dados = { codigo: E ? E.cod : '', descricao: $('#cDesc').value.trim().toUpperCase(), familia: E ? E.fam : $('#cFam').value, unidade: $('#cUn').value.trim().toUpperCase(),
          minimo: num($('#cMin').value), maximo: num($('#cMax').value), ca: $('#cCA').value, prazo: $('#cPrazo').value, ultimoCusto: $('#cUC').value, validade: $('#cVal').checked, ativo: E ? $('#cAtivo').checked : true, observacao: $('#cObs').value.trim(),
          modelo: E ? '' : $('#cModelo').value, variacao: E ? '' : $('#cVar').value.trim().toUpperCase() };
        if (ehFerramenta(dados.familia)) {
          dados.controle = $('#cCtl').value === 'Não tem' ? '' : $('#cCtl').value; dados.periodicidade = num($('#cPer').value); dados.checklist = $('#cChk').value;
          if (dados.controle && !(dados.periodicidade >= 1)) { toast('Informe a periodicidade da ' + dados.controle.toLowerCase() + ' em dias.', 'erro'); return; }
        }
        if (ehEPI(dados.familia)) { dados.higienizavel = $('#cHig').checked; const mh = dados.higienizavel ? $('#cHigModo').value : '';
          dados.voltaComo = mh === 'usar' ? $('#cVolta').value : ''; dados.custoHig = mh === 'usar' || mh === 'criar' ? $('#cHigC').value : '';
          if (mh === 'usar' && !dados.voltaComo) { toast('Escolha com qual código o item volta da higienização.', 'erro'); return; }
          if (mh === 'criar') dados.criarHig = { familia: $('#cHigFam').value, descricao: $('#cHigDesc').value.trim().toUpperCase(), tamanhos: $('#cHigTam').value }; }
        if (!dados.descricao || !dados.familia || !dados.unidade) { toast('Preencha descrição, família e unidade.', 'erro'); return; }
        const armz = lerArmzMaterial(dados.validade);
        if (typeof armz === 'string') { toast(armz, 'erro'); return; }
        dados.armaz = armz;
        if (!E && ehEmprestimo(dados.familia) && !(UI.cf && UI.cf.mini)) { toast('Inclua a foto da ferramenta: é obrigatória para ferramentas.', 'erro'); return; }
        if (dados.maximo && dados.minimo > dados.maximo) { toast('O mínimo não pode ser maior que o máximo.', 'erro'); return; }
        if (!E && !dados.modelo) {
          const par = modelosParecidos();
          if (par.length && !confirmar('Já existe o modelo ' + par[0].mod + ' ' + par[0].motivo + ':\n' + par[0].desc + '\n\nCriar um modelo novo mesmo assim?')) return;
        }
        if (CFG.nuvem && dados.ca && ehEPI(dados.familia)) {
          dados.ca = String(dados.ca).replace(/\D/g, '');
          const conf = UI.caConf && UI.caConf.chave === caChave() ? UI.caConf : await consultarCA();
          if (conf.erros && (conf.bloqueios == null || conf.bloqueios)) { toast('O CA não pode ser usado neste item. Veja o motivo abaixo do formulário.', 'erro'); $('#caRes').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
          if (conf.erros) {
            // só divergências que dá para confirmar (tipo de EPI / fabricante): avisa e deixa salvar mesmo assim
            const ok = await confirmarAvisoCA(conf.msgs.map(m => '<p class="msg aviso" style="box-shadow:none;max-width:none">' + esc(m) + '</p>').join(''),
              'Se você conferiu e o CA está certo para este item (ex.: material reaproveitado ou de vários tamanhos), pode salvar mesmo assim.');
            if (!ok) { $('#caRes').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
            dados.confirmarCA = true;
          }
        }
        msg = r => (E ? 'Material ' + r.codigo + ' atualizado.' : 'Material cadastrado com o código ' + r.codigo + '.') + (r.higienizado ? ' Higienizado criado: ' + r.higienizado + '.' : '');
      }
      if (sub === 'cas') {
        acao = 'salvarCA';
        dados = { ca: $('#caNum').value.trim(), tipo: $('#caTipo').value, fabricante: $('#caFab').value.trim(), descricao: $('#caDesc').value.trim(), validade: $('#caVal').value,
          preco: num($('#caPreco').value), base: $('#caBase').value.trim(), ativo: E ? $('#caAtivo').checked : true, novo: !E };
        if (!dados.ca || !dados.tipo) { toast('Informe o número do CA e o tipo de EPI.', 'erro'); return; }
        msg = r => 'CA ' + r.ca + (E ? ' atualizado.' : ' cadastrado.');
      }
      if (sub === 'locais') {
        acao = 'salvarLocal';
        dados = { codigo: $('#lcCod').value.trim().toUpperCase(), descricao: $('#lcDesc').value.trim(), area: $('#lcArea').value.trim(), ativo: E ? $('#lcAtivo').checked : true, novo: !E };
        if (!dados.codigo) { toast('Informe o código do local.', 'erro'); return; }
        msg = r => (E ? 'Local ' : 'Local cadastrado: ') + r.codigo + (E ? ' atualizado.' : '.');
      }
      if (sub === 'pessoas') { acao = 'salvarPessoa'; dados = { nome: $('#pNome').value.trim().toUpperCase(), matricula: $('#pMat').value.trim(), funcao: $('#pFunc').value.trim().toUpperCase(), ativo: $('#pAtivo').checked }; if (!dados.nome) { toast('Informe o nome.', 'erro'); return; } msg = 'Pessoa salva.'; }
      if (sub === 'checklists') {
        acao = 'salvarChecklistModelo';
        const pg = (UI.chkEd ? UI.chkEd.perguntas : []).map(q => ({ t: String(q.t || '').trim(), tipo: q.tipo, se: q.se })).filter(q => q.t);
        dados = { modelo: $('#ckNome').value.trim(), original: E ? E.nome : '', usarEm: $('#ckUso').value, obrigatorio: $('#ckObr').checked, ativo: E ? $('#ckAtivo').checked : true, perguntas: pg };
        if (!dados.modelo) { toast('Informe o nome do modelo.', 'erro'); return; }
        if (!pg.length) { toast('Inclua pelo menos uma pergunta.', 'erro'); return; }
        msg = 'Checklist ' + dados.modelo + ' salvo.';
      }
      if (sub === 'frentes') { acao = 'salvarFrente'; dados = { frente: $('#frNome').value.trim(), descricao: $('#frDesc').value.trim(), ativo: E ? $('#frAtivo').checked : true, novo: !E }; if (!dados.frente) { toast('Informe o nome da equipe / frente.', 'erro'); return; } msg = 'Equipe / frente salva.'; }
      if (sub === 'destinos') { acao = 'salvarDestino'; dados = { destino: $('#dNome').value.trim(), tipo: $('#dTipo').value, ativo: $('#dAtivo').checked }; if (!dados.destino) { toast('Informe o destino.', 'erro'); return; } msg = 'Destino salvo.'; }
      if (sub === 'familias') { acao = 'salvarFamilia'; dados = { familia: $('#fNome').value.trim(), prefixo: $('#fPre').value.trim().toUpperCase(), ativo: $('#fAtivo').checked, tipo: $('#fTipo').value, checklistPadrao: $('#fChk').value }; if (!dados.familia) { toast('Informe a família.', 'erro'); return; } msg = 'Família salva.'; }
      const estS = sub === 'materiais' ? UI.estEd : null; // a recarga redesenha o formulário: guarda as linhas antes
      const r = await gravar(acao, dados, e.target, msg);
      if (r && estS) await salvarEstMaterial(r.codigo || dados.codigo, estS);
      if (r && sub === 'materiais' && ehFerramenta(dados.familia)) await posSalvarFerr(r.codigo || dados.codigo);
      if (r) { UI.edit = null; UI.chkEd = null; renderCadastros(); }
    };
  }
  /** editor das perguntas do modelo de checklist (Cadastros → Checklists) */
  function desenharPerguntasChk() {
    const box = $('#ckPerg'), K = UI.chkEd; if (!box || !K) return;
    box.innerHTML = '<div class="tab-wrap" style="margin-top:8px"><table><thead><tr><th>#</th><th>Pergunta</th><th>Resposta</th><th>Se "Não OK"</th><th></th></tr></thead><tbody>' +
      K.perguntas.map((q, i) => '<tr><td>' + (i + 1) + '</td><td><input type="text" data-pq="' + i + '" value="' + esc(q.t) + '" style="width:100%;min-width:220px" placeholder="Ex.: Degraus sem trinca ou empeno"></td>' +
        '<td><select data-pt="' + i + '">' + Object.keys(CHK_TIPOS).map(k => '<option value="' + k + '"' + (q.tipo === k ? ' selected' : '') + '>' + CHK_TIPOS[k] + '</option>').join('') + '</select></td>' +
        '<td>' + (q.tipo === 'foto' ? '<span class="nota">—</span>' : '<select data-ps="' + i + '">' + Object.keys(CHK_SE).map(k => '<option value="' + k + '"' + (q.se === k ? ' selected' : '') + '>' + CHK_SE[k] + '</option>').join('') + '</select>') + '</td>' +
        '<td style="white-space:nowrap"><button class="btn peq" type="button" data-pm="' + i + ':-1" title="Subir">↑</button> <button class="btn peq" type="button" data-pm="' + i + ':1" title="Descer">↓</button> <button class="btn peq perigo" type="button" data-px="' + i + '" title="Remover">✕</button></td></tr>').join('') +
      '</tbody></table></div><div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn peq" type="button" id="ckAdd">+ Pergunta</button><button class="btn peq" type="button" id="ckColar">Colar lista</button></div>' +
      '<div id="ckColarBox" class="oculto" style="margin-top:8px"><textarea id="ckColarTxt" rows="5" placeholder="Uma pergunta por linha" style="width:100%"></textarea><button class="btn peq prim" type="button" id="ckColarOk" style="margin-top:6px">Incluir perguntas</button></div>';
    $$('[data-pq]', box).forEach(x => x.oninput = () => { K.perguntas[+x.dataset.pq].t = x.value; });
    $$('[data-pt]', box).forEach(x => x.onchange = () => { K.perguntas[+x.dataset.pt].tipo = x.value; desenharPerguntasChk(); });
    $$('[data-ps]', box).forEach(x => x.onchange = () => { K.perguntas[+x.dataset.ps].se = x.value; });
    $$('[data-pm]', box).forEach(b => b.onclick = () => { const [i, d] = b.dataset.pm.split(':').map(Number), j = i + d; if (j < 0 || j >= K.perguntas.length) return; const t = K.perguntas[i]; K.perguntas[i] = K.perguntas[j]; K.perguntas[j] = t; desenharPerguntasChk(); });
    $$('[data-px]', box).forEach(b => b.onclick = () => { K.perguntas.splice(+b.dataset.px, 1); desenharPerguntasChk(); });
    $('#ckAdd').onclick = () => { K.perguntas.push({ t: '', tipo: 'ok', se: 'registra' }); desenharPerguntasChk(); const ul = $$('[data-pq]', box).pop(); if (ul) ul.focus(); };
    $('#ckColar').onclick = () => $('#ckColarBox').classList.toggle('oculto');
    $('#ckColarOk').onclick = () => { $('#ckColarTxt').value.split(/\r?\n/).map(x => x.trim()).filter(Boolean).forEach(t => K.perguntas.push({ t, tipo: 'ok', se: 'registra' }));
      K.perguntas = K.perguntas.filter(q => String(q.t).trim()); desenharPerguntasChk(); };
  }

  function subAbasCad(subs) {
    const wms = cadWms();
    if (wms === 'locais') return '<h2 class="secao">' + esc((LOC_ROT.find(x => x[0] === ((UI.locV || {}).vista || 'enderecos')) || LOC_ROT[0])[1]) + '</h2>';
    if (wms) return '<h2 class="secao">Materiais</h2>';
    return '<h2 class="secao">' + esc(subs[UI.cad] || 'Cadastros') + '</h2>';
  }
  function ligarSubAbasCad(el) { $$('[data-sub]', el).forEach(b => b.onclick = () => { UI.cad = b.dataset.sub; UI.edit = null; renderCadastros(); }); }

  // ---- Centros de custo: não se excluem; renomear e inativar pedem justificativa e ficam no histórico
  function renderCadCC(el, subs) {
    const E = UI.edit && UI.edit.tipo === 'destinos' ? UI.edit.reg : null;
    const ed = pode('destinos');
    const uso = {}; C.movs.forEach(m => { if (m.ativo && m.cc) uso[m.cc] = (uso[m.cc] || 0) + (m.tipo === 'Saída' || m.tipo === 'Entrega histórica' ? m.vt : 0); });
    const t = tabela('cadCC', [
      { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
      { t: 'Centro de custo', k: r => r.nome, h: r => esc(r.nome) },
      { t: 'Tipo', k: r => r.tipo, h: r => esc(r.tipo) },
      { t: 'Consumo total', num: 1, k: r => uso[r.cod] || 0, h: r => brl(uso[r.cod] || 0) },
      { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
    ], C.destinos, { ordem: { c: 0, d: 1 }, clique: ed ? r => { UI.edit = { tipo: 'destinos', reg: r }; renderCadastros(); } : null });
    const hist = C.ccHist.filter(h => !E || h['Código'] === E.cod).slice().reverse().slice(0, 60);
    el.innerHTML = subAbasCad(subs) +
      (ed ? '<div class="painel"><h3>' + (E ? 'Editar ' + esc(E.cod) : 'Novo centro de custo') + '</h3><div class="form-grade">' +
        '<div class="campo largo"><label>Nome <span class="obr">*</span></label><input type="text" id="ccNome" value="' + esc(E ? E.nome : '') + '" placeholder="Equipamento, área ou atividade"></div>' +
        '<div class="campo"><label>Tipo</label><select id="ccTipo">' + ['Equipamento', 'Área', 'Atividade'].map(x => '<option' + (E && E.tipo === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
        (E ? '<label class="check"><input type="checkbox" id="ccAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' +
          '<div class="campo largo"><label>Justificativa <span class="nota">(obrigatória para renomear ou inativar)</span></label><input type="text" id="ccJust"></div>' : '') +
        '</div><p class="nota">O código (CC-001…) é gerado pelo sistema e não muda. Centro de custo não é excluído: inative quando não for mais usado. O histórico de lançamentos continua ligado ao código.</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="ccSalvar">' + (E ? 'Salvar alterações' : 'Cadastrar') + '</button></div></div>' : '') +
      '<div style="margin-top:16px" id="tCad">' + buscaCad() + t.html + '</div>' +
      (hist.length ? '<h3 style="margin-top:22px">Histórico de alterações' + (E ? ' · ' + esc(E.cod) : '') + '</h3><div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Quando</th><th class="sem-ordem">Código</th><th class="sem-ordem">Alteração</th><th class="sem-ordem">De → para</th><th class="sem-ordem">Por</th><th class="sem-ordem">Justificativa</th></tr></thead><tbody>' +
        hist.map(h => '<tr><td>' + fmtD(dataStr(h['Registrado em'])) + '</td><td>' + esc(h['Código']) + '</td><td>' + esc(h['Alteração']) + '</td><td>' + esc((h['De'] !== '' ? h['De'] + ' → ' : '') + h['Para']) + '</td><td>' + esc(h['Por']) + '</td><td>' + esc(h['Justificativa']) + '</td></tr>').join('') + '</tbody></table></div>' : '');
    ligarSubAbasCad(el);
    ligarTabela($('#tCad'), t); ligarBuscaCad(el);
    if ($('#cNovo')) $('#cNovo').onclick = () => { UI.edit = null; renderCadastros(); };
    if ($('#ccSalvar')) $('#ccSalvar').onclick = async e => {
      const dados = { codigo: E ? E.cod : '', nome: $('#ccNome').value.trim(), tipo: $('#ccTipo').value, ativo: E ? $('#ccAtivo').checked : true, justificativa: E ? $('#ccJust').value.trim() : '' };
      if (!dados.nome) { toast('Informe o nome.', 'erro'); return; }
      const r = await gravar('salvarCentroCusto', dados, e.target, r => 'Centro de custo ' + r.codigo + ' salvo.');
      if (r) { UI.edit = null; renderCadastros(); }
    };
  }

  // ---- Endereços: ÁREA + estrutura da área (ex.: ALM-001-002-003), áreas, geração em lote, etiquetas
  const TIPOS_LOCAL = ['Armazenagem', 'Higienização', 'Quarentena', 'Sucata', 'Outros'];
  const EST_PADRAO = [{ nome: 'Corredor', dig: 3 }, { nome: 'Coluna', dig: 3 }, { nome: 'Nível', dig: 3 }];
  function areaDe(cod) { return C.areas.find(a => a.cod === cod) || null; }
  function fmtParte(v, dig) { const t = String(v == null ? '' : v).trim().toUpperCase(); return /^\d+$/.test(t) ? String(parseInt(t, 10)).padStart(dig, '0') : t; }
  function codEnd(area, est, partes) { return [area].concat(est.map((e, i) => fmtParte(partes[i], e.dig))).join('-'); }
  function posicaoTxt(l) {
    if (l.partes.length) { const a = areaDe(l.area); return l.partes.map((p, i) => ((a && a.est[i]) ? a.est[i].nome : 'Parte ' + (i + 1)) + ' ' + p).join(' · '); }
    if (l.prat !== '') return 'Prateleira ' + l.prat + (l.nivel !== '' ? ' · Nível ' + l.nivel : '');
    return '';
  }
  function renderCadLocais(el, subs) {
    const V = UI.locV = UI.locV || { vista: 'enderecos', area: '' };
    const ed = pode('locais');
    let corpo = '', t, XA = null;
    if (['areasArm', 'tiposPos', 'pend'].includes(V.vista)) { XA = htmlArmz(V.vista); corpo = XA.corpo; t = XA.t; }
    else if (V.vista === 'areas') {
      const E = UI.edit && UI.edit.tipo === 'areas' ? UI.edit.reg : null;
      const nEnd = {}; C.locais.forEach(l => { if (l.area) nEnd[l.area] = (nEnd[l.area] || 0) + 1; });
      t = tabela('cadArea', [
        { t: 'Tipo de depósito', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Finalidade', k: r => r.tipo, h: r => esc(r.tipo) },
        { t: 'Estrutura', k: r => r.est.map(e => e.nome).join(' · '), h: r => r.est.length ? esc(r.est.map(e => e.nome + ' (' + e.dig + ')').join(' · ')) + '<br><span class="nota">ex.: ' + esc(codEnd(r.cod, r.est, r.est.map(() => 1))) + '</span>' : '<span class="nota">local especial (só a área)</span>' },
        { t: 'Endereços', num: 1, k: r => nEnd[r.cod] || 0, h: r => qtd(nEnd[r.cod] || 0) },
        { t: 'Ativa', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.areas, { ordem: { c: 0, d: 1 }, clique: ed ? r => { UI.edit = { tipo: 'areas', reg: r }; renderCadastros(); } : null });
      corpo = ed ? '<div class="painel"><h3>' + (E ? 'Editar tipo de depósito ' + esc(E.cod) : 'Novo tipo de depósito') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Código do tipo de depósito <span class="obr">*</span></label><input type="text" id="arCod" maxlength="12" style="text-transform:uppercase" value="' + esc(E ? E.cod : '') + '"' + (E ? ' readonly' : '') + ' placeholder="Ex.: ALM, EPI, PATIO"></div>' +
        '<div class="campo largo"><label>Descrição</label><input type="text" id="arDesc" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: Almoxarifado principal"></div>' +
        '<div class="campo"><label>Finalidade</label><select id="arTipo">' + TIPOS_LOCAL.map(x => '<option' + (E && E.tipo === x ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
        (E ? '<label class="check"><input type="checkbox" id="arAtivo"' + (E.ativo ? ' checked' : '') + '> Ativa</label>' : '') +
        '</div><h3 style="margin-top:14px">Estrutura do endereço depois do tipo de depósito</h3><div class="form-grade">' +
        [0, 1, 2, 3].map(i => { const e = (E ? E.est : EST_PADRAO)[i] || { nome: '', dig: 3 };
          return '<div class="campo"><label>Parte ' + (i + 1) + '</label><input type="text" data-estnome="' + i + '" value="' + esc(e.nome) + '" placeholder="' + (i ? '(não usar)' : 'Ex.: Corredor') + '" maxlength="20"></div>' +
            '<div class="campo"><label>Dígitos</label><select data-estdig="' + i + '">' + [1, 2, 3, 4].map(d => '<option' + (d === e.dig ? ' selected' : '') + '>' + d + '</option>').join('') + '</select></div>'; }).join('') +
        '</div><p class="nota" id="arPrev"></p><p class="nota">Ex.: Corredor 3 · Coluna 3 · Nível 3 → ALM-001-002-003. Deixe todas as partes em branco para um local especial que é só o tipo de depósito (HIGIENIZACAO, SUCATA, QUARENTENA). ' +
        'Mudar a estrutura não muda os endereços já criados: vale para os novos.</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' + (nEnd[E.cod] ? '' : '<button class="btn perigo" type="button" id="arExcluir">Excluir tipo de depósito</button>') : '') + '<button class="btn prim" type="button" id="arSalvar">Salvar tipo de depósito</button></div></div>' : '';
    } else {
      const E = UI.edit && UI.edit.tipo === 'locais' ? UI.edit.reg : null;
      const nMat = {}; C.mats.forEach(m => { if (m.ativo) m.fixos.forEach(f => { nMat[f] = (nMat[f] || 0) + 1; }); });
      const nSaldo = {}, valor = {};
      C.mats.forEach(m => Object.keys(m.locs).forEach(k => { if (m.locs[k] > 1e-9) { nSaldo[k] = (nSaldo[k] || 0) + 1; valor[k] = (valor[k] || 0) + valorEm(m, k, m.locs[k]); } }));
      const lista = C.locais.filter(l => !V.area || l.area === V.area);
      const occ = ocupacao();
      t = tabela('cadLoc', [
        { t: 'Endereço', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Tipo de depósito', k: r => r.area, h: r => esc(r.area) },
        { t: 'Posição', k: r => posicaoTxt(r), h: r => esc(posicaoTxt(r) || '—') },
        { t: 'Área de armazenamento', k: r => r.aArm, h: r => r.aArm ? esc(r.aArm) : '<span class="nota">—</span>' },
        { t: 'Tipo de posição', k: r => r.tipoPos, h: r => r.tipoPos ? esc(r.tipoPos) : '<span class="nota">—</span>' },
        { t: 'Ocupação (peso · vol.)', k: r => { const x = occ[r.cod]; return x ? Math.max(x.pPeso || 0, x.pVol || 0) : -1; }, h: r => seloOcup(occ[r.cod]) },
        { t: 'Bloqueio', k: r => (r.blEnt ? 'E' : '') + (r.blSai ? 'S' : ''), h: r => r.blEnt || r.blSai ? '<span class="selo zerado" title="' + esc(r.motBloq) + '">' + [r.blEnt ? 'entrada' : '', r.blSai ? 'saída' : ''].filter(Boolean).join(' e ') + '</span>' : '' },
        { t: 'Finalidade', k: r => r.tipoLoc, h: r => esc(r.tipoLoc) },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Itens com saldo', num: 1, k: r => nSaldo[r.cod] || 0, h: r => qtd(nSaldo[r.cod] || 0) },
        { t: 'Endereço fixo de', num: 1, k: r => nMat[r.cod] || 0, h: r => qtd(nMat[r.cod] || 0) + ' mat.' },
        { t: 'Valor', num: 1, k: r => valor[r.cod] || 0, h: r => brl(valor[r.cod] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') },
        { t: '', h: r => (nSaldo[r.cod] ? '<button class="btn peq" type="button" data-verloc="' + esc(r.cod) + '">Ver estoque</button>' : '') }
      ], lista, { ordem: { c: 0, d: 1 }, clique: ed ? r => { UI.edit = { tipo: 'locais', reg: r }; renderCadastros(); } : null, sel: ed ? selCad('cadLoc') : null });
      const areasAt = C.areas.filter(a => a.ativo);
      const selArmz = (pre, dep) => '<div class="campo"><label for="' + pre + 'AArm">Área de armazenamento</label><select id="' + pre + 'AArm">' + optsAArm(dep, '') + '</select></div>' +
        '<div class="campo"><label for="' + pre + 'TP">Tipo de posição</label><select id="' + pre + 'TP">' + optsTP('') + '</select></div>';
      const selArea = (id, v) => '<select id="' + id + '"><option value="">Selecione…</option>' + areasAt.map(a => '<option value="' + esc(a.cod) + '"' + (a.cod === v ? ' selected' : '') + '>' + esc(a.cod + (a.desc ? ' · ' + a.desc : '')) + '</option>').join('') + '</select>';
      const tipoDa = a => '<div class="campo"><label>Finalidade <span class="nota">(vem do tipo de depósito)</span></label><input type="text" readonly value="' + esc(a ? a.tipo : '—') + '"></div>';
      corpo = '<div class="linha-acoes"><span class="nota">Filtrar tipo de depósito: <select id="locArea"><option value="">Todos</option>' + C.areas.map(a => '<option' + (a.cod === V.area ? ' selected' : '') + '>' + esc(a.cod) + '</option>').join('') + '</select> · ' + lista.length + ' endereços</span>' +
        '<button class="btn" type="button" id="locEtq">Imprimir etiquetas (' + lista.filter(l => l.ativo).length + ')</button></div>';
      if (ed && E) {
        corpo += '<div class="painel"><h3>Editar endereço ' + esc(E.cod) + '</h3><div class="form-grade">' +
          '<div class="campo largo"><label>Descrição</label><input type="text" id="lcDesc" value="' + esc(E.desc) + '"></div>' +
          tipoDa(areaDe(E.area)) +
          '<label class="check"><input type="checkbox" id="lcAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' +
          blocoArmzEndereco(E, occ) +
          '</div><p class="nota">O código do endereço não muda. Para trocar de endereço, cadastre o novo, transfira o saldo (WMS → Transferência → Esvaziar um local) e depois exclua ou inative este. ' +
          'Excluir tira o endereço do cadastro de vez (o código fica só no histórico); só vale para endereço sem saldo, sem inventário em andamento, sem patrimônio guardado e que não seja endereço fixo de material.</p>' +
          '<div class="rodape-form"><button class="btn" type="button" id="cNovo">Cancelar edição</button><button class="btn perigo" type="button" id="lcExcluir">Excluir endereço</button><button class="btn prim" type="button" id="lcSalvar">Salvar alterações</button></div></div>';
      } else if (ed) {
        const aN = areaDe(V.novaArea || V.area || ''), estN = aN ? aN.est : [];
        corpo += '<div class="painel"><h3>Novo endereço</h3><div class="form-grade">' +
          '<div class="campo"><label>Tipo de depósito <span class="obr">*</span></label>' + selArea('lcArea', aN ? aN.cod : '') + '</div>' +
          estN.map((e, i) => '<div class="campo"><label>' + esc(e.nome) + ' <span class="nota">(' + e.dig + ' díg.)</span></label><input type="text" data-parte="' + i + '" maxlength="' + e.dig + '" style="text-transform:uppercase" placeholder="' + '0'.repeat(e.dig - 1) + '1"></div>').join('') +
          tipoDa(aN) + selArmz('lcN', aN ? aN.cod : '') +
          '<div class="campo largo"><label>Descrição</label><input type="text" id="lcDesc"></div>' +
          '<div class="campo"><label>Código</label><input type="text" id="lcPrev" readonly></div>' +
          '</div><p class="nota">' + (aN ? (estN.length ? 'Estrutura do tipo de depósito ' + esc(aN.cod) + ': ' + esc(estN.map(e => e.nome + ' (' + e.dig + ')').join(' · ')) + '. Números ganham zeros à esquerda.' : '<b>O tipo de depósito ' + esc(aN.cod) + ' não tem estrutura de endereço</b>: o local será o próprio tipo de depósito (local especial). Para criar endereços com partes (ex.: Rua e Box), defina a estrutura em Tipos de depósito → editar ' + esc(aN.cod) + '.') : 'Escolha o tipo de depósito: os campos seguem a estrutura dele.') + '</p>' +
          '<div class="rodape-form"><button class="btn prim" type="button" id="lcSalvar">Cadastrar endereço</button></div></div>';
        const aG = areaDe(V.gerArea || V.area || ''), estG = aG ? aG.est : [];
        corpo += '<details class="painel" style="margin-top:12px"' + (V.gerAberto ? ' open' : '') + ' id="gDet"><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">Gerar vários endereços de uma vez</summary><div class="form-grade" style="margin-top:10px">' +
          '<div class="campo"><label>Tipo de depósito <span class="obr">*</span></label>' + selArea('gArea', aG ? aG.cod : '') + '</div>' +
          estG.map((e, i) => '<div class="campo"><label>' + esc(e.nome) + ' de</label><input type="text" maxlength="' + e.dig + '" style="text-transform:uppercase" placeholder="1 ou A" data-gde="' + i + '" value="1"></div>' +
            '<div class="campo"><label>até</label><input type="text" maxlength="' + e.dig + '" style="text-transform:uppercase" placeholder="' + (Math.pow(10, e.dig) - 1) + ' ou Z" data-gate="' + i + '" value="' + (i === estG.length - 1 ? 3 : 1) + '"></div>').join('') +
          tipoDa(aG) + selArmz('g', aG ? aG.cod : '') +
          '<div class="campo largo"><label>Descrição (opcional)</label><input type="text" id="gDesc"></div>' +
          '</div><p class="nota" id="gPrev">' + (aG && !estG.length ? '<b>O tipo de depósito ' + esc(aG.cod) + ' não tem estrutura de endereço.</b> Defina as partes (ex.: Rua 3 dígitos · Box 2 dígitos) em Tipos de depósito → editar ' + esc(aG.cod) + '; depois volte aqui.' : '') + '</p><div class="rodape-form"><button class="btn prim" type="button" id="gGerar"' + (estG.length ? '' : ' disabled') + '>Gerar endereços</button></div></details>';
      }
    }
    el.innerHTML = subAbasCad(subs) +
      corpo + '<div style="margin-top:16px" id="tCad">' + buscaCad() + barraSel(t) + t.html + '</div>';
    ligarBarraSel(el, t); ligarBuscaCad(el);
    ligarSubAbasCad(el);
    ligarTabela($('#tCad'), t);
    if (XA) XA.ligar(el);
    $$('[data-locv]', el).forEach(b => b.onclick = () => { V.vista = b.dataset.locv; UI.edit = null; renderCadastros(); });
    $$('[data-verloc]', el).forEach(b => b.onclick = () => { UI.est.local = b.dataset.verloc; irPara('estoque'); });
    if ($('#cNovo')) $('#cNovo').onclick = () => { UI.edit = null; renderCadastros(); };
    if ($('#locArea')) $('#locArea').onchange = e => { V.area = e.target.value; renderCadastros(); };
    if ($('#locEtq')) $('#locEtq').onclick = () => imprimirEtiquetasEnd(C.locais.filter(l => l.ativo && (!V.area || l.area === V.area)));
    const lerEst = () => [0, 1, 2, 3].map(i => ({ nome: $('[data-estnome="' + i + '"]').value.trim(), digitos: num($('[data-estdig="' + i + '"]').value) })).filter(x => x.nome);
    const prevEst = () => { if (!$('#arPrev')) return; const est = lerEst(), a = ($('#arCod').value || 'ÁREA').trim().toUpperCase();
      $('#arPrev').textContent = est.length ? 'Exemplo: ' + codEnd(a, est.map(x => ({ dig: x.digitos })), est.map(() => 1)) : 'Sem partes: o local é o próprio tipo de depósito ' + a + '.'; };
    $$('[data-estnome],[data-estdig],#arCod', el).forEach(x => { x.oninput = prevEst; x.onchange = prevEst; });
    prevEst();
    if ($('#arSalvar')) $('#arSalvar').onclick = async e => {
      const E = UI.edit && UI.edit.tipo === 'areas' ? UI.edit.reg : null;
      const dados = { area: $('#arCod').value.trim().toUpperCase(), descricao: $('#arDesc').value.trim(), tipo: $('#arTipo').value, ativo: E ? $('#arAtivo').checked : true, estrutura: lerEst() };
      if (!dados.area) { toast('Informe o código do tipo de depósito.', 'erro'); return; }
      if (await gravar('salvarArea', dados, e.target, r => 'Tipo de depósito ' + dados.area + ' salvo.' + (r.enderecosAtualizados ? ' ' + r.enderecosAtualizados + ' endereço(s) passaram para a finalidade ' + dados.tipo + '.' : ''))) { UI.edit = null; renderCadastros(); }
    };
    const aN = $('#lcArea') ? areaDe($('#lcArea').value) : null;
    const prev = () => { if (!$('#lcPrev')) return; const a = areaDe($('#lcArea').value); if (!a) { $('#lcPrev').value = ''; return; }
      $('#lcPrev').value = a.est.length ? codEnd(a.cod, a.est, a.est.map((x, i) => $('[data-parte="' + i + '"]').value || '…')) : a.cod; };
    $$('[data-parte]', el).forEach(x => x.oninput = prev);
    if ($('#lcArea')) $('#lcArea').onchange = e => { V.novaArea = e.target.value; renderCadastros(); };
    prev();
    const faixas = () => { const a = areaDe($('#gArea') ? $('#gArea').value : ''); return a ? a.est.map((x, i) => ({ de: $('[data-gde="' + i + '"]').value.trim().toUpperCase(), ate: $('[data-gate="' + i + '"]').value.trim().toUpperCase() })) : []; };
    /** valores de uma faixa: números (1 a 12) ou letras (A a D, AA a AC); devolve texto de erro se não der */
    const seqFaixa = (f, e) => {
      if (/^\d+$/.test(f.de) && /^\d+$/.test(f.ate)) { const x = +f.de, y = +f.ate, max = Math.pow(10, e.dig) - 1; if (x > y || y > max) return e.nome + ': números de 0 a ' + max + ', início menor ou igual ao fim.'; const l = []; for (let v = x; v <= y && l.length <= 500; v++) l.push(v); return l; }
      if (/^[A-Z]+$/.test(f.de) && /^[A-Z]+$/.test(f.ate)) {
        const n = t => t.split('').reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0), t = v => { let s = ''; while (v > 0) { const r = (v - 1) % 26; s = String.fromCharCode(65 + r) + s; v = Math.floor((v - 1) / 26); } return s; };
        if (n(f.de) > n(f.ate)) return e.nome + ': a letra inicial vem depois da final.'; if (f.ate.length > e.dig) return e.nome + ': no máximo ' + e.dig + ' letra(s).';
        const l = []; for (let v = n(f.de); v <= n(f.ate) && l.length <= 500; v++) l.push(t(v)); return l;
      }
      return e.nome + ': use números nos dois campos (1 a 12) ou letras nos dois (A a D).';
    };
    const listaGer = () => { const a = areaDe($('#gArea').value); if (!a || !a.est.length) return [];
      const seqs = faixas().map((f, i) => seqFaixa(f, a.est[i])), erro = seqs.find(x => typeof x === 'string');
      if (erro) return erro;
      let combos = [[]]; seqs.forEach(l => { const n = []; combos.forEach(c => l.forEach(v => n.push(c.concat([v])))); combos = n.length > 501 ? n.slice(0, 501) : n; });
      return combos.length > 500 ? null : combos.map(c => codEnd(a.cod, a.est, c)); };
    const prevG = () => { if (!$('#gPrev') || !areaDe($('#gArea').value) || !areaDe($('#gArea').value).est.length) return; const l = listaGer();
      $('#gPrev').textContent = typeof l === 'string' ? l : l === null ? 'Mais de 500 endereços: diminua as faixas.' : l.length ? l.length + ' endereços: ' + l[0] + ' … ' + l[l.length - 1] : 'Confira as faixas.'; };
    $$('[data-gde],[data-gate]', el).forEach(x => { x.oninput = prevG; x.onchange = prevG; });
    if ($('#gArea')) $('#gArea').onchange = e => { V.gerArea = e.target.value; V.gerAberto = true; renderCadastros(); };
    prevG();
    if ($('#gGerar')) $('#gGerar').onclick = async e => {
      const a = areaDe($('#gArea').value);
      if (!a) { toast('Escolha o tipo de depósito.', 'erro'); return; }
      const l = listaGer();
      if (typeof l === 'string') { toast(l, 'erro'); return; }
      if (l === null) { toast('No máximo 500 endereços por vez.', 'erro'); return; }
      if (!l.length) { toast('Confira as faixas: o início não pode ser maior que o fim.', 'erro'); return; }
      const ja = l.filter(c => C.mapaLoc[c]), novos = l.filter(c => !C.mapaLoc[c]);
      if (!novos.length) { toast('Todos esses endereços já existem.', 'erro'); return; }
      if (!confirmar('Serão criados ' + novos.length + ' endereços:\n' + novos.join(', ') + (ja.length ? '\n\nJá existem (não mudam): ' + ja.join(', ') : '') + '\n\nConfirma?')) return;
      const dados = { area: a.cod, faixas: faixas(), descricao: $('#gDesc').value.trim(), areaArm: $('#gAArm').value, tipoPos: $('#gTP').value };
      const r = await gravar('gerarEnderecos', dados, e.target, r => r.criados + ' endereços criados' + (r.existentes ? ' (' + r.existentes + ' já existiam)' : '') + '.');
      if (r) { V.area = a.cod; V.gerAberto = false; renderCadastros(); }
    };
    if ($('#lcExcluir')) $('#lcExcluir').onclick = e => { const c = UI.edit.reg.cod;
      excluirCad('Excluir o endereço ' + c + '? Ele sai do cadastro de vez; o código continua só no histórico das movimentações.', 'excluirLocais', { codigos: [c] }, e.target, 'Endereço ' + c + ' excluído.'); };
    if ($('#arExcluir')) $('#arExcluir').onclick = e => { const c = UI.edit.reg.cod;
      excluirCad('Excluir o tipo de depósito ' + c + '?', 'excluirArea', { area: c }, e.target, 'Tipo de depósito ' + c + ' excluído.'); };
    if ($('#lcSalvar')) $('#lcSalvar').onclick = async e => {
      const E = UI.edit && UI.edit.tipo === 'locais' ? UI.edit.reg : null;
      const a = E ? null : areaDe($('#lcArea').value);
      const dados = E ? { codigo: E.cod, descricao: $('#lcDesc').value.trim(), ativo: $('#lcAtivo').checked, areaArm: $('#lcAArm').value, tipoPos: $('#lcTP').value,
          bloqEnt: $('#lcBlE').checked, bloqSai: $('#lcBlS').checked, motivoBloq: $('#lcMot').value.trim() }
        : { novo: true, area: a ? a.cod : '', partes: a ? a.est.map((x, i) => $('[data-parte="' + i + '"]').value.trim()) : [], descricao: $('#lcDesc').value.trim(), areaArm: $('#lcNAArm').value, tipoPos: $('#lcNTP').value };
      if (!E && !a) { toast('Escolha o tipo de depósito.', 'erro'); return; }
      if (E && (dados.bloqEnt || dados.bloqSai) && !dados.motivoBloq) { toast('Informe o motivo do bloqueio.', 'erro'); $('#lcMot').focus(); return; }
      if (!E && dados.partes.some(x => !x)) { toast('Preencha ' + a.est.map(x => x.nome).join(', ') + '.', 'erro'); return; }
      if (await gravar('salvarLocal', dados, e.target, r => 'Endereço ' + r.codigo + ' salvo.')) { UI.edit = null; renderCadastros(); }
    };
  }
  function imprimirEtiquetasEnd(lista) {
    abrirEtiquetas('endereco', lista.map(l => { const a = areaDe(l.area), pos = posicaoTxt(l), desc = l.desc || (a ? a.desc : '');
      return { cod: l.cod, pos: pos || 'Local especial', area: l.area || '—', tipo: l.tipoLoc || 'Armazenagem', copias: 1 }; }), 'Etiquetas de endereço');
  }


  // ------------------------------------------------------------------ ESTRATÉGIA DE ENTRADA (sugestão de endereço, com divisão)
  const estrLigada = () => C.cfg['Armazenagem: estratégia de entrada'] === 'Sim';
  /** saldo e ocupação que o lançamento em andamento já vai somar/tirar (para a sugestão considerar as linhas da lista) */
  function pendenteLanc(L) {
    const sal = {}, occ = {};
    const soma = (cod, loc, q) => { const m = C.mapa[cod]; if (!m || !loc) return; sal[cod + '|' + loc] = (sal[cod + '|' + loc] || 0) + q;
      const o = occ[loc] = occ[loc] || { peso: 0, vol: 0, itens: 0 }; o.peso += q * (m.peso || 0); o.vol += q * (m.vol || 0); if (q > 0) o.itens++; };
    ((L && L.itens) || []).forEach(i => {
      if (L.tipo === 'Transferência') { soma(i.codigo, i.local, -i.quantidade); soma(i.codigo, i.localDestino, i.quantidade); }
      else soma(i.codigo, i.local, (SIN_T[L.tipo] || 0) * i.quantidade);
    });
    return { sal, occ };
  }
  /**
   * Plano de endereços para guardar q unidades de m: [{ local, q, motivo }].
   * Linhas da estratégia em ordem. Linha com endereço fixo: só ele; o que não couber vai para o TRANSITORIO (ou para a próxima linha, se ela
   * também tiver endereço fixo). Linha sem endereço fixo: endereço que já tem o item (até o limite %) → endereço vazio.
   * Duas passadas por linha: primeiro com todas as regras, depois só com as "fixas". Sem estratégia → SEM_ESTRATEGIA; sobra → TRANSITORIO.
   * opc: { excluir: local de origem (transferência), pend: pendenteLanc(), ctx: estado compartilhado entre vários itens }
   */
  function planoEstrategia(m, q, opc) {
    opc = opc || {};
    const ctx = opc.ctx || {};
    ctx.occ = ctx.occ || (() => { const o = ocupacao(), p = (opc.pend && opc.pend.occ) || {}, r = {};
      new Set(Object.keys(o).concat(Object.keys(p))).forEach(k => { r[k] = { peso: ((o[k] || {}).peso || 0) + ((p[k] || {}).peso || 0), vol: ((o[k] || {}).vol || 0) + ((p[k] || {}).vol || 0), itens: ((o[k] || {}).itens || 0) + ((p[k] || {}).itens || 0) }; });
      return r; })();
    ctx.sal = ctx.sal || {};
    const salDe = loc => { const k = m.cod + '|' + loc; if (!(k in ctx.sal)) ctx.sal[k] = (m.locs[loc] || 0) + ((opc.pend && opc.pend.sal[k]) || 0); return ctx.sal[k]; };
    const ls = (C.estrat[m.cod] || []).filter(l => !l.ignorar);
    if (!ls.length) return [{ local: 'SEM_ESTRATEGIA', q, motivo: 'material sem estratégia' }];
    const inteiro = Math.abs(q - Math.round(q)) < 1e-9;
    const des = C.cfg['Armazenagem: desempate da estratégia'] || 'Mais cheia';
    const cmpCod = (a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true });
    const pct = (l) => { const tp = C.mapaTP[l.tipoPos], o = ctx.occ[l.cod] || { peso: 0, vol: 0 }; if (!tp) return 0; return Math.max(tp.pesoMax ? o.peso / tp.pesoMax : 0, tp.vol ? o.vol / tp.vol : 0); };
    const ordena = arr => arr.sort((a, b) => des === 'Ordem do endereço' ? cmpCod(a.cod, b.cod) : des === 'Mais vazia' ? pct(a) - pct(b) || cmpCod(a.cod, b.cod) : pct(b) - pct(a) || cmpCod(a.cod, b.cod));
    /** quanto do item ainda cabe no endereço (limite % só quando o endereço já tem o item) */
    const cabe = (l, lim) => {
      const tp = C.mapaTP[l.tipoPos]; if (!tp) return Infinity;
      if (m.alt > 0 && !cabeMedidas(m, tp)) return 0;
      const o = ctx.occ[l.cod] || { peso: 0, vol: 0 }, f = (lim || 100) / 100;
      let c = Infinity;
      if (m.peso > 0 && tp.pesoMax > 0) c = Math.min(c, (tp.pesoMax * f - o.peso) / m.peso);
      if (m.vol > 0 && tp.vol > 0) c = Math.min(c, (tp.vol * f - o.vol) / m.vol);
      c = Math.max(c, 0);
      return inteiro && c !== Infinity ? Math.floor(c + 1e-9) : c;
    };
    const plano = [];
    let resta = q;
    const guarda = (l, qq, motivo) => {
      if (!(qq > 1e-9)) return;
      plano.push({ local: l.cod, q: Math.round(qq * 1000) / 1000, motivo });
      const o = ctx.occ[l.cod] = ctx.occ[l.cod] || { peso: 0, vol: 0, itens: 0 };
      o.peso += qq * (m.peso || 0); o.vol += qq * (m.vol || 0); o.itens = (o.itens || 0) + 1;
      ctx.sal[m.cod + '|' + l.cod] = salDe(l.cod) + qq; resta -= qq;
    };
    let parar = false;
    ls.forEach((ln, i) => {
      if (parar || resta <= 1e-9) return;
      if (ln.fixo) {
        const l = C.mapaLoc[ln.fixo];
        if (l && l.ativo && !l.blEnt && l.cod !== opc.excluir) {
          const tem = salDe(l.cod) > 1e-9;
          const naLinha = ln.qtdMax ? Math.max(ln.qtdMax - salDe(l.cod), 0) : Infinity;
          guarda(l, Math.min(resta, cabe(l, tem ? ln.limite : 100), naLinha), 'linha ' + (i + 1) + ' · endereço fixo');
        }
        if (resta > 1e-9 && !(ls[i + 1] && ls[i + 1].fixo)) parar = true;
        return;
      }
      [true, false].forEach(estrito => {
        if (resta <= 1e-9) return;
        const cand = C.locais.filter(l => endArmz(l) && !l.blEnt && l.cod !== opc.excluir && l.area === ln.tipoDeposito &&
          (!ln.areaArm || !(estrito || ln.areaFixa) || l.aArm === ln.areaArm) && (!ln.tipoPos || !(estrito || ln.tipoFixo) || l.tipoPos === ln.tipoPos));
        const noDep = () => C.locais.filter(l => l.area === ln.tipoDeposito && salDe(l.cod) > 1e-9);
        const podeNovo = () => !ln.nMax || !(estrito || ln.nMaxFixo) || noDep().length < ln.nMax;
        const qMaxResta = () => ln.qtdMax ? Math.max(ln.qtdMax - noDep().reduce((s, l) => s + salDe(l.cod), 0), 0) : Infinity;
        const rot = 'linha ' + (i + 1) + (estrito ? '' : ' (sem as regras não fixas)');
        const tenta = (lista, motivo, lim) => ordena(lista).forEach(l => {
          if (resta <= 1e-9) return;
          const tem = salDe(l.cod) > 1e-9;
          if (!tem && !podeNovo()) return;
          guarda(l, Math.min(resta, cabe(l, tem ? lim : 100), qMaxResta()), rot + ' · ' + motivo);
        });
        if (!ln.vazia) tenta(cand.filter(l => salDe(l.cod) > 1e-9), 'já tem o item', ln.limite);
        tenta(cand.filter(l => !((ctx.occ[l.cod] || {}).itens > 0) && salDe(l.cod) <= 1e-9), 'posição vazia', 100);
      });
    });
    if (resta > 1e-9) plano.push({ local: 'TRANSITORIO', q: Math.round(resta * 1000) / 1000, motivo: parar ? 'não coube no endereço fixo' : 'sem espaço pela estratégia' });
    return plano;
  }
  const textoPlano = p => p.map(x => x.local + ' (' + qtd(x.q) + ')').join(' + ');

  /** WMS → Transferência: saldo parado em SEM_ESTRATEGIA e TRANSITORIO, com o destino sugerido pela estratégia */
  function enderecarPendentes() {
    const patr = new Set((C.unidades || []).map(u => u.cod));
    const ctx = {}, linhas = [];
    C.mats.filter(m => !patr.has(m.cod)).forEach(m => ['SEM_ESTRATEGIA', 'TRANSITORIO'].forEach(o => {
      const q = m.locs[o] || 0; if (!(q > 1e-9)) return;
      const p = planoEstrategia(m, q, { excluir: o, ctx }), uteis = p.filter(x => !['SEM_ESTRATEGIA', 'TRANSITORIO'].includes(x.local));
      linhas.push({ m, o, q, p, uteis });
    }));
    if (!linhas.length) { toast('Não há saldo em SEM_ESTRATEGIA nem em TRANSITORIO.', 'ok'); return; }
    abrirModal('Endereçar pendentes', '<p class="nota">Saldo parado em SEM_ESTRATEGIA e TRANSITORIO, com o destino sugerido pela estratégia de cada material. Gera um documento de transferência (T01).</p>' +
      '<table class="tab-simples"><thead><tr><th></th><th>Material</th><th>Está em</th><th class="num">Qtd.</th><th>Destino sugerido</th></tr></thead><tbody>' +
      linhas.map((r, i) => '<tr><td>' + (r.uteis.length ? '<input type="checkbox" data-epl="' + i + '" checked aria-label="Selecionar">' : '') + '</td><td><strong>' + esc(r.m.cod) + '</strong> ' + esc(r.m.desc) + '</td><td>' + esc(r.o) + '</td><td class="num">' + qtd(r.q) + ' ' + esc(r.m.un) + '</td><td>' +
        (r.uteis.length ? esc(textoPlano(r.uteis)) + (r.uteis.length < r.p.length ? ' <span class="nota">(o resto fica onde está: sem espaço)</span>' : '') : '<span class="selo repor">' + (r.p[0].local === 'SEM_ESTRATEGIA' ? 'cadastre a estratégia' : 'sem espaço pela estratégia') + '</span>') + '</td></tr>').join('') +
      '</tbody></table><div class="rodape-form"><button class="btn" type="button" id="epCanc">Cancelar</button><button class="btn prim" type="button" id="epOk">Transferir os selecionados</button></div>');
    $('#epCanc').onclick = fecharModal;
    $('#epOk').onclick = async e => {
      const itens = [];
      $$('[data-epl]').forEach(c => { if (!c.checked) return; const r = linhas[+c.dataset.epl]; r.uteis.forEach(x => itens.push({ codigo: r.m.cod, quantidade: x.q, local: r.o, localDestino: x.local })); });
      if (!itens.length) { toast('Selecione pelo menos um item.', 'erro'); return; }
      const r = await gravar('movimentar', { mov: 'T01', tipo: 'Transferência', data: hojeStr(), justificativa: 'Endereçamento pela estratégia de armazenagem', itens }, e.target, r => 'Documento ' + r.documento + ': ' + itens.length + ' transferência(s) para os endereços da estratégia.');
      if (r) fecharModal();
    };
  }

  // ------------------------------------------------------------------ ARMAZENAGEM (tipos de posição, áreas de armazenamento, medidas, pendências e configuração)
  // Medidas gravadas sempre em metros, quilos e m³; na tela, cada campo tem a sua unidade (m, cm, mm / kg, g).
  const UN_MED = { len: [['m', 1], ['cm', 0.01], ['mm', 0.001]], peso: [['kg', 1], ['g', 0.001]] };
  const fatorUn = (tipo, u) => (UN_MED[tipo].find(x => x[0] === String(u || '').trim().toLowerCase()) || [])[1];
  const fmtMed = (v, un) => v > 0 ? Number(v).toLocaleString('pt-BR', { maximumSignificantDigits: 6 }) + (un ? ' ' + un : '') : '—';
  const fmtDim = x => x && x.alt > 0 ? [x.alt, x.larg, x.prof].map(v => Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 4 })).join(' × ') + ' m' : '—';
  function campoMedida(id, rot, valor, tipo, extra) {
    UI.unMed = UI.unMed || {};
    const u = UI.unMed[tipo] || UN_MED[tipo][0][0], f = fatorUn(tipo, u);
    const v = valor > 0 ? +(valor / f).toFixed(6) : '';
    return '<div class="campo"><label for="' + id + '">' + rot + '</label><div class="campo-med"><input type="number" min="0" step="any" id="' + id + '" value="' + v + '" data-med="' + tipo + '"' + (extra || '') + '>' +
      '<select data-medun="' + id + '" aria-label="Unidade">' + UN_MED[tipo].map(x => '<option' + (x[0] === u ? ' selected' : '') + '>' + x[0] + '</option>').join('') + '</select></div></div>';
  }
  /** valor do campo em m ou kg ('' quando vazio) */
  function lerMedida(id) {
    const i = $('#' + id); if (!i || i.value === '') return '';
    return num(i.value) * fatorUn(i.dataset.med, $('[data-medun="' + id + '"]').value);
  }
  /** troca de unidade: vale para todos os campos do mesmo tipo (A, L e P juntos), converte os números mostrados e fica lembrada */
  function ligarMedidas(aoMudar) {
    const sels = $$('[data-medun]');
    sels.forEach(s => { s.dataset.ant = s.value; s.onchange = () => {
      const tipo = $('#' + s.dataset.medun).dataset.med, nova = s.value;
      sels.filter(x => $('#' + x.dataset.medun).dataset.med === tipo).forEach(x => {
        const i = $('#' + x.dataset.medun);
        if (i.value !== '') i.value = +(num(i.value) * fatorUn(tipo, x.dataset.ant) / fatorUn(tipo, nova)).toFixed(6);
        x.value = nova; x.dataset.ant = nova;
      });
      UI.unMed = UI.unMed || {}; UI.unMed[tipo] = nova;
      if (aoMudar) aoMudar();
    }; });
    if (aoMudar) $$('[data-med]').forEach(i => i.addEventListener('input', aoMudar));
  }
  /** volume em m³ das três medidas (ou '') */
  const volDe = (a, l, p) => a > 0 && l > 0 && p > 0 ? a * l * p : '';
  /** peso e volume ocupados em cada endereço (saldo × peso e volume unitários) */
  function ocupacao() {
    const o = {};
    C.mats.forEach(m => Object.keys(m.locs).forEach(k => {
      const q = m.locs[k]; if (!(q > 1e-9)) return;
      const x = o[k] = o[k] || { peso: 0, vol: 0, sem: 0, itens: 0, naoPassa: [] };
      x.itens++;
      if (m.peso > 0) x.peso += q * m.peso;
      if (m.vol > 0) x.vol += q * m.vol;
      if (!(m.peso > 0) || !(m.vol > 0)) x.sem++;
      const l = C.mapaLoc[k], tp = l && C.mapaTP[l.tipoPos];
      if (tp && m.alt > 0 && !cabeMedidas(m, tp)) x.naoPassa.push(m.cod);
    }));
    Object.keys(o).forEach(k => { const l = C.mapaLoc[k], tp = l && C.mapaTP[l.tipoPos]; const x = o[k];
      x.pPeso = tp && tp.pesoMax > 0 ? x.peso / tp.pesoMax * 100 : null; x.pVol = tp && tp.vol > 0 ? x.vol / tp.vol * 100 : null; });
    return o;
  }
  /** o item passa na posição? compara as medidas em ordem (pode girar o item) */
  function cabeMedidas(m, tp) {
    const a = [m.alt, m.larg, m.prof].sort((x, y) => x - y), b = [tp.alt, tp.larg, tp.prof].sort((x, y) => x - y);
    return a.every((v, i) => v <= b[i] + 1e-9);
  }
  const seloPct = p => p == null ? '<span class="nota">—</span>' : '<span class="selo ' + (p > 100 ? 'zerado' : p > 85 ? 'repor' : 'ok') + '">' + qtd(Math.round(p)) + '%</span>';
  const seloOcup = x => !x ? '<span class="nota">vazio</span>' : x.pPeso == null && x.pVol == null ? '<span class="nota">sem tipo de posição</span>'
    : '<span class="ocup">' + seloPct(x.pPeso) + seloPct(x.pVol) + '</span>' + (x.sem ? '<br><span class="nota" title="Itens sem peso ou medidas não entram na conta">' + x.sem + ' item(ns) sem medida</span>' : '');
  /** endereço de armazenagem de verdade (com partes); locais especiais ficam fora das regras */
  const endArmz = l => l.ativo && l.partes.length > 0 && l.tipoLoc === 'Armazenagem';
  const optsAArm = (dep, v) => '<option value="">— nenhuma —</option>' + C.areasArm.filter(a => (a.ativo || a.cod === v) && (!dep || a.dep === dep)).map(a => '<option value="' + esc(a.cod) + '"' + (a.cod === v ? ' selected' : '') + '>' + esc(a.cod + ' · ' + a.desc) + '</option>').join('');
  const optsTP = v => '<option value="">— nenhum —</option>' + C.tiposPos.filter(t => t.ativo || t.cod === v).map(t => '<option value="' + esc(t.cod) + '"' + (t.cod === v ? ' selected' : '') + '>' + esc(t.cod + ' · ' + t.desc) + '</option>').join('');
  const optsDep = v => '<option value="">— nenhum —</option>' + C.areas.filter(a => a.ativo || a.cod === v).map(a => '<option value="' + esc(a.cod) + '"' + (a.cod === v ? ' selected' : '') + '>' + esc(a.cod + (a.desc ? ' · ' + a.desc : '')) + '</option>').join('');
  const CTL_SAIDA = [['', '— não definido —'], ['FIFO', 'FIFO · ordem de entrada'], ['FEFO', 'FEFO · ordem de validade'], ['LIFO', 'LIFO · último que entrou']];
  const optsCtl = v => CTL_SAIDA.map(x => '<option value="' + x[0] + '"' + (x[0] === v ? ' selected' : '') + '>' + x[1] + '</option>').join('');

  /** bloco Armazenagem do cadastro de material */
  function blocoArmzMaterial(E) {
    return '<div class="campo-titulo">Armazenagem <span class="nota">medidas e peso de 1 unidade de estoque (UN, PAR, CX…), como fica guardada</span></div>' +
      campoMedida('cAlt', 'Altura', E ? E.alt : 0, 'len') + campoMedida('cLarg', 'Largura', E ? E.larg : 0, 'len') + campoMedida('cProf', 'Profundidade', E ? E.prof : 0, 'len') +
      campoMedida('cPeso', 'Peso unitário', E ? E.peso : 0, 'peso') +
      '<div class="campo"><label>Volume unitário</label><input type="text" id="cVolPrev" readonly value="' + esc(E && E.vol > 0 ? fmtMed(E.vol, 'm³') : '') + '" placeholder="calculado"></div>' +
      '<div class="campo"><label for="cCtlS">Controle de saída</label><select id="cCtlS">' + optsCtl(E ? E.ctlSaida : '') + '</select></div>' +
      '<div class="campo-titulo">Estratégia de armazenagem <span class="nota">onde guardar, em ordem: a 1ª linha que tiver espaço recebe o material. Sem linha ativa, a entrada vai para SEM_ESTRATEGIA.</span></div>' +
      '<div class="est-box" id="estBox"></div>';
  }
  function ligarArmzMaterial() {
    if (!$('#cAlt')) return;
    const vol = () => { const v = volDe(lerMedida('cAlt'), lerMedida('cLarg'), lerMedida('cProf')); $('#cVolPrev').value = v ? fmtMed(v, 'm³') : ''; };
    ligarMedidas(vol); vol();
    const E = UI.edit && UI.edit.tipo === 'materiais' ? UI.edit.reg : null;
    const linhas = JSON.parse(JSON.stringify((E && C.estrat[E.cod]) || []));
    UI.estEd = { linhas, sel: -1, orig: JSON.stringify(linhas) };
    desenharEst();
  }
  /** linhas da estratégia como o servidor recebe */
  const estParaEnviar = ls => ls.map(l => ({ tipoDeposito: l.tipoDeposito, areaArm: l.areaArm, areaFixa: !!l.areaFixa, tipoPos: l.tipoPos, tipoFixo: !!l.tipoFixo, nMax: l.nMax, nMaxFixo: !!l.nMaxFixo,
    qtdMax: l.qtdMax, limite: l.limite, vazia: !!l.vazia, ignorar: !!l.ignorar, enderecoFixo: l.fixo || '' }));
  /** grava a estratégia do material depois do cadastro, se mudou */
  async function salvarEstMaterial(cod, S) {
    if (!S || JSON.stringify(S.linhas) === S.orig) return;
    const r = await enviar('salvarEstrategia', { codigos: [cod], linhas: estParaEnviar(S.linhas) });
    if (!r.ok) { toast('Material salvo, mas a estratégia não: ' + (r.erro || 'erro'), 'erro'); return; }
    S.orig = JSON.stringify(S.linhas); await recarregar();
  }
  /** endereços que podem ser fixos numa linha do depósito (ativos e com posição; nada de local especial) */
  const optsFixo = (dep, v) => '<option value="">— nenhum (qualquer endereço da linha) —</option>' + C.locais.filter(l => l.area === dep && (l.ativo || l.cod === v) && l.partes.length)
    .sort((a, b) => a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true })).map(l => '<option value="' + esc(l.cod) + '"' + (l.cod === v ? ' selected' : '') + '>' + esc(l.cod + (l.aArm || l.tipoPos ? ' · ' + [l.aArm, l.tipoPos].filter(Boolean).join(' · ') : '')) + '</option>').join('');
  const depsEst = () => C.areas.filter(a => a.ativo && !['SEM_ESTRATEGIA', 'TRANSITORIO', 'HIGIENIZACAO', 'LAVANDERIA', 'SUCATA'].includes(a.cod));
  /** editor da estratégia (material e edição em lote): lista à esquerda, formulário à direita */
  function desenharEst() {
    const box = $('#estBox'), S = UI.estEd; if (!box || !S) return;
    const L = S.sel >= 0 ? S.linhas[S.sel] : (S.novo || {});
    const ck = (id, v, rot) => '<label class="check"><input type="checkbox" id="' + id + '"' + (v ? ' checked' : '') + '> ' + rot + '</label>';
    const txt = l => [l.fixo ? 'endereço fixo ' + l.fixo : '', l.areaArm ? l.areaArm + (l.areaFixa ? ' fixa' : '') : '', l.tipoPos ? l.tipoPos + (l.tipoFixo ? ' fixo' : '') : '', l.nMax ? 'máx. ' + l.nMax + ' end.' + (l.nMaxFixo ? ' fixo' : '') : '',
      l.qtdMax ? 'até ' + qtd(l.qtdMax) : '', l.limite ? l.limite + '%' : '', l.vazia ? 'pos. vazia' : ''].filter(Boolean).join(' · ');
    box.innerHTML = '<div class="est-duas"><div><table class="tab-simples"><thead><tr><th>Seq.</th><th>Depósito</th><th>Regras</th><th></th></tr></thead><tbody>' +
      (S.linhas.length ? S.linhas.map((l, i) => '<tr class="clicavel' + (i === S.sel ? ' selecionada' : '') + (l.ignorar ? ' ignorada' : '') + '" data-esl="' + i + '"><td>' + (i + 1) + '</td><td><strong>' + esc(l.tipoDeposito) + '</strong></td><td>' +
        esc(txt(l) || 'qualquer endereço do depósito') + (l.ignorar ? ' <span class="selo">ignorada</span>' : '') + '</td><td style="white-space:nowrap"><button class="btn peq" type="button" data-essob="' + i + '"' + (i ? '' : ' disabled') + ' aria-label="Subir">↑</button> ' +
        '<button class="btn peq" type="button" data-esdes="' + i + '"' + (i < S.linhas.length - 1 ? '' : ' disabled') + ' aria-label="Descer">↓</button> <button class="btn peq" type="button" data-esdel="' + i + '" aria-label="Excluir linha">✕</button></td></tr>').join('')
        : '<tr><td colspan="4" class="vazio">Sem estratégia: as entradas vão para SEM_ESTRATEGIA.</td></tr>') + '</tbody></table></div>' +
      '<div class="est-form"><p class="nota" style="margin:0 0 6px">' + (S.sel >= 0 ? 'Editando a linha ' + (S.sel + 1) : 'Nova linha') + '</p><div class="form-grade est-grade">' +
      '<div class="campo"><label for="esDep">Tipo de depósito <span class="obr">*</span></label><select id="esDep"><option value="">Selecione…</option>' + depsEst().map(a => '<option value="' + esc(a.cod) + '"' + (a.cod === L.tipoDeposito ? ' selected' : '') + '>' + esc(a.cod + (a.desc ? ' · ' + a.desc : '')) + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label for="esFixo">Endereço fixo</label><select id="esFixo">' + optsFixo(L.tipoDeposito || '-', L.fixo || '') + '</select><span class="nota">A entrada vai só para ele; o que não couber vai para o TRANSITORIO</span></div>' +
      '<div class="campo"><label for="esAArm">Área de armazenamento</label><select id="esAArm">' + optsAArm(L.tipoDeposito || '-', L.areaArm || '') + '</select>' + ck('esAFix', L.areaFixa, 'fixa (só essa área)') + '</div>' +
      '<div class="campo"><label for="esTP">Tipo de posição</label><select id="esTP">' + optsTP(L.tipoPos || '') + '</select>' + ck('esTFix', L.tipoFixo, 'fixo (só esse tipo)') + '</div>' +
      '<div class="campo"><label for="esNMax">Nº máx. de endereços</label><input type="number" id="esNMax" min="0" step="1" value="' + esc(L.nMax || '') + '" placeholder="sem limite">' + ck('esNFix', L.nMaxFixo, 'fixo (não passa)') + '</div>' +
      '<div class="campo"><label for="esQMax">Quantidade máxima no depósito</label><input type="number" id="esQMax" min="0" step="any" value="' + esc(L.qtdMax || '') + '" placeholder="sem limite"></div>' +
      '<div class="campo"><label for="esLim">Limite ao juntar c/ estoque existente (%)</label><input type="number" id="esLim" min="0" max="100" step="1" value="' + esc(L.limite || '') + '" placeholder="100"></div>' +
      '<div class="campo">' + ck('esVazia', L.vazia, 'Sempre posição vazia') + ck('esIgn', L.ignorar, 'Ignorar na entrada') + '</div>' +
      '</div><div class="rodape-form" style="justify-content:flex-start"><button class="btn prim" type="button" id="esTransf">← ' + (S.sel >= 0 ? 'Atualizar linha' : 'Transferir') + '</button><button class="btn" type="button" id="esNova">Nova linha</button></div></div></div>';
    $$('[data-esl]', box).forEach(tr => tr.onclick = e => { if (e.target.closest('button')) return; S.sel = +tr.dataset.esl; S.novo = null; desenharEst(); });
    const mover = (i, j) => { const l = S.linhas; [l[i], l[j]] = [l[j], l[i]]; S.sel = -1; desenharEst(); };
    $$('[data-essob]', box).forEach(b => b.onclick = () => mover(+b.dataset.essob, +b.dataset.essob - 1));
    $$('[data-esdes]', box).forEach(b => b.onclick = () => mover(+b.dataset.esdes, +b.dataset.esdes + 1));
    $$('[data-esdel]', box).forEach(b => b.onclick = () => { S.linhas.splice(+b.dataset.esdel, 1); S.sel = -1; desenharEst(); });
    $('#esDep').onchange = () => { const v = $('#esAArm').value; $('#esAArm').innerHTML = optsAArm($('#esDep').value || '-', C.mapaAA[v] && C.mapaAA[v].dep === $('#esDep').value ? v : ''); $('#esFixo').innerHTML = optsFixo($('#esDep').value || '-', ''); };
    $('#esFixo').onchange = () => { const l = C.mapaLoc[$('#esFixo').value]; if (!l) return; if (l.aArm) $('#esAArm').value = l.aArm; if (l.tipoPos) $('#esTP').value = l.tipoPos; };
    $('#esNova').onclick = () => { S.sel = -1; S.novo = sugestaoEst(); desenharEst(); };
    $('#esTransf').onclick = () => {
      const l = { tipoDeposito: $('#esDep').value, areaArm: $('#esAArm').value, areaFixa: $('#esAFix').checked, tipoPos: $('#esTP').value, tipoFixo: $('#esTFix').checked,
        nMax: $('#esNMax').value === '' ? '' : num($('#esNMax').value), nMaxFixo: $('#esNFix').checked, qtdMax: $('#esQMax').value === '' ? '' : num($('#esQMax').value),
        limite: $('#esLim').value === '' ? '' : num($('#esLim').value), vazia: $('#esVazia').checked, ignorar: $('#esIgn').checked, fixo: $('#esFixo').value };
      if (!l.tipoDeposito) { toast('Escolha o tipo de depósito da linha.', 'erro'); return; }
      if (l.areaFixa && !l.areaArm) { toast('Para "área fixa", escolha a área de armazenamento.', 'erro'); return; }
      if (l.tipoFixo && !l.tipoPos) { toast('Para "tipo fixo", escolha o tipo de posição.', 'erro'); return; }
      if (l.nMaxFixo && !l.nMax) { toast('Para "nº máx. fixo", informe o número máximo de endereços.', 'erro'); return; }
      if (l.limite !== '' && !(l.limite >= 0 && l.limite <= 100)) { toast('O limite ao juntar vai de 0 a 100%.', 'erro'); return; }
      if (l.fixo && S.linhas.some((x, i) => x.fixo === l.fixo && i !== S.sel)) { toast('O endereço fixo ' + l.fixo + ' já está em outra linha.', 'erro'); return; }
      if (S.sel >= 0) S.linhas[S.sel] = l; else S.linhas.push(l);
      if (S.linhas.length > 20) { S.linhas.pop(); toast('No máximo 20 linhas.', 'erro'); return; }
      S.sel = -1; S.novo = sugestaoEst(); desenharEst();
    };
  }
  /** nova linha já preenchida com o tipo de depósito, a área e o tipo de posição de um endereço (S.local, se houver) */
  function sugestaoEst() {
    const S = UI.estEd, l = C.mapaLoc[(S && S.local && S.local()) || ''];
    if (!l || !l.partes.length) return {};
    const usados = new Set((S.linhas || []).map(x => x.tipoDeposito));
    return usados.has(l.area) ? {} : { tipoDeposito: l.area, areaArm: l.aArm, tipoPos: l.tipoPos };
  }
  /** algum controle de armazenagem ligado (capacidade ou estratégia) */
  const armzLigado = () => [C.cfg['Armazenagem: checagem de capacidade'], C.cfg['Armazenagem: material fora do tipo de depósito ou da área']].some(v => v && v !== 'Desligado');
  /** o endereço serve em alguma linha ativa da estratégia? (mesma regra do servidor, sem nº máx. e quantidade máxima) */
  function estrServe(m, l) {
    const ls = (C.estrat[m.cod] || []).filter(x => !x.ignorar);
    if (!ls.length) return { ok: false, txt: 'sem estratégia' };
    let motivo = 'depósito ' + l.area + ' fora da estratégia';
    const i = ls.findIndex(x => {
      if (x.tipoDeposito !== l.area) return false;
      if (x.areaFixa && x.areaArm && x.areaArm !== l.aArm) { motivo = 'área ' + x.areaArm + ' fixa'; return false; }
      if (x.tipoFixo && x.tipoPos && x.tipoPos !== l.tipoPos) { motivo = 'tipo ' + x.tipoPos + ' fixo'; return false; }
      return true;
    });
    return i >= 0 ? { ok: true, txt: 'linha ' + (i + 1) } : { ok: false, txt: motivo };
  }
  /** célula da linha do lançamento: ocupação do destino agora → depois e situação na estratégia */
  function celulaArmzLanc(az, m, loc, q) {
    const l = C.mapaLoc[loc]; if (!l) return '';
    if (!l.partes.length) return '<span class="nota">local especial</span>';
    const tp = C.mapaTP[l.tipoPos], x = az.occ[loc] || { peso: 0, vol: 0 }, a = az.add[loc] = az.add[loc] || { peso: 0, vol: 0 };
    const p0 = x.peso + a.peso, v0 = x.vol + a.vol;
    a.peso += q * (m.peso || 0); a.vol += q * (m.vol || 0);
    const pc = (v, max) => max > 0 ? Math.round(v / max * 100) : null;
    const sel = (de, para) => para == null ? '—' : de + '% → <span class="selo ' + (para > 100 ? 'zerado' : para > 85 ? 'repor' : 'ok') + '">' + para + '%</span>';
    let h = !tp ? '<span class="nota">sem tipo de posição</span>' : !(m.peso > 0) || !(m.vol > 0) ? '<span class="nota">item sem medida</span>'
      : 'peso ' + sel(pc(p0, tp.pesoMax), pc(p0 + q * m.peso, tp.pesoMax)) + ' · vol. ' + sel(pc(v0, tp.vol), pc(v0 + q * m.vol, tp.vol)) + (m.alt > 0 && !cabeMedidas(m, tp) ? ' <span class="selo zerado">não passa</span>' : '');
    const e = estrServe(m, l);
    return h + '<br><span class="selo ' + (e.ok ? 'ok' : 'repor') + '">' + esc(e.ok ? 'estratégia: ' + e.txt : 'fora: ' + e.txt) + '</span>';
  }
  /** WMS → Materiais: aplicar a mesma estratégia em vários materiais selecionados */
  function aplicarEstLote(set) {
    const cods = Array.from(set); if (!cods.length) return;
    UI.estEd = { linhas: [], sel: -1, orig: '', local: () => '' };
    abrirModal('Aplicar estratégia em ' + cods.length + ' material(is)', '<p class="nota">' + esc(cods.slice(0, 15).join(', ') + (cods.length > 15 ? ' e mais ' + (cods.length - 15) : '')) + '</p>' +
      '<div class="form-grade"><div class="campo"><label for="elModo">O que fazer</label><select id="elModo"><option value="substituir">Substituir as linhas de cada material</option><option value="acrescentar">Acrescentar no fim das linhas de cada material</option></select></div>' +
      '<div class="campo"><label for="elCopia">Copiar as linhas de um material (opcional)</label><select id="elCopia"><option value="">—</option>' +
      C.mats.filter(m => C.estrat[m.cod]).map(m => '<option value="' + esc(m.cod) + '">' + esc(m.cod + ' · ' + m.desc) + '</option>').join('') + '</select></div></div>' +
      '<div class="est-box" id="estBox" style="margin-top:12px"></div>' +
      '<p class="nota">Substituir com a lista vazia apaga a estratégia dos materiais selecionados.</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="elCanc">Cancelar</button><button class="btn prim" type="button" id="elOk">Aplicar em ' + cods.length + ' material(is)</button></div>');
    desenharEst();
    $('#elCopia').onchange = e => { UI.estEd.linhas = JSON.parse(JSON.stringify(C.estrat[e.target.value] || [])); UI.estEd.sel = -1; desenharEst(); };
    $('#elCanc').onclick = fecharModal;
    $('#elOk').onclick = async e => {
      const modo = $('#elModo').value, ls = UI.estEd.linhas;
      if (modo === 'acrescentar' && !ls.length) { toast('Transfira pelo menos uma linha para acrescentar.', 'erro'); return; }
      if (modo === 'substituir' && !ls.length && !confirmar('A lista está vazia: a estratégia dos ' + cods.length + ' materiais será apagada. Confirma?')) return;
      const r = await gravar('salvarEstrategia', { codigos: cods, linhas: estParaEnviar(ls), modo }, e.target, r => 'Estratégia aplicada em ' + r.materiais + ' material(is).');
      if (r) { set.clear(); fecharModal(); renderCadastros(); }
    };
  }
  /** lê o bloco; devolve texto de erro ou o objeto armaz */
  function lerArmzMaterial(validade) {
    const a = { altura: lerMedida('cAlt'), largura: lerMedida('cLarg'), profundidade: lerMedida('cProf'), peso: lerMedida('cPeso'), controleSaida: $('#cCtlS').value };
    const n = [a.altura, a.largura, a.profundidade].filter(v => v !== '' && v > 0).length;
    if (n && n < 3) return 'Informe as três medidas (altura, largura e profundidade) ou nenhuma.';
    if (a.controleSaida === 'FEFO' && !validade) return 'FEFO usa a validade: marque "Controla validade / lote" ou escolha FIFO.';
    return a;
  }

  /** campos de armazenagem na janela do endereço */
  function blocoArmzEndereco(E, occ) {
    const tp = C.mapaTP[E.tipoPos], x = occ[E.cod];
    return '<div class="campo"><label for="lcAArm">Área de armazenamento</label><select id="lcAArm">' + optsAArm(E.area, E.aArm) + '</select></div>' +
      '<div class="campo"><label for="lcTP">Tipo de posição</label><select id="lcTP">' + optsTP(E.tipoPos) + '</select></div>' +
      '<div class="campo-titulo">Capacidade <span class="nota">(vem do tipo de posição)</span></div>' +
      '<div class="campo"><label>A × L × P</label><input type="text" readonly id="lcDim" value="' + esc(tp ? fmtDim(tp) : '—') + '"></div>' +
      '<div class="campo"><label>Volume máx. / ocupado</label><input type="text" readonly value="' + esc(tp ? fmtMed(tp.vol, 'm³') + ' / ' + fmtMed(x ? x.vol : 0, 'm³') + (x && x.pVol != null ? ' · ' + Math.round(x.pVol) + '%' : '') : '—') + '"></div>' +
      '<div class="campo"><label>Peso máx. / ocupado</label><input type="text" readonly value="' + esc(tp ? fmtMed(tp.pesoMax, 'kg') + ' / ' + fmtMed(x ? x.peso : 0, 'kg') + (x && x.pPeso != null ? ' · ' + Math.round(x.pPeso) + '%' : '') : '—') + '"></div>' +
      '<div class="campo"><label>Itens sem medida</label><input type="text" readonly value="' + (x ? x.sem : 0) + (x && x.naoPassa.length ? ' · não passam: ' + esc(x.naoPassa.join(', ')) : '') + '"></div>' +
      '<div class="campo-titulo">Bloqueios</div>' +
      '<label class="check"><input type="checkbox" id="lcBlE"' + (E.blEnt ? ' checked' : '') + '> Bloqueio de entrada</label>' +
      '<label class="check"><input type="checkbox" id="lcBlS"' + (E.blSai ? ' checked' : '') + '> Bloqueio de saída</label>' +
      '<div class="campo largo"><label for="lcMot">Motivo do bloqueio <span class="nota">(obrigatório com bloqueio)</span></label><input type="text" id="lcMot" value="' + esc(E.motBloq) + '" placeholder="Ex.: estante em manutenção"></div>';
  }

  /** Tipos de posição, áreas de armazenamento e pendências (WMS → Endereços) */
  function htmlArmz(vista) {
    const ed = pode('armazenagem'), occ = ocupacao();
    let corpo = '', t;
    const nTP = {}, nAA = {}, mAA = {};
    C.locais.forEach(l => { if (l.ativo && l.tipoPos) nTP[l.tipoPos] = (nTP[l.tipoPos] || 0) + 1; if (l.ativo && l.aArm) nAA[l.aArm] = (nAA[l.aArm] || 0) + 1; });
    Object.keys(C.estrat).forEach(c => new Set(C.estrat[c].map(l => l.areaArm).filter(Boolean)).forEach(a => { mAA[a] = (mAA[a] || 0) + 1; }));
    const aviso = ed ? '' : '<p class="aviso-leitura">Tipos de posição, áreas de armazenamento e estratégia só são alterados com a permissão "Configurar armazenagem".</p>';
    if (vista === 'tiposPos') {
      const E = UI.edit && UI.edit.tipo === 'tiposPos' ? UI.edit.reg : null;
      t = tabela('cadTP', [
        { t: 'Tipo', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'A × L × P', k: r => r.vol, h: r => esc(fmtDim(r)) },
        { t: 'Volume', num: 1, k: r => r.vol, h: r => fmtMed(r.vol, 'm³') },
        { t: 'Peso máx.', num: 1, k: r => r.pesoMax, h: r => fmtMed(r.pesoMax, 'kg') },
        { t: 'Endereços', num: 1, k: r => nTP[r.cod] || 0, h: r => qtd(nTP[r.cod] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.tiposPos, { ordem: { c: 0, d: 1 }, clique: ed ? r => { UI.edit = { tipo: 'tiposPos', reg: r }; renderCadastros(); } : null });
      corpo = aviso + (ed ? '<div class="painel"><h3>' + (E ? 'Editar tipo de posição ' + esc(E.cod) : 'Novo tipo de posição') + '</h3><div class="form-grade">' +
        '<div class="campo"><label for="tpCod">Código <span class="obr">*</span></label><input type="text" id="tpCod" maxlength="4" style="text-transform:uppercase" value="' + esc(E ? E.cod : '') + '"' + (E ? ' readonly' : '') + ' placeholder="Ex.: GA, PR, PP"></div>' +
        '<div class="campo largo"><label for="tpDesc">Descrição <span class="obr">*</span></label><input type="text" id="tpDesc" style="text-transform:uppercase" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: GAVETA, PRATELEIRA, PORTA-PALETE"></div>' +
        campoMedida('tpAlt', 'Altura *', E ? E.alt : 0, 'len') + campoMedida('tpLarg', 'Largura *', E ? E.larg : 0, 'len') + campoMedida('tpProf', 'Profundidade *', E ? E.prof : 0, 'len') +
        campoMedida('tpPeso', 'Peso máximo *', E ? E.pesoMax : 0, 'peso') +
        '<div class="campo"><label>Volume</label><input type="text" id="tpVol" readonly placeholder="calculado"></div>' +
        (E ? '<label class="check"><input type="checkbox" id="tpAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' : '') +
        '</div><p class="nota">Medidas internas úteis da posição. Todos os endereços desse tipo têm a mesma capacidade; o volume é calculado.</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button><button class="btn perigo" type="button" id="tpExcluir">Excluir tipo de posição</button>' : '') + '<button class="btn prim" type="button" id="tpSalvar">Salvar tipo de posição</button></div></div>' : '');
    } else if (vista === 'areasArm') {
      const E = UI.edit && UI.edit.tipo === 'areasArm' ? UI.edit.reg : null;
      t = tabela('cadAA', [
        { t: 'Área', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Tipo de depósito', k: r => r.dep, h: r => esc(r.dep) },
        { t: 'Endereços', num: 1, k: r => nAA[r.cod] || 0, h: r => qtd(nAA[r.cod] || 0) },
        { t: 'Materiais', num: 1, k: r => mAA[r.cod] || 0, h: r => qtd(mAA[r.cod] || 0) },
        { t: 'Ativa', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.areasArm, { ordem: { c: 0, d: 1 }, clique: ed ? r => { UI.edit = { tipo: 'areasArm', reg: r }; renderCadastros(); } : null });
      corpo = aviso + (ed ? '<div class="painel"><h3>' + (E ? 'Editar área de armazenamento ' + esc(E.cod) : 'Nova área de armazenamento') + '</h3><div class="form-grade">' +
        '<div class="campo"><label for="aaCod">Código <span class="obr">*</span></label><input type="text" id="aaCod" maxlength="6" style="text-transform:uppercase" value="' + esc(E ? E.cod : '') + '"' + (E ? ' readonly' : '') + ' placeholder="Ex.: ROL, MEC"></div>' +
        '<div class="campo largo"><label for="aaDesc">Descrição <span class="obr">*</span></label><input type="text" id="aaDesc" style="text-transform:uppercase" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: ROLAMENTOS"></div>' +
        '<div class="campo"><label for="aaDep">Tipo de depósito <span class="obr">*</span></label><select id="aaDep">' + optsDep(E ? E.dep : '').replace('— nenhum —', 'Selecione…') + '</select></div>' +
        (E ? '<label class="check"><input type="checkbox" id="aaAtivo"' + (E.ativo ? ' checked' : '') + '> Ativa</label>' : '') +
        '</div><p class="nota">A área de armazenamento divide o tipo de depósito pelo tipo de material (ex.: AL1 → MEC mecânica, ROL rolamentos). O endereço recebe uma área e o material aponta para a área onde deve ser guardado.</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button><button class="btn perigo" type="button" id="aaExcluir">Excluir área</button>' : '') + '<button class="btn prim" type="button" id="aaSalvar">Salvar área de armazenamento</button></div></div>' : '');
    } else {
      const pend = [];
      C.mats.filter(m => m.ativo).forEach(m => {
        const f = [];
        const es = C.estrat[m.cod] || [];
        if (!(m.vol > 0)) f.push('medidas'); if (!(m.peso > 0)) f.push('peso'); if (!es.length) f.push('estratégia'); if (!m.ctlSaida) f.push('controle de saída');
        if (f.length) pend.push({ tipo: 'Material', cod: m.cod, desc: m.desc, falta: 'Sem ' + f.join(', ') });
        if (es.length && es.every(l => l.ignorar)) pend.push({ tipo: 'Material', cod: m.cod, desc: m.desc, falta: 'Todas as linhas da estratégia estão ignoradas' });
        ['SEM_ESTRATEGIA', 'TRANSITORIO'].forEach(k => { if ((m.locs[k] || 0) > 1e-9) pend.push({ tipo: 'Material', cod: m.cod, desc: m.desc, falta: 'Saldo de ' + qtd(m.locs[k]) + ' ' + m.un + ' em ' + k + ': endereçar' }); });
      });
      C.locais.filter(endArmz).forEach(l => {
        const f = []; if (!l.tipoPos) f.push('tipo de posição'); if (!l.aArm) f.push('área de armazenamento');
        if (f.length) pend.push({ tipo: 'Endereço', cod: l.cod, desc: l.desc || l.area, falta: 'Sem ' + f.join(', ') });
        const x = occ[l.cod];
        if (x && ((x.pPeso || 0) > 100 || (x.pVol || 0) > 100)) pend.push({ tipo: 'Endereço', cod: l.cod, desc: l.desc || l.area, falta: 'Acima da capacidade: peso ' + Math.round(x.pPeso || 0) + '%, volume ' + Math.round(x.pVol || 0) + '%' });
        if (x && x.naoPassa.length) pend.push({ tipo: 'Endereço', cod: l.cod, desc: l.desc || l.area, falta: 'Itens maiores que a posição: ' + x.naoPassa.join(', ') });
      });
      const nM = C.mats.filter(m => m.ativo).length, nMok = nM - new Set(pend.filter(p => p.tipo === 'Material').map(p => p.cod)).size;
      const nE = C.locais.filter(endArmz).length, nEok = C.locais.filter(l => endArmz(l) && l.tipoPos && l.aArm).length;
      t = tabela('cadPend', [
        { t: 'Cadastro', k: r => r.tipo, h: r => esc(r.tipo) },
        { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'O que falta', k: r => r.falta, h: r => esc(r.falta) }
      ], pend, { ordem: { c: 0, d: -1 }, limite: 2000, clique: r => {
        if (r.tipo === 'Material') { irPara('wmsMateriais'); UI.edit = { tipo: 'materiais', reg: C.mapa[r.cod] }; } else { UI.locV.vista = 'enderecos'; UI.edit = { tipo: 'locais', reg: C.mapaLoc[r.cod] }; }
        renderCadastros(); } });
      const kp = (r, v) => '<div class="kpi"><div class="rot">' + r + '</div><div class="val">' + v + '</div></div>';
      corpo = '<div class="kpis">' + kp('Materiais completos', nMok + ' de ' + nM) + kp('Endereços completos', nEok + ' de ' + nE) +
        kp('Tipos de posição', C.tiposPos.filter(x => x.ativo).length) + kp('Áreas de armazenamento', C.areasArm.filter(x => x.ativo).length) + '</div>' +
        '<div class="painel"><h3>Planilhas de coleta</h3><p class="nota">Baixe a planilha, preencha e importe aqui. Materiais e endereços: célula vazia mantém o que já está cadastrado; as colunas de unidade aceitam m, cm ou mm e kg ou g. ' +
        'Estratégia: uma linha por material e tipo de depósito, na ordem da coluna Seq.; o material que aparece com tipo de depósito preenchido tem as linhas trocadas pelas da planilha (linha sem tipo de depósito é ignorada). ' +
        'Se alguma linha tiver erro, nada é gravado e o sistema mostra o que corrigir.</p>' +
        '<div class="rodape-form" style="justify-content:flex-start">' +
        (pode('materiais') ? '<button class="btn" type="button" id="armBaixM">Baixar planilha de materiais</button><button class="btn" type="button" id="armBaixS">Baixar planilha de estratégia</button>' : '') +
        (pode('locais') ? '<button class="btn" type="button" id="armBaixE">Baixar planilha de endereços</button>' : '') +
        (pode('materiais') || pode('locais') ? '<button class="btn prim" type="button" id="armImp">Importar planilha</button>' : '') + '</div></div>' +
        '<p class="nota" style="margin-top:12px">Pendências (clique para abrir o cadastro). Locais especiais (HIGIENIZACAO, SUCATA, TRANSITORIO…) ficam fora.</p>';
    }
    return { corpo, t, ligar: el => ligarArmz(vista, el) };
  }
  function ligarArmz(vista, el) {
    if ($('#tpExcluir')) $('#tpExcluir').onclick = e => { const c = UI.edit.reg.cod; excluirCad('Excluir o tipo de posição ' + c + '?', 'excluirTipoPosicao', { tipo: c }, e.target, 'Tipo de posição ' + c + ' excluído.'); };
    if ($('#aaExcluir')) $('#aaExcluir').onclick = e => { const c = UI.edit.reg.cod; excluirCad('Excluir a área de armazenamento ' + c + '?', 'excluirAreaArm', { area: c }, e.target, 'Área ' + c + ' excluída.'); };
    if (vista === 'tiposPos' && $('#tpSalvar')) {
      const vol = () => { const v = volDe(lerMedida('tpAlt'), lerMedida('tpLarg'), lerMedida('tpProf')); $('#tpVol').value = v ? fmtMed(v, 'm³') : ''; };
      ligarMedidas(vol); vol();
      $('#tpSalvar').onclick = async e => {
        const E = UI.edit && UI.edit.tipo === 'tiposPos' ? UI.edit.reg : null;
        const d = { tipo: $('#tpCod').value.trim().toUpperCase(), descricao: $('#tpDesc').value.trim().toUpperCase(), altura: lerMedida('tpAlt'), largura: lerMedida('tpLarg'), profundidade: lerMedida('tpProf'),
          pesoMax: lerMedida('tpPeso'), ativo: E ? $('#tpAtivo').checked : true, novo: !E };
        if (!d.tipo || !d.descricao) { toast('Informe código e descrição.', 'erro'); return; }
        if (!(d.altura > 0 && d.largura > 0 && d.profundidade > 0 && d.pesoMax > 0)) { toast('Informe altura, largura, profundidade e peso máximo.', 'erro'); return; }
        if (await gravar('salvarTipoPosicao', d, e.target, 'Tipo de posição ' + d.tipo + ' salvo.')) { UI.edit = null; renderCadastros(); }
      };
    }
    if (vista === 'areasArm' && $('#aaSalvar')) $('#aaSalvar').onclick = async e => {
      const E = UI.edit && UI.edit.tipo === 'areasArm' ? UI.edit.reg : null;
      const d = { area: $('#aaCod').value.trim().toUpperCase(), descricao: $('#aaDesc').value.trim().toUpperCase(), tipoDeposito: $('#aaDep').value, ativo: E ? $('#aaAtivo').checked : true, novo: !E };
      if (!d.area || !d.descricao || !d.tipoDeposito) { toast('Informe código, descrição e tipo de depósito.', 'erro'); return; }
      if (await gravar('salvarAreaArm', d, e.target, 'Área de armazenamento ' + d.area + ' salva.')) { UI.edit = null; renderCadastros(); }
    };
    if ($('#armBaixM')) $('#armBaixM').onclick = () => csv('coleta_materiais', [
      { t: 'Código', csv: r => r.cod }, { t: 'Material', csv: r => r.desc }, { t: 'Unidade de estoque', csv: r => r.un },
      { t: 'Altura', csv: r => r.alt > 0 ? +(r.alt * 100).toFixed(4) : '' }, { t: 'Largura', csv: r => r.larg > 0 ? +(r.larg * 100).toFixed(4) : '' }, { t: 'Profundidade', csv: r => r.prof > 0 ? +(r.prof * 100).toFixed(4) : '' },
      { t: 'Unidade das medidas (m, cm, mm)', csv: () => 'cm' }, { t: 'Peso', csv: r => r.peso > 0 ? +r.peso.toFixed(6) : '' }, { t: 'Unidade do peso (kg, g)', csv: () => 'kg' },
      { t: 'Controle de saída (FIFO, FEFO, LIFO)', csv: r => r.ctlSaida }, { t: 'Controla validade', csv: r => r.val ? 'Sim' : 'Não' }
    ], C.mats.filter(m => m.ativo));
    if ($('#armBaixS')) $('#armBaixS').onclick = () => {
      const sn = v => v ? 'Sim' : 'Não', rows = [];
      C.mats.filter(m => m.ativo).forEach(m => { const ls = C.estrat[m.cod] || []; if (ls.length) ls.forEach((l, i) => rows.push(Object.assign({ m, seq: i + 1 }, l))); else rows.push({ m, seq: 1 }); });
      csv('coleta_estrategia', [
        { t: 'Código', csv: r => r.m.cod }, { t: 'Material', csv: r => r.m.desc }, { t: 'Seq.', csv: r => r.seq }, { t: 'Tipo de depósito', csv: r => r.tipoDeposito || '' }, { t: 'Endereço fixo', csv: r => r.fixo || '' },
        { t: 'Área de armazenamento', csv: r => r.areaArm || '' }, { t: 'Área fixa (Sim, Não)', csv: r => r.tipoDeposito ? sn(r.areaFixa) : '' },
        { t: 'Tipo de posição', csv: r => r.tipoPos || '' }, { t: 'Tipo fixo (Sim, Não)', csv: r => r.tipoDeposito ? sn(r.tipoFixo) : '' },
        { t: 'Nº máx. de endereços', csv: r => r.nMax || '' }, { t: 'Nº máx. fixo (Sim, Não)', csv: r => r.tipoDeposito ? sn(r.nMaxFixo) : '' },
        { t: 'Quantidade máxima', csv: r => r.qtdMax || '' }, { t: 'Limite ao juntar (%)', csv: r => r.limite || '' },
        { t: 'Sempre posição vazia (Sim, Não)', csv: r => r.tipoDeposito ? sn(r.vazia) : '' }, { t: 'Ignorar na entrada (Sim, Não)', csv: r => r.tipoDeposito ? sn(r.ignorar) : '' }
      ], rows);
    };
    if ($('#armBaixE')) $('#armBaixE').onclick = () => csv('coleta_enderecos', [
      { t: 'Endereço', csv: r => r.cod }, { t: 'Tipo de depósito', csv: r => r.area }, { t: 'Descrição', csv: r => r.desc },
      { t: 'Tipo de posição', csv: r => r.tipoPos }, { t: 'Área de armazenamento', csv: r => r.aArm }
    ], C.locais.filter(endArmz));
    if ($('#armImp')) $('#armImp').onclick = abrirImportArmz;
  }
  /** lê a planilha de coleta (materiais e/ou endereços), mostra a prévia e grava tudo de uma vez */
  function abrirImportArmz() {
    abrirModal('Importar dados de armazenagem', '<p class="nota">Use as planilhas baixadas em Pendências e importação (.csv ou .xlsx). Nada é gravado antes de você conferir.</p>' +
      '<div class="campo"><label for="iaArq">Arquivo (.xlsx ou .csv)</label><input type="file" id="iaArq" accept=".xlsx,.csv"></div><div id="iaPrev" style="margin-top:14px"></div>');
    $('#iaArq').onchange = async e => {
      const f = e.target.files[0], box = $('#iaPrev'); if (!f) return;
      box.innerHTML = '<p class="nota">Lendo o arquivo…</p>';
      let planilhas;
      try { planilhas = /\.csv$/i.test(f.name) ? lerCsv(await f.text()) : await lerXlsx(await f.arrayBuffer()); }
      catch (err) { box.innerHTML = '<p class="msg erro" style="box-shadow:none">' + esc(err.message) + '</p>'; return; }
      const P = prepararImportArmz(planilhas);
      if (!P.materiais.length && !P.enderecos.length && !P.estrategias.length && !P.erros.length) { box.innerHTML = '<p class="msg erro" style="box-shadow:none">Não encontrei linhas para importar. Use as planilhas de materiais, endereços ou estratégia baixadas aqui.</p>'; return; }
      box.innerHTML = (P.erros.length ? '<p class="msg erro" style="box-shadow:none">' + P.erros.length + ' linha(s) com problema. Corrija e escolha o arquivo de novo.</p><ul class="lista-erros">' + P.erros.slice(0, 50).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>'
        : '<p class="msg ok" style="box-shadow:none">' + P.materiais.length + ' material(is), ' + P.enderecos.length + ' endereço(s) e ' + new Set(P.estrategias.map(x => x.codigo)).size + ' estratégia(s) (' + P.estrategias.length + ' linha(s)) para atualizar. As regras são conferidas ao gravar.</p>') +
        '<div class="rodape-form"><button class="btn" type="button" id="iaCanc">Cancelar</button><button class="btn prim" type="button" id="iaOk"' + (P.erros.length ? ' disabled' : '') + '>Gravar</button></div>';
      $('#iaCanc').onclick = fecharModal;
      $('#iaOk').onclick = async ev => {
        ev.target.disabled = true; ev.target.textContent = 'Gravando…';
        const r = await enviar('importarArmazenagem', { materiais: P.materiais, enderecos: P.enderecos, estrategias: P.estrategias });
        if (r && r.ok) { await recarregar(); fecharModal(); toast(r.materiais + ' material(is), ' + r.enderecos + ' endereço(s) e ' + r.estrategias + ' estratégia(s) atualizados.', 'ok'); return; }
        box.innerHTML = '<p class="msg erro" style="box-shadow:none">' + esc((r && r.erro) || 'Erro ao gravar.') + '</p>' + (r && r.erros ? '<ul class="lista-erros">' + r.erros.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '') +
          '<div class="rodape-form"><button class="btn prim" type="button" id="iaFim">OK</button></div>';
        $('#iaFim').onclick = fecharModal;
      };
    };
  }
  function prepararImportArmz(planilhas) {
    const out = { materiais: [], enderecos: [], estrategias: [], erros: [] };
    const vazio = v => v === '' || v == null || String(v).trim() === '';
    Object.keys(planilhas).forEach(nome => {
      const ls = planilhas[nome] || [];
      const h = ls.findIndex(l => l && l.some(c => norm(c) === 'codigo') && l.some(c => norm(c) === 'altura'));
      const he = ls.findIndex(l => l && l.some(c => norm(c) === 'endereco') && l.some(c => norm(c) === 'tipo de posicao'));
      if (h >= 0) {
        const cab = ls[h].map(norm), ix = p => cab.findIndex(c => c.startsWith(p));
        const c = { cod: ix('codigo'), alt: ix('altura'), larg: ix('largura'), prof: ix('profundidade'), unM: ix('unidade das medidas'), peso: ix('peso'), unP: ix('unidade do peso'), ctl: ix('controle de saida') };
        ls.slice(h + 1).forEach((l, i) => {
          const linha = h + i + 2, g = k => c[k] >= 0 ? l[c[k]] : '';
          if (!l || vazio(g('cod'))) return;
          const r = { linha, codigo: String(g('cod')).trim().toUpperCase() };
          const fM = vazio(g('unM')) ? 1 : fatorUn('len', g('unM')), fP = vazio(g('unP')) ? 1 : fatorUn('peso', g('unP'));
          if (!fM) { out.erros.push('Linha ' + linha + ' (' + r.codigo + '): unidade das medidas deve ser m, cm ou mm.'); return; }
          if (!fP) { out.erros.push('Linha ' + linha + ' (' + r.codigo + '): unidade do peso deve ser kg ou g.'); return; }
          let ruim = '';
          [['alt', 'altura', fM], ['larg', 'largura', fM], ['prof', 'profundidade', fM], ['peso', 'peso', fP]].forEach(([k, n, fat]) => {
            const v = g(k); if (vazio(v)) return;
            const x = num(v); if (!(x >= 0) || isNaN(Number(String(v).replace(',', '.')))) ruim = n; else r[n] = x * fat;
          });
          if (ruim) { out.erros.push('Linha ' + linha + ' (' + r.codigo + '): ' + ruim + ' não é um número.'); return; }
          if (!vazio(g('ctl'))) r.controleSaida = String(g('ctl')).trim().toUpperCase();
          out.materiais.push(r);
        });
      }
      const hs = ls.findIndex(l => l && l.some(c => norm(c) === 'codigo') && l.some(c => norm(c).startsWith('seq')) && l.some(c => norm(c) === 'tipo de deposito'));
      if (hs >= 0) {
        const cab = ls[hs].map(norm), ix = p => cab.findIndex(c => c.startsWith(p));
        const c = { cod: ix('codigo'), seq: ix('seq'), dep: ix('tipo de deposito'), aa: ix('area de armazenamento'), af: ix('area fixa'), tp: ix('tipo de posicao'), tf: ix('tipo fixo'),
          nm: ix('no max. de enderecos') >= 0 ? ix('no max. de enderecos') : ix('nº max. de enderecos'), nf: ix('no max. fixo') >= 0 ? ix('no max. fixo') : ix('nº max. fixo'), qm: ix('quantidade maxima'), li: ix('limite'), pv: ix('sempre posicao vazia'), ig: ix('ignorar'), fx: ix('endereco fixo') };
        const sn = v => /^s/i.test(String(v || '').trim());
        ls.slice(hs + 1).forEach((l, i) => {
          const linha = hs + i + 2, g = k => c[k] >= 0 ? l[c[k]] : '';
          if (!l || vazio(g('cod')) || vazio(g('dep'))) return;
          const r = { linha, codigo: String(g('cod')).trim().toUpperCase(), seq: vazio(g('seq')) ? 99 : num(g('seq')), tipoDeposito: String(g('dep')).trim().toUpperCase(),
            areaArm: String(g('aa') || '').trim().toUpperCase(), areaFixa: sn(g('af')), tipoPos: String(g('tp') || '').trim().toUpperCase(), tipoFixo: sn(g('tf')),
            nMax: vazio(g('nm')) ? '' : num(g('nm')), nMaxFixo: sn(g('nf')), qtdMax: vazio(g('qm')) ? '' : num(g('qm')), limite: vazio(g('li')) ? '' : num(g('li')), vazia: sn(g('pv')), ignorar: sn(g('ig')), enderecoFixo: String(g('fx') || '').trim().toUpperCase() };
          out.estrategias.push(r);
        });
      }
      if (he >= 0) {
        const cab = ls[he].map(norm), ix = p => cab.findIndex(c => c.startsWith(p));
        const c = { cod: ix('endereco'), tp: ix('tipo de posicao'), aa: ix('area de armazenamento') };
        ls.slice(he + 1).forEach((l, i) => {
          const g = k => c[k] >= 0 ? l[c[k]] : '';
          if (!l || vazio(g('cod'))) return;
          const r = { linha: he + i + 2, codigo: String(g('cod')).trim().toUpperCase() };
          if (!vazio(g('tp'))) r.tipoPos = String(g('tp')).trim().toUpperCase();
          if (!vazio(g('aa'))) r.areaArm = String(g('aa')).trim().toUpperCase();
          if (r.tipoPos || r.areaArm) out.enderecos.push(r);
        });
      }
    });
    return out;
  }

  /** WMS → Estratégia (geral): controles (ligam conforme as etapas ficam prontas), desempate e regras fixas */
  const ARMZ_CHAVES = [
    ['Armazenagem: checagem de capacidade', 'Desligado', 'Confere peso, volume e medidas (A×L×P) do endereço na entrada e na transferência'],
    ['Armazenagem: material fora do tipo de depósito ou da área', 'Desligado', 'Confere se o endereço está na estratégia do material (tipo de depósito, área e tipo de posição fixos)'],
    ['Armazenagem: saldo por lote e validade', 'Não', 'Saldo por material, endereço, lote, validade e data de entrada'],
    ['Armazenagem: saída de lote vencido', 'Bloquear', 'Requisição (S01) e entrega de EPI (S02/S03) de lote com validade vencida'],
    ['Armazenagem: lote obrigatório na entrada', 'Não', 'Material que controla validade exige o número do lote na entrada'],
    ['Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)', 'Não', 'Na saída, sugere o lote e o endereço pelo controle de saída do material'],
    ['Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)', 'Desligado', 'Requisição (S01) e entrega de EPI (S02/S03) que não seguem a sugestão de saída'],
    ['Armazenagem: estratégia de entrada', 'Não', 'Na entrada e na transferência, sugere o endereço pela estratégia de cada material'],
    ['Armazenagem: tarefas na requisição (S01)', 'Não', 'A requisição reserva o saldo e é atendida na fila de Requisição; a baixa (S01) sai na entrega'],
    ['Armazenagem: tarefas na entrega de EPI (S02/S03)', 'Não', 'A tela Entrega EPI ganha a opção Deixar para depois, que reserva o saldo e põe na fila'],
    ['Armazenagem: tarefas na entrada (E01/E02/E05)', 'Não', 'A entrada vai para o RECEBIMENTO e gera a tarefa de armazenagem; a confirmação faz a transferência (T01)']
  ];
  const ARMZ_PRONTO_CLI = ['Armazenagem: checagem de capacidade', 'Armazenagem: material fora do tipo de depósito ou da área', 'Armazenagem: estratégia de entrada',
    'Armazenagem: saldo por lote e validade', 'Armazenagem: saída de lote vencido', 'Armazenagem: lote obrigatório na entrada',
    'Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)', 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)', 'Armazenagem: tarefas na requisição (S01)',
    'Armazenagem: tarefas na entrega de EPI (S02/S03)', 'Armazenagem: tarefas na entrada (E01/E02/E05)'];
  const ARMZ_OPCOES = { 'Armazenagem: saída de lote vencido': ['Bloquear', 'Avisar', 'Liberar'] };
  const ARMZ_NOTAS = {
    'Armazenagem: tarefas na entrega de EPI (S02/S03)': 'Sim: a entrega na hora continua direta e aparece o botão Deixar para depois: reserva o saldo e põe na fila (WMS → Tarefas → EPI); a pessoa assina quando receber. Só desliga sem entrega de EPI na fila.',
    'Armazenagem: tarefas na entrada (E01/E02/E05)': 'Sim: a entrada grava o saldo no RECEBIMENTO (não sai daí) e a tarefa leva para o endereço escolhido ou sugerido; na confirmação dá para trocar o destino. Armazenou menos: "Armazenar o resto depois" cria outra tarefa; "Falta no recebimento" deixa o resto no RECEBIMENTO. Devolução (E03/E04) e importação continuam diretas.',
    'Armazenagem: tarefas na requisição (S01)': 'Sim: a requisição reserva o saldo e segue três telas: Pedir material (Lançar), Separar e Entregar (WMS → Tarefas). O que não tem saldo fica em falta e entra na fila quando o material chega. As opções ficam em Administração → Configurações. Só desliga sem requisição em aberto.',
    'Armazenagem: estratégia de entrada': 'Sim: o endereço vem sugerido e a quantidade é dividida quando não cabe num só; o operador pode trocar.',
    'Armazenagem: saldo por lote e validade': 'Sim: na saída e na transferência escolhe-se o lote (sugere o que vence primeiro; sem validade, o que entrou antes) e a quantidade é dividida entre lotes. Inventário conta por lote.',
    'Armazenagem: saída de lote vencido': 'Bloquear: não sai (só descarte e transferência). Avisar: mostra e deixa lançar (fica na observação). Liberar: sem conferência. Vale com o saldo por lote ligado.',
    'Armazenagem: lote obrigatório na entrada': 'Vale com o saldo por lote ligado. Não: só a validade é obrigatória.',
    'Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)': 'Sim: na S01/S02/S03, no atendimento da requisição e na folha de separação, o endereço e o lote vêm pelo controle de saída do material (FIFO, FEFO ou LIFO), olhando todos os endereços; empate: menor saldo. Material sem controle de saída: sem sugestão.',
    'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': 'Vale com a sugestão de saída ligada. Avisar: mostra e deixa lançar (fica na observação). Bloquear: só deixa sair na ordem sugerida.'
  };
  function htmlAdmArmz() {
    const des = C.cfg['Armazenagem: desempate da estratégia'] || 'Mais cheia';
    const nSem = C.mats.filter(m => m.ativo && !(C.estrat[m.cod] || []).some(l => !l.ignorar)).length;
    return '<div class="painel"><h3>Controles</h3><table class="tab-simples"><thead><tr><th>Controle</th><th>Situação</th><th></th></tr></thead><tbody>' +
      ARMZ_CHAVES.map((c, i) => { const n = c[0].replace('Armazenagem: ', ''), v = C.cfg[c[0]] || c[1];
        return '<tr><td>' + esc(n.charAt(0).toUpperCase() + n.slice(1)) + '<br><span class="nota">' + esc(c[2]) + '</span></td><td>' +
          (ARMZ_PRONTO_CLI.includes(c[0]) ? '<select data-azc="' + i + '">' + (ARMZ_OPCOES[c[0]] || (c[1] === 'Não' ? ['Não', 'Sim'] : ['Desligado', 'Avisar', 'Bloquear'])).map(x => '<option' + (x === v ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' : '<span class="selo">' + esc(v) + '</span>') +
          '</td><td class="nota">' + (!ARMZ_PRONTO_CLI.includes(c[0]) ? 'chega numa próxima etapa' : ARMZ_NOTAS[c[0]] ? ARMZ_NOTAS[c[0]] : 'Avisar: mostra e deixa lançar (fica na observação). Bloquear: não deixa lançar.') + '</td></tr>'; }).join('') +
      '</tbody></table><p class="nota">Valem nas entradas, no destino da transferência e na devolução de empréstimo. Inventário e estorno ficam fora. Locais especiais e endereços sem tipo de posição não entram na conta da capacidade; item sem peso ou medidas só gera aviso depois de lançar.</p></div>' +
      '<div class="painel" style="margin-top:16px"><h3>Como a estratégia de entrada vai escolher o endereço</h3><ol class="nota" style="margin:0 0 10px 18px;line-height:1.7">' +
      '<li>Material sem linha ativa na estratégia: a entrada vai para <strong>SEM_ESTRATEGIA</strong> (hoje: ' + nSem + ' material(is) ativos nessa situação).</li>' +
      '<li>Com estratégia: testa as linhas na ordem (Seq.). Linha com endereço fixo: só ele, e o que não couber vai para o TRANSITORIO (ou para a próxima linha, se ela também tiver endereço fixo). Linha sem endereço fixo: primeiro um endereço que já tem o item (até o limite %), depois um vazio, respeitando área, tipo de posição, nº máx. de endereços, quantidade máxima e capacidade. Sem "fixo", tenta primeiro com a regra e depois sem ela.</li>' +
      '<li>Nenhuma linha achou espaço: vai para <strong>TRANSITORIO</strong>.</li></ol>' +
      '<p class="nota">A estratégia de cada material fica em WMS → Materiais → editar (ou "Aplicar estratégia" para vários selecionados, ou a planilha de estratégia em Endereços → Pendências e importação).</p>' +
      '<div class="form-grade" style="margin-top:12px;max-width:420px"><div class="campo"><label for="azDes">Desempate entre endereços que servem</label><select id="azDes">' + ['Mais cheia', 'Mais vazia', 'Ordem do endereço'].map(x => '<option' + (x === des ? ' selected' : '') + '>' + x + '</option>').join('') + '</select>' +
      '<span class="nota">Mais cheia: enche um endereço antes de começar outro (aproveita espaço). Mais vazia: espalha. Ordem do endereço: o primeiro da lista.</span></div></div>' +
      '<div class="rodape-form"><button class="btn prim" type="button" id="azSalvar">Salvar</button></div></div>';
  }
  function ligarAdmArmz(el) {
    if ($('#azSalvar')) $('#azSalvar').onclick = async e => {
      const parametros = { 'Armazenagem: desempate da estratégia': $('#azDes').value };
      $$('[data-azc]').forEach(s => { parametros[ARMZ_CHAVES[+s.dataset.azc][0]] = s.value; });
      if (await gravar('salvarConfigArmazenagem', { parametros }, e.target, 'Configuração salva.')) renderEstrategia();
    };
  }
  /** WMS → Estratégia */
  function renderEstrategia() {
    const el = $('#aba-wmsEstrategia');
    el.innerHTML = '<h2 class="secao">WMS · Estratégia de armazenagem</h2>' + htmlAdmArmz();
    ligarAdmArmz(el);
    if (!gravaMod('cad_armazenagem')) somenteLeitura(el);
  }

  // ------------------------------------------------------------------ LAYOUT (planta 2D do estoque)
  // Só desenho: cada estrutura aponta para os endereços pelo tipo de depósito e pelas partes do código antes do "Nível"
  // (estrutura do tipo de depósito). Nada aqui grava endereço ou saldo. Servidor: salvarLayout / excluirLayout (permissão armazenagem).
  const LAY_TIPOS = {
    estante: { rot: 'Estante', w: 2, p: 0.5, h: 2, liga: 1 },
    portapalete: { rot: 'Porta-palete', w: 2.7, p: 1.1, h: 4.5, liga: 1 },
    piso: { rot: 'Área de piso', w: 2, p: 2, liga: 1 },
    corredor: { rot: 'Corredor', w: 4, p: 1.2 },
    parede: { rot: 'Parede', w: 4, p: 0.15 },
    porta: { rot: 'Porta', w: 0.9, p: 0.15 }
  };
  const LAY_CORES = [['saldo', 'Com saldo × vazio'], ['ocup', 'Ocupação (peso/volume)'], ['aArm', 'Área de armazenamento'], ['tipoPos', 'Tipo de posição'], ['bloq', 'Bloqueio'], ['mat', 'Material (onde está)']];
  const LAY_PAL = ['#0047bb', '#71cc98', '#69b3e7', '#e0a030', '#8e6cc9', '#d0607a', '#3a9d9b', '#9a7b4f', '#3a5dae', '#b5c934'];
  const LAY_VAZIO = '#e4e8ef', LAY_HACH = 'url(#layHach)';
  const LAY_COR_PAD = { corredor: '#f7f9fc', parede: '#3b3b3b', porta: '#0047bb' }; // peças de referência: cor que o usuário pode trocar
  const layCorRef = pc => pc.cor || LAY_COR_PAD[pc.tipo];
  const corClara = h => { const m = /^#([0-9a-f]{6})$/i.exec(h || ''); if (!m) return true; const v = parseInt(m[1], 16), r = v >> 16, g = (v >> 8) & 255, b = v & 255; return (0.299 * r + 0.587 * g + 0.114 * b) > 150; };
  const m3 = v => Math.round(v * 1000) / 1000;
  const fmtM = v => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m';

  function layPlantas() {
    return (DB.layouts || []).map(x => { let pc = []; try { pc = JSON.parse(x['Peças'] || '[]'); } catch (e) { pc = []; }
      return { planta: String(x['Planta']).trim().toUpperCase(), desc: String(x['Descrição'] || ''), larg: num(x['Largura (m)']), comp: num(x['Comprimento (m)']),
        pecas: Array.isArray(pc) ? pc : [], versao: Number(x['Versão']) || 0, por: x['Alterado por'] || '', em: String(x['Alterado em'] || '') }; })
      .sort((a, b) => a.planta.localeCompare(b.planta));
  }
  /** posição da parte "Nível" na estrutura do tipo de depósito (-1 = não tem nível) */
  function layINiv(dep) { const a = C.areas.find(x => x.cod === dep); return a ? a.est.findIndex(e => /^n[ií]vel/i.test(e.nome.trim())) : -1; }
  const layPartes = l => l.partes.length ? l.partes : l.cod.split('-').slice(1);
  /** posição do nível neste endereço: se o código tem menos partes que a estrutura, o nível é a última parte (ALM-P01-N1 → estante P01, nível N1) */
  const layNivI = (l, iN) => { const n = layPartes(l).length; return iN >= n ? Math.max(0, n - 1) : iN; };
  /** endereços do tipo de depósito em grupos: com Nível, um grupo por estante (partes antes do nível); sem Nível, o depósito inteiro */
  function layGrupos(dep) {
    const iN = layINiv(dep), g = {};
    C.locais.filter(l => l.area === dep && l.ativo && layPartes(l).length).forEach(l => {
      const k = iN > 0 ? layPartes(l).slice(0, layNivI(l, iN)).join('-') : '';
      (g[k] = g[k] || []).push(l);
    });
    return g;
  }
  const layNomeGrupo = (dep, k) => dep + (k ? '-' + k : '');
  /** endereços da peça para desenhar: níveis de baixo para cima, cada um com as posições lado a lado */
  function layEstrutura(pc) {
    if (!pc.dep) return null;
    const ls = (layGrupos(pc.dep)[pc.chave || ''] || []).slice().sort((a, b) => a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }));
    const iN = layINiv(pc.dep), niv = {};
    ls.forEach(l => { const n = iN >= 0 ? (layPartes(l)[layNivI(l, iN)] || '') : l.cod; (niv[n] = niv[n] || []).push(l); });
    const niveis = Object.keys(niv).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })).map(n => ({ n, locs: niv[n] }));
    return { locs: ls, niveis, temNivel: iN >= 0 };
  }
  /** contexto de cores: ocupação, itens por endereço e cores das áreas/tipos de posição */
  function layCtx(V) {
    const itens = {};
    C.mats.forEach(m => Object.keys(m.locs).forEach(k => { const q = m.locs[k]; if (q > 1e-9) (itens[k] = itens[k] || []).push({ m, q }); }));
    const pal = lista => { const o = {}; lista.forEach((c, i) => { o[c] = LAY_PAL[i % LAY_PAL.length]; }); return o; };
    return { occ: ocupacao(), itens, palA: pal(C.areasArm.map(a => a.cod)), palT: pal(C.tiposPos.map(t => t.cod)), mat: V.mat ? C.mapa[V.mat] : null };
  }
  function layInfo(l, ctx) {
    const x = ctx.occ[l.cod], itens = ctx.itens[l.cod] || [];
    const pct = x && (x.pPeso != null || x.pVol != null) ? Math.max(x.pPeso || 0, x.pVol || 0) : null;
    return { l, x, itens, pct, saldo: itens.length > 0, qMat: ctx.mat ? (ctx.mat.locs[l.cod] || 0) : 0 };
  }
  const corOcup = p => p <= 0 ? LAY_VAZIO : p < 50 ? '#b9d3f5' : p < 85 ? '#5b8ee0' : p <= 100 ? '#e0a030' : '#c00000';
  const corBloq = l => l.blEnt && l.blSai ? '#7a0000' : l.blSai ? '#c00000' : l.blEnt ? '#e0a030' : LAY_VAZIO;
  const corTexto = f => ['#0047bb', '#5b8ee0', '#c00000', '#7a0000', '#8e6cc9', '#d0607a', '#3a9d9b', '#9a7b4f', '#3a5dae', '#7fa6e6'].includes(f) ? '#fff' : '#1d1d1b';
  /** cor de um endereço no modo escolhido */
  function layCorLoc(i, V, ctx) {
    switch (V.cor) {
      case 'ocup': return i.pct == null ? (i.saldo ? LAY_HACH : LAY_VAZIO) : corOcup(i.pct);
      case 'aArm': return i.l.aArm ? ctx.palA[i.l.aArm] || '#9aa5b8' : LAY_VAZIO;
      case 'tipoPos': return i.l.tipoPos ? ctx.palT[i.l.tipoPos] || '#9aa5b8' : LAY_VAZIO;
      case 'bloq': return corBloq(i.l);
      case 'mat': return i.qMat > 1e-9 ? '#e0a030' : LAY_VAZIO;
      default: return i.saldo ? '#0047bb' : LAY_VAZIO;
    }
  }
  const layTxtLoc = (i, V) => V.cor === 'ocup' ? (i.pct == null ? (i.saldo ? 'sem medida' : 'vazio') : Math.round(i.pct) + '%')
    : V.cor === 'aArm' ? (i.l.aArm || '—') : V.cor === 'tipoPos' ? (i.l.tipoPos || '—')
    : V.cor === 'bloq' ? (i.l.blEnt && i.l.blSai ? 'bloq. entrada e saída' : i.l.blSai ? 'bloq. saída' : i.l.blEnt ? 'bloq. entrada' : 'livre')
    : V.cor === 'mat' ? (i.qMat > 1e-9 ? qtd(i.qMat) + ' ' + ctx_un() : '—') : (i.saldo ? i.itens.length + (i.itens.length > 1 ? ' itens' : ' item') : 'vazio');
  function ctx_un() { const m = UI.lay && UI.lay.mat ? C.mapa[UI.lay.mat] : null; return m ? m.un : ''; }
  /** cor e texto da estrutura inteira (vista de cima) */
  function layResumo(pc, V, ctx) {
    const E = layEstrutura(pc);
    if (!E || !E.locs.length) return { f: '#f4f6fa', t: pc.dep ? 'sem endereços' : 'não ligada', infos: [] };
    const infos = E.locs.map(l => layInfo(l, ctx)), n = infos.length;
    const iguais = k => { const s = new Set(infos.map(i => i.l[k])); return s.size === 1 ? [...s][0] : (s.size ? '*' : ''); };
    let f, t;
    if (V.cor === 'ocup') {
      const ps = infos.filter(i => i.pct != null).map(i => i.pct);
      if (ps.length) { const mx = Math.max(...ps); f = corOcup(mx); t = 'máx. ' + Math.round(mx) + '%'; } else { f = infos.some(i => i.saldo) ? LAY_HACH : LAY_VAZIO; t = infos.some(i => i.saldo) ? 'sem medida' : 'vazia'; }
    } else if (V.cor === 'aArm' || V.cor === 'tipoPos') {
      const k = V.cor, v = iguais(k), pal = k === 'aArm' ? ctx.palA : ctx.palT;
      f = v === '*' ? '#9aa5b8' : v ? pal[v] || '#9aa5b8' : LAY_VAZIO; t = v === '*' ? 'vários' : v || 'sem ' + (k === 'aArm' ? 'área' : 'tipo');
    } else if (V.cor === 'bloq') {
      const b = infos.filter(i => i.l.blEnt || i.l.blSai);
      f = b.length ? corBloq({ blEnt: b.some(i => i.l.blEnt), blSai: b.some(i => i.l.blSai) }) : LAY_VAZIO; t = b.length ? b.length + ' bloqueado(s)' : 'livre';
    } else if (V.cor === 'mat') {
      const c = infos.filter(i => i.qMat > 1e-9).length; f = c ? '#e0a030' : LAY_VAZIO; t = c ? c + ' posição(ões)' : '';
    } else {
      const c = infos.filter(i => i.saldo).length; f = !c ? LAY_VAZIO : c === n ? '#0047bb' : '#7fa6e6'; t = c + '/' + n;
    }
    return { f, t, infos };
  }
  /** estrutura (estante, porta-palete, área de piso) sem endereços ligados */
  const layNaoLigada = pc => !!(LAY_TIPOS[pc.tipo] && LAY_TIPOS[pc.tipo].liga) && !(pc.dep && ((layEstrutura(pc) || { locs: [] }).locs.length));
  /** a peça some (fica clara) com os filtros de tipo de depósito e área de armazenamento */
  function layApagada(pc, V) {
    if (!LAY_TIPOS[pc.tipo].liga) return false;
    if (V.dep && pc.dep !== V.dep) return true;
    if (V.aArm) { const E = layEstrutura(pc); if (!E || !E.locs.some(l => l.aArm === V.aArm)) return true; }
    if (V.cor === 'mat' && V.mat) { const E = layEstrutura(pc); if (!E || !E.locs.some(l => (C.mapa[V.mat].locs[l.cod] || 0) > 1e-9)) return true; }
    return false;
  }

  /** planta em uso: o rascunho (Montar) ou a gravada (Ver) */
  function layAtual() { const V = UI.lay; return V.modo === 'montar' && V.rasc ? V.rasc : layPlantas().find(p => p.planta === V.planta) || null; }
  const layTr = pc => 'translate(' + pc.x + ' ' + pc.y + ') rotate(' + (pc.rot || 0) + ' ' + pc.w / 2 + ' ' + pc.p / 2 + ')';

  function renderLayout() {
    const el = $('#aba-wmsLayout');
    const V = UI.lay = UI.lay || { planta: '', modo: 'ver', cor: 'saldo', dep: '', aArm: '', mat: '', zoom: 1, sel: '', selLoc: '', grade: 0.25, rasc: null, hist: [], vista: lerLS('layVista') === '3d' ? '3d' : '2d', cam: null };
    const pls = layPlantas(), ed = pode('armazenagem');
    if (!ed && V.modo === 'montar') { V.modo = 'ver'; V.rasc = null; }
    if (!V.rasc && V.modo === 'montar') V.modo = 'ver';
    if (!pls.some(p => p.planta === V.planta) && !(V.rasc && V.rasc.novo)) V.planta = pls.length ? pls[0].planta : '';
    const P = layAtual();
    const cab = '<h2 class="secao">WMS · Layout</h2>';
    if (!P) {
      el.innerHTML = cab + '<div class="painel lay-vazio"><p>Nenhuma planta desenhada ainda.</p>' +
        (ed ? '<p class="nota">Comece pela planta de um local físico (sala ou galpão) com as medidas. Depois arraste estantes, áreas de piso, corredores, paredes e portas na folha quadriculada.</p><button class="btn prim" type="button" id="layNova">+ Nova planta</button>'
          : '<p class="nota">Quem tem a permissão "Configurar armazenagem" monta as plantas em WMS → Layout.</p>') + '</div>';
      if ($('#layNova')) $('#layNova').onclick = layNovaPlanta;
      return;
    }
    const mont = V.modo === 'montar';
    const deps = Array.from(new Set(P.pecas.filter(p => p.dep).map(p => p.dep))).sort();
    const aArms = C.areasArm.filter(a => deps.includes(a.dep));
    const optsPl = pls.map(p => '<option value="' + esc(p.planta) + '"' + (p.planta === V.planta ? ' selected' : '') + '>' + esc(p.planta + ' · ' + p.desc) + '</option>').join('') +
      (V.rasc && V.rasc.novo ? '<option selected>' + esc(V.rasc.planta + ' · ' + V.rasc.desc + ' (nova)') + '</option>' : '');
    const barra = '<div class="lay-barra">' +
      '<div class="campo"><label for="layPl">Planta</label><select id="layPl"' + (mont ? ' disabled' : '') + '>' + optsPl + '</select></div>' +
      (ed ? '<div class="lay-modo" role="group" aria-label="Modo"><button type="button" data-modo="ver" class="' + (mont ? '' : 'ativo') + '" aria-pressed="' + !mont + '">Ver</button><button type="button" data-modo="montar" class="' + (mont ? 'ativo' : '') + '" aria-pressed="' + mont + '">Montar</button></div>' : '') +
      (mont ? '' : '<div class="lay-modo" role="group" aria-label="Vista"><button type="button" data-vista="2d" class="' + (V.vista === '3d' ? '' : 'ativo') + '" aria-pressed="' + (V.vista !== '3d') + '">2D</button><button type="button" data-vista="3d" class="' + (V.vista === '3d' ? 'ativo' : '') + '" aria-pressed="' + (V.vista === '3d') + '">3D</button></div>') +
      (mont ? '<div class="campo"><label for="layGrade">Quadrícula</label><select id="layGrade">' + [0.1, 0.25, 0.5, 1].map(g => '<option value="' + g + '"' + (g === V.grade ? ' selected' : '') + '>' + fmtM(g) + '</option>').join('') + '</select></div>' +
        '<button class="btn" type="button" id="layDesf"' + (V.hist.length ? '' : ' disabled') + ' title="Ctrl+Z">Desfazer</button>' +
        '<button class="btn" type="button" id="layDesc">Descartar</button><button class="btn prim" type="button" id="laySalvar">Salvar</button>' +
        (V.rasc.novo ? '' : '<button class="btn" type="button" id="layExp">Exportar</button>')
        : '<div class="campo"><label for="layCor">Colorir por</label><select id="layCor">' + LAY_CORES.map(c => '<option value="' + c[0] + '"' + (c[0] === V.cor ? ' selected' : '') + '>' + c[1] + '</option>').join('') + '</select></div>' +
        '<div class="campo"><label for="layDep">Tipo de depósito</label><select id="layDep"><option value="">Todos</option>' + deps.map(d => '<option' + (d === V.dep ? ' selected' : '') + '>' + esc(d) + '</option>').join('') + '</select></div>' +
        '<div class="campo"><label for="layAA">Área de armazenamento</label><select id="layAA"><option value="">Todas</option>' + aArms.map(a => '<option value="' + esc(a.cod) + '"' + (a.cod === V.aArm ? ' selected' : '') + '>' + esc(a.cod + ' · ' + a.desc) + '</option>').join('') + '</select></div>' +
        (V.cor === 'mat' ? '<div class="campo" style="min-width:min(320px,100%)"><label for="layMat">Material</label><input type="text" id="layMat" list="dlLay" placeholder="Código ou descrição" value="' + esc(V.mat && C.mapa[V.mat] ? V.mat + ' — ' + C.mapa[V.mat].desc : '') + '">' +
          '<datalist id="dlLay">' + C.mats.filter(m => temSaldoEnd(m)).map(m => '<option value="' + esc(m.cod + ' — ' + m.desc) + '"></option>').join('') + '</datalist></div>' : '') +
        (ed ? '<span class="lay-esp"></span><button class="btn" type="button" id="layNova">+ Nova planta</button><button class="btn" type="button" id="layImp">Importar</button><button class="btn" type="button" id="layExp">Exportar</button><button class="btn perigo" type="button" id="layExc">Excluir planta</button>' : '')) +
      '<span class="lay-esp"></span><div class="lay-zoom" role="group" aria-label="Zoom"><button class="btn peq" type="button" data-zoom="-1" aria-label="Diminuir">−</button><button class="btn peq" type="button" data-zoom="0">Ajustar</button><button class="btn peq" type="button" data-zoom="1" aria-label="Aumentar">+</button>' +
        (!mont && V.vista === '3d' ? '<button class="btn peq" type="button" data-v3="topo">Topo</button><button class="btn peq" type="button" data-v3="frente">Frente</button><button class="btn peq" type="button" data-v3="canto">Canto</button>' : '') + '</div>' +
      '</div>';
    el.innerHTML = cab + barra + '<div class="lay-corpo' + (mont ? ' montar' : '') + '">' + (mont ? '<aside class="lay-pal" id="layPal"></aside>' : '') +
      '<div class="lay-folha' + (mont ? ' lay-ed' : '') + '" id="layFolha"></div><aside class="lay-lado" id="layLado"></aside></div><div class="lay-legenda" id="layLeg"></div>' +
      '<p class="nota">' + (mont ? 'Arraste as peças para a folha ou clique para incluir. Selecionada: arraste para mover, puxe o canto para mudar o tamanho; setas movem, R gira 90°, Delete tira do desenho, Ctrl+D duplica. O desenho não altera endereços nem saldos.'
        : 'Planta ' + esc(P.planta) + ' · ' + fmtM(P.larg) + ' × ' + fmtM(P.comp) + (P.por ? ' · alterada por ' + esc(P.por) + (P.em ? ' em ' + esc(fmtD(P.em)) : '') : '') +
          (V.vista === '3d' ? '. Arraste para girar; rolagem ou pinça aproxima; botão direito, Shift + arrastar ou dois dedos movem. Com o desenho selecionado, as setas giram e + / − aproximam.' : '. Clique numa estrutura para ver os níveis.')) + '</p>' +
      '<input type="file" id="layArq" accept=".json,application/json" class="oculto">';
    ligarLayout(el);
    if (mont) layPaleta();
    layDesenhar();
  }

  function ligarLayout(el) {
    const V = UI.lay;
    $('#layPl').onchange = e => { V.planta = e.target.value; V.sel = ''; V.selLoc = ''; renderLayout(); };
    $$('[data-modo]', el).forEach(b => b.onclick = () => {
      if (b.dataset.modo === V.modo) return;
      if (b.dataset.modo === 'montar') { const P = layAtual(); V.rasc = Object.assign(JSON.parse(JSON.stringify(P)), { novo: false, sujo: false }); V.hist = []; V.modo = 'montar'; }
      else { if (V.rasc && V.rasc.sujo && !confirmar('Descartar as alterações não salvas da planta?')) return; V.rasc = null; V.modo = 'ver'; }
      V.sel = ''; V.selLoc = ''; renderLayout();
    });
    $$('[data-vista]', el).forEach(b => b.onclick = () => { if (b.dataset.vista === V.vista) return; V.vista = b.dataset.vista; gravarLS('layVista', V.vista); renderLayout(); });
    $$('[data-v3]', el).forEach(b => b.onclick = () => { const P = layAtual(); if (P) { lay3Ajustar(V, P, b.dataset.v3); lay3Pedir(); } });
    $$('[data-zoom]', el).forEach(b => b.onclick = () => { if (V.vista === '3d' && V.modo !== 'montar') { const z = +b.dataset.zoom, P = layAtual(); if (!z) lay3Ajustar(V, P, V.cam && V.cam.ult); else if (V.cam) V.cam.d = Math.max(0.8, Math.min(400, V.cam.d * (z > 0 ? 0.8 : 1.25))); lay3Pedir(); return; }
      const z = +b.dataset.zoom; V.zoom = z ? Math.max(0.4, Math.min(6, V.zoom * (z > 0 ? 1.25 : 0.8))) : 1; layDesenhar(); });
    const ch = (id, fn) => { if ($('#' + id)) $('#' + id).onchange = fn; };
    ch('layCor', e => { V.cor = e.target.value; renderLayout(); });
    ch('layDep', e => { V.dep = e.target.value; layDesenhar(); });
    ch('layAA', e => { V.aArm = e.target.value; layDesenhar(); });
    ch('layGrade', e => { V.grade = +e.target.value; layDesenhar(); });
    if ($('#layMat')) $('#layMat').oninput = e => { const m = matDoTexto(e.target.value); if (m || !e.target.value) { V.mat = m ? m.cod : ''; layDesenhar(); } };
    if ($('#layNova')) $('#layNova').onclick = layNovaPlanta;
    if ($('#layDesf')) $('#layDesf').onclick = layDesfazer;
    if ($('#layDesc')) $('#layDesc').onclick = () => {
      if (V.rasc.sujo && !confirmar('Descartar as alterações não salvas?')) return;
      const nova = V.rasc.novo; V.rasc = null; V.modo = 'ver'; V.sel = ''; if (nova) V.planta = ''; renderLayout();
    };
    if ($('#laySalvar')) $('#laySalvar').onclick = laySalvar;
    if ($('#layExp')) $('#layExp').onclick = layExportar;
    if ($('#layImp')) $('#layImp').onclick = () => $('#layArq').click();
    $('#layArq').onchange = layImportar;
    if ($('#layExc')) $('#layExc').onclick = async e => {
      const P = layAtual(); if (!confirmar('Excluir a planta ' + P.planta + '? Só o desenho é apagado; endereços e saldos continuam.')) return;
      e.target.disabled = true; const r = await enviar('excluirLayout', { planta: P.planta }); e.target.disabled = false;
      if (!r.ok) { toast(r.erro, 'erro'); return; }
      toast('Planta ' + P.planta + ' excluída.'); V.planta = ''; V.sel = ''; await recarregar();
    };
  }

  /** desenha a folha, o painel do lado e a legenda */
  function layDesenhar() { laySvg(); layLado(); layLegenda(); }

  function laySvg() {
    if (UI.lay && UI.lay.vista === '3d' && UI.lay.modo !== 'montar') return lay3d();
    const V = UI.lay, P = layAtual(), F = $('#layFolha');
    if (!P || !F) return;
    const mont = V.modo === 'montar', M = 0.7;
    const W = P.larg + 2 * M, H = P.comp + 2 * M;
    const fit = Math.max(8, Math.min((F.clientWidth - 4) / W, Math.max(360, window.innerHeight - 260) / H));
    const e = fit * V.zoom, fs = 12 / e, ctx = layCtx(V);
    let g = mont ? V.grade : 1; while (g * e < 7) g *= 2;
    const sel = V.sel;
    const pecas = P.pecas.slice().sort((a, b) => (a.tipo === 'corredor' ? -1 : 0) - (b.tipo === 'corredor' ? -1 : 0));
    const corpo = pecas.map(pc => layPecaSvg(pc, V, ctx, fs, pc.id === sel, mont)).join('');
    F.innerHTML = '<svg id="laySvg" role="img" aria-label="Planta ' + esc(P.planta) + ' vista de cima, ' + P.pecas.length + ' peças" width="' + Math.round(W * e) + '" height="' + Math.round(H * e) + '" viewBox="' + (-M) + ' ' + (-M) + ' ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><pattern id="layGr" width="' + g + '" height="' + g + '" patternUnits="userSpaceOnUse"><path d="M' + g + ' 0H0V' + g + '" fill="none" stroke="#dfe6f2" stroke-width="' + (1 / e) + '"/></pattern>' +
      '<pattern id="layGr1" width="1" height="1" patternUnits="userSpaceOnUse"><path d="M1 0H0V1" fill="none" stroke="#c3cfe4" stroke-width="' + (1 / e) + '"/></pattern>' +
      '<pattern id="layHach" width="0.2" height="0.2" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.2" height="0.2" fill="#eef2f8"/><rect width="0.07" height="0.2" fill="#9aa5b8"/></pattern></defs>' +
      '<rect x="0" y="0" width="' + P.larg + '" height="' + P.comp + '" fill="#fff"/>' +
      (mont ? '<rect x="0" y="0" width="' + P.larg + '" height="' + P.comp + '" fill="url(#layGr)"/>' : '') +
      '<rect x="0" y="0" width="' + P.larg + '" height="' + P.comp + '" fill="url(#layGr1)" stroke="#1d1d1b" stroke-width="' + (3 / e) + '" data-fundo="1"/>' +
      '<text x="' + P.larg / 2 + '" y="' + (-0.25) + '" font-size="' + fs + '" text-anchor="middle" fill="#626261">' + fmtM(P.larg) + '</text>' +
      '<text x="' + (-0.25) + '" y="' + P.comp / 2 + '" font-size="' + fs + '" text-anchor="middle" fill="#626261" transform="rotate(-90 ' + (-0.25) + ' ' + P.comp / 2 + ')">' + fmtM(P.comp) + '</text>' +
      corpo + '</svg>';
    ligarSvg(e);
  }

  function layPecaSvg(pc, V, ctx, fs, sel, mont) {
    const T = LAY_TIPOS[pc.tipo] || LAY_TIPOS.corredor, w = pc.w, p = pc.p;
    const apag = !mont && layApagada(pc, V);
    const lw = 1 / (12 / fs) ; // 1 px
    let s = '';
    if (pc.tipo === 'parede') s = '<rect width="' + w + '" height="' + p + '" fill="' + layCorRef(pc) + '"/>';
    else if (pc.tipo === 'porta') s = '<rect y="' + (p - w) + '" width="' + w + '" height="' + w + '" fill="transparent"/><rect width="' + w + '" height="' + p + '" fill="#fff" stroke="' + layCorRef(pc) + '" stroke-width="' + 2 * lw + '"/><path d="M0 ' + p + 'V' + (p - w) + 'A' + w + ' ' + w + ' 0 0 1 ' + w + ' ' + p + '" fill="none" stroke="' + layCorRef(pc) + '" stroke-width="' + lw + '" stroke-dasharray="' + 4 * lw + ' ' + 3 * lw + '"/>';
    else if (pc.tipo === 'corredor') s = '<rect width="' + w + '" height="' + p + '" fill="' + layCorRef(pc) + '" stroke="#9aa5b8" stroke-width="' + lw + '" stroke-dasharray="' + 6 * lw + ' ' + 4 * lw + '"/>' + layRot(pc.nome || 'corredor', w, p, fs, corClara(layCorRef(pc)) ? '#626261' : '#fff');
    else if (pc.tipo === 'piso') {
      const E = layEstrutura(pc), n = E ? E.locs.length : 0;
      s = '<rect width="' + w + '" height="' + p + '" fill="#fbfcfe" stroke="#626261" stroke-width="' + lw + '" stroke-dasharray="' + 5 * lw + ' ' + 3 * lw + '"/>';
      if (n) {
        const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * w / p)))), rows = Math.ceil(n / cols), cw = w / cols, chh = p / rows, pd = Math.min(cw, chh) * 0.06;
        s += E.locs.map((l, k) => { const i = layInfo(l, ctx), f = layCorLoc(i, V, ctx), cx = (k % cols) * cw, cy = Math.floor(k / cols) * chh;
          return '<g data-loc="' + esc(l.cod) + '"><rect x="' + (cx + pd) + '" y="' + (cy + pd) + '" width="' + (cw - 2 * pd) + '" height="' + (chh - 2 * pd) + '" fill="' + f + '" stroke="' + (V.selLoc === l.cod ? '#1d1d1b' : 'rgba(0,0,0,.12)') + '" stroke-width="' + (V.selLoc === l.cod ? 3 : 1) * lw + '"/>' +
            (cw * 12 / fs > 34 && chh * 12 / fs > 14 ? '<text x="' + (cx + cw / 2) + '" y="' + (cy + chh / 2) + '" font-size="' + fs * 0.85 + '" text-anchor="middle" dominant-baseline="central" fill="' + corTexto(f) + '" pointer-events="none">' + esc(layPartes(l).join('-')) + '</text>' : '') + '</g>'; }).join('');
      }
      s += layRot((pc.nome || 'piso') + (n ? '' : pc.dep ? ' · sem endereços' : ' · não ligada'), w, n ? 0 : p, fs, '#626261', n ? -0.6 : 0);
    } else {
      const R = layResumo(pc, V, ctx);
      s = '<rect width="' + w + '" height="' + p + '" fill="' + R.f + '" stroke="#0047bb" stroke-width="' + 1.5 * lw + '"/>';
      if (pc.tipo === 'portapalete') s += '<path d="M0 0L' + w + ' ' + p + 'M' + w + ' 0L0 ' + p + '" stroke="rgba(0,0,0,.18)" stroke-width="' + lw + '"/>';
      s += layRot((pc.nome || T.rot) + (R.t ? ' · ' + R.t : ''), w, p, fs, R.f === LAY_HACH ? '#1d1d1b' : corTexto(R.f));
    }
    if (layNaoLigada(pc)) s += '<rect width="' + w + '" height="' + p + '" fill="none" stroke="#e0a030" stroke-width="' + 3 * lw + '" stroke-dasharray="' + 6 * lw + ' ' + 3 * lw + '" pointer-events="none"><title>Não ligada a endereços</title></rect>';
    if (sel) s += '<rect x="' + (-2 * lw) + '" y="' + (-2 * lw) + '" width="' + (w + 4 * lw) + '" height="' + (p + 4 * lw) + '" fill="none" stroke="#1d1d1b" stroke-width="' + 2 * lw + '" stroke-dasharray="' + 4 * lw + ' ' + 2 * lw + '" pointer-events="none"/>' +
      (mont ? '<rect class="lay-alca" data-alca="1" x="' + (w - 5 * lw) + '" y="' + (p - 5 * lw) + '" width="' + 10 * lw + '" height="' + 10 * lw + '" fill="#fff" stroke="#1d1d1b" stroke-width="' + 1.5 * lw + '"/>' : '');
    return '<g data-pc="' + esc(pc.id) + '" transform="' + layTr(pc) + '"' + (apag ? ' opacity="0.22"' : '') + ' tabindex="0" role="button" aria-label="' + esc((pc.nome || T.rot)) + '">' + s + '</g>';
  }
  /** rótulo centrado; some se não cabe */
  function layRot(txt, w, p, fs, cor, dy) {
    const px = 12 / fs, cab = Math.floor(w * px / 6.6);
    if (cab < 3 || (p && p * px < 11)) return '';
    if (txt.length > cab && txt.indexOf(' · ') > 0) txt = txt.split(' · ')[0]; // não cabe: fica só o nome
    const t = txt.length > cab ? txt.slice(0, cab - 1) + '…' : txt;
    return '<text x="' + w / 2 + '" y="' + (p ? p / 2 : (dy || 0) * fs) + '" font-size="' + fs + '" text-anchor="middle" dominant-baseline="central" fill="' + cor + '" pointer-events="none">' + esc(t) + '</text>';
  }

  function ligarSvg(e) {
    const V = UI.lay, svg = $('#laySvg'), mont = V.modo === 'montar';
    if (!svg) return;
    const toM = (ev, alvo) => { const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY; return pt.matrixTransform((alvo || svg).getScreenCTM().inverse()); };
    if (!mont) {
      svg.onclick = ev => {
        const lc = ev.target.closest('[data-loc]'), g = ev.target.closest('[data-pc]');
        if (lc) { V.sel = g ? g.dataset.pc : ''; V.selLoc = lc.dataset.loc; } else if (g) { V.sel = g.dataset.pc; V.selLoc = ''; } else { V.sel = ''; V.selLoc = ''; }
        laySvg(); layLado();
      };
      svg.onkeydown = ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.closest('[data-pc]')) { ev.preventDefault(); V.sel = ev.target.closest('[data-pc]').dataset.pc; V.selLoc = ''; laySvg(); layLado(); } };
      return;
    }
    const snap = v => m3(Math.round(v / V.grade) * V.grade), ctx = layCtx(V), fs = 12 / e;
    const gDe = id => svg.querySelector('[data-pc="' + CSS.escape(id) + '"]');
    /** redesenha só a peça (o svg continua o mesmo e o arrasto não se perde) */
    const trocaG = (pc, sel) => { const g = gDe(pc.id); if (!g) return null; g.insertAdjacentHTML('afterend', layPecaSvg(pc, V, ctx, fs, sel, true)); g.remove(); return gDe(pc.id); };
    let arr = null;
    svg.onpointerdown = ev => {
      const g = ev.target.closest('[data-pc]');
      if (!g) { if (V.sel) { V.sel = ''; laySvg(); layLado(); } return; }
      const pc = V.rasc.pecas.find(x => x.id === g.dataset.pc); if (!pc) return;
      let gg = g;
      if (V.sel !== pc.id) { const ant = V.rasc.pecas.find(x => x.id === V.sel); V.sel = pc.id; if (ant) trocaG(ant, false); gg = trocaG(pc, true); layLado(); }
      arr = { pc, g: gg, alca: !!ev.target.closest('[data-alca]'), p0: toM(ev), x0: pc.x, y0: pc.y, moveu: false };
      try { svg.setPointerCapture(ev.pointerId); } catch (x) { /* sem captura: o arrasto segue enquanto o ponteiro estiver na folha */ }
      ev.preventDefault();
    };
    svg.onpointermove = ev => {
      if (!arr) return;
      const pc = arr.pc;
      if (!arr.moveu) { layHist(); arr.moveu = true; }
      if (arr.alca) { const lp = toM(ev, arr.g); pc.w = Math.max(V.grade, snap(lp.x)); pc.p = Math.max(Math.min(V.grade, 0.1), snap(lp.y)); arr.g = trocaG(pc, true); return; }
      const p = toM(ev); pc.x = snap(arr.x0 + p.x - arr.p0.x); pc.y = snap(arr.y0 + p.y - arr.p0.y);
      arr.g.setAttribute('transform', layTr(pc));
    };
    const fim = () => { if (!arr) return; const m = arr.moveu; arr = null; if (m) { V.rasc.sujo = true; laySvg(); layLado(); } };
    svg.onpointerup = fim; svg.onpointercancel = fim;
    // soltar peça arrastada da paleta
    svg.ondragover = ev => ev.preventDefault();
    svg.ondrop = ev => { ev.preventDefault(); let d = null; try { d = JSON.parse(ev.dataTransfer.getData('text/plain')); } catch (x) { return; } const p = toM(ev); layIncluir(d, snap(p.x), snap(p.y)); };
  }

  /** paleta: peças e estruturas ainda não desenhadas ("Sem lugar") */
  function layPaleta() {
    const V = UI.lay, el = $('#layPal'); if (!el) return;
    let ocultos = []; try { ocultos = JSON.parse(localStorage.getItem('layOcultos') || '[]'); } catch (e) { ocultos = []; }
    const usados = {};
    layPlantas().forEach(p => { if (p.planta !== V.rasc.planta) p.pecas.forEach(q => { if (q.dep) usados[q.dep + '|' + (q.chave || '')] = p.planta; }); });
    V.rasc.pecas.forEach(q => { if (q.dep) usados[q.dep + '|' + (q.chave || '')] = V.rasc.planta; });
    const grupos = [];
    C.areas.filter(a => a.ativo).forEach(a => { const g = layGrupos(a.cod), iN = layINiv(a.cod);
      Object.keys(g).sort((x, y) => x.localeCompare(y, 'pt-BR', { numeric: true })).forEach(k => { if (!usados[a.cod + '|' + k]) grupos.push({ dep: a.cod, chave: k, n: g[k].length, piso: iN < 0, locs: g[k] }); }); });
    const vis = grupos.filter(x => !ocultos.includes(x.dep)), nOc = new Set(grupos.filter(x => ocultos.includes(x.dep)).map(x => x.dep)).size;
    const porDep = {}; vis.forEach(x => (porDep[x.dep] = porDep[x.dep] || []).push(x));
    const btPeca = t => '<button type="button" class="lay-peca" draggable="true" data-novo="' + t + '">' + esc(LAY_TIPOS[t].rot) + '</button>';
    const tiposL = Object.keys(LAY_TIPOS).filter(t => LAY_TIPOS[t].liga), tiposR = Object.keys(LAY_TIPOS).filter(t => !LAY_TIPOS[t].liga);
    el.innerHTML = '<h4>Estruturas</h4><p class="nota lay-sub">Ligar aos endereços depois de incluir.</p>' + tiposL.map(btPeca).join('') +
      '<h4 style="margin-top:14px">Referências</h4><p class="nota lay-sub">Só desenho.</p>' + tiposR.map(btPeca).join('') +
      '<h4 style="margin-top:14px">Sem lugar</h4>' +
      (Object.keys(porDep).length ? Object.keys(porDep).sort().map(d => '<div class="lay-grp"><div class="lay-grp-cab"><strong>' + esc(d) + '</strong><button type="button" class="lnk" data-ocultar="' + esc(d) + '" title="Esconder este tipo de depósito da lista">esconder</button></div>' +
        porDep[d].map(x => '<button type="button" class="lay-peca" draggable="true" data-grupo="' + esc(x.dep + '|' + x.chave) + '" title="' + esc(x.locs[0].cod + (x.n > 1 ? ' a ' + x.locs[x.n - 1].cod : '')) + '">' + esc(layNomeGrupo(x.dep, x.chave)) + ' <span class="nota">(' + x.n + (x.piso ? ' no piso' : '') + ')</span></button>').join('') + '</div>').join('')
        : '<p class="nota">Todas as estruturas já estão desenhadas.</p>') +
      (nOc ? '<button type="button" class="lnk" id="layMostrar">mostrar escondidos (' + nOc + ')</button>' : '');
    const dados = b => b.dataset.novo ? { tipo: b.dataset.novo } : (() => { const [dep, chave] = b.dataset.grupo.split('|'); return { grupo: 1, dep, chave }; })();
    $$('.lay-peca', el).forEach(b => {
      b.ondragstart = ev => ev.dataTransfer.setData('text/plain', JSON.stringify(dados(b)));
      b.onclick = () => { const P = V.rasc, n = P.pecas.length; layIncluir(dados(b), m3(Math.min(P.larg - 1, 0.5 + (n % 8) * 0.5)), m3(Math.min(P.comp - 1, 0.5 + (n % 8) * 0.5))); };
    });
    $$('[data-ocultar]', el).forEach(b => b.onclick = () => { ocultos.push(b.dataset.ocultar); localStorage.setItem('layOcultos', JSON.stringify(ocultos)); layPaleta(); });
    if ($('#layMostrar')) $('#layMostrar').onclick = () => { localStorage.removeItem('layOcultos'); layPaleta(); };
  }
  function layNovoId() { const ids = new Set(UI.lay.rasc.pecas.map(p => p.id)); let i = UI.lay.rasc.pecas.length + 1; while (ids.has('p' + i)) i++; return 'p' + i; }
  /** inclui uma peça nova (tipo da paleta) ou uma estrutura ligada (grupo "Sem lugar") */
  function layIncluir(d, x, y) {
    const V = UI.lay; layHist();
    let pc;
    if (d.grupo) {
      const ls = layGrupos(d.dep)[d.chave] || [], iN = layINiv(d.dep);
      if (iN < 0) { const lado = Math.max(1, Math.ceil(Math.sqrt(ls.length))); pc = { tipo: 'piso', w: lado, p: lado }; }
      else {
        const E = layEstrutura({ dep: d.dep, chave: d.chave }), larg = Math.max(...E.niveis.map(n => n.locs.length), 1);
        const tp = C.mapaTP[(ls.find(l => l.tipoPos) || {}).tipoPos];
        pc = { tipo: 'estante', w: m3(Math.max(0.5, larg * (tp && tp.larg > 0 ? tp.larg : 1))), p: m3(tp && tp.prof > 0 ? tp.prof : 0.5), h: 2 };
      }
      Object.assign(pc, { dep: d.dep, chave: d.chave, nome: layNomeGrupo(d.dep, d.chave) });
    } else { const T = LAY_TIPOS[d.tipo]; pc = { tipo: d.tipo, w: T.w, p: T.p, nome: '' }; if (T.h) pc.h = T.h; }
    Object.assign(pc, { id: layNovoId(), x: Math.max(0, x), y: Math.max(0, y), rot: 0 });
    V.rasc.pecas.push(pc); V.rasc.sujo = true; V.sel = pc.id;
    layPaleta(); layDesenhar(); layAtivaBotoes();
  }
  function layHist() { const V = UI.lay; V.hist.push(JSON.stringify({ pecas: V.rasc.pecas, larg: V.rasc.larg, comp: V.rasc.comp, desc: V.rasc.desc })); if (V.hist.length > 60) V.hist.shift(); layAtivaBotoes(); }
  function layDesfazer() { const V = UI.lay; if (!V.hist.length) return; Object.assign(V.rasc, JSON.parse(V.hist.pop()), { sujo: true }); if (!V.rasc.pecas.some(p => p.id === V.sel)) V.sel = ''; layPaleta(); layDesenhar(); layAtivaBotoes(); }
  function layAtivaBotoes() { const b = $('#layDesf'); if (b) b.disabled = !UI.lay.hist.length; }

  /** painel do lado: no Ver, vista frontal e detalhe do endereço; no Montar, propriedades da peça ou da sala */
  function layLado() {
    const V = UI.lay, el = $('#layLado'), P = layAtual(); if (!el || !P) return;
    const pc = P.pecas.find(x => x.id === V.sel);
    if (V.modo === 'montar') return layPropriedades(el, pc);
    const ctx = layCtx(V);
    let h = '';
    if (!pc && !V.selLoc) {
      const ligadas = P.pecas.filter(p => p.dep), locs = ligadas.reduce((a, p) => a.concat((layEstrutura(p) || { locs: [] }).locs), []);
      const com = locs.filter(l => (ctx.itens[l.cod] || []).length).length;
      h = '<h4>' + esc(P.desc || P.planta) + '</h4><div class="lay-kpis">' + [['Estruturas', ligadas.length], ['Endereços desenhados', locs.length], ['Com saldo', com], ['Vazios', locs.length - com]].map(k => '<div><span>' + k[0] + '</span><b>' + qtd(k[1]) + '</b></div>').join('') + '</div>';
      if (V.cor === 'mat' && ctx.mat) {
        const des = new Set(locs.map(l => l.cod)), onde = Object.keys(ctx.mat.locs).filter(k => ctx.mat.locs[k] > 1e-9);
        h += '<p class="nota"><strong>' + esc(ctx.mat.cod) + '</strong> está em ' + onde.length + ' endereço(s)' + (onde.some(k => !des.has(k)) ? '; fora desta planta: ' + esc(onde.filter(k => !des.has(k)).join(', ')) : '') + '.</p>';
      }
      const nl = P.pecas.filter(layNaoLigada).length;
      if (nl) h += '<p class="aviso-leitura">' + nl + (nl > 1 ? ' estruturas não ligadas' : ' estrutura não ligada') + ' a endereços (contorno laranja). Ligue em Montar.</p>';
      h += '<p class="nota">' + (V.vista === '3d' ? 'Clique numa posição para ver o endereço, ou numa estante para ver os níveis.' : 'Clique numa estante para ver os níveis, ou numa casa da área de piso para ver o endereço.') + '</p>';
    } else {
      if (pc && pc.tipo !== 'piso') {
        const E = layEstrutura(pc);
        h += '<h4>' + esc(pc.nome || LAY_TIPOS[pc.tipo].rot) + ' <span class="nota">' + esc(LAY_TIPOS[pc.tipo].rot) + '</span></h4>';
        if (!E || !E.locs.length) h += '<p class="nota">' + (pc.dep ? 'Nenhum endereço ativo em ' + esc(layNomeGrupo(pc.dep, pc.chave)) + '.' : 'Peça sem endereços ligados.') + '</p>';
        else h += '<p class="nota">' + esc(E.locs[0].cod + (E.locs.length > 1 ? ' a ' + E.locs[E.locs.length - 1].cod : '')) + ' · ' + E.niveis.length + (E.temNivel ? ' nível(is)' : ' posição(ões)') + '</p><div class="lay-frente" aria-label="Vista frontal">' +
          E.niveis.slice().reverse().map(n => '<div class="lay-niv">' + n.locs.map(l => { const i = layInfo(l, ctx), f = layCorLoc(i, V, ctx);
            const fundo = f === LAY_HACH ? 'repeating-linear-gradient(45deg,#eef2f8 0 6px,#c6cfdd 6px 9px)' : f;
            return '<button type="button" class="lay-pos' + (V.selLoc === l.cod ? ' sel' : '') + '" data-ploc="' + esc(l.cod) + '" style="background:' + fundo + ';color:' + (f === LAY_HACH ? '#1d1d1b' : corTexto(f)) + '"><b>' + esc(E.temNivel ? n.n : layPartes(l).slice(-1)[0]) + '</b> · ' + esc(layTxtLoc(i, V)) + '</button>'; }).join('') + '</div>').join('') + '</div>';
      } else if (pc) h += '<h4>' + esc(pc.nome || 'Área de piso') + '</h4>';
      if (V.selLoc) h += layDetalheEnd(V.selLoc, ctx);
      else if (pc) h += '<p class="nota">Clique num nível para ver itens, lotes e ocupação.</p>';
    }
    el.innerHTML = h;
    $$('[data-ploc]', el).forEach(b => b.onclick = () => { V.selLoc = b.dataset.ploc; laySvg(); layLado(); });
    $$('[data-kdx]', el).forEach(b => b.onclick = () => abrirKardex(C.mapa[b.dataset.kdx]));
    $$('[data-trf]', el).forEach(b => b.onclick = () => layTransferir(b.dataset.trf, V.selLoc));
  }
  /** detalhe do endereço: tipo, ocupação, bloqueios, itens e lotes, com atalhos */
  function layDetalheEnd(cod, ctx) {
    const l = C.mapaLoc[cod]; if (!l) return '';
    const i = layInfo(l, ctx), x = i.x, tp = C.mapaTP[l.tipoPos], aa = C.mapaAA ? C.mapaAA[l.aArm] : null, trf = VISIVEL.transferencia() && pode('transferir');
    const lin = (r, v) => '<div class="lay-lin"><span>' + r + '</span><b>' + v + '</b></div>';
    return '<div class="lay-end"><h4>' + esc(l.cod) + (l.desc ? ' <span class="nota">' + esc(l.desc) + '</span>' : '') + '</h4>' +
      lin('Área de armazenamento', esc(l.aArm ? l.aArm + (aa && aa.desc ? ' · ' + aa.desc : '') : '—')) +
      lin('Tipo de posição', esc(tp ? tp.cod + ' · ' + tp.desc : '—')) +
      lin('Peso', tp ? fmtMed(x ? x.peso : 0, 'kg') + ' de ' + fmtMed(tp.pesoMax, 'kg') + (x && x.pPeso != null ? ' · ' + Math.round(x.pPeso) + '%' : '') : '—') +
      lin('Volume', tp ? fmtMed(x ? x.vol : 0, 'm³') + ' de ' + fmtMed(tp.vol, 'm³') + (x && x.pVol != null ? ' · ' + Math.round(x.pVol) + '%' : '') : '—') +
      (x && x.sem ? lin('Itens sem medida', x.sem) : '') +
      lin('Bloqueio', l.blEnt || l.blSai ? '<span class="selo zerado">' + (l.blEnt && l.blSai ? 'entrada e saída' : l.blEnt ? 'entrada' : 'saída') + '</span>' + (l.motBloq ? ' ' + esc(l.motBloq) : '') : 'livre') +
      (i.itens.length ? '<table class="lay-itens"><thead><tr><th>Material</th><th class="num">Saldo</th><th></th></tr></thead><tbody>' + i.itens.sort((a, b) => a.m.cod.localeCompare(b.m.cod)).map(it => {
        const ls = ((it.m.lotesLoc || {})[cod] || []).filter(z => z.q > 1e-9 && (z.lote || z.val));
        return '<tr><td><strong>' + esc(it.m.cod) + '</strong><br><span class="nota">' + esc(it.m.desc) + '</span>' + (ls.length ? '<br><span class="nota">' + ls.map(z => esc((z.lote || 's/ lote') + (z.val ? ' · val. ' + fmtD(z.val) : '') + ': ' + qtd(z.q))).join('<br>') + '</span>' : '') + '</td>' +
          '<td class="num">' + qtd(it.q) + ' ' + esc(it.m.un) + '</td><td class="lay-acoes"><button type="button" class="btn peq" data-kdx="' + esc(it.m.cod) + '">Kardex</button>' + (trf ? '<button type="button" class="btn peq" data-trf="' + esc(it.m.cod) + '">Transferir</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table>'
        : '<p class="nota">Endereço vazio.</p>') + '</div>';
  }
  /** abre a transferência com o material e o endereço de origem já escolhidos */
  function layTransferir(cod, loc) {
    const m = C.mapa[cod]; if (!m) return;
    irPara('transferencia');
    const i = $('#iMat'); if (!i) { toast('Sem acesso para lançar transferência.', 'erro'); return; }
    i.value = m.cod + ' — ' + m.desc; i.dispatchEvent(new Event('input'));
    const s = $('#iLoc'); if (s && [...s.options].some(o => o.value === loc)) { s.value = loc; s.dispatchEvent(new Event('change')); }
    const q = $('#iQ'); if (q) q.focus();
  }

  /** Montar: propriedades da peça selecionada ou da sala */
  function layPropriedades(el, pc) {
    const V = UI.lay, R = V.rasc;
    const campo = (id, rot, val, tipo, ext) => '<div class="campo"><label for="' + id + '">' + rot + '</label><input type="' + (tipo || 'number') + '" id="' + id + '" value="' + esc(val) + '"' + (ext || '') + '></div>';
    if (!pc) {
      el.innerHTML = '<h4>Sala ' + esc(R.planta) + (R.novo ? ' <span class="nota">(nova, ainda não salva)</span>' : '') + '</h4>' +
        campo('lpDesc', 'Descrição', R.desc, 'text', ' style="text-transform:uppercase"') + campo('lpLarg', 'Largura da sala (m)', R.larg, 'number', ' step="0.1" min="1"') + campo('lpComp', 'Comprimento da sala (m)', R.comp, 'number', ' step="0.1" min="1"') +
        '<p class="nota">Clique numa peça para editar. ' + R.pecas.length + ' peça(s) no desenho.</p>';
      const at = (id, fn) => { $('#' + id).onchange = e => { layHist(); fn(e.target.value); R.sujo = true; laySvg(); }; };
      at('lpDesc', v => { R.desc = v.trim().toUpperCase(); }); at('lpLarg', v => { R.larg = Math.max(1, Math.min(500, num(v) || R.larg)); }); at('lpComp', v => { R.comp = Math.max(1, Math.min(500, num(v) || R.comp)); });
      return;
    }
    const T = LAY_TIPOS[pc.tipo], E = layEstrutura(pc);
    let lig = '';
    if (T.liga) {
      const deps = C.areas.filter(a => a.ativo && Object.keys(layGrupos(a.cod)).length);
      const grupos = pc.dep ? Object.keys(layGrupos(pc.dep)).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })) : [];
      const usados = {}; layPlantas().forEach(p => { if (p.planta !== R.planta) p.pecas.forEach(q => { if (q.dep) usados[q.dep + '|' + (q.chave || '')] = p.planta; }); });
      R.pecas.forEach(q => { if (q.dep && q.id !== pc.id) usados[q.dep + '|' + (q.chave || '')] = 'esta planta'; });
      lig = (layNaoLigada(pc) ? '<p class="aviso-leitura">' + (pc.dep ? 'Nenhum endereço ativo nesta ligação.' : 'Peça não ligada: escolha o tipo de depósito' + (pc.tipo === 'piso' ? '' : ' e a estante') + ' para mostrar os endereços.') + '</p>' : '') + '<div class="campo-titulo">Endereços ligados</div><div class="campo"><label for="lpDep">Tipo de depósito</label><select id="lpDep"><option value="">— nenhum —</option>' + deps.map(a => '<option value="' + esc(a.cod) + '"' + (a.cod === pc.dep ? ' selected' : '') + '>' + esc(a.cod + ' · ' + a.desc) + '</option>').join('') + '</select></div>' +
        (pc.dep && layINiv(pc.dep) > 0 ? '<div class="campo"><label for="lpCh">Estante</label><select id="lpCh"><option value="">Escolha…</option>' + grupos.map(k => { const u = usados[pc.dep + '|' + k];
          return '<option value="' + esc(k) + '"' + (k === pc.chave ? ' selected' : '') + (u ? ' disabled' : '') + '>' + esc(layNomeGrupo(pc.dep, k) + (u ? ' (em ' + u + ')' : '')) + '</option>'; }).join('') + '</select></div>' : '') +
        (E && E.locs.length ? '<p class="nota">' + esc(E.locs[0].cod + (E.locs.length > 1 ? ' a ' + E.locs[E.locs.length - 1].cod : '')) + ' · ' + E.niveis.length + (E.temNivel ? ' nível(is), 01 embaixo' : ' endereço(s)') + '</p>' : pc.dep ? '<p class="nota">Nenhum endereço ativo ligado.</p>' : '');
    }
    el.innerHTML = '<h4>' + esc(T.rot) + '</h4>' +
      campo('lpNome', 'Nome', pc.nome || '', 'text', ' maxlength="30" style="text-transform:uppercase"') +
      '<div class="lay-2">' + campo('lpW', 'Largura (m)', pc.w, 'number', ' step="0.05" min="0.05"') + campo('lpP', 'Profundidade (m)', pc.p, 'number', ' step="0.05" min="0.05"') + '</div>' +
      '<div class="lay-2">' + campo('lpX', 'Posição X (m)', pc.x, 'number', ' step="0.05"') + campo('lpY', 'Posição Y (m)', pc.y, 'number', ' step="0.05"') + '</div>' +
      '<div class="lay-2">' + campo('lpRot', 'Giro (°)', pc.rot || 0, 'number', ' step="15"') + (T.h ? campo('lpH', 'Altura (m)', pc.h || T.h, 'number', ' step="0.1" min="0.1"') : '') + '</div>' + lig +
      (T.liga ? '' : '<div class="campo"><label for="lpCor">Cor</label><span class="lay-cor"><input type="color" id="lpCor" value="' + esc(layCorRef(pc)) + '">' + (pc.cor ? '<button type="button" class="lnk" id="lpCorPad">voltar à cor padrão</button>' : '<span class="nota">cor padrão</span>') + '</span></div>') +
      '<div class="lay-bts"><button type="button" class="btn peq" id="lpGira">Girar 90°</button><button type="button" class="btn peq" id="lpDup">Duplicar</button><button type="button" class="btn peq perigo" id="lpExc">Tirar do desenho</button></div>';
    const at = (id, fn, todo) => { const x = $('#' + id); if (x) x.onchange = e => { layHist(); fn(e.target.value); R.sujo = true; if (todo) { layPaleta(); layDesenhar(); } else laySvg(); }; };
    at('lpNome', v => { pc.nome = v.trim().toUpperCase().slice(0, 30); });
    at('lpW', v => { pc.w = Math.max(0.05, m3(num(v)) || pc.w); }); at('lpP', v => { pc.p = Math.max(0.05, m3(num(v)) || pc.p); });
    at('lpX', v => { pc.x = m3(num(v)); }); at('lpY', v => { pc.y = m3(num(v)); });
    at('lpRot', v => { pc.rot = ((Math.round(num(v)) % 360) + 360) % 360; }); at('lpH', v => { pc.h = Math.max(0.1, m3(num(v)) || pc.h); });
    at('lpDep', v => { pc.dep = v; pc.chave = ''; if (v && layINiv(v) <= 0) { pc.chave = ''; if (!pc.nome) pc.nome = v; } }, 1);
    at('lpCh', v => { pc.chave = v; if (v && (!pc.nome || /^[A-Z0-9_]+-/.test(pc.nome))) pc.nome = layNomeGrupo(pc.dep, v); }, 1);
    if ($('#lpCor')) $('#lpCor').onchange = e => { layHist(); pc.cor = e.target.value.toLowerCase(); if (pc.cor === LAY_COR_PAD[pc.tipo]) delete pc.cor; R.sujo = true; laySvg(); layLado(); };
    if ($('#lpCorPad')) $('#lpCorPad').onclick = () => { layHist(); delete pc.cor; R.sujo = true; laySvg(); layLado(); };
    $('#lpGira').onclick = () => layGirar(pc);
    $('#lpDup').onclick = () => layDuplicar(pc);
    $('#lpExc').onclick = () => layTirar(pc);
  }
  function layGirar(pc) { layHist(); pc.rot = ((pc.rot || 0) + 90) % 360; UI.lay.rasc.sujo = true; laySvg(); layLado(); }
  function layDuplicar(pc) {
    const V = UI.lay; layHist();
    const n = Object.assign({}, pc, { id: layNovoId(), x: m3(pc.x + 0.5), y: m3(pc.y + 0.5) }); delete n.dep; delete n.chave;
    if (LAY_TIPOS[pc.tipo].liga) n.nome = '';
    V.rasc.pecas.push(n); V.rasc.sujo = true; V.sel = n.id; layPaleta(); layDesenhar();
  }
  function layTirar(pc) { const V = UI.lay; layHist(); V.rasc.pecas = V.rasc.pecas.filter(x => x !== pc); V.rasc.sujo = true; V.sel = ''; layPaleta(); layDesenhar(); }
  document.addEventListener('keydown', ev => {
    const V = UI.lay;
    if (!V || UI.aba !== 'wmsLayout' || V.modo !== 'montar' || !V.rasc || $('#modal .modal')) return;
    if (ev.target.closest && ev.target.closest('input, select, textarea')) return;
    const k = ev.key.toLowerCase();
    if ((ev.ctrlKey || ev.metaKey) && k === 'z') { ev.preventDefault(); layDesfazer(); return; }
    const pc = V.rasc.pecas.find(x => x.id === V.sel); if (!pc) return;
    const passo = V.grade * (ev.shiftKey ? 4 : 1), mv = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] }[k];
    if (mv) { ev.preventDefault(); layHist(); pc.x = m3(pc.x + mv[0] * passo); pc.y = m3(pc.y + mv[1] * passo); V.rasc.sujo = true; laySvg(); layLado(); }
    else if (k === 'delete' || k === 'backspace') { ev.preventDefault(); layTirar(pc); }
    else if (k === 'r' && !ev.ctrlKey && !ev.metaKey) { ev.preventDefault(); layGirar(pc); }
    else if ((ev.ctrlKey || ev.metaKey) && k === 'd') { ev.preventDefault(); layDuplicar(pc); }
  });

  function layLegenda() {
    const V = UI.lay, el = $('#layLeg'); if (!el) return;
    if (V.modo === 'montar') { el.innerHTML = ''; return; }
    const c = (cor, t) => '<span><i style="background:' + cor + '"></i>' + esc(t) + '</span>', ctx = layCtx(V);
    const hach = 'repeating-linear-gradient(45deg,#eef2f8 0 4px,#9aa5b8 4px 6px)';
    const L = {
      saldo: [c('#0047bb', 'Todas com saldo'), c('#7fa6e6', 'Parte com saldo'), c(LAY_VAZIO, 'Vazia')],
      ocup: [c(LAY_VAZIO, 'Vazio'), c('#b9d3f5', 'Até 50%'), c('#5b8ee0', '50 a 85%'), c('#e0a030', '85 a 100%'), c('#c00000', 'Acima de 100%'), c(hach, 'Com saldo, sem medida ou sem tipo de posição')],
      aArm: C.areasArm.filter(a => a.ativo).map(a => c(ctx.palA[a.cod], a.cod + ' · ' + a.desc)).concat([c('#9aa5b8', 'Várias'), c(LAY_VAZIO, 'Sem área')]),
      tipoPos: C.tiposPos.filter(t => t.ativo).map(t => c(ctx.palT[t.cod], t.cod + ' · ' + t.desc)).concat([c('#9aa5b8', 'Vários'), c(LAY_VAZIO, 'Sem tipo')]),
      bloq: [c('#e0a030', 'Entrada'), c('#c00000', 'Saída'), c('#7a0000', 'Entrada e saída'), c(LAY_VAZIO, 'Livre')],
      mat: [c('#e0a030', 'Tem o material'), c(LAY_VAZIO, 'Não tem')]
    }[V.cor] || [];
    el.innerHTML = L.join('') + (V.cor === 'ocup' ? '<span class="nota">Ocupação = o maior entre peso e volume. Na estante, vale o nível mais cheio.</span>' : '');
  }

  // ------ LAYOUT 3D: o mesmo desenho em canvas, sem biblioteca. Câmera em órbita; as faces são ordenadas da mais
  // longe para a mais perto (pintor). Mesmas cores, filtros e detalhe do 2D. Paredes e portas na altura da estrutura mais alta.
  function lerLS(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function gravarLS(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sem armazenamento: vale só nesta tela */ } }
  const LAY3_VISTAS = { topo: [0, 1.53], frente: [0, 0.3], canto: [-0.62, 0.62] };
  const LAY3_FOV = 0.39; // metade do ângulo de visão (rad)
  /** altura das paredes e portas: a da estrutura mais alta da planta */
  function lay3Alt(P) { const hs = P.pecas.filter(p => LAY_TIPOS[p.tipo] && LAY_TIPOS[p.tipo].h).map(p => num(p.h) || LAY_TIPOS[p.tipo].h); return hs.length ? Math.max(...hs) : 2.5; }
  function lay3Ajustar(V, P, vista) {
    const H = lay3Alt(P), R = Math.sqrt(P.larg * P.larg + P.comp * P.comp + H * H) / 2, v = LAY3_VISTAS[vista] || LAY3_VISTAS.canto;
    V.cam = { az: v[0], el: v[1], tx: P.larg / 2, ty: P.comp / 2, tz: H / 3, d: R / Math.sin(LAY3_FOV) * 1.02, planta: P.planta, ult: vista || 'canto' };
  }
  /** câmera: mundo com x = leste, y = norte (o y da planta cresce para o sul) e z = alto */
  function lay3Cam(c, W, H) {
    const ce = Math.cos(c.el), se = Math.sin(c.el), off = [c.d * ce * Math.sin(c.az), -c.d * ce * Math.cos(c.az), c.d * se];
    const C = [c.tx + off[0], -c.ty + off[1], c.tz + off[2]], f = [-off[0] / c.d, -off[1] / c.d, -off[2] / c.d];
    const rl = Math.hypot(f[0], f[1]) || 1, r = [f[1] / rl, -f[0] / rl, 0];
    const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
    return { C, f, r, u, foc: Math.min(W, H) / 2 / Math.tan(LAY3_FOV), cx: W / 2, cy: H / 2 };
  }
  /** ponto da planta (x, y em metros, z altura) → tela [x, y, profundidade]; null atrás da câmera */
  function lay3Proj(K, x, y, z) {
    const v0 = x - K.C[0], v1 = -y - K.C[1], v2 = z - K.C[2], zc = v0 * K.f[0] + v1 * K.f[1] + v2 * K.f[2];
    if (zc < 0.05) return null;
    return [K.cx + K.foc * (v0 * K.r[0] + v1 * K.r[1]) / zc, K.cy - K.foc * (v0 * K.u[0] + v1 * K.u[1] + v2 * K.u[2]) / zc, zc];
  }
  /** coordenadas locais da peça (u ao longo da largura, v da profundidade) → planta, com o mesmo giro do 2D */
  function lay3Tr(pc) {
    const a = (pc.rot || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), cx = pc.w / 2, cy = pc.p / 2;
    return (u, v) => [pc.x + cx + (u - cx) * c - (v - cy) * s, pc.y + cy + (u - cx) * s + (v - cy) * c];
  }
  function lay3Sombra(hex, k) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return hex;
    const v = parseInt(m[1], 16), f = x => Math.max(0, Math.min(255, Math.round(x * k)));
    return 'rgb(' + f(v >> 16) + ',' + f((v >> 8) & 255) + ',' + f(v & 255) + ')';
  }
  /** monta as peças em caixas e planos (só muda quando muda o desenho, a cor ou o filtro) */
  function lay3Cena(P, V) {
    const ctx = layCtx(V), H = lay3Alt(P), prims = [], rot = [], IN = '#1d1d1b', APG = '#c3cbd8';
    const caixa = (m, u0, v0, u1, v1, z0, z1, o) => prims.push(Object.assign({ t: 'cx', q: [m(u0, v0), m(u1, v0), m(u1, v1), m(u0, v1)], z0, z1 }, o));
    const plano = (m, u0, v0, u1, v1, z, o) => prims.push(Object.assign({ t: 'pl', q: [m(u0, v0), m(u1, v0), m(u1, v1), m(u0, v1)], z0: z, z1: z, chao: 1 }, o));
    plano((u, v) => [u, v], 0, 0, P.larg, P.comp, 0, { f: '#f4f6fa', st: IN, sw: 2, grade: 1 });
    P.pecas.forEach(pc => {
      const T = LAY_TIPOS[pc.tipo]; if (!T) return;
      const m = lay3Tr(pc), w = pc.w, p = pc.p, apg = layApagada(pc, V), selPc = V.sel === pc.id && !V.selLoc;
      const cor = f => apg ? APG : f, alf = a => apg ? Math.min(a, 0.18) : a, pick = { pc: pc.id };
      if (pc.tipo === 'corredor') { plano(m, 0, 0, w, p, 0.004, { f: layCorRef(pc), a: 0.95, st: '#9aa5b8', sw: 1, dash: 1 }); return; }
      if (pc.tipo === 'parede' || pc.tipo === 'porta') { caixa(m, 0, 0, w, p, 0, H, { f: layCorRef(pc), a: pc.tipo === 'parede' ? 0.32 : 0.5, sw: 0.6 }); return; }
      if (pc.tipo === 'piso') {
        const E = layEstrutura(pc), n = E ? E.locs.length : 0;
        plano(m, 0, 0, w, p, 0.006, { f: '#fbfcfe', st: layNaoLigada(pc) ? '#e0a030' : '#626261', sw: layNaoLigada(pc) ? 2.5 : 1, dash: 1, pick });
        if (n) {
          const cols = Math.max(1, Math.min(n, Math.round(Math.sqrt(n * w / p)))), rows = Math.ceil(n / cols), cw = w / cols, ch = p / rows, pd = Math.min(cw, ch) * 0.06;
          E.locs.forEach((l, k) => { const i = layInfo(l, ctx), f = layCorLoc(i, V, ctx), vaz = f === LAY_VAZIO, cx = (k % cols) * cw, cy = Math.floor(k / cols) * ch;
            caixa(m, cx + pd, cy + pd, cx + cw - pd, cy + ch - pd, 0.006, vaz ? 0.04 : 0.28, { f: cor(f), a: alf(vaz ? 0.5 : 1), pick: { pc: pc.id, loc: l.cod }, sel: V.selLoc === l.cod }); });
        }
        if (!apg) rot.push({ p: m(w / 2, p / 2), z: n ? 0.45 : 0.1, t: (pc.nome || 'Área de piso') + (layNaoLigada(pc) ? ' · não ligada' : ''), av: layNaoLigada(pc) });
        return;
      }
      // estante e porta-palete: postes nos cantos, tábua (ou viga) em cada nível e as posições em cima
      const Hs = num(pc.h) || T.h, E = layEstrutura(pc), corE = pc.tipo === 'portapalete' ? '#e0a030' : '#3a5dae';
      const po = Math.max(0.02, Math.min(0.07, w / 12, p / 5)), estr = { f: cor(corE), a: alf(1), pick, sel: selPc };
      [[0, 0], [w - po, 0], [0, p - po], [w - po, p - po]].forEach(([u, v]) => caixa(m, u, v, u + po, v + po, 0, Hs, estr));
      if (!E || !E.locs.length) {
        caixa(m, po, po, w - po, p - po, 0, Hs, { f: '#9aa5b8', a: alf(0.22), st: '#e0a030', sw: 2, pick, sel: selPc });
        if (!apg) rot.push({ p: m(w / 2, p / 2), z: Hs + 0.15, t: (pc.nome || T.rot) + ' · não ligada', av: 1 });
        return;
      }
      const N = E.niveis.length, nh = Hs / N, tb = Math.min(0.045, nh * 0.12);
      E.niveis.forEach((nv, k) => {
        const z0 = k * nh, n = nv.locs.length, cw = (w - 2 * po) / n, g = Math.min(0.03, cw * 0.08);
        caixa(m, 0, 0, w, p, z0, z0 + tb, estr);
        nv.locs.forEach((l, j) => { const i = layInfo(l, ctx), f = layCorLoc(i, V, ctx), vaz = f === LAY_VAZIO;
          caixa(m, po + j * cw + g, g, po + (j + 1) * cw - g, p - g, z0 + tb, z0 + tb + (nh - tb) * 0.78, { f: cor(f), a: alf(vaz ? 0.3 : 1), pick: { pc: pc.id, loc: l.cod }, sel: V.selLoc === l.cod }); });
      });
      caixa(m, 0, 0, w, p, Hs - tb, Hs, estr);
      if (!apg) rot.push({ p: m(w / 2, p / 2), z: Hs + 0.15, t: pc.nome || T.rot });
    });
    return { prims, rot, H, ctx };
  }
  let lay3Quadro = 0;
  function lay3Pedir() { if (!lay3Quadro) lay3Quadro = requestAnimationFrame(() => { lay3Quadro = 0; lay3Render(); }); }
  /** projeta, corta as faces de costas, ordena e pinta */
  function lay3Render() {
    const V = UI.lay, cv = $('#layCv'); if (!V || !cv || !V.g3 || !V.cam) return;
    const W = cv.clientWidth, Hh = cv.clientHeight, dpr = window.devicePixelRatio || 1, g = cv.getContext('2d');
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(Hh * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(Hh * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, Hh);
    const K = lay3Cam(V.cam, W, Hh), chao = [], faces = [];
    if (!cv._h) { const t = document.createElement('canvas'); t.width = t.height = 8; const x = t.getContext('2d'); x.fillStyle = '#eef2f8'; x.fillRect(0, 0, 8, 8); x.strokeStyle = '#9aa5b8'; x.lineWidth = 2; x.beginPath(); x.moveTo(-2, 10); x.lineTo(10, -2); x.moveTo(6, 10); x.lineTo(10, 6); x.moveTo(-2, 2); x.lineTo(2, -2); x.stroke(); cv._h = g.createPattern(t, 'repeat'); }
    const face = (pr, pts3, k, lista) => {
      const ps = []; let zs = 0;
      for (const q of pts3) { const s = lay3Proj(K, q[0], q[1], q[2]); if (!s) return; ps.push(s); zs += s[2]; }
      lista.push({ ps, z: zs / ps.length, pr, k });
    };
    V.g3.prims.forEach(pr => {
      const q = pr.q;
      if (pr.t === 'pl') { face(pr, q.map(a => [a[0], a[1], pr.z0]), 1, pr.chao ? chao : faces); return; }
      const cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2;
      if (K.C[2] > pr.z1) face(pr, q.map(a => [a[0], a[1], pr.z1]), 1, faces);
      for (let i = 0; i < 4; i++) {
        const a = q[i], b = q[(i + 1) % 4], mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        let nx = b[1] - a[1], ny = -(b[0] - a[0]); if (nx * (mx - cx) + ny * (my - cy) < 0) { nx = -nx; ny = -ny; }
        const nl = Math.hypot(nx, ny) || 1, wx = nx / nl, wy = -ny / nl; // normal no mundo (y para o norte)
        if (wx * (K.C[0] - mx) + wy * (K.C[1] + my) + 0 <= 0) continue;
        face(pr, [[a[0], a[1], pr.z0], [b[0], b[1], pr.z0], [b[0], b[1], pr.z1], [a[0], a[1], pr.z1]], 0.74 + 0.16 * (wx * 0.55 + wy * 0.83), faces);
      }
    });
    faces.sort((a, b) => b.z - a.z);
    const caminho = ps => { g.beginPath(); g.moveTo(ps[0][0], ps[0][1]); for (let i = 1; i < ps.length; i++) g.lineTo(ps[i][0], ps[i][1]); g.closePath(); };
    const pinta = F => {
      const pr = F.pr; caminho(F.ps);
      g.globalAlpha = pr.a == null ? 1 : pr.a;
      g.fillStyle = pr.f === LAY_HACH ? cv._h : lay3Sombra(pr.f, F.k); g.fill();
      g.globalAlpha = Math.max(0.35, g.globalAlpha);
      g.setLineDash(pr.dash ? [6, 4] : []); g.lineWidth = pr.sw || 0.6; g.strokeStyle = pr.st || 'rgba(0,0,0,.28)'; g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
    };
    chao.forEach(F => {
      pinta(F);
      if (F.pr.grade) { // quadrícula de 1 m no piso da sala
        const P = layAtual(); g.strokeStyle = '#d9e1ee'; g.lineWidth = 0.7; g.beginPath();
        const ln = (x1, y1, x2, y2) => { const a = lay3Proj(K, x1, y1, 0), b = lay3Proj(K, x2, y2, 0); if (a && b) { g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); } };
        for (let x = 1; x < P.larg; x++) ln(x, 0, x, P.comp);
        for (let y = 1; y < P.comp; y++) ln(0, y, P.larg, y);
        g.stroke();
      }
    });
    faces.forEach(pinta);
    // contorno da seleção por cima de tudo
    faces.concat(chao).filter(F => F.pr.sel).forEach(F => { caminho(F.ps); g.lineWidth = 2.5; g.strokeStyle = '#1d1d1b'; g.stroke(); });
    // rótulos das estruturas
    g.font = '600 11px ' + getComputedStyle(document.body).fontFamily; g.textAlign = 'center'; g.textBaseline = 'middle';
    V.g3.rot.forEach(r => {
      const s = lay3Proj(K, r.p[0], r.p[1], r.z); if (!s || s[0] < -50 || s[0] > W + 50 || s[1] < -20 || s[1] > Hh + 20) return;
      const tw = g.measureText(r.t).width + 10;
      g.fillStyle = '#fff'; g.fillRect(s[0] - tw / 2, s[1] - 8, tw, 16); g.lineWidth = 1; g.strokeStyle = r.av ? '#e0a030' : '#0047bb'; g.strokeRect(s[0] - tw / 2 + 0.5, s[1] - 7.5, tw - 1, 15);
      g.fillStyle = r.av ? '#7a4b00' : '#0047bb'; g.fillText(r.t, s[0], s[1] + 0.5);
    });
    V.f3 = chao.concat(faces); // ordem de pintura: a última é a da frente
  }
  /** o que está debaixo do ponteiro (a face da frente que tem posição ou estrutura) */
  function lay3Pick(x, y) {
    const F = UI.lay.f3 || [];
    for (let i = F.length - 1; i >= 0; i--) {
      const pr = F[i].pr; if (!pr.pick) continue;
      const ps = F[i].ps; let d = false;
      for (let a = 0, b = ps.length - 1; a < ps.length; b = a++) if ((ps[a][1] > y) !== (ps[b][1] > y) && x < (ps[b][0] - ps[a][0]) * (y - ps[a][1]) / (ps[b][1] - ps[a][1]) + ps[a][0]) d = !d;
      if (d) return pr.pick;
    }
    return null;
  }
  /** desenha a vista 3D na folha (refaz a cena e mantém a câmera se a planta é a mesma) */
  function lay3d() {
    const V = UI.lay, P = layAtual(), F = $('#layFolha'); if (!P || !F) return;
    if (!V.cam || V.cam.planta !== P.planta) lay3Ajustar(V, P, 'canto');
    let cv = $('#layCv');
    if (!cv) {
      F.innerHTML = '<canvas id="layCv" class="lay-cv" tabindex="0"></canvas>';
      cv = $('#layCv'); ligar3d(cv);
    }
    cv.style.height = Math.max(360, window.innerHeight - 260) + 'px';
    V.g3 = lay3Cena(P, V);
    const ligadas = P.pecas.filter(p => p.dep).length;
    cv.setAttribute('role', 'img');
    cv.setAttribute('aria-label', 'Planta ' + P.planta + ' em 3D, ' + P.pecas.length + ' peças, ' + ligadas + ' estruturas ligadas. Setas giram, + e − aproximam; o detalhe fica no painel ao lado.');
    lay3Render();
  }
  function ligar3d(cv) {
    const V = UI.lay, pts = new Map(); let ini = null, moveu = false;
    const xy = ev => { const r = cv.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    const mover = (dx, dy) => { // arrasta a cena junto com o ponteiro, sobre o piso
      const c = V.cam, K = lay3Cam(c, cv.clientWidth, cv.clientHeight), s = c.d / K.foc, fl = Math.hypot(K.f[0], K.f[1]) || 1;
      const wx = -K.r[0] * dx + (K.f[0] / fl) * dy, wy = -K.r[1] * dx + (K.f[1] / fl) * dy;
      c.tx += wx * s; c.ty -= wy * s; lay3Pedir();
    };
    cv.onpointerdown = ev => {
      try { cv.setPointerCapture(ev.pointerId); } catch (e) { /* segue sem captura */ }
      pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (pts.size === 1) { ini = { x: ev.clientX, y: ev.clientY, b: ev.button, sh: ev.shiftKey }; moveu = false; }
      cv.classList.add('arrasto'); try { cv.focus({ preventScroll: true, focusVisible: false }); } catch (e) { /* sem foco */ } ev.preventDefault();
    };
    cv.onpointermove = ev => {
      if (!pts.has(ev.pointerId)) { const k = lay3Pick(...xy(ev)); cv.style.cursor = k ? 'pointer' : ''; cv.title = k ? (k.loc || ((layAtual().pecas.find(p => p.id === k.pc) || {}).nome || '')) : ''; return; }
      const a = pts.get(ev.pointerId), dx = ev.clientX - a.x, dy = ev.clientY - a.y, c = V.cam;
      if (Math.abs(ev.clientX - ini.x) + Math.abs(ev.clientY - ini.y) > 4) moveu = true;
      if (pts.size >= 2) {
        const o = [...pts.entries()].find(e => e[0] !== ev.pointerId)[1];
        const d0 = Math.hypot(a.x - o.x, a.y - o.y), d1 = Math.hypot(ev.clientX - o.x, ev.clientY - o.y);
        if (d0 > 10 && d1 > 10) c.d = Math.max(0.8, Math.min(400, c.d * d0 / d1));
        mover(dx / 2, dy / 2);
      } else if (ini.b === 2 || ini.b === 1 || ini.sh) mover(dx, dy);
      else { c.az -= dx * 0.008; c.el = Math.max(0.08, Math.min(1.53, c.el + dy * 0.008)); lay3Pedir(); }
      a.x = ev.clientX; a.y = ev.clientY;
    };
    const fim = ev => {
      if (!pts.has(ev.pointerId)) return;
      pts.delete(ev.pointerId);
      if (pts.size) return;
      cv.classList.remove('arrasto');
      if (!moveu && ini && ini.b === 0 && ev.type === 'pointerup') {
        const k = lay3Pick(...xy(ev));
        if (k) { V.sel = k.pc; V.selLoc = k.loc || ''; } else { V.sel = ''; V.selLoc = ''; }
        lay3d(); layLado();
      }
    };
    cv.onpointerup = fim; cv.onpointercancel = fim;
    cv.oncontextmenu = ev => ev.preventDefault();
    cv.onwheel = ev => { ev.preventDefault(); V.cam.d = Math.max(0.8, Math.min(400, V.cam.d * Math.pow(1.0015, ev.deltaY))); lay3Pedir(); };
    cv.onkeydown = ev => {
      const c = V.cam, k = ev.key;
      if (k === 'ArrowLeft' || k === 'ArrowRight') c.az += (k === 'ArrowLeft' ? 0.12 : -0.12);
      else if (k === 'ArrowUp' || k === 'ArrowDown') c.el = Math.max(0.08, Math.min(1.53, c.el + (k === 'ArrowUp' ? 0.08 : -0.08)));
      else if (k === '+' || k === '=') c.d = Math.max(0.8, c.d * 0.85);
      else if (k === '-') c.d = Math.min(400, c.d / 0.85);
      else return;
      ev.preventDefault(); lay3Pedir();
    };
  }
  window.addEventListener('resize', () => { if (UI.aba === 'wmsLayout' && $('#layCv')) lay3Pedir(); });

  function layNovaPlanta() {
    abrirModal('Nova planta', '<div class="form-grade">' +
      '<div class="campo"><label for="npCod">Código <span class="obr">*</span></label><input type="text" id="npCod" maxlength="12" style="text-transform:uppercase" placeholder="ALMOX"></div>' +
      '<div class="campo largo"><label for="npDesc">Descrição <span class="obr">*</span></label><input type="text" id="npDesc" style="text-transform:uppercase" placeholder="ALMOXARIFADO PRINCIPAL"></div>' +
      '<div class="campo"><label for="npL">Largura da sala (m) <span class="obr">*</span></label><input type="number" id="npL" step="0.1" min="1"></div>' +
      '<div class="campo"><label for="npC">Comprimento da sala (m) <span class="obr">*</span></label><input type="number" id="npC" step="0.1" min="1"></div></div>' +
      '<p class="nota">Uma planta por local físico; pode juntar vários tipos de depósito. Só é gravada quando você clicar em Salvar.</p><p class="msg erro oculto" id="npErr" aria-live="polite"></p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="npCanc">Cancelar</button><button class="btn prim" type="button" id="npOk">Começar o desenho</button></div>', 'peq');
    $('#npCanc').onclick = fecharModal;
    $('#npOk').onclick = () => {
      const cod = $('#npCod').value.trim().toUpperCase(), desc = $('#npDesc').value.trim().toUpperCase(), l = num($('#npL').value), c = num($('#npC').value);
      const err = !/^[A-Z0-9_]{2,12}$/.test(cod) ? 'Código: de 2 a 12 letras, números ou _.' : layPlantas().some(p => p.planta === cod) ? 'Já existe a planta ' + cod + '.' : !desc ? 'Informe a descrição.' : !(l >= 1 && l <= 500 && c >= 1 && c <= 500) ? 'Largura e comprimento entre 1 e 500 m.' : '';
      if (err) { $('#npErr').textContent = err; $('#npErr').classList.remove('oculto'); return; }
      fecharModal();
      const V = UI.lay; V.rasc = { planta: cod, desc, larg: l, comp: c, pecas: [], versao: 0, novo: true, sujo: true }; V.hist = []; V.modo = 'montar'; V.planta = cod; V.sel = ''; V.zoom = 1;
      renderLayout();
    };
  }
  async function laySalvar(e) {
    const V = UI.lay, R = V.rasc, b = e.target;
    b.disabled = true;
    const r = await enviar('salvarLayout', { planta: R.planta, descricao: R.desc, largura: R.larg, comprimento: R.comp, versao: R.versao, novo: !!R.novo,
      pecas: R.pecas.map(p => { const o = { id: p.id, tipo: p.tipo, x: p.x, y: p.y, w: p.w, p: p.p, rot: p.rot || 0, nome: p.nome || '' }; if (p.h) o.h = p.h; if (p.cor) o.cor = p.cor; if (p.dep) { o.dep = p.dep; o.chave = p.chave || ''; } return o; }) });
    b.disabled = false;
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    const nl = R.pecas.filter(layNaoLigada).length;
    toast('Planta ' + R.planta + ' salva.' + (nl ? ' ' + nl + (nl > 1 ? ' estruturas sem' : ' estrutura sem') + ' endereços ligados.' : ''), nl ? 'aviso' : 'ok');
    V.planta = R.planta; V.rasc = null; V.modo = 'ver'; V.hist = [];
    await recarregar();
  }
  function layExportar() {
    const P = layAtual(); if (!P) return;
    const txt = JSON.stringify({ formato: 'wms-tpc-layout', versao: 1, planta: P.planta, descricao: P.desc, largura: P.larg, comprimento: P.comp, pecas: P.pecas }, null, 1);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: 'application/json' })); a.download = 'layout-' + P.planta + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function layImportar(e) {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    let d; try { d = JSON.parse(await f.text()); } catch (x) { toast('Arquivo inválido: não é um layout exportado pelo WMS.', 'erro'); return; }
    if (!d || d.formato !== 'wms-tpc-layout' || !Array.isArray(d.pecas)) { toast('Arquivo inválido: não é um layout exportado pelo WMS.', 'erro'); return; }
    const ex = layPlantas().find(p => p.planta === String(d.planta || '').toUpperCase());
    if (!confirmar(ex ? 'Substituir o desenho da planta ' + ex.planta + ' pelo do arquivo (' + d.pecas.length + ' peças)?' : 'Criar a planta ' + d.planta + ' com ' + d.pecas.length + ' peças?')) return;
    const r = await enviar('salvarLayout', { planta: d.planta, descricao: d.descricao, largura: d.largura, comprimento: d.comprimento, pecas: d.pecas, versao: ex ? ex.versao : 0, novo: !ex });
    if (!r.ok) { toast(r.erro, 'erro'); return; }
    toast('Planta ' + r.planta + ' importada.'); UI.lay.planta = r.planta; await recarregar();
  }

  // ------------------------------------------------------------------ ADMINISTRAÇÃO

  // ------------------------------------------------------------------ PERFIS DE ACESSO
  const NIVEIS = ['Sem acesso', 'Leitura', 'Gravação'];
  function perfilEmEdicao() {
    const P = UI.perf || (UI.perf = {});
    if (P.novo) return P.novo;
    const lista = C.perfis;
    if (!lista.some(p => p.perfil === P.sel)) P.sel = (lista.find(p => !p.fixo) || lista[0] || {}).perfil;
    return lista.find(p => p.perfil === P.sel) || null;
  }
  function htmlPerfis() {
    const cat = C.catalogo, E = perfilEmEdicao(), ed = gravaMod('usuarios') && E && !E.fixo, P = UI.perf;
    if (!cat.modulos.length) return '<p class="nota">Atualize o Code.gs (versão com perfis configuráveis) para usar esta tela.</p>';
    const lista = '<div class="perf-lista">' + C.perfis.map(p => '<button type="button" data-perf="' + esc(p.perfil) + '" class="' + (!P.novo && E && p.perfil === E.perfil ? 'ativa' : '') + '">' +
      '<strong>' + esc(p.perfil) + '</strong><span class="nota">' + (p.fixo ? 'fixo · ' : '') + p.usuarios + ' usuário(s)</span></button>').join('') +
      (gravaMod('usuarios') ? '<button type="button" class="novo" id="pfNovo">+ Novo perfil</button>' : '') + '</div>';
    if (!E) return '<div class="perf-grade">' + lista + '<div class="painel"><p class="nota">Nenhum perfil.</p></div></div>';
    const dis = ed ? '' : ' disabled';
    let grupo = '';
    const linhas = cat.modulos.map(m => {
      const n = E.modulos[m.chave] || 0, cab = m.grupo !== grupo ? '<tr class="perf-g"><td colspan="2">' + esc(grupo = m.grupo) + '</td></tr>' : '';
      return cab + '<tr><td>' + esc(m.nome) + '</td><td><div class="perf-seg">' + [0, 1, 2].map(k => {
        const ok = k === 0 || m.niveis.includes(k === 1 ? 'L' : 'G');
        return '<label class="n' + k + (n === k ? ' on' : '') + (ok ? '' : ' na') + '"><input type="radio" name="pm_' + m.chave + '" value="' + k + '"' + (n === k ? ' checked' : '') + (ok ? dis : ' disabled') + '>' + NIVEIS[k] + '</label>';
      }).join('') + '</div></td></tr>';
    }).join('');
    const esp = cat.especiais.map(e => '<label class="check"><input type="checkbox" data-pesp="' + e.chave + '"' + (E.especiais.includes(e.chave) ? ' checked' : '') + dis + '> ' + esc(e.nome) + '</label>').join('');
    return '<p class="nota">Cada perfil define, tela por tela, se o usuário não vê, só consulta (Leitura) ou também registra (Gravação). O site e o servidor obedecem a estas regras. O Administrador é fixo e tem tudo.</p>' +
      '<div class="perf-grade">' + lista + '<div class="painel">' +
      '<div class="form-grade"><div class="campo"><label>Nome do perfil <span class="obr">*</span></label><input type="text" id="pfNome" maxlength="40" value="' + esc(E.perfil) + '"' + dis + '></div>' +
      '<div class="campo largo"><label>Descrição</label><input type="text" id="pfDesc" value="' + esc(E.descricao || '') + '"' + dis + '></div></div>' +
      (E.fixo ? '<p class="aviso-leitura">Administrador: acesso total, fixo (não pode ser alterado nem excluído).</p>' : !gravaMod('usuarios') ? '<p class="aviso-leitura">Seu perfil tem só leitura em Usuários e perfis.</p>' : '') +
      (ed ? '<div class="linha-acoes" style="margin:10px 0 0"><span class="nota">Atalhos:</span><span><button class="btn peq" type="button" data-pftodos="1">Tudo leitura</button> <button class="btn peq" type="button" data-pftodos="2">Tudo gravação</button> <button class="btn peq" type="button" data-pftodos="0">Limpar</button></span></div>' : '') +
      '<div class="tab-wrap" style="margin-top:8px"><table class="perf-tab"><thead><tr><th class="sem-ordem">Módulo (tela)</th><th class="sem-ordem">Acesso</th></tr></thead><tbody>' + linhas + '</tbody></table></div>' +
      '<h3 style="margin-top:16px">Permissões especiais</h3><div class="perf-esp">' + esp + '</div>' +
      (ed ? '<div class="perf-rodape">' + (!P.novo ? '<button class="btn perigo" type="button" id="pfExcluir">Excluir perfil</button><button class="btn" type="button" id="pfDuplicar">Duplicar</button>' : '<button class="btn" type="button" id="pfCancelar">Cancelar</button>') +
        '<button class="btn prim" type="button" id="pfSalvar">' + (P.novo ? 'Criar perfil' : 'Salvar perfil') + '</button></div>' :
        (gravaMod('usuarios') && E.fixo ? '<div class="perf-rodape"><button class="btn" type="button" id="pfDuplicar">Duplicar como novo perfil</button></div>' : '')) +
      '</div></div>';
  }
  function lerPerfilTela() {
    const mods = {};
    C.catalogo.modulos.forEach(m => { const r = $('input[name="pm_' + m.chave + '"]:checked'); mods[m.chave] = r ? +r.value : 0; });
    return { perfil: $('#pfNome').value.trim(), descricao: $('#pfDesc').value.trim(), modulos: mods, especiais: $$('[data-pesp]').filter(x => x.checked).map(x => x.dataset.pesp) };
  }
  function ligarPerfis(el) {
    const P = UI.perf;
    $$('[data-perf]', el).forEach(b => b.onclick = () => { P.novo = null; P.sel = b.dataset.perf; renderAdmin(); });
    $$('.perf-seg input', el).forEach(i => i.onchange = () => { $$('label', i.closest('.perf-seg')).forEach(l => l.classList.toggle('on', l.contains(i))); });
    $$('[data-pftodos]', el).forEach(b => b.onclick = () => {
      const n = +b.dataset.pftodos;
      C.catalogo.modulos.forEach(m => { const alvo = n === 0 ? 0 : m.niveis.includes(n === 1 ? 'L' : 'G') ? n : (n === 1 ? 0 : 1); const r = $('input[name="pm_' + m.chave + '"][value="' + alvo + '"]'); if (r) { r.checked = true; r.onchange(); } });
    });
    const novo = base => { P.novo = { perfil: base ? base.perfil + ' (cópia)' : '', descricao: base ? base.descricao : '', modulos: Object.assign({}, base ? base.modulos : {}), especiais: (base ? base.especiais : []).slice(), usuarios: 0 }; renderAdmin(); $('#pfNome').focus(); };
    if ($('#pfNovo')) $('#pfNovo').onclick = () => novo(null);
    if ($('#pfDuplicar')) $('#pfDuplicar').onclick = () => { const atual = perfilEmEdicao(); novo(atual.fixo ? atual : Object.assign({}, atual, lerPerfilTela(), { perfil: atual.perfil })); };
    if ($('#pfCancelar')) $('#pfCancelar').onclick = () => { P.novo = null; renderAdmin(); };
    if ($('#pfExcluir')) $('#pfExcluir').onclick = async e => {
      const E = perfilEmEdicao();
      if (E.usuarios) { toast('O perfil ' + E.perfil + ' tem ' + E.usuarios + ' usuário(s). Troque o perfil deles em Usuários antes de excluir.', 'erro'); return; }
      if (!confirmar('Excluir o perfil ' + E.perfil + '?')) return;
      if (await gravar('excluirPerfil', { perfil: E.perfil }, e.target, 'Perfil ' + E.perfil + ' excluído.')) { P.sel = null; renderAdmin(); }
    };
    if ($('#pfSalvar')) $('#pfSalvar').onclick = async e => {
      const d = lerPerfilTela(), orig = P.novo ? '' : perfilEmEdicao().perfil;
      if (!d.perfil) { toast('Informe o nome do perfil.', 'erro'); return; }
      if (!Object.values(d.modulos).some(n => n > 0)) { toast('Marque pelo menos um módulo com Leitura ou Gravação.', 'erro'); return; }
      d.original = orig;
      const afetados = orig ? (perfilEmEdicao().usuarios || 0) : 0;
      const r = await gravar('salvarPerfil', d, e.target, (P.novo ? 'Perfil ' + d.perfil + ' criado.' : 'Perfil ' + d.perfil + ' salvo.') + (afetados ? ' Vale para ' + afetados + ' usuário(s) no próximo acesso ou ao atualizar.' : ''));
      if (r) { P.novo = null; P.sel = d.perfil; renderAdmin(); }
    };
  }
  function renderAdmin() {
    const el = $('#aba-administracao');
    const subs = [['usuarios', 'Usuários', 'usuarios'], ['perfis', 'Perfis de acesso', 'usuarios'], ['alertas', 'Alertas por e-mail', 'alertas'], ['config', 'Configurações', 'config'], ['etiquetas', 'Tamanhos de etiqueta', 'config'], ['importar', 'Importação de lançamentos', 'importacao']]
      .filter(x => verMod(x[2]));
    if (!subs.length) { el.innerHTML = '<p class="nota">Sem acesso.</p>'; return; }
    if (!subs.some(x => x[0] === UI.adm)) UI.adm = subs[0][0];
    const E = UI.edit && UI.edit.tipo === 'adm-' + UI.adm ? UI.edit.reg : null;
    let corpo = '', t = null;

    if (UI.adm === 'usuarios') {
      t = tabela('admUs', [
        { t: 'Usuário', k: r => r.usuario, h: r => '<strong>' + esc(r.usuario) + '</strong>' },
        { t: 'Nome', k: r => r.nome, h: r => esc(r.nome) },
        { t: 'E-mail', k: r => r.email, h: r => esc(r.email) },
        { t: 'Perfil', k: r => r.perfil, h: r => esc(r.perfil) },
        { t: 'Situação', k: r => r.ativo, h: r => r.ativo ? (r.trocarSenha ? '<span class="selo repor">Senha provisória</span>' : '<span class="selo ok">Ativo</span>') : seloSit('Inativo') },
        { t: 'Último acesso', k: r => r.ultimoAcesso, h: r => r.ultimoAcesso ? fmtD(r.ultimoAcesso) + ' ' + String(r.ultimoAcesso).slice(11, 16) : '<span class="nota">nunca</span>' }
      ], C.usuarios, { ordem: { c: 1, d: 1 }, clique: r => { UI.edit = { tipo: 'adm-usuarios', reg: r }; renderAdmin(); } });
      const perfis = C.perfis.map(p => p.perfil);
      corpo = '<div class="painel"><h3>' + (E ? 'Editar usuário ' + esc(E.usuario) : 'Novo usuário') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Login <span class="obr">*</span></label><input type="text" id="uLogin" value="' + esc(E ? E.usuario : '') + '"' + (E ? ' readonly' : '') + ' placeholder="ex.: joao.silva" autocapitalize="none"></div>' +
        '<div class="campo"><label>Nome <span class="obr">*</span></label><input type="text" id="uNome" value="' + esc(E ? E.nome : '') + '"></div>' +
        '<div class="campo"><label>E-mail</label><input type="text" id="uEmail" value="' + esc(E ? E.email : '') + '"></div>' +
        '<div class="campo"><label>Perfil <span class="obr">*</span></label><select id="uPerfil">' + perfis.map(p => '<option' + (E && E.perfil === p ? ' selected' : (!E && p === 'Consulta' ? ' selected' : '')) + '>' + esc(p) + '</option>').join('') + '</select></div>' +
        (E ? '<label class="check"><input type="checkbox" id="uAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>'
          : '<div class="campo"><label>Senha provisória <span class="obr">*</span></label><input type="text" id="uSenha" placeholder="mín. 6 caracteres" autocomplete="off"></div>') +
        '</div><p class="nota">' + (E ? 'Para bloquear o acesso, desmarque Ativo. O histórico do usuário é mantido.' : 'O usuário entra com a senha provisória e cria a própria senha no primeiro acesso.') + '</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="aNovo">Cancelar edição</button><button class="btn" type="button" id="uReset">Redefinir senha</button>' : '') +
        '<button class="btn prim" type="button" id="aSalvar">' + (E ? 'Salvar alterações' : 'Cadastrar usuário') + '</button></div></div>';
      corpo += '<p class="nota" style="margin-top:10px">O que cada perfil acessa: Admin. → Perfis de acesso.</p>';
    }

    if (UI.adm === 'perfis') corpo = htmlPerfis();

    if (UI.adm === 'alertas') {
      t = tabela('admAl', [
        { t: 'Nome', k: r => r.nome, h: r => esc(r.nome) },
        { t: 'E-mail', k: r => r.email, h: r => esc(r.email) },
        { t: 'Alerta imediato', k: r => r.imediato, h: r => r.imediato ? '<span class="selo ok">Sim</span>' : '<span class="nota">Não</span>' },
        { t: 'Resumo diário (7h)', k: r => r.resumo, h: r => r.resumo ? '<span class="selo ok">Sim</span>' : '<span class="nota">Não</span>' },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') },
        { t: '', h: r => '<button class="btn peq perigo" type="button" data-rmdest="' + esc(r.email) + '">Remover</button>' }
      ], C.destinatarios, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'adm-alertas', reg: r }; renderAdmin(); } });
      const comEmail = C.usuarios.filter(u => u.email && u.ativo && !C.destinatarios.some(d => d.email.toLowerCase() === u.email.toLowerCase()));
      corpo = '<p class="nota">Quem recebe o e-mail quando um item atinge o ponto de reposição, fica abaixo do mínimo ou zera, e/ou o resumo diário às 7h (segunda a sábado). Pode ser qualquer e-mail, inclusive de quem não usa o sistema (ex.: compras).</p>' +
        '<div class="painel"><h3>' + (E ? 'Editar destinatário' : 'Novo destinatário') + '</h3><div class="form-grade">' +
        (!E && comEmail.length ? '<div class="campo"><label>Preencher com um usuário</label><select id="dlUsuario"><option value="">—</option>' + comEmail.map(u => '<option value="' + esc(u.usuario) + '">' + esc(u.nome + ' · ' + u.email) + '</option>').join('') + '</select></div>' : '') +
        '<div class="campo"><label>Nome <span class="obr">*</span></label><input type="text" id="aNome" value="' + esc(E ? E.nome : '') + '"></div>' +
        '<div class="campo"><label>E-mail <span class="obr">*</span></label><input type="text" id="aEmail" value="' + esc(E ? E.email : '') + '"></div>' +
        '<label class="check"><input type="checkbox" id="aImed"' + (!E || E.imediato ? ' checked' : '') + '> Alerta imediato</label>' +
        '<label class="check"><input type="checkbox" id="aResumo"' + (E && E.resumo ? ' checked' : '') + '> Resumo diário</label>' +
        '<label class="check"><input type="checkbox" id="aAtivo"' + (!E || E.ativo ? ' checked' : '') + '> Ativo</label>' +
        '</div><div class="rodape-form">' + (E ? '<button class="btn" type="button" id="aNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="aSalvar">Salvar</button></div></div>';
    }

    if (UI.adm === 'config') {
      const campos = [
        ['Nome da operação', 'text', 'Aparece no topo do site e nos e-mails'],
        ['Endereço do site', 'text', 'Link do GitHub Pages (usado no botão e no logo do e-mail)'],
        ['Higienização: avisar peça parada há (dias)', 'number', 'EPI a higienizar ou na lavanderia há mais dias que isto aparece no sino'],
        ['Prazo de reposição padrão (dias)', 'number', 'Usado quando o material não tem prazo próprio'],
        ['Janela do consumo médio (dias)', 'number', 'Base do consumo médio, da cobertura e do ponto de reposição'],
        ['Dias sem saída para item parado', 'number', 'Acima disso, item com saldo aparece como parado'],
        ['Alerta de validade (dias)', 'number', 'Lotes que vencem dentro deste prazo entram no alerta'],
        ['CA de EPI: avisar vencimento com antecedência (dias)', 'number', 'CAs ativos que vencem dentro deste prazo aparecem nos alertas do Painel'],
        ['Troca de EPI: avisar com antecedência (dias)', 'number', 'Pessoas com troca prevista (última entrega + durabilidade do tipo) dentro deste prazo aparecem nos alertas do Painel'],
        ['Requisição exige aprovação', 'simnao', 'Sim = a requisição (S01) vira solicitação: alguém pede, o aprovador aprova e o almoxarifado atende. Não = o almoxarifado lança direto.'],
        ['Requisição: assinatura na retirada', 'simnao', 'Com as tarefas na requisição ligadas. Sim = quem retira assina na tela. Não = fica só o nome'],
        ['Requisição: outra pessoa pode retirar', 'simnao', 'Requisição para uma pessoa: Sim = outra pode retirar no lugar dela, com aceite no próprio nome. Não = só a pessoa do pedido'],
        ['Requisição: limite de dias em prontos', 'number', 'Material pronto e não retirado há mais dias que isto aparece no sino'],
        ['Requisição: depois da falta', 'opcoes:Nova requisição|Encerrar', 'Nova requisição = o que faltou vira outra requisição, que espera o saldo. Encerrar = o atendimento encerra e fica só o registro'],
        ['Requisição: divergência pede inventário', 'simnao', 'Quem separa não achou o material. Sim = pede a contagem dele naquele endereço, e o inventariante abre em WMS → Inventário. Não = fica só o registro em Consultar → Requisições'],
        ['Requisição: posição em prontos', 'simnao', 'Sim = ao deixar pronta, informa a posição (P-01…). Não = só Pronta, com o nome da pessoa'],
        ['Requisição: posições de prontos', 'text', 'Só com a posição ligada. Separadas por vírgula. Ex.: P-01, P-02, P-03'],
        ['Prazo padrão de empréstimo (dias)', 'number', 'Devolução prevista sugerida no empréstimo de ferramenta'],
        ['Assinatura no empréstimo de ferramentas', 'simnao', 'Sim = o funcionário assina o termo de responsabilidade na tela ao retirar a ferramenta'],
        ['Assinatura na entrega de EPI', 'simnao', 'Sim = o funcionário assina na tela ao receber o EPI (aceite da ficha NR-6). Não = a entrega é registrada sem assinatura; o aceite fica na ficha física'],
        ['Bloquear empréstimo com atraso', 'simnao', 'Sim = quem está com ferramenta atrasada não retira outra até devolver; o administrador pode liberar com justificativa'],
        ['Checklist digital no empréstimo', 'simnao', 'Sim = os itens com modelo de checklist (Cadastros → Checklists) são avaliados na entrega e na devolução'],
        ['Inspeção / calibração: avisar com antecedência (dias)', 'number0', 'Ferramentas e EPC com calibração, inspeção ou teste vencendo dentro deste prazo aparecem nos alertas do Painel e da tela Ferramentas'],
        ['Tipo de fechamento', 'opcoes:Período de medição|Mês civil', 'Período de medição: do dia de início até a véspera dele no mês seguinte. Mês civil: dia 1 ao último dia.'],
        ['Dia de início do período de medição', 'number', 'Ex.: 26 = competência 12 vai de 26/11 a 25/12'],
        ['Inventário: aprovar ajustes acima de (R$)', 'number0', '0 = todo ajuste de inventário precisa da aprovação do administrador'],
        ['Inventário rotativo: dias entre contagens A/B/C', 'text', 'Curva ABC pelo valor consumido em 12 meses. Ex.: 30/90/180'],
        ['Ambiente', 'opcoes:Produção|Testes', CFG.nuvem ? 'Testes = base de testes: o site mostra a faixa laranja e nenhum e-mail de alerta é enviado' : 'Testes = planilha de testes: o site mostra a faixa laranja e nenhum e-mail de alerta é enviado'],
        ['Meses mantidos no site', 'number', 'Arquivamento (Gestão → Fechamento): só períodos fechados há mais que isto podem ir para a aba MovArquivo']
      ];
      corpo = '<div class="painel"><div class="form-grade">' + campos.map((c, k) =>
        '<div class="campo' + (c[1] === 'text' ? ' largo' : '') + '"><label>' + esc(c[0]) + '</label>' +
        (c[1].startsWith('opcoes:') ? '<select data-cfg="' + esc(c[0]) + '">' + c[1].slice(7).split('|').map(o => '<option' + (String(C.cfg[c[0]] || c[1].slice(7).split('|')[0]) === o ? ' selected' : '') + '>' + esc(o) + '</option>').join('') + '</select>' :
          c[1] === 'number0' ? '<input type="number" min="0" step="0.01" data-cfg="' + esc(c[0]) + '" value="' + esc(C.cfg[c[0]] == null || C.cfg[c[0]] === '' ? (/^Inspeção/.test(c[0]) ? 30 : 0) : C.cfg[c[0]]) + '">' :
        c[1] === 'simnao' ? '<select data-cfg="' + esc(c[0]) + '">' + ['Sim', 'Não'].map(o => '<option' + (((C.cfg[c[0]] == null || C.cfg[c[0]] === '' ? !['Requisição exige aprovação', 'Requisição: posição em prontos'].includes(c[0]) : sim(C.cfg[c[0]])) ? 'Sim' : 'Não') === o ? ' selected' : '') + '>' + o + '</option>').join('') + '</select>'
          : '<input type="' + c[1] + '" data-cfg="' + esc(c[0]) + '" value="' + esc(C.cfg[c[0]] == null || (C.cfg[c[0]] === '' && c[0].startsWith('Requisição: ')) ? (c[0].startsWith('Requisição: ') ? cfgReq(c[0].slice(12)) : '') : C.cfg[c[0]]) + '"' + (c[1] === 'number' ? ' min="1" step="1"' : '') + '>') +
        '<span class="nota">' + esc(c[2]) + '</span></div>').join('') +
        '</div><div class="rodape-form"><button class="btn prim" type="button" id="aSalvar">Salvar configurações</button></div></div>';
    }

    let XT = null;
    if (UI.adm === 'etiquetas') { XT = htmlAdmTamanhos(); corpo = XT.html; t = XT.t; }


    if (UI.adm === 'importar') {
      corpo = '<div class="painel"><p>Lance de uma vez as fichas preenchidas à mão na planilha <strong>TPC_Solicitacao_Material.xlsx</strong> (aba Lançamentos). ' +
        'Na coluna <em>Tipo</em> use o código do movimento (E01, E02, E03, E04, S01, S02, D01, D02 ou T01). Nada é gravado antes de você conferir a prévia.</p>' +
        (CFG.nuvem ? '' : '<p class="nota">A carga inicial do estoque (E05) é feita pela própria planilha Google: menu Almoxarifado TPC → 3. Importar carga inicial.</p>') +
        '<div class="rodape-form" style="justify-content:flex-start"><button class="btn" type="button" id="admBaixar">Baixar lista de materiais</button>' +
        '<button class="btn prim" type="button" id="admImportar">Importar planilha de lançamentos manuais</button></div></div>';
    }
    el.innerHTML = '<h2 class="secao">' + esc((subs.find(x => x[0] === UI.adm) || subs[0])[1]) + '</h2>' +
      corpo + (t ? '<div style="margin-top:16px" id="tAdm">' + t.html + '</div><p class="nota">Clique numa linha para editar.</p>' : '');

    $$('[data-adm]', el).forEach(b => b.onclick = () => { UI.adm = b.dataset.adm; UI.edit = null; renderAdmin(); });
    if ($('#aNovo')) $('#aNovo').onclick = () => { UI.edit = null; renderAdmin(); };
    if (t) ligarTabela($('#tAdm'), t);
    if ($('#dlUsuario')) $('#dlUsuario').onchange = e => { const u = C.usuarios.find(x => x.usuario === e.target.value); if (u) { $('#aNome').value = u.nome; $('#aEmail').value = u.email; } };
    $$('[data-rmdest]', el).forEach(b => b.onclick = async () => {
      if (!confirmar('Remover ' + b.dataset.rmdest + ' dos alertas?')) return;
      await gravar('removerDestinatario', { email: b.dataset.rmdest }, b, 'Destinatário removido.');
    });
    if ($('#uReset')) $('#uReset').onclick = () => {
      abrirModal('Redefinir senha de ' + E.usuario, '<p class="nota">Defina uma senha provisória e passe ao usuário. Ele vai criar a senha pessoal no próximo acesso.</p>' +
        '<div class="campo"><label>Senha provisória (mín. 6)</label><input type="text" id="rsSenha" autocomplete="off"></div>' +
        '<div class="rodape-form"><button class="btn" type="button" id="rsCanc">Cancelar</button><button class="btn prim" type="button" id="rsOk">Redefinir</button></div>', 'peq');
      $('#rsCanc').onclick = fecharModal;
      $('#rsOk').onclick = async ev => {
        const sn = $('#rsSenha').value.trim();
        if (sn.length < 6) { toast('Mínimo de 6 caracteres.', 'erro'); return; }
        const r = await gravar('redefinirSenha', { usuario: E.usuario, senha: sn }, ev.target, 'Senha redefinida. Passe a senha provisória ao usuário.');
        if (r) fecharModal();
      };
    };
    if ($('#admImportar')) { $('#admImportar').onclick = abrirImportacao; $('#admBaixar').onclick = baixarListaMateriais; }
    if ($('#aSalvar')) $('#aSalvar').onclick = async e => {
      let r;
      if (UI.adm === 'usuarios') {
        const d = { usuario: $('#uLogin').value.trim().toLowerCase(), nome: $('#uNome').value.trim(), email: $('#uEmail').value.trim(), perfil: $('#uPerfil').value, ativo: E ? $('#uAtivo').checked : true };
        if (!E) d.senha = $('#uSenha').value.trim();
        if (!d.usuario || !d.nome) { toast('Preencha login e nome.', 'erro'); return; }
        if (!E && d.senha.length < 6) { toast('A senha provisória precisa ter pelo menos 6 caracteres.', 'erro'); return; }
        r = await gravar('salvarUsuario', d, e.target, E ? 'Usuário atualizado.' : 'Usuário ' + d.usuario + ' criado. Passe o login e a senha provisória.');
      }
      if (UI.adm === 'alertas') {
        const d = { nome: $('#aNome').value.trim(), email: $('#aEmail').value.trim(), imediato: $('#aImed').checked, resumo: $('#aResumo').checked, ativo: $('#aAtivo').checked, emailOriginal: E ? E.email : '' };
        if (!d.nome || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) { toast('Informe nome e um e-mail válido.', 'erro'); return; }
        if (!d.imediato && !d.resumo) { toast('Marque alerta imediato e/ou resumo diário.', 'erro'); return; }
        r = await gravar('salvarDestinatario', d, e.target, 'Destinatário salvo.');
      }
      if (UI.adm === 'config') {
        const parametros = {};
        $$('[data-cfg]', el).forEach(i => { parametros[i.dataset.cfg] = i.value; });
        r = await gravar('salvarConfig', { parametros }, e.target, 'Configurações salvas.');
      }
      if (r) { UI.edit = null; renderAdmin(); }
    };
    if (XT) ligarAdmTamanhos(el, XT);

    if (UI.adm === 'perfis') ligarPerfis(el);
    else if (!gravaMod(subs.find(x => x[0] === UI.adm)[2])) somenteLeitura(el);
    listaFicha(el, renderAdmin);
  }
  // ---- Admin. → Tamanhos de etiqueta
  function amostrasEtq(tipo) {
    if (tipo === 'material') {
      const q = C.mats.find(m => m.quimico && m.ativo), e = C.mats.find(m => m.caPadrao && m.ativo) || C.mats.find(m => m.ativo);
      const out = [];
      if (q) out.push(linhasEtiqueta(q)[0]); else out.push({ cod: 'PLI-001', desc: 'DETERGENTE NEUTRO 5 L', fam: 'Produtos de limpeza', un: 'GL', ca: '', fds: location.origin + '/fds/exemplo', lote: '', validade: '', entrada: '' });
      if (e) out.push(linhasEtiqueta(e)[0]); else out.push({ cod: 'LVA-001', desc: 'LUVA DE VAQUETA', fam: 'EPI - Luva de vaqueta', un: 'PAR', ca: '25387', fds: '', lote: '', validade: '', entrada: '' });
      return out;
    }
    if (tipo === 'patrimonio') {
      const pm = u => ({ cod: u.pat, desc: u.desc, modelo: u.modelo || '', serie: u.serie || '', epc: ehEPC((C.mapa[u.cod] || {}).fam), eq: ehEQ((C.mapa[u.cod] || {}).fam) });
      const f = C.unidades.find(u => !ehEPC((C.mapa[u.cod] || {}).fam) && !ehEQ((C.mapa[u.cod] || {}).fam)), e = C.unidades.find(u => ehEPC((C.mapa[u.cod] || {}).fam));
      return [f ? pm(f) : { cod: 'FEM-001-P01', desc: 'Chave de impacto pneumática 1/2"', modelo: 'Schulz', serie: '', epc: false, eq: false }, e ? pm(e) : { cod: 'EPC-001-P01', desc: 'Detector multigás 4 gases', modelo: '', serie: '', epc: true, eq: false }];
    }
    const l = C.locais.find(x => x.ativo && posicaoTxt(x));
    return [l ? { cod: l.cod, pos: posicaoTxt(l), area: l.area || '—', tipo: l.tipoLoc || 'Armazenagem' } : { cod: 'ALM-001-001-001', pos: 'Corredor 001 · Coluna 001 · Nível 001', area: 'ALM', tipo: 'Armazenagem' }];
  }
  function htmlAdmTamanhos() {
    const E = UI.edit && UI.edit.tipo === 'adm-etiquetas' ? UI.edit.reg : null;
    const salvos = (C.tamEtq || []).length;
    const lista = ['material', 'patrimonio', 'endereco'].reduce((a, tp) => a.concat(tamanhosTodos(tp).map(medidaFolha)), []);
    const NT = { material: 'Material', patrimonio: 'Patrimônio', endereco: 'Endereço' };
    const t = tabela('admTam', [
      { t: 'Nome', k: r => r.nome, h: r => '<strong>' + esc(r.nome) + '</strong>' + (r.fabrica ? ' <span class="nota">(de fábrica)</span>' : '') },
      { t: 'Tipo', k: r => NT[r.tipo], h: r => NT[r.tipo] },
      { t: 'Tamanho', k: r => r.w * 1000 + r.h, h: r => nmmEtq(r.w) + ' × ' + nmmEtq(r.h) + ' mm' },
      { t: 'Onde imprimir', k: r => r.midia, h: r => esc(MIDIA_ETQ[r.midia]) + (r.midia === 'zebra' ? ' · ' + (r.dpi || 203) + ' dpi' : r.midia === 'folha' ? ' · ' + (FORMATOS_FOLHA[r.formato] ? r.formato : 'inteira') : '') },
      { t: 'Padrão', k: r => r.padrao, h: r => r.padrao ? '<span class="selo ok">★ Padrão</span>' : '' },
      { t: 'Situação', k: r => r.ativo, h: r => r.ativo ? 'Ativo' : seloSit('Inativo') }
    ], lista, { ordem: { c: 1, d: 1 }, clique: r => { UI.edit = { tipo: 'adm-etiquetas', reg: r }; renderAdmin(); } });
    const R = E || { nome: '', tipo: 'material', w: 80, h: 50, midia: 'a4', dpi: 203, campos: [], padrao: false, ativo: true };
    const novo = !E || E.fabrica;
    const html = '<p class="nota">Cada tamanho vira uma opção na hora de imprimir etiquetas. O desenho se ajusta à largura × altura; se faltar espaço, sai primeiro o que é menos importante (código e QR ficam sempre).</p>' +
      (salvos ? '' : '<p class="nota">Ainda não há tamanhos cadastrados: valem os tamanhos de fábrica abaixo. Ao salvar o primeiro A4, rolo ou Zebra de um tipo, os de fábrica desse tipo deixam de aparecer.</p>') +
      '<div class="painel"><h3>' + (novo ? (E ? 'Novo tamanho a partir de “' + esc(E.nome) + '”' : 'Novo tamanho') : 'Editar ' + esc(E.nome)) + '</h3>' +
      '<div class="te-grade"><div><div class="form-grade">' +
      '<div class="campo"><label>Nome <span class="obr">*</span></label><input type="text" id="teNome" maxlength="60" value="' + esc(R.nome) + '" placeholder="ex.: Zebra 100 × 50"></div>' +
      '<div class="campo"><label>Tipo de etiqueta</label><select id="teTipo">' + Object.keys(NT).map(k => '<option value="' + k + '"' + (R.tipo === k ? ' selected' : '') + '>' + NT[k] + '</option>').join('') + '</select></div>' +
      '<div class="campo te-livre"><label>Largura (mm)</label><input type="number" id="teW" min="15" max="200" step="0.1" value="' + R.w + '"></div>' +
      '<div class="campo te-livre"><label>Altura (mm)</label><input type="number" id="teH" min="10" max="150" step="0.1" value="' + R.h + '"></div>' +
      '<div class="campo"><label>Onde imprimir</label><select id="teM">' + ['folha', 'a4', 'rolo', 'zebra'].map(k => '<option value="' + k + '"' + (R.midia === k ? ' selected' : '') + '>' + MIDIA_ETQ[k] + '</option>').join('') + '</select></div>' +
      '<div class="campo" id="teDw"><label>Resolução da Zebra</label><select id="teD"><option value="203"' + (Number(R.dpi) !== 300 ? ' selected' : '') + '>203 dpi</option><option value="300"' + (Number(R.dpi) === 300 ? ' selected' : '') + '>300 dpi</option></select></div>' +
      '<div class="campo te-folha"><label>Formato</label><select id="teF">' + Object.keys(FORMATOS_FOLHA).map(k => '<option value="' + k + '"' + (R.formato === k ? ' selected' : '') + '>' + FORMATOS_FOLHA[k] + '</option>').join('') + '</select></div>' +
      '<div class="campo te-folha"><label>Folha em uso</label><button class="btn" type="button" id="teFolha">Modelo e margens…</button></div>' +
      '</div><p class="nota te-folha" id="teFolhaTx"></p><div class="campo"><label>Campos que entram (código e QR sempre entram)</label><div id="teCampos" class="te-campos"></div></div>' +
      '<label class="check"><input type="checkbox" id="tePad"' + (R.padrao && !novo ? ' checked' : '') + '> Usar como padrão deste tipo</label>' +
      (novo ? '' : ' <label class="check"><input type="checkbox" id="teAtivo"' + (R.ativo ? ' checked' : '') + '> Ativo</label>') +
      '</div><div class="te-prev"><div class="nota" style="font-weight:700;color:#3a5dae" id="tePvT">Prévia</div><div id="tePv"></div><div id="teAv"></div></div></div>' +
      '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="aNovo">Cancelar edição</button>' : '') + '<button class="btn" type="button" id="teTeste">Imprimir 1 de teste</button><button class="btn prim" type="button" id="teSalvar">Salvar tamanho</button></div></div>';
    return { html, t, R, E, novo };
  }
  function ligarAdmTamanhos(el, X) {
    const logo = new URL('assets/tpc-logo-azul.png', location.href).href;
    let marcados = null;
    const T = () => ({ nome: $('#teNome').value.trim(), tipo: $('#teTipo').value, w: num($('#teW').value), h: num($('#teH').value), midia: $('#teM').value, dpi: Number($('#teD').value),
      formato: $('#teM').value === 'folha' ? $('#teF').value : '', campos: ['x'].concat($$('[data-tec]').filter(c => c.checked).map(c => c.dataset.tec)) });
    const desenharCampos = () => {
      const tp = $('#teTipo').value, on = marcados || camposOn(X.R);
      $('#teCampos').innerHTML = CAMPOS_ETQ[tp].map(c => '<label class="check"><input type="checkbox" data-tec="' + c[0] + '"' + (on(c[0]) ? ' checked' : '') + '> ' + c[1] + '</label>').join('');
      $$('[data-tec]').forEach(c => c.onchange = () => { const s = new Set($$('[data-tec]').filter(x => x.checked).map(x => x.dataset.tec)); marcados = k => s.has(k); prev(); });
    };
    const prev = () => {
      const t = medidaFolha(T()), fl = t.midia === 'folha'; $('#teDw').style.display = t.midia === 'zebra' ? '' : 'none';
      $$('.te-livre').forEach(x => { x.style.display = fl ? 'none' : ''; }); $$('.te-folha').forEach(x => { x.style.display = fl ? '' : 'none'; });
      if (fl) $('#teFolhaTx').textContent = (UI.folhaRotulo || 'A4354 (22 × 99 × 25,4 mm)') + ' · a medida vem do modelo da folha.' + (t.formato === 'inteira' ? '' : !t.corte ? ' Este formato não cabe nesta folha: sai inteira.' : (t.formato === 'micro' ? ' Sai no canto de cima, à esquerda' : ' Sai na metade esquerda') + '; a etiqueta inteira conta como usada.');
      if (!(t.w >= 15 && t.w <= 200 && t.h >= 10 && t.h <= 150)) { $('#tePv').innerHTML = '<p class="nota">Largura entre 15 e 200 mm e altura entre 10 e 150 mm.</p>'; $('#teAv').innerHTML = ''; return; }
      const usa = camposOn(t), am = amostrasEtq(t.tipo), esc1 = Math.min(1.8, 420 / (t.w * 3.78), 220 / (t.h * 3.78));
      $('#tePvT').textContent = 'Prévia ao vivo · ' + nmmEtq(t.w) + ' × ' + nmmEtq(t.h) + ' mm';
      const om = new Set();
      $('#tePv').innerHTML = am.map(l => { const L = layoutEtq(t.tipo, l, t.w, t.h, usa); L.om.forEach(x => om.add(x));
        return '<div style="width:' + (t.w * 3.78 * esc1).toFixed(0) + 'px;height:' + (t.h * 3.78 * esc1).toFixed(0) + 'px;margin:6px auto"><div style="transform:scale(' + esc1.toFixed(3) + ');transform-origin:0 0;width:' + t.w + 'mm">' + htmlLayout(L, t.w, t.h, logo, ' data-prev="1"') + '</div></div>'; }).join('');
      $('#teAv').innerHTML = om.size ? '<div class="aviso-etq">⚠ Neste tamanho fica de fora: ' + esc([...om].join(', ')) + '.' + (t.tipo === 'material' && om.has('2º QR da FDS') ? ' Para produtos químicos, use 60 mm ou mais de largura.' : '') + '</div>' : '<p class="ok-etq">✓ Tudo coube.</p>';
    };
    $('#teTipo').onchange = () => { marcados = null; desenharCampos(); prev(); };
    ['#teW', '#teH', '#teM', '#teF', '#teD', '#teNome'].forEach(s => { $(s).oninput = prev; $(s).onchange = prev; });
    $('#teFolha').onclick = () => { UI.aoFecharModal = () => { if ($('#teM')) prev(); }; abrirFolhaEtiquetas($('#teTipo').value, []); };
    lerFolha().then(() => { if ($('#teM')) prev(); });
    $('#teTeste').onclick = () => { const t = medidaFolha(T()); if (t.midia === 'folha') { abrirFolhaEtiquetas(t.tipo, [Object.assign({}, amostrasEtq(t.tipo)[0], { copias: 1 })], t); return; } if (!(t.w >= 15 && t.h >= 10)) { toast('Confira largura e altura.', 'erro'); return; } imprimirEtqLivre(t.tipo, [Object.assign({}, amostrasEtq(t.tipo)[0], { copias: 1 })], t); };
    $('#teSalvar').onclick = async e => {
      const t = medidaFolha(T());
      if (!t.nome) { toast('Informe o nome do tamanho.', 'erro'); return; }
      const d = { id: X.novo ? '' : X.E.id, nome: t.nome, tipo: t.tipo, largura: t.w, altura: t.h, midia: t.midia, dpi: t.dpi, formato: t.formato, campos: t.campos, padrao: $('#tePad').checked, ativo: X.novo ? true : $('#teAtivo').checked };
      const r = await gravar('salvarTamanhoEtiqueta', d, e.target, 'Tamanho ' + t.nome + ' salvo.');
      if (r) { UI.edit = null; renderAdmin(); }
    };
    desenharCampos(); prev();
  }
  function confirmar(msg) { return window.confirm(msg); }
  // Modelos ativos da família com o mesmo CA ou a mesma descrição (sem o tamanho) do cadastro novo.
  function modelosParecidos() {
    const fam = $('#cFam').value, ca = String($('#cCA').value).replace(/\D/g, ''), achados = {};
    const semTam = (desc, vari) => {
      let d = String(desc || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\b(TAMANHO|TAM\b\.?|NUMERO|N[º°o]\.?)\s*\S*/gi, ' ').trim().replace(/\s+/g, ' ');
      const fim = ' ' + String(vari || '').toUpperCase();
      return vari && d.endsWith(fim) ? d.slice(0, -fim.length) : d;
    };
    const desc = semTam($('#cDesc').value, $('#cVar').value.trim());
    if (!fam) return [];
    C.mats.forEach(m => {
      if (m.fam !== fam || !m.ativo) return;
      const p = String(m.cod).split('-'), mod = p.slice(0, 2).join('-');
      const porCA = !!ca && String(m.caPadrao || '').replace(/\D/g, '') === ca;
      if ((porCA || (desc && semTam(m.desc, p[2]) === desc)) && !achados[mod]) achados[mod] = { mod: mod, desc: m.desc, motivo: porCA ? 'com o CA ' + ca : 'com essa descrição' };
    });
    return Object.keys(achados).sort().map(k => achados[k]);
  }

  // ------------------------------------------------------------------ MENU EM ÁRVORE E NAVEGAÇÃO
  // Cada tela é uma rota "aba" ou "aba/sub" (sub = cadastro, vista de endereços ou parte da administração).
  const ICO = {
    separar: '<path d="M3 4h2.5l2 11h10l2-8H6.5"/><circle cx="9" cy="19" r="1.5"/><circle cx="16.5" cy="19" r="1.5"/>',
    entregar: '<circle cx="9" cy="8" r="4"/><path d="M2.5 20c0-4 3-6 6.5-6 1.5 0 3 .4 4 1M14.5 18l2.5 2.5 4.5-5"/>',
    contar: '<rect x="5" y="4" width="14" height="17" rx="1"/><path d="M9 4V3h6v1M8.5 10l1 1 2-2M8.5 16l1 1 2-2M14 10.5h2M14 16.5h2"/>',
    inicio: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
    painel: '<path d="M4 20V11M10 20V5M16 20v-6M2 20h20"/>',
    consultar: '<circle cx="11" cy="11" r="6.5"/><path d="M20.5 20.5l-4.8-4.8"/>',
    lancar: '<rect x="5" y="4" width="14" height="17" rx="1"/><path d="M9 4V3h6v1M9 10h6M9 14h6M9 18h3"/>',
    wms: '<path d="M3 21V9l9-5 9 5v12"/><path d="M7 21v-8h10v8M7 17h10"/>',
    seguranca: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    cadastros: '<path d="M3 6.5h6.5l2 2H21V19H3z"/><path d="M3 10.5h18"/>',
    gestao: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h12M20 18h0"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    seta: '<path d="M9 6l6 6-6 6"/>',
    pino: '<path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/>',
    busca: '<circle cx="11" cy="11" r="6.5"/><path d="M20.5 20.5l-4.8-4.8"/>',
    atualizar: '<path d="M20 12a8 8 0 1 1-2.4-5.7L20 8.5M20 3.5v5h-5"/>',
    relogio: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    sair: '<path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/>',
    chave: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l2 2M14 9l2 2"/>'
  };
  const svg = (n, t) => '<svg class="ico" viewBox="0 0 24 24" width="' + (t || 20) + '" height="' + (t || 20) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICO[n] + '</svg>';
  /** sub-rotas: [ler, gravar] o estado da tela */
  const SUBROTA = {
    painel: [() => UI.pAss || 'geral', v => { UI.pAss = BI_ASSUNTOS.some(a => a[0] === v) ? v : 'geral'; }],
    requisicoes: [() => (UI.reqs || {}).vista || 'abertas', v => { UI.reqs = Object.assign({ busca: '', num: '' }, UI.reqs, { vista: REQ_VISTAS.some(x => x[0] === v) ? v : 'abertas' }); }],
    higienizacao: [() => UI.higV || 'painel', v => { UI.higV = v === 'avulsa' ? v : 'painel'; }],
    cadastros: [() => UI.cad, v => { UI.cad = v; }],
    administracao: [() => UI.adm, v => { UI.adm = v; }],
    ferramentas: [() => UI.ferrs.ferramentas.vista || 'abertos', v => { UI.ferrs.ferramentas.vista = v; }],
    equipamentos: [() => UI.ferrs.equipamentos.vista || 'abertos', v => { UI.ferrs.equipamentos.vista = v; }],
    epc: [() => UI.ferrs.epc.vista || 'abertos', v => { UI.ferrs.epc.vista = v; }],
    wmsEnderecos: [() => (UI.locV || {}).vista || 'enderecos', v => { UI.locV = UI.locV || { vista: 'enderecos', area: '' }; UI.locV.vista = v; }]
  };
  const CAD_ROT = { cas: 'CAs (EPI)', pessoas: 'Pessoas', frentes: 'Equipes / frentes', checklists: 'Checklists', destinos: 'Centros de custo', familias: 'Famílias' };
  const ADM_ROT = [['usuarios', 'Usuários', 'usuarios'], ['perfis', 'Perfis de acesso', 'usuarios'], ['alertas', 'Alertas por e-mail', 'alertas'], ['config', 'Configurações', 'config'], ['etiquetas', 'Tamanhos de etiqueta', 'config'], ['importar', 'Importação de lançamentos', 'importacao']];
  const EMP_ROT = [['abertos', 'Empréstimos em aberto'], ['unidades', 'Unidades / patrimônio'], ['inspecoes', 'Inspeções'], ['faltas', 'Conjuntos incompletos']];
  const empFilhos = (a, it) => EMP_ROT.map(x => it(a + '/' + x[0], x[1])).concat([Object.assign(it(a + '/novo', 'Novo empréstimo'), { oculto: 1 })]);
  const LOC_ROT = [['enderecos', 'Endereços'], ['areas', 'Tipos de depósito'], ['areasArm', 'Áreas de armazenamento'], ['tiposPos', 'Tipos de posição'], ['pend', 'Pendências e importação']];
  /** estrutura do menu: grupo { id, rot, ico, itens } ou item solto { r (rota), rot, ico }; item pode ter filhos */
  function estruturaMenu() {
    const it = (r, rot, filhos) => ({ r, rot, filhos });
    return [
      { r: 'inicio', rot: 'Início', ico: 'inicio' },
      { id: 'p', rot: 'Painel', ico: 'painel', itens: biAssuntos().map(a => it('painel/' + a[0], a[1])) },
      { id: 'c', rot: 'Consultar', ico: 'consultar', itens: [it('estoque', 'Estoque'), it('movimentacoes', 'Movimentações'), it('requisicoes', 'Requisições'), it('tarefasFeitas', 'Tarefas concluídas')] },
      { id: 'l', rot: 'Lançar', ico: 'lancar', itens: [it('requisicao', C && tarefasLig() ? 'Pedir material' : 'Requisição'), it('descarte', 'Descarte'), it('ferramentas', 'Ferramentas', empFilhos('ferramentas', it)), it('equipamentos', 'Equip. de apoio', empFilhos('equipamentos', it))] },
      { id: 'w', rot: 'WMS', ico: 'wms', itens: [Object.assign(it('wmsTarefas', 'Tarefas'), { dentro: [['separar', 'Separar'], ['entregar', 'Entregar'], ['epiPedidos', 'EPI'], ['armazenar', 'Armazenar']].filter(x => VISIVEL[x[0]]()) }), it('entradas', 'Entradas'), it('transferencia', 'Transferência'), it('inventario', 'Inventário'), it('wmsHistorico', 'Posições históricas'), it('wmsLayout', 'Layout'), it('wmsMateriais', 'Materiais'),
        it('wmsEnderecos', 'Endereços', LOC_ROT.map(x => it('wmsEnderecos/' + x[0], x[1]))), it('wmsEstrategia', 'Estratégia')] },
      { id: 's', rot: 'Segurança', ico: 'seguranca', itens: [it('epi', 'Entrega EPI'), it('epc', 'Empréstimo EPC', empFilhos('epc', it)), it('higienizacao', 'Higienização', [it('higienizacao/painel', 'Painel'), it('higienizacao/avulsa', 'Devolução avulsa')]), it('fichaEpi', 'Ficha de EPI'), it('quimicos', 'Químicos e FDS')] },
      { id: 'k', rot: 'Cadastros', ico: 'cadastros', itens: Object.keys(CAD_ROT).filter(k => verMod(CAD_MOD[k])).map(k => it('cadastros/' + k, CAD_ROT[k])) },
      { id: 'g', rot: 'Gestão', ico: 'gestao', itens: [it('fechamento', 'Fechamento'), it('arquivos', 'Arquivos'), it('administracao', 'Administração', ADM_ROT.filter(x => verMod(x[2])).map(x => it('administracao/' + x[0], x[1])))] }
    ].map(g => g.itens ? Object.assign(g, { itens: g.itens.filter(i => VISIVEL[i.r.split('/')[0]]()) }) : g)
      .filter(g => g.itens ? g.itens.length : VISIVEL[g.r]());
  }
  /** telas que se abrem por dentro de um item do menu (as filas do painel de tarefas) */
  const temDentro = (i, r) => (i.dentro || []).some(d => d[0] === r);
  function rotaAtual() { const s = SUBROTA[UI.aba]; return UI.aba + (s ? '/' + s[0]() : ''); }
  /** caminho (grupo › item › filho) da rota; aceita a rota sem sub */
  function caminhoRota(r) {
    for (const g of estruturaMenu()) {
      if (!g.itens) { if (g.r === r) return [g.rot]; continue; }
      for (const i of g.itens) {
        if (i.filhos) { const f = i.filhos.find(x => x.r === r); if (f) return [g.rot, i.rot, f.rot]; }
        if (i.r === r) return [g.rot, i.rot];
        const d = (i.dentro || []).find(x => x[0] === r); if (d) return [g.rot, i.rot, d[1]];
      }
    }
    for (const g of estruturaMenu()) for (const i of (g.itens || [])) if (i.r === r.split('/')[0]) return [g.rot, i.rot];
    return [];
  }
  function folhas() {
    const L = [];
    estruturaMenu().forEach(g => {
      if (!g.itens) { L.push({ r: g.r, rot: g.rot, cam: '', ico: g.ico }); return; }
      g.itens.forEach(i => (i.filhos && i.filhos.length ? i.filhos.map(f => ({ r: f.r, rot: f.rot, cam: g.rot + ' › ' + i.rot, ico: g.ico })) : [{ r: i.r, rot: i.rot, cam: g.rot, ico: g.ico }]).concat((i.dentro || []).map(d => ({ r: d[0], rot: d[1], cam: g.rot + ' › ' + i.rot, ico: g.ico }))).forEach(x => L.push(x)));
    });
    return L;
  }
  const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } } };
  const chaveUs = () => (C && C.eu && (C.eu.usuario || C.eu.login || C.eu.nome)) || '';
  function guardarRecente(r) {
    if (r === 'inicio' || !C) return;
    const k = 'almoxRecentes:' + chaveUs(), L = ls.get(k, []).filter(x => x !== r);
    L.unshift(r); ls.set(k, L.slice(0, 8));
  }
  const MENU = { aberto: ls.get('almoxMenuFixo', false), grupos: new Set(), fechados: new Set(), itens: new Set(), itensFech: new Set() };
  /** volta o menu ao padrão: aberto só o grupo (e o item) da tela atual */
  function menuSoAtual() { ['grupos', 'fechados', 'itens', 'itensFech'].forEach(k => MENU[k].clear()); }
  /** abrir um grupo ou item fecha os irmãos que estavam abertos */
  function fecharIrmaos(box, classe) { $$('.' + classe + '.aberto', box.parentElement).forEach(x => { if (x === box) return; x.classList.remove('aberto'); const b = $('[aria-expanded]', x); if (b) b.setAttribute('aria-expanded', false); if (classe === 'm-grupo') { MENU.grupos.delete(b.dataset.g); if (x.classList.contains('tem-ativo')) MENU.fechados.add(b.dataset.g); } else { MENU.itens.delete(b.dataset.pai); MENU.itensFech.add(b.dataset.pai); } }); }
  function desenharMenu() {
    const atual = rotaAtual(), base = UI.aba;
    const ativoGrupo = g => g.itens && g.itens.some(i => i.r === base || i.r.split('/')[0] === base || temDentro(i, base));
    const ativo = r => r === atual;
    const html = '<div class="menu-topo"><button type="button" class="menu-pino" id="menuPino" title="' + (MENU.aberto ? 'Recolher o menu' : 'Manter o menu aberto') + '" aria-pressed="' + MENU.aberto + '">' + svg(MENU.aberto ? 'seta' : 'pino', 18) + '<span class="rot">' + (MENU.aberto ? 'Recolher menu' : 'Fixar menu aberto') + '</span></button></div>' +
      '<button type="button" class="menu-busca" id="menuBusca">' + svg('busca', 18) + '<span class="rot">Ir para… <kbd>Ctrl K</kbd></span></button>' +
      '<nav class="arvore">' + estruturaMenu().map(g => {
        if (!g.itens) return '<button type="button" class="m-item m-raiz' + (ativo(g.r) ? ' ativo' : '') + '" data-r="' + g.r + '" title="' + esc(g.rot) + '">' + svg(g.ico) + '<span class="rot">' + esc(g.rot) + '</span></button>';
        const ab = ativoGrupo(g) ? !MENU.fechados.has(g.id) : MENU.grupos.has(g.id);
        return '<div class="m-grupo' + (ab ? ' aberto' : '') + (ativoGrupo(g) ? ' tem-ativo' : '') + '"><button type="button" class="m-item m-cab" data-g="' + g.id + '" title="' + esc(g.rot) + '" aria-expanded="' + ab + '">' + svg(g.ico) + '<span class="rot">' + esc(g.rot) + '</span><span class="chev">' + svg('seta', 14) + '</span></button>' +
          '<div class="m-filhos">' + g.itens.map(i => {
            const fs = i.filhos && i.filhos.length > 1 ? i.filhos : null;
            const ati = fs ? i.r === base : i.r === atual || i.r === base || temDentro(i, base);
            // item com subitens: tocar só abre ou fecha a lista (a tela abre pelo subitem)
            if (fs) {
              const abI = ati ? !MENU.itensFech.has(i.r) : MENU.itens.has(i.r);
              return '<div class="m-pai' + (abI ? ' aberto' : '') + '"><button type="button" class="m-item m-sub' + (ati ? ' tem-ativo' : '') + '" data-pai="' + i.r + '" aria-expanded="' + abI + '"><span class="rot">' + esc(i.rot) + '</span><span class="chev">' + svg('seta', 14) + '</span></button><div class="m-netos">' +
                fs.filter(f => !f.oculto).map(f => '<button type="button" class="m-item m-neto' + (f.r === atual ? ' ativo' : '') + '" data-r="' + f.r + '"><span class="rot">' + esc(f.rot) + '</span></button>').join('') + '</div></div>';
            }
            return '<button type="button" class="m-item m-sub' + (ati ? ' ativo' : '') + '" data-r="' + (i.filhos && i.filhos.length ? i.filhos[0].r : i.r) + '"><span class="rot">' + esc(i.rot) + '</span></button>';
          }).join('') + '</div></div>';
      }).join('') + '</nav>';
    const rolagem = $('#menuIn').scrollTop;
    $('#menuIn').innerHTML = html;
    $('#menuIn').scrollTop = rolagem;
    const m = $('#menu');
    m.classList.toggle('fixo', MENU.aberto);
    $$('[data-r]', m).forEach(b => b.onclick = () => { irRota(b.dataset.r); if (!MENU.aberto || window.innerWidth <= 900) fecharMenuSobre(); });
    $$('[data-pai]', m).forEach(b => b.onclick = () => {
      const k = b.dataset.pai, box = b.closest('.m-pai'), abrir = !box.classList.contains('aberto');
      if (abrir) { MENU.itens.add(k); MENU.itensFech.delete(k); } else { MENU.itens.delete(k); MENU.itensFech.add(k); }
      box.classList.toggle('aberto', abrir); b.setAttribute('aria-expanded', abrir);
      if (abrir) { fecharIrmaos(box, 'm-pai'); mostrarNoMenu(box); }
    });
    $$('[data-g]', m).forEach(b => b.onclick = () => {
      const g = b.dataset.g, gr = b.closest('.m-grupo'), set = gr.classList.contains('tem-ativo') ? MENU.fechados : MENU.grupos;
      if (!MENU.aberto && !m.classList.contains('sobre')) { menuSoAtual(); if (!gr.classList.contains('tem-ativo')) { ativarSo(g); } abrirMenuSobre(); desenharMenu(); return; }
      const abrir = !gr.classList.contains('aberto');
      if (set === MENU.fechados) abrir ? set.delete(g) : set.add(g); else abrir ? set.add(g) : set.delete(g);
      gr.classList.toggle('aberto', abrir); b.setAttribute('aria-expanded', abrir);
      if (abrir) { fecharIrmaos(gr, 'm-grupo'); mostrarNoMenu(gr); }
    });
    $('#menuPino').onclick = () => { MENU.aberto = !MENU.aberto; ls.set('almoxMenuFixo', MENU.aberto); fecharMenuSobre(); desenharMenu(); };
    $('#menuBusca').onclick = () => { fecharMenuSobre(); abrirIrPara(); };
  }
  /** abre o grupo g e fecha o da tela atual */
  function ativarSo(g) { estruturaMenu().forEach(x => { if (x.itens && x.id !== g) MENU.fechados.add(x.id); }); MENU.grupos.add(g); }
  /** rola o menu para a lista que abriu caber na tela (sem esconder o título dela) */
  function mostrarNoMenu(box) {
    const m = $('#menuIn'), a = m.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (b.bottom > a.bottom) m.scrollTop += Math.min(b.bottom - a.bottom + 8, b.top - a.top);
  }
  function abrirMenuSobre() { $('#menu').classList.add('sobre'); $('#menuFundo').classList.add('ativo'); const at = $('#menuIn .m-neto.ativo, #menuIn .m-sub.ativo'); if (at) mostrarNoMenu(at.closest('.m-pai') || at); }
  function fecharMenuSobre() { $('#menu').classList.remove('sobre'); $('#menuFundo').classList.remove('ativo'); if (!MENU.aberto) { menuSoAtual(); if (C) desenharMenu(); } }
  $('#menuFundo').onclick = fecharMenuSobre;
  const ajustarCab = () => document.documentElement.style.setProperty('--cab-h', $('#cabeca').offsetHeight + 'px');
  try { new ResizeObserver(ajustarCab).observe($('#cabeca')); } catch (e) { window.addEventListener('resize', ajustarCab); }
  ajustarCab();
  $('#menu').addEventListener('mouseleave', () => { if (window.innerWidth > 900 && $('#menu').classList.contains('sobre')) fecharMenuSobre(); });
  $('#btnMenu').innerHTML = svg('menu', 22);
  $('#btnMenu').onclick = () => $('#menu').classList.contains('sobre') ? fecharMenuSobre() : abrirMenuSobre();
  $('#btnIrPara').innerHTML = svg('busca', 18) + '<span>Ir para…</span><kbd>Ctrl K</kbd>';
  $('#btnIrPara').onclick = () => abrirIrPara();
  document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K') && C) { e.preventDefault(); abrirIrPara(); } });
  function abrirIrPara() {
    const L = folhas();
    abrirModal('Ir para', '<input type="search" id="irBusca" class="ir-busca" placeholder="Digite o nome da tela (ex.: pessoas, entrada, ficha)" autocomplete="off"><div class="ir-lista" id="irLista"></div>', 'peq ir-para');
    let sel = 0, vis = L;
    const desenha = () => {
      const ps = norm($('#irBusca').value).split(/\s+/).filter(Boolean);
      vis = L.filter(x => ps.every(p => norm(x.rot + ' ' + x.cam).includes(p)));
      sel = Math.min(sel, Math.max(0, vis.length - 1));
      $('#irLista').innerHTML = vis.length ? vis.map((x, i) => '<button type="button" class="ir-item' + (i === sel ? ' sel' : '') + '" data-i="' + i + '">' + svg(x.ico, 18) + '<span><b>' + esc(x.rot) + '</b>' + (x.cam ? '<small>' + esc(x.cam) + '</small>' : '') + '</span></button>').join('') : '<p class="nota">Nenhuma tela encontrada.</p>';
      $$('#irLista [data-i]').forEach(b => b.onclick = () => { fecharModal(); irRota(vis[+b.dataset.i].r); });
    };
    $('#irBusca').oninput = () => { sel = 0; desenha(); };
    $('#irBusca').onkeydown = e => {
      if (e.key === 'ArrowDown') { sel = Math.min(sel + 1, vis.length - 1); desenha(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { sel = Math.max(sel - 1, 0); desenha(); e.preventDefault(); }
      else if (e.key === 'Enter' && vis[sel]) { fecharModal(); irRota(vis[sel].r); }
    };
    desenha(); $('#irBusca').focus();
  }
  function atualizarMigalhas() {
    const cam = caminhoRota(rotaAtual());
    $('#migalhas').innerHTML = cam.length ? cam.map((x, i) => i === cam.length - 1 ? '<b>' + esc(x) + '</b>' : '<span class="mp">' + esc(x) + '<span class="sep">›</span></span>').join('') : 'Controle de estoque · Almoxarifado';
    document.title = (TESTE ? '[TESTE] ' : '') + (cam.length ? cam[cam.length - 1] + ' · ' : '') + 'Almox TPC';
  }
  /** abre "aba" ou "aba/sub" */
  function irRota(r) {
    const [a, s] = String(r || '').split('/');
    if (!RENDER[a]) return;
    if (s && SUBROTA[a]) { if (UI.aba !== a || SUBROTA[a][0]() !== s) UI.edit = null; SUBROTA[a][1](s); if (UI.aba === a) { renderAba(a); posNavegar(); return; } }
    irPara(a);
  }
  function posNavegar() {
    menuSoAtual(); guardarRecente(rotaAtual()); sincronizarNav();
    if (UI.aba === 'inicio') renderInicio();
    window.scrollTo(0, 0);
  }

  /** Cadastro em duas telas: LISTA (consulta + barra de ações) e FICHA (o registro em tela cheia, com Voltar e Salvar).
   *  Funciona sobre o HTML que cada cadastro já monta: o 1º painel "Novo…/Editar…" é a ficha; a tabela (#tCad/#tAdm) é a lista;
   *  outros painéis viram botões na barra da lista. */
  function listaFicha(el, redesenhar) {
    const chave = rotaAtual();
    const filhos = [...el.children];
    const formP = filhos.find(x => x.classList.contains('painel') && /^(Novo|Nova|Editar)\b/.test(((x.querySelector('h3') || {}).textContent || '').trim()));
    const tab = filhos.find(x => /^t(Cad|Adm)$/.test(x.id));
    if (!formP || !tab) return;
    const extras = filhos.filter(x => x.classList.contains('painel') && x !== formP);
    const h2 = filhos.find(x => x.matches('h2.secao'));
    const nLin = $$('tbody tr[data-i]', tab).length;
    const F = UI.fichaNova;
    if (F && F.chave === chave && !UI.edit && nLin > F.n) UI.fichaNova = null; // salvou um novo: volta para a lista
    const ficha = !!UI.edit || (UI.fichaNova && UI.fichaNova.chave === chave);
    const h3 = formP.querySelector('h3'), titulo = h3 ? h3.textContent.trim() : '';
    const voltar = () => { UI.edit = null; UI.fichaNova = null; fecharModal(); redesenhar(); window.scrollTo(0, 0); };
    if (!ficha) {
      UI.fichaNova = null;
      formP.remove();
      const podeGravar = !el.querySelector('.aviso-leitura') && !formP.querySelector('[disabled].btn.prim');
      barraLista(tab, 'prepend', podeGravar ? [['+ ' + titulo, () => { UI.edit = null; UI.fichaNova = { chave, n: nLin }; redesenhar(); window.scrollTo(0, 0); }, 1]] : [], extras);
      return;
    }
    // ficha
    tab.remove(); extras.forEach(x => x.remove());
    filhos.filter(x => x.matches('p.nota') && /Clique numa linha/.test(x.textContent)).forEach(x => x.remove());
    if (h2) h2.classList.add('oculto');
    formP.classList.add('ficha');
    if (h3) h3.remove();
    const cab = document.createElement('div'); cab.className = 'ficha-cab';
    cab.innerHTML = '<button type="button" class="btn" data-lf="voltar">← Voltar à lista</button><div class="ficha-tit"><small>' + esc(h2 ? h2.textContent : '') + '</small><b>' + esc(titulo) + '</b></div>';
    formP.prepend(cab);
    $('[data-lf="voltar"]', cab).onclick = voltar;
    const quadro = formP.querySelector('.cod-quadro');
    if (quadro) { const tm = quadro.closest('.topo-mat'); cab.appendChild(quadro); if (tm && !tm.textContent.trim()) tm.remove(); }
    const rod = [...formP.children].filter(x => x.classList.contains('rodape-form')).pop();
    if (rod) {
      rod.classList.add('ficha-rodape');
      // "Cancelar edição" / "Novo …" (limpar) passam a fechar a ficha
      $$('button', rod).forEach(b => { if (/^(Cancelar|Novo|Nova|Limpar)/.test(b.textContent.trim()) && !b.classList.contains('prim')) { b.textContent = 'Cancelar'; b.onclick = voltar; } });
      if (!$$('button', rod).some(b => b.textContent.trim() === 'Cancelar')) { const c = document.createElement('button'); c.type = 'button'; c.className = 'btn'; c.textContent = 'Cancelar'; c.onclick = voltar; rod.prepend(c); }
    }
    secoesFicha(formP, cab);
  }
  /** barra de ações de uma lista: botões [rótulo, ação, principal?] + painéis auxiliares que abrem em janela */
  function barraLista(ref, onde, botoes, paineis) {
    paineis = (paineis || []).filter(Boolean);
    const barra = document.createElement('div'); barra.className = 'barra-lista';
    barra.innerHTML = botoes.map((b, i) => '<button type="button" class="btn' + (b[2] ? ' prim' : '') + '" data-lb="' + i + '">' + esc(b[0]) + '</button>').join('') +
      paineis.map((x, i) => '<button type="button" class="btn" data-lf="x' + i + '">' + esc(((x.querySelector('h3, summary') || {}).textContent || 'Mais opções').trim()) + '</button>').join('');
    if (!barra.children.length) return null;
    if (onde === 'prepend') ref.prepend(barra); else if (onde === 'after') ref.after(barra); else ref.before(barra);
    $$('[data-lb]', barra).forEach(x => x.onclick = botoes[+x.dataset.lb][1]);
    const chave = rotaAtual();
    paineis.forEach(x => x.classList.add('oculto'));
    const colocar = (x, caixa) => { const hx = x.querySelector('h3, summary'); if (x.tagName === 'DETAILS') x.open = true; if (hx) hx.style.display = 'none'; x.classList.remove('oculto'); caixa.replaceChildren(x); };
    $$('[data-lf^="x"]', barra).forEach(b => b.onclick = () => {
      const i = +b.dataset.lf.slice(1), x = paineis[i], hx = x.querySelector('h3, summary');
      abrirModal(hx ? hx.textContent.trim() : '', '<div data-lfx="1"></div>');
      colocar(x, $('#modal [data-lfx]'));
      UI.lfExtra = { chave, i }; UI.aoFecharModal = () => { UI.lfExtra = null; };
    });
    // a tela foi redesenhada com a janela aberta: põe o painel novo na janela
    const caixa = $('#modal [data-lfx]');
    if (UI.lfExtra && UI.lfExtra.chave === chave && caixa && paineis[UI.lfExtra.i]) colocar(paineis[UI.lfExtra.i], caixa);
    return barra;
  }
  /** mostra só o painel do documento (ex.: nova solicitação, novo empréstimo), com Voltar em cima e o rodapé fixo embaixo */
  function modoDocumento(el, formP, sub, titulo, voltar) {
    [...el.children].forEach(x => { if (x !== formP && x.tagName !== 'DATALIST') x.classList.add('oculto'); });
    formP.classList.add('ficha');
    const h3 = formP.querySelector(':scope > h3'); if (h3) h3.remove();
    const cab = document.createElement('div'); cab.className = 'ficha-cab';
    cab.innerHTML = '<button type="button" class="btn" data-lf="voltar">← Voltar à lista</button><div class="ficha-tit"><small>' + esc(sub) + '</small><b>' + esc(titulo) + '</b></div>';
    formP.prepend(cab);
    $('[data-lf="voltar"]', cab).onclick = () => { voltar(); window.scrollTo(0, 0); };
    const rod = [...formP.querySelectorAll('.rodape-form')].pop(); if (rod) rod.classList.add('ficha-rodape');
  }
  /** telas de lançamento: cabeçalho do documento, itens e rodapé fixo com Gravar */
  function estiloDocumento(el) {
    const rod = [...el.children].find(x => x.classList.contains('rodape-form'));
    const pain = [...el.children].filter(x => x.classList.contains('painel'));
    if (!rod || !pain.length) return;
    el.classList.add('tela-doc');
    rod.classList.add('doc-rodape');
    if (!pain[0].querySelector(':scope > .doc-tit')) pain[0].insertAdjacentHTML('afterbegin', '<h4 class="doc-tit">Dados do documento</h4>');
    const hi = [...el.children].find(x => x.tagName === 'H3' && /^Itens/.test(x.textContent.trim())); if (hi) hi.classList.add('doc-tit-itens');
  }
  // as telas de operação se redesenham sozinhas: o ajuste visual vai junto de cada desenho
  const ajustarApos = (f, aj) => function () { const r = f.apply(this, arguments); try { aj.apply(this, arguments); } catch (e) { console.error(e); } return r; };
  renderLancar = ajustarApos(renderLancar, (tela, alvo) => { const el = alvo || $('#aba-' + tela); if (el) { estiloDocumento(el); if (tela === 'epi') epiEnxuta(el); } });
  /** Entrega de EPI (S02/S03) enxuta: pessoa → material → motivo; data, responsável, centro de custo, justificativa e
   *  observação ficam em "Mais dados". Só muda a ordem dos campos que o lançamento já montou (os ids são os mesmos). */
  function epiEnxuta(el) {
    const L = UI.lanc, pain = [...el.children].filter(x => x.classList.contains('painel'));
    if (!['S02', 'S03'].includes(L.mov) || pain.length < 2 || !$('#lPessoa', el)) return;
    el.classList.add('epi-enxuta');
    const campo = id => { const x = $('#' + id, el); return x && x.closest('.campo'); };
    const resp = $('input[readonly]', pain[0]), extras = [campo('lData'), resp && resp.closest('.campo'), campo('lDest'), campo('lJust'), campo('lObs')].filter(Boolean);
    const nota = el.querySelector(':scope > p.nota'), rod = el.querySelector(':scope > .rodape-form'), hItens = el.querySelector(':scope > .doc-tit-itens');
    $('.doc-tit', pain[0]).textContent = 'Quem recebe';
    if (hItens) hItens.textContent = 'Material';
    // quem recebe: matrícula e função embaixo do nome; escolhida a pessoa, o cursor vai para o material
    if (L.mov === 'S02') {
      campo('lPessoa').insertAdjacentHTML('beforeend', '<span class="nota" id="epiPes"></span>');
      const mostra = () => { const p = C.pessoas.find(x => x.nome === $('#lPessoa').value); $('#epiPes').textContent = p ? detPessoa(p) : 'Digite o nome ou a matrícula, ou leia o crachá'; };
      mostra();
      $('#lPessoa').addEventListener('change', () => { mostra(); if ($('#lPessoa').value && !$('#iMat').value) $('#iMat').focus(); });
    }
    // quantidade com − e +, começando em 1
    const iq = $('#iQ', el), passo = d => { iq.value = Math.max(1, (num(iq.value) || (d > 0 ? 0 : 1)) + d); iq.dispatchEvent(new Event('input', { bubbles: true })); };
    iq.insertAdjacentHTML('beforebegin', '<button class="btn q-passo" type="button" data-qp="-1" aria-label="Diminuir a quantidade">−</button>');
    iq.insertAdjacentHTML('afterend', '<button class="btn q-passo" type="button" data-qp="1" aria-label="Aumentar a quantidade">+</button>');
    iq.closest('.campo').classList.add('epi-q');
    if ($('#iAdd', el)) $('#iAdd', el).textContent = 'Adicionar outro material';
    $$('[data-qp]', el).forEach(b => b.onclick = () => passo(+b.dataset.qp));
    $('#iMat', el).addEventListener('input', () => { if (matDoTexto($('#iMat').value) && !iq.value) { iq.value = 1; iq.dispatchEvent(new Event('input', { bubbles: true })); } });
    // motivo em botões (o select continua lá, escondido, com o valor)
    const cm = campo('lMotivo');
    if (cm) {
      const s = $('#lMotivo', el), pm = document.createElement('div');
      pm.className = 'painel epi-motivo'; pm.innerHTML = '<h4 class="doc-tit">Motivo <span class="obr">*</span></h4><div class="op-botoes" role="group" aria-label="Motivo da entrega"></div>';
      s.classList.add('oculto'); s.dataset.semBusca = '1'; pm.appendChild(s); cm.remove(); rod.before(pm);
      const des = () => { $('.op-botoes', pm).innerHTML = MOTIVOS_EPI.map(x => '<button type="button" class="btn' + (s.value === x ? ' prim' : '') + '" aria-pressed="' + (s.value === x) + '" data-mt="' + esc(x) + '">' + esc(x) + '</button>').join(''); $$('[data-mt]', pm).forEach(b => b.onclick = () => { s.value = b.dataset.mt; des(); const f = $('[data-mt="' + b.dataset.mt + '"]', pm); if (f) f.focus({ preventScroll: true }); }); };
      des();
    }
    // devolução do anterior (EPI higienizável): acompanha pessoa, material, quantidade e motivo
    if (L.mov === 'S02') {
      const dv = document.createElement('div'); dv.className = 'painel epi-dev oculto'; rod.before(dv); L.devs = L.devs || {};
      const desenha = () => { if (!document.body.contains(dv) || UI.lanc !== L) return; const m = matDoTexto($('#iMat').value), q = num($('#iQ').value) || 1;
        desenharDev(dv, L.devs, { pessoa: $('#lPessoa').value, motivo: $('#lMotivo').value, itens: L.itens.concat(m ? [{ codigo: m.cod, quantidade: q }] : []) }); };
      ['input', 'change', 'click'].forEach(ev => el.addEventListener(ev, e => { if (!dv.contains(e.target)) setTimeout(desenha, 0); }));
      desenha();
    }
    // mais dados
    const md = document.createElement('details'); md.className = 'painel mais-dados';
    md.innerHTML = '<summary><span><b>Mais dados</b> <span id="epiMais"></span></span>' + svg('seta', 16) + '</summary><div class="form-grade"></div>';
    extras.forEach(x => $('.form-grade', md).appendChild(x)); if (nota) md.appendChild(nota);
    rod.before(md);
    const resumo = () => { const d = $('#lData').value; $('#epiMais').textContent = '· ' + (!d ? 'sem data' : d === hojeStr() ? 'hoje' : '⚠ ' + fmtD(d)) + ' · ' + C.eu.nome + ($('#lJust').value.trim() || $('#lObs').value.trim() ? ' · com observação' : ''); };
    md.addEventListener('input', resumo); resumo();
    md.open = $('#lData').value !== hojeStr() || !!$('#lJust').value.trim() || !!$('#lObs').value.trim() || (!!$('#lDest') && !$('#lDest').value);
    $('#lGravar').textContent = assinaEpi() ? 'Assinar e entregar' : 'Entregar';
    if (tarefasEpiLig()) { $('#lGravar').insertAdjacentHTML('beforebegin', '<button class="btn" type="button" id="lDepois" title="Reserva o material e põe na fila WMS → Tarefas → EPI">Deixar para depois</button>'); $('#lDepois').onclick = e => gravarLanc(e.target, 'epi', null, true); }
  }
  renderRequisicao = ajustarApos(renderRequisicao, () => {
    const el = $('#aba-requisicao'); if (!exigeAprovacao()) return;
    const formP = [...el.children].find(x => x.classList.contains('painel') && /Nova solicitação/.test((x.querySelector('h3') || {}).textContent || ''));
    const n = C.solicitacoes.length;
    if (UI.reqNova && n > UI.reqNova.n) UI.reqNova = null; // enviou: volta para a lista
    if (!formP) return;
    if (UI.reqNova) return modoDocumento(el, formP, 'Requisição de material', 'Nova solicitação', () => { UI.reqNova = null; renderRequisicao(); });
    formP.remove();
    barraLista([...el.children].find(x => x.matches('p.nota')) || el.firstElementChild, 'after', [['+ Nova solicitação', () => { UI.reqNova = { n }; renderRequisicao(); window.scrollTo(0, 0); }, 1]]);
  });
  renderFerramentas = ajustarApos(renderFerramentas, () => {
    const el = $('#aba-' + UI.aba); if (!el || !ABA_EMP[UI.aba]) return;
    const F = UI.ferr, sub = el.querySelector(':scope > .sub-abas'), temNovo = sub && sub.querySelector('[data-fv="novo"]');
    if (sub) sub.remove();
    if (F.vista === 'abertos' && temNovo) barraLista(el.querySelector(':scope > .filtros') || el.querySelector(':scope > .kpis'), 'before', [['+ Novo empréstimo', () => { F.vista = 'novo'; renderFerramentas(); sincronizarNav(); window.scrollTo(0, 0); }, 1]]);
    if (F.vista === 'novo') {
      const kp = el.querySelector(':scope > .kpis'); if (kp) kp.classList.add('oculto');
      const h2 = el.querySelector(':scope > h2.secao');
      const cab = document.createElement('div'); cab.className = 'ficha-cab doc-voltar';
      cab.innerHTML = '<button type="button" class="btn">← Voltar à lista</button><div class="ficha-tit"><small>' + esc(h2 ? h2.textContent : '') + '</small><b>Novo empréstimo</b></div>';
      if (h2) { h2.classList.add('oculto'); h2.after(cab); } else el.prepend(cab);
      cab.querySelector('button').onclick = () => { F.vista = 'abertos'; renderFerramentas(); sincronizarNav(); window.scrollTo(0, 0); };
      el.classList.add('tela-doc');
      const rod = [...el.querySelectorAll('.rodape-form')].pop(); if (rod) rod.classList.add('doc-rodape');
    }
  });
  renderFechamento = ajustarApos(renderFechamento, () => {
    const el = $('#aba-fechamento'); const ps = [...el.children].filter(x => x.classList.contains('painel'));
    const t = el.querySelector(':scope > #tFech');
    if (ps.length && t) barraLista(t, 'before', [], ps);
  });
  renderInventario = ajustarApos(renderInventario, () => {
    const el = $('#aba-inventario'), ks = [...el.children];
    const hAbrir = ks.find(x => x.matches('h2.secao') && /Abrir inventário/.test(x.textContent));
    if (!hAbrir) return;
    const pAbrir = hAbrir.nextElementSibling; if (!pAbrir || !pAbrir.classList.contains('painel')) return;
    const andamento = ks.find(x => x.classList.contains('painel')), sinal = andamento && andamento !== pAbrir ? andamento.textContent : '';
    if (UI.invNovo && UI.invNovo.sinal !== sinal) UI.invNovo = null; // abriu: volta para a lista
    if (UI.invNovo) { hAbrir.remove(); pAbrir.insertAdjacentHTML('afterbegin', '<h3>Abrir inventário</h3>'); return modoDocumento(el, pAbrir, 'Inventário', 'Abrir inventário', () => { UI.invNovo = null; renderInventario(); }); }
    hAbrir.remove(); pAbrir.remove();
    barraLista(el.querySelector(':scope > h2.secao') || el.firstElementChild, 'after', [['+ Abrir inventário', () => { UI.invNovo = { sinal }; renderInventario(); window.scrollTo(0, 0); }, 1]]);
  });
  /** cadastro do EPI higienizável: cria o item higienizado junto (sugere descrição, família e código; a mesma conta de criarHigienizado_ no Code.gs) ou usa um já cadastrado */
  function ligarHigCad(E) {
    const modeloDe = c => String(c).split('-').slice(0, 2).join('-'), tocou = {};
    const usado = E && C.mats.some(m => m.cod !== E.cod && m.volta === E.cod); // já é o higienizado de outro
    const dados = () => { const fam = E ? E.fam : $('#cFam').value, mod = E ? modeloDe(E.cod) : $('#cModelo').value, vari = E ? E.cod.split('-').slice(2).join('-') : $('#cVar').value.trim().toUpperCase();
      return { fam, mod, vari, irmao: mod ? C.mats.find(m => m.cod !== (E || {}).cod && modeloDe(m.cod) === mod && m.volta && m.volta !== m.cod) : null }; };
    const ver = () => {
      const D = dados(), epi = ehEPI(D.fam), h = epi && $('#cHig').checked, irV = D.irmao && D.irmao.volta, misto = irV && irV.split('-').length < 3;
      if (!tocou.cHigModo) { $('#cHigModo').value = E && E.volta ? (E.volta === E.cod ? 'mesmo' : 'usar') : usado ? 'mesmo' : misto ? 'usar' : 'criar'; if (!(E && E.volta) && misto && !tocou.cVolta) { $('#cVolta').value = irV; custo(); } }
      if (!tocou.cHigFam) { const o = irV ? D.irmao : C.mats.find(m => m.fam === D.fam && m.volta && m.volta !== m.cod); $('#cHigFam').value = o && C.mapa[o.volta] ? C.mapa[o.volta].fam : D.fam; }
      const modo = $('#cHigModo').value, cria = h && modo === 'criar', cada = D.vari && $('#cHigTam').value === 'cada';
      const d0 = $('#cDesc').value.trim().toUpperCase(), semTam = d0.replace(/\s*\(?\bTAM(ANHO)?\b\.?\s*[^\s)]+(\s+INFORMADO)?\)?/g, '').trim();
      if (!tocou.cHigDesc) $('#cHigDesc').value = d0 ? (D.vari && !cada ? semTam : d0) + ' - USADO HIGIENIZADO' + (D.vari && !cada ? ' (TAMANHOS DIVERSOS)' : '') : '';
      const mostra = (a, v) => $$('[data-' + a + ']').forEach(x => x.classList.toggle('oculto', !v));
      mostra('hig', epi); mostra('higs', h); mostra('hign', cria); mostra('higt', cria && !!D.vari); mostra('higu', h && modo === 'usar'); mostra('higc', h && modo !== 'mesmo');
      const pf = (C.familias.find(f => f.nome === $('#cHigFam').value) || {}).prefixo || '', n = l => l.reduce((a, c) => { const p = c.split('-'); return p[0] === pf ? Math.max(a, parseInt(p[1], 10) || 0) : a; }, 0);
      const base = cada && irV && irV.split('-').length > 2 && irV.split('-')[0] === pf ? modeloDe(irV) : pf + '-' + String(n(C.mats.map(m => m.cod).concat($('#cPrev').textContent.trim())) + 1).padStart(3, '0');
const cod = pf && D.fam ? base + (cada ? '-' + D.vari : '') : '', ja = cod && C.mapa[cod];
      $('#cHigPrev').textContent = cod || '—'; $('#cHigPrevQ').classList.toggle('erro', !!ja);
      $('#cHigPrevN').textContent = !cod ? 'Escolha a família' : ja ? 'Código já existe: ' + ja.desc : 'Criado ao salvar, com saldo zero e a mesma unidade e CA';
      $('#cHigNota').textContent = modo === 'criar' ? 'O usado não se mistura com o novo' : modo === 'usar' ? '' : 'O usado volta no mesmo código do novo, com o valor de novo';
    };
    const custo = () => { const m = C.mapa[$('#cVolta').value]; $('#cHigC').value = m && m.uc > 0 ? m.uc.toFixed(2) : ''; };
    ['cHigModo', 'cHigFam', 'cHigDesc', 'cVolta'].forEach(i => ['input', 'change'].forEach(ev => $('#' + i).addEventListener(ev, e => { if (e.isTrusted || i !== 'cHigDesc') tocou[i] = 1; })));
    $('#cVolta').addEventListener('change', custo); custo();
    ['cHig', 'cHigModo', 'cHigFam', 'cHigTam', 'cModelo'].forEach(i => { if ($('#' + i)) $('#' + i).addEventListener('change', ver); });
    ['cDesc', 'cVar'].forEach(i => { if ($('#' + i)) $('#' + i).addEventListener('input', () => setTimeout(ver, 0)); });
    new MutationObserver(ver).observe($('#cPrev'), { childList: true, characterData: true, subtree: true }); // o código do novo mudou: o do higienizado pode mudar junto
    ver(); return ver;
  }
  /** seções com atalhos na ficha do material (move os campos que já existem, sem mudar ids nem eventos) */
  function secoesFicha(formP, cab) {
    if (!formP.querySelector('#cDesc') || !formP.querySelector('#cUn')) return;
    const grade = formP.querySelector('.form-grade'); if (!grade) return;
    const campo = id => { const x = formP.querySelector('#' + id); return x && (x.closest('.campo') || x.closest('.marcas') || x); };
    const SEC = [
      ['Dados gerais', ['cDesc', 'cFam', 'cModelo', 'cVar', 'cUn', 'cObs', 'cAtivo']],
      ['EPI / CA', ['cCA', 'caRes']],
      ['Higienização', ['cHig', 'cHigModo', 'cHigPrev', 'cHigDesc', 'cHigFam', 'cHigTam', 'cVolta', 'cHigC']],
      ['Estoque e reposição', ['cUC', 'cMin', 'cMax', 'cPrazo', 'cVal']],
      ['Empréstimo e controle periódico', ['cCtl', 'cPer', 'cChk']]
    ];
    const frag = document.createDocumentFragment(), chips = [];
    SEC.forEach(([nome, ids], i) => {
      const els = [...new Set(ids.map(campo).filter(Boolean))];
      if (!els.length) return;
      const sec = document.createElement('section'); sec.className = 'ficha-sec'; sec.id = 'fs' + i;
      sec.innerHTML = '<h4>' + esc(nome) + '</h4><div class="form-grade ' + esc(grade.className.replace('form-grade', '')) + '"></div>';
      els.forEach(x => sec.lastChild.appendChild(x));
      frag.appendChild(sec); chips.push([sec.id, nome, sec]);
    });
    const resto = [...grade.children], cls = grade.className;
    grade.replaceWith(frag);
    // o que sobrou: antes do 1º título vai para "Dados gerais"; cada .campo-titulo (Armazenagem, Estratégia…) abre uma seção
    let alvo = chips[0] && chips[0][2].lastChild;
    resto.forEach(x => {
      if (x.classList.contains('campo-titulo')) {
        const sec = document.createElement('section'); sec.className = 'ficha-sec'; sec.id = 'fs' + chips.length;
        sec.innerHTML = '<div class="' + esc(cls) + '"></div>';
        sec.prepend(x); x.classList.add('ficha-sec-tit');
        const ult = chips.length ? chips[chips.length - 1][2] : null;
        (ult || formP.querySelector('.ficha-cab')).after(sec);
        chips.push([sec.id, (x.firstChild && x.firstChild.textContent || 'Mais').trim(), sec]); alvo = sec.lastChild; return;
      }
      if (alvo) alvo.appendChild(x);
    });
    const nav = document.createElement('div'); nav.className = 'ficha-atalhos';
    nav.innerHTML = chips.map(c => '<button type="button" data-fs="' + c[0] + '">' + esc(c[1]) + '</button>').join('');
    cab.after(nav);
    $$('[data-fs]', nav).forEach(b => b.onclick = () => { const s = document.getElementById(b.dataset.fs); if (s) window.scrollTo({ top: s.getBoundingClientRect().top + window.scrollY - (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--cab-h')) || 60) - 60, behavior: 'smooth' }); });
    // seção só com campos ocultos some; volta quando a família escolhida mostra os campos (ex.: empréstimo e controle periódico)
    const verSecoes = () => $$('.ficha-sec', formP).forEach(s => {
      const g = s.querySelector('.form-grade'); if (!g || !g.children.length) return;
      const vazia = [...g.children].every(x => x.classList.contains('oculto')), b = $('[data-fs="' + s.id + '"]', nav);
      s.classList.toggle('oculto', vazia); if (b) b.classList.toggle('oculto', vazia);
    });
    verSecoes();
    formP.addEventListener('change', () => setTimeout(verSecoes, 0));
  }
  /** listas com cabeçalho congelado: a 1ª tabela da tela ocupa a altura que sobra até o fim da janela e rola por dentro,
   *  assim a página quase não rola e o cabeçalho da tabela fica sempre à vista. As de baixo ficam com a altura da janela (CSS). */
  function ajustarListas() {
    $$('.aba.ativa .tab-wrap').forEach(w => {
      if (w.closest('.modal, .ficha')) return;
      w.style.maxHeight = '';
      if (w.classList.contains('com-cartao')) return; // cartões: a página rola inteira
      const topo = w.getBoundingClientRect().top + window.scrollY, livre = Math.floor(window.innerHeight - topo - 24);
      if (livre >= 320 && w.scrollHeight > livre) w.style.maxHeight = livre + 'px';
    });
  }
  /** Celular: tabela que não cabe na largura vira cartões (um por linha, com o título da coluna em cada campo), sem rolagem lateral.
   *  O CSS da classe .cartao faz o desenho; aqui só se decide quais tabelas e se marcam os campos. */
  const CELULAR = window.matchMedia('(max-width: 760px)');
  function cartoes() {
    const cel = CELULAR.matches;
    // prévia de etiqueta maior que a tela: reduz para caber (só na tela; a impressão não muda)
    $$('#app main .ev, #modal .ev').forEach(ev => {
      const e = /scale/.test(ev.parentElement.style.transform) ? ev.parentElement.parentElement : ev; // a caixa que já traz a escala da prévia
      e.style.zoom = ''; if (!cel) return;
      const livre = e.parentElement.clientWidth - 4, w = e.getBoundingClientRect().width;
      if (w > livre && livre > 60) e.style.zoom = (livre / w).toFixed(3);
    });
    $$('#app main table, #modal table').forEach(t => {
      if (t.closest('.sem-cartao, .previa, .cx-previa')) return;
      const ths = t.tHead && t.tHead.rows.length === 1 ? [...t.tHead.rows[0].cells] : null;
      if (!ths) { if (cel) t.classList.add('tab-cel'); return; }
      const caixa = t.closest('.tab-wrap') || t.parentElement;
      if (!cel) { if (t.classList.contains('cartao')) { t.classList.remove('cartao'); caixa.classList.remove('com-cartao'); } return; }
      if (t.classList.contains('cartao')) return;
      // até 4 colunas, sem texto longo e cabendo na caixa: continua tabela
      const larg = document.documentElement.clientWidth, longo = ths.length > 2 && [...t.rows].some(l => [...l.cells].some(c => c.textContent.length > 70));
      if (ths.length <= 4 && !longo && t.scrollWidth <= caixa.clientWidth + 1 && t.getBoundingClientRect().right <= larg) return;
      const tit = ths.map(th => th.classList.contains('th-sel') ? '' : ((th.firstChild && th.firstChild.nodeType === 3 ? th.firstChild.nodeValue : th.textContent) || '').replace(/[▲▼\u200b]/g, '').trim());
      const linhas = [...t.tBodies].concat(t.tFoot ? [t.tFoot] : []).reduce((a, b) => a.concat([...b.rows]), []);
      const cheias = linhas.filter(l => l.cells.length === ths.length);
      // largura de cada campo no cartão pelo conteúdo da coluna: curto (1/3), médio (1/2) ou linha inteira
      const texto = td => td.textContent.replace(/\s+/g, ' ').trim();
      const tam = ths.map((th, i) => {
        if (cheias.some(l => l.cells[i].querySelector('button, select, textarea, input:not([type=checkbox]):not([type=number])'))) return 'ct-g';
        const cp = cheias.slice(0, 120).map(l => texto(l.cells[i]).length).sort((x, y) => x - y), mx = cp[Math.floor((cp.length - 1) * .9)] || 0; // 90% das linhas: um texto fora do comum não alarga a coluna
        return mx <= 12 && tit[i].length <= 16 ? 'ct-p' : mx <= 22 ? 'ct-m' : 'ct-g';
      });
      const prim = ths.findIndex((th, i) => tit[i] && !/^(foto|#|linha)$/i.test(tit[i]));
      cheias.forEach(l => [...l.cells].forEach((td, i) => {
        if (tit[i] && !(i === prim + 1 && /^(material|descrição|nome|centro de custo)$/i.test(tit[i]))) td.dataset.rot = tit[i]; // a descrição logo abaixo do código dispensa o título
        const v = texto(td), vivo = td.querySelector('button, input, select, img, svg, textarea');
        td.classList.add(i === prim ? 'ct-tit' : tam[i]);
        if (!vivo && (v === '' || v === '—' || v === '-')) td.classList.add('ct-vz');
      }));
      t.classList.add('cartao'); caixa.classList.add('com-cartao');
      // o cabeçalho some: a ordem e o "selecionar todos" vão para uma barra em cima dos cartões
      const ord = ths.filter(th => th.dataset.t && !th.classList.contains('sem-ordem')), sel = t.tHead.querySelector('[data-selall]');
      if ((ord.length && linhas.length > 1 || sel) && !(caixa.previousElementSibling && caixa.previousElementSibling.classList.contains('ord-cel'))) {
        const at = ths.find(th => /[▲▼]/.test(th.textContent)), b = document.createElement('div'); b.className = 'ord-cel';
        b.innerHTML = (sel ? '<label class="ord-sel"><input type="checkbox"' + (sel.checked ? ' checked' : '') + '> Todos</label>' : '') +
          (ord.length ? '<label>Ordenar por <select>' + (at ? '' : '<option value="">—</option>') + ord.map(th => '<option value="' + th.dataset.c + '"' + (th === at ? ' selected' : '') + '>' + esc(tit[ths.indexOf(th)]) + '</option>').join('') + '</select></label>' +
            (at ? '<button type="button" class="btn peq" aria-label="Inverter a ordem">' + (/▲/.test(at.textContent) ? '▲' : '▼') + '</button>' : '') : '');
        caixa.before(b);
        const s = b.querySelector('select'), inv = b.querySelector('button'), ck = b.querySelector('input');
        if (s) { s.dataset.semBusca = '1'; s.onchange = () => { const th = ord.find(x => x.dataset.c === s.value); if (th) th.click(); }; }
        if (inv) inv.onclick = () => at.click();
        if (ck) ck.onchange = () => sel.click();
      }
    });
  }
  let _ajL = 0;
  const pedirAjusteListas = () => { cancelAnimationFrame(_ajL); _ajL = requestAnimationFrame(() => { cartoes(); ajustarListas(); }); };
  try { const ob = new MutationObserver(pedirAjusteListas); [document.querySelector('#app main'), $('#modal')].forEach(x => ob.observe(x, { childList: true, subtree: true })); } catch (e) { }
  window.addEventListener('resize', pedirAjusteListas);
  // ------------------------------------------------------------------ ARQUIVOS (Gestão): última versão para baixar
  const ARQ_ACEITA = '.pdf,.ppt,.pptx,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.webp';
  const ARQ_TIPO = { pdf: 'PDF', ppt: 'PowerPoint', pptx: 'PowerPoint', doc: 'Word', docx: 'Word', xls: 'Excel', xlsx: 'Excel' };
  const arqTipo = e => ARQ_TIPO[e] || 'Imagem';
  const arqTam = b => (b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.ceil(b / 1024) + ' KB');
  const arqData = s => new Date(s).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  async function arqCarregar() {
    const A = UI.arq, us = chaveUs(); A.lendo = true;
    const r = await enviar('arqListar', {}); A.lendo = false;
    if (!C || chaveUs() !== us) return;
    A.em = Date.now(); A.us = us; A.erro = r.ok ? '' : (r.erro || 'Não foi possível carregar os arquivos.'); if (r.ok) A.d = r;
    if (UI.aba === 'arquivos') renderArquivos();
  }
  function renderArquivos() {
    const el = $('#aba-arquivos'), A = UI.arq = UI.arq || { busca: '', cat: '' };
    if (A.us !== chaveUs()) A.d = null;
    if (!A.lendo && (!A.em || A.us !== chaveUs() || Date.now() - A.em > 30000)) arqCarregar();
    const D = A.d;
    if (!D) { el.innerHTML = '<h2 class="secao">Arquivos</h2><div class="vazio">' + (A.erro && !A.lendo ? esc(A.erro) : 'Carregando arquivos…') + '</div>'; return; }
    const ps = norm(A.busca).split(/\s+/).filter(Boolean);
    const lista = D.arquivos.filter(a => (!A.cat || a.categoria === A.cat) && ps.every(p => norm(a.nome + ' ' + a.descricao).includes(p)));
    const t = tabela('tArq', [
      { t: 'Arquivo', k: a => a.nome, h: a => '<strong>' + esc(a.nome) + '</strong><br><span class="nota">' + esc([a.descricao, arqTipo(a.atual.ext) + ' · ' + arqTam(a.atual.tamanho)].filter(Boolean).join(' · ')) + '</span>' },
      { t: 'Categoria', k: a => a.categoria, h: a => esc(a.categoria) },
      { t: 'Versão', num: 1, k: a => a.atual.versao, h: a => a.atual.versao },
      { t: 'Atualizado', k: a => a.atual.em, h: a => arqData(a.atual.em) + ' <span class="nota">' + esc(a.atual.por) + '</span>' },
      { t: '', h: a => '<button class="btn peq prim" type="button" data-arqb="' + a.id + '">Baixar</button>' + (D.grava ? ' <button class="btn peq" type="button" data-arqn="' + a.id + '">Nova versão</button> <button class="btn peq" type="button" data-arqe="' + a.id + '">Editar</button>' : '') }
    ], lista, { ordem: { c: 0, d: 1 } });
    el.innerHTML = '<h2 class="secao">Arquivos</h2>' +
      '<div class="filtros"><div class="campo" style="flex:1;min-width:200px"><label for="arBusca">Buscar</label><input type="search" id="arBusca" value="' + esc(A.busca) + '" placeholder="Nome ou descrição…"></div>' +
      '<div class="campo"><label for="arCat">Categoria</label><select id="arCat"><option value="">Todas</option>' + D.categorias.map(c => '<option' + (c === A.cat ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select></div>' +
      (D.grava ? '<button class="btn prim" type="button" id="arNovo">+ Novo arquivo</button>' : '') + '</div>' +
      (lista.length ? t.html : '<div class="vazio">' + (D.arquivos.length ? 'Nenhum arquivo neste filtro.' : 'Nenhum arquivo cadastrado ainda.') + '</div>') +
      (D.grava ? '<p class="nota">Espaço usado: ' + arqTam(D.usado) + ' de ' + arqTam(D.limite) + ', contando as versões anteriores.</p>' : '');
    ligarTabela(el, t);
    const b = $('#arBusca'), de = id => D.arquivos.find(a => a.id === +id);
    b.oninput = () => { A.busca = b.value; const pos = b.selectionStart; renderArquivos(); const nb = $('#arBusca'); nb.focus(); nb.setSelectionRange(pos, pos); };
    $('#arCat').onchange = e => { A.cat = e.target.value; renderArquivos(); };
    if ($('#arNovo')) $('#arNovo').onclick = () => arqJanela(null);
    $$('[data-arqb]', el).forEach(x => x.onclick = () => { const a = de(x.dataset.arqb); arqBaixar(a, a.atual, x); });
    $$('[data-arqn]', el).forEach(x => x.onclick = () => arqJanela(de(x.dataset.arqn)));
    $$('[data-arqe]', el).forEach(x => x.onclick = () => arqEditar(de(x.dataset.arqe)));
  }
  async function arqBaixar(a, v, bt) {
    const txt0 = bt.textContent; bt.disabled = true;
    try {
      const partes = [];
      for (let n = 0; n < v.partes; n++) {
        bt.textContent = 'Baixando ' + Math.round(n / v.partes * 100) + '%';
        const r = await enviar('arqBaixar', { versao: v.id, n });
        if (!r.ok) { toast(r.erro || 'Não foi possível baixar.', 'erro'); if (!r.sessao) arqCarregar(); return; }
        partes.push(Uint8Array.from(atob(r.dados), c => c.charCodeAt(0)));
      }
      const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob(partes, { type: v.ext === 'pdf' ? 'application/pdf' : 'application/octet-stream' }));
      l.download = a.nome.replace(/[\\/:*?"<>|]+/g, '-') + ' - v' + v.versao + '.' + v.ext;
      document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(l.href), 60000);
    } finally { bt.disabled = false; bt.textContent = txt0; }
  }
  const arqCampos = a => '<div class="campo largo"><label for="arNome">Nome <span class="obr">*</span></label><input type="text" id="arNome" maxlength="120" value="' + esc(a ? a.nome : '') + '" placeholder="Ex.: Como requisitar material"></div>' +
    '<div class="campo"><label for="arCateg">Categoria <span class="obr">*</span></label><select id="arCateg"><option value="">Escolha…</option>' + UI.arq.d.categorias.map(c => '<option' + (a && a.categoria === c ? ' selected' : '') + '>' + esc(c) + '</option>').join('') + '</select></div>' +
    '<div class="campo largo"><label for="arDesc">Descrição</label><input type="text" id="arDesc" maxlength="300" value="' + esc(a ? a.descricao : '') + '"></div>';
  const arqLer = () => ({ nome: $('#arNome').value.trim(), categoria: $('#arCateg').value, descricao: $('#arDesc').value.trim() });
  /** a = null: arquivo novo; senão, nova versão do arquivo a */
  function arqJanela(a) {
    const prox = a && 1 + Math.max(a.atual.versao, ...a.outras.map(v => v.versao));
    abrirModal(a ? 'Nova versão · ' + a.nome : 'Novo arquivo', (a ? '<p>Versão atual: <strong>' + a.atual.versao + '</strong>. A nova será a <strong>' + prox + '</strong>.</p>' : '') +
      '<div class="form-grade">' + (a ? '' : arqCampos(null)) +
      '<div class="campo largo"><label for="arFile">Arquivo <span class="obr">*</span></label><input type="file" id="arFile" accept="' + ARQ_ACEITA + '"></div>' +
      (a ? '<div class="campo largo"><label for="arMudou">O que mudou</label><input type="text" id="arMudou" maxlength="200"></div>' : '') + '</div>' +
      '<p class="nota">PDF, PowerPoint, Word, Excel ou imagem, até 25 MB.' + (a ? ' Ficam guardadas as 2 versões anteriores.' : '') + '</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="arCanc">Cancelar</button><button class="btn prim" type="button" id="arOk">' + (a ? 'Enviar versão ' + prox : 'Enviar arquivo') + '</button></div>');
    let parar = false; UI.aoFecharModal = () => { parar = true; };
    $('#arCanc').onclick = fecharModal;
    $('#arOk').onclick = async ev => {
      const f = $('#arFile').files[0], d = a ? { id: a.id, mudou: $('#arMudou').value.trim() } : arqLer();
      if (!a && !d.nome) { toast('Informe o nome do arquivo.', 'erro'); return; }
      if (!a && !d.categoria) { toast('Escolha a categoria.', 'erro'); return; }
      if (!f) { toast('Escolha o arquivo.', 'erro'); return; }
      if (f.size > 25 * 1024 * 1024) { toast('Arquivo grande demais (máximo 25 MB).', 'erro'); return; }
      const bt = ev.target, txt0 = bt.textContent; bt.disabled = true; bt.textContent = 'Enviando…';
      try {
        let r = await enviar('arqIniciar', Object.assign(d, { arquivo: f.name, tamanho: f.size }));
        const ini = r;
        for (let n = 0; r.ok && n < ini.partes; n++) {
          if (parar) { toast('Envio cancelado.', 'erro'); return; }
          bt.textContent = 'Enviando ' + Math.round(n / ini.partes * 100) + '%';
          const dados = await new Promise((ok, erro) => { const rd = new FileReader(); rd.onload = () => ok(String(rd.result).replace(/^[^,]*,/, '')); rd.onerror = () => erro(rd.error); rd.readAsDataURL(f.slice(n * ini.bytesParte, (n + 1) * ini.bytesParte)); });
          r = await enviar('arqParte', { envio: ini.envio, n, dados });
        }
        if (parar) { toast('Envio cancelado.', 'erro'); return; }
        if (r.ok) r = await enviar('arqConcluir', { envio: ini.envio });
        if (!r.ok) { toast(r.erro || 'Não foi possível enviar.', 'erro'); return; }
        toast((a ? a.nome : d.nome) + ': versão ' + r.versao + ' disponível.'); UI.aoFecharModal = null; if (!parar) fecharModal(); await arqCarregar();
      } catch (e) { toast('Não foi possível ler o arquivo. Escolha-o de novo.', 'erro'); } finally { bt.disabled = false; bt.textContent = txt0; }
    };
  }
  function arqEditar(a) {
    abrirModal('Editar · ' + a.nome, '<div class="form-grade">' + arqCampos(a) + '</div>' +
      '<h4 style="margin:14px 0 6px">Versões guardadas</h4><div class="tab-wrap"><table class="arq-vers"><tbody>' + [a.atual].concat(a.outras).map((v, i) =>
        '<tr><td><strong>Versão ' + v.versao + '</strong>' + (i ? '' : ' <span class="selo ok">Atual</span>') + '<br><span class="nota">' + esc([arqData(v.em), v.por, arqTipo(v.ext) + ' ' + arqTam(v.tamanho), v.mudou].filter(Boolean).join(' · ')) + '</span></td>' +
        '<td><button class="btn peq" type="button" data-arvb="' + i + '">Baixar</button>' + (i ? ' <button class="btn peq" type="button" data-arvr="' + v.id + '">Voltar a esta</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<div class="rodape-form"><button class="btn perigo" type="button" id="arExc">Excluir arquivo</button><button class="btn" type="button" id="arCanc">Cancelar</button><button class="btn prim" type="button" id="arOk">Salvar</button></div>');
    const vs = [a.atual].concat(a.outras);
    const fazer = async (bt, acao, d, msg) => { bt.disabled = true; const r = await enviar(acao, Object.assign({ id: a.id }, d)); bt.disabled = false; if (!r.ok) { toast(r.erro || 'Não foi possível gravar.', 'erro'); return; } toast(msg); fecharModal(); await arqCarregar(); };
    $('#arCanc').onclick = fecharModal;
    $('#arOk').onclick = ev => fazer(ev.target, 'arqEditar', arqLer(), 'Arquivo atualizado.');
    $('#arExc').onclick = ev => { if (confirmar('Excluir "' + a.nome + '" e todas as versões? Não dá para desfazer.')) fazer(ev.target, 'arqExcluir', {}, 'Arquivo excluído.'); };
    $$('[data-arvb]').forEach(x => x.onclick = () => arqBaixar(a, vs[+x.dataset.arvb], x));
    $$('[data-arvr]').forEach(x => x.onclick = () => { const v = vs.find(y => y.id === +x.dataset.arvr); if (confirmar('Voltar "' + a.nome + '" para a versão ' + v.versao + '? Ela passa a ser a versão que todos baixam.')) fazer(x, 'arqRestaurar', { versao: v.id }, 'Versão ' + v.versao + ' é a atual.'); });
  }
  // ------------------------------------------------------------------ INÍCIO (atalhos e recentes)
  function renderInicio() {
    const el = $('#aba-inicio'), L = folhas(), porR = {}; L.forEach(x => { porR[x.r] = x; });
    const rec = ls.get('almoxRecentes:' + chaveUs(), []).map(r => porR[r] || (porR[r.split('/')[0]] && Object.assign({}, porR[r.split('/')[0]], { r }))).filter(Boolean).slice(0, 8);
    const h = new Date().getHours(), saud = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    const nAv = avisos().length;
    const card = x => '<button type="button" class="card-atalho" data-r="' + x.r + '"><span class="ic">' + svg(x.ico, 22) + '</span><span class="tx"><b>' + esc(x.rot) + '</b>' + (x.cam ? '<small>' + esc(x.cam) + '</small>' : '') + '</span></button>';
    el.innerHTML = '<div class="inicio-cab"><div><h2 class="inicio-ola">' + saud + ', ' + esc(String(C.eu.nome || '').split(' ')[0]) + '</h2><p class="nota">' + esc(C.cfg['Nome da operação'] || 'Almoxarifado') + ' · ' + fmtD(C.hoje) + '</p></div>' +
      '<button type="button" class="card-aviso' + (nAv ? ' tem' : '') + '" id="iniAvisos"><b>' + nAv + '</b><span>' + (nAv === 1 ? 'aviso precisa' : 'avisos precisam') + ' da sua ação</span></button></div>' +
      '<h3 class="inicio-tit">' + svg('relogio', 18) + ' Recentes</h3>' +
      (rec.length ? '<div class="cards-atalho">' + rec.map(card).join('') + '</div>' : '<p class="nota">As telas que você abrir aparecem aqui.</p>') +
      '<h3 class="inicio-tit">Todas as telas</h3><div class="cards-grupo">' + estruturaMenu().filter(g => g.itens).map(g =>
        '<div class="card-grupo"><div class="cg-cab">' + svg(g.ico, 20) + '<b>' + esc(g.rot) + '</b></div>' +
        g.itens.map(i => i.filhos && i.filhos.length > 1 ? '<details class="cg-pai"><summary class="cg-item">' + esc(i.rot) + svg('seta', 13) + '</summary>' + i.filhos.filter(f => !f.oculto).map(f => '<button type="button" class="cg-item cg-neto" data-r="' + f.r + '">' + esc(f.rot) + '</button>').join('') + '</details>'
          : '<button type="button" class="cg-item" data-r="' + (i.filhos && i.filhos.length ? i.filhos[0].r : i.r) + '">' + esc(i.rot) + '</button>').join('') + '</div>').join('') + '</div>';
    $$('[data-r]', el).forEach(b => b.onclick = () => irRota(b.dataset.r));
    $('#iniAvisos').onclick = e => { e.stopPropagation(); const s = $('#btnSino'); if (s) s.click(); };
  }
  // ------------------------------------------------------------------ estrutura geral
  function abrirModal(titulo, html, cls, travado) {
    $('#modal').innerHTML = '<div class="modal-fundo"' + (travado ? ' data-travado="1"' : '') + '><div class="modal ' + (cls || '') + '" role="dialog" aria-modal="true"><header><h3>' + esc(titulo) + '</h3>' + (travado ? '' : '<button class="fechar" type="button" aria-label="Fechar">×</button>') + '</header><div class="corpo">' + html + '</div></div></div>';
    if (!travado) {
      $('#modal .fechar').onclick = fecharModal;
      $('#modal .modal-fundo').onclick = e => { if (e.target.classList.contains('modal-fundo')) fecharModal(); };
    }
  }
  function fecharModal() { const cb = UI.aoFecharModal; UI.aoFecharModal = null; $('#modal').innerHTML = ''; if (cb) cb(); }
  /** Edição de um cadastro em janela: leva o painel de edição (o que tem "Cancelar edição") para um pop-up. */
  function edicaoEmJanela(el, redesenhar) {
    const aberta = $('#modal [data-edjanela]');
    const b = UI.edit && $('#cNovo', el), p = b && b.closest('.painel');
    if (!p) { if (aberta) { UI.aoFecharModal = null; $('#modal').innerHTML = ''; } return; }
    const h = $('h3', p), titulo = h ? h.textContent : 'Editar';
    UI.aoFecharModal = null;
    abrirModal(titulo, '<div data-edjanela="1"></div>');
    if (h) h.remove();
    p.classList.add('em-janela');
    $('#modal [data-edjanela]').appendChild(p);
    b.textContent = 'Cancelar';
    UI.aoFecharModal = () => { UI.edit = null; UI.cf = null; redesenhar(); };
    b.onclick = fecharModal;
  }
  document.addEventListener('keydown', e => { if (e.key !== 'Escape') return; if ($('#fotoZoom')) { $('#fotoZoom').remove(); return; } if (!$('#modal [data-travado]')) fecharModal(); });

  const RENDER = {
    inicio: renderInicio, painel: renderPainel, estoque: renderEstoque, movimentacoes: renderMov,
    entradas: () => renderLancar('entradas'), requisicao: renderRequisicao, separar: renderSeparar, entregar: renderEntregar, requisicoes: renderRequisicoes, epi: () => renderLancar('epi'), descarte: () => renderLancar('descarte'),
    transferencia: () => renderLancar('transferencia'), ferramentas: renderFerramentas, equipamentos: renderFerramentas, epc: renderFerramentas,
    higienizacao: renderHigienizacao, quimicos: renderQuimicos, fichaEpi: renderFichaEpi,
    inventario: renderInventario, cadastros: renderCadastros, administracao: renderAdmin, fechamento: renderFechamento, arquivos: renderArquivos,
    wmsMateriais: renderCadastros, wmsEnderecos: renderCadastros, wmsEstrategia: renderEstrategia, wmsHistorico: renderHistPos, wmsLayout: renderLayout, wmsTarefas: renderTarefas,
    armazenar: () => renderFilaTar('arm'), epiPedidos: () => renderFilaTar('epi'), tarefasFeitas: renderTarefasFeitas
  };
  const CAD_MOD = { materiais: 'cad_materiais', cas: 'cad_materiais', locais: 'cad_locais', pessoas: 'cad_pessoas', frentes: 'cad_pessoas', checklists: 'cad_materiais', destinos: 'cad_cc', familias: 'cad_familias' };
  const VISIVEL = {
    inicio: () => true, painel: () => verMod('painel'), estoque: () => verMod('estoque'), movimentacoes: () => verMod('movimentacoes'),
    entradas: () => verMod('entradas'), epi: () => verMod('epi'), descarte: () => verMod('descarte'), transferencia: () => verMod('transferencia'),
    requisicao: () => exigeAprovacao() ? verMod('requisicao') || verMod('solicitacoes') || pode('aprovar') : tarefasLig() ? verMod('requisicao') || pode('solicitar') : verMod('requisicao'),
    separar: () => tarefasLig() && (pode('saida') || gravaMod('tarefas')), entregar: () => tarefasLig() && pode('saida'),
    requisicoes: () => tarefasLig() && (verMod('requisicao') || verMod('tarefas') || pode('aprovar')),
    armazenar: () => verMod('tarefas') && (tarefasEntLig() || docsTar('arm').length > 0), epiPedidos: () => verMod('tarefas') && (tarefasEpiLig() || docsTar('epi').length > 0),
    wmsTarefas: () => ['separar', 'entregar', 'armazenar', 'epiPedidos'].some(x => VISIVEL[x]()),
    tarefasFeitas: () => verMod('tarefas') && (algumaTarefaLig() || C.tarefas.length > 0),
    ferramentas: () => verMod('ferramentas'), equipamentos: () => verMod('equipamentos'), epc: () => verMod('epc'), higienizacao: () => verMod('higienizacao'), quimicos: () => verMod('quimicos'),
    fichaEpi: () => (verMod('epi') || verMod('painel')) && C.mats.some(m => m.epi),
    inventario: () => verMod('inventario') || verMod('contagem') || pode('aprovarInventario'),
    cadastros: () => ['cas', 'pessoas', 'frentes', 'checklists', 'destinos', 'familias'].some(k => verMod(CAD_MOD[k])),
    wmsMateriais: () => verMod('cad_materiais'), wmsEnderecos: () => verMod('cad_locais') || verMod('cad_armazenagem'), wmsEstrategia: () => verMod('cad_armazenagem'), wmsHistorico: () => verMod('movimentacoes') || verMod('estoque'), wmsLayout: () => verMod('estoque'),
    fechamento: () => verMod('fechamento') || pode('fechar'), arquivos: () => true,
    administracao: () => ['usuarios', 'alertas', 'config', 'importacao'].some(verMod)
  };
  function montarNav() {
    if (!VISIVEL[UI.aba]()) UI.aba = 'inicio';
    $$('.aba').forEach(s => s.classList.toggle('ativa', s.id === 'aba-' + UI.aba));
    $('#usuarioTopo').innerHTML = htmlSino() + '<span class="us-wrap"><button type="button" class="us-btn" id="btnUs" aria-haspopup="true"><span class="us-ini">' + esc(String(C.eu.nome || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(x => x[0]).join('').toUpperCase()) + '</span><span class="quem"><strong>' + esc(C.eu.nome) + '</strong><br>' + esc(C.eu.perfil) + '</span></button>' +
      '<div class="us-pop oculto" id="usPop"><button type="button" id="btnAtualizar">' + svg('atualizar', 18) + 'Atualizar dados</button><button type="button" id="btnSenha">' + svg('chave', 18) + 'Trocar senha</button><button type="button" id="btnSair">' + svg('sair', 18) + 'Sair</button></div></span>';
    $('#btnInicio').classList.remove('oculto');
    $('#btnMenu').classList.remove('oculto'); $('#btnIrPara').classList.remove('oculto');
    ligarSino();
    $('#btnUs').onclick = e => { e.stopPropagation(); $('#usPop').classList.toggle('oculto'); };
    $('#btnSenha').onclick = () => { $('#usPop').classList.add('oculto'); trocarSenha(false); };
    $('#btnSair').onclick = sair;
    $('#btnAtualizar').onclick = async () => { $('#usPop').classList.add('oculto'); await recarregar(); toast('Dados atualizados.'); };
    desenharMenu(); atualizarMigalhas();
  }
  document.addEventListener('click', e => { const p = $('#usPop'); if (p && !p.classList.contains('oculto') && !e.target.closest('.us-wrap')) p.classList.add('oculto'); });
  function renderAba(a) { if (!C) return; RENDER[a](); if (a === UI.aba) sincronizarNav(); }
  // cada tela aberta vira um passo do histórico: o Voltar do navegador e do celular volta para a tela anterior
  const NAV = { pronto: false, voltando: false };
  function sincronizarNav() {
    const h = '#' + rotaAtual();
    if (NAV.pronto && !NAV.voltando && location.hash !== h) history.pushState(null, '', h); else history.replaceState(null, '', h);
    NAV.pronto = true; desenharMenu(); atualizarMigalhas();
  }
  window.addEventListener('popstate', () => {
    if (!C) return;
    const rota = rotaAtual(), ficar = () => history.pushState(null, '', '#' + rota);
    // o que está aberto por cima da tela fecha primeiro: câmera, foto, janela, menu e ficha
    if (window.camFechar && window.camFechar()) { ficar(); return; }
    if ($('#fotoZoom')) { ficar(); $('#fotoZoom').remove(); return; }
    if ($('#modal').firstChild) { ficar(); if (!$('#modal [data-travado]')) fecharModal(); return; }
    if ($('#menu').classList.contains('sobre')) { ficar(); fecharMenuSobre(); return; }
    const v = $('#aba-' + UI.aba + ' [data-lf="voltar"]');
    if (v && !/\/novo$/.test(rota)) { ficar(); v.click(); return; }
    const alvo = decodeURIComponent(location.hash.slice(1)) || 'inicio';
    NAV.voltando = true;
    try { irRota(RENDER[alvo.split('/')[0]] ? alvo : 'inicio'); if (rotaAtual() === rota && alvo !== rota) sincronizarNav(); } finally { NAV.voltando = false; }
  });
  function renderTudo() {
    $('#nomeOperacao').textContent = (TESTE || C.cfg['Ambiente'] === 'Testes' ? '[TESTE] ' : '') + (C.cfg['Nome da operação'] || 'Almoxarifado');
    const av = $('#avisoTeste');
    if (TESTE && C.cfg['Ambiente'] !== 'Testes') { av.textContent = CFG.nuvem ? 'ATENÇÃO: o endereço de testes está com a base marcada como PRODUÇÃO (Admin. → Configurações → Ambiente).' : 'ATENÇÃO: o endereço de testes está ligado a uma planilha marcada como PRODUÇÃO. Confira o apiUrlTeste em config.js e o parâmetro "Ambiente" da planilha de testes.'; av.classList.add('perigo'); av.classList.remove('oculto'); }
    else if (!TESTE && C.cfg['Ambiente'] === 'Testes') { av.textContent = CFG.nuvem ? 'ATENÇÃO: a base deste endereço está marcada como TESTES (Admin. → Configurações → Ambiente).' : 'ATENÇÃO: este endereço está ligado à planilha de TESTES. Os lançamentos não vão para a base real.'; av.classList.remove('oculto'); }
    $('#atualizadoEm').textContent = 'Atualizado ' + (DB.geradoEm ? fmtD(DB.geradoEm).slice(0, 5) + ' ' + String(DB.geradoEm).slice(11, 16) : '');
    renderAba(UI.aba);
  }
  function irPara(a) {
    if (!VISIVEL[a]()) return;
    if ($('#lData')) guardaLanc();
    if (UI.aba !== a && $('#aba-' + UI.aba)) $('#aba-' + UI.aba).innerHTML = ''; // evita ids repetidos entre telas
    UI.aba = a; UI.edit = null;
    $$('.aba').forEach(s => s.classList.toggle('ativa', s.id === 'aba-' + a));
    renderAba(a);
    posNavegar();
  }
  if (location.hash === '#lancar') history.replaceState(null, '', '#entradas');
  $('#btnInicio').innerHTML = svg('inicio', 22);
  $('#btnInicio').onclick = () => { fecharMenuSobre(); irPara('inicio'); };

  // dicas (tooltip)
  const dica = $('#dica');
  document.addEventListener('mousemove', e => {
    const alvo = e.target.closest('[data-dica]');
    if (!alvo) { dica.style.display = 'none'; return; }
    dica.textContent = alvo.dataset.dica;
    dica.style.display = 'block';
    const x = Math.min(e.clientX + 14, window.innerWidth - dica.offsetWidth - 8);
    dica.style.left = x + 'px'; dica.style.top = (e.clientY + 16) + 'px';
  });

  if (DEMO) $('#avisoDemo').classList.remove('oculto');
  if (TESTE) { $('#avisoTeste').classList.remove('oculto'); document.title = '[TESTE] ' + document.title; }
  const ini = decodeURIComponent((location.hash || '').slice(1)).split('/');
  if (RENDER[ini[0]]) { UI.aba = ini[0]; if (ini[1] && SUBROTA[ini[0]]) SUBROTA[ini[0]][1](ini[1]); }
  carregar();
})();
