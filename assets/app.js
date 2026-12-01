/* TPC · Controle de Estoque do Almoxarifado — front-end (GitHub Pages) */
(function () {
  'use strict';

  const CFG = window.ALMOX_CONFIG || {};
  const DEMO = !CFG.apiUrl;
  let DB = null;   // dados brutos da planilha
  let C = null;    // dados calculados
  const UI = {
    aba: 'painel', painel: { preset: '30', de: '', ate: '' }, famPainel: '',
    est: { busca: '', fam: '', sit: '', local: '' },
    mov: { preset: '', de: '', ate: '', tipo: '', fam: '', local: '', busca: '', estornados: false },
    adm: 'usuarios',
    lanc: { tipo: 'Saída', itens: [] },
    inv: { fam: '', local: '', cega: true, conferido: false, contagem: {}, just: {}, extras: [] },
    cad: 'materiais', edit: null,
    sort: {}
  };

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
  const brl = n => Number(n || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brlCurto = n => {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1e6) return 'R$ ' + (v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mi';
    if (Math.abs(v) >= 1e4) return 'R$ ' + (v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' mil';
    return brl(v);
  };
  const sim = v => String(v || '').trim().toLowerCase().startsWith('s');
  const pad = n => String(n).padStart(2, '0');
  const hojeStr = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const dataStr = v => String(v || '').slice(0, 10);
  const fmtD = s => { s = dataStr(s); return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; };
  const dias = (a, b) => Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 864e5);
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
  const podeLancar = () => ['entrada', 'saida', 'devolucao', 'ajuste', 'transferir'].some(pode);
  const PERM_TIPO = { 'Entrada': 'entrada', 'Saída': 'saida', 'Devolução': 'devolucao', 'Ajuste +': 'ajuste', 'Ajuste -': 'ajuste', 'Transferência': 'transferir' };
  const TIPOS_LANC = ['Entrada', 'Saída', 'Devolução', 'Transferência', 'Ajuste +', 'Ajuste -'];

  function toast(msg, tipo) {
    const d = document.createElement('div');
    d.className = 'msg ' + (tipo || 'ok');
    d.textContent = msg;
    $('#toast').appendChild(d);
    setTimeout(() => d.remove(), tipo === 'erro' ? 7000 : 4000);
  }

  function tipoClasse(t) {
    return { 'Entrada': 't-entrada', 'Saída': 't-saida', 'Devolução': 't-devolucao', 'Ajuste +': 't-ajuste', 'Ajuste -': 't-ajuste', 'Transferência': 't-transf' }[t] || '';
  }
  function seloSit(s) {
    const cls = { 'OK': 'ok', 'Repor': 'repor', 'Abaixo do mínimo': 'minimo', 'Zerado': 'zerado', 'Acima do máximo': 'maximo', 'Inativo': 'inativo', 'Parado': 'parado', 'Vencido': 'vencido', 'Vencendo': 'repor' }[s] || '';
    return '<span class="selo ' + cls + '">' + esc(s) + '</span>';
  }

  // ------------------------------------------------------------------ comunicação
  const token = () => localStorage.getItem('almox_token') || '';

  async function chamar(acao, dados) {
    try {
      if (DEMO) return window.ALMOX_DEMO.post(acao, dados, token());
      const r = await fetch(CFG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ acao, token: token(), dados }) });
      return await r.json();
    } catch (e) {
      return { ok: false, erro: 'Falha de comunicação com a planilha: ' + e.message };
    }
  }

  async function enviar(acao, dados) {
    const r = await chamar(acao, dados);
    if (r.sessao) { localStorage.removeItem('almox_token'); mostrarLogin(r.erro); }
    if (r.trocarSenha) trocarSenha(true);
    return r;
  }

  async function carregar() {
    if (!token()) { mostrarLogin(); return; }
    $('#carregando').classList.remove('oculto');
    $('#carregando').textContent = 'Carregando dados do almoxarifado…';
    const r = await enviar('dados', {});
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
    $('#btnAtualizar').classList.add('oculto');
    $('#atualizadoEm').textContent = '';
    const el = $('#login');
    el.classList.remove('oculto');
    el.innerHTML = '<div class="login-caixa"><h2 class="secao">Entrar</h2>' +
      (msg ? '<p class="msg erro" style="box-shadow:none">' + esc(msg) + '</p>' : '') +
      '<div class="campo"><label for="lgUser">Usuário</label><input type="text" id="lgUser" autocomplete="username" autocapitalize="none"></div>' +
      '<div class="campo" style="margin-top:12px"><label for="lgPass">Senha</label><input type="password" id="lgPass" autocomplete="current-password"></div>' +
      '<button class="btn prim" type="button" id="lgOk" style="width:100%;margin-top:18px">Entrar</button>' +
      '<p class="nota" style="margin-top:14px">Esqueceu a senha? Peça ao administrador do almoxarifado para redefinir.</p>' +
      (DEMO ? '<div class="demo-users"><strong>Demonstração</strong> · usuários de teste (senha <code>tpc123</code>):<br>' +
        [['admin', 'Administrador'], ['almox', 'Entrada e saída'], ['inventario', 'Inventário'], ['consulta', 'Consulta']].map(u => '<button type="button" class="btn peq" data-demo="' + u[0] + '">' + u[0] + ' · ' + u[1] + '</button>').join(' ') + '</div>' : '') +
      '</div>';
    const ok = async () => {
      const b = $('#lgOk'); b.disabled = true; b.textContent = 'Entrando…';
      const r = await chamar('login', { usuario: $('#lgUser').value.trim(), senha: $('#lgPass').value });
      b.disabled = false; b.textContent = 'Entrar';
      if (!r.ok) { toast(r.erro || 'Não foi possível entrar.', 'erro'); return; }
      localStorage.setItem('almox_token', r.token);
      UI.aba = 'painel';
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
    localStorage.removeItem('almox_token');
    mostrarLogin();
  }

  async function gravar(acao, dados, botao, msgOk) {
    if (botao) { botao.disabled = true; botao.dataset.t = botao.textContent; botao.textContent = 'Gravando…'; }
    const r = await enviar(acao, dados);
    if (botao) { botao.disabled = false; botao.textContent = botao.dataset.t; }
    if (!r.ok) { if (!r.sessao && !r.trocarSenha) toast(r.erro || 'Erro ao gravar.', 'erro'); return null; }
    toast(typeof msgOk === 'function' ? msgOk(r) : msgOk);
    await recarregar();
    return r;
  }

  async function recarregar() {
    const r = await enviar('dados', {});
    if (r.ok) { DB = r; calcular(); montarNav(); renderTudo(); }
  }

  // ------------------------------------------------------------------ cálculos
  function calcular() {
    const cfg = DB.config || {};
    const diasParado = num(cfg['Dias sem saída para item parado']) || 90;
    const janela = num(cfg['Janela do consumo médio (dias)']) || 90;
    const alertaVal = num(cfg['Alerta de validade (dias)']) || 30;
    const prazoPad = num(cfg['Prazo de reposição padrão (dias)']) || 15;
    const hoje = hojeStr();
    const iniJanela = somaDias(hoje, -janela);

    const familias = (DB.familias || []).map(f => ({ nome: f['Família'], prefixo: f['Prefixo'], ativo: sim(f['Ativo']) }));
    const pessoas = (DB.pessoas || []).map(p => ({ nome: p['Nome'], matricula: p['Matrícula'], funcao: p['Função'], ativo: sim(p['Ativo']) }));
    const destinos = (DB.destinos || []).map(d => ({ nome: d['Destino'], tipo: d['Tipo'], ativo: sim(d['Ativo']) }));
    const mats = (DB.materiais || []).map(m => ({
      cod: String(m['Código']), desc: m['Descrição'], fam: m['Família'], un: m['Unidade'], local: String(m['Local'] || '').trim().toUpperCase(),
      min: num(m['Estoque mínimo']), max: num(m['Estoque máximo']),
      prazoProprio: m['Prazo de reposição (dias)'] === '' || m['Prazo de reposição (dias)'] == null ? null : num(m['Prazo de reposição (dias)']),
      val: sim(m['Controla validade']), ativo: sim(m['Ativo']), obs: m['Observação'],
      saldo: 0, cm: 0, ultMov: '', ultSaida: '', primeira: '', consJan: 0, lotes: [], locs: {}
    }));
    const mapa = {}; mats.forEach(m => { mapa[m.cod] = m; });
    const SINAL = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0 };
    const locais = (DB.locais || []).map(l => ({ cod: String(l['Código']).trim().toUpperCase(), desc: l['Descrição'] || '', area: l['Área'] || '', ativo: sim(l['Ativo']) }))
      .sort((a, b) => a.cod.localeCompare(b.cod, 'pt-BR', { numeric: true }));
    const mapaLoc = {}; locais.forEach(l => { mapaLoc[l.cod] = l; });

    const movs = (DB.movimentacoes || []).map(m => ({
      id: m['ID'], reg: m['Registrado em'], data: dataStr(m['Data']),
      tipo: m['Tipo'], cod: String(m['Código']), desc: m['Material'], fam: m['Família'], q: num(m['Quantidade']), un: m['Unidade'],
      vu: num(m['Valor unitário']), vt: num(m['Valor total']), resp: m['Responsável'], pessoa: m['Entregue a / Devolvido por'],
      dest: m['Destino'], nf: m['NF'], forn: m['Fornecedor'], req: m['Requisição / Pedido'], lote: m['Lote'], validade: dataStr(m['Validade']),
      just: m['Justificativa'], obs: m['Observação'], status: m['Status'] || 'Ativo', inv: m['Inventário'],
      loc: String(m['Local'] || '').trim().toUpperCase() || '(sem local)', locDest: String(m['Local destino'] || '').trim().toUpperCase(),
      sinal: SINAL[m['Tipo']] || 0
    }));
    movs.forEach(m => { m.ativo = m.status !== 'Estornado'; });
    const ordem = movs.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));

    ordem.forEach(m => {
      if (!m.ativo) return;
      const it = mapa[m.cod]; if (!it) return;
      if (m.tipo === 'Entrada') {
        const base = Math.max(it.saldo, 0);
        if (base + m.q > 0) it.cm = (base * it.cm + m.q * m.vu) / (base + m.q);
        if (!it.primeira || m.data < it.primeira) it.primeira = m.data;
        if (it.val && m.validade) it.lotes.push({ lote: m.lote, validade: m.validade, q: m.q, local: m.loc });
      }
      if ((m.sinal < 0 || m.tipo === 'Transferência') && it.lotes.length) {
        // vencimento mais próximo primeiro, dentro do local de origem; a transferência leva os lotes junto
        let resta = m.q;
        it.lotes.sort((a, b) => a.validade.localeCompare(b.validade));
        const levados = [];
        for (const l of it.lotes) {
          if (resta <= 0) break;
          if (l.local !== m.loc) continue;
          const t = Math.min(l.q, resta); l.q -= t; resta -= t;
          if (m.tipo === 'Transferência' && t > 0) levados.push({ lote: l.lote, validade: l.validade, q: t, local: m.locDest });
        }
        it.lotes = it.lotes.concat(levados);
      }
      it.saldo = Math.round((it.saldo + m.sinal * m.q) * 1000) / 1000;
      if (m.tipo === 'Transferência') {
        it.locs[m.loc] = Math.round(((it.locs[m.loc] || 0) - m.q) * 1000) / 1000;
        it.locs[m.locDest] = Math.round(((it.locs[m.locDest] || 0) + m.q) * 1000) / 1000;
      } else {
        it.locs[m.loc] = Math.round(((it.locs[m.loc] || 0) + m.sinal * m.q) * 1000) / 1000;
      }
      if (m.data > it.ultMov) it.ultMov = m.data;
      if (m.tipo === 'Saída' && m.data > it.ultSaida) it.ultSaida = m.data;
      if (m.data >= iniJanela) { if (m.tipo === 'Saída') it.consJan += m.q; if (m.tipo === 'Devolução') it.consJan -= m.q; }
    });

    const lotesAlerta = [];
    mats.forEach(it => {
      it.consDia = Math.max(it.consJan, 0) / janela;
      it.prazo = it.prazoProprio != null ? it.prazoProprio : prazoPad;
      it.ponto = (it.min || it.consDia) ? Math.max(it.min, Math.round(it.min + it.consDia * it.prazo)) : 0;
      it.cobertura = it.consDia > 0 ? it.saldo / it.consDia : null;
      it.valor = Math.max(it.saldo, 0) * it.cm;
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
      it.lotes = it.lotes.filter(l => l.q > 0.0001);
      Object.keys(it.locs).forEach(k => { if (Math.abs(it.locs[k]) < 1e-9) delete it.locs[k]; });
      it.locsTxt = Object.keys(it.locs).sort().map(k => k + ': ' + qtd(it.locs[k])).join(' · ');
      it.lotes.forEach(l => {
        const d = dias(hoje, l.validade);
        if (d <= alertaVal) lotesAlerta.push({ it, lote: l.lote, validade: l.validade, q: l.q, dias: d, sit: d < 0 ? 'Vencido' : 'Vencendo' });
      });
    });
    lotesAlerta.sort((a, b) => a.validade.localeCompare(b.validade));


    const invs = (DB.inventarios || []).map(i => ({
      id: i['ID'], data: dataStr(i['Data']), resp: i['Responsável'], fam: i['Família'],
      contados: num(i['Itens contados']), diverg: num(i['Itens com divergência']), acur: num(i['Acuracidade (%)']),
      valor: num(i['Valor ajustado']), obs: i['Observação'], locais: i['Locais'] || ''
    })).sort((a, b) => b.data.localeCompare(a.data) || String(b.id).localeCompare(String(a.id)));
    const invItens = (DB.inventarioItens || []);

    const usuarios = DB.usuarios || [];
    const destinatarios = (DB.destinatarios || []).map(d => ({ nome: d['Nome'], email: d['E-mail'], imediato: sim(d['Alerta imediato']), resumo: sim(d['Resumo diário']), ativo: sim(d['Ativo']) }));
    C = { locais, mapaLoc, cfg, diasParado, janela, alertaVal, prazoPad, hoje, familias, pessoas, destinos, mats, mapa, movs, lotesAlerta, invs, invItens, eu: DB.eu, perfis: DB.perfis || [], usuarios, destinatarios };
  }

  function consumoMov(m) { return m.tipo === 'Saída' ? 1 : m.tipo === 'Devolução' ? -1 : 0; }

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
    const th = cols.map((c, i) => '<th data-t="' + id + '" data-c="' + i + '" class="' + (c.num ? 'num ' : '') + (c.k ? '' : 'sem-ordem') + '">' + esc(c.t) +
      (s && s.c === i ? (s.d > 0 ? ' ▲' : ' ▼') : '') + '</th>').join('');
    const tb = mostra.map((r, ri) => '<tr class="' + (opc.cls ? opc.cls(r) : '') + (opc.clique ? ' clicavel' : '') + '" data-i="' + ri + '">' +
      cols.map(c => '<td class="' + (c.num ? 'num ' : '') + (c.cls || '') + '">' + c.h(r) + '</td>').join('') + '</tr>').join('');
    const html = '<div class="tab-wrap"><table><thead><tr>' + th + '</tr></thead><tbody>' +
      (tb || '<tr><td colspan="' + cols.length + '" class="vazio">Nenhum registro.</td></tr>') + '</tbody></table></div>' +
      (rows.length > lim ? '<p class="nota">Mostrando ' + lim + ' de ' + rows.length + ' registros. Use os filtros para refinar.</p>' : '');
    return { html, rows: mostra, todas: rows, opc };
  }
  function ligarTabela(el, t) {
    $$('th[data-t]', el).forEach(th => th.onclick = () => {
      const id = th.dataset.t, c = +th.dataset.c;
      const s = UI.sort[id];
      UI.sort[id] = s && s.c === c ? { c, d: -s.d } : { c, d: 1 };
      renderAba(UI.aba);
    });
    if (t && t.opc.clique) $$('tbody tr[data-i]', el).forEach(tr => tr.onclick = e => { if (e.target.closest('button')) return; t.opc.clique(t.rows[+tr.dataset.i]); });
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

  // ------------------------------------------------------------------ PAINEL
  function renderPainel() {
    const el = $('#aba-painel');
    const fam = UI.famPainel;
    const P = UI.painel;
    const iv = intervalo(P.preset, P.de, P.ate);
    const dentro = m => (!iv.de || m.data >= iv.de) && (!iv.ate || m.data <= iv.ate);
    const mats = C.mats.filter(m => m.ativo && (!fam || m.fam === fam));
    const movsF = C.movs.filter(m => m.ativo && consumoMov(m) && dentro(m) && (!fam || m.fam === fam));
    const valorEst = mats.reduce((s, m) => s + m.valor, 0);
    const abaixo = mats.filter(m => ['Abaixo do mínimo', 'Repor'].includes(m.sit));
    const zerados = mats.filter(m => m.sit === 'Zerado');
    const parados = mats.filter(m => m.parado);
    const lotes = C.lotesAlerta.filter(l => !fam || l.it.fam === fam);
    const ultInv = C.invs[0];
    const consF = movsF.reduce((s, m) => s + consumoMov(m) * m.vt, 0);

    // consumo mensal (últimos 6 meses do calendário)
    const meses = [];
    { let a = +C.hoje.slice(0, 4), m = +C.hoje.slice(5, 7); for (let k = 0; k < 6; k++) { meses.unshift(a + '-' + pad(m)); m--; if (!m) { m = 12; a--; } } }
    const serie = meses.map(ym => ({ ym, v: C.movs.filter(m => m.ativo && consumoMov(m) && m.data.slice(0, 7) === ym && (!fam || m.fam === fam)).reduce((s, m) => s + consumoMov(m) * m.vt, 0) }));
    const maxS = Math.max.apply(null, serie.map(s => s.v).concat([1]));

    const porMat = {};
    movsF.forEach(m => { const k = m.cod; porMat[k] = porMat[k] || { q: 0, v: 0, desc: m.desc, un: m.un }; porMat[k].q += consumoMov(m) * m.q; porMat[k].v += consumoMov(m) * m.vt; });
    const top = Object.keys(porMat).map(k => ({ r: k + ' · ' + porMat[k].desc, v: porMat[k].v, dica: qtd(porMat[k].q) + ' ' + porMat[k].un + ' · ' + brl(porMat[k].v) }))
      .filter(x => x.v > 0).sort((a, b) => b.v - a.v).slice(0, 10);

    const famOpts = '<option value="">Todas as famílias</option>' + C.familias.map(f => '<option' + (f.nome === fam ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('');
    const rotF = PRESETS.find(p => p[0] === P.preset)[1];

    const repor = mats.filter(m => ['Zerado', 'Abaixo do mínimo', 'Repor'].includes(m.sit))
      .sort((a, b) => (a.saldo / (a.ponto || 1)) - (b.saldo / (b.ponto || 1)));
    const tRepor = tabela('repor', [
      { t: 'Código', k: r => r.cod, h: r => esc(r.cod) },
      { t: 'Material', k: r => r.desc, h: r => esc(r.desc) },
      { t: 'Saldo', num: 1, k: r => r.saldo, h: r => qtd(r.saldo) + ' ' + esc(r.un) },
      { t: 'Mínimo', num: 1, k: r => r.min, h: r => qtd(r.min) },
      { t: 'Ponto de reposição', num: 1, k: r => r.ponto, h: r => qtd(r.ponto) },
      { t: 'Cobertura', num: 1, k: r => r.cobertura == null ? 1e9 : r.cobertura, h: r => r.cobertura == null ? '—' : qtd(Math.floor(r.cobertura)) + ' dias' },
      { t: 'Sugestão de compra', num: 1, k: r => r.sugestao, h: r => '<strong>' + qtd(r.sugestao) + ' ' + esc(r.un) + '</strong>' },
      { t: 'Situação', k: r => r.sit, h: r => seloSit(r.sit) }
    ], repor, { clique: abrirKardex, limite: 50 });

    const tLotes = tabela('lotes', [
      { t: 'Material', k: r => r.it.desc, h: r => esc(r.it.cod + ' · ' + r.it.desc) },
      { t: 'Lote', k: r => r.lote, h: r => esc(r.lote || '—') },
      { t: 'Validade', k: r => r.validade, h: r => fmtD(r.validade) },
      { t: 'Qtd. no lote', num: 1, k: r => r.q, h: r => qtd(r.q) + ' ' + esc(r.it.un) },
      { t: 'Situação', k: r => r.dias, h: r => seloSit(r.sit) + ' <span class="nota">' + (r.dias < 0 ? 'há ' + (-r.dias) + ' dias' : 'em ' + r.dias + ' dias') + '</span>' }
    ], lotes, { clique: r => abrirKardex(r.it), limite: 30 });

    const tParados = tabela('parados', [
      { t: 'Material', k: r => r.desc, h: r => esc(r.cod + ' · ' + r.desc) },
      { t: 'Saldo', num: 1, k: r => r.saldo, h: r => qtd(r.saldo) + ' ' + esc(r.un) },
      { t: 'Valor parado', num: 1, k: r => r.valor, h: r => brl(r.valor) },
      { t: 'Última saída', k: r => r.ultSaida, h: r => r.ultSaida ? fmtD(r.ultSaida) : 'nunca saiu' },
      { t: 'Dias sem saída', num: 1, k: r => r.diasSemSaida, h: r => qtd(r.diasSemSaida) }
    ], parados, { clique: abrirKardex, limite: 30, ordem: { c: 2, d: -1 } });

    el.innerHTML =
      '<div class="filtros">' +
      '<div class="campo"><label>Consumo de</label>' + selPreset('pPreset', P.preset) + '</div>' +
      (P.preset === 'pers' ? '<div class="campo"><label>De</label><input type="date" id="pDe" value="' + esc(P.de) + '"></div><div class="campo"><label>Até</label><input type="date" id="pAte" value="' + esc(P.ate) + '"></div>' : '') +
      '<div class="campo"><label>Família</label><select id="pFam">' + famOpts + '</select></div>' +
      '<span class="nota" style="padding-bottom:10px">Saldo e alertas em tempo real · consumo de ' + esc(rotIntervalo(iv)) + '</span>' +
      '</div>' +
      '<div class="kpis">' +
      kpi('Itens ativos', qtd(mats.length), C.familias.filter(f => f.ativo).length + ' famílias', '', 'estoque') +
      kpi('Valor em estoque', brlCurto(valorEst), 'custo médio ponderado', '') +
      kpi('Consumo', brlCurto(consF), rotF.toLowerCase() + ' · saídas − devoluções', '', 'movimentacoes') +
      kpi('Repor / abaixo do mínimo', qtd(abaixo.length), 'itens com saldo baixo', abaixo.length ? 'atencao' : '', 'estoque:baixo') +
      kpi('Zerados', qtd(zerados.length), 'itens sem saldo', zerados.length ? 'alerta' : '', 'estoque:Zerado') +
      kpi('Validade', qtd(lotes.length), 'lotes vencidos ou vencendo em ' + C.alertaVal + ' dias', lotes.length ? 'alerta' : '') +
      kpi('Itens parados', qtd(parados.length), 'sem saída há mais de ' + C.diasParado + ' dias', '', 'estoque:Parado') +
      kpi('Acuracidade', ultInv ? qtd(ultInv.acur) + '%' : '—', ultInv ? 'último inventário · ' + fmtD(ultInv.data) : 'nenhum inventário ainda', ultInv && ultInv.acur < 95 ? 'atencao' : '', pode('inventario') ? 'inventario' : '') +
      '</div>' +
      '<div class="grade g2">' +
      '<div class="painel"><h3>Consumo mensal (R$)</h3>' +
      (serie.some(s => s.v) ? '<div class="colunas">' + serie.map(s => '<div class="coluna' + (s.ym === C.hoje.slice(0, 7) ? ' atual' : '') + '" data-dica="' + esc(rotMes(s.ym) + ': ' + brl(s.v)) + '"><span class="v">' + brlCurto(s.v) + '</span><span class="enche" style="height:' + (s.v / maxS * 100) + '%"></span></div>').join('') +
        '</div><div class="rot-colunas">' + serie.map(s => '<span>' + rotMes(s.ym) + '</span>').join('') + '</div>' : '<div class="vazio">Sem consumo registrado.</div>') +
      '<p class="nota">Saídas menos devoluções, pelo custo médio. Barra mais escura = mês atual.</p></div>' +
      '<div class="painel"><h3>Consumo por destino · ' + esc(rotF.toLowerCase()) + '</h3>' + barras(agrupa(movsF, m => m.dest), brl) + '</div>' +
      '<div class="painel"><h3>Consumo por família · ' + esc(rotF.toLowerCase()) + '</h3>' + barras(agrupa(movsF, m => m.fam), brl) + '</div>' +
      '<div class="painel"><h3>10 materiais mais consumidos · ' + esc(rotF.toLowerCase()) + '</h3>' + barras(top, brl) + '</div>' +
      '</div>' +
      '<h2 class="secao" style="margin-top:28px">Para repor</h2><p class="nota">Ponto de reposição = estoque mínimo + consumo médio diário (últimos ' + C.janela + ' dias) × prazo de reposição. Sugestão = quantidade para chegar ao estoque máximo.</p><div id="tRepor">' + tRepor.html + '</div>' +
      '<div class="grade g2" style="margin-top:24px">' +
      '<div><h2 class="secao">Validade</h2><p class="nota">Lotes consumidos pela regra do vencimento mais próximo primeiro.</p><div id="tLotes">' + tLotes.html + '</div></div>' +
      '<div><h2 class="secao">Itens parados</h2><p class="nota">Itens com saldo e sem saída há mais de ' + C.diasParado + ' dias.</p><div id="tParados">' + tParados.html + '</div></div>' +
      '</div>';

    $('#pPreset').onchange = e => { P.preset = e.target.value; if (P.preset === 'pers' && !P.de) { const x = intervalo('30'); P.de = x.de; P.ate = x.ate; } renderPainel(); };
    if ($('#pDe')) { $('#pDe').onchange = e => { P.de = e.target.value; renderPainel(); }; $('#pAte').onchange = e => { P.ate = e.target.value; renderPainel(); }; }
    $('#pFam').onchange = e => { UI.famPainel = e.target.value; renderPainel(); };
    ligarTabela($('#tRepor'), tRepor); ligarTabela($('#tLotes'), tLotes); ligarTabela($('#tParados'), tParados);
    $$('.kpi[data-ir]', el).forEach(k => k.onclick = () => {
      const [aba, filtro] = k.dataset.ir.split(':');
      if (aba === 'estoque') { UI.est.sit = filtro || ''; UI.est.fam = UI.famPainel; }
      if (aba === 'movimentacoes') { UI.mov.preset = P.preset; UI.mov.de = iv.de; UI.mov.ate = iv.ate; UI.mov.tipo = 'Saída'; UI.mov.fam = UI.famPainel; }
      irPara(aba);
    });
  }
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
      lista = Object.keys(it.locs).filter(k => it.locs[k] > 1e-9).sort().map(k => C.mapaLoc[k] || { cod: k, desc: '' });
    }
    const vazio = opc.todos != null ? '<option value="">' + esc(opc.todos) + '</option>' : '<option value="">Selecione…</option>';
    return '<select id="' + id + '">' + vazio + lista.map(l => '<option value="' + esc(l.cod) + '"' + (l.cod === valor ? ' selected' : '') + '>' +
      esc(l.cod + (l.desc ? ' · ' + l.desc : '') + (opc.saldoDe ? ' — saldo ' + qtd(opc.saldoDe.locs[l.cod]) + ' ' + opc.saldoDe.un : '') + (l.ativo === false ? ' (inativo)' : '')) + '</option>').join('') + '</select>';
  }

  function colsEstoque() {
    return [
      { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
      { t: 'Material', k: r => r.desc, h: r => esc(r.desc) + (r.val ? ' <span class="nota">· validade</span>' : '') },
      { t: 'Família', k: r => r.fam, h: r => esc(r.fam) },
      { t: 'Local padrão', k: r => r.local, h: r => esc(r.local) },
      { t: UI.est.local ? 'Saldo em ' + UI.est.local : 'Saldo total', num: 1, k: r => UI.est.local ? (r.locs[UI.est.local] || 0) : r.saldo,
        h: r => '<strong>' + qtd(UI.est.local ? (r.locs[UI.est.local] || 0) : r.saldo) + '</strong> ' + esc(r.un), csv: r => UI.est.local ? (r.locs[UI.est.local] || 0) : r.saldo },
      { t: 'Saldo por local', k: r => r.locsTxt, h: r => '<span class="locs">' + esc(r.locsTxt || '—') + '</span>', csv: r => r.locsTxt },
      { t: 'Unidade', k: r => r.un, h: r => esc(r.un) },
      { t: 'Mín.', num: 1, k: r => r.min, h: r => qtd(r.min) },
      { t: 'Máx.', num: 1, k: r => r.max, h: r => qtd(r.max) },
      { t: 'Ponto rep.', num: 1, k: r => r.ponto, h: r => qtd(r.ponto) },
      { t: 'Consumo/dia', num: 1, k: r => r.consDia, h: r => r.consDia ? qtd(Math.round(r.consDia * 100) / 100) : '—', csv: r => Math.round(r.consDia * 1000) / 1000 },
      { t: 'Cobertura (dias)', num: 1, k: r => r.cobertura == null ? 1e9 : r.cobertura, h: r => r.cobertura == null ? '—' : qtd(Math.floor(r.cobertura)), csv: r => r.cobertura == null ? '' : Math.floor(r.cobertura) },
      { t: 'Custo médio', num: 1, k: r => r.cm, h: r => brl(r.cm), csv: r => Math.round(r.cm * 100) / 100 },
      { t: 'Valor', num: 1, k: r => r.valor, h: r => brl(r.valor), csv: r => Math.round(r.valor * 100) / 100 },
      { t: 'Última saída', k: r => r.ultSaida, h: r => fmtD(r.ultSaida) || '—', csv: r => fmtD(r.ultSaida) },
      { t: 'Situação', k: r => r.sit, h: r => seloSit(r.sit) + (r.parado ? ' ' + seloSit('Parado') : ''), csv: r => r.sit + (r.parado ? ' / Parado' : '') }
    ].filter(c => c.t !== 'Unidade');
  }
  function renderEstoque() {
    const el = $('#aba-estoque');
    const f = UI.est;
    const b = f.busca.trim().toLowerCase();
    const linhas = C.mats.filter(m =>
      (!f.fam || m.fam === f.fam) &&
      (!f.local || (m.locs[f.local] || 0) !== 0 || m.local === f.local) &&
      (!f.sit || (f.sit === 'baixo' ? ['Abaixo do mínimo', 'Repor'].includes(m.sit) : f.sit === 'Parado' ? m.parado : m.sit === f.sit)) &&
      (f.sit === 'Inativo' || f.sit === '' ? true : m.ativo) &&
      (!b || (m.cod + ' ' + m.desc + ' ' + m.local + ' ' + m.locsTxt).toLowerCase().includes(b)));
    const cols = colsEstoque();
    const t = tabela('estoque', cols, linhas, { clique: abrirKardex, ordem: { c: 0, d: 1 }, cls: r => r.ativo ? '' : 'estornado' });
    const tot = linhas.reduce((s, m) => s + (f.local ? Math.max(m.locs[f.local] || 0, 0) * m.cm : m.valor), 0);
    const sits = ['OK', 'Repor', 'Abaixo do mínimo', 'Zerado', 'Acima do máximo', 'Parado', 'Inativo'];
    el.innerHTML = '<h2 class="secao">Saldo do estoque</h2>' +
      '<div class="filtros">' +
      '<div class="campo" style="flex:1;min-width:220px"><label>Buscar</label><input type="search" id="eBusca" placeholder="Código, descrição ou local" value="' + esc(f.busca) + '"></div>' +
      '<div class="campo"><label>Local</label>' + selLocal('eLocal', f.local, { todos: 'Todos os locais' }) + '</div>' +
      '<div class="campo"><label>Família</label><select id="eFam"><option value="">Todas</option>' + C.familias.map(x => '<option' + (x.nome === f.fam ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>Situação</label><select id="eSit"><option value="">Todas</option><option value="baixo"' + (f.sit === 'baixo' ? ' selected' : '') + '>Repor + abaixo do mínimo</option>' + sits.map(s => '<option' + (s === f.sit ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></div>' +
      '<button class="btn" id="eCsv" type="button">Exportar CSV</button>' +
      '</div>' +
      '<div class="linha-acoes"><span class="nota">' + linhas.length + ' itens · valor total ' + brl(tot) + ' · clique num item para ver o extrato (kardex)</span></div>' +
      '<div id="tEst">' + t.html + '</div>';
    const busca = $('#eBusca');
    busca.oninput = () => { f.busca = busca.value; const pos = busca.selectionStart; renderEstoque(); const nb = $('#eBusca'); nb.focus(); nb.setSelectionRange(pos, pos); };
    $('#eFam').onchange = e => { f.fam = e.target.value; renderEstoque(); };
    $('#eLocal').onchange = e => { f.local = e.target.value; renderEstoque(); };
    $('#eSit').onchange = e => { f.sit = e.target.value; renderEstoque(); };
    $('#eCsv').onclick = () => csv('estoque', cols, t.todas);
    ligarTabela($('#tEst'), t);
  }

  function abrirKardex(it) {
    const movs = C.movs.filter(m => m.cod === it.cod).sort((a, b) => a.data.localeCompare(b.data) || String(a.id).localeCompare(String(b.id)));
    let s = 0;
    const linhas = movs.map(m => { if (m.ativo) s = Math.round((s + m.sinal * m.q) * 1000) / 1000; return Object.assign({ saldoApos: m.ativo ? s : null }, m); }).reverse();
    const lotes = it.lotes.length ? '<p class="nota">Lotes em estoque (lote · validade · local): ' + it.lotes.map(l => esc((l.lote || 's/ lote') + ' · vence ' + fmtD(l.validade) + ' · ' + l.local + ' · ' + qtd(l.q) + ' ' + it.un)).join(' | ') + '</p>' : '';
    abrirModal(it.cod + ' · ' + it.desc,
      '<div class="kpis" style="margin-top:0">' +
      kpi('Saldo total', qtd(it.saldo) + ' ' + it.un, it.local ? 'local padrão: ' + it.local : 'sem local padrão', it.sit === 'Zerado' ? 'alerta' : '') +
      kpi('Custo médio', brl(it.cm), 'valor ' + brl(it.valor), '') +
      kpi('Consumo médio', it.consDia ? qtd(Math.round(it.consDia * 100) / 100) + ' /dia' : '—', 'últimos ' + C.janela + ' dias', '') +
      kpi('Mín. · Máx. · Ponto', qtd(it.min) + ' · ' + qtd(it.max) + ' · ' + qtd(it.ponto), 'prazo de reposição ' + it.prazo + ' dias', '') +
      '</div>' +
      '<p><strong style="color:var(--blue-2728)">Saldo por local:</strong> ' + (Object.keys(it.locs).length ? Object.keys(it.locs).sort().map(k => '<span class="selo maximo" style="margin-right:4px">' + esc(rotLocal(k)) + ': ' + qtd(it.locs[k]) + ' ' + esc(it.un) + '</span>').join('') : '<span class="nota">sem saldo</span>') + '</p>' +
      lotes +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Data</th><th class="sem-ordem">Tipo</th><th class="sem-ordem">Local</th><th class="sem-ordem num">Qtd.</th><th class="sem-ordem num">Saldo após</th><th class="sem-ordem num">Valor</th><th class="sem-ordem">Responsável</th><th class="sem-ordem">Entregue a / devolvido por</th><th class="sem-ordem">Destino / documento</th></tr></thead><tbody>' +
      (linhas.map(m => '<tr class="' + (m.ativo ? '' : 'estornado') + '"><td>' + fmtD(m.data) + '</td><td class="st">' + '<span class="selo ' + tipoClasse(m.tipo) + '">' + esc(m.tipo) + '</span>' + (m.ativo ? '' : ' <span class="selo inativo">Estornado</span>') + '</td><td>' + esc(m.tipo === 'Transferência' ? m.loc + ' → ' + m.locDest : m.loc) + '</td><td class="num">' + (m.sinal > 0 ? '+' : m.sinal < 0 ? '−' : '⇄ ') + qtd(m.q) + '</td><td class="num">' + (m.saldoApos == null ? '—' : qtd(m.saldoApos)) + '</td><td class="num">' + brl(m.vt) + '</td><td>' + esc(m.resp) + '</td><td>' + esc(m.pessoa) + '</td><td>' + esc([m.dest, m.nf && 'NF ' + m.nf, m.req && 'Req. ' + m.req, m.just].filter(Boolean).join(' · ')) + '</td></tr>').join('') || '<tr><td colspan="9" class="vazio">Sem movimentações.</td></tr>') +
      '</tbody></table></div>');
  }

  // ------------------------------------------------------------------ MOVIMENTAÇÕES
  function renderMov() {
    const el = $('#aba-movimentacoes');
    const f = UI.mov;
    if (f.preset && f.preset !== 'pers') { const x = intervalo(f.preset); f.de = x.de; f.ate = x.ate; }
    const b = f.busca.trim().toLowerCase();
    const linhas = C.movs.filter(m =>
      (f.estornados || m.ativo) && (!f.de || m.data >= f.de) && (!f.ate || m.data <= f.ate) &&
      (!f.tipo || (f.tipo === 'Ajuste' ? m.tipo.startsWith('Ajuste') : m.tipo === f.tipo)) && (!f.fam || m.fam === f.fam) &&
      (!f.local || m.loc === f.local || m.locDest === f.local) &&
      (!b || [m.cod, m.desc, m.resp, m.pessoa, m.dest, m.nf, m.forn, m.req, m.id, m.loc, m.locDest].join(' ').toLowerCase().includes(b)));
    const cols = [
      { t: 'Data', k: r => r.data + r.id, h: r => fmtD(r.data), csv: r => fmtD(r.data) },
      { t: 'ID', k: r => r.id, h: r => '<span class="nota" data-dica="' + esc('Registrado em ' + fmtD(r.reg) + ' ' + String(r.reg || '').slice(11, 16)) + '">' + esc(r.id) + '</span>' },
      { t: 'Tipo', k: r => r.tipo, h: r => '<span class="selo ' + tipoClasse(r.tipo) + '">' + esc(r.tipo) + '</span>', csv: r => r.tipo },
      { t: 'Material', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong> ' + esc(r.desc), csv: r => r.cod + ' - ' + r.desc },
      { t: 'Qtd.', num: 1, k: r => r.q, h: r => qtd(r.q) + ' ' + esc(r.un), csv: r => r.q },
      { t: 'Local', k: r => r.loc, h: r => esc(r.tipo === 'Transferência' ? r.loc + ' → ' + r.locDest : r.loc), csv: r => r.tipo === 'Transferência' ? r.loc + ' -> ' + r.locDest : r.loc },
      { t: 'Valor', num: 1, k: r => r.vt, h: r => brl(r.vt), csv: r => r.vt },
      { t: 'Responsável', k: r => r.resp, h: r => esc(r.resp) },
      { t: 'Entregue a / devolvido por', k: r => r.pessoa, h: r => esc(r.pessoa) },
      { t: 'Destino', k: r => r.dest, h: r => esc(r.dest) },
      { t: 'Documento', k: r => [r.nf, r.req].join(), h: r => esc([r.nf && 'NF ' + r.nf, r.forn, r.req && 'Req. ' + r.req].filter(Boolean).join(' · ')), csv: r => [r.nf && 'NF ' + r.nf, r.forn, r.req && 'Req. ' + r.req].filter(Boolean).join(' / ') },
      { t: 'Lote / validade', k: r => r.validade, h: r => esc([r.lote, r.validade && fmtD(r.validade)].filter(Boolean).join(' · ')), csv: r => [r.lote, fmtD(r.validade)].filter(Boolean).join(' / ') },
      { t: 'Justificativa / obs.', k: r => r.just, h: r => esc([r.just, r.obs].filter(Boolean).join(' · ')), csv: r => [r.just, r.obs].filter(Boolean).join(' / ') },
      { t: '', h: r => r.ativo ? (pode('estornar') ? '<button class="btn peq perigo" data-estorno="' + esc(r.id) + '" type="button">Estornar</button>' : '') : '<span class="selo inativo">Estornado</span>', cls: 'st' }
    ];
    const t = tabela('mov', cols, linhas, { ordem: { c: 0, d: -1 }, cls: r => r.ativo ? '' : 'estornado' });
    const somaQ = linhas.filter(m => m.ativo).reduce((s, m) => s + consumoMov(m) * m.vt, 0);
    el.innerHTML = '<h2 class="secao">Histórico de movimentações</h2>' +
      '<div class="filtros">' +
      '<div class="campo"><label>Intervalo</label><select id="mPreset"><option value="">Escolha…</option>' + PRESETS.map(p => '<option value="' + p[0] + '"' + (p[0] === f.preset ? ' selected' : '') + '>' + p[1] + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>De</label><input type="date" id="mDe" value="' + esc(f.de) + '"></div>' +
      '<div class="campo"><label>Até</label><input type="date" id="mAte" value="' + esc(f.ate) + '"></div>' +
      '<div class="campo"><label>Tipo</label><select id="mTipo"><option value="">Todos</option>' + ['Entrada', 'Saída', 'Devolução', 'Transferência', 'Ajuste'].map(x => '<option' + (x === f.tipo ? ' selected' : '') + '>' + x + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>Local</label>' + selLocal('mLocal', f.local, { todos: 'Todos' }) + '</div>' +
      '<div class="campo"><label>Família</label><select id="mFam"><option value="">Todas</option>' + C.familias.map(x => '<option' + (x.nome === f.fam ? ' selected' : '') + '>' + esc(x.nome) + '</option>').join('') + '</select></div>' +
      '<div class="campo" style="flex:1;min-width:200px"><label>Buscar</label><input type="search" id="mBusca" placeholder="Material, pessoa, destino, NF…" value="' + esc(f.busca) + '"></div>' +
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
    $('#mCsv').onclick = () => csv('movimentacoes', cols.slice(0, -1).concat([{ t: 'Registrado em', csv: r => fmtD(r.reg) + ' ' + String(r.reg || '').slice(11, 16) }, { t: 'Status', csv: r => r.status }]), t.todas);
    ligarTabela($('#tMov'), t);
    $$('[data-estorno]', el).forEach(bt => bt.onclick = () => abrirEstorno(C.movs.find(m => m.id === bt.dataset.estorno)));
  }

  function abrirEstorno(m) {
    abrirModal('Estornar lançamento ' + m.id,
      '<p>' + '<span class="selo ' + tipoClasse(m.tipo) + '">' + esc(m.tipo) + '</span> ' + fmtD(m.data) + ' · <strong>' + esc(m.cod + ' · ' + m.desc) + '</strong> · ' + qtd(m.q) + ' ' + esc(m.un) + '</p>' +
      '<p class="nota">O lançamento continua no histórico, riscado, e deixa de contar no saldo. Use para corrigir lançamentos errados.</p>' +
      '<div class="form-grade"><div class="campo largo"><label>Motivo <span class="obr">*</span></label><textarea id="xJust"></textarea></div></div>' +
      '<p class="nota">Estorno registrado em nome de ' + esc(C.eu.nome) + '.</p>' +
      '<div class="rodape-form"><button class="btn" type="button" id="xCanc">Cancelar</button><button class="btn prim" type="button" id="xOk">Confirmar estorno</button></div>', 'peq');
    $('#xCanc').onclick = fecharModal;
    $('#xOk').onclick = async e => {
      const d = { id: m.id, justificativa: $('#xJust').value.trim() };
      if (!d.justificativa) { toast('Informe o motivo do estorno.', 'erro'); return; }
      const r = await gravar('estornar', d, e.target, 'Lançamento ' + m.id + ' estornado.');
      if (r) fecharModal();
    };
  }

  // ------------------------------------------------------------------ LANÇAR
  function selPessoas(id, valor) {
    const lista = C.pessoas.filter(p => p.ativo);
    return '<select id="' + id + '"><option value="">Selecione…</option>' + lista.map(p => '<option' + (p.nome === valor ? ' selected' : '') + '>' + esc(p.nome) + '</option>').join('') + '</select>';
  }
  function selDestinos(id, valor) {
    const grupos = {};
    C.destinos.filter(d => d.ativo).forEach(d => { (grupos[d.tipo || 'Outros'] = grupos[d.tipo || 'Outros'] || []).push(d); });
    return '<select id="' + id + '"><option value="">Selecione…</option>' + Object.keys(grupos).map(g => '<optgroup label="' + esc(g) + '">' + grupos[g].map(d => '<option' + (d.nome === valor ? ' selected' : '') + '>' + esc(d.nome) + '</option>').join('') + '</optgroup>').join('') + '</select>';
  }
  function dlMateriais() {
    return '<datalist id="dlMat">' + C.mats.filter(m => m.ativo).map(m => '<option value="' + esc(m.cod + ' — ' + m.desc) + '">' + esc(m.fam + ' · saldo ' + qtd(m.saldo) + ' ' + m.un) + '</option>').join('') + '</datalist>';
  }
  function matDoTexto(v) { const cod = String(v || '').split(' — ')[0].trim().toUpperCase(); return C.mapa[cod] || null; }

  function renderLancar() {
    const el = $('#aba-lancar');
    const L = UI.lanc;
    const tiposOk = TIPOS_LANC.filter(x => pode(PERM_TIPO[x]));
    if (!tiposOk.includes(L.tipo)) { L.tipo = tiposOk[0]; L.itens = []; }
    const t = L.tipo;
    const semPessoas = !C.pessoas.some(p => p.ativo) && tiposOk.some(x => x === 'Saída' || x === 'Devolução');
    const ajuda = {
      'Entrada': 'Recebimento de material (compra). Informe o local onde o material foi guardado. O valor unitário forma o custo médio.',
      'Saída': 'Entrega de material para uso. Escolha de qual local o material saiu; não é possível tirar mais do que o saldo daquele local.',
      'Devolução': 'Material que saiu e voltou sem uso. Volta ao saldo do local escolhido, pelo custo médio.',
      'Transferência': 'Muda material de um local para outro sem alterar o saldo total. Use "Tudo" para transferir o saldo inteiro do item no local, ou "Esvaziar um local" para mover tudo o que há num local.',
      'Ajuste +': 'Correção para mais (sobra encontrada) no local escolhido. Exige justificativa. Prefira fazer pelo Inventário.',
      'Ajuste -': 'Correção para menos (perda, avaria, vencimento) no local escolhido. Exige justificativa.'
    }[t];
    const ent = t === 'Entrada', transf = t === 'Transferência';
    el.innerHTML = '<div class="linha-acoes" style="margin:0 0 6px"><span></span><span>' +
      '<button class="btn peq" type="button" id="lBaixarMat">Baixar lista de materiais</button> ' +
      '<button class="btn peq prim" type="button" id="lImportar">Importar planilha de lançamentos manuais</button></span></div>' +
      '<h2 class="secao">Novo lançamento</h2>' +
      (semPessoas ? '<p class="msg erro" style="box-shadow:none">Cadastre as pessoas que recebem material (aba Cadastros → Pessoas) antes de lançar saídas.</p>' : '') +
      (!C.locais.some(l => l.ativo) ? '<p class="msg erro" style="box-shadow:none">Nenhum local cadastrado. Cadastre em Cadastros → Locais.</p>' : '') +
      '<div class="tipos">' + tiposOk.map(x => '<button type="button" data-tipo="' + x + '" class="' + (x === t ? 'ativa' : '') + '">' + x + '</button>').join('') + '</div>' +
      '<p class="nota">' + esc(ajuda) + '</p>' +
      '<div class="painel"><div class="form-grade">' +
      '<div class="campo"><label>Data <span class="obr">*</span></label><input type="date" id="lData" max="' + C.hoje + '" value="' + esc(L.data || C.hoje) + '"></div>' +
      '<div class="campo"><label>Responsável pela movimentação</label><input type="text" value="' + esc(C.eu.nome) + '" readonly title="Usuário conectado"></div>' +
      (t === 'Saída' || t === 'Devolução' ? '<div class="campo"><label>' + (t === 'Saída' ? 'Entregue a' : 'Devolvido por') + ' <span class="obr">*</span></label>' + selPessoas('lPessoa', L.pessoa) + '</div>' : '') +
      (t === 'Saída' || t === 'Devolução' ? '<div class="campo"><label>Destino (equipamento / área / atividade)' + (t === 'Saída' ? ' <span class="obr">*</span>' : '') + '</label>' + selDestinos('lDest', L.dest) + '</div>' : '') +
      (ent ? '<div class="campo"><label>Nota fiscal</label><input type="text" id="lNf" value="' + esc(L.nf || '') + '"></div><div class="campo"><label>Fornecedor</label><input type="text" id="lForn" value="' + esc(L.forn || '') + '"></div>' : '') +
      (ent || t === 'Saída' ? '<div class="campo"><label>' + (ent ? 'Pedido de compra' : 'Requisição') + '</label><input type="text" id="lReq" value="' + esc(L.req || '') + '"></div>' : '') +
      '<div class="campo largo"><label>' + (transf ? 'Motivo da transferência' : 'Justificativa') + (t.startsWith('Ajuste') ? ' <span class="obr">*</span>' : '') + '</label><input type="text" id="lJust" value="' + esc(L.just || '') + '"' + (transf ? ' placeholder="Ex.: reorganização da prateleira B"' : '') + '></div>' +
      '<div class="campo largo"><label>Observação</label><input type="text" id="lObs" value="' + esc(L.obs || '') + '"></div>' +
      '</div></div>' +
      '<h3 style="margin-top:20px">Itens</h3>' + dlMateriais() +
      '<div class="painel">' +
      '<div class="itens-add2">' +
      '<div class="campo mat"><label>Material</label><input type="text" id="iMat" list="dlMat" placeholder="Digite código ou descrição"></div>' +
      '<div class="campo"><label>' + (transf ? 'Local de origem' : (SIN_T[t] > 0 ? 'Local (onde vai ficar)' : 'Local (de onde sai)')) + '</label><span id="iLocBox"><select id="iLoc"><option value="">Escolha o material</option></select></span></div>' +
      (transf ? '<div class="campo"><label>Local de destino</label>' + selLocal('iDest', '', { soAtivos: true }) + '</div>' : '') +
      '<div class="campo"><label>Quantidade</label><div style="display:flex;gap:6px"><input type="number" id="iQ" min="0" step="any" style="flex:1;min-width:80px">' +
      (SIN_T[t] < 0 || transf ? '<button class="btn peq" type="button" id="iTudo" title="Usar todo o saldo do item neste local">Tudo</button>' : '') + '</div></div>' +
      (ent ? '<div class="campo"><label>Valor unitário (R$)</label><input type="number" id="iVu" min="0" step="0.01"></div>' +
        '<div class="campo"><label>Lote</label><input type="text" id="iLote"></div>' +
        '<div class="campo"><label>Validade</label><input type="date" id="iVal"></div>' : '') +
      (transf ? '<label class="check" style="min-height:auto"><input type="checkbox" id="iPadrao"> Tornar o destino o local padrão</label>' : '') +
      '<button class="btn" type="button" id="iAdd">Adicionar</button>' +
      '</div><div class="info-saldo" id="iInfo"></div>' +
      (transf ? '<details style="margin-top:10px"><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">Esvaziar um local (transferir tudo o que há nele)</summary>' +
        '<div class="itens-add2" style="margin-top:10px"><div class="campo"><label>Local de origem</label>' + selLocal('eOrig', '', {}) + '</div>' +
        '<div class="campo"><label>Local de destino</label>' + selLocal('eDest', '', { soAtivos: true }) + '</div>' +
        '<label class="check" style="min-height:auto"><input type="checkbox" id="ePadrao" checked> Tornar o destino o local padrão dos itens</label>' +
        '<button class="btn" type="button" id="eAdd">Adicionar todos os itens</button></div></details>' : '') +
      '<div id="tItens" style="margin-top:12px"></div>' +
      '</div>' +
      '<div class="rodape-form"><button class="btn" type="button" id="lLimpar">Limpar</button><button class="btn prim" type="button" id="lGravar">Registrar ' + esc(t.toLowerCase()) + '</button></div>';

    renderItensLanc();
    $$('.tipos button', el).forEach(b => b.onclick = () => { guardaLanc(); L.tipo = b.dataset.tipo; L.itens = []; renderLancar(); });
    const iMat = $('#iMat');
    const atualizaLocal = () => {
      const m = matDoTexto(iMat.value);
      if (!m) { $('#iLocBox').innerHTML = '<select id="iLoc"><option value="">Escolha o material</option></select>'; $('#iInfo').textContent = ''; return; }
      if (SIN_T[t] > 0) $('#iLocBox').innerHTML = selLocal('iLoc', m.local, { soAtivos: true });
      else {
        const com = Object.keys(m.locs).filter(k => m.locs[k] > 1e-9);
        const pref = m.locs[m.local] > 1e-9 ? m.local : (com.length === 1 ? com[0] : '');
        $('#iLocBox').innerHTML = com.length ? selLocal('iLoc', pref, { saldoDe: m }) : '<select id="iLoc"><option value="">Sem saldo em nenhum local</option></select>';
      }
      $('#iLoc').onchange = info;
      info();
    };
    const info = () => {
      const m = matDoTexto(iMat.value); if (!m) return;
      const loc = $('#iLoc').value;
      $('#iInfo').textContent = 'Saldo total: ' + qtd(m.saldo) + ' ' + m.un + (m.locsTxt ? ' (' + m.locsTxt + ')' : '') +
        (loc ? ' · disponível em ' + loc + ' considerando a lista: ' + qtd(dispLocal(m.cod, loc)) + ' ' + m.un : '') +
        ' · local padrão ' + (m.local || '—') + ' · custo médio ' + brl(m.cm) + (m.val ? ' · controla validade' : '');
    };
    iMat.oninput = atualizaLocal;
    if ($('#iTudo')) $('#iTudo').onclick = () => {
      const m = matDoTexto(iMat.value), loc = $('#iLoc').value;
      if (!m || !loc) { toast('Escolha o material e o local.', 'erro'); return; }
      $('#iQ').value = Math.max(dispLocal(m.cod, loc), 0);
    };
    $('#iAdd').onclick = adicionarItem;
    $('#iQ').onkeydown = e => { if (e.key === 'Enter') adicionarItem(); };
    if ($('#eAdd')) $('#eAdd').onclick = () => {
      const o = $('#eOrig').value, d = $('#eDest').value;
      if (!o || !d) { toast('Escolha o local de origem e o de destino.', 'erro'); return; }
      if (o === d) { toast('Origem e destino iguais.', 'erro'); return; }
      let n = 0;
      C.mats.forEach(m => {
        const q = Math.round(dispLocal(m.cod, o) * 1000) / 1000;
        if (q > 1e-9) { L.itens.push({ codigo: m.cod, quantidade: q, local: o, localDestino: d, atualizarPadrao: $('#ePadrao').checked && m.local === o }); n++; }
      });
      toast(n ? n + ' item(ns) de ' + o + ' adicionados. Confira e registre.' : 'O local ' + o + ' não tem saldo.', n ? 'ok' : 'erro');
      renderItensLanc();
    };
    $('#lLimpar').onclick = () => { UI.lanc = { tipo: L.tipo, itens: [] }; renderLancar(); };
    $('#lGravar').onclick = e => gravarLanc(e.target);
    $('#lImportar').onclick = abrirImportacao;
    $('#lBaixarMat').onclick = () => csv('lista_materiais', [
      { t: 'Código', csv: r => r.cod }, { t: 'Material', csv: r => r.desc }, { t: 'Família', csv: r => r.fam },
      { t: 'Unidade', csv: r => r.un }, { t: 'Local padrão', csv: r => r.local }, { t: 'Saldo', csv: r => r.saldo }, { t: 'Saldo por local', csv: r => r.locsTxt }
    ], C.mats.filter(m => m.ativo).sort((a, b) => a.cod.localeCompare(b.cod)));
  }
  const SIN_T = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0 };

  /** Saldo do material no local, já descontando/somando o que está na lista do lançamento em andamento. */
  function dispLocal(cod, loc) {
    const m = C.mapa[cod];
    let q = (m && m.locs[loc]) || 0;
    const sin = SIN_T[UI.lanc.tipo];
    UI.lanc.itens.forEach(i => {
      if (i.codigo !== cod) return;
      if (UI.lanc.tipo === 'Transferência') { if (i.local === loc) q -= i.quantidade; if (i.localDestino === loc) q += i.quantidade; }
      else if (i.local === loc) q += sin * i.quantidade;
    });
    return Math.round(q * 1000) / 1000;
  }

  function guardaLanc() {
    const L = UI.lanc, v = id => { const x = $('#' + id); return x ? x.value : undefined; };
    L.data = v('lData'); L.pessoa = v('lPessoa'); L.dest = v('lDest');
    L.nf = v('lNf'); L.forn = v('lForn'); L.req = v('lReq'); L.just = v('lJust'); L.obs = v('lObs');
  }

  function adicionarItem() {
    const L = UI.lanc, t = L.tipo;
    const m = matDoTexto($('#iMat').value);
    if (!m) { toast('Escolha um material da lista.', 'erro'); return; }
    const loc = $('#iLoc').value;
    if (!loc) { toast(SIN_T[t] > 0 ? 'Escolha o local.' : 'Este material não tem saldo no local escolhido.', 'erro'); return; }
    const q = num($('#iQ').value);
    if (!(q > 0)) { toast('Informe a quantidade.', 'erro'); return; }
    const it = { codigo: m.cod, quantidade: q, local: loc };
    if (t === 'Entrada') {
      it.valorUnitario = num($('#iVu').value); it.lote = $('#iLote').value.trim(); it.validade = $('#iVal').value;
      if (m.val && !it.validade) { toast('Este material controla validade: informe a data de validade.', 'erro'); return; }
    }
    if (t === 'Transferência') {
      it.localDestino = $('#iDest').value;
      if (!it.localDestino) { toast('Escolha o local de destino.', 'erro'); return; }
      if (it.localDestino === loc) { toast('Origem e destino iguais.', 'erro'); return; }
      it.atualizarPadrao = $('#iPadrao').checked;
    }
    if (SIN_T[t] < 0 || t === 'Transferência') {
      const disp = dispLocal(m.cod, loc);
      if (q > disp + 1e-9) { toast('Saldo insuficiente em ' + loc + ': ' + qtd(Math.max(disp, 0)) + ' ' + m.un + ' disponível (considerando a lista).', 'erro'); return; }
    }
    L.itens.push(it);
    $('#iMat').value = ''; $('#iQ').value = ''; $('#iInfo').textContent = '';
    $('#iLocBox').innerHTML = '<select id="iLoc"><option value="">Escolha o material</option></select>';
    if ($('#iVu')) { $('#iVu').value = ''; $('#iLote').value = ''; $('#iVal').value = ''; }
    renderItensLanc();
    $('#iMat').focus();
  }

  function renderItensLanc() {
    const L = UI.lanc, ent = L.tipo === 'Entrada', transf = L.tipo === 'Transferência';
    const box = $('#tItens');
    if (!L.itens.length) { box.innerHTML = '<div class="vazio">Nenhum item adicionado. Você pode lançar vários materiais de uma vez.</div>'; return; }
    let total = 0;
    // saldo no local depois de cada linha (na ordem da lista)
    const sim = {};
    const pega = (cod, loc) => { const k = cod + '|' + loc; if (!(k in sim)) sim[k] = (C.mapa[cod].locs[loc] || 0); return k; };
    box.innerHTML = '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Material</th><th class="sem-ordem">' + (transf ? 'Origem → destino' : 'Local') + '</th><th class="sem-ordem num">Quantidade</th>' +
      (ent ? '<th class="sem-ordem num">Valor unit.</th><th class="sem-ordem">Lote</th><th class="sem-ordem">Validade</th>' : '') +
      '<th class="sem-ordem num">' + (transf ? 'Fica na origem' : 'Saldo no local após') + '</th><th class="sem-ordem num">Valor</th><th class="sem-ordem"></th></tr></thead><tbody>' +
      L.itens.map((i, k) => {
        const m = C.mapa[i.codigo];
        const vu = ent ? i.valorUnitario : m.cm;
        total += vu * i.quantidade;
        const ko = pega(i.codigo, i.local);
        if (transf) { sim[ko] -= i.quantidade; const kd = pega(i.codigo, i.localDestino); sim[kd] += i.quantidade; }
        else sim[ko] += SIN_T[L.tipo] * i.quantidade;
        return '<tr><td><strong>' + esc(m.cod) + '</strong> ' + esc(m.desc) + '</td><td>' + esc(transf ? i.local + ' → ' + i.localDestino : i.local) + (i.atualizarPadrao ? ' <span class="nota">(vira padrão)</span>' : '') + '</td>' +
          '<td class="num">' + qtd(i.quantidade) + ' ' + esc(m.un) + (transf && Math.abs(sim[ko]) < 1e-9 ? ' <span class="selo maximo">total</span>' : '') + '</td>' +
          (ent ? '<td class="num">' + brl(i.valorUnitario) + '</td><td>' + esc(i.lote || '') + '</td><td>' + fmtD(i.validade) + '</td>' : '') +
          '<td class="num">' + qtd(Math.round(sim[ko] * 1000) / 1000) + '</td>' +
          '<td class="num">' + brl(vu * i.quantidade) + '</td><td><button class="btn peq perigo" type="button" data-rm="' + k + '">Remover</button></td></tr>';
      }).join('') + '</tbody></table></div><p class="nota" style="text-align:right">' + L.itens.length + ' itens · ' + brl(total) + (ent ? '' : ' (pelo custo médio)') + '</p>';
    $$('[data-rm]', box).forEach(b => b.onclick = () => { L.itens.splice(+b.dataset.rm, 1); renderItensLanc(); });
  }

  async function gravarLanc(botao) {
    guardaLanc();
    const L = UI.lanc, t = L.tipo;
    const falta = [];
    if (!L.data) falta.push('data');
    if ((t === 'Saída' || t === 'Devolução') && !L.pessoa) falta.push(t === 'Saída' ? 'entregue a' : 'devolvido por');
    if (t === 'Saída' && !L.dest) falta.push('destino');
    if (t.startsWith('Ajuste') && !String(L.just || '').trim()) falta.push('justificativa');
    if (!L.itens.length) falta.push('itens');
    if (falta.length) { toast('Preencha: ' + falta.join(', ') + '.', 'erro'); return; }
    const dados = { tipo: t, data: L.data, pessoa: L.pessoa || '', destino: L.dest || '', nf: L.nf || '', fornecedor: L.forn || '', requisicao: L.req || '', justificativa: L.just || '', observacao: L.obs || '', itens: L.itens };
    const r = await gravar('movimentar', dados, botao, r => t + (t === 'Transferência' ? ' registrada: ' : ' registrada: ') + r.ids.length + ' ' + (r.ids.length > 1 ? 'itens' : 'item') + ' (' + r.ids[0] + (r.ids.length > 1 ? ' a ' + r.ids[r.ids.length - 1] : '') + ').');
    if (r) { UI.lanc = { tipo: t, itens: [], data: L.data }; renderLancar(); }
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
      loc: colEx('Local'), locDest: colEx('Local destino')
    };
    const porDesc = {}; C.mats.forEach(m => { porDesc[norm(m.desc)] = m; });
    const pessoas = new Set(C.pessoas.filter(p => p.ativo).map(p => norm(p.nome)));
    const destinos = new Set(C.destinos.filter(d => d.ativo).map(d => norm(d.nome)));
    const tiposOk = { 'saída': 'Saída', 'saida': 'Saída', 'devolução': 'Devolução', 'devolucao': 'Devolução', 'entrada': 'Entrada', 'ajuste +': 'Ajuste +', 'ajuste -': 'Ajuste -', 'ajuste −': 'Ajuste -', 'transferência': 'Transferência', 'transferencia': 'Transferência' };
    const itens = [];
    linhas.dados.forEach((l, k) => {
      const g = i => i >= 0 && l ? l[i] : '';
      const txt = i => String(g(i) == null ? '' : g(i)).trim();
      const ficha = txt(ix.ficha);
      if (!l || (!ficha && !txt(ix.cod) && !txt(ix.desc) && !txt(ix.q))) return;
      if (norm(ficha) === 'exemplo') return;
      const it = { linha: linhas.base + k, ficha, data: dataImp(g(ix.data)), tipo: tiposOk[norm(g(ix.tipo))] || txt(ix.tipo), q: num(g(ix.q)),
        pessoa: txt(ix.pessoa), dest: txt(ix.dest), atend: txt(ix.atend), nf: txt(ix.nf), forn: txt(ix.forn), vu: num(g(ix.vu)),
        lote: txt(ix.lote), validade: dataImp(g(ix.val)), just: txt(ix.just), obs: txt(ix.obs), erros: [],
        loc: txt(ix.loc).toUpperCase(), locDest: txt(ix.locDest).toUpperCase() };
      it.mat = txt(ix.cod) ? C.mapa[txt(ix.cod).toUpperCase()] : porDesc[norm(g(ix.desc))];
      const e = it.erros;
      if (!ficha) e.push('sem Nº da ficha');
      if (!it.data || it.data === 'inválida') e.push('data inválida'); else if (it.data > C.hoje) e.push('data futura');
      if (!PERM_TIPO[it.tipo]) e.push('tipo inválido'); else if (!pode(PERM_TIPO[it.tipo])) e.push('seu perfil não lança ' + it.tipo);
      if (!it.mat) e.push(txt(ix.cod) ? 'código ' + txt(ix.cod) + ' não existe' : 'material não encontrado: "' + txt(ix.desc) + '"');
      else if (!it.mat.ativo && it.tipo !== 'Ajuste -') e.push('material inativo');
      if (!(it.q > 0)) e.push('quantidade inválida');
      if (it.tipo === 'Saída' && !it.pessoa) e.push('falta "Entregue a"');
      if (it.tipo === 'Saída' && !it.dest) e.push('falta destino');
      if (it.tipo === 'Devolução' && !it.pessoa) e.push('falta "Devolvido por"');
      if (it.pessoa && !pessoas.has(norm(it.pessoa))) e.push('pessoa "' + it.pessoa + '" não cadastrada');
      if (it.dest && !destinos.has(norm(it.dest))) e.push('destino "' + it.dest + '" não cadastrado');
      if (it.tipo.startsWith('Ajuste') && !it.just) e.push('ajuste sem justificativa');
      if (it.tipo === 'Entrada' && it.mat && it.mat.val && (!it.validade || it.validade === 'inválida')) e.push('informe a validade');
      if (it.loc && !C.mapaLoc[it.loc]) e.push('local "' + it.loc + '" não cadastrado');
      if (it.tipo === 'Transferência') {
        if (!it.locDest) e.push('falta "Local destino"');
        else if (!C.mapaLoc[it.locDest]) e.push('local destino "' + it.locDest + '" não cadastrado');
        else if (it.locDest === it.loc) e.push('origem e destino iguais');
      }
      if (it.pessoa) { const p = C.pessoas.find(x => norm(x.nome) === norm(it.pessoa)); if (p) it.pessoa = p.nome; }
      if (it.dest) { const d = C.destinos.find(x => norm(x.nome) === norm(it.dest)); if (d) it.dest = d.nome; }
      itens.push(it);
    });
    if (!itens.length) throw new Error('A planilha não tem lançamentos preenchidos (a linha de EXEMPLO é ignorada).');

    // agrupa por ficha (mesma ficha, data, tipo, pessoa, destino...)
    const grupos = [], mapa = {};
    itens.forEach(it => {
      const k = [it.ficha, it.data, it.tipo, it.pessoa, it.dest, it.atend, it.nf, it.forn, it.just, it.obs].join('|');
      if (!mapa[k]) { mapa[k] = { ficha: it.ficha, data: it.data, tipo: it.tipo, pessoa: it.pessoa, dest: it.dest, atend: it.atend, nf: it.nf, forn: it.forn, just: it.just, obs: it.obs, itens: [] }; grupos.push(mapa[k]); }
      mapa[k].itens.push(it);
    });
    const SIN = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0 };
    grupos.sort((a, b) => a.data.localeCompare(b.data) || (SIN[b.tipo] || 0) - (SIN[a.tipo] || 0) || a.ficha.localeCompare(b.ficha, 'pt-BR', { numeric: true }));

    // fichas já lançadas
    const ja = new Set(C.movs.filter(m => m.ativo && m.req).map(m => m.tipo + '|' + norm(m.req)));
    grupos.forEach(g => { if (ja.has(g.tipo + '|' + norm('Ficha ' + g.ficha))) g.itens.forEach(it => it.erros.push('ficha ' + g.ficha + ' (' + g.tipo + ') já foi lançada')); });

    // saldo POR LOCAL simulado na ordem de gravação (mesma regra do servidor para escolher o local quando vazio)
    const saldo = {}; C.mats.forEach(m => { saldo[m.cod] = Object.assign({}, m.locs); });
    grupos.forEach(g => g.itens.forEach(it => {
      if (!it.mat || !(g.tipo in SIN)) return;
      const sl = saldo[it.mat.cod];
      const transf = g.tipo === 'Transferência';
      if (!it.loc) {
        if (SIN[g.tipo] > 0) it.loc = it.mat.local;
        else { const com = Object.keys(sl).filter(k => sl[k] > 1e-9); it.loc = com.length === 1 ? com[0] : ((sl[it.mat.local] || 0) > 1e-9 ? it.mat.local : ''); }
        if (!it.loc) { it.erros.push('informe o local (o material está em mais de um local ou sem local padrão)'); return; }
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
        P.grupos.map(g => g.itens.map(it => '<tr><td class="nota">' + it.linha + '</td><td>' + esc(g.ficha) + '</td><td>' + fmtD(g.data) + '</td><td><span class="selo ' + tipoClasse(g.tipo) + '">' + esc(g.tipo) + '</span></td>' +
          '<td>' + (it.mat ? '<strong>' + esc(it.mat.cod) + '</strong> ' + esc(it.mat.desc) : '—') + '</td><td>' + esc(g.tipo === 'Transferência' ? (it.loc || '?') + ' → ' + (it.locDest || '?') : (it.loc || '—')) + '</td><td class="num">' + qtd(it.q) + (it.mat ? ' ' + esc(it.mat.un) : '') + '</td>' +
          '<td>' + esc([g.pessoa, g.dest].filter(Boolean).join(' · ')) + '</td><td class="num">' + (it.saldoApos == null ? '—' : qtd(it.saldoApos)) + '</td>' +
          '<td>' + (it.erros.length ? '<span style="color:var(--red);font-weight:600">⚠ ' + esc(it.erros.join('; ')) + '</span>' : '<span class="selo ok">OK</span>') + '</td></tr>').join('')).join('') +
        '</tbody></table></div>' +
        '<p class="nota">Você (' + esc(C.eu.nome) + ') fica como responsável no sistema; o "Atendido por" e o nº da ficha ficam registrados no lançamento.</p>' +
        '<div class="rodape-form"><button class="btn" type="button" id="impCanc">Cancelar</button><button class="btn prim" type="button" id="impOk"' + (P.erros ? ' disabled' : '') + '>Importar ' + P.itens.length + ' item(ns)</button></div>';
      $('#impCanc').onclick = fecharModal;
      $('#impOk').onclick = async ev => {
        const grupos = P.grupos.map(g => ({
          tipo: g.tipo, data: g.data, pessoa: g.pessoa, destino: g.dest, nf: g.nf, fornecedor: g.forn, requisicao: 'Ficha ' + g.ficha,
          justificativa: g.just, observacao: ['Lançamento manual', g.atend && 'atendido por ' + g.atend, g.obs].filter(Boolean).join(' · '),
          itens: g.itens.map(it => ({ codigo: it.mat.cod, quantidade: it.q, valorUnitario: it.vu, lote: it.lote, validade: it.validade === 'inválida' ? '' : it.validade, local: it.loc, localDestino: it.locDest }))
        }));
        const r = await gravar('importarLancamentos', { grupos }, ev.target, r => 'Importação concluída: ' + r.ids.length + ' lançamento(s) de ' + nFichas + ' ficha(s).');
        if (r) fecharModal();
        else if (!$('#impOk')) return;
      };
    };
  }

  // ------------------------------------------------------------------ INVENTÁRIO
  function renderInventario() {
    const el = $('#aba-inventario');
    const I = UI.inv;
    I.extras = I.extras || [];
    // uma linha por material × local: locais onde o item tem saldo + o local padrão + itens achados fora do lugar
    const linhasInv = [];
    const vistos = {};
    const add = (m, loc) => { const k = m.cod + '|' + loc; if (vistos[k]) return; vistos[k] = 1; linhasInv.push({ m, loc, k, sis: m.locs[loc] || 0 }); };
    C.mats.filter(m => m.ativo && (!I.fam || m.fam === I.fam)).forEach(m => {
      Object.keys(m.locs).forEach(loc => { if (!I.local || loc === I.local) add(m, loc); });
      if (m.local && (!I.local || m.local === I.local)) add(m, m.local);
    });
    I.extras.forEach(x => { const m = C.mapa[x.cod]; if (m) add(m, x.loc); });
    linhasInv.sort((a, b) => a.loc.localeCompare(b.loc, 'pt-BR', { numeric: true }) || a.m.cod.localeCompare(b.m.cod));
    const mostrarSaldo = !I.cega || I.conferido;
    let diverg = 0, contados = 0;
    const linhas = linhasInv.map(r => {
      const c = I.contagem[r.k];
      const tem = c !== undefined && c !== '';
      const dif = tem ? Math.round((num(c) - r.sis) * 1000) / 1000 : null;
      if (tem) { contados++; if (dif) diverg++; }
      return '<tr><td><strong>' + esc(r.loc) + '</strong></td><td><strong>' + esc(r.m.cod) + '</strong> ' + esc(r.m.desc) + '</td><td>' + esc(r.m.un) + '</td>' +
        (mostrarSaldo ? '<td class="num">' + qtd(r.sis) + '</td>' : '') +
        '<td class="num"><input type="number" min="0" step="any" style="width:110px;text-align:right" data-cont="' + esc(r.k) + '" value="' + (tem ? esc(c) : '') + '"' + (I.conferido ? ' disabled' : '') + '></td>' +
        (mostrarSaldo ? '<td class="num" data-dif="' + esc(r.k) + '">' + (dif == null ? '' : dif === 0 ? '<span class="selo ok">OK</span>' : '<strong style="color:var(--red)">' + (dif > 0 ? '+' : '') + qtd(dif) + '</strong>') + '</td>' : '') +
        (I.conferido ? '<td>' + (dif ? '<input type="text" style="width:100%" placeholder="Motivo da diferença" data-just="' + esc(r.k) + '" value="' + esc(I.just[r.k] || '') + '">' : '') + '</td>' : '') + '</tr>';
    }).join('');

    const hist = tabela('invs', [
      { t: 'Data', k: r => r.data, h: r => fmtD(r.data) },
      { t: 'ID', k: r => r.id, h: r => esc(r.id) },
      { t: 'Local', k: r => r.locais, h: r => esc(r.locais || 'Todos') },
      { t: 'Família', k: r => r.fam, h: r => esc(r.fam) },
      { t: 'Responsável', k: r => r.resp, h: r => esc(r.resp) },
      { t: 'Itens contados', num: 1, k: r => r.contados, h: r => qtd(r.contados) },
      { t: 'Com divergência', num: 1, k: r => r.diverg, h: r => qtd(r.diverg) },
      { t: 'Acuracidade', num: 1, k: r => r.acur, h: r => '<strong>' + qtd(r.acur) + '%</strong>' },
      { t: 'Valor ajustado', num: 1, k: r => r.valor, h: r => brl(r.valor) }
    ], C.invs, { clique: abrirInv, ordem: { c: 0, d: -1 } });

    el.innerHTML = '<h2 class="secao">Inventário (contagem física por local)</h2>' +
      '<p class="nota">Conte local por local. Cada linha é um material num local; as diferenças viram ajustes automáticos naquele local, com justificativa, e a acuracidade fica registrada.</p>' +
      '<div class="painel"><div class="form-grade">' +
      '<div class="campo"><label>Local</label>' + selLocal('vLocal', I.local || '', { todos: 'Todos os locais' }).replace('<select ', '<select ' + (I.conferido ? 'disabled ' : '')) + '</div>' +
      '<div class="campo"><label>Família</label><select id="vFam"' + (I.conferido ? ' disabled' : '') + '><option value="">Todas</option>' + C.familias.map(f => '<option' + (f.nome === I.fam ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select></div>' +
      '<div class="campo"><label>Data da contagem <span class="obr">*</span></label><input type="date" id="vData" max="' + C.hoje + '" value="' + esc(I.data || C.hoje) + '"></div>' +
      '<div class="campo"><label>Responsável</label><input type="text" value="' + esc(C.eu.nome) + '" readonly></div>' +
      '<label class="check"><input type="checkbox" id="vCega"' + (I.cega ? ' checked' : '') + (I.conferido ? ' disabled' : '') + '> Contagem cega (não mostrar o saldo do sistema)</label>' +
      '<div class="campo largo"><label>Observação</label><input type="text" id="vObs" value="' + esc(I.obs || '') + '"></div>' +
      '</div></div>' +
      (I.conferido ? '' : '<details class="painel" style="margin-top:12px"><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">Achou um material que não está na lista deste local?</summary>' +
        dlMateriais() + '<div class="itens-add2" style="margin-top:10px"><div class="campo mat"><label>Material</label><input type="text" id="xMat" list="dlMat" placeholder="Digite código ou descrição"></div>' +
        '<div class="campo"><label>Local onde foi encontrado</label>' + selLocal('xLoc', I.local || '', { soAtivos: true }) + '</div>' +
        '<button class="btn" type="button" id="xAdd">Incluir na contagem</button></div></details>') +
      '<div class="linha-acoes" style="margin-top:14px"><span class="nota">' + linhasInv.length + ' linhas (material × local) · ' + contados + ' contadas' + (mostrarSaldo ? ' · ' + diverg + ' com divergência' : '') + ' · ordenado por local</span>' +
      '<span>' + (I.conferido ? '<button class="btn" type="button" id="vVoltar">Voltar e corrigir contagem</button> <button class="btn prim" type="button" id="vGravar">Registrar inventário</button>'
        : '<button class="btn prim" type="button" id="vConf">' + (I.cega ? 'Conferir contagem' : 'Continuar') + '</button>') + '</span></div>' +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Local</th><th class="sem-ordem">Material</th><th class="sem-ordem">UN</th>' +
      (mostrarSaldo ? '<th class="sem-ordem num">Saldo no local</th>' : '') + '<th class="sem-ordem num">Contado</th>' +
      (mostrarSaldo ? '<th class="sem-ordem num">Diferença</th>' : '') + (I.conferido ? '<th class="sem-ordem">Justificativa</th>' : '') +
      '</tr></thead><tbody>' + (linhas || '<tr><td colspan="7" class="vazio">Nenhum item neste filtro.</td></tr>') + '</tbody></table></div>' +
      '<h2 class="secao" style="margin-top:28px">Inventários realizados</h2><div id="tInv">' + hist.html + '</div>';

    const guarda = () => { I.data = $('#vData').value; I.obs = $('#vObs').value; };
    $('#vLocal').onchange = e => { guarda(); I.local = e.target.value; renderInventario(); };
    $('#vFam').onchange = e => { guarda(); I.fam = e.target.value; renderInventario(); };
    $('#vCega').onchange = e => { guarda(); I.cega = e.target.checked; renderInventario(); };
    if ($('#xAdd')) $('#xAdd').onclick = () => {
      const m = matDoTexto($('#xMat').value), loc = $('#xLoc').value;
      if (!m || !loc) { toast('Escolha o material e o local.', 'erro'); return; }
      guarda(); I.extras.push({ cod: m.cod, loc }); renderInventario();
    };
    $$('[data-cont]', el).forEach(i => i.oninput = () => {
      I.contagem[i.dataset.cont] = i.value;
      const td = el.querySelector('[data-dif="' + i.dataset.cont.replace(/"/g, '\\"') + '"]');
      if (td) { const r = linhasInv.find(x => x.k === i.dataset.cont); const dif = i.value === '' ? null : Math.round((num(i.value) - r.sis) * 1000) / 1000; td.innerHTML = dif == null ? '' : dif === 0 ? '<span class="selo ok">OK</span>' : '<strong style="color:var(--red)">' + (dif > 0 ? '+' : '') + qtd(dif) + '</strong>'; }
    });
    $$('[data-just]', el).forEach(i => i.oninput = () => { I.just[i.dataset.just] = i.value; });
    if ($('#vConf')) $('#vConf').onclick = () => {
      guarda();
      if (!Object.keys(I.contagem).some(k => I.contagem[k] !== '')) { toast('Digite a contagem de pelo menos um item.', 'erro'); return; }
      I.conferido = true; renderInventario();
    };
    if ($('#vVoltar')) $('#vVoltar').onclick = () => { guarda(); I.conferido = false; renderInventario(); };
    if ($('#vGravar')) $('#vGravar').onclick = async e => {
      guarda();
      const lista = linhasInv.filter(r => I.contagem[r.k] !== undefined && I.contagem[r.k] !== '')
        .map(r => ({ codigo: r.m.cod, local: r.loc, contado: num(I.contagem[r.k]), justificativa: I.just[r.k] || '', sis: r.sis }));
      const semJust = lista.filter(x => Math.round((x.contado - x.sis) * 1000) && !x.justificativa.trim());
      if (semJust.length) { toast('Justifique as divergências (' + semJust.length + ' linhas).', 'erro'); return; }
      const r = await gravar('inventario', { data: I.data || C.hoje, familia: I.fam || 'Todas', locais: I.local || 'Todos', observacao: I.obs || '', itens: lista.map(x => ({ codigo: x.codigo, local: x.local, contado: x.contado, justificativa: x.justificativa })) }, e.target,
        r => 'Inventário ' + r.id + ' registrado · acuracidade ' + qtd(r.acuracidade) + '% · ' + r.divergencias + ' ajustes.');
      if (r) { UI.inv = { fam: I.fam, local: I.local, cega: I.cega, conferido: false, contagem: {}, just: {}, extras: [] }; renderInventario(); }
    };
    ligarTabela($('#tInv'), hist);
  }

  function abrirInv(inv) {
    const itens = C.invItens.filter(i => i['Inventário'] === inv.id);
    abrirModal('Inventário ' + inv.id + ' · ' + fmtD(inv.data),
      '<p>' + esc((inv.locais && inv.locais !== 'Todos' ? 'Local ' + inv.locais + ' · ' : '') + inv.fam) + ' · responsável ' + esc(inv.resp) + ' · acuracidade <strong>' + qtd(inv.acur) + '%</strong> · ajuste ' + brl(inv.valor) + (inv.obs ? '<br><span class="nota">' + esc(inv.obs) + '</span>' : '') + '</p>' +
      '<div class="tab-wrap"><table><thead><tr><th class="sem-ordem">Local</th><th class="sem-ordem">Material</th><th class="sem-ordem num">Sistema</th><th class="sem-ordem num">Contado</th><th class="sem-ordem num">Diferença</th><th class="sem-ordem">Justificativa</th></tr></thead><tbody>' +
      itens.map(i => '<tr><td>' + esc(i['Local'] || '') + '</td><td><strong>' + esc(i['Código']) + '</strong> ' + esc(i['Material']) + '</td><td class="num">' + qtd(i['Saldo no sistema']) + '</td><td class="num">' + qtd(i['Contado']) + '</td><td class="num">' + (num(i['Diferença']) ? '<strong style="color:var(--red)">' + (num(i['Diferença']) > 0 ? '+' : '') + qtd(i['Diferença']) + '</strong>' : '<span class="selo ok">OK</span>') + '</td><td>' + esc(i['Justificativa']) + '</td></tr>').join('') +
      '</tbody></table></div>');
  }

  // ------------------------------------------------------------------ CADASTROS
  function renderCadastros() {
    const el = $('#aba-cadastros');
    const sub = UI.cad;
    const subs = { materiais: 'Materiais', locais: 'Locais', pessoas: 'Pessoas', destinos: 'Destinos', familias: 'Famílias' };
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
        { t: 'Local padrão', k: r => r.local, h: r => esc(r.local) },
        { t: 'Mín.', num: 1, k: r => r.min, h: r => qtd(r.min) },
        { t: 'Máx.', num: 1, k: r => r.max, h: r => qtd(r.max) },
        { t: 'Prazo', num: 1, k: r => r.prazo, h: r => r.prazoProprio == null ? '<span class="nota">' + r.prazo + ' (padrão)</span>' : qtd(r.prazo) },
        { t: 'Validade', k: r => r.val, h: r => r.val ? 'Sim' : 'Não' },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.mats, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'materiais', reg: r }; renderCadastros(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar ' + esc(E.cod) : 'Novo material') + '</h3><div class="form-grade">' +
        '<div class="campo largo"><label>Descrição <span class="obr">*</span></label><input type="text" id="cDesc" value="' + esc(E ? E.desc : '') + '" placeholder="Ex.: Detergente neutro 5 L"></div>' +
        '<div class="campo"><label>Família <span class="obr">*</span></label><select id="cFam"' + (E ? ' disabled' : '') + '><option value="">Selecione…</option>' + famAtivas.map(f => '<option' + (E && f.nome === E.fam ? ' selected' : '') + '>' + esc(f.nome) + '</option>').join('') + '</select></div>' +
        '<div class="campo"><label>Unidade <span class="obr">*</span></label><input type="text" id="cUn" list="dlUn" value="' + esc(E ? E.un : '') + '" placeholder="UN, L, KG, PCT, CX, M, PAR"><datalist id="dlUn">' + ['UN', 'PCT', 'CX', 'L', 'ML', 'KG', 'G', 'M', 'PAR', 'RL', 'GL', 'FD'].map(u => '<option>' + u + '</option>').join('') + '</datalist></div>' +
        '<div class="campo"><label>Local padrão</label>' + selLocal('cLocal', E ? E.local : '', { soAtivos: true }) + '</div>' +
        '<div class="campo"><label>Estoque mínimo</label><input type="number" min="0" step="any" id="cMin" value="' + (E ? E.min : '') + '"></div>' +
        '<div class="campo"><label>Estoque máximo</label><input type="number" min="0" step="any" id="cMax" value="' + (E ? E.max : '') + '"></div>' +
        '<div class="campo"><label>Prazo de reposição (dias)</label><input type="number" min="0" step="1" id="cPrazo" value="' + (E && E.prazoProprio != null ? E.prazoProprio : '') + '" placeholder="Padrão: ' + C.prazoPad + '"></div>' +
        '<label class="check"><input type="checkbox" id="cVal"' + (E && E.val ? ' checked' : '') + '> Controla validade / lote</label>' +
        (E ? '<label class="check"><input type="checkbox" id="cAtivo"' + (E.ativo ? ' checked' : '') + '> Ativo</label>' : '') +
        '<div class="campo largo"><label>Observação</label><input type="text" id="cObs" value="' + esc(E ? E.obs : '') + '"></div>' +
        '</div><p class="nota">O código é gerado pela família (ex.: FER-0001). A família não muda depois do cadastro. O local padrão é onde o material costuma ficar: ele já vem escolhido nas entradas. O saldo pode estar em vários locais (veja no Estoque). Para lançar o saldo inicial, use uma Entrada (ou a aba CargaInicial da planilha).</p>' +
        '<div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">' + (E ? 'Salvar alterações' : 'Cadastrar material') + '</button></div></div>';
    }
    if (sub === 'locais') {
      const nMat = {}, nSaldo = {}, valor = {};
      C.mats.forEach(m => {
        if (m.ativo && m.local) nMat[m.local] = (nMat[m.local] || 0) + 1;
        Object.keys(m.locs).forEach(k => { if (m.locs[k] > 1e-9) { nSaldo[k] = (nSaldo[k] || 0) + 1; valor[k] = (valor[k] || 0) + m.locs[k] * m.cm; } });
      });
      t = tabela('cadLoc', [
        { t: 'Código', k: r => r.cod, h: r => '<strong>' + esc(r.cod) + '</strong>' },
        { t: 'Descrição', k: r => r.desc, h: r => esc(r.desc) },
        { t: 'Área', k: r => r.area, h: r => esc(r.area) },
        { t: 'Itens com saldo', num: 1, k: r => nSaldo[r.cod] || 0, h: r => qtd(nSaldo[r.cod] || 0) },
        { t: 'Local padrão de', num: 1, k: r => nMat[r.cod] || 0, h: r => qtd(nMat[r.cod] || 0) + ' mat.' },
        { t: 'Valor no local', num: 1, k: r => valor[r.cod] || 0, h: r => brl(valor[r.cod] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') },
        { t: '', h: r => (nSaldo[r.cod] ? '<button class="btn peq" type="button" data-verloc="' + esc(r.cod) + '">Ver estoque</button>' : '') }
      ], C.locais, { ordem: { c: 0, d: 1 }, clique: r => { UI.edit = { tipo: 'locais', reg: r }; renderCadastros(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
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
        '<div class="campo"><label>Nome <span class="obr">*</span></label><input type="text" id="pNome" value="' + esc(E ? E.nome : '') + '"' + (E ? ' readonly' : '') + '></div>' +
        '<div class="campo"><label>Matrícula</label><input type="text" id="pMat" value="' + esc(E ? E.matricula : '') + '"></div>' +
        '<div class="campo"><label>Função</label><input type="text" id="pFunc" value="' + esc(E ? E.funcao : '') + '"></div>' +
        '<label class="check"><input type="checkbox" id="pAtivo"' + (!E || E.ativo ? ' checked' : '') + '> Ativo</label>' +
        '</div><p class="nota">Pessoas que recebem ou devolvem material. Quem faz o lançamento é o usuário conectado (cadastrado em Administração → Usuários). Este cadastro também será usado no empréstimo de ferramentas.</p><div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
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
        { t: 'Materiais', num: 1, k: r => cont[r.nome] || 0, h: r => qtd(cont[r.nome] || 0) },
        { t: 'Ativo', k: r => r.ativo, h: r => r.ativo ? 'Sim' : seloSit('Inativo') }
      ], C.familias, { clique: r => { UI.edit = { tipo: 'familias', reg: r }; renderCadastros(); } });
      corpo = '<div class="painel"><h3>' + (E ? 'Editar família' : 'Nova família') + '</h3><div class="form-grade">' +
        '<div class="campo"><label>Família <span class="obr">*</span></label><input type="text" id="fNome" value="' + esc(E ? E.nome : '') + '"' + (E ? ' readonly' : '') + '></div>' +
        '<div class="campo"><label>Prefixo (2 a 4 letras) <span class="obr">*</span></label><input type="text" id="fPre" maxlength="4" value="' + esc(E ? E.prefixo : '') + '"' + (E && cont[E.nome] ? ' readonly' : '') + '></div>' +
        '<label class="check"><input type="checkbox" id="fAtivo"' + (!E || E.ativo ? ' checked' : '') + '> Ativa</label>' +
        '</div><p class="nota">EPIs ficam fora por enquanto. Quando for incluir, basta criar a família aqui.</p><div class="rodape-form">' + (E ? '<button class="btn" type="button" id="cNovo">Cancelar edição</button>' : '') + '<button class="btn prim" type="button" id="cSalvar">Salvar</button></div></div>';
    }

    const permSub = { materiais: 'materiais', locais: 'locais', pessoas: 'pessoas', destinos: 'destinos', familias: 'familias' }[sub];
    const editavel = pode(permSub);
    if (!editavel) { corpo = '<p class="nota">Seu perfil pode consultar este cadastro, mas não alterar.</p>'; t.opc.clique = null; }
    el.innerHTML = '<h2 class="secao">Cadastros</h2>' +
      '<div class="sub-abas">' + Object.keys(subs).map(k => '<button type="button" data-sub="' + k + '" class="' + (k === sub ? 'ativa' : '') + '">' + subs[k] + '</button>').join('') + '</div>' +
      corpo + '<div style="margin-top:16px" id="tCad">' + t.html.replace(/ clicavel/g, editavel ? ' clicavel' : '') + '</div>' + (editavel ? '<p class="nota">Clique numa linha para editar.</p>' : '');

    $$('[data-sub]', el).forEach(b => b.onclick = () => { UI.cad = b.dataset.sub; UI.edit = null; renderCadastros(); });
    if ($('#cNovo')) $('#cNovo').onclick = () => { UI.edit = null; renderCadastros(); };
    ligarTabela($('#tCad'), t);
    $$('[data-verloc]', el).forEach(b => b.onclick = () => { UI.est.local = b.dataset.verloc; irPara('estoque'); });
    if (!editavel) return;
    $('#cSalvar').onclick = async e => {
      let acao, dados, msg;
      if (sub === 'materiais') {
        acao = 'salvarMaterial';
        dados = { codigo: E ? E.cod : '', descricao: $('#cDesc').value.trim(), familia: E ? E.fam : $('#cFam').value, unidade: $('#cUn').value.trim().toUpperCase(), local: $('#cLocal').value,
          minimo: num($('#cMin').value), maximo: num($('#cMax').value), prazo: $('#cPrazo').value, validade: $('#cVal').checked, ativo: E ? $('#cAtivo').checked : true, observacao: $('#cObs').value.trim() };
        if (!dados.descricao || !dados.familia || !dados.unidade) { toast('Preencha descrição, família e unidade.', 'erro'); return; }
        if (dados.maximo && dados.minimo > dados.maximo) { toast('O mínimo não pode ser maior que o máximo.', 'erro'); return; }
        msg = r => E ? 'Material ' + r.codigo + ' atualizado.' : 'Material cadastrado com o código ' + r.codigo + '.';
      }
      if (sub === 'locais') {
        acao = 'salvarLocal';
        dados = { codigo: $('#lcCod').value.trim().toUpperCase(), descricao: $('#lcDesc').value.trim(), area: $('#lcArea').value.trim(), ativo: E ? $('#lcAtivo').checked : true, novo: !E };
        if (!dados.codigo) { toast('Informe o código do local.', 'erro'); return; }
        msg = r => (E ? 'Local ' : 'Local cadastrado: ') + r.codigo + (E ? ' atualizado.' : '.');
      }
      if (sub === 'pessoas') { acao = 'salvarPessoa'; dados = { nome: $('#pNome').value.trim(), matricula: $('#pMat').value.trim(), funcao: $('#pFunc').value.trim(), ativo: $('#pAtivo').checked }; if (!dados.nome) { toast('Informe o nome.', 'erro'); return; } msg = 'Pessoa salva.'; }
      if (sub === 'destinos') { acao = 'salvarDestino'; dados = { destino: $('#dNome').value.trim(), tipo: $('#dTipo').value, ativo: $('#dAtivo').checked }; if (!dados.destino) { toast('Informe o destino.', 'erro'); return; } msg = 'Destino salvo.'; }
      if (sub === 'familias') { acao = 'salvarFamilia'; dados = { familia: $('#fNome').value.trim(), prefixo: $('#fPre').value.trim().toUpperCase(), ativo: $('#fAtivo').checked }; if (!dados.familia) { toast('Informe a família.', 'erro'); return; } msg = 'Família salva.'; }
      const r = await gravar(acao, dados, e.target, msg);
      if (r) { UI.edit = null; renderCadastros(); }
    };
  }

  // ------------------------------------------------------------------ ADMINISTRAÇÃO
  const ROT_PERM = {
    consultar: 'Consultar estoque, histórico e painel', entrada: 'Lançar entradas', saida: 'Lançar saídas', devolucao: 'Lançar devoluções', transferir: 'Transferir entre locais',
    ajuste: 'Ajustes de estoque (+/−)', estornar: 'Estornar lançamentos', inventario: 'Fazer inventário', materiais: 'Cadastrar materiais', locais: 'Cadastrar locais',
    pessoas: 'Cadastrar pessoas', destinos: 'Cadastrar destinos', familias: 'Cadastrar famílias', usuarios: 'Gerenciar usuários e senhas',
    alertas: 'Destinatários dos alertas por e-mail', config: 'Configurações'
  };

  function renderAdmin() {
    const el = $('#aba-administracao');
    const subs = [['usuarios', 'Usuários', 'usuarios'], ['alertas', 'Alertas por e-mail', 'alertas'], ['config', 'Configurações', 'config']].filter(x => pode(x[2]));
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
      ], C.usuarios, { ordem: { c: 1, d: 1 }, clique: r => { UI.edit = { tipo: 'adm-usuarios', reg: r }; renderAdmin(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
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
      const perms = Object.keys(ROT_PERM);
      corpo += '<details class="painel" style="margin-top:16px"><summary style="cursor:pointer;font-weight:700;color:var(--blue-2728)">O que cada perfil pode fazer</summary><div class="tab-wrap" style="margin-top:12px"><table><thead><tr><th class="sem-ordem">Permissão</th>' +
        C.perfis.map(p => '<th class="sem-ordem" style="text-align:center">' + esc(p.perfil) + '</th>').join('') + '</tr></thead><tbody>' +
        perms.map(k => '<tr><td>' + esc(ROT_PERM[k]) + '</td>' + C.perfis.map(p => '<td style="text-align:center">' + (p.permissoes.includes(k) ? '<span class="selo ok">Sim</span>' : '<span class="nota">—</span>') + '</td>').join('') + '</tr>').join('') +
        '</tbody></table></div></details>';
    }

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
        ['Prazo de reposição padrão (dias)', 'number', 'Usado quando o material não tem prazo próprio'],
        ['Janela do consumo médio (dias)', 'number', 'Base do consumo médio, da cobertura e do ponto de reposição'],
        ['Dias sem saída para item parado', 'number', 'Acima disso, item com saldo aparece como parado'],
        ['Alerta de validade (dias)', 'number', 'Lotes que vencem dentro deste prazo entram no alerta']
      ];
      corpo = '<div class="painel"><div class="form-grade">' + campos.map((c, k) =>
        '<div class="campo' + (c[1] === 'text' ? ' largo' : '') + '"><label>' + esc(c[0]) + '</label><input type="' + c[1] + '" data-cfg="' + esc(c[0]) + '" value="' + esc(C.cfg[c[0]] == null ? '' : C.cfg[c[0]]) + '"' + (c[1] === 'number' ? ' min="1" step="1"' : '') + '><span class="nota">' + esc(c[2]) + '</span></div>').join('') +
        '</div><div class="rodape-form"><button class="btn prim" type="button" id="aSalvar">Salvar configurações</button></div></div>';
    }

    el.innerHTML = '<h2 class="secao">Administração</h2>' +
      '<div class="sub-abas">' + subs.map(x => '<button type="button" data-adm="' + x[0] + '" class="' + (x[0] === UI.adm ? 'ativa' : '') + '">' + x[1] + '</button>').join('') + '</div>' +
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
    $('#aSalvar').onclick = async e => {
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
  }
  function confirmar(msg) { return window.confirm(msg); }

  // ------------------------------------------------------------------ estrutura geral
  function abrirModal(titulo, html, cls, travado) {
    $('#modal').innerHTML = '<div class="modal-fundo"' + (travado ? ' data-travado="1"' : '') + '><div class="modal ' + (cls || '') + '" role="dialog" aria-modal="true"><header><h3>' + esc(titulo) + '</h3>' + (travado ? '' : '<button class="fechar" type="button" aria-label="Fechar">×</button>') + '</header><div class="corpo">' + html + '</div></div></div>';
    if (!travado) {
      $('#modal .fechar').onclick = fecharModal;
      $('#modal .modal-fundo').onclick = e => { if (e.target.classList.contains('modal-fundo')) fecharModal(); };
    }
  }
  function fecharModal() { $('#modal').innerHTML = ''; }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#modal [data-travado]')) fecharModal(); });

  const RENDER = { painel: renderPainel, estoque: renderEstoque, movimentacoes: renderMov, lancar: renderLancar, inventario: renderInventario, cadastros: renderCadastros, administracao: renderAdmin };
  const VISIVEL = {
    painel: () => true, estoque: () => true, movimentacoes: () => true, lancar: podeLancar, inventario: () => pode('inventario'),
    cadastros: () => true, administracao: () => ['usuarios', 'alertas', 'config'].some(pode)
  };
  function montarNav() {
    $$('nav.abas button').forEach(b => b.classList.toggle('oculto', !VISIVEL[b.dataset.aba]()));
    if (!VISIVEL[UI.aba]()) UI.aba = 'painel';
    $$('nav.abas button').forEach(b => b.classList.toggle('ativa', b.dataset.aba === UI.aba));
    $$('.aba').forEach(s => s.classList.toggle('ativa', s.id === 'aba-' + UI.aba));
    $('#usuarioTopo').innerHTML = '<span class="quem"><strong>' + esc(C.eu.nome) + '</strong><br>' + esc(C.eu.perfil) + '</span>' +
      '<button class="btn peq" type="button" id="btnSenha">Trocar senha</button><button class="btn peq" type="button" id="btnSair">Sair</button>';
    $('#btnAtualizar').classList.remove('oculto');
    $('#btnSenha').onclick = () => trocarSenha(false);
    $('#btnSair').onclick = sair;
  }
  function renderAba(a) { if (C) RENDER[a](); }
  function renderTudo() {
    $('#nomeOperacao').textContent = C.cfg['Nome da operação'] || 'Almoxarifado';
    $('#atualizadoEm').textContent = 'Atualizado ' + (DB.geradoEm ? fmtD(DB.geradoEm).slice(0, 5) + ' ' + String(DB.geradoEm).slice(11, 16) : '');
    renderAba(UI.aba);
  }
  function irPara(a) {
    if (!VISIVEL[a]()) return;
    if (UI.aba === 'lancar' && $('#lData')) guardaLanc();
    UI.aba = a; UI.edit = null;
    $$('nav.abas button').forEach(b => b.classList.toggle('ativa', b.dataset.aba === a));
    $$('.aba').forEach(s => s.classList.toggle('ativa', s.id === 'aba-' + a));
    renderAba(a);
    history.replaceState(null, '', '#' + a);
    window.scrollTo(0, 0);
  }
  $$('nav.abas button').forEach(b => b.onclick = () => irPara(b.dataset.aba));
  $('#btnAtualizar').onclick = async () => { if (!C) return; const b = $('#btnAtualizar'); b.disabled = true; await recarregar(); toast('Dados atualizados.'); b.disabled = false; };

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
  const ini = (location.hash || '').slice(1);
  if (RENDER[ini]) UI.aba = ini;
  carregar();
})();
