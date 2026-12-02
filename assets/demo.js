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
    S01: ['Requisição de material', 'Saída', 'saida', 'RQ'], S02: ['Entrega de EPI', 'Saída', 'saida', 'EP'],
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

  const PERFIS = {
    'Administrador': ['consultar', 'entrada', 'saida', 'devolucao', 'transferir', 'descartar', 'ajuste', 'estornar', 'inventario', 'historico', 'carga', 'emprestar', 'liberarAtraso', 'solicitar', 'aprovar', 'materiais', 'locais', 'pessoas', 'destinos', 'familias', 'usuarios', 'alertas', 'config'],
    'Entrada e saída': ['consultar', 'entrada', 'saida', 'devolucao', 'transferir', 'descartar', 'emprestar', 'solicitar', 'pessoas'],
    'Inventário': ['consultar', 'inventario', 'ajuste', 'transferir', 'descartar'],
    'Aprovador': ['consultar', 'solicitar', 'aprovar'],
    'Solicitante': ['consultar', 'solicitar'],
    'Consulta': ['consultar']
  };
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
      const mats = (g.itens || []).map(it => DB.materiais.find(x => x['Código'] === it.codigo)).filter(Boolean);
      if (c === 'E01' && (!g.nf || !g.fornecedor)) err('Entrada por NF (E01) exige o número da nota fiscal e o fornecedor.');
      if (c === 'S01' && mats.some(m => ehEPI(m['Família']))) err('EPI se entrega pela tela Entrega de EPI (S02), com CA e assinatura.');
      if ((c === 'S02' || c === 'E04') && mats.some(m => !ehEPI(m['Família']))) err(c + ' aceita somente materiais de famílias de EPI.');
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
      if (g.tipo === 'Saída' && (!g.pessoa || !g.destino)) err('Saída exige "entregue a" e destino.');
      if (g.tipo === 'Saída' && temEPI && !g.assinatura && !g.aceite) err('Entrega de EPI exige a assinatura do funcionário.');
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
        'Cód. mov.': d.mov, 'Movimento': MOV[d.mov][0], 'Documento': d._doc, 'Doc. origem': d.docOrigem || '', 'Devolução prevista': d.mov === 'F01' ? d.prevista : '', 'Patrimônio': i.patrimonio || ''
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
      let max = 0; ex.forEach(u => { max = Math.max(max, +u['Patrimônio'].split('-').pop() || 0); });
      const local = d.local || mat['Local'], novos = [];
      for (let i = 1; i <= n; i++) { const p = d.codigo + '-' + String(max + i).padStart(max + n > 99 ? 3 : 2, '0'); novos.push(p); DB.ferramentas.push({ 'Patrimônio': p, 'Código': d.codigo, 'Material': mat['Descrição'], 'Nº de série': n === 1 ? d.serie || '' : '', 'Marca / modelo': d.modelo || '', 'Local': local, 'Situação': 'Disponível', 'Observação': d.observacao || '', 'Motivo da situação': '' }); }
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
      if (!d.pessoa || !d.destino) erro('Informe quem retira e o destino.');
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
    inventario(d, eu) {
      const est = estado();
      const id = 'I' + String(DB.inventarios.length + 1).padStart(6, '0');
      let div = 0, valor = 0;
      d.itens.forEach(i => {
        const mat = DB.materiais.find(m => m['Código'] === i.codigo);
        i.local = i.local || mat['Local'];
        const s = est[i.codigo] ? (est[i.codigo].locais[i.local] || 0) : 0;
        const dif = Math.round((i.contado - s) * 1000) / 1000;
        if (dif) {
          div++; valor += dif * (est[i.codigo] ? est[i.codigo].cm : 0);
          movimentar({ mov: dif > 0 ? 'A01' : 'A02', documento: id.replace(/^I/, 'IV-'), data: d.data, justificativa: 'Inventário ' + id + ': ' + i.justificativa, inventario: id, itens: [{ codigo: i.codigo, quantidade: Math.abs(dif), local: i.local }] }, eu);
        }
        DB.inventarioItens.push({ 'Inventário': id, 'Código': i.codigo, 'Material': mat['Descrição'], 'Saldo no sistema': s, 'Contado': i.contado, 'Diferença': dif, 'Justificativa': i.justificativa || '', 'Local': i.local });
      });
      const acur = Math.round((d.itens.length - div) / d.itens.length * 1000) / 10;
      DB.inventarios.push({ 'ID': id, 'Data': d.data, 'Responsável': eu.nome, 'Família': d.familia, 'Itens contados': d.itens.length, 'Itens com divergência': div, 'Acuracidade (%)': acur, 'Valor ajustado': Math.round(valor * 100) / 100, 'Observação': d.observacao || '', 'Locais': d.locais || 'Todos' });
      return { ok: true, id, acuracidade: acur, divergencias: div };
    },
    salvarMaterial(d, eu) {
      if (d.local && !DB.locais.some(l => l['Código'] === d.local)) erro('Local não cadastrado: ' + d.local);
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
      const n = DB.materiais.filter(m => m['Código'].startsWith(pre + '-')).length + 1;
      const codigo = pre + '-' + String(n).padStart(4, '0');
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
    salvarLocal(d, eu) {
      const cod = String(d.codigo || '').trim().toUpperCase();
      if (!cod) erro('Informe o código.');
      const atual = DB.locais.find(l => l['Código'] === cod);
      if (d.novo && atual) erro('Já existe o local ' + cod + '.');
      if (d.ativo === false) {
        const est = estado();
        if (Object.keys(est).some(k => (est[k].locais[cod] || 0) > 1e-9)) erro('O local ' + cod + ' ainda tem saldo. Transfira antes de inativar.');
        if (DB.materiais.some(m => m['Local'] === cod && m['Ativo'] === 'Sim')) erro('O local ' + cod + ' é o local padrão de algum material ativo.');
      }
      const reg = { 'Código': cod, 'Descrição': d.descricao || '', 'Área': d.area || '', 'Ativo': d.ativo === false ? 'Não' : 'Sim' };
      if (atual) Object.assign(atual, reg); else DB.locais.push(reg);
      return { ok: true, codigo: cod };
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
      config: { 'Nome da operação': 'TPC · REFAP — Almoxarifado (demonstração)', 'Dias sem saída para item parado': 90, 'Janela do consumo médio (dias)': 90, 'Alerta de validade (dias)': 30, 'Prazo de reposição padrão (dias)': 15, 'Endereço do site': '',
        'Requisição exige aprovação': 'Não', 'Prazo padrão de empréstimo (dias)': 1, 'Assinatura no empréstimo de ferramentas': 'Sim', 'Bloquear empréstimo com atraso': 'Sim' },
      usuarios: [['admin', 'Carlos Almeida', 'carlos.almeida@exemplo.com', 'Administrador'], ['almox', 'Fernanda Rocha', 'fernanda.rocha@exemplo.com', 'Entrada e saída'], ['inventario', 'Marcos Vieira', '', 'Inventário'], ['consulta', 'Juliana Prado', 'juliana.prado@exemplo.com', 'Consulta'], ['aprovador', 'Paulo Mendes', '', 'Aprovador'], ['solicitante', 'Ana Lima', '', 'Solicitante']]
        .map(u => ({ 'Usuário': u[0], 'Nome': u[1], 'E-mail': u[2], 'Perfil': u[3], 'Ativo': 'Sim', 'Trocar senha': 'Não', senha: 'tpc123', 'Criado em': '', 'Último acesso': '' })),
      destinatarios: [{ 'Nome': 'Carlos Almeida', 'E-mail': 'carlos.almeida@exemplo.com', 'Alerta imediato': 'Sim', 'Resumo diário': 'Sim', 'Ativo': 'Sim' }, { 'Nome': 'Compras', 'E-mail': 'compras@exemplo.com', 'Alerta imediato': 'Não', 'Resumo diário': 'Sim', 'Ativo': 'Sim' }],
      familias: [['Ferramentas', 'FER'], ['Produtos de limpeza', 'PLI'], ['Acessórios de limpeza', 'ALI'], ['Lubrificantes e fluidos', 'LUB'], ['Peças e componentes', 'PEC'], ['Material elétrico', 'ELE'], ['Material de escritório', 'ESC'], ['Consumíveis gerais', 'CON']]
        .map(f => ({ 'Família': f[0], 'Prefixo': f[1], 'Ativo': 'Sim' })),
      pessoas: [['Rafael Souza', '2210', 'Operador de pá carregadeira'], ['Diego Martins', '2214', 'Operador de escavadeira'], ['Lucas Pereira', '2302', 'Auxiliar de limpeza'], ['Bruno Costa', '2120', 'Mecânico'], ['Paulo Henrique', '2305', 'Auxiliar de limpeza']]
        .map(p => ({ 'Nome': p[0], 'Matrícula': p[1], 'Função': p[2], 'Ativo': 'Sim' })),
      destinos: [['Pá carregadeira SEM 656D — 01', 'Equipamento'], ['Pá carregadeira SEM 656D — 02', 'Equipamento'], ['Escavadeira CAT 320GC', 'Equipamento'], ['Ponte rolante', 'Equipamento'], ['Descoque', 'Atividade'], ['Limpeza de equipamentos de carregamento', 'Atividade'], ['Balança rodoviária', 'Área'], ['Pátio de coque', 'Área'], ['Administrativo', 'Área']]
        .map(d => ({ 'Destino': d[0], 'Tipo': d[1], 'Ativo': 'Sim' })),
      materiais: [], movimentacoes: [], inventarios: [], inventarioItens: [], locais: [], cas: [], assinaturas: [], solicitacoes: [], ferramentas: []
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
    const AREA = { A: 'Ferramentas', B: 'Produtos de limpeza', C: 'Acessórios de limpeza', D: 'Lubrificantes', E: 'Peças', F: 'Elétrico', G: 'Escritório e consumíveis' };
    DB.locais = [{ 'Código': 'GERAL', 'Descrição': 'Local geral / não definido', 'Área': '', 'Ativo': 'Sim' }]
      .concat(Array.from(new Set(M.map(m => m[4]))).sort().map(c => ({ 'Código': c, 'Descrição': 'Estante ' + c[0] + ', prateleira ' + c.slice(2), 'Área': AREA[c[0]], 'Ativo': 'Sim' })))
      .concat([{ 'Código': 'OFICINA', 'Descrição': 'Armário da oficina (uso rápido)', 'Área': 'Manutenção', 'Ativo': 'Sim' },
        { 'Código': 'CONTAINER-1', 'Descrição': 'Container de apoio no pátio', 'Área': 'Pátio', 'Ativo': 'Sim' }]);
    M.forEach(m => DB.materiais.push({ 'Código': m[0], 'Descrição': m[1], 'Família': m[2], 'Unidade': m[3], 'Local': m[4], 'Estoque mínimo': m[5], 'Estoque máximo': m[6], 'Prazo de reposição (dias)': m[0].startsWith('PEC') ? 30 : '', 'Controla validade': m[7] ? 'Sim' : 'Não', 'Ativo': 'Sim', 'Observação': '' }));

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
        DB.materiais.push({ 'Código': pre + '-000' + (k + 1), 'Descrição': desc + ' ' + c[1].split(' ')[0].toUpperCase(), 'Família': fam, 'Unidade': un, 'Local': 'E-02', 'Estoque mínimo': 5, 'Estoque máximo': 30, 'Prazo de reposição (dias)': '', 'Controla validade': 'Não', 'Ativo': 'Sim', 'Observação': '', 'CA padrão': c[0], 'Último custo': c[2], 'Data do último custo': addD(hoje, -40), 'Origem do custo': 'Pesquisa online' });
      });
    });
    const funcEPI = ['Rafael Souza', 'Diego Martins', 'Lucas Pereira', 'Bruno Costa', 'Paulo Henrique'];
    EPIF.forEach(([fam, pre, desc, un, cas]) => funcEPI.forEach((p, pi) => {
      const kc = pi % cas.length, c = cas[kc];
      let d = addD(ini, pi);
      let k = 0;
      while (d < hoje) {
        movimentar({ tipo: 'Entrega histórica', data: d, pessoa: p, destino: 'Uso individual (EPI)', motivo: k === 0 ? 'Kit de admissão' : 'Troca por desgaste', aceite: 'Ficha física RE0492', itens: [{ codigo: pre + '-000' + (kc + 1), quantidade: 1, ca: c[0] }] }, { nome: 'Carga histórica' });
        k++;
        d = addD(d, Math.max(2, Math.round(c[3] * (0.6 + rnd() * 0.9) * (pi === 0 ? 0.6 : 1))));
      }
    }));
    EPIF.forEach(([fam, pre, desc, un, cas]) => movimentar({ tipo: 'Entrada', data: addD(hoje, -5), nf: '20111', fornecedor: 'Distribuidora EPI Sul', itens: [{ codigo: pre + '-0001', quantidade: 20, valorUnitario: cas[0][2], ca: cas[0][0], local: 'E-02' }] }, resp[0]));
    // ferramentas de empréstimo: família própria, entrada sem NF e três empréstimos (um devolvido, um em aberto e um atrasado)
    DB.familias.push({ 'Família': 'Ferramentas de empréstimo', 'Prefixo': 'FEM', 'Ativo': 'Sim' });
    [['FEM-0001', 'Chave de impacto pneumática 1/2"', 3, 'Schulz CPC-1/2'], ['FEM-0002', 'Lixadeira angular 7" 2200 W', 2, 'Bosch GWS 22-180'], ['FEM-0003', 'Talha manual de corrente 1 t', 2, 'Vonder TM-1000']].forEach(f => {
      DB.materiais.push({ 'Código': f[0], 'Descrição': f[1], 'Família': 'Ferramentas de empréstimo', 'Unidade': 'UN', 'Local': 'A-02', 'Estoque mínimo': 0, 'Estoque máximo': 0, 'Prazo de reposição (dias)': '', 'Controla validade': 'Não', 'Ativo': 'Sim', 'Observação': '', 'CA padrão': '' });
      API.salvarFerramenta({ codigo: f[0], quantidade: f[2], modelo: f[3], local: 'A-02', darEntrada: true, valorUnitario: 0 }, resp[0]);
    });
    const ass = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const termo = { assinatura: ass, declaracao: 'Termo de responsabilidade (demonstração)' };
    const e1 = movimentar(Object.assign({ mov: 'F01', data: addD(hoje, -12), pessoa: 'Bruno Costa', destino: 'Pá carregadeira SEM 656D — 01', prevista: addD(hoje, -11), itens: [{ patrimonio: 'FEM-0001-01' }] }, termo), resp[0]);
    movimentar({ mov: 'F02', data: addD(hoje, -11), docOrigem: e1.documento, motivo: 'Precisa de manutenção', observacao: 'Gatilho travando', itens: [{ patrimonio: 'FEM-0001-01' }] }, resp[0]);
    movimentar(Object.assign({ mov: 'F01', data: addD(hoje, -4), pessoa: 'Rafael Souza', destino: 'Descoque', prevista: addD(hoje, -2), itens: [{ patrimonio: 'FEM-0002-01' }] }, termo), resp[0]);
    movimentar(Object.assign({ mov: 'F01', data: hoje, pessoa: 'Diego Martins', destino: 'Ponte rolante', prevista: addD(hoje, 1), itens: [{ patrimonio: 'FEM-0003-01' }, { patrimonio: 'FEM-0001-02' }] }, termo), resp[0]);
    // transferências de exemplo: parte da graxa e da estopa vai para o armário da oficina; um galão de desengraxante para o container
    const dT = addD(hoje, -20);
    movimentar({ tipo: 'Transferência', data: dT, justificativa: 'Estoque de uso rápido na oficina', itens: [
      { codigo: 'LUB-0001', quantidade: Math.min(10, Math.floor(estado()['LUB-0001'].locais['D-01'] / 2)), local: 'D-01', localDestino: 'OFICINA' },
      { codigo: 'CON-0002', quantidade: Math.min(8, Math.floor(estado()['CON-0002'].locais['G-02'] / 2)), local: 'G-02', localDestino: 'OFICINA' }] }, resp[0]);
    const dz = estado()['PLI-0002'].locais['B-01'];
    if (dz >= 2) movimentar({ tipo: 'Transferência', data: dT, justificativa: 'Apoio à limpeza no pátio', itens: [{ codigo: 'PLI-0002', quantidade: 2, local: 'B-01', localDestino: 'CONTAINER-1' }] }, resp[1]);
    // inventário de acessórios de limpeza há ~40 dias
    const dInv = addD(hoje, -40);
    const est = estado();
    API.inventario({
      data: dInv, familia: 'Acessórios de limpeza', observacao: 'Inventário mensal rotativo',
      itens: M.filter(m => m[2] === 'Acessórios de limpeza').map(m => ({ codigo: m[0], local: m[4], contado: m[0] === 'ALI-0003' ? Math.max(est[m[0]].saldo - 3, 0) : est[m[0]].saldo, justificativa: m[0] === 'ALI-0003' ? 'Panos descartados por contaminação com óleo sem registro de saída' : '' }))
    }, { nome: 'Marcos Vieira' });
    DB.movimentacoes.forEach(m => { if (m['Data'] > dInv && m['Inventário']) m['Data'] = dInv; });
  }

  const PERM_ACAO = { estornar: 'estornar', inventario: 'inventario', salvarMaterial: 'materiais', salvarCA: 'materiais', assinaturas: 'consultar', salvarLocal: 'locais', salvarPessoa: 'pessoas', salvarDestino: 'destinos', salvarFamilia: 'familias',
    salvarUsuario: 'usuarios', redefinirSenha: 'usuarios', salvarDestinatario: 'alertas', removerDestinatario: 'alertas', salvarConfig: 'config', dados: 'consultar',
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
        if (acao === 'dados') {
          const c = JSON.parse(JSON.stringify(DB));
          c.geradoEm = hojeIso(); c.eu = eu;
          c.perfis = Object.keys(PERFIS).map(p => ({ perfil: p, permissoes: PERFIS[p] }));
          c.usuarios = eu.permissoes.includes('usuarios') ? DB.usuarios.map(x => ({ usuario: x['Usuário'], nome: x['Nome'], email: x['E-mail'], perfil: x['Perfil'], ativo: x['Ativo'] === 'Sim', trocarSenha: x['Trocar senha'] === 'Sim', ultimoAcesso: x['Último acesso'] })) : [];
          c.destinatarios = eu.permissoes.includes('alertas') ? c.destinatarios : [];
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
