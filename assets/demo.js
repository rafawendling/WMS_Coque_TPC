/* Dados fictícios para o MODO DEMONSTRAÇÃO (usado só quando config.js não tem apiUrl).
   Simula a planilha e as regras do Apps Script para você testar o site antes de ligar a planilha. */
(function () {
  'use strict';
  let DB = null;
  const pad = n => String(n).padStart(2, '0');
  const ds = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addD = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ds(d); };
  const SINAL = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0, 'Descarte': -1, 'Devolução p/ descarte': 0, 'Entrega histórica': 0,
    'Estorno': 0, 'Empréstimo': -1, 'Retorno de empréstimo': 1, 'Baixa de empréstimo': 0 };
  const MOV = {
    E01: ['Entrada por NF', 'Entrada', 'entrada', 'NF'], E02: ['Entrada sem NF', 'Entrada', 'entrada', 'EN'], E03: ['Devolução ao estoque', 'Devolução', 'devolucao', 'DV'],
    E04: ['Devolução de EPI p/ higienização', 'Devolução', 'devolucao', 'DV'], E05: ['Carga inicial', 'Entrada', 'carga', 'CI'],
    S01: ['Requisição de material', 'Saída', 'saida', 'RQ'], S02: ['Entrega de EPI', 'Saída', 'epi', 'EP'], S03: ['Entrega de EPI a convidado', 'Saída', 'epi', 'EV'],
    D01: ['Sucata / descarte', 'Descarte', 'descartar', 'DS'], D02: ['Devolução de EPI p/ descarte', 'Devolução p/ descarte', 'descartar', 'DS'],
    T01: ['Transferência entre locais', 'Transferência', 'transferir', 'TR'], A01: ['Ajuste de inventário: sobra', 'Ajuste +', 'ajuste', 'IV'],
    A02: ['Ajuste de inventário: falta', 'Ajuste -', 'ajuste', 'IV'], H01: ['Entrega histórica de EPI', 'Entrega histórica', 'historico', 'HI'],
    X01: ['Estorno', 'Estorno', 'estornar', 'ES'], F01: ['Empréstimo de ferramenta', 'Empréstimo', 'emprestar', 'EM'],
    F02: ['Devolução de empréstimo', 'Retorno de empréstimo', 'emprestar', 'RE'], F03: ['Baixa de ferramenta emprestada (perda/extravio)', 'Baixa de empréstimo', 'emprestar', 'BX']
  };
  const ehFer = f => /^ferrament/i.test(String(f || ''));
  const POR_TIPO = { 'Ajuste +': 'A01', 'Ajuste -': 'A02', 'Transferência': 'T01', 'Descarte': 'D01', 'Devolução p/ descarte': 'D02', 'Entrega histórica': 'H01', 'Estorno': 'X01', 'Empréstimo': 'F01', 'Retorno de empréstimo': 'F02', 'Baixa de empréstimo': 'F03' };
  function resolver(g) {
    let c = String(g.mov || '').toUpperCase();
    if (!MOV[c]) {
      const mats = (g.itens || []).map(it => DB.materiais.find(x => x['Código'] === it.codigo)).filter(Boolean);
      const epi = mats.length && mats.every(m => ehEPI(m['Família']));
      if (g.tipo === 'Entrada') c = /saldo inicial|carga inicial/i.test((g.fornecedor || '') + ' ' + (g.justificativa || '')) ? 'E05' : (g.nf ? 'E01' : 'E02');
      else if (g.tipo === 'Saída') c = epi ? 'S02' : 'S01';
      else if (g.tipo === 'Devolução') c = 'E03';
      else c = POR_TIPO[g.tipo] || '';
    }
    if (MOV[c]) { g.mov = c; g.tipo = MOV[c][1]; }
    return MOV[c] ? c : '';
  }
  function novoDoc(pref) {
    let max = 0;
    DB.movimentacoes.concat(DB.solicitacoes.map(s => ({ 'Documento': s['Nº'] }))).forEach(m => { const d = String(m['Documento'] || ''); if (d.split('-')[0] === pref) max = Math.max(max, +d.split('-')[1] || 0); });
    return pref + '-' + String(max + 1).padStart(6, '0');
  }
  function emprestimos() {
    const ab = {};
    DB.movimentacoes.forEach(m => { if (m['Status'] !== 'Estornado' && m['Cód. mov.'] === 'F01') { const k = m['Documento'] + '|' + m['Código'] + '|' + (m['Patrimônio'] || ''); ab[k] = ab[k] || { q: 0, doc: m['Documento'], pat: m['Patrimônio'] || '', cod: m['Código'], pessoa: m['Entregue a / Devolvido por'], local: m['Local'], prevista: m['Devolução prevista'] }; ab[k].q = arr(ab[k].q + m['Quantidade']); } });
    DB.movimentacoes.forEach(m => { if (m['Status'] !== 'Estornado' && ['F02', 'F03'].includes(m['Cód. mov.'])) { const a = ab[m['Doc. origem'] + '|' + m['Código'] + '|' + (m['Patrimônio'] || '')]; if (a) a.q = arr(a.q - m['Quantidade']); } });
    return ab;
  }
  function unidade(p) { return DB.ferramentas.find(u => u['Patrimônio'] === String(p || '').toUpperCase()); }
  function emprestimoDe(p) { const ab = emprestimos(); return Object.values(ab).find(e => e.q > 1e-9 && e.pat === p) || null; }
  const ehEPI = f => /^EPI\b/i.test(String(f || ''));
  const TIPOS = Object.keys(SINAL);
  const arr = n => Math.round(n * 1000) / 1000;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  // Perfis configuráveis (mesma regra do Code.gs): módulo → 0 sem acesso, 1 leitura, 2 gravação; mais permissões especiais
  const MODULOS = [
    ['painel', 'Consultar', 'Painel', ['consultar'], [], 'L'], ['estoque', 'Consultar', 'Estoque', ['consultar'], [], 'L'], ['movimentacoes', 'Consultar', 'Movimentações', ['consultar'], [], 'L'],
    ['entradas', 'Lançar', 'Entradas', ['consultar'], ['entrada', 'devolucao'], 'LG'], ['requisicao', 'Lançar', 'Requisição (atender / lançar S01)', ['consultar'], ['saida'], 'LG'],
    ['solicitacoes', 'Lançar', 'Solicitação de material', ['consultar'], ['solicitar'], 'LG'], ['epi', 'Lançar', 'Entrega de EPI', ['consultar'], ['epi'], 'LG'],
    ['descarte', 'Lançar', 'Descarte', ['consultar'], ['descartar'], 'LG'], ['transferencia', 'Lançar', 'Transferência', ['consultar'], ['transferir'], 'LG'],
    ['ferramentas', 'Lançar', 'Ferramentas (empréstimo)', ['consultar'], ['emprestar'], 'LG'], ['inventario', 'Lançar', 'Inventário (abrir e ajustar)', ['consultar'], ['inventario', 'ajuste'], 'LG'],
    ['contagem', 'Lançar', 'Inventário (contagem cega)', [], ['contar'], 'G'],
    ['cad_materiais', 'Gestão', 'Cadastro · Materiais e CAs', ['consultar'], ['materiais'], 'LG'], ['cad_locais', 'Gestão', 'Cadastro · Endereços e áreas', ['consultar'], ['locais'], 'LG'],
    ['cad_pessoas', 'Gestão', 'Cadastro · Pessoas', ['consultar'], ['pessoas'], 'LG'], ['cad_cc', 'Gestão', 'Cadastro · Centros de custo', ['consultar'], ['destinos'], 'LG'],
    ['cad_familias', 'Gestão', 'Cadastro · Famílias', ['consultar'], ['familias'], 'LG'], ['fechamento', 'Gestão', 'Fechamento', ['consultar'], [], 'L'],
    ['alertas', 'Gestão', 'Alertas por e-mail', [], ['alertas'], 'LG'], ['usuarios', 'Gestão', 'Usuários e perfis', [], ['usuarios'], 'LG'],
    ['config', 'Gestão', 'Configurações', [], ['config', 'historico', 'carga'], 'LG'], ['importacao', 'Gestão', 'Importação de lançamentos', [], ['importar'], 'G']
  ];
  const ESPECIAIS = [['verCustos', 'Ver custos e valores (R$)'], ['aprovar', 'Aprovar solicitações'], ['aprovarInventario', 'Aprovar ajuste de inventário'],
    ['estornar', 'Estornar lançamentos'], ['fechar', 'Fechar e reabrir período'], ['liberarAtraso', 'Liberar empréstimo com atraso']];
  const PERFIS_LEGADO = {
    'Entrada e saída': ['consultar', 'entrada', 'saida', 'epi', 'devolucao', 'transferir', 'descartar', 'emprestar', 'solicitar', 'pessoas', 'importar'],
    'Inventário': ['consultar', 'inventario', 'contar', 'ajuste', 'transferir', 'descartar'], 'Contador': ['contar'],
    'Aprovador': ['consultar', 'solicitar', 'aprovar'], 'Solicitante': ['consultar', 'solicitar'], 'Consulta': ['consultar']
  };
  function permsDaDef(def) {
    const p = {};
    MODULOS.forEach(m => { const n = def.modulos[m[0]] || 0; if (n >= 1) { p['ver:' + m[0]] = 1; m[3].forEach(x => { p[x] = 1; }); } if (n >= 2) m[4].forEach(x => { p[x] = 1; }); });
    def.especiais.forEach(e => { p[e] = 1; });
    return Object.keys(p);
  }
  function defAdmin() { const mods = {}; MODULOS.forEach(m => { mods[m[0]] = m[5].includes('G') ? 2 : 1; }); return { perfil: 'Administrador', descricao: 'Acesso total (fixo)', modulos: mods, especiais: ESPECIAIS.map(e => e[0]), fixo: true }; }
  function defDoLegado(nome, perms) {
    const mods = {};
    MODULOS.forEach(m => { mods[m[0]] = m[4].length && m[4].every(x => perms.includes(x)) ? 2 : m[3].length && m[3].every(x => perms.includes(x)) && m[1] !== 'Lançar' ? 1 : 0; });
    return { perfil: nome, descricao: '', modulos: mods, especiais: ESPECIAIS.map(e => e[0]).filter(e => e === 'verCustos' ? perms.includes('consultar') : perms.includes(e)) };
  }
  const perfisDef = () => [defAdmin()].concat(DB.perfisDef);
  const defPerfil = n => perfisDef().find(p => p.perfil === n) || null;
  const PERM_ADMIN = () => permsDaDef(defAdmin());
  const RE_CUSTO = /custo|valor|preço|\(r\$\)/i, RE_CUSTO_OK = /centro de custo/i;
  const semCustos = l => (l || []).map(r => { const o = {}; Object.keys(r).forEach(k => { if (!RE_CUSTO.test(k) || RE_CUSTO_OK.test(k)) o[k] = r[k]; }); return o; });
  const catalogo = () => ({ modulos: MODULOS.map(m => ({ chave: m[0], grupo: m[1], nome: m[2], niveis: m[5] })), especiais: ESPECIAIS.map(e => ({ chave: e[0], nome: e[1] })) });
  const sessoes = {};

  function estado() {
    const e = {};
    DB.movimentacoes.forEach(m => {
      if (m['Status'] === 'Estornado') return;
      const c = m['Código'];
      e[c] = e[c] || { saldo: 0, cm: 0, locais: {} };
      const s = e[c], q = m['Quantidade'];
      if (m['Tipo'] === 'Entrada') { const b = Math.max(s.saldo, 0); if (b + q > 0) s.cm = (b * s.cm + q * m['Valor unitário']) / (b + q); }
      s.saldo = arr(s.saldo + SINAL[m['Tipo']] * q);
      const l = m['Local'] || '(sem local)';
      if (m['Tipo'] === 'Transferência') { s.locais[l] = arr((s.locais[l] || 0) - q); s.locais[m['Local destino']] = arr((s.locais[m['Local destino']] || 0) + q); }
      else s.locais[l] = arr((s.locais[l] || 0) + SINAL[m['Tipo']] * q);
    });
    return e;
  }

  function erro(msg) { throw new Error(msg); }
  const normT = v => String(v || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function ccDe(v) { const t = normT(v); return t ? (DB.ccs.find(c => normT(c['Código']) === t) || DB.ccs.find(c => normT(c['Centro de custo']) === t) || null) : null; }
  const INV_ABERTO = ['Em contagem', 'Recontagem', 'Ajuste de diferenças', 'Aguardando aprovação'];
  function invAbertos() {
    return DB.inventarios.filter(i => INV_ABERTO.includes(i['Status'])).map(i => {
      const locs = {}; String(i['Locais'] || '').split(',').map(x => x.trim()).filter(x => x && x !== 'Todos').forEach(x => { locs[x] = true; });
      const mats = String(i['Materiais'] || '').trim() ? new Set(String(i['Materiais']).split(',').map(x => x.trim())) : null;
      return { id: i['ID'], familia: i['Família'] || 'Todas', locais: locs, todos: !Object.keys(locs).length, materiais: mats, data: i['Data'] };
    });
  }
  function bloqueio(invs, cod, fam, loc, invId) {
    for (const v of invs) {
      if (invId && v.id === invId) continue;
      if (!v.todos && !v.locais[loc]) continue;
      if (v.materiais) { if (v.materiais.has(cod)) return v.id; continue; }
      if (v.familia === 'Todas' || v.familia === fam) return v.id;
    }
    return null;
  }
  function fimFechado() { return DB.fechamentos.filter(f => f['Status'] === 'Fechado').reduce((x, f) => f['Fim'] > x ? f['Fim'] : x, ''); }
  function custoDe(cod, est) {
    const m = DB.materiais.find(x => x['Código'] === cod) || {};
    if (Number(m['Último custo']) > 0) return Number(m['Último custo']);
    if (est && est[cod] && est[cod].cm > 0) return est[cod].cm;
    const c = DB.cas.find(x => x['CA'] === m['CA padrão']); return c ? Number(c['Preço de referência']) || 0 : 0;
  }
  let seqMov = 0;

  // Mesma regra do Apps Script (validarGrupos_): saldo por local, aplicado em sequência
  function validar(grupos, eu) {
    const est = estado();
    const saldo = {}; Object.keys(est).forEach(k => { saldo[k] = Object.assign({}, est[k].locais); });
    const locais = {}; DB.locais.forEach(l => { locais[l['Código']] = l['Ativo'] === 'Sim'; });
    const erros = [];
    grupos.forEach(g => {
      const c = resolver(g);
      const rot = grupos.length > 1 ? (g.requisicao || 'sem ficha') + ' (' + (c || g.tipo) + '): ' : '';
      const err = m => erros.push(rot + m);
      if (!c) { err('Código de movimento inválido.'); return; }
      if (eu.permissoes && !eu.permissoes.includes(MOV[c][2])) err('Seu perfil não lança ' + c + ' (' + MOV[c][0] + ').');
      if (!g.data) err('Informe a data.');
      else if (fimFechado() && g.data <= fimFechado()) err('Período fechado até ' + fimFechado().split('-').reverse().join('/') + '. Lance com data posterior ou peça ao administrador para reabrir o período.');
      const mats = (g.itens || []).map(it => DB.materiais.find(x => x['Código'] === it.codigo)).filter(Boolean);
      if (c === 'E01' && (!g.nf || !g.fornecedor)) err('Entrada por NF (E01) exige o número da nota fiscal e o fornecedor.');
      if (c === 'S01' && mats.some(m => ehEPI(m['Família']))) err('EPI se entrega pela tela Entrega de EPI (S02), com CA e assinatura.');
      if ((c === 'S02' || c === 'S03' || c === 'E04') && mats.some(m => !ehEPI(m['Família']))) err(c + ' aceita somente materiais de famílias de EPI.');
      if (c === 'S03') { g.pessoa = String(g.pessoa || '').trim().toUpperCase(); if (!g.pessoa) err('Informe o nome do convidado.'); if (!String(g.empresa || '').trim()) err('Informe a empresa do convidado.'); g.motivo = 'Convidado'; if (String(g.observacao || '').indexOf('Empresa: ') !== 0) g.observacao = 'Empresa: ' + String(g.empresa || '').trim().toUpperCase() + (String(g.observacao || '').trim() ? ' | ' + g.observacao : ''); }
      if (c === 'E04') (g.itens || []).forEach(it => { it.local = 'HIGIENIZACAO'; });
      if (['F01', 'F02', 'F03'].includes(c) && mats.some(m => !ehFer(m['Família']))) err('Empréstimo é só para materiais de famílias de ferramentas.');
      const comPatr = new Set(DB.ferramentas.map(u => u['Código']));
      if (['F01', 'F02', 'F03', 'D01', 'T01', 'S01'].includes(c)) (g.itens || []).forEach(it => {
        const pat = String(it.patrimonio || '').toUpperCase(); it.patrimonio = pat;
        if (!pat) { if (comPatr.has(it.codigo)) err(it.codigo + ' é controlado por patrimônio: informe a unidade.'); else if (['F01', 'F02', 'F03'].includes(c)) err('Cadastre as unidades (patrimônio) de ' + it.codigo + ' antes de emprestar.'); return; }
        const u = unidade(pat);
        if (!u) { err('Patrimônio não cadastrado: ' + pat); return; }
        it.codigo = u['Código']; it.quantidade = 1;
        if (u['Situação'] === 'Baixada') err(pat + ' está baixada.');
        if (['F01', 'D01', 'T01'].includes(c)) {
          const e = emprestimoDe(pat); if (e) err(pat + ' está emprestada (' + e.doc + ' com ' + e.pessoa + ').');
          if (c === 'F01' && u['Situação'] === 'Em manutenção') err(pat + ' está em manutenção. Libere a unidade antes de emprestar.');
          if (!it.local) it.local = u['Local'];
        }
      });
      if (c === 'F01') {
        if (!g.pessoa) err('Informe quem retirou a ferramenta.');
        if (DB.config['Bloquear empréstimo com atraso'] === 'Sim') {
          const atr = Object.values(emprestimos()).filter(e => e.q > 1e-9 && e.prevista && e.prevista < g.data && e.pessoa === g.pessoa);
          if (atr.length) {
            const lista = atr.map(e => (e.pat || e.cod) + ' (' + e.doc + ')').join(', ');
            if (!g.liberarAtraso) err(g.pessoa + ' tem ferramenta com devolução atrasada: ' + lista + '. Devolva antes ou peça a liberação do administrador.');
            else if (eu.permissoes && !eu.permissoes.includes('liberarAtraso')) err('Só o administrador libera empréstimo para quem está com atraso.');
            else if (!g.justificativaLiberacao) err('Informe a justificativa da liberação.');
            else g.observacao = (g.observacao ? g.observacao + ' | ' : '') + 'Liberado com atraso (' + lista + ') por ' + eu.nome + ': ' + g.justificativaLiberacao;
          }
        }
        if (!g.prevista) err('Informe a data prevista de devolução.'); else if (g.prevista < g.data) err('A devolução prevista não pode ser antes da data do empréstimo.');
        if (DB.config['Assinatura no empréstimo de ferramentas'] === 'Sim' && !g.assinatura && !g.aceite) err('O empréstimo exige a assinatura do termo de responsabilidade.');
      }
      if (c === 'F02' || c === 'F03') {
        const ab = emprestimos();
        if (!g.docOrigem) err('Informe o documento do empréstimo.');
        if (c === 'F03' && !String(g.justificativa || '').trim()) err('A baixa (F03) exige o motivo.');
        (g.itens || []).forEach(it => {
          const a = ab[g.docOrigem + '|' + it.codigo + '|' + (it.patrimonio || '')];
          if (!a || a.q <= 1e-9) { err('Não há empréstimo em aberto de ' + it.codigo + ' no ' + g.docOrigem + '.'); return; }
          if (it.quantidade > a.q + 1e-9) err('Quantidade maior que a emprestada em aberto (' + a.q + ').');
          if (!g.pessoa) g.pessoa = a.pessoa;
          if (c === 'F02' && !it.local) it.local = a.local;
        });
      }
      const temEPI = (g.itens || []).some(it => { const m = DB.materiais.find(x => x['Código'] === it.codigo); return m && ehEPI(m['Família']); });
      if (temEPI && g.tipo === 'Saída' && !g.destino) g.destino = 'Uso individual (EPI)';
      if (g.tipo === 'Saída' && (!g.pessoa || !g.destino)) err('Saída exige "entregue a" e centro de custo.');
      if (g.destino) {
        const cc = ccDe(g.destino);
        if (!cc) err('Centro de custo não cadastrado: ' + g.destino);
        else { if (cc['Ativo'] !== 'Sim' && g.tipo !== 'Entrega histórica') err('Centro de custo inativo: ' + cc['Código']); g.destino = cc['Centro de custo']; g.cc = cc['Código']; }
      }
      const invsAb = invAbertos();
      if (g.tipo === 'Saída' && temEPI && DB.config['Assinatura na entrega de EPI'] !== 'Não' && !g.assinatura && !g.aceite) err('Entrega de EPI exige a assinatura do funcionário.');
      if (g.tipo === 'Saída' && temEPI && !g.motivo) err('Informe o motivo da entrega do EPI.');
      if (g.tipo === 'Descarte' && !String(g.justificativa || '').trim()) err('Descarte exige o motivo.');
      if (g.tipo === 'Devolução' && !g.pessoa) err('Informe quem devolveu.');
      if (g.tipo.startsWith('Ajuste') && !String(g.justificativa || '').trim()) err('Ajuste exige justificativa.');
      const transf = g.tipo === 'Transferência';
      (g.itens || []).forEach(it => {
        const mat = DB.materiais.find(m => m['Código'] === it.codigo);
        if (!mat) { err('Material não encontrado: ' + it.codigo); return; }
        if (ehEPI(mat['Família']) && ['Entrada', 'Saída', 'Entrega histórica'].includes(g.tipo)) {
          if (it.ca && mat['CA padrão'] && it.ca !== mat['CA padrão']) err(mat['Descrição'] + ' é do CA ' + mat['CA padrão'] + ' (não ' + it.ca + '). Cada CA / fabricante é um material próprio: cadastre outro código.');
          it.ca = it.ca || mat['CA padrão'];
          const c = DB.cas.find(x => x['CA'] === it.ca);
          if (!c) err('CA ' + (it.ca || '?') + ' não cadastrado.');
          else if (g.tipo === 'Saída' && c['Validade do CA'] && c['Validade do CA'] < g.data) err('CA ' + it.ca + ' vencido.');
        }
        if (['Entrega histórica', 'Devolução p/ descarte', 'Baixa de empréstimo'].includes(g.tipo)) return;
        const sl = saldo[it.codigo] = saldo[it.codigo] || {};
        let loc = String(it.local || '').toUpperCase();
        if (!loc) {
          if (SINAL[g.tipo] > 0) loc = mat['Local'];
          else { const com = Object.keys(sl).filter(k => sl[k] > 1e-9); loc = com.length === 1 ? com[0] : ((sl[mat['Local']] || 0) > 1e-9 ? mat['Local'] : ''); }
        }
        if (!loc) { err('Informe o local de ' + mat['Descrição'] + '.'); return; }
        if (!(loc in locais)) { err('Local não cadastrado: ' + loc); return; }
        if (SINAL[g.tipo] > 0 && !locais[loc]) err('Local inativo: ' + loc);
        it.local = loc;
        const bl = bloqueio(invsAb, it.codigo, mat['Família'], loc, g.inventario) || (transf && bloqueio(invsAb, it.codigo, mat['Família'], String(it.localDestino || '').toUpperCase(), g.inventario));
        if (bl) err(mat['Descrição'] + ' em ' + loc + ' está em inventário (' + bl + '). Aguarde a conclusão da contagem.');
        if (transf) {
          const dest = String(it.localDestino || '').toUpperCase();
          if (!(dest in locais)) { err('Local de destino inválido.'); return; }
          if (dest === loc) err('Origem e destino iguais.');
          it.localDestino = dest;
        }
        const disp = sl[loc] || 0;
        if (SINAL[g.tipo] < 0 || transf) {
          if (it.quantidade > disp + 1e-9) err('Saldo insuficiente de ' + mat['Descrição'] + ' em ' + loc + ': saldo ' + Math.max(disp, 0) + ' ' + mat['Unidade'] + ', solicitado ' + it.quantidade + '.');
          sl[loc] = arr(disp - it.quantidade);
          if (transf) sl[it.localDestino] = arr((sl[it.localDestino] || 0) + it.quantidade);
        } else sl[loc] = arr(disp + it.quantidade);
      });
    });
    return erros;
  }

  function gravar(grupos, eu) {
    const est = estado();
    const ids = [];
    grupos.forEach(d => { if (d.assinatura) { d._aceite = 'A' + String(DB.assinaturas.length + 1).padStart(6, '0'); DB.assinaturas.push({ ID: d._aceite, data: new Date().toISOString().slice(0, 19), pessoa: d.pessoa, imagem: d.assinatura, declaracao: d.declaracao, registradoPor: eu.nome }); } });
    grupos.forEach(d => { d.mov = d.mov || resolver(d); d._doc = d.documento || novoDoc(MOV[d.mov][3]); });
    grupos.forEach(d => (d.itens || []).forEach(i => {
      const mat = DB.materiais.find(m => m['Código'] === i.codigo);
      const e = est[i.codigo] = est[i.codigo] || { saldo: 0, cm: 0 };
      let cm = Number(mat['Último custo']) > 0 ? Number(mat['Último custo']) : e.cm;
      if (!cm && i.ca) { const c = DB.cas.find(x => x['CA'] === i.ca); if (c) cm = c['Preço de referência']; }
      const vu = d.tipo === 'Entrada' ? Number(i.valorUnitario || 0) : cm;
      if (d.tipo === 'Entrada') { const b = Math.max(e.saldo, 0); e.cm = (b * e.cm + i.quantidade * vu) / (b + i.quantidade || 1); }
      e.saldo += SINAL[d.tipo] * i.quantidade;
      if (d.tipo === 'Entrada' && ['E01', 'E02', 'E05'].includes(d.mov) && vu > 0 && (!mat['Data do último custo'] || d.data >= mat['Data do último custo'])) {
        mat['Último custo'] = Math.round(vu * 100) / 100; mat['Data do último custo'] = d.data;
        mat['Origem do custo'] = (d.nf ? 'NF ' + d.nf : MOV[d.mov][0]) + (d.fornecedor ? ' ' + d.fornecedor : '') + ' [' + d._doc + ']';
      }
      const id = 'M' + String(++seqMov).padStart(6, '0');
      ids.push(id);
      DB.movimentacoes.push({
        'ID': id, 'Registrado em': d.data + 'T08:00:00', 'Data': d.data, 'Tipo': d.tipo,
        'Código': i.codigo, 'Material': mat['Descrição'], 'Família': mat['Família'], 'Quantidade': i.quantidade, 'Unidade': mat['Unidade'],
        'Valor unitário': Math.round(vu * 100) / 100, 'Valor total': Math.round(vu * i.quantidade * 100) / 100,
        'Responsável': eu.nome, 'Entregue a / Devolvido por': d.pessoa || '', 'Destino': d.destino || '', 'NF': d.nf || '',
        'Fornecedor': d.fornecedor || '', 'Requisição / Pedido': d.requisicao || '', 'Lote': i.lote || '', 'Validade': i.validade || '',
        'Justificativa': d.justificativa || '', 'Observação': d.observacao || '', 'Status': 'Ativo', 'Inventário': d.inventario || '',
        'Local': i.local || '', 'Local destino': i.localDestino || '', 'CA': i.ca || '', 'Motivo': d.motivo || '', 'Aceite': d._aceite || d.aceite || '',
        'Cód. mov.': d.mov, 'Movimento': MOV[d.mov][0], 'Documento': d._doc, 'Doc. origem': d.docOrigem || '', 'Devolução prevista': d.mov === 'F01' ? d.prevista : '', 'Patrimônio': i.patrimonio || '',
        'Centro de custo': d.cc || ''
      });
      const u = i.patrimonio && unidade(i.patrimonio);
      if (u) {
        if (d.mov === 'F02') { u['Local'] = i.local; if (/avariad|manuten/i.test(d.motivo || '')) Object.assign(u, { 'Situação': 'Em manutenção', 'Motivo da situação': 'Devolvida ' + d.motivo.toLowerCase() + ' (' + d._doc + ')' }); }
        if (d.mov === 'F03' || d.mov === 'D01') Object.assign(u, { 'Situação': 'Baixada', 'Motivo da situação': d._doc + ': ' + (d.justificativa || '') });
        if (d.mov === 'T01') u['Local'] = i.localDestino;
      }
      if (d.tipo === 'Transferência' && i.atualizarPadrao) mat['Local'] = i.localDestino;
    }));
    ids.documentos = grupos.map(d => d._doc);
    return ids;
  }

  function movimentar(d, eu, interno) {
    if (resolver(d) === 'S01' && !interno && DB.config['Requisição exige aprovação'] === 'Sim' && eu.permissoes) erro('A requisição exige aprovação: crie uma solicitação na tela Requisição.');
    const erros = validar([d], eu);
    if (erros.length) erro(erros[0]);
    const ids = gravar([d], eu);
    return { ok: true, ids, documento: ids.documentos[0] };
  }
  function solic(n) { const s = DB.solicitacoes.find(x => x['Nº'] === n); if (!s) erro('Solicitação não encontrada.'); s.itens = JSON.parse(s['Itens']); return s; }

  const API = {
    movimentar,
    importarLancamentos(d, eu) {
      const ja = new Set(DB.movimentacoes.filter(m => m['Status'] !== 'Estornado' && m['Requisição / Pedido']).map(m => m['Tipo'] + '|' + String(m['Requisição / Pedido']).toLowerCase()));
      const erros = d.grupos.filter(g => ja.has(g.tipo + '|' + String(g.requisicao).toLowerCase())).map(g => g.requisicao + ': ficha já lançada anteriormente')
        .concat(validar(d.grupos, eu));
      if (erros.length) return { ok: false, erro: 'Nada foi gravado. Corrija: ' + erros.slice(0, 8).join(' | ') };
      return { ok: true, ids: gravar(d.grupos, eu), fichas: d.grupos.length };
    },
    estornar(d, eu) {
      const alvos = DB.movimentacoes.filter(m => m['Status'] !== 'Estornado' && (d.documento ? m['Documento'] === d.documento : m['ID'] === d.id));
      if (!alvos.length) erro('Lançamento não encontrado ou já estornado.');
      if (alvos.some(m => m['Cód. mov.'] === 'X01')) erro('Um estorno não pode ser estornado.');
      const docs = new Set(alvos.map(m => m['Documento']));
      const dep = DB.movimentacoes.find(m => m['Status'] !== 'Estornado' && docs.has(m['Doc. origem']) && ['F02', 'F03'].includes(m['Cód. mov.']));
      if (dep) erro('Este empréstimo já tem devolução/baixa (' + dep['Documento'] + '). Estorne essa antes.');
      if (fimFechado() && alvos.some(m => m['Data'] <= fimFechado())) erro('Este lançamento é de um período fechado. Peça ao administrador para reabrir o período.');
      const ia = invAbertos();
      alvos.forEach(m => { const mt = DB.materiais.find(x => x['Código'] === m['Código']) || {}; [m['Local'], m['Local destino']].forEach(l => { const b = l && bloqueio(ia, m['Código'], mt['Família'], l, null); if (b) erro(m['Código'] + ' em ' + l + ' está em inventário (' + b + ').'); }); });
      const est = estado();
      alvos.forEach(m => {
        const loc = m['Tipo'] === 'Transferência' ? m['Local destino'] : (SINAL[m['Tipo']] > 0 ? m['Local'] : null);
        if (loc) { const s = est[m['Código']].locais[loc] || 0; if (s - m['Quantidade'] < -1e-9) erro('O estorno deixaria o saldo negativo em ' + loc + '. Estorne antes as saídas/transferências desse material nesse local.'); est[m['Código']].locais[loc] = s - m['Quantidade']; }
      });
      const docEst = novoDoc('ES');
      alvos.forEach(m => {
        m['Status'] = 'Estornado';
        m['Observação'] = (m['Observação'] ? m['Observação'] + ' | ' : '') + 'ESTORNADO por ' + docEst + ' (' + eu.nome + '): ' + d.justificativa;
        DB.movimentacoes.push(Object.assign({}, m, { 'ID': 'M' + String(++seqMov).padStart(6, '0'), 'Registrado em': hojeIso(), 'Data': ds(new Date()), 'Tipo': 'Estorno', 'Status': 'Ativo',
          'Responsável': eu.nome, 'Justificativa': d.justificativa, 'Observação': 'Estorno de ' + m['ID'] + ' (' + m['Cód. mov.'] + ')', 'Aceite': '',
          'Cód. mov.': 'X01', 'Movimento': 'Estorno', 'Documento': docEst, 'Doc. origem': m['Documento'] }));
      });
      alvos.forEach(m => { const u = m['Patrimônio'] && unidade(m['Patrimônio']); if (u && ['F03', 'D01'].includes(m['Cód. mov.'])) Object.assign(u, { 'Situação': 'Disponível', 'Motivo da situação': 'Baixa estornada (' + docEst + ')' }); });
      // o último custo que veio do documento estornado volta para a entrada anterior com valor
      alvos.forEach(m => {
        const mat = DB.materiais.find(x => x['Código'] === m['Código']);
        if (!mat || m['Tipo'] !== 'Entrada' || String(mat['Origem do custo'] || '').indexOf('[' + m['Documento'] + ']') < 0) return;
        const ant = DB.movimentacoes.filter(x => x['Código'] === m['Código'] && x['Status'] !== 'Estornado' && x['Tipo'] === 'Entrada' && ['E01', 'E02', 'E05'].includes(x['Cód. mov.']) && x['Valor unitário'] > 0)
          .sort((a, b) => String(a['Data']).localeCompare(String(b['Data'])) || String(a['ID']).localeCompare(String(b['ID']))).pop();
        if (ant) Object.assign(mat, { 'Último custo': ant['Valor unitário'], 'Data do último custo': ant['Data'], 'Origem do custo': (ant['NF'] ? 'NF ' + ant['NF'] : ant['Movimento']) + (ant['Fornecedor'] ? ' ' + ant['Fornecedor'] : '') + ' [' + ant['Documento'] + ']' });
      });
      return { ok: true, documento: docEst };
    },
    salvarFerramenta(d, eu) {
      if (d.patrimonio) { Object.assign(unidade(d.patrimonio), { 'Nº de série': d.serie, 'Marca / modelo': d.modelo, 'Observação': d.observacao }); return { ok: true, patrimonios: [d.patrimonio] }; }
      const mat = DB.materiais.find(m => m['Código'] === d.codigo);
      if (!mat || !ehFer(mat['Família'])) erro('Só materiais de famílias de ferramentas têm patrimônio.');
      const n = Math.round(Number(d.quantidade)); if (!(n >= 1 && n <= 200)) erro('Quantidade de unidades entre 1 e 200.');
      const ex = DB.ferramentas.filter(u => u['Código'] === d.codigo);
      if (!d.darEntrada) {
        const s = (estado()[d.codigo] || { saldo: 0 }).saldo, emp = Object.values(emprestimos()).filter(e => e.cod === d.codigo).reduce((a, e) => a + e.q, 0);
        const livre = Math.round(s + emp - ex.filter(u => u['Situação'] !== 'Baixada').length);
        if (n > livre) erro('O estoque de ' + d.codigo + ' comporta mais ' + Math.max(livre, 0) + ' unidade(s). Marque "dar entrada" para lançar as novas unidades no estoque.');
      }
      let max = 0; ex.forEach(u => { max = Math.max(max, +u['Patrimônio'].split('-').pop().replace(/^P/i, '') || 0); });
      const local = d.local || mat['Local'], novos = [];
      for (let i = 1; i <= n; i++) { const p = d.codigo + '-P' + String(max + i).padStart(max + n > 99 ? 3 : 2, '0'); novos.push(p); DB.ferramentas.push({ 'Patrimônio': p, 'Código': d.codigo, 'Material': mat['Descrição'], 'Nº de série': n === 1 ? d.serie || '' : '', 'Marca / modelo': d.modelo || '', 'Local': local, 'Situação': 'Disponível', 'Observação': d.observacao || '', 'Motivo da situação': '' }); }
      let doc = '';
      if (d.darEntrada) doc = movimentar({ mov: 'E02', data: ds(new Date()), fornecedor: 'Cadastro de patrimônio', itens: [{ codigo: d.codigo, quantidade: n, valorUnitario: Number(d.valorUnitario) || 0, local }] }, eu).documento;
      return { ok: true, patrimonios: novos, documento: doc };
    },
    situacaoFerramenta(d, eu) {
      const u = unidade(d.patrimonio); if (!u) erro('Patrimônio não encontrado.');
      if (u['Situação'] === 'Baixada') erro('Unidade já baixada.');
      if (emprestimoDe(u['Patrimônio'])) erro('A unidade está emprestada. Registre a devolução antes.');
      if (!d.justificativa) erro('Informe o motivo.');
      if (d.situacao === 'Baixada') return { ok: true, documento: movimentar({ mov: 'D01', data: ds(new Date()), justificativa: d.justificativa, itens: [{ codigo: u['Código'], patrimonio: u['Patrimônio'], quantidade: 1, local: u['Local'] }] }, eu).documento };
      Object.assign(u, { 'Situação': d.situacao, 'Motivo da situação': d.justificativa });
      return { ok: true };
    },
    solicitar(d, eu) {
      if (DB.config['Requisição exige aprovação'] !== 'Sim') erro('A aprovação de requisição está desligada.');
      if (!d.pessoa || !d.destino) erro('Informe quem retira e o centro de custo.');
      const ccS = ccDe(d.destino); if (!ccS || ccS['Ativo'] !== 'Sim') erro('Centro de custo inválido ou inativo.'); d.destino = ccS['Código'];
      const itens = (d.itens || []).map(i => { const m = DB.materiais.find(x => x['Código'] === i.codigo); if (!m) erro('Material não encontrado.'); if (ehEPI(m['Família'])) erro('EPI é entregue em Entrega de EPI (S02).'); return { codigo: i.codigo, desc: m['Descrição'], un: m['Unidade'], q: Number(i.quantidade), aprovada: null }; });
      if (!itens.length) erro('Inclua pelo menos um item.');
      const n = novoDoc('RQ');
      DB.solicitacoes.push({ 'Nº': n, 'Criada em': hojeIso(), 'Solicitante': eu.nome, 'Retirar por': d.pessoa, 'Destino': d.destino, 'Itens': JSON.stringify(itens), 'Observação': d.observacao || '', 'Status': 'Pendente',
        'Aprovador': '', 'Decidida em': '', 'Motivo da decisão': '', 'Atendida por': '', 'Atendida em': '', 'Documento': '' });
      return { ok: true, numero: n };
    },
    decidirSolicitacao(d, eu) {
      const s = solic(d.numero);
      if (s['Status'] !== 'Pendente') erro('A solicitação não está pendente.');
      if (!d.aprovar) { if (!d.motivo) erro('Informe o motivo da rejeição.'); Object.assign(s, { 'Status': 'Rejeitada', 'Aprovador': eu.nome, 'Decidida em': hojeIso(), 'Motivo da decisão': d.motivo }); delete s.itens; return { ok: true }; }
      const aj = {}; (d.itens || []).forEach(i => { aj[i.codigo] = Number(i.aprovada); });
      s.itens.forEach(i => { const a = i.codigo in aj ? aj[i.codigo] : i.q; if (a < 0 || a > i.q) erro('Quantidade aprovada de ' + i.codigo + ' deve ficar entre 0 e ' + i.q + '.'); i.aprovada = a; });
      if (!s.itens.some(i => i.aprovada > 0)) erro('Nenhum item aprovado. Para negar tudo, use Rejeitar.');
      Object.assign(s, { 'Status': 'Aprovada', 'Aprovador': eu.nome, 'Decidida em': hojeIso(), 'Motivo da decisão': d.motivo || '', 'Itens': JSON.stringify(s.itens) }); delete s.itens;
      return { ok: true };
    },
    cancelarSolicitacao(d, eu) {
      const s = solic(d.numero);
      if (!['Pendente', 'Aprovada'].includes(s['Status'])) erro('Só dá para cancelar solicitação pendente ou aprovada.');
      if (s['Solicitante'] !== eu.nome && !eu.permissoes.includes('aprovar')) erro('Só quem pediu ou um aprovador pode cancelar.');
      Object.assign(s, { 'Status': 'Cancelada', 'Motivo da decisão': 'Cancelada por ' + eu.nome + (d.motivo ? ': ' + d.motivo : '') }); delete s.itens;
      return { ok: true };
    },
    atenderSolicitacao(d, eu) {
      const s = solic(d.numero);
      if (s['Status'] !== 'Aprovada') erro('Só solicitação aprovada pode ser atendida.');
      const ap = {}; s.itens.forEach(i => { ap[i.codigo] = i.aprovada; });
      const itens = (d.itens || []).filter(i => i.quantidade > 0);
      itens.forEach(i => { if (!(i.codigo in ap)) erro(i.codigo + ' não está na solicitação.'); if (i.quantidade > ap[i.codigo] + 1e-9) erro('Quantidade de ' + i.codigo + ' maior que a aprovada (' + ap[i.codigo] + ').'); });
      if (!itens.length) erro('Informe a quantidade entregue.');
      const r = movimentar({ mov: 'S01', documento: s['Nº'], requisicao: s['Nº'], data: d.data, pessoa: s['Retirar por'], destino: s['Destino'], observacao: s['Observação'], itens }, eu, true);
      const parcial = s.itens.some(i => (itens.find(x => x.codigo === i.codigo) || { quantidade: 0 }).quantidade < i.aprovada);
      Object.assign(s, { 'Status': 'Atendida', 'Atendida por': eu.nome, 'Atendida em': hojeIso(), 'Documento': s['Nº'] + (parcial ? ' (parcial)' : '') }); delete s.itens;
      return { ok: true, documento: s['Nº'], ids: r.ids, parcial };
    },
    salvarMaterial(d, eu) {
      if (d.local && !DB.locais.some(l => l['Código'] === d.local)) erro('Local não cadastrado: ' + d.local);
      d.descricao = String(d.descricao || '').trim().toUpperCase();
      const val = { 'Descrição': d.descricao, 'Família': d.familia, 'Unidade': d.unidade, 'Local': d.local, 'Estoque mínimo': d.minimo, 'Estoque máximo': d.maximo, 'Prazo de reposição (dias)': d.prazo === '' ? '' : Number(d.prazo), 'Controla validade': d.validade ? 'Sim' : 'Não', 'Ativo': d.ativo === false ? 'Não' : 'Sim', 'Observação': d.observacao, 'CA padrão': d.ca || '' };
      const atual = d.codigo ? DB.materiais.find(m => m['Código'] === d.codigo) : null;
      if (atual && ehEPI(d.familia) && (atual['CA padrão'] || '') !== val['CA padrão']) {
        const outro = DB.movimentacoes.find(m => m['Código'] === d.codigo && m['Status'] !== 'Estornado' && m['CA'] && m['CA'] !== val['CA padrão']);
        if (outro) erro('Este material já tem movimentações com o CA ' + outro['CA'] + '. Cada CA / fabricante é um material próprio: cadastre outro código.');
      }
      if (d.ultimoCusto !== undefined && d.ultimoCusto !== '' && Math.abs(Number(d.ultimoCusto) - Number((atual || {})['Último custo'] || 0)) > 0.004) {
        val['Último custo'] = Math.round(Number(d.ultimoCusto) * 100) / 100; val['Data do último custo'] = new Date().toISOString().slice(0, 10); val['Origem do custo'] = 'Informado no cadastro por ' + eu.nome;
      }
      if (DB.materiais.some(m => m['Código'] !== d.codigo && m['Descrição'].toLowerCase() === d.descricao.toLowerCase())) erro('Já existe material com essa descrição.');
      if (d.codigo) { Object.assign(DB.materiais.find(m => m['Código'] === d.codigo), val); return { ok: true, codigo: d.codigo }; }
      const pre = DB.familias.find(f => f['Família'] === d.familia)['Prefixo'];
      const vari = String(d.variacao || '').trim().toUpperCase();
      if (vari && (!/^[A-Z0-9]{1,3}$/.test(vari) || /^P\d+$/.test(vari))) erro('Variação inválida: use até 3 letras ou números (ex.: 42, G, XXG, AZ).');
      let base = String(d.modelo || '').trim().toUpperCase();
      if (base) { if (!vari) erro('Informe a variação (tamanho ou cor) para incluir no modelo ' + base + '.'); }
      else { const max = Math.max(0, ...DB.materiais.filter(m => m['Código'].split('-')[0] === pre).map(m => parseInt(m['Código'].split('-')[1], 10) || 0)); base = pre + '-' + String(max + 1).padStart(3, '0'); }
      const codigo = base + (vari ? '-' + vari : '');
      if (DB.materiais.some(m => m['Código'] === codigo)) erro('Já existe o código ' + codigo + '.');
      DB.materiais.push(Object.assign({ 'Código': codigo }, val));
      return { ok: true, codigo };
    },
    salvarCA(d) {
      const atual = DB.cas.find(c => c['CA'] === d.ca);
      if (d.novo && atual) erro('O CA ' + d.ca + ' já está cadastrado.');
      const reg = { 'CA': d.ca, 'Tipo de EPI': d.tipo, 'Fabricante': d.fabricante, 'Descrição': d.descricao, 'Validade do CA': d.validade || '', 'Preço de referência': Number(d.preco) || 0, 'Base do preço': d.base, 'Ativo': d.ativo === false ? 'Não' : 'Sim' };
      if (atual) Object.assign(atual, reg); else DB.cas.push(reg);
      return { ok: true, ca: d.ca };
    },
    assinaturas(d) { const out = {}; DB.assinaturas.filter(a => (d.ids || []).includes(a.ID)).forEach(a => { out[a.ID] = a; }); return { ok: true, assinaturas: out }; },
    salvarPessoa(d) { d.nome = String(d.nome || '').trim().toUpperCase(); d.funcao = String(d.funcao || '').trim().toUpperCase(); upsert(DB.pessoas, 'Nome', d.nome, { 'Nome': d.nome, 'Matrícula': d.matricula, 'Função': d.funcao, 'Ativo': d.ativo ? 'Sim' : 'Não' }); return { ok: true }; },
    salvarPerfil(d, eu) {
      const nome = String(d.perfil || '').trim(), orig = String(d.original || '').trim();
      if (!nome || nome.length > 40) erro('Informe o nome do perfil (até 40 caracteres).');
      if (nome.toLowerCase() === 'administrador' || orig === 'Administrador') erro('O perfil Administrador é fixo e não pode ser alterado.');
      if ((!orig || orig !== nome) && perfisDef().some(p => p.perfil.toLowerCase() === nome.toLowerCase())) erro('Já existe o perfil ' + nome + '.');
      const mods = {};
      MODULOS.forEach(m => { let n = Math.max(0, Math.min(2, parseInt((d.modulos || {})[m[0]], 10) || 0)); if (n === 1 && !m[5].includes('L')) n = 2; if (n === 2 && !m[5].includes('G')) n = 1; mods[m[0]] = n; });
      if (!MODULOS.some(m => mods[m[0]] > 0)) erro('Marque pelo menos um módulo com acesso.');
      const def = { perfil: nome, descricao: String(d.descricao || '').trim(), modulos: mods, especiais: (d.especiais || []).filter(e => ESPECIAIS.some(x => x[0] === e)) };
      if (orig) {
        const i = DB.perfisDef.findIndex(p => p.perfil === orig); if (i < 0) erro('Perfil não encontrado: ' + orig);
        DB.perfisDef[i] = def; if (orig !== nome) DB.usuarios.forEach(u => { if (u['Perfil'] === orig) u['Perfil'] = nome; });
      } else DB.perfisDef.push(def);
      return { ok: true, perfil: nome };
    },
    excluirPerfil(d) {
      const nome = String(d.perfil || '').trim();
      if (nome === 'Administrador') erro('O perfil Administrador é fixo.');
      const us = DB.usuarios.filter(u => u['Perfil'] === nome);
      if (us.length) erro('O perfil ' + nome + ' tem ' + us.length + ' usuário(s): ' + us.map(u => u['Usuário']).join(', ') + '. Troque o perfil deles antes.');
      DB.perfisDef = DB.perfisDef.filter(p => p.perfil !== nome);
      return { ok: true };
    },
    salvarUsuario(d, eu) {
      if (!defPerfil(d.perfil)) erro('Perfil inválido.');
      const login = String(d.usuario || '').toLowerCase();
      if (!/^[a-z0-9._-]{3,30}$/.test(login)) erro('Login inválido: use de 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado.');
      const atual = DB.usuarios.find(u => u['Usuário'] === login);
      const ativo = d.ativo !== false;
      if (atual && atual['Perfil'] === 'Administrador' && atual['Ativo'] === 'Sim' && (!ativo || d.perfil !== 'Administrador') &&
        !DB.usuarios.some(u => u !== atual && u['Perfil'] === 'Administrador' && u['Ativo'] === 'Sim')) erro('Este é o único administrador ativo. Cadastre outro administrador antes.');
      if (atual) { Object.assign(atual, { 'Nome': d.nome, 'E-mail': d.email, 'Perfil': d.perfil, 'Ativo': ativo ? 'Sim' : 'Não' }); return { ok: true }; }
      if (String(d.senha || '').length < 6) erro('A senha precisa ter pelo menos 6 caracteres.');
      DB.usuarios.push({ 'Usuário': login, 'Nome': d.nome, 'E-mail': d.email, 'Perfil': d.perfil, 'Ativo': 'Sim', 'Trocar senha': 'Sim', senha: d.senha, 'Criado em': hojeIso(), 'Último acesso': '' });
      return { ok: true, usuario: login };
    },
    redefinirSenha(d) { const u = DB.usuarios.find(x => x['Usuário'] === d.usuario); u.senha = d.senha; u['Trocar senha'] = 'Sim'; return { ok: true }; },
    trocarSenha(d, eu) {
      const u = DB.usuarios.find(x => x['Usuário'] === eu.usuario);
      if (u.senha !== d.atual) erro('Senha atual incorreta.');
      if (String(d.nova).length < 6) erro('A senha precisa ter pelo menos 6 caracteres.');
      if (d.nova === d.atual) erro('A nova senha precisa ser diferente da atual.');
      u.senha = d.nova; u['Trocar senha'] = 'Não'; return { ok: true };
    },
    salvarDestinatario(d) {
      const k = String(d.emailOriginal || d.email).toLowerCase();
      const i = DB.destinatarios.findIndex(x => x['E-mail'].toLowerCase() === k);
      const reg = { 'Nome': d.nome, 'E-mail': d.email.toLowerCase(), 'Alerta imediato': d.imediato ? 'Sim' : 'Não', 'Resumo diário': d.resumo ? 'Sim' : 'Não', 'Ativo': d.ativo ? 'Sim' : 'Não' };
      if (i >= 0) DB.destinatarios[i] = reg; else DB.destinatarios.push(reg);
      return { ok: true };
    },
    removerDestinatario(d) { DB.destinatarios = DB.destinatarios.filter(x => x['E-mail'] !== d.email); return { ok: true }; },
    salvarConfig(d) { Object.keys(d.parametros || {}).forEach(k => { if (k in DB.config) DB.config[k] = typeof DB.config[k] === 'number' ? Number(d.parametros[k]) : d.parametros[k]; }); return { ok: true }; },
    salvarDestino(d, eu) { return API.salvarCentroCusto(d, eu); },
    salvarCentroCusto(d, eu) {
      const nome = String(d.nome || d.destino || '').trim(); if (!nome) erro('Informe o nome do centro de custo.');
      const tipo = ['Equipamento', 'Área', 'Atividade'].includes(d.tipo) ? d.tipo : 'Área', ativo = d.ativo === false ? 'Não' : 'Sim', just = String(d.justificativa || '').trim();
      if (DB.ccs.some(c => normT(c['Centro de custo']) === normT(nome) && c['Código'] !== d.codigo)) erro('Já existe um centro de custo com esse nome.');
      const h = (cod, alt, de, para) => DB.ccHist.push({ 'Registrado em': hojeIso(), 'Código': cod, 'Alteração': alt, 'De': de, 'Para': para, 'Por': eu.nome, 'Justificativa': just });
      if (!d.codigo) {
        const cod = 'CC-' + String(DB.ccs.reduce((x, c) => Math.max(x, +String(c['Código']).replace(/\D/g, '') || 0), 0) + 1).padStart(3, '0');
        DB.ccs.push({ 'Código': cod, 'Centro de custo': nome, 'Tipo': tipo, 'Ativo': ativo }); h(cod, 'Criado', '', nome); return { ok: true, codigo: cod };
      }
      const c = DB.ccs.find(x => x['Código'] === d.codigo); if (!c) erro('Centro de custo não encontrado.');
      const mud = [];
      if (c['Centro de custo'] !== nome) mud.push(['Nome', c['Centro de custo'], nome]);
      if (c['Tipo'] !== tipo) mud.push(['Tipo', c['Tipo'], tipo]);
      if (c['Ativo'] !== ativo) mud.push([ativo === 'Sim' ? 'Reativado' : 'Inativado', c['Ativo'], ativo]);
      if (mud.some(m => m[0] === 'Nome' || m[0] === 'Inativado') && !just) erro('Informe a justificativa para renomear ou inativar o centro de custo.');
      mud.forEach(m => h(c['Código'], m[0], m[1], m[2]));
      Object.assign(c, { 'Centro de custo': nome, 'Tipo': tipo, 'Ativo': ativo });
      return { ok: true, codigo: c['Código'] };
    },
    salvarArea(d) {
      const area = String(d.area || '').trim().toUpperCase();
      if (!/^[A-Z][A-Z0-9]{1,11}$/.test(area)) erro('Código da área: de 2 a 12 letras ou números, começando por letra.');
      const ativo = d.ativo === false ? 'Não' : 'Sim';
      if (ativo === 'Não' && DB.locais.some(l => l['Área'] === area && l['Ativo'] === 'Sim')) erro('A área ' + area + ' tem endereços ativos. Inative os endereços antes.');
      const est = (d.estrutura || []).filter(x => String(x.nome || '').trim());
      if (est.length > 4) erro('No máximo 4 partes depois da área.');
      const a = DB.areas.find(x => x['Área'] === area), reg = { 'Área': area, 'Descrição': d.descricao || '', 'Tipo': d.tipo || 'Armazenagem', 'Ativo': ativo, 'Estrutura': est.map(x => x.nome.trim() + ':' + x.digitos).join('|') };
      if (a) Object.assign(a, reg); else DB.areas.push(reg);
      let mudou = 0; DB.locais.forEach(l => { if (l['Área'] === area && l['Tipo'] !== reg['Tipo']) { l['Tipo'] = reg['Tipo']; mudou++; } });
      return { ok: true, area, enderecosAtualizados: mudou };
    },
    salvarLocal(d, eu) {
      let cod = String(d.codigo || '').trim().toUpperCase(), area = String(d.area || '').toUpperCase(), partes = [];
      if (d.novo) {
        const a = DB.areas.find(x => x['Área'] === area); if (!a || a['Ativo'] !== 'Sim') erro('Escolha uma área ativa.');
        const est = estruturaDemo(a);
        if (est.length) { const m = montarDemo(area, est, d.partes || []); cod = m.cod; partes = m.partes; } else cod = area;
        if (DB.locais.some(l => l['Código'] === cod)) erro('Já existe o local ' + cod + '.');
        DB.locais.push({ 'Código': cod, 'Descrição': d.descricao || '', 'Área': area, 'Ativo': 'Sim', 'Prateleira': '', 'Nível': '', 'Tipo': a['Tipo'],
          'Posição 1': partes[0] || '', 'Posição 2': partes[1] || '', 'Posição 3': partes[2] || '', 'Posição 4': partes[3] || '' });
        return { ok: true, codigo: cod };
      }
      const l = DB.locais.find(x => x['Código'] === cod); if (!l) erro('Local não encontrado.');
      if (d.ativo === false) {
        const est = estado();
        if (Object.keys(est).some(k => (est[k].locais[cod] || 0) > 1e-9)) erro('O local ' + cod + ' ainda tem saldo. Transfira antes de inativar.');
        if (DB.materiais.some(m => m['Local'] === cod && m['Ativo'] === 'Sim')) erro('O local ' + cod + ' é o local padrão de algum material ativo.');
      }
      Object.assign(l, { 'Descrição': d.descricao || '', 'Ativo': d.ativo === false ? 'Não' : 'Sim' });
      return { ok: true, codigo: cod };
    },
    gerarEnderecos(d) {
      const area = String(d.area || '').toUpperCase(), a = DB.areas.find(x => x['Área'] === area); if (!a) erro('Área não cadastrada.');
      const est = estruturaDemo(a); if (!est.length) erro('A área ' + area + ' não tem estrutura de endereço.');
      if ((d.faixas || []).length !== est.length) erro('Informe a faixa de cada parte.');
      const seq = (f, e) => { const x = String(f.de).trim().toUpperCase(), y = String(f.ate).trim().toUpperCase();
        if (/^\d+$/.test(x) && /^\d+$/.test(y)) { if (+x > +y || +y >= Math.pow(10, e.dig)) erro(e.nome + ': números de 0 a ' + (Math.pow(10, e.dig) - 1) + '.'); const l = []; for (let v = +x; v <= +y; v++) l.push(v); return l; }
        if (/^[A-Z]+$/.test(x) && /^[A-Z]+$/.test(y)) { const n = t => t.split('').reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0), t = v => { let s = ''; while (v > 0) { const r = (v - 1) % 26; s = String.fromCharCode(65 + r) + s; v = Math.floor((v - 1) / 26); } return s; };
          if (n(x) > n(y) || y.length > e.dig) erro(e.nome + ': confira as letras.'); const l = []; for (let v = n(x); v <= n(y); v++) l.push(t(v)); return l; }
        erro(e.nome + ': use números nos dois campos ou letras nos dois.'); };
      let combos = [[]]; d.faixas.forEach((f, i) => { const l = seq(f, est[i]), nn = []; combos.forEach(c => l.forEach(v => nn.push(c.concat([v])))); combos = nn; });
      if (combos.length > 500) erro('No máximo 500 endereços por vez.');
      let n = 0, ja = 0;
      combos.forEach(c => { const m = montarDemo(area, est, c); if (DB.locais.some(l => l['Código'] === m.cod)) { ja++; return; }
        DB.locais.push({ 'Código': m.cod, 'Descrição': d.descricao || '', 'Área': area, 'Ativo': 'Sim', 'Prateleira': '', 'Nível': '', 'Tipo': a['Tipo'],
          'Posição 1': m.partes[0] || '', 'Posição 2': m.partes[1] || '', 'Posição 3': m.partes[2] || '', 'Posição 4': m.partes[3] || '' }); n++; });
      return { ok: true, criados: n, existentes: ja };
    },
    abrirInventario(d, eu) {
      if (fimFechado() && d.data <= fimFechado()) erro('Período fechado. Use uma data posterior.');
      const tipo = d.tipo === 'Rotativo' ? 'Rotativo' : 'Geral', locSel = d.locais || [], matSel = tipo === 'Rotativo' ? (d.materiais || []) : [];
      if (tipo === 'Rotativo' && !matSel.length) erro('Escolha os materiais do inventário rotativo.');
      const fam = tipo === 'Rotativo' ? 'Todas' : (d.familia || 'Todas'), est = estado(), ab = invAbertos(), itens = [], vis = {};
      DB.materiais.forEach(m => {
        const cod = m['Código'];
        if (tipo === 'Rotativo' ? !matSel.includes(cod) : (fam !== 'Todas' && m['Família'] !== fam)) return;
        const e = est[cod] || { locais: {} };
        const add = loc => {
          if (!loc || vis[cod + '|' + loc] || (locSel.length && !locSel.includes(loc))) return;
          if (m['Ativo'] !== 'Sim' && !(Math.abs(e.locais[loc] || 0) > 1e-9)) return;
          vis[cod + '|' + loc] = 1;
          const b = bloqueio(ab, cod, m['Família'], loc, null); if (b) erro(cod + ' em ' + loc + ' já está no inventário ' + b + '.');
          itens.push({ cod, desc: m['Descrição'], loc, sis: arr(e.locais[loc] || 0), custo: custoDe(cod, est) });
        };
        Object.keys(e.locais).filter(l => Math.abs(e.locais[l]) > 1e-9).forEach(add);
        if (m['Ativo'] === 'Sim') add(m['Local']);
      });
      if (!itens.length) erro('Nenhum material neste filtro (local / família).');
      const id = 'I' + String(DB.inventarios.length + 1).padStart(6, '0');
      DB.inventarios.push({ 'ID': id, 'Data': d.data, 'Responsável': eu.nome, 'Família': fam, 'Itens contados': 0, 'Itens com divergência': 0, 'Acuracidade (%)': 0, 'Valor ajustado': 0, 'Observação': d.observacao || '',
        'Locais': locSel.length ? locSel.join(', ') : 'Todos', 'Status': 'Em contagem', 'Tipo': tipo, 'Materiais': matSel.join(', ') });
      itens.forEach(x => DB.inventarioItens.push({ 'Inventário': id, 'Código': x.cod, 'Material': x.desc, 'Saldo no sistema': x.sis, 'Contado': '', 'Diferença': '', 'Justificativa': '', 'Local': x.loc, 'Contagem 1': '', 'Contagem 2': '', 'Custo unitário': Math.round(x.custo * 100) / 100, 'Valor da diferença': '' }));
      return { ok: true, id, itens: itens.length };
    },
    contarInventario(d, eu) {
      const inv = DB.inventarios.find(i => i['ID'] === d.id); if (!inv) erro('Inventário não encontrado.');
      const st = inv['Status']; if (st !== 'Em contagem' && st !== 'Recontagem') erro('Este inventário não está em contagem.');
      const dig = {}; (d.itens || []).concat(d.extras || []).forEach(x => { dig[x.codigo + '|' + x.local] = x; });
      if (st === 'Em contagem') {
        const est = estado(), ab = invAbertos().filter(i => i.id === inv['ID']);
        (d.extras || []).forEach(x => {
          if (DB.inventarioItens.some(r => r['Inventário'] === inv['ID'] && r['Código'] === x.codigo && r['Local'] === x.local)) return;
          const m = DB.materiais.find(y => y['Código'] === x.codigo); if (!m) erro('Material não encontrado.');
          if (!bloqueio(ab, x.codigo, m['Família'], x.local, null)) erro(x.codigo + ' em ' + x.local + ' está fora do escopo deste inventário.');
          DB.inventarioItens.push({ 'Inventário': inv['ID'], 'Código': x.codigo, 'Material': m['Descrição'], 'Saldo no sistema': arr(((est[x.codigo] || { locais: {} }).locais[x.local]) || 0), 'Contado': '', 'Diferença': '', 'Justificativa': '', 'Local': x.local, 'Contagem 1': '', 'Contagem 2': '', 'Custo unitário': Math.round(custoDe(x.codigo, est) * 100) / 100, 'Valor da diferença': '' });
        });
        const linhas = DB.inventarioItens.filter(r => r['Inventário'] === inv['ID']);
        const falta = linhas.filter(r => !dig[r['Código'] + '|' + r['Local']]); if (falta.length) erro('Faltam ' + falta.length + ' itens sem contagem. Digite 0 para o que não foi encontrado.');
        let div = 0;
        linhas.forEach(r => { const c1 = Number(dig[r['Código'] + '|' + r['Local']].contado); r['Contagem 1'] = c1; if (Math.abs(c1 - r['Saldo no sistema']) < 1e-9) Object.assign(r, { 'Contado': c1, 'Diferença': 0 }); else div++; });
        inv['Contagem 1 por'] = eu.nome;
        if (!div) return { ok: true, id: inv['ID'], status: resumoCont(inv) };
        inv['Status'] = 'Recontagem'; return { ok: true, id: inv['ID'], status: 'Recontagem' };
      }
      const rec = DB.inventarioItens.filter(r => r['Inventário'] === inv['ID'] && r['Contagem 2'] === '' && Math.abs(r['Contagem 1'] - r['Saldo no sistema']) > 1e-9);
      if (rec.some(r => !dig[r['Código'] + '|' + r['Local']])) erro('Faltam itens da 2ª contagem.');
      rec.forEach(r => { const x = dig[r['Código'] + '|' + r['Local']], c2 = Number(x.contado), dif = arr(c2 - r['Saldo no sistema']); Object.assign(r, { 'Contagem 2': c2, 'Contado': c2, 'Diferença': dif, 'Valor da diferença': Math.round(dif * r['Custo unitário'] * 100) / 100 }); });
      inv['Contagem 2 por'] = eu.nome;
      return { ok: true, id: inv['ID'], status: resumoCont(inv) };
    },
    justificarInventario(d, eu) {
      const inv = DB.inventarios.find(i => i['ID'] === d.id); if (!inv || inv['Status'] !== 'Ajuste de diferenças') erro('Este inventário não está no ajuste de diferenças.');
      const j = {}; (d.itens || []).forEach(x => { j[x.codigo + '|' + x.local] = String(x.justificativa || '').trim(); });
      const dif = DB.inventarioItens.filter(r => r['Inventário'] === inv['ID'] && Number(r['Diferença']));
      const falta = dif.filter(r => !j[r['Código'] + '|' + r['Local']]); if (falta.length) erro('Informe o motivo de ' + falta[0]['Código'] + ' em ' + falta[0]['Local'] + '.');
      dif.forEach(r => { r['Justificativa'] = j[r['Código'] + '|' + r['Local']]; });
      return { ok: true, id: inv['ID'], status: fecharCont(inv, eu) };
    },
    decidirInventario(d, eu) {
      const inv = DB.inventarios.find(i => i['ID'] === d.id); if (!inv || inv['Status'] !== 'Aguardando aprovação') erro('Este inventário não está aguardando aprovação.');
      if (!d.aprovar && !d.motivo) erro('Informe o motivo da rejeição.');
      if (d.aprovar) ajustarInv(inv, eu); else inv['Valor ajustado'] = 0;
      Object.assign(inv, { 'Status': d.aprovar ? 'Concluído' : 'Rejeitado', 'Decidido por': eu.nome, 'Decidido em': hojeIso(), 'Motivo da decisão': d.motivo || '' });
      return { ok: true, id: inv['ID'] };
    },
    cancelarInventario(d, eu) {
      const inv = DB.inventarios.find(i => i['ID'] === d.id); if (!inv || !INV_ABERTO.includes(inv['Status'])) erro('Este inventário já foi encerrado.');
      if (inv['Status'] !== 'Em contagem' && !eu.permissoes.includes('aprovarInventario')) erro('Depois da 1ª contagem, só o administrador cancela o inventário.');
      Object.assign(inv, { 'Status': 'Cancelado', 'Decidido por': eu.nome, 'Decidido em': hojeIso(), 'Motivo da decisão': d.motivo || '' });
      return { ok: true };
    },
    fecharPeriodo(d, eu) {
      const comp = d.competencia, p = periodo(comp), fech = DB.fechamentos.filter(f => f['Status'] === 'Fechado').sort((a, b) => a['Competência'].localeCompare(b['Competência']));
      if (fech.length) { const u = fech[fech.length - 1]; const nx = periodo(u['Competência']).prox; if (comp !== nx) erro('O próximo período a fechar é ' + nx + ' (os fechamentos são em sequência).'); }
      if (p.fim >= ds(new Date())) erro('Este período só pode ser fechado depois de ' + p.fim.split('-').reverse().join('/') + '.');
      if (invAbertos().some(i => i.data <= p.fim)) erro('Há inventário em andamento dentro do período. Conclua ou cancele antes.');
      const movs = DB.movimentacoes.filter(m => m['Status'] !== 'Estornado' && m['Tipo'] !== 'Estorno');
      const est = {}; movs.filter(m => m['Data'] <= p.fim).forEach(m => { const e = est[m['Código']] = est[m['Código']] || { locais: {} }; const l = m['Local'] || '(sem local)';
        if (m['Tipo'] === 'Transferência') { e.locais[l] = arr((e.locais[l] || 0) - m['Quantidade']); e.locais[m['Local destino']] = arr((e.locais[m['Local destino']] || 0) + m['Quantidade']); } else e.locais[l] = arr((e.locais[l] || 0) + SINAL[m['Tipo']] * m['Quantidade']); });
      const estAt = estado();
      DB.fechSaldo = DB.fechSaldo.filter(x => x['Competência'] !== comp); DB.fechCons = DB.fechCons.filter(x => x['Competência'] !== comp);
      let valor = 0, ent = 0, cons = 0, desc = 0, aj = 0;
      Object.keys(est).forEach(cod => { const m = DB.materiais.find(x => x['Código'] === cod) || {}, cu = custoDe(cod, estAt); Object.keys(est[cod].locais).forEach(l => { const q = est[cod].locais[l]; if (Math.abs(q) < 1e-9) return; const v = Math.round(q * cu * 100) / 100; valor += Math.max(v, 0);
        DB.fechSaldo.push({ 'Competência': comp, 'Código': cod, 'Material': m['Descrição'], 'Família': m['Família'], 'Local': l, 'Saldo': q, 'Unidade': m['Unidade'], 'Último custo': cu, 'Custo médio': Math.round(((estAt[cod] || {}).cm || 0) * 100) / 100, 'Valor': v }); }); });
      const agr = {};
      movs.filter(m => m['Data'] >= p.ini && m['Data'] <= p.fim).forEach(m => {
        const c = m['Cód. mov.'], vt = Number(m['Valor total']) || 0;
        if (c === 'E01' || c === 'E02') { ent += vt; return; } if (c === 'A01') { aj += vt; return; } if (c === 'A02') { aj -= vt; return; }
        let tipo = null, sn = 1;
        if (m['Tipo'] === 'Saída') tipo = 'Consumo'; else if (c === 'E03' || c === 'E04') { tipo = 'Consumo'; sn = -1; } else if (m['Tipo'] === 'Entrega histórica') tipo = 'Entrega histórica'; else if (m['Tipo'] === 'Descarte') tipo = 'Descarte'; else if (c === 'F03') tipo = 'Baixa de ferramenta';
        if (!tipo) return;
        const cc = m['Centro de custo'] || '', k = cc + '|' + tipo + '|' + m['Código'], c0 = DB.ccs.find(x => x['Código'] === cc);
        const g = agr[k] = agr[k] || { 'Competência': comp, 'Centro de custo': cc, 'Nome do centro de custo': c0 ? c0['Centro de custo'] : (m['Destino'] || '(sem centro de custo)'), 'Tipo': tipo, 'Família': m['Família'], 'Código': m['Código'], 'Material': m['Material'], 'Unidade': m['Unidade'], 'Quantidade': 0, 'Valor': 0 };
        g['Quantidade'] = arr(g['Quantidade'] + sn * m['Quantidade']); g['Valor'] = Math.round((g['Valor'] + sn * vt) * 100) / 100;
        if (tipo === 'Descarte') desc += vt; else if (tipo !== 'Baixa de ferramenta') cons += sn * vt;
      });
      Object.values(agr).forEach(x => DB.fechCons.push(x));
      const r2 = x => Math.round(x * 100) / 100;
      const reg = { 'Competência': comp, 'Início': p.ini, 'Fim': p.fim, 'Tipo': DB.config['Tipo de fechamento'], 'Status': 'Fechado', 'Fechado em': hojeIso(), 'Fechado por': eu.nome, 'Valor do estoque': r2(valor), 'Entradas (R$)': r2(ent), 'Consumo (R$)': r2(cons), 'Descarte (R$)': r2(desc), 'Ajustes de inventário (R$)': r2(aj) };
      const f = DB.fechamentos.find(x => x['Competência'] === comp); if (f) Object.assign(f, reg); else DB.fechamentos.push(reg);
      return { ok: true, competencia: comp, inicio: p.ini, fim: p.fim, valorEstoque: reg['Valor do estoque'], consumo: reg['Consumo (R$)'] };
    },
    reabrirPeriodo(d, eu) {
      if (!d.justificativa) erro('Informe a justificativa da reabertura.');
      const fech = DB.fechamentos.filter(f => f['Status'] === 'Fechado').sort((a, b) => a['Competência'].localeCompare(b['Competência']));
      if (!fech.length || fech[fech.length - 1]['Competência'] !== d.competencia) erro('Só o último período fechado pode ser reaberto.');
      DB.fechSaldo = DB.fechSaldo.filter(x => x['Competência'] !== d.competencia); DB.fechCons = DB.fechCons.filter(x => x['Competência'] !== d.competencia);
      Object.assign(fech[fech.length - 1], { 'Status': 'Reaberto', 'Reaberto em': hojeIso(), 'Reaberto por': eu.nome, 'Justificativa da reabertura': d.justificativa });
      return { ok: true, competencia: d.competencia };
    },
    arquivar() { erro('No modo demonstração o arquivamento não grava nada. Na planilha real, as movimentações vão para a aba MovArquivo.'); },
    fechamento(d, eu) { const f = l => { const x = l.filter(r => r['Competência'] === d.competencia); return eu && !eu.permissoes.includes('verCustos') ? semCustos(x) : x; }; return { ok: true, competencia: d.competencia, saldo: f(DB.fechSaldo), consumo: f(DB.fechCons) }; },
    salvarFamilia(d) {
      if (!/^[A-Z]{2,4}$/.test(d.prefixo)) erro('Prefixo deve ter de 2 a 4 letras.');
      upsert(DB.familias, 'Família', d.familia, { 'Família': d.familia, 'Prefixo': d.prefixo, 'Ativo': d.ativo ? 'Sim' : 'Não' }); return { ok: true };
    }
  };
  function resumoCont(inv) {
    const linhas = DB.inventarioItens.filter(r => r['Inventário'] === inv['ID']);
    let div = 0, valor = 0; linhas.forEach(r => { const dif = arr(Number(r['Contado']) - r['Saldo no sistema']); if (dif) { div++; valor += dif * r['Custo unitário']; } });
    Object.assign(inv, { 'Itens contados': linhas.length, 'Itens com divergência': div, 'Acuracidade (%)': Math.round((linhas.length - div) / linhas.length * 1000) / 10, 'Valor ajustado': Math.round(valor * 100) / 100, 'Status': div ? 'Ajuste de diferenças' : 'Concluído' });
    return inv['Status'];
  }
  function fecharCont(inv, eu) {
    const linhas = DB.inventarioItens.filter(r => r['Inventário'] === inv['ID']);
    let div = 0, valor = 0, aprov = false; const lim = Number(DB.config['Inventário: aprovar ajustes acima de (R$)']) || 0;
    linhas.forEach(r => { const dif = arr(Number(r['Contado']) - r['Saldo no sistema']); if (dif) { div++; const v = dif * r['Custo unitário']; valor += v; if (lim <= 0 || Math.abs(v) > lim) aprov = true; } });
    Object.assign(inv, { 'Itens contados': linhas.length, 'Itens com divergência': div, 'Acuracidade (%)': Math.round((linhas.length - div) / linhas.length * 1000) / 10, 'Valor ajustado': Math.round(valor * 100) / 100 });
    if (!div) { inv['Status'] = 'Concluído'; return 'Concluído'; }
    if (aprov) { inv['Status'] = 'Aguardando aprovação'; return inv['Status']; }
    ajustarInv(inv, eu); inv['Status'] = 'Concluído'; inv['Decidido por'] = 'Automático (abaixo do limite)'; return 'Concluído';
  }
  function ajustarInv(inv, eu) {
    const linhas = DB.inventarioItens.filter(r => r['Inventário'] === inv['ID'] && Number(r['Diferença']));
    const adm = { nome: eu.nome, permissoes: PERM_ADMIN() };
    ['A01', 'A02'].forEach(c => {
      const itens = linhas.filter(r => c === 'A01' ? r['Diferença'] > 0 : r['Diferença'] < 0).map(r => ({ codigo: r['Código'], quantidade: Math.abs(r['Diferença']), local: r['Local'] }));
      if (itens.length) movimentar({ mov: c, documento: inv['ID'].replace(/^I/, 'IV-'), data: inv['Data'], justificativa: 'Inventário ' + inv['ID'] + ' · ' + linhas.map(r => r['Código'] + ': ' + r['Justificativa']).join('; '), inventario: inv['ID'], itens }, adm, true);
    });
  }
  function periodo(comp) {
    const [y, m] = comp.split('-').map(Number), civil = DB.config['Tipo de fechamento'] === 'Mês civil', dia = Number(DB.config['Dia de início do período de medição']) || 1;
    const f = (yy, mm, dd) => ds(new Date(yy, mm - 1, dd, 12));
    const prox = f(y, m + 1, 1).slice(0, 7);
    return civil || dia <= 1 ? { ini: f(y, m, 1), fim: f(y, m + 1, 0), prox } : { ini: f(y, m - 1, dia), fim: f(y, m, dia - 1), prox };
  }
  function estruturaDemo(a) { return String((a || {})['Estrutura'] || '').split('|').map(x => { const p = x.split(':'); return { nome: (p[0] || '').trim(), dig: +p[1] || 0 }; }).filter(x => x.nome && x.dig); }
  function montarDemo(area, est, partes) {
    if (partes.length !== est.length) erro('Informe ' + est.map(e => e.nome).join(', ') + '.');
    const f = partes.map((v, i) => { const t = String(v == null ? '' : v).trim().toUpperCase(), e = est[i]; if (!t) erro('Informe ' + e.nome + '.');
      if (/^\d+$/.test(t)) { if (+t >= Math.pow(10, e.dig)) erro(e.nome + ': no máximo ' + e.dig + ' dígito(s).'); return String(+t).padStart(e.dig, '0'); }
      if (!/^[A-Z0-9]+$/.test(t) || t.length > e.dig) erro(e.nome + ': use até ' + e.dig + ' letra(s) ou número(s).'); return t; });
    return { cod: [area].concat(f).join('-'), partes: f };
  }
  function renomear(de, para, checar) {
    const l = DB.locais.find(x => x['Código'] === de); if (!l) erro('Local não encontrado: ' + de);
    if (checar && DB.locais.some(x => x['Código'] === para)) erro('Já existe o local ' + para + '.');
    const pp = para.split('-'), aN = pp.length > 1 ? DB.areas.find(x => x['Área'] === pp[0]) : null, estN = estruturaDemo(aN);
    if (checar && estN.length && pp.length - 1 !== estN.length) erro('A área ' + pp[0] + ' usa ' + estN.map(e => e.nome).join('-') + ' (' + estN.length + ' parte(s) depois da área). Ex.: ' + [pp[0]].concat(estN.map((e, i) => String(i + 1).padStart(e.dig, '0'))).join('-') + '.');
    if (checar && estN.length) { const m = montarDemo(pp[0], estN, pp.slice(1)); if (m.cod !== para) erro('Pela estrutura da área ' + pp[0] + ', o código seria ' + m.cod + '.'); }
    Object.assign(l, { 'Código': para }, aN && estN.length === pp.length - 1 ? { 'Área': pp[0], 'Prateleira': '', 'Nível': '', 'Posição 1': pp[1] || '', 'Posição 2': pp[2] || '', 'Posição 3': pp[3] || '', 'Posição 4': pp[4] || '' } : {});
    DB.movimentacoes.forEach(m => { if (m['Local'] === de) m['Local'] = para; if (m['Local destino'] === de) m['Local destino'] = para; });
    DB.materiais.forEach(m => { if (m['Local'] === de) m['Local'] = para; });
    DB.ferramentas.forEach(m => { if (m['Local'] === de) m['Local'] = para; });
    DB.inventarioItens.forEach(m => { if (m['Local'] === de) m['Local'] = para; });
  }
  function upsert(lista, chave, valor, reg) {
    const i = lista.findIndex(x => String(x[chave]).toLowerCase() === String(valor).toLowerCase());
    if (i >= 0) lista[i] = reg; else lista.push(reg);
  }

  function hojeIso() { const d = new Date(); return ds(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00'; }
  function perfilDe(u) { const d = defPerfil(u['Perfil']); return { usuario: u['Usuário'], nome: u['Nome'], perfil: u['Perfil'], permissoes: d ? permsDaDef(d) : [], modulos: d ? d.modulos : {}, trocarSenha: u['Trocar senha'] === 'Sim' }; }

  function gerar() {
    const hoje = ds(new Date());
    const ini = addD(hoje, -155);
    DB = {
      ok: true, geradoEm: hoje + 'T08:00:00', perfisDef: Object.keys(PERFIS_LEGADO).map(n => defDoLegado(n, PERFIS_LEGADO[n])),
      config: { 'Nome da operação': 'TPC · REFAP — Almoxarifado (demonstração)', 'Dias sem saída para item parado': 90, 'Janela do consumo médio (dias)': 90, 'Alerta de validade (dias)': 30, 'Prazo de reposição padrão (dias)': 15, 'Endereço do site': '',
        'Requisição exige aprovação': 'Não', 'Prazo padrão de empréstimo (dias)': 1, 'Assinatura no empréstimo de ferramentas': 'Sim', 'Assinatura na entrega de EPI': 'Sim', 'Bloquear empréstimo com atraso': 'Sim',
        'Tipo de fechamento': 'Período de medição', 'Dia de início do período de medição': 26, 'Inventário: aprovar ajustes acima de (R$)': 0, 'Inventário rotativo: dias entre contagens A/B/C': '30/90/180', 'Meses mantidos no site': 12 },
      usuarios: [['admin', 'Carlos Almeida', 'carlos.almeida@exemplo.com', 'Administrador'], ['almox', 'Fernanda Rocha', 'fernanda.rocha@exemplo.com', 'Entrada e saída'], ['inventario', 'Marcos Vieira', '', 'Inventário'], ['consulta', 'Juliana Prado', 'juliana.prado@exemplo.com', 'Consulta'], ['aprovador', 'Paulo Mendes', '', 'Aprovador'], ['solicitante', 'Ana Lima', '', 'Solicitante'], ['contador', 'Tiago Nunes', '', 'Contador']]
        .map(u => ({ 'Usuário': u[0], 'Nome': u[1], 'E-mail': u[2], 'Perfil': u[3], 'Ativo': 'Sim', 'Trocar senha': 'Não', senha: 'tpc123', 'Criado em': '', 'Último acesso': '' })),
      destinatarios: [{ 'Nome': 'Carlos Almeida', 'E-mail': 'carlos.almeida@exemplo.com', 'Alerta imediato': 'Sim', 'Resumo diário': 'Sim', 'Ativo': 'Sim' }, { 'Nome': 'Compras', 'E-mail': 'compras@exemplo.com', 'Alerta imediato': 'Não', 'Resumo diário': 'Sim', 'Ativo': 'Sim' }],
      familias: [['Ferramentas', 'FER'], ['Produtos de limpeza', 'PLI'], ['Acessórios de limpeza', 'ALI'], ['Lubrificantes e fluidos', 'LUB'], ['Peças e componentes', 'PEC'], ['Material elétrico', 'ELE'], ['Material de escritório', 'ESC'], ['Consumíveis gerais', 'CON']]
        .map(f => ({ 'Família': f[0], 'Prefixo': f[1], 'Ativo': 'Sim' })),
      pessoas: [['Rafael Souza', '2210', 'Operador de pá carregadeira'], ['Diego Martins', '2214', 'Operador de escavadeira'], ['Lucas Pereira', '2302', 'Auxiliar de limpeza'], ['Bruno Costa', '2120', 'Mecânico'], ['Paulo Henrique', '2305', 'Auxiliar de limpeza']]
        .map(p => ({ 'Nome': p[0], 'Matrícula': p[1], 'Função': p[2], 'Ativo': 'Sim' })),
      ccs: [['Pá carregadeira SEM 656D — 01', 'Equipamento'], ['Pá carregadeira SEM 656D — 02', 'Equipamento'], ['Escavadeira CAT 320GC', 'Equipamento'], ['Ponte rolante', 'Equipamento'], ['Descoque', 'Atividade'], ['Limpeza de equipamentos de carregamento', 'Atividade'], ['Balança rodoviária', 'Área'], ['Pátio de coque', 'Área'], ['Administrativo', 'Área'], ['Uso individual (EPI)', 'Atividade']]
        .map((d, i) => ({ 'Código': 'CC-' + String(i + 1).padStart(3, '0'), 'Centro de custo': d[0], 'Tipo': d[1], 'Ativo': 'Sim' })),
      ccHist: [], areas: [], fechamentos: [], fechSaldo: [], fechCons: [],
      materiais: [], movimentacoes: [], inventarios: [], inventarioItens: [], locais: [], cas: [], assinaturas: [], solicitacoes: [], ferramentas: []
    };
    // [código, descrição, família, UN, local, mín, máx, validade, custo, prob. saída/dia, qtd máx saída, destinos, repõe]
    const M = [
      ['FER-001', 'Disco de corte 7"', 'Ferramentas', 'UN', 'A-01', 10, 40, 0, 9.8, .35, 3, [0, 1, 2, 3], 1],
      ['FER-002', 'Disco de desbaste 7"', 'Ferramentas', 'UN', 'A-01', 6, 25, 0, 14.5, .22, 2, [0, 1, 2], 0],
      ['FER-003', 'Broca aço rápido 10 mm', 'Ferramentas', 'UN', 'A-02', 4, 15, 0, 18.9, .06, 1, [3], 1],
      ['FER-004', 'Lâmina de serra manual 12"', 'Ferramentas', 'UN', 'A-02', 5, 20, 0, 7.4, .08, 2, [3, 0], 1],
      ['PLI-001', 'Detergente neutro 5 L', 'Produtos de limpeza', 'GL', 'B-01', 4, 16, 1, 27.9, .25, 1, [5, 8], 1],
      ['PLI-002', 'Desengraxante industrial 5 L', 'Produtos de limpeza', 'GL', 'B-01', 6, 20, 1, 64.0, .3, 2, [5, 4], 1],
      ['PLI-003', 'Água sanitária 5 L', 'Produtos de limpeza', 'GL', 'B-02', 3, 12, 1, 15.5, .12, 1, [8, 5], 1],
      ['PLI-004', 'Álcool 70% 1 L', 'Produtos de limpeza', 'UN', 'B-02', 6, 24, 1, 9.2, .06, 1, [8], 1],
      ['ALI-001', 'Vassoura de piaçava', 'Acessórios de limpeza', 'UN', 'C-01', 4, 12, 0, 22.0, .07, 1, [5, 7], 1],
      ['ALI-002', 'Rodo de borracha 60 cm', 'Acessórios de limpeza', 'UN', 'C-01', 3, 10, 0, 26.5, .04, 1, [5], 1],
      ['ALI-003', 'Pano de chão alvejado', 'Acessórios de limpeza', 'UN', 'C-02', 10, 40, 0, 4.9, .3, 4, [5, 8], 1],
      ['ALI-004', 'Saco de lixo 100 L (pct 100)', 'Acessórios de limpeza', 'PCT', 'C-02', 3, 10, 0, 58.0, .1, 1, [7, 8, 5], 1],
      ['ALI-005', 'Escova de nylon com cabo', 'Acessórios de limpeza', 'UN', 'C-03', 4, 12, 0, 19.0, .09, 1, [5], 1],
      ['LUB-001', 'Graxa EP2', 'Lubrificantes e fluidos', 'KG', 'D-01', 20, 60, 0, 24.0, .28, 3, [0, 1, 2], 1],
      ['LUB-002', 'Óleo hidráulico ISO 68', 'Lubrificantes e fluidos', 'L', 'D-02', 40, 200, 0, 21.5, .1, 20, [0, 1, 2], 1],
      ['LUB-003', 'Óleo de motor 15W40', 'Lubrificantes e fluidos', 'L', 'D-02', 30, 120, 0, 26.0, .08, 18, [0, 1, 2], 1],
      ['PEC-001', 'Filtro de óleo motor SEM 656D', 'Peças e componentes', 'UN', 'E-01', 2, 6, 0, 148.0, .02, 1, [0, 1], 1],
      ['PEC-002', 'Filtro de ar CAT 320GC', 'Peças e componentes', 'UN', 'E-01', 1, 4, 0, 412.0, .012, 1, [2], 1],
      ['PEC-003', 'Dente de caçamba', 'Peças e componentes', 'UN', 'E-02', 4, 12, 0, 189.0, .02, 2, [0, 1, 2], 1],
      ['ELE-001', 'Lâmpada LED tubular 18 W', 'Material elétrico', 'UN', 'F-01', 6, 20, 0, 16.0, .05, 2, [6, 7, 3], 1],
      ['ELE-002', 'Fita isolante 19 mm x 20 m', 'Material elétrico', 'RL', 'F-01', 5, 20, 0, 6.5, .1, 2, [3, 6], 1],
      ['ESC-001', 'Papel A4 (resma 500 fl)', 'Material de escritório', 'PCT', 'G-01', 2, 10, 0, 29.9, 0, 1, [8], 0],
      ['CON-001', 'Abraçadeira de nylon 200 mm (pct 100)', 'Consumíveis gerais', 'PCT', 'G-02', 3, 12, 0, 21.0, .06, 1, [3, 0], 1],
      ['CON-002', 'Estopa', 'Consumíveis gerais', 'KG', 'G-02', 10, 40, 0, 11.0, .32, 2, [0, 1, 2, 5], 1]
    ];
    const AREA = { A: 'Ferramentas', B: 'Produtos de limpeza', C: 'Acessórios de limpeza', D: 'Lubrificantes', E: 'Peças', F: 'Elétrico', G: 'Escritório e consumíveis' };
    DB.locais = [{ 'Código': 'GERAL', 'Descrição': 'Local geral / não definido', 'Área': '', 'Ativo': 'Sim' }]
      .concat(Array.from(new Set(M.map(m => m[4]))).sort().map(c => ({ 'Código': c, 'Descrição': 'Estante ' + c[0] + ', prateleira ' + c.slice(2), 'Área': AREA[c[0]], 'Ativo': 'Sim' })))
      .concat([{ 'Código': 'OFICINA', 'Descrição': 'Armário da oficina (uso rápido)', 'Área': 'Manutenção', 'Ativo': 'Sim' },
        { 'Código': 'CONTAINER-1', 'Descrição': 'Container de apoio no pátio', 'Área': 'Pátio', 'Ativo': 'Sim' }]);
    M.forEach(m => DB.materiais.push({ 'Código': m[0], 'Descrição': m[1], 'Família': m[2], 'Unidade': m[3], 'Local': m[4], 'Estoque mínimo': m[5], 'Estoque máximo': m[6], 'Prazo de reposição (dias)': m[0].startsWith('PEC') ? 30 : '', 'Controla validade': m[7] ? 'Sim' : 'Não', 'Ativo': 'Sim', 'Observação': '' }));

    const resp = [{ nome: 'Carlos Almeida' }, { nome: 'Fernanda Rocha' }];
    const quem = { 0: 'Rafael Souza', 1: 'Rafael Souza', 2: 'Diego Martins', 3: 'Bruno Costa', 4: 'Bruno Costa', 5: 'Lucas Pereira', 6: 'Bruno Costa', 7: 'Paulo Henrique', 8: 'Lucas Pereira' };
    const dest = DB.ccs.map(d => d['Centro de custo']);
    let nf = 18230;
    const loteVal = (m, dia, ix) => m[7] ? { lote: 'L' + dia.replace(/-/g, '').slice(2) + ix, validade: addD(dia, m[0] === 'PLI-004' ? 175 : 360) } : {};
    // saldo inicial
    M.forEach((m, ix) => {
      const lv = loteVal(m, ini, ix);
      movimentar({ tipo: 'Entrada', data: ini, fornecedor: 'SALDO INICIAL', justificativa: 'Carga inicial do estoque', itens: [{ codigo: m[0], quantidade: m[0] === 'ESC-001' ? 8 : Math.round(m[6] * .8), valorUnitario: m[8], lote: lv.lote, validade: lv.validade }] }, resp[0]);
    });
    const pend = {};
    for (let dia = addD(ini, 1); dia <= hoje; dia = addD(dia, 1)) {
      const dow = new Date(dia + 'T12:00:00').getDay();
      if (dow === 0) continue;
      M.forEach((m, ix) => {
        if (pend[m[0]] === dia) {
          const s = estado()[m[0]].saldo;
          const lv = loteVal(m, dia, ix);
          movimentar({ tipo: 'Entrada', data: dia, nf: String(nf++), fornecedor: ['Comercial Sul Ltda', 'Distribuidora Gaúcha', 'Ferragens Canoas'][ix % 3], requisicao: 'PC-' + (4500 + ix), itens: [{ codigo: m[0], quantidade: Math.max(Math.round(m[6] - s), 1), valorUnitario: Math.round(m[8] * (1 + rnd() * .08) * 100) / 100, lote: lv.lote, validade: lv.validade }] }, resp[ix % 2]);
          delete pend[m[0]];
        }
        if (rnd() < m[9]) {
          const est = estado()[m[0]];
          const q = Math.min(1 + Math.floor(rnd() * m[10]), est.saldo);
          if (q > 0) {
            const di = m[11][Math.floor(rnd() * m[11].length)];
            movimentar({ tipo: 'Saída', data: dia, pessoa: quem[di], destino: dest[di], requisicao: rnd() < .4 ? 'RQ-' + Math.floor(1000 + rnd() * 9000) : '', itens: [{ codigo: m[0], quantidade: q }] }, resp[Math.floor(rnd() * 2)]);
            if (rnd() < .03) movimentar({ tipo: 'Devolução', data: dia, pessoa: quem[di], destino: dest[di], observacao: 'Sobrou da atividade', itens: [{ codigo: m[0], quantidade: 1 }] }, resp[0]);
          }
          const s2 = estado()[m[0]].saldo;
          if (m[12] && s2 < m[5] && !pend[m[0]] && addD(hoje, -12) > dia) pend[m[0]] = addD(dia, 6 + Math.floor(rnd() * 6));
        }
      });
    }
    // EPI de exemplo: tipos, CAs, materiais e entregas históricas (fichas em papel) com durabilidade diferente por CA
    const EPIF = [['EPI - Luva de vaqueta', 'LVA', 'LUVA DE VAQUETA', 'PAR', [['25387', 'Valcan EPI', 46.72, 21], ['39773', 'Frassini EPIs', 17, 9]]],
      ['EPI - Respirador PFF', 'PFF', 'RESPIRADOR PFF2', 'UN', [['38955', 'SBPR (Air Safety)', 3.88, 4]]],
      ['EPI - Óculos de segurança', 'OCU', 'ÓCULOS DE SEGURANÇA', 'UN', [['11268', 'Kalipso', 4.52, 25], ['39190', '3M do Brasil', 56.55, 60]]],
      ['EPI - Botina', 'BOT', 'BOTINA TAM 41', 'PAR', [['47225', 'Marluvas', 142.35, 120]]]];
    // um material por CA / fabricante (cada um tem seu custo e seu saldo)
    EPIF.forEach(([fam, pre, desc, un, cas]) => {
      DB.familias.push({ 'Família': fam, 'Prefixo': pre, 'Ativo': 'Sim' });
      cas.forEach((c, k) => {
        DB.cas.push({ 'CA': c[0], 'Tipo de EPI': fam, 'Fabricante': c[1], 'Descrição': desc, 'Validade do CA': c[0] === '39773' ? addD(hoje, 20) : '', 'Preço de referência': c[2], 'Base do preço': 'Pesquisa online', 'Ativo': 'Sim' });
        DB.materiais.push({ 'Código': pre + '-00' + (k + 1), 'Descrição': desc + ' ' + c[1].split(' ')[0].toUpperCase(), 'Família': fam, 'Unidade': un, 'Local': 'E-02', 'Estoque mínimo': 5, 'Estoque máximo': 30, 'Prazo de reposição (dias)': '', 'Controla validade': 'Não', 'Ativo': 'Sim', 'Observação': '', 'CA padrão': c[0], 'Último custo': c[2], 'Data do último custo': addD(hoje, -40), 'Origem do custo': 'Pesquisa online' });
      });
    });
    const funcEPI = ['Rafael Souza', 'Diego Martins', 'Lucas Pereira', 'Bruno Costa', 'Paulo Henrique'];
    EPIF.forEach(([fam, pre, desc, un, cas]) => funcEPI.forEach((p, pi) => {
      const kc = pi % cas.length, c = cas[kc];
      let d = addD(ini, pi);
      let k = 0;
      while (d < hoje) {
        movimentar({ tipo: 'Entrega histórica', data: d, pessoa: p, destino: 'Uso individual (EPI)', motivo: k === 0 ? 'Kit de admissão' : 'Troca por desgaste', aceite: 'Ficha física RE0492', itens: [{ codigo: pre + '-00' + (kc + 1), quantidade: 1, ca: c[0] }] }, { nome: 'Carga histórica' });
        k++;
        d = addD(d, Math.max(2, Math.round(c[3] * (0.6 + rnd() * 0.9) * (pi === 0 ? 0.6 : 1))));
      }
    }));
    EPIF.forEach(([fam, pre, desc, un, cas]) => movimentar({ tipo: 'Entrada', data: addD(hoje, -5), nf: '20111', fornecedor: 'Distribuidora EPI Sul', itens: [{ codigo: pre + '-001', quantidade: 20, valorUnitario: cas[0][2], ca: cas[0][0], local: 'E-02' }] }, resp[0]));
    // ferramentas de empréstimo: família própria, entrada sem NF e três empréstimos (um devolvido, um em aberto e um atrasado)
    DB.familias.push({ 'Família': 'Ferramentas de empréstimo', 'Prefixo': 'FEM', 'Ativo': 'Sim' });
    [['FEM-001', 'Chave de impacto pneumática 1/2"', 3, 'Schulz CPC-1/2'], ['FEM-002', 'Lixadeira angular 7" 2200 W', 2, 'Bosch GWS 22-180'], ['FEM-003', 'Talha manual de corrente 1 t', 2, 'Vonder TM-1000']].forEach(f => {
      DB.materiais.push({ 'Código': f[0], 'Descrição': f[1], 'Família': 'Ferramentas de empréstimo', 'Unidade': 'UN', 'Local': 'A-02', 'Estoque mínimo': 0, 'Estoque máximo': 0, 'Prazo de reposição (dias)': '', 'Controla validade': 'Não', 'Ativo': 'Sim', 'Observação': '', 'CA padrão': '' });
      API.salvarFerramenta({ codigo: f[0], quantidade: f[2], modelo: f[3], local: 'A-02', darEntrada: true, valorUnitario: 0 }, resp[0]);
    });
    const ass = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const termo = { assinatura: ass, declaracao: 'Termo de responsabilidade (demonstração)' };
    const e1 = movimentar(Object.assign({ mov: 'F01', data: addD(hoje, -12), pessoa: 'Bruno Costa', destino: 'Pá carregadeira SEM 656D — 01', prevista: addD(hoje, -11), itens: [{ patrimonio: 'FEM-001-P01' }] }, termo), resp[0]);
    movimentar({ mov: 'F02', data: addD(hoje, -11), docOrigem: e1.documento, motivo: 'Precisa de manutenção', observacao: 'Gatilho travando', itens: [{ patrimonio: 'FEM-001-P01' }] }, resp[0]);
    movimentar(Object.assign({ mov: 'F01', data: addD(hoje, -4), pessoa: 'Rafael Souza', destino: 'Descoque', prevista: addD(hoje, -2), itens: [{ patrimonio: 'FEM-002-P01' }] }, termo), resp[0]);
    movimentar(Object.assign({ mov: 'F01', data: hoje, pessoa: 'Diego Martins', destino: 'Ponte rolante', prevista: addD(hoje, 1), itens: [{ patrimonio: 'FEM-003-P01' }, { patrimonio: 'FEM-001-P02' }] }, termo), resp[0]);
    // transferências de exemplo: parte da graxa e da estopa vai para o armário da oficina; um galão de desengraxante para o container
    const dT = addD(hoje, -20);
    movimentar({ tipo: 'Transferência', data: dT, justificativa: 'Estoque de uso rápido na oficina', itens: [
      { codigo: 'LUB-001', quantidade: Math.min(10, Math.floor(estado()['LUB-001'].locais['D-01'] / 2)), local: 'D-01', localDestino: 'OFICINA' },
      { codigo: 'CON-002', quantidade: Math.min(8, Math.floor(estado()['CON-002'].locais['G-02'] / 2)), local: 'G-02', localDestino: 'OFICINA' }] }, resp[0]);
    const dz = estado()['PLI-002'].locais['B-01'];
    if (dz >= 2) movimentar({ tipo: 'Transferência', data: dT, justificativa: 'Apoio à limpeza no pátio', itens: [{ codigo: 'PLI-002', quantidade: 2, local: 'B-01', localDestino: 'CONTAINER-1' }] }, resp[1]);
    // endereços com estrutura por área: ALM = Corredor(3)·Coluna(3)·Nível(3); estante A..G vira coluna 001..007 do corredor 001
    DB.areas = [['ALM', 'Almoxarifado principal', 'Armazenagem', 'Corredor:3|Coluna:3|Nível:3'], ['OFICINA', 'Armário da oficina (uso rápido)', 'Armazenagem', ''], ['PATIO', 'Container de apoio no pátio', 'Armazenagem', 'Posição:2'],
      ['HIGIENIZACAO', 'EPIs aguardando higienização', 'Higienização', ''], ['GERAL', 'Local geral / não definido', 'Armazenagem', '']].map(a => ({ 'Área': a[0], 'Descrição': a[1], 'Tipo': a[2], 'Ativo': 'Sim', 'Estrutura': a[3] }));
    DB.locais.slice().forEach(l => {
      const c = l['Código'], m = c.match(/^([A-G])-(\d{2})$/);
      if (m) { const desc = 'Estante ' + m[1] + ' · ' + (l['Área'] || ''); renomear(c, 'ALM-001-' + String('ABCDEFG'.indexOf(m[1]) + 1).padStart(3, '0') + '-' + String(+m[2]).padStart(3, '0'), false); l['Descrição'] = desc; }
      else if (c === 'CONTAINER-1') renomear(c, 'PATIO-01', false);
      else l['Área'] = c === 'OFICINA' ? 'OFICINA' : c === 'GERAL' ? 'GERAL' : l['Área'];
      l['Tipo'] = l['Tipo'] || 'Armazenagem';
    });
    if (!DB.locais.some(l => l['Código'] === 'HIGIENIZACAO')) DB.locais.push({ 'Código': 'HIGIENIZACAO', 'Descrição': 'EPIs aguardando higienização', 'Área': 'HIGIENIZACAO', 'Ativo': 'Sim', 'Prateleira': '', 'Nível': '', 'Tipo': 'Higienização' });
    ['ALM-001-001-003', 'ALM-001-002-003', 'ALM-001-003-003'].forEach(c => { if (!DB.locais.some(l => l['Código'] === c)) DB.locais.push({ 'Código': c, 'Descrição': 'Vazio', 'Área': 'ALM', 'Ativo': 'Sim', 'Prateleira': '', 'Nível': '', 'Tipo': 'Armazenagem', 'Posição 1': '001', 'Posição 2': c.slice(8, 11), 'Posição 3': '003' }); });
    // pessoas e materiais sempre em maiúsculas
    DB.pessoas.forEach(p => { p['Nome'] = String(p['Nome']).toUpperCase(); p['Função'] = String(p['Função'] || '').toUpperCase(); });
    DB.materiais.forEach(m => { m['Descrição'] = String(m['Descrição']).toUpperCase(); });
    DB.movimentacoes.forEach(m => { if (m['Entregue a / Devolvido por']) m['Entregue a / Devolvido por'] = String(m['Entregue a / Devolvido por']).toUpperCase(); m['Material'] = String(m['Material'] || '').toUpperCase(); });
    DB.solicitacoes.forEach(x => { if (x['Retirar por']) x['Retirar por'] = String(x['Retirar por']).toUpperCase(); });
    // inventário de acessórios de limpeza há ~40 dias: abrir → 1ª contagem → 2ª → aprovação
    const dInv = addD(hoje, -40);
    const adm = { nome: 'Carlos Almeida', permissoes: PERM_ADMIN() };
    const iv = API.abrirInventario({ data: dInv, tipo: 'Geral', familia: 'Acessórios de limpeza', observacao: 'Inventário mensal' }, { nome: 'Marcos Vieira' });
    const lin = DB.inventarioItens.filter(r => r['Inventário'] === iv.id);
    const cont = r => ({ codigo: r['Código'], local: r['Local'], contado: r['Código'] === 'ALI-003' ? Math.max(r['Saldo no sistema'] - 3, 0) : r['Saldo no sistema'], justificativa: 'Panos descartados por contaminação com óleo sem registro de saída' });
    API.contarInventario({ id: iv.id, itens: lin.map(cont) }, { nome: 'Tiago Nunes' });
    API.contarInventario({ id: iv.id, itens: lin.filter(r => r['Código'] === 'ALI-003').map(cont) }, { nome: 'Marcos Vieira' });
    API.justificarInventario({ id: iv.id, itens: lin.filter(r => r['Código'] === 'ALI-003').map(cont) }, { nome: 'Marcos Vieira' });
    API.decidirInventario({ id: iv.id, aprovar: true, motivo: 'Conferido' }, adm);
    DB.movimentacoes.forEach(m => { if (m['Data'] > dInv && m['Inventário']) m['Data'] = dInv; });
    // centro de custo nas movimentações geradas
    DB.movimentacoes.forEach(m => { if (m['Destino'] && !m['Centro de custo']) { const c = ccDe(m['Destino']); if (c) m['Centro de custo'] = c['Código']; } });
  }

  const PERM_ACAO = { estornar: 'estornar', abrirInventario: 'inventario', cancelarInventario: 'inventario', contarInventario: 'contar', justificarInventario: 'inventario', decidirInventario: 'aprovarInventario',
    salvarArea: 'locais', gerarEnderecos: 'locais', renomearLocal: 'config', salvarCentroCusto: 'destinos', fecharPeriodo: 'fechar', arquivar: 'config', reabrirPeriodo: 'fechar', fechamento: 'consultar', salvarMaterial: 'materiais', salvarCA: 'materiais', assinaturas: 'consultar', salvarLocal: 'locais', salvarPessoa: 'pessoas', salvarDestino: 'destinos', salvarFamilia: 'familias',
    salvarUsuario: 'usuarios', salvarPerfil: 'usuarios', excluirPerfil: 'usuarios', redefinirSenha: 'usuarios', salvarDestinatario: 'alertas', removerDestinatario: 'alertas', salvarConfig: 'config',
    solicitar: 'solicitar', salvarFerramenta: 'emprestar', situacaoFerramenta: 'emprestar', decidirSolicitacao: 'aprovar', cancelarSolicitacao: 'solicitar', atenderSolicitacao: 'saida' };

  function salvarSessoes() { try { sessionStorage.setItem('almox_demo_sess', JSON.stringify(sessoes)); } catch (e) { /* sem armazenamento */ } }
  try { Object.assign(sessoes, JSON.parse(sessionStorage.getItem('almox_demo_sess') || '{}')); } catch (e) { /* ignora */ }

  window.ALMOX_DEMO = {
    post(acao, dados, token) {
      if (!DB) gerar();
      dados = JSON.parse(JSON.stringify(dados || {}));
      try {
        if (acao === 'login') {
          const u = DB.usuarios.find(x => x['Usuário'] === String(dados.usuario || '').toLowerCase());
          if (!u || u['Ativo'] !== 'Sim' || u.senha !== dados.senha) return { ok: false, erro: 'Usuário ou senha incorretos.' };
          const t = 'demo-' + Math.random().toString(36).slice(2);
          sessoes[t] = u['Usuário']; salvarSessoes();
          u['Último acesso'] = hojeIso();
          return { ok: true, token: t, eu: perfilDe(u) };
        }
        const u = DB.usuarios.find(x => x['Usuário'] === sessoes[token]);
        if (!u || u['Ativo'] !== 'Sim') return { ok: false, erro: 'Sessão expirada. Entre novamente.', sessao: true };
        const eu = perfilDe(u);
        if (acao === 'sair') { delete sessoes[token]; salvarSessoes(); return { ok: true }; }
        if (eu.trocarSenha && acao !== 'trocarSenha') return { ok: false, erro: 'Troque sua senha provisória para continuar.', trocarSenha: true };
        const perm = PERM_ACAO[acao];
        if (perm && !eu.permissoes.includes(perm)) return { ok: false, erro: 'Seu perfil (' + eu.perfil + ') não tem permissão para esta ação.' };
        if (acao === 'dados' && !eu.permissoes.includes('consultar')) {
          if (!eu.permissoes.includes('contar')) return { ok: false, erro: 'Seu perfil não tem permissão para esta ação.' };
          const ab = DB.inventarios.filter(i => INV_ABERTO.includes(i['Status'])), ids = ab.map(i => i['ID']);
          return { ok: true, geradoEm: hojeIso(), eu, config: DB.config, perfis: [], catalogoPerfis: catalogo(), familias: DB.familias,
            materiais: DB.materiais.map(m => ({ 'Código': m['Código'], 'Descrição': m['Descrição'], 'Família': m['Família'], 'Unidade': m['Unidade'], 'Local': m['Local'], 'Ativo': m['Ativo'] })),
            locais: DB.locais, areas: DB.areas, pessoas: [], destinos: [], cas: [], movimentacoes: [], inventarios: JSON.parse(JSON.stringify(ab)),
            inventarioItens: DB.inventarioItens.filter(r => ids.includes(r['Inventário'])).map(r => ({ 'Inventário': r['Inventário'], 'Código': r['Código'], 'Material': r['Material'], 'Local': r['Local'], 'Contagem 1': r['Contagem 1'], 'Contagem 2': r['Contagem 2'],
              'Recontar': r['Contagem 1'] !== '' && Math.abs(r['Contagem 1'] - r['Saldo no sistema']) > 1e-9 ? 'Sim' : '' })),
            solicitacoes: [], ferramentas: [], fechamentos: [], usuarios: [], destinatarios: [] };
        }
        if (acao === 'dados') {
          const c = JSON.parse(JSON.stringify(DB));
          c.destinos = DB.ccs.map(x => ({ 'Código': x['Código'], 'Destino': x['Centro de custo'], 'Tipo': x['Tipo'], 'Ativo': x['Ativo'] }));
          delete c.ccs; delete c.fechSaldo; delete c.fechCons;
          c.geradoEm = hojeIso(); c.eu = eu;
          c.perfis = perfisDef().map(p => ({ perfil: p.perfil, descricao: p.descricao, modulos: p.modulos, especiais: p.especiais, fixo: !!p.fixo, permissoes: permsDaDef(p),
            usuarios: eu.permissoes.includes('ver:usuarios') ? DB.usuarios.filter(x => x['Perfil'] === p.perfil).length : 0 }));
          c.catalogoPerfis = catalogo(); delete c.perfisDef;
          if (!eu.permissoes.includes('verCustos')) ['materiais', 'movimentacoes', 'inventarios', 'inventarioItens', 'cas', 'fechamentos', 'saldoBase'].forEach(k => { if (c[k]) c[k] = semCustos(c[k]); });
          c.usuarios = eu.permissoes.includes('ver:usuarios') ? DB.usuarios.map(x => ({ usuario: x['Usuário'], nome: x['Nome'], email: x['E-mail'], perfil: x['Perfil'], ativo: x['Ativo'] === 'Sim', trocarSenha: x['Trocar senha'] === 'Sim', ultimoAcesso: x['Último acesso'] })) : [];
          c.destinatarios = eu.permissoes.includes('ver:alertas') ? c.destinatarios : [];
          delete c.assinaturas;
          c.solicitacoes = ['solicitar', 'aprovar', 'saida'].some(p => eu.permissoes.includes(p)) ? c.solicitacoes : [];
          return c;
        }
        if (!API[acao]) return { ok: false, erro: 'Ação desconhecida.' };
        return API[acao](dados, eu);
      } catch (e) { return { ok: false, erro: e.message }; }
    }
  };
})();
