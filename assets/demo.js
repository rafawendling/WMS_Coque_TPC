/* Dados fictícios para o MODO DEMONSTRAÇÃO (usado só quando config.js não tem apiUrl).
   Simula a planilha e as regras do Apps Script para você testar o site antes de ligar a planilha. */
(function () {
  'use strict';
  let DB = null;
  const pad = n => String(n).padStart(2, '0');
  const ds = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addD = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return ds(d); };
  const SINAL = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1 };
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  const PERFIS = {
    'Administrador': ['consultar', 'entrada', 'saida', 'devolucao', 'ajuste', 'estornar', 'inventario', 'materiais', 'pessoas', 'destinos', 'familias', 'usuarios', 'alertas', 'config'],
    'Entrada e saída': ['consultar', 'entrada', 'saida', 'devolucao', 'pessoas'],
    'Inventário': ['consultar', 'inventario', 'ajuste'],
    'Consulta': ['consultar']
  };
  const PERM_TIPO = { 'Entrada': 'entrada', 'Saída': 'saida', 'Devolução': 'devolucao', 'Ajuste +': 'ajuste', 'Ajuste -': 'ajuste' };
  const sessoes = {};

  function estado() {
    const e = {};
    DB.movimentacoes.forEach(m => {
      if (m['Status'] === 'Estornado') return;
      const c = m['Código'];
      e[c] = e[c] || { saldo: 0, cm: 0 };
      const s = e[c], q = m['Quantidade'];
      if (m['Tipo'] === 'Entrada') { const b = Math.max(s.saldo, 0); if (b + q > 0) s.cm = (b * s.cm + q * m['Valor unitário']) / (b + q); }
      s.saldo = Math.round((s.saldo + SINAL[m['Tipo']] * q) * 1000) / 1000;
    });
    return e;
  }

  function erro(msg) { throw new Error(msg); }
  let seqMov = 0;

  function movimentar(d, eu) {
    const tipo = d.tipo;
    if (!d.data) erro('Informe a data.');
    if (tipo === 'Saída' && (!d.pessoa || !d.destino)) erro('Saída exige "entregue a" e destino.');
    if (tipo === 'Devolução' && !d.pessoa) erro('Informe quem devolveu.');
    if (tipo.startsWith('Ajuste') && !String(d.justificativa || '').trim()) erro('Ajuste exige justificativa.');
    const est = estado();
    const pedido = {};
    (d.itens || []).forEach(i => { pedido[i.codigo] = (pedido[i.codigo] || 0) + i.quantidade; });
    if (SINAL[tipo] < 0) Object.keys(pedido).forEach(c => { const s = est[c] ? est[c].saldo : 0; if (pedido[c] > s + 1e-9) erro('Saldo insuficiente de ' + c + ': saldo ' + s + ', solicitado ' + pedido[c] + '.'); });
    const ids = [];
    (d.itens || []).forEach(i => {
      const mat = DB.materiais.find(m => m['Código'] === i.codigo);
      if (!mat) erro('Material não encontrado: ' + i.codigo);
      const cm = est[i.codigo] ? est[i.codigo].cm : 0;
      const vu = tipo === 'Entrada' ? Number(i.valorUnitario || 0) : cm;
      const id = 'M' + String(++seqMov).padStart(6, '0');
      ids.push(id);
      DB.movimentacoes.push({
        'ID': id, 'Registrado em': d.data + 'T08:00:00', 'Data': d.data, 'Tipo': tipo,
        'Código': i.codigo, 'Material': mat['Descrição'], 'Família': mat['Família'], 'Quantidade': i.quantidade, 'Unidade': mat['Unidade'],
        'Valor unitário': Math.round(vu * 100) / 100, 'Valor total': Math.round(vu * i.quantidade * 100) / 100,
        'Responsável': eu.nome, 'Entregue a / Devolvido por': d.pessoa || '', 'Destino': d.destino || '', 'NF': d.nf || '',
        'Fornecedor': d.fornecedor || '', 'Requisição / Pedido': d.requisicao || '', 'Lote': i.lote || '', 'Validade': i.validade || '',
        'Justificativa': d.justificativa || '', 'Observação': d.observacao || '', 'Status': 'Ativo', 'Inventário': d.inventario || ''
      });
      est[i.codigo] = est[i.codigo] || { saldo: 0, cm: 0 };
      if (tipo === 'Entrada') { const b = Math.max(est[i.codigo].saldo, 0); est[i.codigo].cm = (b * cm + i.quantidade * vu) / (b + i.quantidade || 1); }
      est[i.codigo].saldo += SINAL[tipo] * i.quantidade;
    });
    return { ok: true, ids };
  }

  const API = {
    movimentar,
    importarLancamentos(d, eu) {
      const saldo = {}; const est = estado(); Object.keys(est).forEach(k => { saldo[k] = est[k].saldo; });
      const ja = new Set(DB.movimentacoes.filter(m => m['Status'] !== 'Estornado' && m['Requisição / Pedido']).map(m => m['Tipo'] + '|' + String(m['Requisição / Pedido']).toLowerCase()));
      const erros = [];
      d.grupos.forEach(g => {
        if (!eu.permissoes.includes(PERM_TIPO[g.tipo])) erros.push(g.requisicao + ': sem permissão');
        if (ja.has(g.tipo + '|' + String(g.requisicao).toLowerCase())) erros.push(g.requisicao + ': ficha já lançada anteriormente');
        g.itens.forEach(it => { const s = saldo[it.codigo] || 0; if (SINAL[g.tipo] < 0 && it.quantidade > s + 1e-9) erros.push(g.requisicao + ': saldo insuficiente de ' + it.codigo); saldo[it.codigo] = s + SINAL[g.tipo] * it.quantidade; });
      });
      if (erros.length) return { ok: false, erro: 'Nada foi gravado. Corrija: ' + erros.join(' | ') };
      let ids = []; d.grupos.forEach(g => { ids = ids.concat(movimentar(g, eu).ids); });
      return { ok: true, ids, fichas: d.grupos.length };
    },
    estornar(d, eu) {
      const m = DB.movimentacoes.find(x => x['ID'] === d.id);
      if (!m) erro('Lançamento não encontrado.');
      if (m['Status'] === 'Estornado') erro('Já estornado.');
      if (SINAL[m['Tipo']] > 0) { const s = estado()[m['Código']].saldo; if (s - m['Quantidade'] < -1e-9) erro('O estorno deixaria o saldo negativo. Estorne antes as saídas desse material.'); }
      m['Status'] = 'Estornado';
      m['Observação'] = (m['Observação'] ? m['Observação'] + ' | ' : '') + 'ESTORNADO por ' + eu.nome + ': ' + d.justificativa;
      return { ok: true };
    },
    inventario(d, eu) {
      const est = estado();
      const id = 'I' + String(DB.inventarios.length + 1).padStart(6, '0');
      let div = 0, valor = 0;
      d.itens.forEach(i => {
        const mat = DB.materiais.find(m => m['Código'] === i.codigo);
        const s = est[i.codigo] ? est[i.codigo].saldo : 0;
        const dif = Math.round((i.contado - s) * 1000) / 1000;
        if (dif) {
          div++; valor += dif * (est[i.codigo] ? est[i.codigo].cm : 0);
          movimentar({ tipo: dif > 0 ? 'Ajuste +' : 'Ajuste -', data: d.data, justificativa: 'Inventário ' + id + ': ' + i.justificativa, inventario: id, itens: [{ codigo: i.codigo, quantidade: Math.abs(dif) }] }, eu);
        }
        DB.inventarioItens.push({ 'Inventário': id, 'Código': i.codigo, 'Material': mat['Descrição'], 'Saldo no sistema': s, 'Contado': i.contado, 'Diferença': dif, 'Justificativa': i.justificativa || '' });
      });
      const acur = Math.round((d.itens.length - div) / d.itens.length * 1000) / 10;
      DB.inventarios.push({ 'ID': id, 'Data': d.data, 'Responsável': eu.nome, 'Família': d.familia, 'Itens contados': d.itens.length, 'Itens com divergência': div, 'Acuracidade (%)': acur, 'Valor ajustado': Math.round(valor * 100) / 100, 'Observação': d.observacao || '' });
      return { ok: true, id, acuracidade: acur, divergencias: div };
    },
    salvarMaterial(d) {
      const val = { 'Descrição': d.descricao, 'Família': d.familia, 'Unidade': d.unidade, 'Local': d.local, 'Estoque mínimo': d.minimo, 'Estoque máximo': d.maximo, 'Prazo de reposição (dias)': d.prazo === '' ? '' : Number(d.prazo), 'Controla validade': d.validade ? 'Sim' : 'Não', 'Ativo': d.ativo === false ? 'Não' : 'Sim', 'Observação': d.observacao };
      if (DB.materiais.some(m => m['Código'] !== d.codigo && m['Descrição'].toLowerCase() === d.descricao.toLowerCase())) erro('Já existe material com essa descrição.');
      if (d.codigo) { Object.assign(DB.materiais.find(m => m['Código'] === d.codigo), val); return { ok: true, codigo: d.codigo }; }
      const pre = DB.familias.find(f => f['Família'] === d.familia)['Prefixo'];
      const n = DB.materiais.filter(m => m['Código'].startsWith(pre + '-')).length + 1;
      const codigo = pre + '-' + String(n).padStart(4, '0');
      DB.materiais.push(Object.assign({ 'Código': codigo }, val));
      return { ok: true, codigo };
    },
    salvarPessoa(d) { upsert(DB.pessoas, 'Nome', d.nome, { 'Nome': d.nome, 'Matrícula': d.matricula, 'Função': d.funcao, 'Ativo': d.ativo ? 'Sim' : 'Não' }); return { ok: true }; },
    salvarUsuario(d, eu) {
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
    salvarDestino(d) { upsert(DB.destinos, 'Destino', d.destino, { 'Destino': d.destino, 'Tipo': d.tipo, 'Ativo': d.ativo ? 'Sim' : 'Não' }); return { ok: true }; },
    salvarFamilia(d) {
      if (!/^[A-Z]{2,4}$/.test(d.prefixo)) erro('Prefixo deve ter de 2 a 4 letras.');
      upsert(DB.familias, 'Família', d.familia, { 'Família': d.familia, 'Prefixo': d.prefixo, 'Ativo': d.ativo ? 'Sim' : 'Não' }); return { ok: true };
    }
  };
  function upsert(lista, chave, valor, reg) {
    const i = lista.findIndex(x => String(x[chave]).toLowerCase() === String(valor).toLowerCase());
    if (i >= 0) lista[i] = reg; else lista.push(reg);
  }

  function hojeIso() { const d = new Date(); return ds(d) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':00'; }
  function perfilDe(u) { return { usuario: u['Usuário'], nome: u['Nome'], perfil: u['Perfil'], permissoes: PERFIS[u['Perfil']], trocarSenha: u['Trocar senha'] === 'Sim' }; }

  function gerar() {
    const hoje = ds(new Date());
    const ini = addD(hoje, -155);
    DB = {
      ok: true, geradoEm: hoje + 'T08:00:00',
      config: { 'Nome da operação': 'TPC · REFAP — Almoxarifado (demonstração)', 'Dias sem saída para item parado': 90, 'Janela do consumo médio (dias)': 90, 'Alerta de validade (dias)': 30, 'Prazo de reposição padrão (dias)': 15, 'Endereço do site': '' },
      usuarios: [['admin', 'Carlos Almeida', 'carlos.almeida@exemplo.com', 'Administrador'], ['almox', 'Fernanda Rocha', 'fernanda.rocha@exemplo.com', 'Entrada e saída'], ['inventario', 'Marcos Vieira', '', 'Inventário'], ['consulta', 'Juliana Prado', 'juliana.prado@exemplo.com', 'Consulta']]
        .map(u => ({ 'Usuário': u[0], 'Nome': u[1], 'E-mail': u[2], 'Perfil': u[3], 'Ativo': 'Sim', 'Trocar senha': 'Não', senha: 'tpc123', 'Criado em': '', 'Último acesso': '' })),
      destinatarios: [{ 'Nome': 'Carlos Almeida', 'E-mail': 'carlos.almeida@exemplo.com', 'Alerta imediato': 'Sim', 'Resumo diário': 'Sim', 'Ativo': 'Sim' }, { 'Nome': 'Compras', 'E-mail': 'compras@exemplo.com', 'Alerta imediato': 'Não', 'Resumo diário': 'Sim', 'Ativo': 'Sim' }],
      familias: [['Ferramentas', 'FER'], ['Produtos de limpeza', 'PLI'], ['Acessórios de limpeza', 'ALI'], ['Lubrificantes e fluidos', 'LUB'], ['Peças e componentes', 'PEC'], ['Material elétrico', 'ELE'], ['Material de escritório', 'ESC'], ['Consumíveis gerais', 'CON']]
        .map(f => ({ 'Família': f[0], 'Prefixo': f[1], 'Ativo': 'Sim' })),
      pessoas: [['Rafael Souza', '2210', 'Operador de pá carregadeira'], ['Diego Martins', '2214', 'Operador de escavadeira'], ['Lucas Pereira', '2302', 'Auxiliar de limpeza'], ['Bruno Costa', '2120', 'Mecânico'], ['Paulo Henrique', '2305', 'Auxiliar de limpeza']]
        .map(p => ({ 'Nome': p[0], 'Matrícula': p[1], 'Função': p[2], 'Ativo': 'Sim' })),
      destinos: [['Pá carregadeira SEM 656D — 01', 'Equipamento'], ['Pá carregadeira SEM 656D — 02', 'Equipamento'], ['Escavadeira CAT 320GC', 'Equipamento'], ['Ponte rolante', 'Equipamento'], ['Descoque', 'Atividade'], ['Limpeza de equipamentos de carregamento', 'Atividade'], ['Balança rodoviária', 'Área'], ['Pátio de coque', 'Área'], ['Administrativo', 'Área']]
        .map(d => ({ 'Destino': d[0], 'Tipo': d[1], 'Ativo': 'Sim' })),
      materiais: [], movimentacoes: [], inventarios: [], inventarioItens: []
    };
    // [código, descrição, família, UN, local, mín, máx, validade, custo, prob. saída/dia, qtd máx saída, destinos, repõe]
    const M = [
      ['FER-0001', 'Disco de corte 7"', 'Ferramentas', 'UN', 'A-01', 10, 40, 0, 9.8, .35, 3, [0, 1, 2, 3], 1],
      ['FER-0002', 'Disco de desbaste 7"', 'Ferramentas', 'UN', 'A-01', 6, 25, 0, 14.5, .22, 2, [0, 1, 2], 0],
      ['FER-0003', 'Broca aço rápido 10 mm', 'Ferramentas', 'UN', 'A-02', 4, 15, 0, 18.9, .06, 1, [3], 1],
      ['FER-0004', 'Lâmina de serra manual 12"', 'Ferramentas', 'UN', 'A-02', 5, 20, 0, 7.4, .08, 2, [3, 0], 1],
      ['PLI-0001', 'Detergente neutro 5 L', 'Produtos de limpeza', 'GL', 'B-01', 4, 16, 1, 27.9, .25, 1, [5, 8], 1],
      ['PLI-0002', 'Desengraxante industrial 5 L', 'Produtos de limpeza', 'GL', 'B-01', 6, 20, 1, 64.0, .3, 2, [5, 4], 1],
      ['PLI-0003', 'Água sanitária 5 L', 'Produtos de limpeza', 'GL', 'B-02', 3, 12, 1, 15.5, .12, 1, [8, 5], 1],
      ['PLI-0004', 'Álcool 70% 1 L', 'Produtos de limpeza', 'UN', 'B-02', 6, 24, 1, 9.2, .06, 1, [8], 1],
      ['ALI-0001', 'Vassoura de piaçava', 'Acessórios de limpeza', 'UN', 'C-01', 4, 12, 0, 22.0, .07, 1, [5, 7], 1],
      ['ALI-0002', 'Rodo de borracha 60 cm', 'Acessórios de limpeza', 'UN', 'C-01', 3, 10, 0, 26.5, .04, 1, [5], 1],
      ['ALI-0003', 'Pano de chão alvejado', 'Acessórios de limpeza', 'UN', 'C-02', 10, 40, 0, 4.9, .3, 4, [5, 8], 1],
      ['ALI-0004', 'Saco de lixo 100 L (pct 100)', 'Acessórios de limpeza', 'PCT', 'C-02', 3, 10, 0, 58.0, .1, 1, [7, 8, 5], 1],
      ['ALI-0005', 'Escova de nylon com cabo', 'Acessórios de limpeza', 'UN', 'C-03', 4, 12, 0, 19.0, .09, 1, [5], 1],
      ['LUB-0001', 'Graxa EP2', 'Lubrificantes e fluidos', 'KG', 'D-01', 20, 60, 0, 24.0, .28, 3, [0, 1, 2], 1],
      ['LUB-0002', 'Óleo hidráulico ISO 68', 'Lubrificantes e fluidos', 'L', 'D-02', 40, 200, 0, 21.5, .1, 20, [0, 1, 2], 1],
      ['LUB-0003', 'Óleo de motor 15W40', 'Lubrificantes e fluidos', 'L', 'D-02', 30, 120, 0, 26.0, .08, 18, [0, 1, 2], 1],
      ['PEC-0001', 'Filtro de óleo motor SEM 656D', 'Peças e componentes', 'UN', 'E-01', 2, 6, 0, 148.0, .02, 1, [0, 1], 1],
      ['PEC-0002', 'Filtro de ar CAT 320GC', 'Peças e componentes', 'UN', 'E-01', 1, 4, 0, 412.0, .012, 1, [2], 1],
      ['PEC-0003', 'Dente de caçamba', 'Peças e componentes', 'UN', 'E-02', 4, 12, 0, 189.0, .02, 2, [0, 1, 2], 1],
      ['ELE-0001', 'Lâmpada LED tubular 18 W', 'Material elétrico', 'UN', 'F-01', 6, 20, 0, 16.0, .05, 2, [6, 7, 3], 1],
      ['ELE-0002', 'Fita isolante 19 mm x 20 m', 'Material elétrico', 'RL', 'F-01', 5, 20, 0, 6.5, .1, 2, [3, 6], 1],
      ['ESC-0001', 'Papel A4 (resma 500 fl)', 'Material de escritório', 'PCT', 'G-01', 2, 10, 0, 29.9, 0, 1, [8], 0],
      ['CON-0001', 'Abraçadeira de nylon 200 mm (pct 100)', 'Consumíveis gerais', 'PCT', 'G-02', 3, 12, 0, 21.0, .06, 1, [3, 0], 1],
      ['CON-0002', 'Estopa', 'Consumíveis gerais', 'KG', 'G-02', 10, 40, 0, 11.0, .32, 2, [0, 1, 2, 5], 1]
    ];
    M.forEach(m => DB.materiais.push({ 'Código': m[0], 'Descrição': m[1], 'Família': m[2], 'Unidade': m[3], 'Local': 'Prateleira ' + m[4], 'Estoque mínimo': m[5], 'Estoque máximo': m[6], 'Prazo de reposição (dias)': m[0].startsWith('PEC') ? 30 : '', 'Controla validade': m[7] ? 'Sim' : 'Não', 'Ativo': 'Sim', 'Observação': '' }));

    const resp = [{ nome: 'Carlos Almeida' }, { nome: 'Fernanda Rocha' }];
    const quem = { 0: 'Rafael Souza', 1: 'Rafael Souza', 2: 'Diego Martins', 3: 'Bruno Costa', 4: 'Bruno Costa', 5: 'Lucas Pereira', 6: 'Bruno Costa', 7: 'Paulo Henrique', 8: 'Lucas Pereira' };
    const dest = DB.destinos.map(d => d['Destino']);
    let nf = 18230;
    const loteVal = (m, dia, ix) => m[7] ? { lote: 'L' + dia.replace(/-/g, '').slice(2) + ix, validade: addD(dia, m[0] === 'PLI-0004' ? 175 : 360) } : {};
    // saldo inicial
    M.forEach((m, ix) => {
      const lv = loteVal(m, ini, ix);
      movimentar({ tipo: 'Entrada', data: ini, fornecedor: 'SALDO INICIAL', justificativa: 'Carga inicial do estoque', itens: [{ codigo: m[0], quantidade: m[0] === 'ESC-0001' ? 8 : Math.round(m[6] * .8), valorUnitario: m[8], lote: lv.lote, validade: lv.validade }] }, resp[0]);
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
    // inventário de acessórios de limpeza há ~40 dias
    const dInv = addD(hoje, -40);
    const est = estado();
    API.inventario({
      data: dInv, familia: 'Acessórios de limpeza', observacao: 'Inventário mensal rotativo',
      itens: M.filter(m => m[2] === 'Acessórios de limpeza').map(m => ({ codigo: m[0], contado: m[0] === 'ALI-0003' ? Math.max(est[m[0]].saldo - 3, 0) : est[m[0]].saldo, justificativa: m[0] === 'ALI-0003' ? 'Panos descartados por contaminação com óleo sem registro de saída' : '' }))
    }, { nome: 'Marcos Vieira' });
    DB.movimentacoes.forEach(m => { if (m['Data'] > dInv && m['Inventário']) m['Data'] = dInv; });
  }

  const PERM_ACAO = { estornar: 'estornar', inventario: 'inventario', salvarMaterial: 'materiais', salvarPessoa: 'pessoas', salvarDestino: 'destinos', salvarFamilia: 'familias',
    salvarUsuario: 'usuarios', redefinirSenha: 'usuarios', salvarDestinatario: 'alertas', removerDestinatario: 'alertas', salvarConfig: 'config', dados: 'consultar' };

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
        const perm = acao === 'movimentar' ? PERM_TIPO[dados.tipo] : PERM_ACAO[acao];
        if (perm && !eu.permissoes.includes(perm)) return { ok: false, erro: 'Seu perfil (' + eu.perfil + ') não tem permissão para esta ação.' };
        if (acao === 'dados') {
          const c = JSON.parse(JSON.stringify(DB));
          c.geradoEm = hojeIso(); c.eu = eu;
          c.perfis = Object.keys(PERFIS).map(p => ({ perfil: p, permissoes: PERFIS[p] }));
          c.usuarios = eu.permissoes.includes('usuarios') ? DB.usuarios.map(x => ({ usuario: x['Usuário'], nome: x['Nome'], email: x['E-mail'], perfil: x['Perfil'], ativo: x['Ativo'] === 'Sim', trocarSenha: x['Trocar senha'] === 'Sim', ultimoAcesso: x['Último acesso'] })) : [];
          c.destinatarios = eu.permissoes.includes('alertas') ? c.destinatarios : [];
          return c;
        }
        if (!API[acao]) return { ok: false, erro: 'Ação desconhecida.' };
        return API[acao](dados, eu);
      } catch (e) { return { ok: false, erro: e.message }; }
    }
  };
})();
