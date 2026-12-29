/**
 * TPC · Logística Inteligente
 * Controle de Estoque do Almoxarifado — back-end (Google Apps Script) · versão 2
 *
 * Este script fica dentro da planilha Google Sheets do almoxarifado. Ele:
 *  - cria as abas e os cadastros básicos;
 *  - faz o login dos usuários (senha guardada só como hash) e controla o que cada perfil pode fazer;
 *  - recebe os lançamentos do site (GitHub Pages), valida e grava;
 *  - mantém a aba Saldo em tempo real e envia os alertas de reposição por e-mail.
 *
 * Menu "Almoxarifado TPC" (aparece na planilha):
 *   1. Criar / conferir estrutura        -> cria/atualiza as abas, parâmetros e o resumo diário
 *   2. Criar usuário administrador        -> primeiro acesso (depois, os usuários são criados pelo site)
 *   3. Importar carga inicial             -> lê a aba CargaInicial e gera materiais + saldo inicial
 *   4. Recalcular aba Saldo               -> refaz a aba Saldo a partir das movimentações
 *   5. Enviar e-mail de teste             -> manda um alerta de exemplo para os destinatários cadastrados
 *
 * Saldo por local: cada movimentação tem um "Local" (e a transferência, também um "Local destino").
 * O saldo total do material é a soma dos locais.
 */

// ---------------------------------------------------------------------------
// Estrutura das abas
// ---------------------------------------------------------------------------
const ABA = {
  CONFIG: 'Config',
  FAMILIAS: 'Familias',
  MATERIAIS: 'Materiais',
  PESSOAS: 'Pessoas',
  DESTINOS: 'Destinos',
  MOV: 'Movimentacoes',
  INV: 'Inventarios',
  INV_ITENS: 'InventarioItens',
  SALDO: 'Saldo',
  CARGA: 'CargaInicial',
  USUARIOS: 'Usuarios',
  PERFIS: 'Perfis',
  DEST_EMAIL: 'AlertasEmail',
  LOCAIS: 'Locais',
  SALDO_LOCAL: 'SaldoPorLocal',
  CAS: 'CAs',
  ASSINATURAS: 'Assinaturas',
  SOLIC: 'Solicitacoes',
  TAREFAS: 'Tarefas',
  FALTAS: 'Faltas',
  FERR: 'Ferramentas',
  FDS: 'FDS',
  FDS_LINKS: 'FdsLinks',
  CHK_MOD: 'ChecklistModelos',
  CHK_RESP: 'ChecklistRespostas',
  TAM_ETQ: 'TamanhosEtiqueta',
  INSP: 'Inspecoes',
  FRENTES: 'Frentes',
  CC: 'CentrosCusto',
  CC_HIST: 'CentrosCustoHist',
  AREAS: 'Areas',
  TIPOS_POS: 'TiposPosicao',
  AREAS_ARM: 'AreasArmazenamento',
  LAYOUTS: 'Layouts',
  ESTRAT: 'EstrategiaMaterial',
  FECH: 'Fechamentos',
  FECH_SALDO: 'FechamentoSaldo',
  FECH_CONS: 'FechamentoConsumo',
  MOV_ARQ: 'MovArquivo',
  SALDO_ABERT: 'SaldoAbertura',
  ARQUIVOS: 'Arquivamentos',
  LOG: 'LogEdicoes'
};
const DESTINO_EPI = 'Uso individual (EPI)';
const LOCAL_HIGIENIZACAO = 'HIGIENIZACAO', LOCAL_LAVANDERIA = 'LAVANDERIA';
const MOT_HIG = 'Higienização'; // motivo gravado na E04 de EPI higienizável: marca a devolução que não abate o consumo (regra nova, só nos lançamentos novos)
// Tipo da família (coluna Tipo em Famílias): decide a tela, o patrimônio e o empréstimo.
// Famílias sem tipo preenchido seguem a regra antiga, pelo nome.
const TIPOS_FAMILIA = ['Consumo', 'EPI', 'Acessório de EPI', 'EPC', 'Ferramenta', 'Equipamento de apoio'];
const TIPOS_EMPRESTIMO = { 'Ferramenta': 'emprestar', 'EPC': 'emprestarEPC', 'Equipamento de apoio': 'emprestarEQ' };
let FAM_CACHE_ = null;
function tipoPeloNome_(n) {
  n = String(n || '').trim();
  return /^EPI\b/i.test(n) ? 'EPI' : /^acess[óo]rios? de EPI\b/i.test(n) ? 'Acessório de EPI' : /^EPC\b/i.test(n) ? 'EPC' : /^ferrament/i.test(n) ? 'Ferramenta' : /^equipamentos? de apoio/i.test(n) ? 'Equipamento de apoio' : 'Consumo';
}
function tipoFamilia_(familia) {
  if (!FAM_CACHE_) { FAM_CACHE_ = {}; ler_(ABA.FAMILIAS).forEach(function (f) { FAM_CACHE_[String(f['Família']).trim().toLowerCase()] = String(f['Tipo'] || '').trim(); }); }
  const t = FAM_CACHE_[String(familia || '').trim().toLowerCase()];
  return TIPOS_FAMILIA.indexOf(t) >= 0 ? t : tipoPeloNome_(familia);
}
/** Família de EPI (tipo EPI). Exige CA e, na entrega, assinatura do funcionário. */
function ehEPI_(familia) { return tipoFamilia_(familia) === 'EPI'; }
/** Acessório de EPI (jugular, suspensão, trava-quedas...): sai junto com o EPI na Entrega de EPI, sem CA. */
function ehAcessorioEPI_(familia) { return tipoFamilia_(familia) === 'Acessório de EPI'; }
/** Material que se entrega pela tela Entrega de EPI (S02/S03): EPI ou acessório de EPI. */
function ehEntregaEPI_(familia) { var t = tipoFamilia_(familia); return t === 'EPI' || t === 'Acessório de EPI'; }
/** permissão de empréstimo (F01–F03, patrimônio, inspeção) conforme o tipo da família */
function permEmprestimo_(familia) { return TIPOS_EMPRESTIMO[tipoFamilia_(familia)] || 'emprestar'; }
function exigirPermEmp_(eu, familia) {
  const p = permEmprestimo_(familia);
  if (eu && eu.permissoes && eu.permissoes.indexOf(p) < 0) erro_('Seu perfil (' + eu.perfil + ') não tem permissão para ' + ({ emprestar: 'ferramentas', emprestarEPC: 'EPC', emprestarEQ: 'equipamentos de apoio' }[p]) + '.');
}
const MOTIVOS_EPI = ['Kit de admissão', 'Troca por desgaste', 'Perda', 'Dano', 'Outro'];
const SEM_LOCAL = '(sem local)';
const LOCAL_PADRAO = 'GERAL';

const CAB = {
  Config: ['Parâmetro', 'Valor', 'Descrição'],
  Familias: ['Família', 'Prefixo', 'Ativo', 'Tipo', 'Checklist padrão'],
  // 'Local' = antigo local padrão: não se usa mais (sempre vazio; o endereço fixo da estratégia faz esse papel)
  Materiais: ['Código', 'Descrição', 'Família', 'Unidade', 'Local', 'Estoque mínimo', 'Estoque máximo',
    'Prazo de reposição (dias)', 'Controla validade', 'Ativo', 'Observação', 'Cadastrado em', 'Cadastrado por', 'CA padrão',
    'Último custo', 'Data do último custo', 'Origem do custo', 'Controle periódico', 'Periodicidade (dias)', 'Produto químico', 'FDS obrigatória', 'Checklist digital',
    // armazenagem: medidas por unidade de estoque (gravadas em m, kg e m³) e controle de saída; onde guardar fica em EstrategiaMaterial
    'Altura (m)', 'Largura (m)', 'Profundidade (m)', 'Volume (m³)', 'Peso (kg)', 'Controle de saída',
    // EPI higienizável: com que código o usado volta (vazio = ele mesmo)
    'Higienizável', 'Volta como'],
  Pessoas: ['Nome', 'Matrícula', 'Função', 'Ativo'],
  // Centros de custo (antigos "destinos"): não se excluem, só se inativam; toda alteração fica em CentrosCustoHist
  CentrosCusto: ['Código', 'Centro de custo', 'Tipo', 'Ativo', 'Cadastrado em', 'Cadastrado por', 'Alterado em', 'Alterado por'],
  CentrosCustoHist: ['Registrado em', 'Código', 'Alteração', 'De', 'Para', 'Por', 'Justificativa'],
  Movimentacoes: ['ID', 'Registrado em', 'Data', 'Tipo', 'Código', 'Material', 'Família', 'Quantidade',
    'Unidade', 'Valor unitário', 'Valor total', 'Responsável', 'Entregue a / Devolvido por', 'Destino', 'NF',
    'Fornecedor', 'Requisição / Pedido', 'Lote', 'Validade', 'Justificativa', 'Observação', 'Status', 'Inventário',
    'Local', 'Local destino', 'CA', 'Motivo', 'Aceite', 'Cód. mov.', 'Movimento', 'Documento', 'Doc. origem', 'Devolução prevista', 'Patrimônio', 'Centro de custo', 'Frente', 'FDS',
    // saldo por lote (WMS etapa 4): data de entrada do lote; T02 (identificação de lote) grava o lote e a validade novos
    'Entrada do lote', 'Lote destino', 'Validade destino'],
  // Status: Em contagem → Recontagem → Aguardando aprovação → Concluído | Rejeitado | Cancelado (antigos sem status = Concluído)
  Inventarios: ['ID', 'Data', 'Responsável', 'Família', 'Itens contados', 'Itens com divergência',
    'Acuracidade (%)', 'Valor ajustado', 'Observação', 'Registrado em', 'Locais',
    'Status', 'Tipo', 'Materiais', 'Contagem 1 por', 'Contagem 1 em', 'Contagem 2 por', 'Contagem 2 em', 'Decidido por', 'Decidido em', 'Motivo da decisão'],
  InventarioItens: ['Inventário', 'Código', 'Material', 'Saldo no sistema', 'Contado', 'Diferença', 'Justificativa', 'Local',
    'Contagem 1', 'Contagem 2', 'Custo unitário', 'Valor da diferença', 'Lote', 'Validade', 'Entrada do lote'],
  Saldo: ['Código', 'Material', 'Família', 'Unidade', 'Local', 'Saldo', 'Estoque mínimo', 'Estoque máximo',
    'Ponto de reposição', 'Cobertura (dias)', 'Sugestão de compra', 'Último custo', 'Valor em estoque', 'Situação', 'Última movimentação',
    'Saldo por local', 'Custo médio'],
  SaldoPorLocal: ['Local', 'Descrição do local', 'Área', 'Código', 'Material', 'Família', 'Unidade', 'Saldo', 'Valor'],
  // Endereço = Área-Prateleira-Nível (ex.: ALM-P02-N3); locais especiais (HIGIENIZACAO, SUCATA) são só a área
  // "Área" = tipo de depósito (AL1, EPI…). Área de armazenamento = subdivisão do tipo de depósito; tipo de posição dá medidas e peso máximo
  Locais: ['Código', 'Descrição', 'Área', 'Ativo', 'Cadastrado em', 'Cadastrado por', 'Prateleira', 'Nível', 'Tipo', 'Posição 1', 'Posição 2', 'Posição 3', 'Posição 4',
    'Área de armazenamento', 'Tipo de posição', 'Bloqueio de entrada', 'Bloqueio de saída', 'Motivo do bloqueio'],
  // tipo de posição (gaveta, prateleira, porta-palete…): medidas internas e peso máximo, iguais para todos os endereços do tipo
  TiposPosicao: ['Tipo', 'Descrição', 'Altura (m)', 'Largura (m)', 'Profundidade (m)', 'Volume (m³)', 'Peso máximo (kg)', 'Ativo', 'Alterado em', 'Alterado por'],
  // área de armazenamento (ROL, MEC…): subdivisão de um tipo de depósito, define que tipo de material vai em cada endereço
  AreasArmazenamento: ['Área', 'Descrição', 'Tipo de depósito', 'Ativo', 'Alterado em', 'Alterado por'],
  // layout (planta) de um local físico: medidas da sala e as peças desenhadas (JSON); só desenho, não mexe em endereços nem saldos
  Layouts: ['Planta', 'Descrição', 'Largura (m)', 'Comprimento (m)', 'Peças', 'Versão', 'Alterado em', 'Alterado por'],
  // estratégia de armazenagem do material (como o "Dados do tipo de depósito" do SAP): uma linha por tipo de depósito, em sequência.
  // "fixo" = regra obrigatória; sem "fixo" = preferência (tenta primeiro com ela, depois sem)
  EstrategiaMaterial: ['Código', 'Seq.', 'Tipo de depósito', 'Área de armazenamento', 'Área fixa', 'Tipo de posição', 'Tipo fixo',
    'Nº máx. de endereços', 'Nº máx. fixo', 'Quantidade máxima', 'Limite ao juntar (%)', 'Sempre posição vazia', 'Ignorar na entrada', 'Alterado em', 'Alterado por',
    // endereço fixo: a entrada vai só para ele (faz o papel do antigo "local padrão" do material); o que não couber vai para o TRANSITORIO
    'Endereço fixo'],
  // Estrutura do endereço depois da área, ex.: "Corredor:3|Coluna:3|Nível:3" → ALM-001-002-003 (vazia = local especial, só a área)
  Areas: ['Área', 'Descrição', 'Tipo', 'Ativo', 'Estrutura'],
  Fechamentos: ['Competência', 'Início', 'Fim', 'Tipo', 'Status', 'Fechado em', 'Fechado por', 'Valor do estoque', 'Entradas (R$)',
    'Consumo (R$)', 'Descarte (R$)', 'Ajustes de inventário (R$)', 'Reaberto em', 'Reaberto por', 'Justificativa da reabertura'],
  FechamentoSaldo: ['Competência', 'Código', 'Material', 'Família', 'Local', 'Saldo', 'Unidade', 'Último custo', 'Custo médio', 'Valor', 'Lote', 'Validade', 'Entrada do lote'],
  // Arquivamento: movimentações de períodos fechados antigos vão para MovArquivo; o saldo daquela data vira SaldoAbertura
  SaldoAbertura: ['Data base', 'Código', 'Local', 'Saldo', 'Custo médio', 'Última movimentação', 'Lote', 'Validade', 'Entrada do lote'],
  Arquivamentos: ['Arquivado em', 'Por', 'Até a competência', 'Até a data', 'Linhas movidas', 'Último ID', 'Últimos documentos'],
  // edições feitas direto na planilha (fora do site)
  LogEdicoes: ['Quando', 'Aba', 'Célula', 'Valor anterior', 'Valor novo', 'Usuário'],
  FechamentoConsumo: ['Competência', 'Centro de custo', 'Nome do centro de custo', 'Tipo', 'Família', 'Código', 'Material', 'Unidade', 'Quantidade', 'Valor'],
  CAs: ['CA', 'Tipo de EPI', 'Fabricante', 'Descrição', 'Validade do CA', 'Preço de referência', 'Base do preço', 'Ativo'],
  Assinaturas: ['ID', 'Registrado em', 'Pessoa', 'Matrícula', 'Movimentações', 'Declaração', 'Assinatura', 'Registrado por', 'Dispositivo'],
  CargaInicial: ['Descrição', 'Família', 'Unidade', 'Local', 'Estoque mínimo', 'Estoque máximo',
    'Prazo de reposição (dias)', 'Controla validade', 'Saldo inicial', 'Custo unitário', 'Lote', 'Validade',
    'Data do saldo', 'Importado (código)'],
  Usuarios: ['Usuário', 'Nome', 'E-mail', 'Perfil', 'Ativo', 'Trocar senha', 'Hash', 'Salt', 'Criado em', 'Criado por', 'Último acesso'],
  AlertasEmail: ['Nome', 'E-mail', 'Alerta imediato', 'Resumo diário', 'Ativo'],
  Solicitacoes: ['Nº', 'Criada em', 'Solicitante', 'Retirar por', 'Destino', 'Itens', 'Observação', 'Status', 'Aprovador',
    'Decidida em', 'Motivo da decisão', 'Atendida por', 'Atendida em', 'Documento',
    // com as tarefas ligadas: Pedida → Pronta → Entregue, ou Em falta; Entregas = JSON com cada retirada; Origem = requisição que gerou esta por falta
    'Frente', 'Prazo', 'Prioridade', 'Motivo da urgência', 'Etapa', 'Separada em', 'Pronta em', 'Completa em', 'Posição', 'Entregas', 'Origem'],
  // falta na requisição: sem saldo no sistema, ou divergência (sistema x físico) apontada por quem separa
  Faltas: ['Nº', 'Registrada em', 'Registrada por', 'Requisição', 'Tipo', 'Código', 'Material', 'Unidade', 'Local', 'Lote', 'Quantidade', 'Saldo no sistema',
    'Nova requisição', 'Inventário', 'Situação', 'Encerrada em', 'Encerrada por', 'Motivo'],
  // tarefas de estoque (modelo EWM): a requisição reserva o saldo e o almoxarife confirma a tarefa, que gera a baixa
  Tarefas: ['Nº', 'Criada em', 'Criada por', 'Requisição', 'Movimento', 'Código', 'Material', 'Unidade', 'Local', 'Lote', 'Validade', 'Entrada do lote',
    'Quantidade', 'Retirar por', 'Destino', 'Status', 'Responsável', 'Pegou em', 'Confirmada em', 'Confirmada por', 'Qtd confirmada',
    'Motivo da diferença', 'Documento', 'Observação', 'Cancelada em', 'Cancelada por', 'Motivo do cancelamento', 'CA', 'Local destino', 'Dados', 'Qtd entregue', 'Qtd devolvida'],
  // uma linha por unidade física de ferramenta (patrimônio). Situação gravada: Disponível | Em manutenção | Baixada (Emprestada vem dos movimentos)
  Ferramentas: ['Patrimônio', 'Código', 'Material', 'Nº de série', 'Marca / modelo', 'Local', 'Situação', 'Observação',
    'Cadastrado em', 'Cadastrado por', 'Situação alterada em', 'Situação alterada por', 'Motivo da situação',
    'Última inspeção', 'Próxima inspeção', 'Certificado'],
  // calibração / inspeção / teste periódico das unidades (ferramentas e EPC)
  Inspecoes: ['ID', 'Registrado em', 'Patrimônio', 'Código', 'Tipo', 'Data', 'Resultado', 'Certificado', 'Executante', 'Próxima', 'Observação', 'Registrado por'],
  // equipes / frentes de trabalho que recebem EPC e ferramentas (o responsável assina)
  Frentes: ['Frente', 'Descrição', 'Ativo', 'Cadastrado em', 'Cadastrado por'],
  // FDS dos produtos químicos (gravadas pelo servidor, fds.js; aqui só lidas para conferir entrada e saída)
  FDS: ['ID', 'Código', 'Fornecedor', 'Revisão', 'Data da revisão', 'Arquivo', 'Tipo', 'Tamanho', 'Partes', 'Ativo', 'Enviado em', 'Enviado por', 'Substituída em', 'Substituída por'],
  FdsLinks: ['Código', 'Token'],
  // checklist digital do empréstimo: modelos editáveis (perguntas em JSON) e respostas na entrega / devolução
  ChecklistModelos: ['Modelo', 'Usar em', 'Obrigatório', 'Perguntas', 'Ativo', 'Alterado em', 'Alterado por'],
  ChecklistRespostas: ['ID', 'Registrado em', 'Documento', 'Patrimônio', 'Código', 'Momento', 'Modelo', 'Respostas', 'Resultado', 'Registrado por'],
  TamanhosEtiqueta: ['ID', 'Nome', 'Tipo', 'Largura', 'Altura', 'Mídia', 'DPI', 'Campos', 'Padrão', 'Ativo', 'Alterado em', 'Alterado por', 'Formato']
};

// ---------------------------------------------------------------------------
// Códigos de movimento
// código: [nome, tipo-base (regra de saldo), permissão, prefixo do documento]
// ---------------------------------------------------------------------------
const MOV = {
  E01: ['Entrada por NF', 'Entrada', 'entrada', 'NF'],
  E02: ['Entrada sem NF', 'Entrada', 'entrada', 'EN'],
  E03: ['Devolução ao estoque', 'Devolução', 'devolucao', 'DV'],
  E04: ['Devolução de EPI p/ higienização', 'Devolução', 'higienizar', 'DV'],
  E05: ['Carga inicial', 'Entrada', 'carga', 'CI'],
  S01: ['Requisição de material', 'Saída', 'saida', 'RQ'],
  S02: ['Entrega de EPI', 'Saída', 'epi', 'EP'],
  S03: ['Entrega de EPI a convidado', 'Saída', 'epi', 'EV'],
  D01: ['Sucata / descarte', 'Descarte', 'descartar', 'DS'],
  D02: ['Devolução de EPI p/ descarte', 'Devolução p/ descarte', 'descartar', 'DS'],
  T01: ['Transferência entre locais', 'Transferência', 'transferir', 'TR'],
  T02: ['Identificação de lote', 'Transferência', 'transferir', 'TR'],
  A01: ['Ajuste de inventário: sobra', 'Ajuste +', 'ajuste', 'IV'],
  A02: ['Ajuste de inventário: falta', 'Ajuste -', 'ajuste', 'IV'],
  H01: ['Entrega histórica de EPI', 'Entrega histórica', 'historico', 'HI'],
  X01: ['Estorno', 'Estorno', 'estornar', 'ES'],
  F01: ['Empréstimo (ferramenta, EPC ou equipamento)', 'Empréstimo', 'emprestar', 'EM'],
  F02: ['Devolução de empréstimo', 'Retorno de empréstimo', 'emprestar', 'RE'],
  F03: ['Baixa de item emprestado (perda/extravio)', 'Baixa de empréstimo', 'emprestar', 'BX']
};
const TIPOS = ['Entrada', 'Saída', 'Devolução', 'Ajuste +', 'Ajuste -', 'Transferência', 'Descarte', 'Devolução p/ descarte', 'Entrega histórica',
  'Estorno', 'Empréstimo', 'Retorno de empréstimo', 'Baixa de empréstimo'];
// Transferência não muda o saldo total: tira do "Local" e põe no "Local destino"
// Descarte: sai do saldo como sucata/lixo (não conta como consumo).
// Devolução p/ descarte: o funcionário devolve um item que vai para o lixo — registra a devolução, não volta ao saldo.
// Entrega histórica: entregas anteriores ao sistema (fichas em papel) — contam no consumo e na durabilidade, não mexem no saldo.
// Estorno (X01): registro do cancelamento; o lançamento original fica com Status "Estornado" e deixa de contar.
// Empréstimo (F01) tira a ferramenta do saldo disponível; o retorno (F02) devolve; a baixa (F03) só encerra o empréstimo.
const SINAL = { 'Entrada': 1, 'Devolução': 1, 'Ajuste +': 1, 'Saída': -1, 'Ajuste -': -1, 'Transferência': 0,
  'Descarte': -1, 'Devolução p/ descarte': 0, 'Entrega histórica': 0, 'Estorno': 0, 'Empréstimo': -1, 'Retorno de empréstimo': 1, 'Baixa de empréstimo': 0 };
/** Famílias com patrimônio e empréstimo: tipo Ferramenta, EPC ou Equipamento de apoio. */
function ehFerramenta_(familia) { return !!TIPOS_EMPRESTIMO[tipoFamilia_(familia)]; }
const CONDICOES_RETORNO = ['Em bom estado', 'Avariada', 'Precisa de manutenção'];

/** Código do movimento de uma linha (linhas antigas, sem código, são deduzidas pelo Tipo). */
function codMov_(m) {
  const c = String(m['Cód. mov.'] || '').trim().toUpperCase();
  if (MOV[c]) return c;
  const t = m['Tipo'];
  if (t === 'Entrada') {
    if (/saldo inicial|carga inicial/i.test(String(m['Fornecedor'] || '') + ' ' + String(m['Justificativa'] || ''))) return 'E05';
    return String(m['NF'] || '').trim() ? 'E01' : 'E02';
  }
  if (t === 'Saída') return ehEntregaEPI_(m['Família']) ? 'S02' : 'S01';
  if (t === 'Devolução') return localMov_(m) === LOCAL_HIGIENIZACAO ? 'E04' : 'E03';
  return { 'Ajuste +': 'A01', 'Ajuste -': 'A02', 'Transferência': 'T01', 'Descarte': 'D01', 'Devolução p/ descarte': 'D02',
    'Entrega histórica': 'H01', 'Estorno': 'X01', 'Empréstimo': 'F01', 'Retorno de empréstimo': 'F02', 'Baixa de empréstimo': 'F03' }[t] || '';
}
/** Lançamento vindo do site/importação: aceita g.mov (código) ou o tipo antigo (g.tipo). */
function resolverMov_(g, ctx) {
  let c = String(g.mov || '').trim().toUpperCase().slice(0, 3);
  if (!MOV[c] && g.tipo) {
    const itens = g.itens || [];
    const epi = itens.length && itens.every(function (it) { const m = ctx.mats[it.codigo]; return m && ehEntregaEPI_(m['Família']); });
    c = codMov_({ 'Tipo': g.tipo, 'NF': g.nf, 'Fornecedor': g.fornecedor, 'Justificativa': g.justificativa, 'Família': epi ? 'EPI' : '',
      'Local': itens[0] && itens[0].local });
  }
  if (!MOV[c]) return '';
  g.mov = c; g.tipo = MOV[c][1];
  if (g.pessoa) g.pessoa = String(g.pessoa).trim().toUpperCase(); // nomes de pessoas sempre em maiúsculas
  return c;
}
function prefixoDoc_(doc) { return String(doc || '').split('-')[0]; }
/** Próximo número de documento por prefixo (ex.: RQ-000124), olhando movimentações e solicitações. */
function proximosDocs_(movs) {
  const max = {};
  const ver = function (doc) {
    const p = prefixoDoc_(doc), n = parseInt(String(doc || '').split('-')[1], 10);
    if (p && !isNaN(n) && (!max[p] || n > max[p])) max[p] = n;
  };
  movs.forEach(function (m) { ver(m['Documento']); });
  const arq = ultimoArquivo_();
  Object.keys(arq.docs).forEach(function (p) { if (!max[p] || arq.docs[p] > max[p]) max[p] = arq.docs[p]; });
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.SOLIC);
  if (sh) ler_(ABA.SOLIC).forEach(function (s) { ver(s['Nº']); });
  if (SpreadsheetApp.getActive().getSheetByName(ABA.TAREFAS)) ler_(ABA.TAREFAS).forEach(function (t) { ver(t['Requisição']); }); // EPI e entradas por tarefa: o nº fica reservado
  return { novo: function (pref) { max[pref] = (max[pref] || 0) + 1; return pref + '-' + String(max[pref]).padStart(6, '0'); } };
}
/** Empréstimos em aberto: { 'EM-000001|FER-0001': { doc, codigo, pessoa, data, prevista, local, q } } */
function emprestimos_(movs) {
  const ab = {};
  movs.forEach(function (m) {
    if (m['Status'] === 'Estornado') return;
    const c = codMov_(m), q = num_(m['Quantidade']);
    if (c === 'F01') {
      const k = m['Documento'] + '|' + m['Código'] + '|' + String(m['Patrimônio'] || '');
      if (!ab[k]) ab[k] = { doc: m['Documento'], codigo: m['Código'], patrimonio: String(m['Patrimônio'] || ''), pessoa: m['Entregue a / Devolvido por'], data: m['Data'], prevista: m['Devolução prevista'], local: localMov_(m), q: 0 };
      ab[k].q = arred_(ab[k].q + q);
    }
  });
  movs.forEach(function (m) {
    if (m['Status'] === 'Estornado') return;
    const c = codMov_(m);
    if (c !== 'F02' && c !== 'F03') return;
    const k = m['Doc. origem'] + '|' + m['Código'] + '|' + String(m['Patrimônio'] || '');
    if (ab[k]) ab[k].q = arred_(ab[k].q - num_(m['Quantidade']));
  });
  return ab;
}
/** Unidades de ferramenta por patrimônio, com a situação atual (Emprestada vem do empréstimo em aberto). */
function unidades_(movs) {
  const un = {};
  ler_(ABA.FERR).forEach(function (u) {
    const p = String(u['Patrimônio']).trim().toUpperCase();
    if (p) un[p] = { patrimonio: p, codigo: u['Código'], local: String(u['Local'] || '').trim().toUpperCase(), situacao: u['Situação'] || 'Disponível', emprestimo: null, proxima: u['Próxima inspeção'] || '' };
  });
  const ab = emprestimos_(movs);
  Object.keys(ab).forEach(function (k) { const e = ab[k]; if (e.q > 1e-9 && e.patrimonio && un[e.patrimonio]) un[e.patrimonio].emprestimo = e; });
  return un;
}
function atualizarUnidade_(patrimonio, campos, eu) {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.FERR);
  const vals = sh.getDataRange().getValues();
  const i = vals.findIndex(function (l, k) { return k > 0 && String(l[0]).toUpperCase() === String(patrimonio).toUpperCase(); });
  if (i < 1) return;
  if (campos['Situação']) { campos['Situação alterada em'] = new Date(); campos['Situação alterada por'] = eu ? eu.nome : ''; }
  Object.keys(campos).forEach(function (c) { const k = vals[0].indexOf(c); if (k >= 0) sh.getRange(i + 1, k + 1).setValue(campos[c]); });
}

// ---------------------------------------------------------------------------
// Perfis de acesso: cadastrados na aba Perfis (tela Admin. → Perfis).
// Cada perfil dá, por módulo (tela), Sem acesso / Leitura / Gravação, mais permissões especiais.
// O Administrador é fixo: tem tudo e não pode ser alterado (ninguém fica trancado fora).
// ---------------------------------------------------------------------------
// [chave, grupo, nome (= título da coluna na aba Perfis), permissões de leitura, permissões de gravação, níveis possíveis]
const MODULOS = [
  ['painel', 'Consultar', 'Painel', ['consultar'], [], 'L'],
  ['estoque', 'Consultar', 'Estoque', ['consultar'], [], 'L'],
  ['movimentacoes', 'Consultar', 'Movimentações', ['consultar'], [], 'L'],
  ['entradas', 'Lançar', 'Entradas', ['consultar'], ['entrada', 'devolucao'], 'LG'],
  ['requisicao', 'Lançar', 'Requisição (atender / lançar S01)', ['consultar'], ['saida'], 'LG'],
  ['solicitacoes', 'Lançar', 'Solicitação de material', ['consultar'], ['solicitar'], 'LG'],
  ['tarefas', 'Lançar', 'Tarefas de estoque (executar)', ['consultar'], ['tarefas'], 'LG', 'requisicao'],

  ['descarte', 'Lançar', 'Descarte', ['consultar'], ['descartar'], 'LG'],
  ['transferencia', 'Lançar', 'Transferência', ['consultar'], ['transferir'], 'LG'],
  ['ferramentas', 'Lançar', 'Ferramentas (empréstimo)', ['consultar'], ['emprestar'], 'LG'],
  ['equipamentos', 'Lançar', 'Equipamentos de apoio (empréstimo)', ['consultar'], ['emprestarEQ'], 'LG', 'ferramentas'],
  ['inventario', 'Lançar', 'Inventário (abrir e ajustar)', ['consultar'], ['inventario', 'ajuste'], 'LG'],
  ['contagem', 'Lançar', 'Inventário (contagem cega)', [], ['contar'], 'G'],
  ['epi', 'Segurança', 'Entrega de EPI', ['consultar'], ['epi'], 'LG'],
  ['epc', 'Segurança', 'Empréstimo de EPC', ['consultar'], ['emprestarEPC'], 'LG', 'epi'],
  ['higienizacao', 'Segurança', 'Higienização de EPI (devolução, envio e volta da lavagem)', ['consultar'], ['higienizar'], 'LG', 'epi'],
  ['quimicos', 'Segurança', 'Químicos e FDS', ['consultar'], ['quimicos'], 'LG', 'epi'],
  ['cad_materiais', 'Gestão', 'Cadastro · Materiais e CAs', ['consultar'], ['materiais'], 'LG'],
  ['cad_locais', 'Gestão', 'Cadastro · Endereços e áreas', ['consultar'], ['locais'], 'LG'],
  ['cad_armazenagem', 'Gestão', 'Configurar armazenagem', ['consultar'], ['armazenagem'], 'LG'],
  ['cad_pessoas', 'Gestão', 'Cadastro · Pessoas', ['consultar'], ['pessoas'], 'LG'],
  ['cad_cc', 'Gestão', 'Cadastro · Centros de custo', ['consultar'], ['destinos'], 'LG'],
  ['cad_familias', 'Gestão', 'Cadastro · Famílias', ['consultar'], ['familias'], 'LG'],
  ['fechamento', 'Gestão', 'Fechamento', ['consultar'], [], 'L'],
  ['alertas', 'Gestão', 'Alertas por e-mail', [], ['alertas'], 'LG'],
  ['usuarios', 'Gestão', 'Usuários e perfis', [], ['usuarios'], 'LG'],
  ['config', 'Gestão', 'Configurações', [], ['config', 'historico', 'carga'], 'LG'],
  ['importacao', 'Gestão', 'Importação de lançamentos', [], ['importar'], 'G'],
  // baixar é livre para quem tem login; este módulo libera enviar, trocar e excluir (cloudflare/src/arquivos.js)
  ['arquivos', 'Gestão', 'Arquivos (enviar e trocar)', [], ['arquivos'], 'G']
];
const ESPECIAIS = [
  ['verCustos', 'Ver custos e valores (R$)'],
  ['aprovar', 'Aprovar solicitações'],
  ['aprovarInventario', 'Aprovar ajuste de inventário'],
  ['estornar', 'Estornar lançamentos'],
  ['fechar', 'Fechar e reabrir período'],
  ['liberarAtraso', 'Liberar empréstimo com atraso'],
  ['cancelarTarefa', 'Cancelar tarefas de estoque']
];
const ADMIN = 'Administrador';
// Perfis da versão anterior: só para criar a aba Perfis na primeira vez
const PERFIS_LEGADO = {
  'Entrada e saída': ['consultar', 'entrada', 'saida', 'epi', 'devolucao', 'higienizar', 'transferir', 'descartar', 'emprestar', 'emprestarEPC', 'emprestarEQ', 'solicitar', 'pessoas', 'importar'],
  'Inventário': ['consultar', 'inventario', 'contar', 'ajuste', 'transferir', 'descartar'],
  'Contador': ['contar'],
  'Aprovador': ['consultar', 'solicitar', 'aprovar'],
  'Solicitante': ['consultar', 'solicitar'],
  'Consulta': ['consultar']
};
const NIVEL_TXT = ['', 'Leitura', 'Gravação'];
function cabPerfis_() {
  return ['Perfil', 'Descrição'].concat(MODULOS.map(function (m) { return m[2]; }), ESPECIAIS.map(function (e) { return e[1]; }), ['Alterado em', 'Alterado por']);
}
/** definição { modulos: {chave: 0|1|2}, especiais: [chaves] } → lista de permissões que o servidor confere */
function permsDaDef_(def) {
  const p = {};
  MODULOS.forEach(function (m) {
    const n = (def.modulos || {})[m[0]] || 0;
    if (n >= 1) { p['ver:' + m[0]] = 1; m[3].forEach(function (x) { p[x] = 1; }); }
    if (n >= 2) m[4].forEach(function (x) { p[x] = 1; });
  });
  (def.especiais || []).forEach(function (e) { p[e] = 1; });
  return Object.keys(p);
}
function defAdmin_() {
  const mods = {}; MODULOS.forEach(function (m) { mods[m[0]] = m[5].indexOf('G') >= 0 ? 2 : 1; });
  return { perfil: ADMIN, descricao: 'Acesso total (fixo)', modulos: mods, especiais: ESPECIAIS.map(function (e) { return e[0]; }), fixo: true };
}
function defDoLegado_(nome, perms) {
  const tem = function (x) { return perms.indexOf(x) >= 0; }, mods = {};
  MODULOS.forEach(function (m) {
    if (m[4].length && m[4].every(tem)) mods[m[0]] = 2;
    else if (m[3].length && m[3].every(tem) && m[1] !== 'Lançar') mods[m[0]] = 1;
    else mods[m[0]] = 0;
  });
  const esp = ESPECIAIS.map(function (e) { return e[0]; }).filter(function (e) { return e === 'verCustos' ? tem('consultar') : tem(e); });
  return { perfil: nome, descricao: '', modulos: mods, especiais: esp };
}
let PERFIS_CACHE_ = null;
/** Todos os perfis (Administrador primeiro). Sem a aba Perfis (menu 1 não rodado), usa os da versão anterior. */
function perfisDef_() {
  if (PERFIS_CACHE_) return PERFIS_CACHE_;
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.PERFIS);
  let lista;
  if (!sh || sh.getLastRow() < 2) lista = Object.keys(PERFIS_LEGADO).map(function (n) { return defDoLegado_(n, PERFIS_LEGADO[n]); });
  else lista = ler_(ABA.PERFIS).filter(function (r) { return String(r['Perfil']).trim() && String(r['Perfil']).trim() !== ADMIN; }).map(function (r) {
    const mods = {};
    // módulo novo ainda sem coluna na tabela Perfis: começa com o mesmo nível do módulo de origem (m[6])
    const col = function (m) { return r[m[2]] === undefined && m[6] ? col(MODULOS.filter(function (x) { return x[0] === m[6]; })[0]) : r[m[2]]; };
    MODULOS.forEach(function (m) { const v = String(col(m) || '').trim().toLowerCase(); mods[m[0]] = v.indexOf('grav') === 0 ? 2 : v.indexOf('leit') === 0 ? 1 : 0; });
    return { perfil: String(r['Perfil']).trim(), descricao: String(r['Descrição'] || ''), modulos: mods,
      especiais: ESPECIAIS.filter(function (e) { return sim_(r[e[1]]); }).map(function (e) { return e[0]; }) };
  });
  PERFIS_CACHE_ = [defAdmin_()].concat(lista);
  return PERFIS_CACHE_;
}
function defPerfil_(nome) { return perfisDef_().filter(function (p) { return p.perfil === nome; })[0] || null; }
function permsDe_(nome) { const d = defPerfil_(nome); return d ? permsDaDef_(d) : []; }
function migrarPerfis_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(ABA.PERFIS);
  if (!sh) sh = ss.insertSheet(ABA.PERFIS);
  const cab = cabPerfis_();
  if (sh.getLastRow() < 1) sh.getRange(1, 1, 1, cab.length).setValues([cab]);
  garantirColunas_(ABA.PERFIS);
  sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold').setBackground('#0047BB').setFontColor('#FFFFFF').setWrap(true);
  sh.setFrozenRows(1); sh.setFrozenColumns(1);
  if (sh.getLastRow() < 2) {
    PERFIS_CACHE_ = null;
    Object.keys(PERFIS_LEGADO).forEach(function (n) { gravarPerfil_(defDoLegado_(n, PERFIS_LEGADO[n]), 'Migração'); });
  }
  PERFIS_CACHE_ = null;
}
function gravarPerfil_(def, quem) {
  const reg = { 'Perfil': def.perfil, 'Descrição': def.descricao || '', 'Alterado em': new Date(), 'Alterado por': quem || '' };
  MODULOS.forEach(function (m) { reg[m[2]] = NIVEL_TXT[def.modulos[m[0]] || 0]; });
  ESPECIAIS.forEach(function (e) { reg[e[1]] = def.especiais.indexOf(e[0]) >= 0 ? 'Sim' : ''; });
  const l = linhaDe_(ABA.PERFIS, def.perfil);
  if (l) l.gravar(reg); else anexar_(ABA.PERFIS, [reg]);
  PERFIS_CACHE_ = null;
}
/** dados: { perfil, original (edição; vazio = novo), descricao, modulos: {chave: 0|1|2}, especiais: [chaves] } */
function salvarPerfil_(d, eu) {
  migrarPerfis_();
  const nome = String(d.perfil || '').trim(), orig = String(d.original || '').trim();
  if (!nome || nome.length > 40) erro_('Informe o nome do perfil (até 40 caracteres).');
  if (nome.toLowerCase() === ADMIN.toLowerCase() || orig === ADMIN) erro_('O perfil Administrador é fixo e não pode ser alterado.');
  const existentes = perfisDef_();
  if ((!orig || orig !== nome) && existentes.some(function (p) { return p.perfil.toLowerCase() === nome.toLowerCase(); })) erro_('Já existe o perfil ' + nome + '.');
  const mods = {};
  MODULOS.forEach(function (m) {
    let n = Math.max(0, Math.min(2, parseInt((d.modulos || {})[m[0]], 10) || 0));
    if (n === 1 && m[5].indexOf('L') < 0) n = 2;
    if (n === 2 && m[5].indexOf('G') < 0) n = 1;
    mods[m[0]] = n;
  });
  const esp = (d.especiais || []).filter(function (e) { return ESPECIAIS.some(function (x) { return x[0] === e; }); });
  if (!MODULOS.some(function (m) { return mods[m[0]] > 0; })) erro_('Marque pelo menos um módulo com acesso.');
  const def = { perfil: nome, descricao: String(d.descricao || '').trim(), modulos: mods, especiais: esp };
  if (orig && orig !== nome) {
    const l = linhaDe_(ABA.PERFIS, orig);
    if (!l) erro_('Perfil não encontrado: ' + orig);
    l.gravar({ 'Perfil': nome });
    // os usuários do perfil acompanham o novo nome
    const shU = SpreadsheetApp.getActive().getSheetByName(ABA.USUARIOS), vU = shU.getDataRange().getValues(), cP = vU[0].indexOf('Perfil');
    for (let i = 1; i < vU.length; i++) if (String(vU[i][cP]).trim() === orig) shU.getRange(i + 1, cP + 1).setValue(nome);
  }
  gravarPerfil_(def, eu ? eu.nome : '');
  return { ok: true, perfil: nome };
}
/** Migração para a Cloudflare: devolve uma aba crua, em páginas. dados: { aba, inicio, quantidade } (só administrador). */
function exportarAba_(d) {
  const sh = SpreadsheetApp.getActive().getSheetByName(String(d.aba || ''));
  if (!sh || sh.getLastRow() < 1) return { ok: true, cab: [], linhas: [], total: 0 };
  const lc = sh.getLastColumn(), total = Math.max(sh.getLastRow() - 1, 0);
  const cab = sh.getRange(1, 1, 1, lc).getValues()[0];
  const ini = Math.max(0, parseInt(d.inicio, 10) || 0), qtd = Math.min(1000, Math.max(1, parseInt(d.quantidade, 10) || 400));
  const n = Math.min(qtd, total - ini);
  return { ok: true, cab: cab, linhas: n > 0 ? sh.getRange(2 + ini, 1, n, lc).getValues() : [], total: total };
}
/** dados: { perfil } — só sem usuários vinculados. */
function excluirPerfil_(d) {
  const nome = String(d.perfil || '').trim();
  if (nome === ADMIN) erro_('O perfil Administrador é fixo.');
  const us = ler_(ABA.USUARIOS).filter(function (u) { return String(u['Perfil']).trim() === nome; });
  if (us.length) erro_('O perfil ' + nome + ' tem ' + us.length + ' usuário(s): ' + us.map(function (u) { return u['Usuário']; }).join(', ') + '. Troque o perfil deles antes.');
  migrarPerfis_();
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.PERFIS), v = sh.getDataRange().getValues();
  for (let i = v.length - 1; i >= 1; i--) if (String(v[i][0]).trim() === nome) { sh.deleteRow(i + 1); PERFIS_CACHE_ = null; return { ok: true }; }
  erro_('Perfil não encontrado: ' + nome);
}
/** Lista para o site: perfis com módulos, especiais, permissões e nº de usuários; mais o catálogo de módulos. */
function perfisPublico_(comUsuarios) {
  const us = comUsuarios ? ler_(ABA.USUARIOS) : [];
  return perfisDef_().map(function (p) {
    return { perfil: p.perfil, descricao: p.descricao, modulos: p.modulos, especiais: p.especiais, fixo: !!p.fixo, permissoes: permsDaDef_(p),
      usuarios: us.filter(function (u) { return String(u['Perfil']).trim() === p.perfil; }).length };
  });
}
const CATALOGO_PERFIS = function () {
  return { modulos: MODULOS.map(function (m) { return { chave: m[0], grupo: m[1], nome: m[2], niveis: m[5] }; }), especiais: ESPECIAIS.map(function (e) { return { chave: e[0], nome: e[1] }; }) };
};
/** Sem "Ver custos": tira custos e valores das linhas enviadas ao site. */
CAB.Perfis = cabPerfis_();
const RE_CUSTO = /custo|valor|preço|\(r\$\)/i, RE_CUSTO_OK = /centro de custo/i;
function semCustos_(lista) {
  return (lista || []).map(function (r) {
    const o = {}; Object.keys(r).forEach(function (k) { if (!RE_CUSTO.test(k) || RE_CUSTO_OK.test(k)) o[k] = r[k]; }); return o;
  });
}
const SESSAO_SEG = 6 * 60 * 60;      // sessão expira após 6 h sem uso
const MAX_FALHAS = 5;                // tentativas de senha antes do bloqueio
const BLOQUEIO_SEG = 15 * 60;        // bloqueio de 15 min

const CONFIG_PADRAO = [
  ['Nome da operação', 'TPC · REFAP — Almoxarifado', 'Aparece no topo do site e nos e-mails'],
  ['Dias sem saída para item parado', 90, 'Item com saldo e sem saída há mais dias que isto aparece como parado'],
  ['Janela do consumo médio (dias)', 90, 'Dias usados para calcular o consumo médio diário, a cobertura e o ponto de reposição'],
  ['Alerta de validade (dias)', 30, 'Lotes que vencem dentro deste prazo aparecem no alerta'],
  ['CA de EPI: avisar vencimento com antecedência (dias)', 30, 'CAs ativos que vencem dentro deste prazo aparecem nos alertas do Painel'],
  ['Troca de EPI: avisar com antecedência (dias)', 15, 'Troca prevista (última entrega + durabilidade do tipo) dentro deste prazo aparece nos alertas do Painel'],
  ['Higienização: avisar peça parada há (dias)', 7, 'EPI a higienizar ou na lavanderia há mais dias que isto aparece no sino'],
  ['Prazo de reposição padrão (dias)', 15, 'Usado quando o material não tem prazo próprio'],
  ['Endereço do site', '', 'Link do site no GitHub Pages (aparece no e-mail)'],
  ['Requisição exige aprovação', 'Não', 'Sim = a requisição de material (S01) vira solicitação, precisa ser aprovada e depois atendida pelo almoxarifado'],
  ['Requisição: assinatura na retirada', 'Sim', 'Sim = quem retira o material separado assina na tela. Não = fica só o nome de quem retirou'],
  ['Requisição: outra pessoa pode retirar', 'Sim', 'Requisição para uma pessoa: Sim = outra pessoa pode retirar no lugar dela (o aceite fica no nome de quem retirou). Não = só a pessoa do pedido'],
  ['Requisição: limite de dias em prontos', 3, 'Material pronto e não retirado há mais dias que isto aparece no sino, para entregar ou cancelar'],
  ['Requisição: depois da falta', 'Nova requisição', 'Nova requisição = o que faltou vira outra requisição, que espera o saldo. Encerrar = o atendimento encerra e fica só o registro da falta'],
  ['Requisição: divergência pede inventário', 'Sim', 'Quem separa não achou o material: Sim = pede a contagem daquele material naquele endereço; quem abre é o inventariante, em WMS → Inventário. Não = fica só o registro'],
  ['Requisição: posição em prontos', 'Não', 'Sim = ao deixar pronta, informa a posição onde o material ficou. Não = aparece só Pronta, com o nome de quem vai retirar'],
  ['Requisição: posições de prontos', 'P-01, P-02, P-03, P-04', 'Posições onde fica o material separado, à espera da retirada (separadas por vírgula)'],
  ['Prazo padrão de empréstimo (dias)', 1, 'Prazo sugerido para devolver a ferramenta (o almoxarife pode mudar no empréstimo)'],
  ['Assinatura no empréstimo de ferramentas', 'Sim', 'Sim = o funcionário assina o termo de responsabilidade na tela ao retirar a ferramenta'],
  ['Assinatura na entrega de EPI', 'Sim', 'Sim = o funcionário assina na tela ao receber o EPI (aceite da ficha NR-6). Não = a entrega é registrada sem assinatura (use a ficha física)'],
  ['Bloquear empréstimo com atraso', 'Sim', 'Sim = quem tem ferramenta com devolução atrasada não retira outra; o administrador pode liberar com justificativa'],
  ['Checklist digital no empréstimo', 'Sim', 'Sim = os itens com modelo de checklist ligado são avaliados na entrega e na devolução (Cadastros → Checklists)'],
  ['Inspeção / calibração: avisar com antecedência (dias)', 30, 'Unidades (ferramentas e EPC) com inspeção ou calibração vencendo dentro deste prazo aparecem nos alertas'],
  ['Tipo de fechamento', 'Período de medição', 'Período de medição (do dia de início até a véspera dele no mês seguinte) ou Mês civil'],
  ['Dia de início do período de medição', 26, 'Ex.: 26 = de 26/11 a 25/12 (competência 12). Só vale para o tipo Período de medição'],
  ['Inventário: aprovar ajustes acima de (R$)', 0, '0 = todo ajuste de inventário precisa da aprovação do administrador'],
  ['Inventário rotativo: dias entre contagens A/B/C', '30/90/180', 'Curva ABC pelo valor consumido nos últimos 12 meses: A a cada 30 dias, B a cada 90, C a cada 180'],
  ['Ambiente', 'Produção', 'Produção ou Testes. Testes = planilha de testes: o site mostra a faixa "AMBIENTE DE TESTES" e nenhum e-mail é enviado'],
  ['Meses mantidos no site', 12, 'Arquivamento: só períodos fechados há mais que isto saem da aba Movimentacoes (vão para MovArquivo)'],
  // armazenagem (WMS → Endereços e WMS → Estratégia); só liga o que já está pronto (ARMZ_PRONTO)
  ['Armazenagem: checagem de capacidade', 'Desligado', 'Desligado, Avisar ou Bloquear: confere peso, volume e medidas (A×L×P) do endereço na entrada e na transferência'],
  ['Armazenagem: material fora do tipo de depósito ou da área', 'Desligado', 'Desligado, Avisar ou Bloquear: confere se o endereço é do tipo de depósito e da área de armazenamento do material'],
  ['Armazenagem: saldo por lote e validade', 'Não', 'Sim = o saldo passa a ser por material, endereço, lote, validade e data de entrada'],
  ['Armazenagem: saída de lote vencido', 'Bloquear', 'Bloquear, Avisar ou Liberar: requisição (S01) e entrega de EPI (S02/S03) de lote com validade vencida'],
  ['Armazenagem: lote obrigatório na entrada', 'Não', 'Sim = material que controla validade exige o número do lote na entrada'],
  ['Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)', 'Não', 'Sim = na saída, o sistema sugere o lote e o endereço pelo controle de saída do material'],
  ['Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)', 'Desligado', 'Desligado, Avisar ou Bloquear: requisição (S01) e entrega de EPI (S02/S03) que não seguem a sugestão de saída'],
  ['Armazenagem: estratégia de entrada', 'Não', 'Sim = na entrada e na transferência, o sistema sugere o endereço pela estratégia de cada material (sem estratégia: SEM_ESTRATEGIA; sem espaço: TRANSITORIO)'],
  ['Armazenagem: tarefas na requisição (S01)', 'Não', 'Sim = a requisição reserva o saldo e gera tarefas de separação; o material separado fica em PRONTOS e a baixa (S01) acontece na entrega, com o aceite de quem retira'],
  ['Armazenagem: tarefas na entrega de EPI (S02/S03)', 'Não', 'Sim = a tela Entrega EPI ganha a opção Deixar para depois, que reserva o saldo e põe na fila (WMS → Tarefas → EPI); a entrega na hora continua direta'],
  ['Armazenagem: tarefas na entrada (E01/E02/E05)', 'Não', 'Sim = a entrada vai para o RECEBIMENTO (bloqueado para saída) e gera a tarefa de armazenagem para o endereço sugerido; a confirmação faz a transferência (T01)'],
  ['Armazenagem: desempate da estratégia', 'Mais cheia', 'Mais cheia, Mais vazia ou Ordem do endereço: qual endereço escolher quando vários servem no mesmo nível']
];
const CONFIG_EDITAVEIS = CONFIG_PADRAO.map(function (l) { return l[0]; });

const FAMILIAS_PADRAO = [
  ['Ferramentas', 'FER', 'Sim'],
  ['Produtos de limpeza', 'PLI', 'Sim'],
  ['Acessórios de limpeza', 'ALI', 'Sim'],
  ['Lubrificantes e fluidos', 'LUB', 'Sim'],
  ['Peças e componentes', 'PEC', 'Sim'],
  ['Material elétrico', 'ELE', 'Sim'],
  ['Material de escritório', 'ESC', 'Sim'],
  ['Consumíveis gerais', 'CON', 'Sim']
];

const CC_PADRAO = [
  ['Pá carregadeira SEM 656D — 01', 'Equipamento', 'Sim'],
  ['Pá carregadeira SEM 656D — 02', 'Equipamento', 'Sim'],
  ['Escavadeira CAT 320GC', 'Equipamento', 'Sim'],
  ['Ponte rolante', 'Equipamento', 'Sim'],
  ['Descoque', 'Atividade', 'Sim'],
  ['Limpeza de equipamentos de carregamento', 'Atividade', 'Sim'],
  ['Balança rodoviária', 'Área', 'Sim'],
  ['Pátio de coque', 'Área', 'Sim'],
  ['Administrativo', 'Área', 'Sim'],
  [DESTINO_EPI, 'Atividade', 'Sim']
];
const AREAS_PADRAO = [
  ['GERAL', 'Local geral / não definido', 'Armazenagem', 'Sim'],
  ['HIGIENIZACAO', 'EPIs devolvidos aguardando higienização', 'Higienização', 'Sim']
];
const TIPOS_LOCAL = ['Armazenagem', 'Higienização', 'Quarentena', 'Sucata', 'Outros'];

// ---------------------------------------------------------------------------
// Menu e configuração inicial
// ---------------------------------------------------------------------------
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Almoxarifado TPC')
    .addItem('1. Criar / conferir estrutura', 'configurarPlanilha')
    .addItem('2. Criar usuário administrador', 'criarAdministrador')
    .addSeparator()
    .addItem('3. Importar carga inicial', 'importarCargaInicial')
    .addItem('4. Recalcular aba Saldo', 'atualizarAbaSaldo')
    .addItem('5. Enviar e-mail de teste', 'enviarEmailTeste')
    .addSeparator()
    .addItem('6. Arquivar movimentações antigas', 'arquivarPeloMenu')
    .addToUi();
}

function configurarPlanilha() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(CAB).forEach(function (nome) {
    let sh = ss.getSheetByName(nome);
    if (!sh) sh = ss.insertSheet(nome);
    const cab = CAB[nome];
    const atual = sh.getRange(1, 1, 1, cab.length).getValues()[0];
    if (atual.join('') === '') sh.getRange(1, 1, 1, cab.length).setValues([cab]);
    else {
      // versão nova com colunas a mais no fim: acrescenta só os títulos que faltam
      const n = atual.filter(function (x) { return x !== ''; }).length;
      if (n < cab.length && atual.slice(0, n).join('|') === cab.slice(0, n).join('|')) sh.getRange(1, n + 1, 1, cab.length - n).setValues([cab.slice(n)]);
    }
    sh.getRange(1, 1, 1, cab.length).setFontWeight('bold').setBackground('#0047BB').setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
  });
  garantirConfig_();
  semear_(ABA.FAMILIAS, FAMILIAS_PADRAO);
  migrarCentrosCusto_();
  migrarLocais_();
  migrarEnderecos_();
  migrarMaiusculas_();
  migrarPerfis_();
  migrarCodigos_();
  ss.getSheetByName(ABA.CAS).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA.CAS).getRange('E:E').setNumberFormat('dd/mm/yyyy');
  ss.getSheetByName(ABA.CAS).getRange('F:F').setNumberFormat('R$ #,##0.00');
  const shA = ss.getSheetByName(ABA.ASSINATURAS);
  shA.hideSheet();

  const mov = ss.getSheetByName(ABA.MOV);
  mov.getRange('B:B').setNumberFormat('dd/mm/yyyy hh:mm');
  mov.getRange('C:C').setNumberFormat('dd/mm/yyyy');
  mov.getRange('S:S').setNumberFormat('dd/mm/yyyy');
  mov.getRange('J:K').setNumberFormat('R$ #,##0.00');
  mov.getRange('X:Z').setNumberFormat('@');
  mov.getRange('AC:AF').setNumberFormat('@');
  mov.getRange('AG:AG').setNumberFormat('dd/mm/yyyy');
  ss.getSheetByName(ABA.FERR).getRange('A:B').setNumberFormat('@');
  ss.getSheetByName(ABA.FERR).getRange('I:I').setNumberFormat('dd/mm/yyyy hh:mm');
  ss.getSheetByName(ABA.FERR).getRange('K:K').setNumberFormat('dd/mm/yyyy hh:mm');
  mov.getRange('AH:AH').setNumberFormat('@');
  const shS = ss.getSheetByName(ABA.SOLIC);
  shS.getRange('B:B').setNumberFormat('dd/mm/yyyy hh:mm');
  shS.getRange('J:J').setNumberFormat('dd/mm/yyyy hh:mm');
  shS.getRange('M:M').setNumberFormat('dd/mm/yyyy hh:mm');
  ss.getSheetByName(ABA.LOCAIS).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA.INV).getRange('B:B').setNumberFormat('dd/mm/yyyy');
  mov.getRange('AI:AI').setNumberFormat('@');
  ss.getSheetByName(ABA.LOCAIS).getRange('J:M').setNumberFormat('@'); // partes do endereço (001) ficam como texto
  ss.getSheetByName(ABA.CC).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA.CC_HIST).getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm');
  ss.getSheetByName(ABA.FECH).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA.FECH).getRange('B:C').setNumberFormat('dd/mm/yyyy');
  ss.getSheetByName(ABA.FECH).getRange('H:L').setNumberFormat('R$ #,##0.00');
  ss.getSheetByName(ABA.FECH_SALDO).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA.FECH_SALDO).getRange('H:J').setNumberFormat('R$ #,##0.00');
  ss.getSheetByName(ABA.FECH_CONS).getRange('A:A').setNumberFormat('@');
  ss.getSheetByName(ABA.FECH_CONS).getRange('J:J').setNumberFormat('R$ #,##0.00');
  protegerAbas_();
  ss.getSheetByName(ABA.LOG).getRange('A:A').setNumberFormat('dd/mm/yyyy hh:mm:ss');
  ss.getSheetByName(ABA.SALDO_ABERT).hideSheet();
  const antigos = ss.getSheetByName(ABA.DESTINOS);
  if (antigos) antigos.hideSheet(); // substituída por CentrosCusto (mantida só como histórico)

  // A aba de usuários guarda só o hash das senhas; ainda assim fica oculta e protegida
  const us = ss.getSheetByName(ABA.USUARIOS);
  us.hideSheet();
  const prot = us.protect().setDescription('Usuários do almoxarifado (somente o dono da planilha)');
  prot.removeEditors(prot.getEditors());
  if (prot.canDomainEdit()) prot.setDomainEdit(false);

  const padrao = ss.getSheetByName('Página1') || ss.getSheetByName('Sheet1');
  if (padrao && padrao.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(padrao);

  // Resumo diário por e-mail (7h, seg. a sáb.) — só envia para quem marcou "Resumo diário"
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'resumoDiario') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('resumoDiario').timeBased().everyDays(1).atHour(7).inTimezone(tz_()).create();

  atualizarAbaSaldo();
  verificarAlertas_(true); // registra a situação atual sem enviar e-mails (evita alerta em massa após cargas)
  const temUsuario = ler_(ABA.USUARIOS).length > 0;
  SpreadsheetApp.getUi().alert('Estrutura pronta.' + (temUsuario ? '' : '\n\nAgora crie o primeiro administrador (menu Almoxarifado TPC → 2).'));
}

/**
 * Locais: garante o local GERAL, cria locais a partir do campo Local dos materiais
 * e preenche o Local das movimentações antigas (anteriores ao controle por local).
 */
function migrarLocais_() {
  const ss = SpreadsheetApp.getActive();
  const shL = ss.getSheetByName(ABA.LOCAIS);
  const existentes = {};
  ler_(ABA.LOCAIS).forEach(function (l) { existentes[String(l['Código']).trim().toUpperCase()] = true; });
  const novos = [];
  const add = function (cod, desc) {
    cod = String(cod || '').trim().toUpperCase();
    if (!cod || existentes[cod]) return;
    existentes[cod] = true;
    novos.push([cod, desc || '', '', 'Sim', new Date(), 'Migração']);
  };
  add(LOCAL_PADRAO, 'Local geral / não definido');
  add(LOCAL_HIGIENIZACAO, 'EPIs devolvidos aguardando higienização');
  const shM = ss.getSheetByName(ABA.MATERIAIS);
  const vm = shM.getDataRange().getValues();
  const iLoc = vm[0].indexOf('Local');
  const padraoDe = {};
  for (let i = 1; i < vm.length; i++) {
    const cod = String(vm[i][iLoc] || '').trim().toUpperCase();
    if (cod) { add(cod); if (cod !== vm[i][iLoc]) shM.getRange(i + 1, iLoc + 1).setValue(cod); }
    padraoDe[vm[i][0]] = cod || LOCAL_PADRAO;
  }
  if (novos.length) shL.getRange(shL.getLastRow() + 1, 1, novos.length, novos[0].length).setValues(novos);
  const shV = ss.getSheetByName(ABA.MOV);
  if (shV.getLastRow() < 2) return;
  const vv = shV.getDataRange().getValues();
  const c = vv[0];
  const iL = c.indexOf('Local'), iC = c.indexOf('Código'), iT = c.indexOf('Tipo');
  if (iL < 0) return;
  for (let i = 1; i < vv.length; i++) {
    if (String(vv[i][iL] || '').trim() === '' && !(SINAL[vv[i][iT]] === 0 && vv[i][iT] !== 'Transferência') && vv[i][iT] !== 'Transferência') shV.getRange(i + 1, iL + 1).setValue(padraoDe[vv[i][iC]] || LOCAL_PADRAO);
  }
}

/**
 * Códigos de movimento e nº de documento nas movimentações antigas (sem "Cód. mov.").
 * Linhas gravadas juntas (mesmo registro, tipo, responsável, pessoa e ficha) recebem o mesmo documento.
 */
function migrarCodigos_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MOV);
  if (sh.getLastRow() < 2) return;
  const vals = sh.getRange(1, 1, sh.getLastRow(), CAB.Movimentacoes.length).getValues();
  const cab = vals[0];
  const iCod = cab.indexOf('Cód. mov.');
  if (iCod < 0 || cab[iCod + 2] !== 'Documento') return;
  const movs = ler_(ABA.MOV);
  const docs = proximosDocs_(movs);
  const saida = [];
  let chaveAnt = null, docAnt = null, mudou = false;
  for (let i = 1; i < vals.length; i++) {
    const l = vals[i];
    const o = {}; cab.forEach(function (c, k) { o[c] = l[k]; });
    let c = String(l[iCod] || '').trim(), doc = String(l[iCod + 2] || '').trim();
    if (!c) { c = codMov_(o); mudou = true; }
    if (!doc && MOV[c]) {
      const reg = l[cab.indexOf('Registrado em')];
      const chave = [c, reg instanceof Date ? reg.getTime() : reg, o['Responsável'], o['Entregue a / Devolvido por'], o['Requisição / Pedido'],
        o['Data'] instanceof Date ? o['Data'].getTime() : o['Data']].join('|');
      doc = chave === chaveAnt ? docAnt : docs.novo(MOV[c][3]);
      chaveAnt = chave; docAnt = doc; mudou = true;
    }
    saida.push([c, MOV[c] ? MOV[c][0] : (l[iCod + 1] || ''), doc]);
  }
  if (mudou) sh.getRange(2, iCod + 1, saida.length, 3).setValues(saida);
}

function garantirConfig_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.CONFIG);
  const existentes = ler_(ABA.CONFIG).map(function (l) { return l['Parâmetro']; });
  CONFIG_PADRAO.forEach(function (l) { if (existentes.indexOf(l[0]) < 0) sh.appendRow(l); });
}

function semear_(nome, linhas) {
  const sh = SpreadsheetApp.getActive().getSheetByName(nome);
  if (sh.getLastRow() > 1) return;
  sh.getRange(2, 1, linhas.length, linhas[0].length).setValues(linhas);
}

function criarAdministrador() {
  const ui = SpreadsheetApp.getUi();
  const pedir = function (t, m) { const r = ui.prompt(t, m, ui.ButtonSet.OK_CANCEL); return r.getSelectedButton() === ui.Button.OK ? String(r.getResponseText() || '').trim() : null; };
  const usuario = pedir('Novo administrador', 'Login (sem espaços, ex.: joao.silva):'); if (!usuario) return;
  const nome = pedir('Novo administrador', 'Nome completo:'); if (!nome) return;
  const email = pedir('Novo administrador', 'E-mail (opcional):'); if (email === null) return;
  const senha = pedir('Novo administrador', 'Senha (mín. 6 caracteres). Ela não será exibida de novo:'); if (!senha) return;
  try {
    salvarUsuario_({ usuario: usuario, nome: nome, email: email, perfil: 'Administrador', ativo: true, senha: senha, trocarSenha: false }, { nome: 'Planilha' });
    ui.alert('Administrador "' + usuario.toLowerCase() + '" criado. Entre no site com esse login e senha.');
  } catch (e) { ui.alert(e.message); }
}

// ---------------------------------------------------------------------------
// Utilitários
// ---------------------------------------------------------------------------
function tz_() { return Session.getScriptTimeZone() || 'America/Sao_Paulo'; }

function fmtData_(v, comHora) {
  if (!(v instanceof Date)) return v === '' || v == null ? '' : String(v);
  return Utilities.formatDate(v, tz_(), comHora ? "yyyy-MM-dd'T'HH:mm:ss" : 'yyyy-MM-dd');
}

function ler_(nome) {
  const sh = SpreadsheetApp.getActive().getSheetByName(nome);
  if (!sh || sh.getLastRow() < 2) return [];
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const cab = vals.shift();
  return vals.filter(function (l) { return l.join('') !== ''; }).map(function (l) {
    const o = {};
    cab.forEach(function (c, i) {
      const v = l[i];
      o[c] = v instanceof Date ? fmtData_(v, ['Registrado em', 'Cadastrado em', 'Criado em', 'Último acesso', 'Criada em', 'Decidida em', 'Atendida em', 'Situação alterada em',
        'Prazo', 'Separada em', 'Pronta em', 'Completa em', 'Pegou em', 'Confirmada em', 'Cancelada em', 'Registrada em', 'Encerrada em'].indexOf(c) >= 0) : v;
    });
    return o;
  });
}

function config_() {
  const c = {};
  ler_(ABA.CONFIG).forEach(function (l) { c[l['Parâmetro']] = l['Valor']; });
  return c;
}

/** Parâmetro "Assinatura na entrega de EPI": sem a linha na Config, vale Sim (comportamento anterior). */
function exigeAssinaturaEPI_() {
  const v = config_()['Assinatura na entrega de EPI'];
  return v == null || String(v).trim() === '' ? true : sim_(v);
}

function sim_(v) { return v === true || String(v).trim().toLowerCase().startsWith('s'); }

function num_(v) {
  if (typeof v === 'number') return v;
  let t = String(v == null ? '' : v).replace(/\s/g, '');
  if (t.indexOf(',') >= 0) t = t.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(t);
  return isNaN(n) ? 0 : n;
}

function parseData_(s) {
  if (s instanceof Date) return s;
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
}

function arred_(n) { return Math.round(n * 1000) / 1000; }
function erro_(msg) { throw new Error(msg); }

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------------------
// Estado do estoque (saldo em tempo real e custo médio) a partir das movimentações
// ---------------------------------------------------------------------------
// Custo de valorização: último custo do cadastro → custo médio das entradas → preço de referência do CA
const COD_CUSTO = ['E01', 'E02', 'E05'];
function custoUnit_(mat, e, cas) {
  const uc = num_(mat && mat['Último custo']);
  if (uc > 0) return uc;
  if (e && e.cm > 0) return e.cm;
  const ca = String((mat && mat['CA padrão']) || '').trim();
  return ca && cas && cas[ca] ? num_(cas[ca]['Preço de referência']) : 0;
}
/** EPI usado ainda não lavado (em HIGIENIZACAO ou LAVANDERIA, já no código de higienizado) vale R$ 0: o valor entra na volta da lavagem */
function semValor_(mat, loc) { return (loc === LOCAL_HIGIENIZACAO || loc === LOCAL_LAVANDERIA) && !!mat && voltaComo_(mat) === String(mat['Código']); }
function custoEm_(mat, e, cas, loc) { return semValor_(mat, loc) ? 0 : custoUnit_(mat, e, cas); }
/** devolução de EPI higienizável pela regra nova: não abate o consumo */
function semAbate_(m) { return codMov_(m) === 'E04' && m['Motivo'] === MOT_HIG; }
function mapaCAs_() {
  const cas = {};
  ler_(ABA.CAS).forEach(function (c) { cas[String(c['CA']).trim()] = c; });
  return cas;
}

/**
 * Atualiza "Último custo" dos materiais com a entrada (E01/E02/E05) mais recente com valor.
 * Só sobrescreve se a entrada for da mesma data ou mais nova que o custo gravado (ou se forcar = true, usado no estorno).
 */
function atualizarUltimoCusto_(codigos, forcar) {
  if (!codigos || !codigos.length) return;
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MATERIAIS);
  const vals = sh.getDataRange().getValues();
  const cab = vals[0];
  const iV = cab.indexOf('Último custo'), iD = cab.indexOf('Data do último custo'), iO = cab.indexOf('Origem do custo');
  if (iV < 0 || iD < 0 || iO < 0) return;
  const movs = ler_(ABA.MOV);
  codigos.forEach(function (cod) {
    const i = vals.findIndex(function (l, k) { return k > 0 && l[0] === cod; });
    if (i < 1) return;
    let ult = null;
    movs.forEach(function (m) {
      if (m['Código'] !== cod || m['Status'] === 'Estornado' || m['Tipo'] !== 'Entrada') return;
      if (COD_CUSTO.indexOf(codMov_(m)) < 0 || !(num_(m['Valor unitário']) > 0)) return;
      const d = parseData_(m['Data']);
      if (!d) return;
      if (!ult || d > ult.d || (d.getTime() === ult.d.getTime() && String(m['ID']) > String(ult.m['ID']))) ult = { d: d, m: m };
    });
    if (!ult) return;
    // compara só o dia: entrada do mesmo dia (ou mais nova) que o custo gravado atualiza o último custo
    const gravada = parseData_(vals[i][iD]);
    if (!forcar && gravada && fmtData_(ult.d) < fmtData_(gravada)) return;
    const m = ult.m;
    const origem = (m['NF'] ? 'NF ' + m['NF'] : (m['Movimento'] || codMov_(m))) + (m['Fornecedor'] ? ' ' + m['Fornecedor'] : '') + ' [' + (m['Documento'] || m['ID']) + ']';
    sh.getRange(i + 1, iV + 1, 1, 1).setValue(Math.round(num_(m['Valor unitário']) * 100) / 100);
    sh.getRange(i + 1, iD + 1, 1, 1).setValue(ult.d);
    sh.getRange(i + 1, iO + 1, 1, 1).setValue(origem);
  });
}

function localMov_(m) { return String(m['Local'] || '').trim().toUpperCase() || SEM_LOCAL; }

let BASE_CACHE_ = null;
/** Saldo de abertura (gravado no arquivamento): ponto de partida do saldo e do custo médio. */
function saldoBase_() {
  if (BASE_CACHE_) return BASE_CACHE_;
  BASE_CACHE_ = SpreadsheetApp.getActive().getSheetByName(ABA.SALDO_ABERT) ? ler_(ABA.SALDO_ABERT) : [];
  return BASE_CACHE_;
}
function estado_(movs, semBase) {
  const e = {};
  if (!semBase) saldoBase_().forEach(function (b) {
    const cod = b['Código'];
    if (!e[cod]) e[cod] = { saldo: 0, cm: num_(b['Custo médio']), ultima: dataStr_(b['Última movimentação']), locais: {} };
    const q = num_(b['Saldo']), loc = String(b['Local'] || '').trim().toUpperCase() || SEM_LOCAL;
    if (!q) return;
    e[cod].saldo = arred_(e[cod].saldo + q);
    e[cod].locais[loc] = arred_((e[cod].locais[loc] || 0) + q);
  });
  movs.forEach(function (m) {
    if (m['Status'] === 'Estornado') return;
    const cod = m['Código'];
    if (!e[cod]) e[cod] = { saldo: 0, cm: 0, ultima: '', locais: {} };
    const s = e[cod];
    const q = num_(m['Quantidade']);
    if (m['Tipo'] === 'Entrada') {
      const base = Math.max(s.saldo, 0);
      const vu = num_(m['Valor unitário']);
      s.cm = base + q > 0 ? (base * s.cm + q * vu) / (base + q) : s.cm;
    }
    s.saldo = arred_(s.saldo + (SINAL[m['Tipo']] || 0) * q);
    const loc = localMov_(m);
    if (m['Tipo'] === 'Transferência') {
      const dest = String(m['Local destino'] || '').trim().toUpperCase() || SEM_LOCAL;
      s.locais[loc] = arred_((s.locais[loc] || 0) - q);
      s.locais[dest] = arred_((s.locais[dest] || 0) + q);
    } else {
      s.locais[loc] = arred_((s.locais[loc] || 0) + (SINAL[m['Tipo']] || 0) * q);
    }
    if (String(m['Data']) > String(s.ultima)) s.ultima = m['Data'];
  });
  return e;
}

// ---------------------------------------------------------------------------
// Saldo por lote (WMS etapa 4): material + endereço + lote + validade + data de entrada.
// Entradas, devoluções e ajuste + criam o lote (data de entrada = "Entrada do lote" ou a data do lançamento).
// Saídas e transferências com o lote gravado tiram daquele lote; linhas antigas, sem lote, tiram pela ordem
// "vence primeiro, depois a entrada mais antiga". A transferência leva lote, validade e entrada; T02 troca lote/validade.
// ---------------------------------------------------------------------------
function loteLigado_(cfg) { return String((cfg || config_())['Armazenagem: saldo por lote e validade'] || 'Não') === 'Sim'; }
function chaveLote_(l) { return [l.lote || '', l.val || '', l.ent || ''].join('|'); }
/** ordem padrão de consumo: com validade primeiro (vence antes), depois a entrada mais antiga */
function ordemLotes_(a, b) {
  if (!!a.val !== !!b.val) return a.val ? -1 : 1;
  return String(a.val).localeCompare(String(b.val)) || String(a.ent).localeCompare(String(b.ent)) || String(a.lote).localeCompare(String(b.lote));
}
// ---- sugestão de saída (WMS etapa 5): FIFO / FEFO / LIFO pelo controle de saída do material, em todos os endereços
const LOCAIS_FORA_SAIDA = { 'SEM_ESTRATEGIA': 1, 'TRANSITORIO': 1, 'RECEBIMENTO': 1, 'PRONTOS': 1, 'HIGIENIZACAO': 1, 'LAVANDERIA': 1, 'SUCATA': 1, '(sem local)': 1 };
function sugSaidaLigada_(cfg) { return String((cfg || config_())['Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)'] || 'Não') === 'Sim'; }
function modoForaOrdem_(cfg) { return String((cfg || config_())['Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)'] || 'Desligado'); }
function ordemAtiva_(cfg) { return sugSaidaLigada_(cfg) && modoForaOrdem_(cfg) !== 'Desligado'; }
/** controle de saída do material quando a sugestão está ligada ('' = sem sugestão) */
function ctlSaida_(mat, cfg) {
  if (!sugSaidaLigada_(cfg)) return '';
  const c = String(mat['Controle de saída'] || '').trim().toUpperCase();
  return CONTROLES_SAIDA.indexOf(c) >= 0 ? c : '';
}
/** FIFO: entrada mais antiga; LIFO: entrada mais recente; FEFO: vence primeiro, depois a entrada. Empate: menor saldo. */
function cmpSaida_(ctl, a, b) {
  const va = String(a.val || ''), vb = String(b.val || ''), ea = String(a.ent || ''), eb = String(b.ent || '');
  if (ctl === 'FIFO') return ea.localeCompare(eb);
  if (ctl === 'LIFO') return eb.localeCompare(ea);
  if (!!va !== !!vb) return va ? -1 : 1;
  return va.localeCompare(vb) || ea.localeCompare(eb);
}
function ordemSaida_(ctl) {
  return function (a, b) { return cmpSaida_(ctl, a, b) || (a.q - b.q) || String(a.loc || '').localeCompare(String(b.loc || '')) || String(a.lote || '').localeCompare(String(b.lote || '')); };
}
/** plano de saída: Lcod = { local: [lotes] }; fora: locais de sistema, bloqueados para saída e em inventário; vencidos fora se hojeVenc */
function planoSaida_(Lcod, cod, q, ctl, ctx, fam, hojeVenc) {
  const cands = [];
  Object.keys(Lcod || {}).forEach(function (loc) {
    const lc = ctx.locais[loc];
    if (LOCAIS_FORA_SAIDA[loc] || (ctx.retidas || {})[cod + '|' + loc] || !lc || lc.blSai || bloqueioInv_(ctx.invAbertos, cod, fam, loc, null)) return;
    Lcod[loc].forEach(function (l) { if (l.q > 1e-9 && !(hojeVenc && l.val && l.val < hojeVenc)) cands.push({ loc: loc, lote: l.lote, val: l.val, ent: l.ent, q: l.q }); });
  });
  cands.sort(ordemSaida_(ctl));
  const partes = []; let resta = q;
  cands.forEach(function (l) { if (resta <= 1e-9) return; const t = arred_(Math.min(l.q, resta)); resta = arred_(resta - t); partes.push({ loc: l.loc, lote: l.lote, val: l.val, ent: l.ent, q: t }); });
  return { partes: partes, falta: resta };
}
const NOME_CTL = { FIFO: 'entrada mais antiga', FEFO: 'vence primeiro', LIFO: 'última entrada' };
/** compara o que saiu com a sugestão; fora da ordem → aviso ou bloqueio (WMS → Estratégia) */
function conferirOrdem_(g, cod, o, dt, ctx, err) {
  const mat = ctx.mats[cod], hoje = dt ? fmtData_(dt) : '', porLote = ctx.loteOn;
  const liberaVenc = String(ctx.cfg['Armazenagem: saída de lote vencido'] || 'Bloquear') === 'Liberar';
  const real = {}; let total = 0, ok = true;
  (g.itens || []).forEach(function (it) {
    if (it.codigo !== cod) return;
    if (!it.local) { ok = false; return; }
    const ps = it._partes || [{ lote: it.lote || '', val: dataTxt_(it.validade), ent: dataTxt_(it.entradaLote), q: num_(it.quantidade) }];
    ps.forEach(function (p) {
      total = arred_(total + p.q);
      if (porLote && !liberaVenc && p.val && hoje && p.val < hoje) return; // lote vencido já tem aviso próprio
      const k = it.local + (porLote ? '|' + chaveLote_(p) : '');
      real[k] = arred_((real[k] || 0) + p.q);
    });
  });
  if (!ok || !total) return;
  const plano = planoSaida_(o.L, cod, total, o.ctl, ctx, mat['Família'], liberaVenc ? '' : hoje);
  if (!plano.partes.length) return;
  const ideal = {};
  plano.partes.forEach(function (p) { const k = p.loc + (porLote ? '|' + chaveLote_(p) : ''); ideal[k] = arred_((ideal[k] || 0) + p.q); });
  if (!Object.keys(real).some(function (k) { return real[k] > (ideal[k] || 0) + 1e-9; })) return;
  const sug = plano.partes.map(function (p) {
    return p.q + ' ' + mat['Unidade'] + ' de ' + p.loc + (porLote ? ' (' + (p.lote || 's/ lote') + (p.val ? ', val ' + dataBR_(p.val) : '') + (p.ent ? ', entrou ' + dataBR_(p.ent) : '') + ')' : (p.ent ? ' (entrou ' + dataBR_(p.ent) + ')' : ''));
  }).join(' + ');
  const msg = mat['Descrição'] + ': fora da ordem ' + o.ctl + ' (' + NOME_CTL[o.ctl] + '). Sugestão: ' + sug;
  if (modoForaOrdem_(ctx.cfg) === 'Bloquear') err(msg + '. Saída fora da ordem bloqueada (WMS → Estratégia).');
  else ctx.avisosLote.push({ g: g, msg: msg, pref: 'Aviso de saída fora da ordem aceito: ' });
}
/** sem saldo por lote: mantém os lotes da conferência de ordem em dia entre os lançamentos do mesmo envio */
function aplicarLotesSug_(ctx, g, sinal, transf, dt) {
  const hoje = dt ? fmtData_(dt) : '';
  (g.itens || []).forEach(function (it) {
    const q = num_(it.quantidade); if (!it.local || !(q > 0)) return;
    if (sinal > 0) { lotesAdd_(ctx.lotesSug, it.codigo, it.local, it.lote || '', dataTxt_(it.validade), dataTxt_(it.entradaLote) || hoje, q); return; }
    if (!(sinal < 0) && !transf) return;
    const r = lotesTirar_(ctx.lotesSug, it.codigo, it.local, q, null, { forcar: true });
    if (transf && it.localDestino) r.partes.forEach(function (p) { lotesAdd_(ctx.lotesSug, it.codigo, it.localDestino, p.lote, p.val, p.ent, p.q); });
  });
}
/** lotes: { código: { local: [ { lote, val, ent, q } ] } } */
function lotesAdd_(L, cod, loc, lote, val, ent, q) {
  const porLoc = L[cod] = L[cod] || {}, ls = porLoc[loc] = porLoc[loc] || [];
  const k = chaveLote_({ lote: lote, val: val, ent: ent });
  let l = ls.filter(function (x) { return chaveLote_(x) === k; })[0];
  if (!l) { l = { lote: lote || '', val: val || '', ent: ent || '', q: 0 }; ls.push(l); }
  l.q = arred_(l.q + q);
  return l;
}
/**
 * Tira q do endereço. filtro = { lote, val, ent } (só os campos preenchidos filtram); opcoes.pular(l) ignora lotes (ex.: vencidos).
 * Devolve { partes: [{ lote, val, ent, q }], falta }. Com forcar, o que faltar sai de um lote sem identificação (fica negativo).
 */
function lotesTirar_(L, cod, loc, q, filtro, opcoes) {
  const ls = ((L[cod] = L[cod] || {})[loc] = (L[cod][loc] || [])), f = filtro || {}, o = opcoes || {};
  const cand = ls.filter(function (l) {
    if (l.q <= 1e-9) return false;
    if (f.lote && String(l.lote).toUpperCase() !== String(f.lote).toUpperCase()) return false;
    if (f.val && l.val !== f.val) return false;
    if (f.ent && l.ent !== f.ent) return false;
    return !(o.pular && o.pular(l));
  }).sort(o.ordem || ordemLotes_);
  const partes = [];
  let resta = q;
  cand.forEach(function (l) {
    if (resta <= 1e-9) return;
    const t = arred_(Math.min(l.q, resta));
    l.q = arred_(l.q - t); resta = arred_(resta - t);
    partes.push({ lote: l.lote, val: l.val, ent: l.ent, q: t });
  });
  if (resta > 1e-9 && o.forcar) {
    const l = lotesAdd_(L, cod, loc, f.lote || '', f.val || '', f.ent || '', -resta);
    partes.push({ lote: l.lote, val: l.val, ent: l.ent, q: resta }); resta = 0;
  }
  return { partes: partes, falta: resta };
}
function filtroLoteMov_(m) {
  const ent = dataStr_(m['Entrada do lote']);
  return ent ? { lote: String(m['Lote'] || '').trim(), val: dataStr_(m['Validade']), ent: ent } : null;
}
function lotes_(movs, semBase) {
  const L = {};
  if (!semBase) saldoBase_().forEach(function (b) {
    const q = num_(b['Saldo']); if (!q) return;
    const loc = String(b['Local'] || '').trim().toUpperCase() || SEM_LOCAL;
    lotesAdd_(L, b['Código'], loc, String(b['Lote'] || '').trim(), dataStr_(b['Validade']), dataStr_(b['Entrada do lote']) || dataStr_(b['Data base']), q);
  });
  movs.forEach(function (m) {
    if (m['Status'] === 'Estornado') return;
    const tp = m['Tipo'], sinal = SINAL[tp] || 0, q = num_(m['Quantidade']), cod = m['Código'], loc = localMov_(m);
    if (!q || (!sinal && tp !== 'Transferência')) return;
    if (sinal > 0) { lotesAdd_(L, cod, loc, String(m['Lote'] || '').trim(), dataStr_(m['Validade']), dataStr_(m['Entrada do lote']) || dataStr_(m['Data']), q); return; }
    const r = lotesTirar_(L, cod, loc, q, filtroLoteMov_(m), { forcar: true });
    if (tp !== 'Transferência') return;
    const dest = String(m['Local destino'] || '').trim().toUpperCase() || SEM_LOCAL, t02 = codMov_(m) === 'T02';
    r.partes.forEach(function (p) {
      lotesAdd_(L, cod, dest, t02 ? String(m['Lote destino'] || '').trim() : p.lote, t02 ? dataStr_(m['Validade destino']) : p.val, p.ent, p.q);
    });
  });
  Object.keys(L).forEach(function (cod) { Object.keys(L[cod]).forEach(function (loc) { L[cod][loc] = L[cod][loc].filter(function (l) { return Math.abs(l.q) > 1e-9; }); }); });
  return L;
}

// ---------------------------------------------------------------------------
// Senhas e sessões
// ---------------------------------------------------------------------------
function hash_(senha, salt) {
  let h = salt + '|' + senha;
  for (let i = 0; i < 300; i++) {
    h = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h + salt, Utilities.Charset.UTF_8));
  }
  return h;
}

function usuarioPorLogin_(login) {
  login = String(login || '').trim().toLowerCase();
  return ler_(ABA.USUARIOS).filter(function (u) { return String(u['Usuário']).toLowerCase() === login; })[0] || null;
}

function publicoUsuario_(u) {
  return { usuario: u['Usuário'], nome: u['Nome'], email: u['E-mail'], perfil: u['Perfil'], ativo: sim_(u['Ativo']),
    trocarSenha: sim_(u['Trocar senha']), criadoEm: u['Criado em'], ultimoAcesso: u['Último acesso'] };
}

function atualizarCampoUsuario_(login, campos) {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.USUARIOS);
  const vals = sh.getDataRange().getValues();
  const cab = vals[0];
  const i = vals.findIndex(function (l, k) { return k > 0 && String(l[0]).toLowerCase() === String(login).toLowerCase(); });
  if (i < 1) erro_('Usuário não encontrado.');
  Object.keys(campos).forEach(function (c) { sh.getRange(i + 1, cab.indexOf(c) + 1).setValue(campos[c]); });
}

function login_(d) {
  const login = String(d.usuario || '').trim().toLowerCase();
  const cache = CacheService.getScriptCache();
  const falhas = Number(cache.get('falhas_' + login) || 0);
  if (falhas >= MAX_FALHAS) return { ok: false, erro: 'Muitas tentativas. Aguarde 15 minutos ou peça ao administrador para redefinir a senha.' };
  const u = usuarioPorLogin_(login);
  if (!u || !sim_(u['Ativo']) || hash_(String(d.senha || ''), u['Salt']) !== u['Hash']) {
    cache.put('falhas_' + login, String(falhas + 1), BLOQUEIO_SEG);
    return { ok: false, erro: 'Usuário ou senha incorretos.' };
  }
  cache.remove('falhas_' + login);
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  cache.put('sess_' + token, login, SESSAO_SEG);
  atualizarCampoUsuario_(login, { 'Último acesso': new Date() });
  return { ok: true, token: token, eu: perfilDe_(u) };
}

function perfilDe_(u) {
  const def = defPerfil_(String(u['Perfil']).trim());
  return { usuario: u['Usuário'], nome: u['Nome'], perfil: u['Perfil'], permissoes: def ? permsDaDef_(def) : [], modulos: def ? def.modulos : {}, trocarSenha: sim_(u['Trocar senha']) };
}

function sessao_(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache();
  const login = cache.get('sess_' + token);
  if (!login) return null;
  const u = usuarioPorLogin_(login);
  if (!u || !sim_(u['Ativo'])) { cache.remove('sess_' + token); return null; }
  cache.put('sess_' + token, login, SESSAO_SEG); // renova
  return perfilDe_(u);
}

// ---------------------------------------------------------------------------
// API — tudo passa por POST com o token da sessão
// ---------------------------------------------------------------------------
function doGet() {
  return json_({ ok: true, servico: 'Almoxarifado TPC', mensagem: 'API ativa. Use o site para acessar.' });
}

const ACOES = {
  dados: { perm: null, fn: dados_, leitura: true },
  fechamento: { perm: 'consultar', fn: fechamentoDetalhe_, leitura: true },
  fecharPeriodo: { perm: 'fechar', fn: fecharPeriodo_ },
  reabrirPeriodo: { perm: 'fechar', fn: reabrirPeriodo_ },
  arquivar: { perm: 'config', fn: arquivarMovimentos_ },
  abrirInventario: { perm: 'inventario', fn: abrirInventario_ },
  contarInventario: { perm: 'contar', fn: contarInventario_ },
  justificarInventario: { perm: 'inventario', fn: justificarInventario_ },
  decidirInventario: { perm: 'aprovarInventario', fn: decidirInventario_ },
  cancelarInventario: { perm: 'inventario', fn: cancelarInventario_ },
  salvarArea: { perm: 'locais', fn: salvarArea_ },
  gerarEnderecos: { perm: 'locais', fn: gerarEnderecos_ },
  // renomear endereço não existe (padrão WMS): crie o novo, transfira o saldo e exclua ou inative o antigo
  excluirLocais: { perm: 'locais', fn: excluirLocais_ },
  excluirArea: { perm: 'locais', fn: excluirArea_ },
  excluirAreaArm: { perm: 'armazenagem', fn: excluirAreaArm_ },
  excluirTipoPosicao: { perm: 'armazenagem', fn: excluirTipoPosicao_ },
  salvarLayout: { perm: 'armazenagem', fn: salvarLayout_ },
  excluirLayout: { perm: 'armazenagem', fn: excluirLayout_ },
  movimentar: { perm: null, fn: movimentar_ },
  importarLancamentos: { perm: 'importar', fn: importarLancamentos_ },
  estornar: { perm: 'estornar', fn: estornar_ },
  solicitar: { perm: null, fn: solicitar_ }, // solicitar, ou saida com as tarefas ligadas (conferido na função)
  atenderRequisicao: { perm: null, fn: atenderRequisicao_ }, // entregar: saida; deixar pronta: saida ou tarefas (conferido na função)
  entregarRequisicao: { perm: 'saida', fn: entregarRequisicao_ },
  enviarLavagem: { perm: 'higienizar', fn: enviarLavagem_ },
  receberLavagem: { perm: 'higienizar', fn: receberLavagem_ },
  tratarFalta: { perm: 'inventario', fn: tratarFalta_ },
  pegarTarefas: { perm: 'tarefas', fn: pegarTarefas_ },
  confirmarTarefas: { perm: 'tarefas', fn: confirmarTarefas_ },
  cancelarTarefas: { perm: 'cancelarTarefa', fn: cancelarTarefas_ },
  decidirSolicitacao: { perm: 'aprovar', fn: decidirSolicitacao_ },
  cancelarSolicitacao: { perm: null, fn: cancelarSolicitacao_ },
  atenderSolicitacao: { perm: 'saida', fn: atenderSolicitacao_ },
  salvarFerramenta: { fn: salvarFerramenta_ },
  registrarInspecao: { fn: registrarInspecao_ },
  salvarFrente: { perm: 'pessoas', fn: salvarFrente_ },
  salvarQuimico: { perm: 'quimicos', fn: salvarQuimico_ },
  salvarChecklistModelo: { perm: 'materiais', fn: salvarChecklistModelo_ },
  salvarTamanhoEtiqueta: { perm: 'config', fn: salvarTamanhoEtiqueta_ },
  situacaoFerramenta: { fn: situacaoFerramenta_ },
  salvarMaterial: { perm: 'materiais', fn: salvarMaterial_ },
  salvarLocal: { perm: 'locais', fn: salvarLocal_ },
  salvarTipoPosicao: { perm: 'armazenagem', fn: salvarTipoPosicao_ },
  salvarAreaArm: { perm: 'armazenagem', fn: salvarAreaArm_ },
  salvarConfigArmazenagem: { perm: 'armazenagem', fn: salvarConfigArmazenagem_ },
  salvarEstrategia: { perm: 'materiais', fn: salvarEstrategia_ },
  importarArmazenagem: { perm: null, fn: importarArmazenagem_ },
  salvarCA: { perm: 'materiais', fn: salvarCA_ },
  assinaturas: { perm: 'consultar', fn: assinaturas_, leitura: true },
  salvarPessoa: { perm: 'pessoas', fn: salvarPessoa_ },
  salvarDestino: { perm: 'destinos', fn: salvarCentroCusto_ },
  salvarCentroCusto: { perm: 'destinos', fn: salvarCentroCusto_ },
  salvarFamilia: { perm: 'familias', fn: salvarFamilia_ },
  exportarAba: { perm: 'config', fn: exportarAba_, leitura: true },
  salvarPerfil: { perm: 'usuarios', fn: salvarPerfil_ },
  excluirPerfil: { perm: 'usuarios', fn: excluirPerfil_ },
  salvarUsuario: { perm: 'usuarios', fn: salvarUsuario_ },
  redefinirSenha: { perm: 'usuarios', fn: redefinirSenha_ },
  salvarDestinatario: { perm: 'alertas', fn: salvarDestinatario_ },
  removerDestinatario: { perm: 'alertas', fn: removerDestinatario_ },
  salvarConfig: { perm: 'config', fn: salvarConfig_ },
  salvarVisoesPainel: { perm: 'config', fn: salvarVisoesPainel_ },
  trocarSenha: { perm: '', fn: trocarSenha_, livre: true },
  sair: { perm: '', fn: function (d, eu, token) { CacheService.getScriptCache().remove('sess_' + token); return { ok: true }; }, livre: true, leitura: true }
};

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, erro: 'Requisição inválida.' }); }

  if (req.acao === 'login') {
    try { return json_(login_(req.dados || {})); } catch (err) { return json_({ ok: false, erro: String(err.message || err) }); }
  }

  const eu = sessao_(req.token);
  if (!eu) return json_({ ok: false, erro: 'Sessão expirada. Entre novamente.', sessao: true });
  const acao = ACOES[req.acao];
  if (!acao) return json_({ ok: false, erro: 'Ação desconhecida: ' + req.acao });
  if (eu.trocarSenha && !acao.livre) return json_({ ok: false, erro: 'Troque sua senha provisória para continuar.', trocarSenha: true });
  const dados = req.dados || {};
  const perm = acao.perm; // movimentar: a permissão é conferida por código de movimento em validarGrupos_
  if (perm && eu.permissoes.indexOf(perm) < 0) return json_({ ok: false, erro: 'Seu perfil (' + eu.perfil + ') não tem permissão para esta ação.' });

  if (acao.leitura) {
    try { return json_(acao.fn(dados, eu, req.token)); } catch (err) { return json_({ ok: false, erro: String(err.message || err) }); }
  }
  const lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (err) { return json_({ ok: false, erro: 'Planilha ocupada. Tente de novo em alguns segundos.' }); }
  try {
    const r = acao.fn(dados, eu, req.token);
    // situação das divergências; o saldo que ficou livre atende o que falta nas requisições, na ordem da fila
    if (r && r.ok && PEND_ACOES.indexOf(req.acao) >= 0) {
      try { sincFaltas_(); } catch (errF) { console.error('Faltas: ' + errF); }
      try { const nP = reservarPendencias_(eu); if (nP.length) r.pendencias = nP; } catch (errP) { console.error('Reserva das pendências: ' + errP); }
    }
    if (['movimentar', 'importarLancamentos', 'estornar', 'enviarLavagem', 'receberLavagem', 'atenderSolicitacao', 'confirmarTarefas', 'atenderRequisicao', 'entregarRequisicao', 'cancelarSolicitacao', 'salvarFerramenta', 'situacaoFerramenta', 'decidirInventario', 'contarInventario', 'justificarInventario', 'arquivar', 'salvarMaterial', 'salvarLocal', 'renomearLocal'].indexOf(req.acao) >= 0) {
      atualizarAbaSaldo();
      try { verificarAlertas_(); } catch (errEmail) { console.error('Alerta por e-mail: ' + errEmail); }
    }
    return json_(r);
  } catch (err) {
    return json_({ ok: false, erro: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function dados_(d, eu) {
  const pode = function (p) { return eu.permissoes.indexOf(p) >= 0; };
  migrarLocalPadrao_();
  if (!pode('consultar') && !pode('contar')) erro_('Seu perfil (' + eu.perfil + ') não tem permissão para esta ação.');
  if (!pode('consultar')) {
    // Contador: só o necessário para a contagem cega (sem saldo, movimentações ou valores)
    const abertos = ler_(ABA.INV).filter(function (i) { return INV_ABERTO.indexOf(i['Status']) >= 0; });
    const ids = abertos.map(function (i) { return i['ID']; });
    return {
      ok: true, geradoEm: fmtData_(new Date(), true), eu: eu, config: config_(),
      perfis: [], catalogoPerfis: CATALOGO_PERFIS(),
      familias: ler_(ABA.FAMILIAS),
      materiais: ler_(ABA.MATERIAIS).map(function (m) { return { 'Código': m['Código'], 'Descrição': m['Descrição'], 'Família': m['Família'], 'Unidade': m['Unidade'], 'Ativo': m['Ativo'] }; }),
      locais: ler_(ABA.LOCAIS), areas: ler_(ABA.AREAS), tiposPosicao: ler_(ABA.TIPOS_POS), areasArm: ler_(ABA.AREAS_ARM), estrategias: [], pessoas: [], destinos: [], cas: [], movimentacoes: [],
      inventarios: abertos,
      inventarioItens: ler_(ABA.INV_ITENS).filter(function (i) { return ids.indexOf(i['Inventário']) >= 0; }).map(function (i) {
        return { 'Inventário': i['Inventário'], 'Código': i['Código'], 'Material': i['Material'], 'Local': i['Local'], 'Contagem 1': i['Contagem 1'], 'Contagem 2': i['Contagem 2'],
          'Recontar': i['Contagem 1'] !== '' && num_(i['Contagem 1']) !== num_(i['Saldo no sistema']) ? 'Sim' : '' };
      }),
      solicitacoes: [], ferramentas: [], fechamentos: [], usuarios: [], destinatarios: [],
      movimentos: []
    };
  }
  const tudo = {
    ok: true,
    geradoEm: fmtData_(new Date(), true),
    eu: eu,
    perfis: perfisPublico_(pode('ver:usuarios')), catalogoPerfis: CATALOGO_PERFIS(),
    config: config_(),
    familias: ler_(ABA.FAMILIAS),
    materiais: ler_(ABA.MATERIAIS),
    pessoas: ler_(ABA.PESSOAS),
    destinos: ler_(ABA.CC).map(function (c) { return { 'Código': c['Código'], 'Destino': c['Centro de custo'], 'Tipo': c['Tipo'], 'Ativo': c['Ativo'] }; }),
    ccHist: pode('destinos') ? ler_(ABA.CC_HIST) : [],
    areas: ler_(ABA.AREAS),
    tiposPosicao: ler_(ABA.TIPOS_POS),
    areasArm: ler_(ABA.AREAS_ARM),
    layouts: ler_(ABA.LAYOUTS),
    estrategias: ler_(ABA.ESTRAT),
    fechamentos: ler_(ABA.FECH),
    saldoBase: saldoBase_(),
    arquivamentos: ler_(ABA.ARQUIVOS),
    locais: ler_(ABA.LOCAIS),
    cas: ler_(ABA.CAS),
    movimentacoes: ler_(ABA.MOV),
    inventarios: ler_(ABA.INV),
    inventarioItens: ler_(ABA.INV_ITENS),
    usuarios: pode('ver:usuarios') ? ler_(ABA.USUARIOS).map(publicoUsuario_) : [],
    destinatarios: pode('ver:alertas') ? ler_(ABA.DEST_EMAIL) : [],
    solicitacoes: ['solicitar', 'aprovar', 'saida', 'tarefas'].some(pode) ? ler_(ABA.SOLIC) : [],
    faltas: ler_(ABA.FALTAS),
    // tarefas: as abertas e as fechadas nos últimos 60 dias (o saldo reservado é calculado no site a partir delas)
    tarefas: (function () { const lim = fmtData_(new Date(Date.now() - 60 * 864e5)); return ler_(ABA.TAREFAS).filter(function (t) { return TAREFA_ABERTA.indexOf(t['Status']) >= 0 || prontoDe_(t) > 0 || dataStr_(t['Confirmada em'] || t['Cancelada em'] || t['Criada em']) >= lim; }); })(),
    ferramentas: ler_(ABA.FERR),
    inspecoes: ler_(ABA.INSP),
    frentes: ler_(ABA.FRENTES),
    fds: ler_(ABA.FDS),
    fdsLinks: ler_(ABA.FDS_LINKS),
    checklistModelos: ler_(ABA.CHK_MOD),
    tamanhosEtiqueta: ler_(ABA.TAM_ETQ),
    checklistRespostas: ler_(ABA.CHK_RESP),
    movimentos: Object.keys(MOV).map(function (c) { return { codigo: c, nome: MOV[c][0], tipo: MOV[c][1], permissao: MOV[c][2], prefixo: MOV[c][3] }; })
  };
  if (!pode('verCustos')) ['materiais', 'movimentacoes', 'inventarios', 'inventarioItens', 'cas', 'fechamentos', 'saldoBase'].forEach(function (k) { tudo[k] = semCustos_(tudo[k]); });
  return tudo;
}

function mapaMateriais_() {
  const m = {};
  ler_(ABA.MATERIAIS).forEach(function (x) { m[x['Código']] = x; });
  return m;
}

function proximoNum_(lista, campo) {
  let max = 0;
  lista.forEach(function (l) {
    const n = parseInt(String(l[campo] || '').replace(/\D/g, ''), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  return max + 1;
}

// ---------------------------------------------------------------------------
// Movimentações
// ---------------------------------------------------------------------------
/** opcoes.ignorar: nº das tarefas cuja reserva não conta (as que estão sendo confirmadas) */
function contexto_(opcoes) {
  const movs = ler_(ABA.MOV);
  const est = estado_(movs);
  const saldo = {}, cm = {};
  Object.keys(est).forEach(function (k) { saldo[k] = JSON.parse(JSON.stringify(est[k].locais)); cm[k] = est[k].cm; });
  const locais = {};
  ler_(ABA.LOCAIS).forEach(function (l) { locais[String(l['Código']).trim().toUpperCase()] = { ativo: sim_(l['Ativo']), blEnt: sim_(l['Bloqueio de entrada']), blSai: sim_(l['Bloqueio de saída']), motivo: String(l['Motivo do bloqueio'] || '').trim() }; });
  locais[SEM_LOCAL] = { ativo: false };
  const cas = mapaCAs_();
  const mats = mapaMateriais_();
  Object.keys(mats).forEach(function (k) { cm[k] = custoUnit_(mats[k], est[k], cas); });
  const cfg = config_(), loteOn = loteLigado_(cfg);
  const ctx = { movs: movs, mats: mats, locais: locais, saldo: saldo, cm: cm, cas: cas, ccs: ler_(ABA.CC), fimFechado: fimFechado_(), invAbertos: invAbertos_(), retidas: faltasRetidas_(),
    cfg: cfg, loteOn: loteOn, lotes: loteOn ? lotes_(movs) : null, avisosLote: [], fixos: fixosDe_(),
    // sugestão de saída sem saldo por lote: lotes calculados só para conferir a ordem por endereço
    lotesSug: !loteOn && ordemAtiva_(cfg) ? lotes_(movs) : null };
  reservarTarefas_(ctx, (opcoes || {}).ignorar);
  return ctx;
}

/**
 * Valida uma lista de lançamentos (cada um no formato de movimentar_) contra o saldo POR LOCAL,
 * aplicando-os em sequência numa cópia do saldo. Resolve o local quando não informado:
 * entrada/devolução/ajuste+ → 1º endereço fixo da estratégia; saída/ajuste-/transferência → o único local com saldo
 * ou o endereço fixo. Devolve a lista de erros (vazia = pode gravar).
 */
/** unidades contadas por peça: não aceitam fração */
function fracaoInvalida_(un, q) { return ['UN', 'UND', 'PAR', 'PR', 'PC', 'PÇ', 'CJ', 'JG', 'KIT'].indexOf(String(un || '').trim().toUpperCase()) >= 0 && Math.abs(q - Math.round(q)) > 1e-9; }
/** NF já lançada (mesmo número e fornecedor) e devolução de EPI maior que o entregue: aviso, que o usuário confirma */
function avisosLancamento_(g, c, ctx, err) {
  const chave = function (v) { return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' '); };
  const avisar = function (msg) { (ctx.avisosLote = ctx.avisosLote || []).push({ g: g, msg: msg, pref: 'Aviso aceito: ' }); };
  if (c === 'E01' && chave(g.nf) && chave(g.fornecedor)) {
    const nf = function (v) { return chave(v).replace(/^0+(?=\d)/, ''); }, docs = {};
    ctx.movs.forEach(function (m) { if (m['Status'] !== 'Estornado' && codMov_(m) === 'E01' && nf(m['NF']) === nf(g.nf) && chave(m['Fornecedor']) === chave(g.fornecedor)) docs[m['Documento']] = dataStr_(m['Data']); });
    const ks = Object.keys(docs);
    if (ks.length) avisar('A NF ' + g.nf + ' de ' + g.fornecedor + ' já foi lançada: ' + ks.map(function (k) { return k + ' em ' + dataBR_(docs[k]); }).join(', '));
  }
  if (['E03', 'E04', 'D02'].indexOf(c) >= 0 && chave(g.pessoa) && !/^EV-/i.test(String(g.docOrigem || '').trim())) {
    const pede = {};
    (g.itens || []).forEach(function (it) { const m = ctx.mats[it.codigo]; if (m && ehEPI_(m['Família'])) { const k = voltaComo_(m) || it.codigo; pede[k] = (pede[k] || 0) + num_(it.quantidade); } });
    Object.keys(pede).forEach(function (cod) {
      const t = pendenteEPI_(ctx, g.pessoa, cod).q; if (pede[cod] <= t + 1e-9) return;
      const msg = g.pessoa + ' tem ' + t + ' ' + ctx.mats[cod]['Unidade'] + ' de ' + ctx.mats[cod]['Descrição'] + ' a devolver, e a devolução é de ' + arred_(pede[cod]);
      if (!g._daEntrega && !String(g.justificativa || '').trim()) err(msg + '. Corrija a quantidade ou preencha a justificativa.'); else avisar(msg);
    });
  }
}
// ---- ida e volta da lavagem: HIGIENIZACAO → LAVANDERIA (remessa LV) → endereço (boas) ou descarte (reprovadas)
function garantirLavanderia_(eu) {
  if (!areaDe_(LOCAL_LAVANDERIA)) anexar_(ABA.AREAS, [{ 'Área': LOCAL_LAVANDERIA, 'Descrição': 'EPIs enviados para lavagem', 'Tipo': 'Higienização', 'Ativo': 'Sim', 'Estrutura': '' }]);
  if (!linhaDe_(ABA.LOCAIS, LOCAL_LAVANDERIA)) anexar_(ABA.LOCAIS, [{ 'Código': LOCAL_LAVANDERIA, 'Descrição': 'EPIs enviados para lavagem', 'Área': LOCAL_LAVANDERIA, 'Ativo': 'Sim', 'Cadastrado em': new Date(), 'Cadastrado por': eu ? eu.nome : '', 'Tipo': 'Higienização' }]);
}
/** grava os grupos da lavagem juntos (ou nenhum); quem higieniza não precisa das permissões de transferir e descartar */
function gravarLavagem_(grupos, d, eu, ctx) {
  const euL = Object.assign({}, eu, { permissoes: eu.permissoes.concat(['transferir', 'descartar']) });
  grupos.forEach(function (g) { g._lavagem = true; g.data = fmtData_(new Date()); });
  const erros = validarGrupos_(grupos, euL, ctx);
  if (erros.length) erro_(erros[0]);
  const az = armzChecar_(grupos, ctx);
  if (az.erros.length) erro_(az.erros.join(' | '));
  const avisos = az.avisos.concat(avisosLote_(ctx, d.confirmarArmz));
  if (avisos.length && !d.confirmarArmz) return { ok: false, avisosArmz: avisos, erro: 'Avisos de armazenagem: confirme para lançar.' };
  const ids = gravarGrupos_(grupos, eu, ctx);
  return { ok: true, documento: ids.documentos[0], documentos: ids.documentos, semMedida: az.semMedida };
}
/** dados: { observacao, itens: [{ codigo, quantidade }] } */
function enviarLavagem_(d, eu) {
  const itens = (d.itens || []).filter(function (i) { return num_(i.quantidade) !== 0; });
  if (!itens.length) erro_('Informe a quantidade a enviar.');
  const mats = mapaMateriais_();
  itens.forEach(function (i) { const m = mats[i.codigo]; if (!m || voltaComo_(m) !== i.codigo) erro_((i.codigo || 'Material') + ' não está no código de higienizado: marque o item no cadastro ou acerte o saldo antes de enviar.'); });
  garantirLavanderia_(eu);
  const ctx = contexto_(); ctx.docs = proximosDocs_(ctx.movs);
  return gravarLavagem_([{ mov: 'T01', documento: ctx.docs.novo('LV'), justificativa: 'Envio para lavagem', observacao: String(d.observacao || '').trim().slice(0, 300),
    itens: itens.map(function (i) { return { codigo: i.codigo, quantidade: num_(i.quantidade), local: LOCAL_HIGIENIZACAO, localDestino: LOCAL_LAVANDERIA }; }) }], d, eu, ctx);
}
/** dados: { observacao, itens: [{ codigo, boas, reprovadas, local }] }. O que não voltou continua em LAVANDERIA. */
function receberLavagem_(d, eu) {
  const boas = [], rep = [];
  (d.itens || []).forEach(function (i) {
    const b = num_(i.boas), r = num_(i.reprovadas), dest = String(i.local || '').trim().toUpperCase();
    if (b < 0 || r < 0) erro_('Quantidade inválida para ' + i.codigo + '.');
    if (b > 0) {
      if (!dest) erro_('Informe onde guardar ' + i.codigo + '.');
      if (LOCAIS_FORA_SAIDA[dest]) erro_('Guarde ' + i.codigo + ' num endereço de estoque, não em ' + dest + '.');
      boas.push({ codigo: i.codigo, quantidade: b, local: LOCAL_LAVANDERIA, localDestino: dest });
    }
    if (r > 0) rep.push({ codigo: i.codigo, quantidade: r, local: LOCAL_LAVANDERIA });
  });
  if (!boas.length && !rep.length) erro_('Informe quantas peças voltaram.');
  const obs = String(d.observacao || '').trim().slice(0, 300), grupos = [];
  if (boas.length) grupos.push({ mov: 'T01', justificativa: 'Volta da lavagem', observacao: obs, itens: boas });
  if (rep.length) grupos.push({ mov: 'D01', justificativa: 'Reprovado na volta da lavagem', observacao: obs, itens: rep });
  const r = gravarLavagem_(grupos, d, eu, contexto_());
  if (r.ok) { r.docBoas = boas.length ? r.documentos[0] : ''; r.docReprovadas = rep.length ? r.documentos[r.documentos.length - 1] : ''; }
  return r;
}
// ---- EPI higienizável: o usado volta com o código próprio de higienizado ("Volta como"), nunca no código do novo
/** código com que o usado volta (ele mesmo, se não houver outro); '' = não é higienizável */
function voltaComo_(mat) { return mat && sim_(mat['Higienizável']) ? (String(mat['Volta como'] || '').trim().toUpperCase() || String(mat['Código'])) : ''; }
/** tipo do EPI higienizável = família do código de higienizado: marcas e tamanhos diferentes se trocam entre si (ex.: vaqueta Valcan por higienizada Frassini) */
function tipoHig_(ctx, cod) { const v = voltaComo_(ctx.mats[cod]); return v && ctx.mats[v] ? String(ctx.mats[v]['Família']) : v; }
/** EPI que a pessoa tem em mãos: { q, cods: { código: q } }. Tudo do mesmo tipo (novo e higienizado) conta junto; o que foi perdido (motivo Perda) sai da conta. */
function pendenteEPI_(ctx, pessoa, cod) {
  const chave = function (x) { return String(x == null ? '' : x).trim().toLowerCase().replace(/\s+/g, ' '); };
  const p = chave(pessoa), v = tipoHig_(ctx, cod), r = { q: 0, cods: {} }, comDev = {};
  const tira = function (c, q) { // primeiro do próprio código, depois do que volta com o mesmo código, por fim do resto do tipo
    const vc = voltaComo_(ctx.mats[c]), ks = Object.keys(r.cods), mesmo = function (k) { return voltaComo_(ctx.mats[k]) === vc; };
    [c].concat(ks.filter(mesmo), ks.filter(function (k) { return !mesmo(k); })).forEach(function (k) { const x = Math.min(r.cods[k] || 0, q); if (x > 0) { r.cods[k] = arred_(r.cods[k] - x); q = arred_(q - x); } });
  };
  const ms = ctx.movs.filter(function (m) { return m['Status'] !== 'Estornado' && chave(m['Entregue a / Devolvido por']) === p && (m['Código'] === cod || (v && tipoHig_(ctx, m['Código']) === v)); });
  ms.forEach(function (m) { if (m['Doc. origem']) comDev[m['Doc. origem']] = true; });
  const ordem = function (m) { return dataStr_(m['Data']) + '|' + String(m['ID']); };
  ms.sort(function (a, b) { return ordem(a) < ordem(b) ? -1 : 1; }).forEach(function (m) {
    const k = codMov_(m), q = num_(m['Quantidade']), c = m['Código'];
    if (['S01', 'S02', 'H01'].indexOf(k) >= 0) {
      if (v && k === 'S02' && m['Motivo'] === 'Perda' && !comDev[m['Documento']]) tira(c, q);
      r.cods[c] = arred_((r.cods[c] || 0) + q);
    } else if (['E03', 'E04', 'D02'].indexOf(k) >= 0) tira(c, q);
  });
  Object.keys(r.cods).forEach(function (k) { r.q = arred_(r.q + r.cods[k]); });
  return r;
}
/** devolução do anterior informada na entrega (S02): vira E04 (higienizar) e/ou D02 (descartar), gravados junto e ligados ao nº da entrega */
function devolucoesDaEntrega_(d, ctx) {
  const por = {};
  (d.devolucoes || []).forEach(function (x) {
    const cod = String(x.codigo || '').trim().toUpperCase(), mat = ctx.mats[cod], v = voltaComo_(mat), desc = x.destino === 'descartar', q = num_(x.quantidade);
    if (!v) erro_('Devolução do anterior: ' + (cod || 'material') + ' não é higienizável.');
    if (['higienizar', 'descartar'].indexOf(x.destino) < 0) erro_('Devolução do anterior: escolha higienizar ou descartar.');
    if (!(d.itens || []).some(function (it) { return tipoHig_(ctx, it.codigo) === tipoHig_(ctx, cod); })) erro_('Devolução do anterior: ' + cod + ' não corresponde ao material entregue.');
    if (!(q > 0)) erro_('Informe a quantidade devolvida de ' + mat['Descrição'] + '.');
    const m = desc ? 'D02' : 'E04', cods = pendenteEPI_(ctx, d.pessoa, cod).cods;
    const tem = Object.keys(cods).sort(function (a, b) { return cods[b] - cods[a]; })[0];
    const g = por[m] = por[m] || { mov: m, data: d.data, pessoa: d.pessoa, docOrigem: d.documento, _daEntrega: true, observacao: 'Devolvido na entrega ' + d.documento, itens: [] };
    g.itens.push({ codigo: desc ? (!(cods[cod] > 0) && cods[tem] > 0 ? tem : cod) : v, quantidade: q });
  });
  return Object.keys(por).map(function (k) { return por[k]; });
}
function validarGrupos_(grupos, eu, ctx) {
  const erros = [];
  const fimHoje = new Date(); fimHoje.setHours(23, 59, 59, 999);
  grupos.forEach(function (g) {
    const c = resolverMov_(g, ctx);
    const rot = g._daEntrega ? 'Devolução do anterior: ' : grupos.filter(function (x) { return !x._daEntrega; }).length > 1 ? (g.requisicao || 'sem ficha') + ' (' + (c || g.tipo) + '): ' : '';
    const err = function (m) { erros.push(rot + m); };
    if (!c) { err('Código de movimento inválido.'); return; }
    if (['F01', 'F02', 'F03'].indexOf(c) >= 0) {
      (g.itens || []).forEach(function (it) { const m = ctx.mats[it.codigo]; if (m && eu && eu.permissoes && eu.permissoes.indexOf(permEmprestimo_(m['Família'])) < 0) err('Seu perfil não lança ' + c + ' de ' + tipoFamilia_(m['Família']).toLowerCase() + ' (' + it.codigo + ').'); });
    } else if (c === 'E04') {
      if (eu && eu.permissoes && eu.permissoes.indexOf('higienizar') < 0 && eu.permissoes.indexOf('devolucao') < 0) err('Seu perfil não lança E04 (' + MOV[c][0] + ').');
    } else if (eu && eu.permissoes && eu.permissoes.indexOf(MOV[c][2]) < 0) err('Seu perfil não lança ' + c + ' (' + MOV[c][0] + ').');
    if (c === 'X01') { err('O estorno é feito pela consulta de movimentações.'); return; }
    if ((c === 'A01' || c === 'A02') && !g.inventario) { err('Ajuste de estoque só pelo inventário, com aprovação (WMS → Inventário).'); return; }
    const dt = parseData_(g.data);
    const mats = function () { return (g.itens || []).map(function (it) { return ctx.mats[it.codigo]; }).filter(Boolean); };
    if (c === 'E01' && (!String(g.nf || '').trim() || !String(g.fornecedor || '').trim())) err('Entrada por NF (E01) exige o número da nota fiscal e o fornecedor.');
    if (c === 'S02' && String(g.pessoa || '').trim()) {
      if (!ctx.pessoasAt) { ctx.pessoasAt = {}; ler_(ABA.PESSOAS).forEach(function (x) { ctx.pessoasAt[String(x['Nome']).trim().toLowerCase()] = sim_(x['Ativo']); }); }
      const at = ctx.pessoasAt[String(g.pessoa).trim().toLowerCase()];
      if (at === undefined) err('Pessoa não cadastrada: ' + g.pessoa + ' (Cadastros → Pessoas).'); else if (!at) err('Pessoa inativa: ' + g.pessoa + '.');
    }
    if (c === 'S01' && mats().some(function (m) { return ehEntregaEPI_(m['Família']); })) err('EPI e acessório de EPI se entregam pela tela Entrega de EPI (S02), com assinatura.');
    if ((c === 'S02' || c === 'S03') && mats().some(function (m) { return !ehEntregaEPI_(m['Família']); })) err(c + ' aceita somente materiais de famílias de EPI ou acessório de EPI.');
    if (c === 'E04' && mats().some(function (m) { return !ehEPI_(m['Família']); })) err(c + ' aceita somente materiais de famílias de EPI.');
    // S03: convidado/visitante, sem cadastro em Pessoas; vai para o centro de custo de visitantes e não entra na ficha nem na durabilidade
    if (c === 'S03') {
      g.pessoa = String(g.pessoa || '').trim().toUpperCase();
      const emp = String(g.empresa || '').trim().toUpperCase();
      if (!g.pessoa) err('Informe o nome do convidado.');
      if (!emp) err('Informe a empresa do convidado.');
      if (!String(g.destino || '').trim()) err('Informe o centro de custo (ex.: Visitantes / convidados).');
      g.motivo = 'Convidado';
      if (emp && String(g.observacao || '').indexOf('Empresa: ') !== 0) g.observacao = 'Empresa: ' + emp + (String(g.observacao || '').trim() ? ' | ' + String(g.observacao).trim() : '');
    }
    if (c === 'E04') (g.itens || []).forEach(function (it) { it.local = LOCAL_HIGIENIZACAO; });
    // devolução de EPI entregue a convidado (S03): referência ao documento EV, sem cadastro em Pessoas
    if ((c === 'E03' || c === 'E04') && /^EV-/i.test(String(g.docOrigem || '').trim())) {
      const doc = String(g.docOrigem).trim().toUpperCase(); g.docOrigem = doc;
      const ent = ctx.movs.filter(function (m) { return m['Status'] !== 'Estornado' && String(m['Documento']).trim() === doc && codMov_(m) === 'S03'; });
      if (!ent.length) err('Entrega a convidado não encontrada: ' + doc + '.');
      else {
        g.pessoa = String(ent[0]['Entregue a / Devolvido por'] || '').trim();
        const emp = String(ent[0]['Observação'] || '').match(/^Empresa: ([^|]+)/);
        const marca = 'Devolução de convidado' + (emp ? ' (' + emp[1].trim() + ')' : '');
        if (String(g.observacao || '').indexOf('Devolução de convidado') !== 0) g.observacao = marca + (String(g.observacao || '').trim() ? ' | ' + String(g.observacao).trim() : '');
        const aberto = {}, noEV = function (cod) { return cod in aberto ? cod : Object.keys(aberto).filter(function (k) { return voltaComo_(ctx.mats[k]) === cod; })[0] || cod; };
        ent.forEach(function (m) { aberto[m['Código']] = arred_((aberto[m['Código']] || 0) + num_(m['Quantidade'])); });
        ctx.movs.forEach(function (m) { if (m['Status'] !== 'Estornado' && String(m['Doc. origem'] || '').trim() === doc && ['E03', 'E04'].indexOf(codMov_(m)) >= 0) { const k = noEV(m['Código']); aberto[k] = arred_((aberto[k] || 0) - num_(m['Quantidade'])); } });
        (g.itens || []).forEach(function (it) {
          if (!(noEV(it.codigo) in aberto)) err(it.codigo + ' não foi entregue ao convidado no ' + doc + '.');
          else if (num_(it.quantidade) > aberto[noEV(it.codigo)] + 1e-9) err('Quantidade maior que a pendente do convidado em ' + it.codigo + ' (' + Math.max(aberto[noEV(it.codigo)], 0) + ').');
          else aberto[noEV(it.codigo)] = arred_(aberto[noEV(it.codigo)] - num_(it.quantidade));
        });
      }
    }
    // o usado entra na higienização já com o código de higienizado
    if (c === 'E04') (g.itens || []).forEach(function (it) { const v = voltaComo_(ctx.mats[it.codigo]); if (v && ctx.mats[v]) it.codigo = v; });
    if (['F01', 'F02', 'F03'].indexOf(c) >= 0 && mats().some(function (m) { return !ehFerramenta_(m['Família']); })) err('Empréstimo é só para materiais de famílias do tipo Ferramenta, EPC ou Equipamento de apoio (Cadastros → Famílias).');
    // ferramentas com patrimônio: cada item é uma unidade (quantidade 1)
    if (!ctx.unid) ctx.unid = unidades_(ctx.movs);
    const comPatr = {}; Object.keys(ctx.unid).forEach(function (p) { comPatr[ctx.unid[p].codigo] = true; });
    if (['F01', 'F02', 'F03', 'D01', 'T01', 'S01'].indexOf(c) >= 0) (g.itens || []).forEach(function (it) {
      const pat = String(it.patrimonio || '').trim().toUpperCase();
      it.patrimonio = pat;
      if (!pat) {
        // recém-recebido: a unidade ainda não tem patrimônio, só vai do RECEBIMENTO para o endereço
        if (c === 'T01' && String(it.local || '').trim().toUpperCase() === LOCAL_RECEBIMENTO) return;
        if (comPatr[it.codigo] && c !== 'S01') err(it.codigo + ' é controlado por patrimônio: informe a unidade (ex.: ' + it.codigo + '-01).');
        else if (comPatr[it.codigo]) err(it.codigo + ' é ferramenta com patrimônio: use o empréstimo (F01), não a requisição.');
        else if (['F01', 'F02', 'F03'].indexOf(c) >= 0) err('Cadastre as unidades (patrimônio) de ' + it.codigo + ' em Cadastros → Ferramentas antes de emprestar.');
        return;
      }
      const u = ctx.unid[pat];
      if (!u) { err('Patrimônio não cadastrado: ' + pat); return; }
      if (it.codigo && it.codigo !== u.codigo) { err(pat + ' não pertence ao material ' + it.codigo + '.'); return; }
      it.codigo = u.codigo;
      if (num_(it.quantidade || 1) !== 1) err('Cada patrimônio é uma unidade: quantidade 1 (' + pat + ').');
      it.quantidade = 1;
      if (u.situacao === 'Baixada') err(pat + ' está baixada.');
      if (c === 'F01' || c === 'D01' || c === 'T01') {
        if (u.emprestimo) err(pat + ' está emprestada (' + u.emprestimo.doc + ' com ' + u.emprestimo.pessoa + ').');
        if (c === 'F01' && u.situacao === 'Em manutenção') err(pat + ' está em manutenção. Libere a unidade antes de emprestar.');
        if (c === 'F01') {
          const mt = ctx.mats[u.codigo] || {}, per = num_(mt['Periodicidade (dias)']);
          if (per > 0 && String(mt['Controle periódico'] || '') && String(mt['Controle periódico']) !== 'Não tem') {
            const px = parseData_(u.proxima), dEmp = parseData_(g.data);
            if (!px) err(pat + ': registre a ' + String(mt['Controle periódico']).toLowerCase() + ' antes de emprestar (nenhuma registrada).');
            else if (dEmp && px < dEmp) err(pat + ': ' + String(mt['Controle periódico']).toLowerCase() + ' vencida em ' + Utilities.formatDate(px, tz_(), 'dd/MM/yyyy') + '. Registre a inspeção antes de emprestar.');
          }
        }
        if (!String(it.local || '').trim()) it.local = u.local;
      }
    });
    if (c === 'F01') {
      if (!String(g.pessoa || '').trim()) err(g.frente ? 'Informe o responsável da equipe (quem assina).' : 'Informe quem retirou a ferramenta.');
      if (g.frente) {
        const fr = ler_(ABA.FRENTES).filter(function (f) { return String(f['Frente']).trim().toLowerCase() === String(g.frente).trim().toLowerCase(); })[0];
        if (!fr) err('Equipe / frente não cadastrada: ' + g.frente + '.'); else if (!sim_(fr['Ativo'])) err('Equipe / frente inativa: ' + g.frente + '.'); else g.frente = String(fr['Frente']).trim();
        garantirColunas_(ABA.MOV);
      }
      // bloqueio por atraso: a pessoa com devolução vencida não retira outra ferramenta
      if (sim_(config_()['Bloquear empréstimo com atraso'] == null ? 'Sim' : config_()['Bloquear empréstimo com atraso']) && dt) {
        const hojeTxt = Utilities.formatDate(dt, tz_(), 'yyyy-MM-dd');
        const ab = emprestimos_(ctx.movs);
        const atras = Object.keys(ab).map(function (k) { return ab[k]; }).filter(function (e) {
          return e.q > 1e-9 && e.prevista && String(e.prevista) < hojeTxt && String(e.pessoa).trim().toLowerCase() === String(g.pessoa).trim().toLowerCase();
        });
        if (atras.length) {
          const lista = atras.map(function (e) { return (e.patrimonio || e.codigo) + ' (' + e.doc + ', previsto ' + String(e.prevista).split('-').reverse().join('/') + ')'; }).join(', ');
          if (!g.liberarAtraso) err(g.pessoa + ' tem ferramenta com devolução atrasada: ' + lista + '. Devolva antes ou peça a liberação do administrador.');
          else if (eu && eu.permissoes && eu.permissoes.indexOf('liberarAtraso') < 0) err('Só o administrador libera empréstimo para quem está com atraso.');
          else if (!String(g.justificativaLiberacao || '').trim()) err('Informe a justificativa da liberação.');
          else g.observacao = (g.observacao ? g.observacao + ' | ' : '') + 'Liberado com atraso (' + lista + ') por ' + (eu ? eu.nome : '') + ': ' + g.justificativaLiberacao;
        }
      }
      const prev = parseData_(g.prevista);
      if (!prev) err('Informe a data prevista de devolução.'); else if (dt && prev < parseData_(g.data)) err('A devolução prevista não pode ser antes da data do empréstimo.');
      if (sim_(config_()['Assinatura no empréstimo de ferramentas']) && !g.assinatura && !String(g.aceite || '').trim()) err('O empréstimo exige a assinatura do termo de responsabilidade.');
      if (g.assinatura && (String(g.assinatura).indexOf('data:image/png;base64,') !== 0 || String(g.assinatura).length > 48000)) err('Assinatura inválida. Peça para assinar de novo.');
    }
    if (c === 'F02' || c === 'F03') {
      if (!ctx.empr) ctx.empr = emprestimos_(ctx.movs);
      const doc = String(g.docOrigem || '').trim().toUpperCase();
      g.docOrigem = doc;
      if (!doc) err('Informe o documento do empréstimo (EM-…).');
      if (c === 'F03' && !String(g.justificativa || '').trim()) err('A baixa (F03) exige o motivo (perda, extravio, quebra…).');
      (g.itens || []).forEach(function (it) {
        const k = doc + '|' + it.codigo + '|' + String(it.patrimonio || ''), ab = ctx.empr[k];
        if (!ab || ab.q <= 1e-9) { err('Não há empréstimo em aberto de ' + (it.patrimonio || it.codigo) + ' no documento ' + doc + '.'); return; }
        if (num_(it.quantidade) > ab.q + 1e-9) err('Quantidade maior que a emprestada em aberto (' + ab.q + ') de ' + it.codigo + ' no ' + doc + '.');
        else ab.q = arred_(ab.q - num_(it.quantidade));
        if (!g.pessoa) g.pessoa = ab.pessoa;
        if (c === 'F02' && !String(it.local || '').trim()) it.local = ab.local;
      });
    }
    if (c === 'F01' || c === 'F02') validarChecklists_(g, c, ctx, err);
    if (!dt) err('Informe a data da movimentação.'); else if (dt > fimHoje) err('A data não pode ser futura.');
    else if (ctx.fimFechado && fmtData_(dt) <= ctx.fimFechado) err('Período fechado até ' + dataBR_(ctx.fimFechado) + '. Lance com data posterior ou peça ao administrador para reabrir o período.');
    const temEPI = (g.itens || []).some(function (it) { const m = ctx.mats[it.codigo]; return m && ehEntregaEPI_(m['Família']); });
    const soEPI = (g.itens || []).length && (g.itens || []).every(function (it) { const m = ctx.mats[it.codigo]; return m && ehEntregaEPI_(m['Família']); });
    if (soEPI && c !== 'S03' && (g.tipo === 'Saída' || g.tipo === 'Entrega histórica') && !String(g.destino || '').trim()) g.destino = DESTINO_EPI;
    // E04 abate do mesmo centro de custo da entrega: o da entrega EV (convidado) ou o de uso individual
    if (c === 'E04' && !String(g.destino || '').trim()) {
      const ev = String(g.docOrigem || '').trim(), sv = ev ? ctx.movs.filter(function (m) { return m['Status'] !== 'Estornado' && String(m['Documento']).trim() === ev && codMov_(m) === 'S03'; })[0] : null;
      const ccDev = resolverCC_((sv && (sv['Centro de custo'] || sv['Destino'])) || DESTINO_EPI, ctx.ccs);
      if (ccDev) g.destino = ccDev['Código'];
    }
    if ((g.tipo === 'Saída' || g.tipo === 'Entrega histórica') && !String(g.pessoa || '').trim()) err('Informe para quem o material foi entregue.');
    if (g.tipo === 'Saída' && !String(g.destino || '').trim()) err('Informe o centro de custo.');
    if (String(g.destino || '').trim()) {
      const cc = resolverCC_(g.destino, ctx.ccs);
      if (!cc) err('Centro de custo não cadastrado: ' + g.destino);
      else {
        if (!sim_(cc['Ativo']) && g.tipo !== 'Entrega histórica' && c !== 'E04') err('Centro de custo inativo: ' + cc['Código'] + ' · ' + cc['Centro de custo']);
        g.destino = cc['Centro de custo']; g.cc = cc['Código'];
      }
    }
    if ((g.tipo === 'Devolução' || g.tipo === 'Devolução p/ descarte') && !String(g.pessoa || '').trim()) err('Informe quem devolveu o material.');
    avisosLancamento_(g, c, ctx, err);
    if (g.tipo === 'Descarte' && !String(g.justificativa || '').trim()) err('Descarte exige o motivo (sucata, vencido, avariado...).');
    if (g.tipo === 'Saída' && temEPI) {
      if (c !== 'S03' && MOTIVOS_EPI.indexOf(g.motivo) < 0) err('Informe o motivo da entrega do EPI.');
      // aceite: assinatura na tela (site) ou referência à ficha física (importação de fichas)
      if (exigeAssinaturaEPI_() && !g.assinatura && !g._assinaNaTarefa && !String(g.aceite || '').trim()) err('Entrega de EPI exige a assinatura ' + (c === 'S03' ? 'do convidado.' : 'do funcionário.'));
      if (g.assinatura && (String(g.assinatura).indexOf('data:image/png;base64,') !== 0 || String(g.assinatura).length > 48000)) err('Assinatura inválida. Peça para assinar de novo.');
    }
    if (g.tipo.indexOf('Ajuste') === 0 && !String(g.justificativa || '').trim()) err('Ajuste exige justificativa.');
    if (!(g.itens || []).length) err('Inclua pelo menos um item.');
    const sinal = SINAL[g.tipo];
    const transf = g.tipo === 'Transferência';
    // sugestão de saída: foto dos lotes antes deste lançamento, para conferir a ordem depois
    const chkOrd = ordemAtiva_(ctx.cfg) && g.tipo === 'Saída' && !g.inventario && !g._prontos ? {} : null;
    if (chkOrd) (g.itens || []).forEach(function (it) {
      const m = ctx.mats[it.codigo], ctl = m ? ctlSaida_(m, ctx.cfg) : '', base = ctx.loteOn ? ctx.lotes : ctx.lotesSug;
      if (ctl && base && !chkOrd[it.codigo]) chkOrd[it.codigo] = { ctl: ctl, L: JSON.parse(JSON.stringify(base[it.codigo] || {})) };
    });
    (g.itens || []).forEach(function (it) {
      const mat = ctx.mats[it.codigo];
      if (!mat) { err('Material não encontrado: ' + it.codigo); return; }
      const nome = mat['Descrição'];
      if (!sim_(mat['Ativo']) && g.tipo !== 'Ajuste -' && !transf) err('Material inativo: ' + it.codigo);
      const q = num_(it.quantidade);
      if (!(q > 0)) { err('Quantidade inválida para ' + it.codigo); return; }
      if (!g.inventario && fracaoInvalida_(mat['Unidade'], q)) { err('Quantidade de ' + nome + ' precisa ser inteira (' + mat['Unidade'] + ').'); return; }
      if (g.tipo === 'Entrada' && num_(it.valorUnitario) < 0) err('Valor unitário de ' + nome + ' não pode ser negativo.');
      if (g.tipo === 'Entrada' && sim_(mat['Controla validade']) && !parseData_(it.validade)) err('Informe a validade de ' + nome + ' (material controla validade).');
      it.lote = String(it.lote || '').trim().toUpperCase();
      if (g.tipo === 'Entrada' && ctx.loteOn && sim_(mat['Controla validade']) && sim_(ctx.cfg['Armazenagem: lote obrigatório na entrada']) && !it.lote) err('Informe o lote de ' + nome + ' (material controla validade).');
      if (ehEPI_(mat['Família']) && ['Entrada', 'Saída', 'Entrega histórica'].indexOf(g.tipo) >= 0) {
        const caMat = String(mat['CA padrão'] || '').trim();
        it.ca = String(it.ca || caMat || '').trim();
        if (!it.ca) { /* EPI sem CA padrão no cadastro (ex.: luva usada higienizada): segue sem CA */ }
        else if (caMat && it.ca !== caMat) err(nome + ' é do CA ' + caMat + ' (não ' + it.ca + '). Cada CA / fabricante é um material próprio: cadastre outro código para o CA ' + it.ca + '.');
        else if (!ctx.cas[it.ca]) err('CA ' + it.ca + ' não cadastrado (Cadastros → CAs).');
        else if (g.tipo !== 'Entrega histórica') {
          const c = ctx.cas[it.ca];
          if (!sim_(c['Ativo'])) err('CA ' + it.ca + ' está inativo.');
          const val = parseData_(c['Validade do CA']);
          if (val && dt && val < dt) err('CA ' + it.ca + ' vencido em ' + Utilities.formatDate(val, tz_(), 'dd/MM/yyyy') + '. Não é permitido entregar EPI com CA vencido.');
        }
      }
      // produto químico: a entrada diz de qual fornecedor / fabricante é a FDS; sem FDS cadastrada não entra nem sai
      if (sim_(mat['Produto químico'])) {
        if (!ctx.fdsAtivas) { ctx.fdsAtivas = {}; ler_(ABA.FDS).forEach(function (f) { if (sim_(f['Ativo'])) (ctx.fdsAtivas[f['Código']] = ctx.fdsAtivas[f['Código']] || []).push(String(f['Fornecedor']).trim()); }); }
        const fa = ctx.fdsAtivas[it.codigo] || [], obrig = sim_(mat['FDS obrigatória']);
        if (c === 'E01' || c === 'E02') {
          const f = String(it.fds || '').trim();
          if (f) { const ok = fa.filter(function (x) { return x.toLowerCase() === f.toLowerCase(); })[0]; if (!ok) err(nome + ': não há FDS ativa de ' + f + ' (Segurança → Químicos e FDS).'); else it.fds = ok; }
          else if (obrig) err(nome + ' é produto químico com FDS obrigatória: informe de qual fornecedor / fabricante é a FDS' + (fa.length ? ' (' + fa.join(', ') + ').' : '. Nenhuma FDS cadastrada: cadastre em Segurança → Químicos e FDS.'));
        }
        if (c === 'S01' && obrig && !fa.length) err(nome + ' é produto químico sem FDS cadastrada: cadastre a FDS (Segurança → Químicos e FDS) antes da saída.');
      }
      if (['Entrega histórica', 'Devolução p/ descarte', 'Baixa de empréstimo'].indexOf(g.tipo) >= 0) { it.local = String(it.local || '').trim().toUpperCase(); return; }
      const sl = ctx.saldo[it.codigo] = ctx.saldo[it.codigo] || {};
      const padrao = (ctx.fixos[it.codigo] || [])[0] || '';
      let local = String(it.local || '').trim().toUpperCase();
      if (!local) {
        if (sinal > 0) local = padrao;
        else {
          const com = Object.keys(sl).filter(function (k) { return sl[k] > 1e-9; });
          local = com.length === 1 ? com[0] : ((sl[padrao] || 0) > 1e-9 ? padrao : '');
        }
      }
      if (!local) { err('Informe o local de ' + nome + '.'); return; }
      if (!ctx.locais[local]) { err('Local não cadastrado: ' + local); return; }
      if (sinal > 0 && !ctx.locais[local].ativo) err('Local inativo: ' + local);
      it.local = local;
      // SEM_ESTRATEGIA e TRANSITORIO são locais de sistema: o saldo só sai por transferência (endereçamento)
      if (!g.inventario && (local === LOCAL_SEM_ESTRATEGIA || local === LOCAL_TRANSITORIO || local === LOCAL_RECEBIMENTO) && (g.tipo === 'Saída' || g.tipo === 'Descarte' || g.tipo === 'Empréstimo'))
        err('O saldo de ' + nome + ' em ' + local + ' é de um local de sistema: transfira para um endereço antes de dar saída (WMS → Transferência → Endereçar pendentes).');
      // PRONTOS: só o atendimento, a entrega e o cancelamento da própria requisição mexem ali
      if (!g._prontos && (local === LOCAL_PRONTOS || String(it.localDestino || '').trim().toUpperCase() === LOCAL_PRONTOS))
        err('PRONTOS guarda o material separado das requisições: use Entregar ou Cancelar na tela Requisição.');
      // LAVANDERIA: só o envio e a volta da lavagem mexem ali
      if (!g._lavagem && !g.inventario && (local === LOCAL_LAVANDERIA || String(it.localDestino || '').trim().toUpperCase() === LOCAL_LAVANDERIA))
        err('LAVANDERIA guarda o EPI que está lavando: use Enviar para lavagem ou Receber da lavagem em Segurança → Higienização.');
      if (c === 'T02') it.localDestino = local; // identificação de lote: fica no mesmo endereço
      // bloqueio do endereço (WMS → Endereços); o inventário corrige o saldo mesmo com bloqueio
      if (!g.inventario && c !== 'T02') {
        const lc = ctx.locais[local], mot = lc.motivo ? ' (' + lc.motivo + ')' : '';
        if (sinal > 0 && lc.blEnt) err('O endereço ' + local + ' está bloqueado para entrada' + mot + '.');
        if ((sinal < 0 || transf) && lc.blSai) err('O endereço ' + local + ' está bloqueado para saída' + mot + '.');
        const dl = transf ? ctx.locais[String(it.localDestino || '').trim().toUpperCase()] : null;
        if (dl && dl.blEnt) err('O endereço ' + String(it.localDestino).trim().toUpperCase() + ' está bloqueado para entrada' + (dl.motivo ? ' (' + dl.motivo + ')' : '') + '.');
      }
      const bl = local === LOCAL_PRONTOS ? null : bloqueioInv_(ctx.invAbertos, it.codigo, mat['Família'], local, g.inventario);
      if (bl) err(nome + ' em ' + local + ' está em inventário (' + bl + '). Aguarde a conclusão da contagem.');
      if (transf && String(it.localDestino || '').trim().toUpperCase() !== LOCAL_PRONTOS) { const bl2 = bloqueioInv_(ctx.invAbertos, it.codigo, mat['Família'], String(it.localDestino || '').trim().toUpperCase(), g.inventario); if (bl2) err(nome + ' no local de destino está em inventário (' + bl2 + ').'); }
      if (transf) {
        const dest = String(it.localDestino || '').trim().toUpperCase();
        if (!dest) { err('Informe o local de destino de ' + nome + '.'); return; }
        if (!ctx.locais[dest]) { err('Local de destino não cadastrado: ' + dest); return; }
        if (!ctx.locais[dest].ativo) err('Local de destino inativo: ' + dest);
        if (dest === local && c !== 'T02') err('Origem e destino iguais em ' + nome + '.');
        it.localDestino = dest;
      }
      const disp = sl[local] || 0;
      if (sinal < 0 || transf) {
        const resv = ((ctx.reserva || {})[it.codigo] || {})[local] || 0;
        if (q > disp + 1e-9) err('Saldo insuficiente de ' + nome + ' em ' + local + ': ' + (resv > 0 ? 'disponível ' : 'saldo ') + arred_(Math.max(disp, 0)) + ' ' + mat['Unidade'] + (resv > 0 ? ' (' + resv + ' reservado em tarefas)' : '') + ', solicitado ' + q + '.');
        sl[local] = arred_(disp - q);
        if (transf) sl[it.localDestino] = arred_((sl[it.localDestino] || 0) + q);
      } else {
        sl[local] = arred_(disp + q);
      }
      if (ctx.loteOn) loteDoItem_(g, c, it, mat, q, sinal, dt, ctx, err);
    });
    if (chkOrd) Object.keys(chkOrd).forEach(function (cod) { conferirOrdem_(g, cod, chkOrd[cod], dt, ctx, err); });
    if (ctx.lotesSug) aplicarLotesSug_(ctx, g, sinal, transf, dt);
    // saldo por lote: um item que pegou mais de um lote vira uma linha por lote
    if (ctx.loteOn && (g.itens || []).some(function (it) { return it._partes; })) {
      g.itens = [].concat.apply([], g.itens.map(function (it) {
        if (!it._partes) return [it];
        return it._partes.map(function (p) { const n = Object.assign({}, it, { quantidade: p.q, lote: p.lote, validade: p.val, entradaLote: p.ent }); delete n._partes; return n; });
      }));
    }
  });
  return erros;
}

/** data em texto aaaa-mm-dd (ou '') */
function dataTxt_(v) { const d = parseData_(v); return d ? fmtData_(d) : ''; }
/** lote da última entrega (S01/S02/S03) do material à pessoa: a devolução volta para esse lote */
function loteUltimaEntrega_(ctx, cod, pessoa, doc) {
  const p = String(pessoa || '').trim().toLowerCase();
  for (let i = ctx.movs.length - 1; i >= 0; i--) {
    const m = ctx.movs[i];
    if (m['Status'] === 'Estornado' || m['Tipo'] !== 'Saída' || m['Código'] !== cod) continue;
    if (doc ? String(m['Documento']).trim().toUpperCase() !== doc : String(m['Entregue a / Devolvido por'] || '').trim().toLowerCase() !== p) continue;
    if (dataTxt_(m['Entrada do lote']) || String(m['Lote'] || '').trim() || dataTxt_(m['Validade'])) return { lote: String(m['Lote'] || '').trim(), val: dataTxt_(m['Validade']), ent: dataTxt_(m['Entrada do lote']) };
    return null;
  }
  return null;
}
/**
 * Saldo por lote no lançamento (validarGrupos_). Saída e transferência: tira do lote escolhido (lote / validade / entrada)
 * ou pela ordem padrão (vence primeiro, depois a entrada mais antiga); lote vencido na saída segue a configuração.
 * Entrada e devolução: cria o lote (devolução e retorno de empréstimo voltam para o lote de origem).
 */
function loteDoItem_(g, c, it, mat, q, sinal, dt, ctx, err) {
  const nome = mat['Descrição'], local = it.local, hoje = dt ? fmtData_(dt) : '';
  const f = { lote: it.lote, val: dataTxt_(it.validade), ent: dataTxt_(it.entradaLote) };
  const explicito = !!(f.lote || f.val || f.ent);
  if (sinal > 0) {
    if (!explicito && (c === 'F02' || c === 'E03' || c === 'E04')) {
      const doc = String(g.docOrigem || '').trim().toUpperCase();
      let o = null;
      if (c === 'F02' && doc) {
        const m = ctx.movs.filter(function (x) { return x['Status'] !== 'Estornado' && String(x['Documento']).trim().toUpperCase() === doc && x['Código'] === it.codigo && String(x['Patrimônio'] || '') === String(it.patrimonio || ''); })[0];
        if (m) o = { lote: String(m['Lote'] || '').trim(), val: dataTxt_(m['Validade']), ent: dataTxt_(m['Entrada do lote']) };
      } else if (c !== 'F02') o = loteUltimaEntrega_(ctx, it.codigo, g.pessoa, /^EV-/.test(doc) ? doc : '');
      if (o) { it.lote = o.lote; it.validade = o.val; it.entradaLote = o.ent; f.lote = o.lote; f.val = o.val; f.ent = o.ent; }
    }
    lotesAdd_(ctx.lotes, it.codigo, local, f.lote, f.val, f.ent || hoje, q);
    return;
  }
  if (sinal === 0 && g.tipo !== 'Transferência') return;
  const saida = g.tipo === 'Saída', modo = String(ctx.cfg['Armazenagem: saída de lote vencido'] || 'Bloquear');
  const vencido = function (l) { return l.val && hoje && l.val < hoje; };
  if (c === 'T02') {
    if (!f.ent) { err('Identificação de lote: escolha o lote de origem de ' + nome + '.'); return; }
    it.loteNovo = String(it.loteNovo || '').trim().toUpperCase();
    const vNovo = dataTxt_(it.validadeNovo);
    if (sim_(mat['Controla validade']) && !vNovo) err('Informe a validade de ' + nome + ' (material controla validade).');
    if (it.loteNovo === f.lote && vNovo === f.val) err('O lote e a validade novos são iguais aos atuais em ' + nome + '.');
    it.validadeNovo = vNovo;
  }
  const ctl = saida && !explicito ? ctlSaida_(mat, ctx.cfg) : '';
  const r = lotesTirar_(ctx.lotes, it.codigo, local, q, explicito ? f : null, { pular: !explicito && saida && modo !== 'Liberar' ? vencido : null, ordem: ctl ? ordemSaida_(ctl) : null });
  if (r.falta > 1e-9) {
    const desc = [f.lote ? 'lote ' + f.lote : '', f.val ? 'validade ' + dataBR_(f.val) : '', f.ent ? 'entrada ' + dataBR_(f.ent) : ''].filter(Boolean).join(', ');
    if (explicito) err('Saldo insuficiente de ' + nome + ' em ' + local + ' no lote escolhido (' + desc + '): faltam ' + r.falta + ' ' + mat['Unidade'] + '.');
    else if (saida && modo !== 'Liberar') err('Saldo não vencido insuficiente de ' + nome + ' em ' + local + ': faltam ' + r.falta + ' ' + mat['Unidade'] + '. O restante está vencido' +
      (modo === 'Bloquear' ? ' e não pode sair (lance o descarte, D01).' : ': escolha o lote vencido na linha para lançar com aviso.'));
    else err('Saldo por lote insuficiente de ' + nome + ' em ' + local + ': faltam ' + r.falta + ' ' + mat['Unidade'] + '.');
    return;
  }
  if (saida && modo !== 'Liberar') r.partes.filter(vencido).forEach(function (p) {
    const msg = nome + ' em ' + local + ': lote ' + (p.lote || 's/ lote') + ' vencido em ' + dataBR_(p.val);
    if (modo === 'Bloquear') err(msg + '. Saída de lote vencido bloqueada (WMS → Estratégia).');
    else ctx.avisosLote.push({ g: g, msg: msg });
  });
  if (g.tipo === 'Transferência') r.partes.forEach(function (p) {
    lotesAdd_(ctx.lotes, it.codigo, it.localDestino, c === 'T02' ? it.loteNovo : p.lote, c === 'T02' ? it.validadeNovo : p.val, p.ent, p.q);
  });
  it._partes = r.partes;
}
/** avisos de lote vencido (modo Avisar): devolve as mensagens; com confirmar, registra na observação do lançamento */
function avisosLote_(ctx, confirmar, varios) {
  const out = [];
  (ctx.avisosLote || []).forEach(function (x) {
    out.push((varios ? (x.g.requisicao || 'sem ficha') + ': ' : '') + x.msg);
    if (confirmar) x.g.observacao = (String(x.g.observacao || '').trim() ? String(x.g.observacao).trim() + ' | ' : '') + ((x.pref || 'Aviso de lote vencido aceito: ') + x.msg).slice(0, 400);
  });
  return out;
}

function gravarGrupos_(grupos, eu, ctx) {
  garantirColunas_(ABA.MOV);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MOV);
  const agora = new Date();
  let n = Math.max(proximoNum_(ctx.movs, 'ID'), ultimoArquivo_().id + 1);
  const linhas = [];
  const shAss = SpreadsheetApp.getActive().getSheetByName(ABA.ASSINATURAS);
  let nAss = 0;
  if (!ctx.docs) ctx.docs = proximosDocs_(ctx.movs);
  const docs = [], unidAtual = [];
  grupos.forEach(function (g) {
    const data = parseData_(g.data);
    const c = g.mov || resolverMov_(g, ctx);
    const documento = g.documento || ctx.docs.novo(MOV[c][3]);
    docs.push(documento);
    // assinatura do funcionário (entrega de EPI pelo site)
    let aceite = String(g.aceite || '').trim();
    if (g.assinatura) {
      if (!nAss) nAss = proximoNum_(ler_(ABA.ASSINATURAS), 'ID');
      aceite = 'A' + String(nAss++).padStart(6, '0');
      const p = ler_(ABA.PESSOAS).filter(function (x) { return String(x['Nome']).trim().toLowerCase() === String(g.pessoa).trim().toLowerCase(); })[0] || {};
      const ids = [];
      for (let k = 0; k < g.itens.length; k++) ids.push('M' + String(n + k).padStart(6, '0'));
      shAss.appendRow([aceite, agora, g.pessoa, p['Matrícula'] || '', ids.join(', '), String(g.declaracao || '').slice(0, 2000),
        g.assinatura, eu.nome, String(g.dispositivo || '').slice(0, 200)]);
    }
    g.itens.forEach(function (it) {
      const mat = ctx.mats[it.codigo];
      const q = num_(it.quantidade);
      // saídas valorizadas pelo último custo do material (sem ele: custo médio; sem compras: preço de referência do CA)
      let cm = ctx.cm[it.codigo] || 0;
      if (!cm && it.ca && ctx.cas[it.ca]) cm = num_(ctx.cas[it.ca]['Preço de referência']);
      const vu = g.tipo === 'Entrada' ? num_(it.valorUnitario) : semValor_(mat, String(it.localDestino || it.local || '').trim().toUpperCase()) ? 0 : cm; // usado ainda não lavado vale zero
      const reg = {
        'ID': 'M' + String(n++).padStart(6, '0'), 'Registrado em': agora, 'Data': data, 'Tipo': g.tipo,
        'Código': it.codigo, 'Material': mat['Descrição'], 'Família': mat['Família'], 'Quantidade': q, 'Unidade': mat['Unidade'],
        'Valor unitário': Math.round(vu * 100) / 100, 'Valor total': Math.round(vu * q * 100) / 100,
        'Responsável': eu.nome, 'Entregue a / Devolvido por': g.pessoa || '', 'Destino': g.destino || '',
        'NF': g.nf || '', 'Fornecedor': g.fornecedor || '', 'Requisição / Pedido': g.requisicao || '',
        'Lote': it.lote || '', 'Validade': parseData_(it.validade) || '', 'Justificativa': it.justificativa || g.justificativa || '',
        'Observação': g.observacao || '', 'Status': 'Ativo', 'Inventário': g.inventario || '',
        'Local': it.local, 'Local destino': it.localDestino || '',
        'CA': it.ca || '', 'Motivo': c === 'E04' && voltaComo_(mat) ? MOT_HIG : g.motivo || '', 'Aceite': aceite,
        'Cód. mov.': c, 'Movimento': MOV[c][0], 'Documento': documento, 'Doc. origem': g.docOrigem || '',
        'Devolução prevista': c === 'F01' ? parseData_(g.prevista) : '', 'Patrimônio': it.patrimonio || '',
        'Centro de custo': g.cc || '', 'Frente': c === 'F01' || c === 'S01' ? (g.frente || '') : '', 'FDS': g.tipo === 'Entrada' ? (it.fds || '') : '',
        'Entrada do lote': ctx.loteOn ? (parseData_(it.entradaLote) || (SINAL[g.tipo] > 0 ? data : '')) : '',
        'Lote destino': c === 'T02' ? (it.loteNovo || '') : '', 'Validade destino': c === 'T02' ? (parseData_(it.validadeNovo) || '') : ''
      };
      if (it.patrimonio) {
        if (c === 'F02') unidAtual.push([it.patrimonio, { 'Local': it.local, 'Situação': /avariad|manuten/i.test(g.motivo || '') ? 'Em manutenção' : null, 'Motivo da situação': /avariad|manuten/i.test(g.motivo || '') ? 'Devolvida ' + String(g.motivo).toLowerCase() + ' (' + documento + ')' + (g.observacao ? ': ' + g.observacao : '') : null }]);
        if (c === 'F03' || c === 'D01') unidAtual.push([it.patrimonio, { 'Situação': 'Baixada', 'Motivo da situação': documento + ': ' + (g.justificativa || '') }]);
        if (c === 'T01') unidAtual.push([it.patrimonio, { 'Local': it.localDestino }]);
      }
      linhas.push(reg);
    });
  });
  anexar_(ABA.MOV, linhas); // pelo nome da coluna
  // Entrada de EPI com CA novo: o material passa a ter esse CA como padrão se ainda não tiver
  const shM0 = SpreadsheetApp.getActive().getSheetByName(ABA.MATERIAIS);
  const vm0 = shM0.getDataRange().getValues();
  const iCA = vm0[0].indexOf('CA padrão');
  if (iCA >= 0) grupos.forEach(function (g) {
    if (g.tipo !== 'Entrada') return;
    g.itens.forEach(function (it) {
      if (!it.ca) return;
      const i = vm0.findIndex(function (l, k) { return k > 0 && l[0] === it.codigo; });
      if (i > 0 && !String(vm0[i][iCA] || '').trim()) { shM0.getRange(i + 1, iCA + 1).setValue(it.ca); vm0[i][iCA] = it.ca; }
    });
  });
  unidAtual.forEach(function (u) {
    const campos = {}; Object.keys(u[1]).forEach(function (k) { if (u[1][k] != null) campos[k] = u[1][k]; });
    atualizarUnidade_(u[0], campos, eu);
  });
  const comCusto = {};
  grupos.forEach(function (g) {
    if (g.tipo !== 'Entrada' || COD_CUSTO.indexOf(g.mov) < 0) return;
    g.itens.forEach(function (it) { if (num_(it.valorUnitario) > 0) comCusto[it.codigo] = true; });
  });
  atualizarUltimoCusto_(Object.keys(comCusto), false);
  const ids = linhas.map(function (l) { return l['ID']; });
  ids.documentos = docs;
  // checklist digital do empréstimo: uma linha por patrimônio avaliado, ligada ao documento
  const chk = [];
  grupos.forEach(function (g, gi) {
    (g._chk || []).forEach(function (x) { chk.push([x, docs[gi], g.mov === 'F02' ? 'Devolução' : 'Entrega']); });
  });
  if (chk.length) {
    garantirColunas_(ABA.CHK_RESP);
    const shK = SpreadsheetApp.getActive().getSheetByName(ABA.CHK_RESP);
    let nk = proximoNum_(ler_(ABA.CHK_RESP), 'ID');
    ids.checklists = [];
    chk.forEach(function (k) {
      const id = 'CK-' + String(nk++).padStart(6, '0');
      shK.appendRow([id, agora, k[1], k[0].pat, k[0].codigo, k[2], k[0].modelo, JSON.stringify(k[0].respostas), k[0].resultado, eu.nome]);
      ids.checklists.push({ patrimonio: k[0].pat, id: id });
    });
  }
  return ids;
}

/** Modelo de checklist que vale para o material: o do material, senão o padrão da família ("Não usa" desliga). */
function modeloChecklist_(mat, ctx) {
  if (!mat || !sim_(config_()['Checklist digital no empréstimo'] === undefined || config_()['Checklist digital no empréstimo'] === '' ? 'Sim' : config_()['Checklist digital no empréstimo'])) return null;
  let nome = String(mat['Checklist digital'] || '').trim();
  if (nome === 'Não usa') return null;
  if (!nome) {
    const f = ler_(ABA.FAMILIAS).filter(function (x) { return String(x['Família']).trim() === String(mat['Família']).trim(); })[0];
    nome = f ? String(f['Checklist padrão'] || '').trim() : '';
  }
  if (!nome) return null;
  if (!ctx.chkModelos) { ctx.chkModelos = {}; ler_(ABA.CHK_MOD).forEach(function (m) { ctx.chkModelos[String(m['Modelo']).trim()] = m; }); }
  const m = ctx.chkModelos[nome];
  if (!m || !sim_(m['Ativo'])) return null;
  let pergs = []; try { pergs = JSON.parse(m['Perguntas'] || '[]'); } catch (e) { pergs = []; }
  return { nome: nome, usarEm: m['Usar em'] || 'Entrega e devolução', obrigatorio: sim_(m['Obrigatório']), perguntas: pergs };
}
/** confere as respostas (g.checklists = { patrimônio: { respostas: [{ r, obs }] } }) e prepara g._chk para gravar */
function validarChecklists_(g, c, ctx, err) {
  const resp = g.checklists || {};
  g._chk = [];
  (g.itens || []).forEach(function (it) {
    const pat = String(it.patrimonio || '').trim().toUpperCase();
    const u = ctx.unid && ctx.unid[pat]; if (!u) return;
    const mod = modeloChecklist_(ctx.mats[u.codigo], ctx);
    if (!mod || !mod.perguntas.length) return;
    if (c === 'F01' && mod.usarEm === 'Só devolução') return;
    const r = resp[pat];
    if (!r || !Array.isArray(r.respostas)) { if (mod.obrigatorio) err(pat + ': responda o checklist de ' + (c === 'F01' ? 'entrega' : 'devolução') + ' (' + mod.nome + ').'); return; }
    let nok = false;
    const linhas = mod.perguntas.map(function (q, i) {
      const a = r.respostas[i] || {}, v = String(a.r || '').trim(), obs = String(a.obs || '').trim().slice(0, 300);
      if (q.tipo === 'foto') return { p: q.t, tipo: 'foto', r: v === 'Foto' ? 'Foto' : '' };
      const ok = q.tipo === 'okna' ? ['OK', 'Não OK', 'N.A.'] : ['OK', 'Não OK'];
      if (ok.indexOf(v) < 0) { err(pat + ': responda "' + q.t + '".'); return { p: q.t, r: '' }; }
      if (v === 'Não OK') {
        nok = true;
        if (c === 'F01' && q.se === 'bloqueia') err(pat + ': "' + q.t + '" está Não OK — não pode ser entregue.');
        if (q.se === 'obs' && !obs) err(pat + ': explique o Não OK em "' + q.t + '".');
      }
      return { p: q.t, tipo: q.tipo, r: v, obs: obs };
    });
    g._chk.push({ pat: pat, codigo: u.codigo, modelo: mod.nome, respostas: linhas, resultado: nok ? 'Com Não OK' : 'OK' });
  });
}

/**
 * dados: { tipo, data, pessoa, destino, nf, fornecedor, requisicao, justificativa, observacao,
 *          itens: [{ codigo, quantidade, valorUnitario, lote, validade, local, localDestino, atualizarPadrao }] }
 * O responsável é sempre o usuário logado.
 */
function movimentar_(d, eu, token, interno, opc) {
  delete d._daEntrega;
  if (!interno) delete d.documento; // o número é sempre do servidor
  if (!interno) { delete d._prontos; delete d._lavagem; if (d.tipo === 'Saída' || d.mov === 'S01') delete d.frente; }
  if (!interno) delete d.inventario; // só o próprio inventário lança ajuste (A01/A02)
  const ctx = contexto_({ ignorar: (opc || {}).ignorar });
  const c = resolverMov_(d, ctx);
  // tarefas de estoque: a entrega de EPI só vira tarefa quando pedida para depois (entregarDepois; assina na confirmação); a entrada vai para o RECEBIMENTO e gera a armazenagem
  const tarEpi = !interno && (c === 'S02' || c === 'S03') && d.entregarDepois === true;
  if (tarEpi && !tarefasEpiLig_(ctx.cfg)) erro_('A fila de entrega de EPI está desligada (WMS → Estratégia). Entregue agora.');
  // opc.direto: cadastro de patrimônio (a unidade já nasce no endereço, não passa pelo RECEBIMENTO)
  const tarEnt = !interno && !(opc || {}).direto && TAR_ENTRADAS.indexOf(c) >= 0 && tarefasEntLig_(ctx.cfg);
  delete d._assinaNaTarefa; // só o servidor liga (a pessoa assina na confirmação da tarefa)
  if (tarEpi) { d.assinatura = ''; d.declaracao = ''; d._assinaNaTarefa = true; }
  if (c === 'S01' && !interno && tarefasReqLig_(ctx.cfg)) erro_('As tarefas de estoque estão ligadas: a requisição é criada na tela Requisição e a baixa sai no atendimento.');
  if (c === 'S01' && !interno && sim_(config_()['Requisição exige aprovação'])) erro_('A requisição exige aprovação: crie uma solicitação na tela Requisição.');
  // entrega de EPI com a devolução do anterior: grava tudo junto (ou nada); quem entrega EPI recebe o usado
  let devs = [], euV = eu;
  if (c === 'S02' && !tarEpi && (d.devolucoes || []).length) {
    if (!ctx.docs) ctx.docs = proximosDocs_(ctx.movs);
    if (!d.documento) d.documento = ctx.docs.novo(MOV[c][3]);
    devs = devolucoesDaEntrega_(d, ctx);
    if (eu && eu.permissoes && eu.permissoes.indexOf('epi') >= 0) euV = Object.assign({}, eu, { permissoes: eu.permissoes.concat(['higienizar', 'descartar']) });
  }
  const erros = validarGrupos_([d].concat(devs), euV, ctx);
  if (erros.length) erro_(erros[0]);
  // armazenagem (capacidade e estratégia): só nos lançamentos feitos pelas telas; os internos (inventário, cadastro de patrimônio, carga) ficam fora
  const az = interno ? null : armzChecar_([d], ctx);
  if (az && az.erros.length) erro_(az.erros.join(' | '));
  const avisos = (az ? az.avisos : []).concat(avisosLote_(ctx, d.confirmarArmz));
  if (avisos.length && !d.confirmarArmz) return { ok: false, avisosArmz: avisos, erro: 'Avisos de armazenagem: confirme para lançar.' };
  if (tarEpi) return tarefasDaEntregaEpi_(d, c, eu, ctx);
  let destinos = null;
  if (tarEnt) {
    garantirLocaisArmz_(eu, true);
    // o endereço escolhido (ou sugerido pela estratégia) vira o destino da tarefa; o saldo entra no RECEBIMENTO
    destinos = d.itens.map(function (it) { const x = it.local; it.local = LOCAL_RECEBIMENTO; return x; });
  }
  const ids = gravarGrupos_([d].concat(devs), eu, ctx);
  let nTar = 0;
  if (tarEnt) nTar = tarefasDaEntrada_(d, c, ids.documentos[0], destinos, eu, ctx);
  return { ok: true, ids: ids, documento: ids.documentos[0], devolucoes: devs.map(function (g, i) { return { documento: ids.documentos[i + 1], destino: g.mov === 'D02' ? 'descartar' : 'higienizar' }; }), checklists: ids.checklists || [], semMedida: az ? az.semMedida : [], tarefas: nTar, tipoTarefa: tarEnt ? 'armazenagem' : '' };
}

// ---------------------------------------------------------------------------
// Armazenagem nos lançamentos: capacidade do endereço e estratégia do material
// Roda depois de validarGrupos_ (o saldo em ctx já está como fica depois do lançamento).
// Modo de cada controle em Configurações: Desligado / Avisar / Bloquear. Avisos aceitos vão para a observação do lançamento.
// ---------------------------------------------------------------------------
const ARMZ_MOVS = ['E01', 'E02', 'E03', 'E04', 'E05', 'T01', 'F02'];
function armzChecar_(grupos, ctx) {
  const cfg = config_();
  const mCap = cfg['Armazenagem: checagem de capacidade'] || 'Desligado', mEst = cfg['Armazenagem: material fora do tipo de depósito ou da área'] || 'Desligado';
  const out = { erros: [], avisos: [], semMedida: [] };
  if (mCap === 'Desligado' && mEst === 'Desligado') return out;
  const tps = {}; ler_(ABA.TIPOS_POS).forEach(function (t) { tps[String(t['Tipo']).toUpperCase()] = t; });
  const locs = {}; ler_(ABA.LOCAIS).forEach(function (l) {
    locs[String(l['Código']).trim().toUpperCase()] = { dep: String(l['Área'] || '').trim().toUpperCase(), aArm: String(l['Área de armazenamento'] || '').trim().toUpperCase(),
      tp: String(l['Tipo de posição'] || '').trim().toUpperCase(), especial: !String(l['Posição 1'] == null ? '' : l['Posição 1']).trim() };
  });
  const est = {}; ler_(ABA.ESTRAT).forEach(function (x) { const c = String(x['Código']).trim().toUpperCase(); (est[c] = est[c] || []).push(x); });
  Object.keys(est).forEach(function (c) { est[c].sort(function (a, b) { return num_(a['Seq.']) - num_(b['Seq.']); }); });
  const f = function (v) { return String(Math.round(v * 1000) / 1000).replace('.', ','); };
  const ocup = function (loc) { // peso e volume no endereço com o saldo depois do lançamento
    let p = 0, v = 0;
    Object.keys(ctx.saldo).forEach(function (cod) { const q = (ctx.saldo[cod] || {})[loc] || 0; const m = ctx.mats[cod]; if (q > 1e-9 && m) { p += q * num_(m['Peso (kg)']); v += q * num_(m['Volume (m³)']); } });
    return { p: p, v: v };
  };
  const vistosCap = {}, vistosEst = {};
  grupos.forEach(function (g) {
    const c = g.mov || resolverMov_(g, ctx);
    if (ARMZ_MOVS.indexOf(c) < 0 || g.inventario) return;
    const msgs = [];
    (g.itens || []).forEach(function (it) {
      const dest = String(c === 'T01' ? it.localDestino : it.local || '').trim().toUpperCase(), L = locs[dest], m = ctx.mats[it.codigo];
      if (!L || !m || L.especial) return;
      // capacidade
      if (mCap !== 'Desligado') {
        const tp = tps[L.tp];
        if (tp) {
          const semMed = !(num_(m['Peso (kg)']) > 0) || !(num_(m['Volume (m³)']) > 0);
          if (semMed && out.semMedida.indexOf(it.codigo) < 0) out.semMedida.push(it.codigo);
          const dims = [num_(m['Altura (m)']), num_(m['Largura (m)']), num_(m['Profundidade (m)'])].sort(function (a, b) { return a - b; });
          const cap = [num_(tp['Altura (m)']), num_(tp['Largura (m)']), num_(tp['Profundidade (m)'])].sort(function (a, b) { return a - b; });
          if (dims[0] > 0 && dims.some(function (x, i) { return x > cap[i] + 1e-9; })) msgs.push([mCap, it.codigo + ' não passa na posição ' + dest + ' (' + L.tp + '): medidas do item maiores que as da posição']);
          if (!vistosCap[dest]) {
            vistosCap[dest] = true;
            const o = ocup(dest), pm = num_(tp['Peso máximo (kg)']), vm = num_(tp['Volume (m³)']);
            if (pm > 0 && o.p > pm + 1e-9) msgs.push([mCap, 'Peso passa do máximo em ' + dest + ': ' + f(o.p) + ' de ' + f(pm) + ' kg (' + Math.round(o.p / pm * 100) + '%)']);
            if (vm > 0 && o.v > vm + 1e-12) msgs.push([mCap, 'Volume passa do máximo em ' + dest + ': ' + f(o.v * 1000) + ' de ' + f(vm * 1000) + ' litros (' + Math.round(o.v / vm * 100) + '%)']);
          }
        }
      }
      // estratégia
      if (mEst !== 'Desligado' && !vistosEst[it.codigo + '|' + dest]) {
        vistosEst[it.codigo + '|' + dest] = true;
        const ls = (est[it.codigo] || []).filter(function (x) { return !sim_(x['Ignorar na entrada']); });
        if (!ls.length) { msgs.push([mEst, it.codigo + ' não tem estratégia de armazenagem (o lugar dele é SEM_ESTRATEGIA até cadastrar)']); return; }
        const motivos = [];
        const serve = ls.some(function (x) {
          const dep = String(x['Tipo de depósito']).toUpperCase();
          if (dep !== L.dep) return false;
          const aa = String(x['Área de armazenamento'] || '').toUpperCase(), tpx = String(x['Tipo de posição'] || '').toUpperCase();
          if (sim_(x['Área fixa']) && aa && aa !== L.aArm) { motivos.push('a área ' + aa + ' é fixa e ' + dest + ' é da ' + (L.aArm || 'sem área')); return false; }
          if (sim_(x['Tipo fixo']) && tpx && tpx !== L.tp) { motivos.push('o tipo de posição ' + tpx + ' é fixo e ' + dest + ' é ' + (L.tp || 'sem tipo')); return false; }
          const fxx = String(x['Endereço fixo'] || '').trim().toUpperCase();
          if (fxx && fxx !== dest) { motivos.push('o endereço fixo é ' + fxx); return false; }
          const sl = ctx.saldo[it.codigo] || {}, noDep = Object.keys(sl).filter(function (k) { return sl[k] > 1e-9 && locs[k] && locs[k].dep === dep; });
          const nMax = num_(x['Nº máx. de endereços']);
          if (sim_(x['Nº máx. fixo']) && nMax && noDep.length > nMax) { motivos.push('o item ficaria em ' + noDep.length + ' endereços do ' + dep + ' (máx. ' + nMax + ')'); return false; }
          const qMax = num_(x['Quantidade máxima']), tot = noDep.reduce(function (s, k) { return s + sl[k]; }, 0);
          if (qMax && tot > qMax + 1e-9) { motivos.push('ficariam ' + f(tot) + ' ' + m['Unidade'] + ' no ' + dep + ' (máx. ' + f(qMax) + ')'); return false; }
          return true;
        });
        if (!serve) msgs.push([mEst, it.codigo + ' fora da estratégia em ' + dest + ': ' + (motivos.length ? motivos.join('; ') : 'o tipo de depósito ' + L.dep + ' não está na estratégia')]);
      }
    });
    const rot = grupos.length > 1 ? (g.requisicao || 'sem ficha') + ': ' : '';
    msgs.forEach(function (x) { (x[0] === 'Bloquear' ? out.erros : out.avisos).push(rot + x[1]); });
    const av = msgs.filter(function (x) { return x[0] === 'Avisar'; }).map(function (x) { return x[1]; });
    if (av.length) g.observacao = (String(g.observacao || '').trim() ? String(g.observacao).trim() + ' | ' : '') + ('Aviso de armazenagem aceito: ' + av.join('; ')).slice(0, 900);
  });
  return out;
}

/**
 * Importação de lançamentos manuais (planilha TPC_Solicitacao_Material.xlsx, via site).
 * dados: { grupos: [ <mesmo formato de movimentar_> ] }
 * Tudo ou nada: valida todas as fichas (permissão, campos, saldo na ordem de gravação e fichas já lançadas)
 * antes de gravar a primeira linha.
 */
function importarLancamentos_(d, eu) {
  const grupos = d.grupos || [];
  if (!grupos.length) erro_('Nenhum lançamento para importar.');
  if (grupos.length > 300) erro_('Importe no máximo 300 fichas por vez.');
  grupos.forEach(function (g) { delete g.inventario; delete g._prontos; delete g._lavagem; if (g.mov !== 'F01') delete g.frente; });
  const ctx = contexto_();
  const ja = {};
  ctx.movs.forEach(function (m) {
    if (m['Status'] !== 'Estornado' && String(m['Requisição / Pedido'] || '').trim()) ja[m['Tipo'] + '|' + String(m['Requisição / Pedido']).trim().toLowerCase()] = true;
  });
  const erros = [];
  grupos.forEach(function (g) {
    if (g.requisicao && ja[g.tipo + '|' + String(g.requisicao).trim().toLowerCase()]) erros.push(g.requisicao + ' (' + g.tipo + '): ficha já lançada anteriormente');
  });
  const errosV = validarGrupos_(grupos, eu, ctx);
  const az = errosV.length ? null : armzChecar_(grupos, ctx);
  const todos = erros.concat(errosV, az ? az.erros : []);
  const avisos = (az ? az.avisos : []).concat(avisosLote_(ctx, d.confirmarArmz, grupos.length > 1));
  if (!todos.length && avisos.length && !d.confirmarArmz) return { ok: false, avisosArmz: avisos, erro: 'Avisos de armazenagem: confirme para importar.' };
  if (todos.length) return { ok: false, erro: 'Nada foi gravado. Corrija: ' + todos.slice(0, 8).join(' | ') + (todos.length > 8 ? ' (+' + (todos.length - 8) + ')' : ''), erros: todos };
  const ids = gravarGrupos_(grupos, eu, ctx);
  return { ok: true, ids: ids, fichas: grupos.length };
}

/**
 * Estorno (X01). dados: { documento | id, justificativa }
 * Cancela o documento inteiro (ou uma linha antiga sem documento): as linhas originais ficam com Status "Estornado"
 * (deixam de contar no saldo e no consumo) e é gravado um documento ES-… com o código X01 apontando para o original.
 */
function estornar_(d, eu) {
  if (!String(d.justificativa || '').trim()) erro_('Estorno exige justificativa.');
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MOV);
  const vals = sh.getDataRange().getValues();
  const cab = vals[0];
  const iId = cab.indexOf('ID'), iSt = cab.indexOf('Status'), iObs = cab.indexOf('Observação'), iDoc = cab.indexOf('Documento');
  const movs = ler_(ABA.MOV);
  const doc = String(d.documento || '').trim().toUpperCase();
  const alvos = movs.filter(function (m) { return doc ? String(m['Documento']).toUpperCase() === doc : m['ID'] === d.id; })
    .filter(function (m) { return m['Status'] !== 'Estornado'; });
  if (!alvos.length) erro_('Lançamento não encontrado ou já estornado.');
  // entrega de EPI com devolução do anterior: as duas se desfazem juntas
  const docS02 = {}; alvos.forEach(function (m) { if (codMov_(m) === 'S02' && m['Documento']) docS02[m['Documento']] = true; });
  const devLig = movs.filter(function (m) { return m['Status'] !== 'Estornado' && docS02[m['Doc. origem']] && ['E04', 'D02'].indexOf(codMov_(m)) >= 0; });
  if (devLig.length && !doc) erro_('Esta entrega tem a devolução do anterior (' + devLig[0]['Documento'] + '): estorne o documento inteiro.');
  devLig.forEach(function (m) { alvos.push(m); });
  // requisição: a entrega se estorna inteira e o material volta ao endereço de origem; a separação se desfaz cancelando a requisição
  const entr = entregaDoDoc_(alvos[0]['Documento']);
  if (alvos.some(function (m) { return codMov_(m) === 'T01' && [localMov_(m), String(m['Local destino'] || '').trim().toUpperCase()].indexOf(LOCAL_PRONTOS) >= 0; }))
    erro_('Este documento é da separação de uma requisição: cancele a requisição para guardar o material.');
  if (entr && !doc) erro_('Estorne a entrega ' + alvos[0]['Documento'] + ' pelo documento inteiro.');
  const tAbertas = tarefasAbertas_();
  const tAbDoc = entr ? [] : tAbertas.filter(function (t) { return alvos.some(function (m) { return String(m['Documento']).toUpperCase() === String(t['Requisição']).toUpperCase(); }); });
  if (tAbDoc.length) erro_('O documento tem tarefa de estoque aberta (' + tAbDoc.map(function (t) { return t['Nº']; }).join(', ') + '). Confirme ou cancele em WMS → Tarefas antes de estornar.');
  if (alvos.some(function (m) { return codMov_(m) === 'X01'; })) erro_('Um estorno não pode ser estornado. Lance de novo o movimento correto.');
  if (alvos.some(function (m) { return codMov_(m) === 'H01'; }) && eu.permissoes.indexOf('historico') < 0) erro_('Só o administrador estorna entregas históricas.');
  const fimF = fimFechado_();
  if (fimF && alvos.some(function (m) { return fmtData_(parseData_(m['Data'])) <= fimF; })) erro_('Este lançamento é de um período fechado (até ' + dataBR_(fimF) + '). Peça ao administrador para reabrir o período.');
  const invAb = invAbertos_(), matsBl = mapaMateriais_();
  alvos.forEach(function (m) {
    const fam = (matsBl[m['Código']] || {})['Família'];
    [m['Local'], m['Local destino']].forEach(function (l) {
      const bl = l && l !== LOCAL_PRONTOS && bloqueioInv_(invAb, m['Código'], fam, String(l).trim().toUpperCase(), null);
      if (bl) erro_(m['Código'] + ' em ' + l + ' está em inventário (' + bl + '). Estorne depois da conclusão.');
    });
  });
  // empréstimo com devolução/baixa registrada: estornar antes o retorno
  const docsAlvo = {}; alvos.forEach(function (m) { docsAlvo[m['Documento']] = true; });
  const dep = movs.filter(function (m) { return devLig.indexOf(m) < 0 && m['Status'] !== 'Estornado' && m['Doc. origem'] && docsAlvo[m['Doc. origem']] && ['F02', 'F03', 'E03', 'E04'].indexOf(codMov_(m)) >= 0; });
  if (dep.length) erro_('Este documento já tem devolução registrada (' + dep[0]['Documento'] + '). Estorne essa antes.');
  // estornar algo que colocou saldo num local não pode deixar esse local negativo
  const est = estado_(movs);
  const tira = {};
  alvos.forEach(function (m) {
    const tp = m['Tipo'];
    let loc = null;
    if (tp === 'Transferência') loc = String(m['Local destino']).trim().toUpperCase();
    else if (SINAL[tp] > 0) loc = localMov_(m);
    if (!loc) return;
    const k = m['Código'] + '|' + loc;
    tira[k] = arred_((tira[k] || 0) + num_(m['Quantidade']));
  });
  Object.keys(tira).forEach(function (k) {
    const p = k.split('|'), locs = (est[p[0]] || { locais: {} }).locais;
    if ((locs[p[1]] || 0) - tira[k] < -1e-9) erro_('O estorno deixaria o saldo de ' + p[0] + ' negativo em ' + p[1] + '. Estorne antes as saídas/transferências desse material nesse local.');
    // saldo reservado em tarefas: sem ele a tarefa não teria o que separar
    const ts = tAbertas.filter(function (t) { return t['Código'] === p[0] && String(t['Local'] || '').trim().toUpperCase() === p[1]; });
    const resv = ts.reduce(function (a, t) { return a + num_(t['Quantidade']); }, 0);
    if (resv > 0 && (locs[p[1]] || 0) - tira[k] < resv - 1e-9) erro_('O saldo de ' + p[0] + ' em ' + p[1] + ' está reservado em tarefas de estoque (' + ts.map(function (t) { return t['Nº']; }).join(', ') + '). Confirme ou cancele em WMS → Tarefas antes de estornar.');
  });
  // saldo por lote: o lote que o lançamento criou não pode já ter saído
  if (loteLigado_()) {
    const ids = {}, cods = {};
    alvos.forEach(function (m) { ids[m['ID']] = true; cods[m['Código']] = true; });
    const antes = lotes_(movs), depois = lotes_(movs.filter(function (m) { return !ids[m['ID']]; }));
    // o lote reservado numa tarefa também não pode sumir
    tAbertas.forEach(function (t) {
      const lt = cods[t['Código']] && loteTarefa_(t); if (!lt) return;
      const loc = String(t['Local'] || '').trim().toUpperCase(), k = chaveLote_(lt);
      const q = function (L) { return ((L[t['Código']] || {})[loc] || []).filter(function (x) { return chaveLote_(x) === k; }).reduce(function (a, x) { return a + x.q; }, 0); };
      const qd = q(depois); if (qd < q(antes) - 1e-9 && qd < num_(t['Quantidade']) - 1e-9) erro_('O lote ' + (lt.lote || 's/ lote') + ' de ' + t['Código'] + ' em ' + loc + ' está reservado na tarefa ' + t['Nº'] + '. Confirme ou cancele em WMS → Tarefas antes de estornar.');
    });
    Object.keys(cods).forEach(function (cod) {
      Object.keys(depois[cod] || {}).forEach(function (loc) {
        (depois[cod][loc] || []).forEach(function (l) {
          const k = chaveLote_(l), a0 = ((antes[cod] || {})[loc] || []).filter(function (x) { return chaveLote_(x) === k; })[0];
          if (l.q < -1e-9 && l.q < (a0 ? a0.q : 0) - 1e-9) erro_('O estorno deixaria negativo o lote ' + (l.lote || 's/ lote') + (l.val ? ' (validade ' + dataBR_(l.val) + ')' : '') +
            ' de ' + cod + ' em ' + loc + ': esse lote já saiu. Estorne antes as saídas ou transferências dele.');
        });
      });
    });
  }
  const voltaReq = entr ? prepararEstornoReq_(entr) : [];
  const agora = new Date();
  const docs = proximosDocs_(movs);
  const docEst = docs.novo(MOV.X01[3]);
  const nota = 'ESTORNADO por ' + docEst + ' em ' + Utilities.formatDate(agora, tz_(), 'dd/MM/yyyy HH:mm') + ' por ' + eu.nome + ': ' + d.justificativa;
  let n = Math.max(proximoNum_(movs, 'ID'), ultimoArquivo_().id + 1);
  const linhas = [];
  alvos.forEach(function (m) {
    const i = vals.findIndex(function (l) { return l[iId] === m['ID']; });
    sh.getRange(i + 1, iSt + 1).setValue('Estornado');
    const obs = vals[i][iObs];
    sh.getRange(i + 1, iObs + 1).setValue(obs ? obs + ' | ' + nota : nota);
    if (iDoc >= 0 && !String(vals[i][iDoc] || '').trim()) sh.getRange(i + 1, iDoc + 1).setValue('(sem documento)');
    const reg = {};
    CAB.Movimentacoes.forEach(function (c) { reg[c] = m[c] === undefined ? '' : m[c]; });
    reg['ID'] = 'M' + String(n++).padStart(6, '0'); reg['Registrado em'] = agora; reg['Data'] = agora; reg['Tipo'] = 'Estorno';
    reg['Responsável'] = eu.nome; reg['Justificativa'] = d.justificativa; reg['Status'] = 'Ativo'; reg['Aceite'] = '';
    reg['Observação'] = 'Estorno de ' + m['ID'] + ' (' + codMov_(m) + ' · ' + (m['Movimento'] || m['Tipo']) + ')';
    reg['Cód. mov.'] = 'X01'; reg['Movimento'] = MOV.X01[0]; reg['Documento'] = docEst; reg['Doc. origem'] = m['Documento'] || m['ID'];
    linhas.push(reg);
  });
  anexar_(ABA.MOV, linhas); // pelo nome da coluna
  alvos.forEach(function (m) {
    if (m['Patrimônio'] && ['F03', 'D01'].indexOf(codMov_(m)) >= 0) atualizarUnidade_(m['Patrimônio'], { 'Situação': 'Disponível', 'Motivo da situação': 'Baixa estornada (' + docEst + ')' }, eu);
  });
  const matsE = mapaMateriais_();
  const refazer = {};
  alvos.forEach(function (m) {
    const mt = matsE[m['Código']];
    if (m['Tipo'] === 'Entrada' && mt && String(mt['Origem do custo'] || '').indexOf('[' + (m['Documento'] || m['ID']) + ']') >= 0) refazer[m['Código']] = true;
  });
  atualizarUltimoCusto_(Object.keys(refazer), true);
  if (entr) desfazerEntrega_(entr, voltaReq, docEst, eu);
  return { ok: true, documento: docEst, linhas: alvos.length };
}

// ---------------------------------------------------------------------------
// Requisição com aprovação (liga/desliga em Configurações → "Requisição exige aprovação")
// Pendente → Aprovada / Rejeitada → Atendida (gera o S01 com o mesmo número RQ) | Cancelada
// ---------------------------------------------------------------------------
function solicitacao_(numero) {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.SOLIC);
  const vals = sh.getDataRange().getValues();
  const i = vals.findIndex(function (l, k) { return k > 0 && String(l[0]).toUpperCase() === String(numero || '').trim().toUpperCase(); });
  if (i < 1) erro_('Solicitação não encontrada: ' + numero);
  const s = {}; vals[0].forEach(function (c, k) { s[c] = vals[i][k]; });
  s.itens = JSON.parse(s['Itens'] || '[]');
  s.gravar = function (campos) {
    Object.keys(campos).forEach(function (c) { const k = vals[0].indexOf(c); if (k >= 0) sh.getRange(i + 1, k + 1).setValue(campos[c]); });
  };
  return s;
}

/**
 * dados: { pessoa | frente, destino, prazo: 'aaaa-mm-ddThh:mm', prioridade, motivoUrgencia, observacao, itens: [{ codigo, quantidade }] }
 * Com as tarefas ligadas: é para uma pessoa OU para uma frente, tem prioridade (prazo só no urgente; sem prazo, vale a ordem de chegada), e o que não tem saldo fica registrado como falta.
 */
function solicitar_(d, eu) {
  const cfg = config_(), aprov = sim_(cfg['Requisição exige aprovação']), tar = tarefasReqLig_(cfg);
  if (!aprov && !tar) erro_('A aprovação de requisição está desligada. Lance direto em Requisição (S01).');
  const pode = function (p) { return eu.permissoes.indexOf(p) >= 0; };
  if (!pode('solicitar') && !(tar && pode('saida'))) erro_('Seu perfil (' + eu.perfil + ') não tem permissão para esta ação.');
  d.pessoa = String(d.pessoa || '').trim().toUpperCase();
  const frente = tar ? frenteReq_(d.frente) : '';
  if (tar) {
    if (d.pessoa && frente) erro_('A requisição é para uma pessoa ou para uma frente: escolha só uma.');
    if (!d.pessoa && !frente) erro_('Informe para quem é: uma pessoa ou uma frente.');
    if (d.pessoa) d.pessoa = pessoaAtiva_(d.pessoa)['Nome'];
  } else if (!d.pessoa) erro_('Informe quem vai retirar o material.');
  const urgente = tar && String(d.prioridade || '') === 'Urgente', prazo = tar && (urgente || d.prazo) ? prazoReq_(d.prazo) : '', motUrg = String(d.motivoUrgencia || '').trim().slice(0, 300);
  if (urgente && !motUrg) erro_('Urgente exige o motivo.');
  if (!String(d.destino || '').trim()) erro_('Informe o centro de custo.');
  const ccSol = resolverCC_(d.destino, ler_(ABA.CC));
  if (!ccSol) erro_('Centro de custo não cadastrado: ' + d.destino);
  if (!sim_(ccSol['Ativo'])) erro_('Centro de custo inativo: ' + ccSol['Código']);
  d.destino = ccSol['Código'];
  const mats = mapaMateriais_();
  const juntos = {};
  const pedido = !tar ? (d.itens || []) : (d.itens || []).filter(function (it) { // o mesmo material em duas linhas vira uma
    if (juntos[it.codigo]) { juntos[it.codigo].quantidade = arred_(num_(juntos[it.codigo].quantidade) + num_(it.quantidade)); return false; }
    juntos[it.codigo] = it; return true;
  });
  const itens = pedido.map(function (it) {
    const m = mats[it.codigo];
    if (!m) erro_('Material não encontrado: ' + it.codigo);
    if (!sim_(m['Ativo'])) erro_('Material inativo: ' + it.codigo);
    if (ehEntregaEPI_(m['Família'])) erro_('EPI e acessório de EPI não entram na requisição: são entregues na tela Entrega de EPI (S02).');
    const q = num_(it.quantidade);
    if (!(q > 0)) erro_('Quantidade inválida para ' + it.codigo);
    if (fracaoInvalida_(m['Unidade'], q)) erro_('Quantidade de ' + m['Descrição'] + ' precisa ser inteira (' + m['Unidade'] + ').');
    return { codigo: it.codigo, desc: m['Descrição'], un: m['Unidade'], q: q, aprovada: aprov ? null : q };
  });
  if (!itens.length) erro_('Inclua pelo menos um item.');
  const numero = proximosDocs_(ler_(ABA.MOV)).novo(MOV.S01[3]);
  // com tarefas: reserva agora o que tem saldo; o resto fica pendente e é reservado quando o material chegar
  const plano = tar ? planejarTarefas_(itens.map(function (i) { return { codigo: i.codigo, quantidade: i.q }; }), contexto_(), true) : null;
  garantirColunas_(ABA.SOLIC);
  anexar_(ABA.SOLIC, [{ 'Nº': numero, 'Criada em': new Date(), 'Solicitante': eu.nome, 'Retirar por': d.pessoa, 'Destino': d.destino, 'Itens': JSON.stringify(itens),
    'Observação': String(d.observacao || '').slice(0, 500), 'Status': aprov ? 'Pendente' : 'Aprovada', 'Decidida em': aprov ? '' : new Date(), 'Motivo da decisão': aprov ? '' : 'Sem aprovação (tarefas)',
    'Frente': frente, 'Prazo': prazo, 'Prioridade': tar ? (urgente ? 'Urgente' : 'Normal') : '', 'Motivo da urgência': urgente ? motUrg : '' }]);
  if (!plano) return { ok: true, numero: numero, tarefas: 0, aprovacao: aprov };
  if (plano.length) criarTarefas_(plano, { requisicao: numero, pessoa: d.pessoa, destino: d.destino, observacao: d.observacao, status: aprov ? 'Aguardando aprovação' : 'Aberta' }, eu);
  const s = aprov ? recalcularReq_(numero, eu) : entrarNaFila_(numero, eu);
  return { ok: true, numero: numero, tarefas: plano.length, aprovacao: aprov, etapa: s['Etapa'], pendentes: s.itens.filter(function (i) { return i.pend > 0; }).length };
}

/** dados: { numero, aprovar: true|false, motivo, itens: [{ codigo, aprovada }] } */
function decidirSolicitacao_(d, eu) {
  const s = solicitacao_(d.numero);
  if (s['Status'] !== 'Pendente') erro_('A solicitação ' + d.numero + ' está ' + String(s['Status']).toLowerCase() + '.');
  if (!d.aprovar) {
    if (!String(d.motivo || '').trim()) erro_('Informe o motivo da rejeição.');
    s.gravar({ 'Status': 'Rejeitada', 'Aprovador': eu.nome, 'Decidida em': new Date(), 'Motivo da decisão': d.motivo });
    cancelarTarefasDaReq_(s['Nº'], 'Requisição rejeitada', eu);
    if (s['Prioridade']) { s.itens.forEach(function (i) { i.canc = i.q; i.res = i.pend = 0; }); s.gravar({ 'Itens': JSON.stringify(s.itens), 'Etapa': '' }); }
    return { ok: true, status: 'Rejeitada' };
  }
  const ajuste = {}; (d.itens || []).forEach(function (i) { ajuste[i.codigo] = num_(i.aprovada); });
  s.itens.forEach(function (i) {
    const a = i.codigo in ajuste ? ajuste[i.codigo] : i.q;
    if (a < 0 || a > i.q + 1e-9) erro_('A quantidade aprovada de ' + i.codigo + ' deve ficar entre 0 e ' + i.q + '.');
    i.aprovada = a;
  });
  if (!s.itens.some(function (i) { return i.aprovada > 0; })) erro_('Nenhum item aprovado. Para negar tudo, use Rejeitar.');
  s.gravar({ 'Status': 'Aprovada', 'Aprovador': eu.nome, 'Decidida em': new Date(), 'Motivo da decisão': d.motivo || '', 'Itens': JSON.stringify(s.itens) });
  liberarTarefasAprovadas_(s['Nº'], s.itens, eu);
  if (s['Prioridade']) entrarNaFila_(s['Nº'], eu); // tarefas ligadas: entra na fila Atender
  return { ok: true, status: 'Aprovada' };
}

/** dados: { numero, motivo } — o solicitante (ou um aprovador) cancela antes de ser atendida. */
function cancelarSolicitacao_(d, eu) {
  const s = solicitacao_(d.numero);
  if (['Pendente', 'Aprovada'].indexOf(s['Status']) < 0) erro_('Só dá para cancelar solicitação pendente ou aprovada.');
  const almox = s['Prioridade'] && s['Etapa'] === 'Pronta' && eu.permissoes.indexOf('tarefas') >= 0; // pronta e não retirada: o almoxarifado cancela e guarda
  if (!almox && eu.permissoes.indexOf('aprovar') < 0 && (s['Solicitante'] !== eu.nome || (eu.permissoes.indexOf('solicitar') < 0 && eu.permissoes.indexOf('saida') < 0))) erro_('Só quem pediu ou um aprovador pode cancelar.');
  const mot = 'Cancelada por ' + eu.nome + (d.motivo ? ': ' + d.motivo : '');
  if (s['Prioridade']) return cancelarReqEtapas_(s, mot, d, eu);
  cancelarTarefasDaReq_(s['Nº'], 'Requisição cancelada' + (d.motivo ? ': ' + d.motivo : ''), eu);
  // parte já entregue pelas tarefas: fica como atendida (parcial)
  const feitas = ler_(ABA.TAREFAS).filter(function (t) { return String(t['Requisição']) === String(s['Nº']) && t['Status'] === 'Concluída' && num_(t['Qtd confirmada']) > 0; });
  if (feitas.length) s.gravar({ 'Status': 'Atendida', 'Motivo da decisão': mot, 'Atendida por': feitas[feitas.length - 1]['Confirmada por'], 'Atendida em': new Date(), 'Documento': s['Nº'] + ' (parcial)' });
  else s.gravar({ 'Status': 'Cancelada', 'Motivo da decisão': mot });
  return { ok: true };
}

/** dados: { numero, data, observacao, itens: [{ codigo, quantidade, local }] } — o almoxarifado entrega e gera o S01. */
function atenderSolicitacao_(d, eu) {
  const s = solicitacao_(d.numero);
  if (s['Etapa'] || tarefasDe_(s['Nº']).length) erro_('A requisição ' + s['Nº'] + ' é atendida na fila de Requisição (tarefas ligadas).');
  if (s['Status'] !== 'Aprovada') erro_('Só solicitação aprovada pode ser atendida (esta está ' + String(s['Status']).toLowerCase() + ').');
  const aprov = {}; s.itens.forEach(function (i) { aprov[i.codigo] = (aprov[i.codigo] || 0) + num_(i.aprovada); });
  const usado = {};
  const itens = (d.itens || []).filter(function (i) { return num_(i.quantidade) > 0; });
  itens.forEach(function (i) {
    usado[i.codigo] = (usado[i.codigo] || 0) + num_(i.quantidade);
    if (!(i.codigo in aprov)) erro_(i.codigo + ' não está nesta solicitação.');
    if (usado[i.codigo] > aprov[i.codigo] + 1e-9) erro_('Quantidade de ' + i.codigo + ' maior que a aprovada (' + aprov[i.codigo] + ').');
  });
  if (!itens.length) erro_('Informe a quantidade entregue.');
  const r = movimentar_({ mov: 'S01', documento: s['Nº'], requisicao: s['Nº'], data: d.data, pessoa: s['Retirar por'], destino: s['Destino'],
    observacao: d.observacao || s['Observação'] || '', itens: itens, confirmarArmz: d.confirmarArmz }, eu, null, true);
  if (!r.ok) return r; // aviso de lote vencido: o site confirma e reenvia
  const parcial = s.itens.some(function (i) { return (usado[i.codigo] || 0) < num_(i.aprovada) - 1e-9; });
  s.gravar({ 'Status': 'Atendida', 'Atendida por': eu.nome, 'Atendida em': new Date(), 'Documento': s['Nº'] + (parcial ? ' (parcial)' : '') });
  return { ok: true, documento: s['Nº'], ids: r.ids, parcial: parcial };
}

// ---------------------------------------------------------------------------
// Tarefas de estoque (modelo EWM, etapa 1: requisição S01)
// Requisição → tarefas de separação (uma por endereço/lote) que reservam o saldo (disponível = saldo − reservado)
// → o almoxarife atende a requisição de uma vez (seção "Atendimento da requisição"). O painel WMS → Tarefas abre uma fila por tipo. Status: Aguardando aprovação | Aberta | Em execução | Concluída | Cancelada
// ---------------------------------------------------------------------------
const TAREFA_ABERTA = ['Aguardando aprovação', 'Aberta', 'Em execução'];
const MOTIVOS_DIF = ['Não achei no endereço', 'Não precisa de tudo']; // entrega de EPI: os mesmos da requisição
const MOTIVOS_DIF_ARM = ['Armazenar o resto depois', 'Falta no recebimento'];
const TAR_ENTRADAS = ['E01', 'E02', 'E05'];
function tarefasReqLig_(cfg) { return String((cfg || config_())['Armazenagem: tarefas na requisição (S01)'] || 'Não') === 'Sim'; }
function tarefasEpiLig_(cfg) { return String((cfg || config_())['Armazenagem: tarefas na entrega de EPI (S02/S03)'] || 'Não') === 'Sim'; }
function tarefasEntLig_(cfg) { return String((cfg || config_())['Armazenagem: tarefas na entrada (E01/E02/E05)'] || 'Não') === 'Sim'; }
function dadosTarefa_(t) { try { return JSON.parse(t['Dados'] || '{}') || {}; } catch (e) { return {}; } }
/** entrega de EPI (S02/S03) já validada: uma tarefa por item/endereço/lote, com o documento EP/EV reservado; sem gravar a saída */
function tarefasDaEntregaEpi_(d, c, eu, ctx) {
  const doc = proximosDocs_(ctx.movs).novo(MOV[c][3]);
  const plano = d.itens.map(function (it) {
    const m = ctx.mats[it.codigo];
    return { codigo: it.codigo, desc: m['Descrição'], un: m['Unidade'], local: it.local, lote: ctx.loteOn ? (it.lote || '') : '', val: ctx.loteOn ? dataTxt_(it.validade) : '',
      ent: ctx.loteOn ? dataTxt_(it.entradaLote) : '', q: arred_(num_(it.quantidade)), ca: it.ca || '' };
  });
  criarTarefas_(plano, { requisicao: doc, movimento: c, pessoa: d.pessoa, destino: d.destino, observacao: d.observacao, status: 'Aberta',
    dados: { motivo: d.motivo || '', empresa: d.empresa || '', docOrigem: d.docOrigem || '', observacao: d.observacao || '' } }, eu);
  return { ok: true, ids: [], documento: doc, tarefas: plano.length, tipoTarefa: 'epi' };
}
/** entrada gravada no RECEBIMENTO: uma tarefa de armazenagem por item para o endereço escolhido/sugerido */
function tarefasDaEntrada_(d, c, doc, destinos, eu, ctx) {
  const plano = d.itens.map(function (it, k) {
    const m = ctx.mats[it.codigo];
    return { codigo: it.codigo, desc: m['Descrição'], un: m['Unidade'], local: LOCAL_RECEBIMENTO, destino: String(destinos[k] || '').trim().toUpperCase(),
      lote: it.lote || '', val: dataTxt_(it.validade), ent: ctx.loteOn ? (dataTxt_(it.entradaLote) || dataTxt_(d.data)) : '', q: arred_(num_(it.quantidade)), ca: it.ca || '' };
  });
  criarTarefas_(plano, { requisicao: doc, movimento: 'T01', pessoa: '', destino: '', observacao: '', status: 'Aberta',
    dados: { entrada: c, nf: d.nf || '', fornecedor: d.fornecedor || '' } }, eu);
  return plano.length;
}
function tarefasAbertas_() { return ler_(ABA.TAREFAS).filter(function (t) { return TAREFA_ABERTA.indexOf(t['Status']) >= 0; }); }
function tarefasDe_(rq) { return ler_(ABA.TAREFAS).filter(function (t) { return String(t['Requisição']).toUpperCase() === String(rq || '').toUpperCase(); }); }
function loteTarefa_(t) {
  const ent = dataStr_(t['Entrada do lote']);
  return ent ? { lote: String(t['Lote'] || '').trim(), val: dataStr_(t['Validade']), ent: ent } : null;
}
/** tira do saldo (e dos lotes) do contexto o que está reservado pelas tarefas abertas */
function reservarTarefas_(ctx, ignorar) {
  const ig = {}; (ignorar || []).forEach(function (n) { ig[String(n).toUpperCase()] = 1; });
  tarefasAbertas_().forEach(function (t) {
    if (ig[String(t['Nº']).toUpperCase()]) return;
    const cod = t['Código'], loc = String(t['Local'] || '').trim().toUpperCase(), q = num_(t['Quantidade']);
    if (!cod || !loc || !(q > 0)) return;
    const sl = ctx.saldo[cod] = ctx.saldo[cod] || {};
    sl[loc] = arred_((sl[loc] || 0) - q);
    const rs = (ctx.reserva = ctx.reserva || {})[cod] = (ctx.reserva[cod] || {});
    rs[loc] = arred_((rs[loc] || 0) + q);
    const L = ctx.lotes || ctx.lotesSug;
    if (L) lotesTirar_(L, cod, loc, q, ctx.lotes ? loteTarefa_(t) : null, { forcar: true });
  });
  // separado e ainda não retirado: o saldo está em PRONTOS, preso à requisição
  ler_(ABA.TAREFAS).forEach(function (t) {
    const q = prontoDe_(t), cod = t['Código']; if (!(q > 0) || ig[String(t['Nº']).toUpperCase()]) return;
    const sl = ctx.saldo[cod] = ctx.saldo[cod] || {}; sl[LOCAL_PRONTOS] = arred_((sl[LOCAL_PRONTOS] || 0) - q);
    const rs = (ctx.reserva = ctx.reserva || {})[cod] = (ctx.reserva[cod] || {}); rs[LOCAL_PRONTOS] = arred_((rs[LOCAL_PRONTOS] || 0) + q);
    if (ctx.lotes) lotesTirar_(ctx.lotes, cod, LOCAL_PRONTOS, q, loteTarefa_(t), { forcar: true });
  });
}
/**
 * Escolhe de onde sai cada item (sugestão de saída: FIFO/FEFO/LIFO do material; sem controle: vence primeiro / entrou antes),
 * só no saldo disponível. Fora: locais de sistema, endereços bloqueados para saída, em inventário e lotes vencidos (se bloqueia).
 * Devolve [{ codigo, local, lote, val, ent, q }]; sem saldo disponível suficiente, para com erro (parcial = planeja só o que há).
 */
function planejarTarefas_(itens, ctx, parcial) {
  const tot = {}, ordem = [];
  itens.forEach(function (i) { if (!(i.codigo in tot)) { tot[i.codigo] = 0; ordem.push(i.codigo); } tot[i.codigo] = arred_(tot[i.codigo] + num_(i.quantidade)); });
  if (!ctx.unid) ctx.unid = unidades_(ctx.movs);
  const comPatr = {}; Object.keys(ctx.unid).forEach(function (p) { comPatr[ctx.unid[p].codigo] = true; });
  const hoje = fmtData_(new Date()), libVenc = String(ctx.cfg['Armazenagem: saída de lote vencido'] || 'Bloquear') === 'Liberar';
  let todos = null;
  const out = [], erros = [];
  ordem.forEach(function (cod) {
    const mat = ctx.mats[cod], q = tot[cod];
    if (!mat) { erros.push('Material não encontrado: ' + cod); return; }
    if (comPatr[cod]) { erros.push(cod + ' é ferramenta com patrimônio: use o empréstimo (F01), não a requisição.'); return; }
    let Lcod;
    if (ctx.loteOn) Lcod = (ctx.lotes || {})[cod] || {};
    else {
      // sem saldo por lote: um "lote" por endereço com o saldo disponível; a data de entrada mais antiga decide a ordem
      if (!todos) todos = lotes_(ctx.movs);
      Lcod = {};
      Object.keys(ctx.saldo[cod] || {}).forEach(function (loc) {
        const s = ctx.saldo[cod][loc]; if (!(s > 1e-9)) return;
        const ls = ((todos[cod] || {})[loc] || []).filter(function (l) { return l.q > 1e-9; }).sort(ordemLotes_);
        Lcod[loc] = [{ lote: '', val: '', ent: ls.length ? ls.map(function (l) { return l.ent; }).sort()[0] : '', q: s }];
      });
    }
    const p = planoSaida_(Lcod, cod, q, ctlSaida_(mat, ctx.cfg), ctx, mat['Família'], ctx.loteOn && !libVenc ? hoje : '');
    if (p.falta > 1e-9 && !parcial) {
      const disp = arred_(q - p.falta);
      erros.push('Saldo disponível insuficiente de ' + cod + ' (' + mat['Descrição'] + '): pedido ' + q + ', disponível ' + disp + ' ' + mat['Unidade'] + '.');
      return;
    }
    p.partes.forEach(function (x) { out.push({ codigo: cod, desc: mat['Descrição'], un: mat['Unidade'], local: x.loc, lote: ctx.loteOn ? x.lote : '', val: ctx.loteOn ? x.val : '', ent: ctx.loteOn ? x.ent : '', q: x.q }); });
  });
  if (erros.length) erro_(erros.join(' | '));
  return out;
}
function criarTarefas_(plano, cab, eu) {
  garantirColunas_(ABA.TAREFAS);
  let n = 0;
  ler_(ABA.TAREFAS).forEach(function (t) { const k = parseInt(String(t['Nº'] || '').split('-')[1], 10); if (k > n) n = k; });
  const agora = new Date(), nums = [];
  anexar_(ABA.TAREFAS, plano.map(function (p) {
    nums.push('TA-' + String(++n).padStart(6, '0'));
    return { 'Nº': nums[nums.length - 1], 'Criada em': agora, 'Criada por': eu.nome, 'Requisição': cab.requisicao, 'Movimento': cab.movimento || 'S01',
      'CA': p.ca || '', 'Local destino': p.destino || '', 'Dados': cab.dados ? JSON.stringify(cab.dados) : '',
      'Código': p.codigo, 'Material': p.desc, 'Unidade': p.un, 'Local': p.local, 'Lote': p.lote || '', 'Validade': p.val ? parseData_(p.val) : '',
      'Entrada do lote': p.ent ? parseData_(p.ent) : '', 'Quantidade': p.q, 'Retirar por': cab.pessoa, 'Destino': cab.destino, 'Status': cab.status,
      'Observação': String(cab.observacao || '').slice(0, 500) };
  }));
  return nums;
}
/** linhas da aba Tarefas com função para gravar campos (todas de uma vez) */
function linhasTarefas_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.TAREFAS);
  const vals = sh.getDataRange().getValues(), cab = vals[0];
  return vals.slice(1).map(function (l, k) {
    const o = {}; cab.forEach(function (c, j) { o[c] = l[j]; });
    o.gravar = function (campos) { Object.keys(campos).forEach(function (c) { const j = cab.indexOf(c); if (j >= 0) { sh.getRange(k + 2, j + 1).setValue(campos[c]); o[c] = campos[c]; } }); };
    return o;
  });
}
function cancelarTarefasDaReq_(rq, motivo, eu) {
  linhasTarefas_().forEach(function (t) {
    if (String(t['Requisição']) !== String(rq) || TAREFA_ABERTA.indexOf(t['Status']) < 0) return;
    t.gravar({ 'Status': 'Cancelada', 'Cancelada em': new Date(), 'Cancelada por': eu.nome, 'Motivo do cancelamento': motivo });
  });
}
/** aprovação: reduz as tarefas ao aprovado (a partir das últimas) e libera para o almoxarifado */
function liberarTarefasAprovadas_(rq, itens, eu) {
  const ts = linhasTarefas_().filter(function (t) { return String(t['Requisição']) === String(rq) && t['Status'] === 'Aguardando aprovação'; });
  if (!ts.length) return;
  const aprov = {}; itens.forEach(function (i) { aprov[i.codigo] = arred_((aprov[i.codigo] || 0) + num_(i.aprovada)); });
  const usado = {};
  ts.forEach(function (t) {
    const cod = t['Código'], q = num_(t['Quantidade']), resta = arred_((aprov[cod] || 0) - (usado[cod] || 0));
    if (resta <= 1e-9) { t.gravar({ 'Status': 'Cancelada', 'Cancelada em': new Date(), 'Cancelada por': eu.nome, 'Motivo do cancelamento': 'Reduzida na aprovação' }); return; }
    const fica = Math.min(q, resta);
    usado[cod] = arred_((usado[cod] || 0) + fica);
    t.gravar(fica < q - 1e-9 ? { 'Status': 'Aberta', 'Quantidade': arred_(fica), 'Observação': ('Reduzida na aprovação (era ' + q + '). ' + String(t['Observação'] || '')).slice(0, 500) } : { 'Status': 'Aberta' });
  });
}
function tarefasPorNum_(nums) {
  const pedidas = {}; (nums || []).forEach(function (n) { pedidas[String(n).trim().toUpperCase()] = 1; });
  if (!Object.keys(pedidas).length) erro_('Escolha pelo menos uma tarefa.');
  const ts = linhasTarefas_().filter(function (t) { return pedidas[String(t['Nº']).toUpperCase()]; });
  Object.keys(pedidas).forEach(function (n) { if (!ts.some(function (t) { return String(t['Nº']).toUpperCase() === n; })) erro_('Tarefa não encontrada: ' + n); });
  return ts;
}
/** dados: { numeros: [], soltar } — o almoxarife pega a tarefa para si (Em execução) ou devolve para a fila */
function pegarTarefas_(d, eu) {
  const ts = tarefasPorNum_(d.numeros);
  ts.forEach(function (t) {
    if (['Aberta', 'Em execução'].indexOf(t['Status']) < 0) erro_('A tarefa ' + t['Nº'] + ' está ' + String(t['Status']).toLowerCase() + '.');
    if (!d.soltar && t['Status'] === 'Em execução' && t['Responsável'] && t['Responsável'] !== eu.nome) erro_('A tarefa ' + t['Nº'] + ' já está com ' + t['Responsável'] + '.');
  });
  ts.forEach(function (t) { t.gravar(d.soltar ? { 'Status': 'Aberta', 'Responsável': '', 'Pegou em': '' } : { 'Status': 'Em execução', 'Responsável': eu.nome, 'Pegou em': new Date() }); });
  return { ok: true, n: ts.length };
}
/**
 * dados: { itens: [{ numero, quantidade, motivo, destino }], observacao, confirmarArmz, assinatura, declaracao, dispositivo }
 * Todas do mesmo documento. S02/S03: grava a saída (documento = nº da tarefa), com o endereço e o lote da tarefa, na data de hoje;
 * menos que a tarefa exige motivo (Não achei no endereço = registra a falta, como na requisição | Não precisa de tudo). EPI com assinatura ligada: a pessoa assina aqui.
 * T01 (armazenagem): transfere do RECEBIMENTO para o destino (pode trocar o destino); menos exige motivo
 * (Armazenar o resto depois = nova tarefa com o resto | Falta no recebimento = o resto fica no RECEBIMENTO).
 */
function confirmarTarefas_(d, eu) {
  const pedidos = d.itens || [];
  const ts = tarefasPorNum_(pedidos.map(function (i) { return i.numero; }));
  const rq = String(ts[0]['Requisição']), mov = String(ts[0]['Movimento'] || 'S01'), arm = mov === 'T01';
  if (mov === 'S01') erro_('A requisição ' + rq + ' é separada em WMS → Tarefas → Separar.');
  const motivos = arm ? MOTIVOS_DIF_ARM : MOTIVOS_DIF;
  const porNum = {}; pedidos.forEach(function (i) { porNum[String(i.numero).trim().toUpperCase()] = i; });
  const itensMov = [], fim = [];
  ts.forEach(function (t) {
    if (String(t['Requisição']) !== rq || String(t['Movimento'] || 'S01') !== mov) erro_('Confirme as tarefas de um documento por vez.');
    if (t['Status'] === 'Aguardando aprovação') erro_('A tarefa ' + t['Nº'] + ' aguarda a aprovação da requisição ' + rq + '.');
    if (['Aberta', 'Em execução'].indexOf(t['Status']) < 0) erro_('A tarefa ' + t['Nº'] + ' está ' + String(t['Status']).toLowerCase() + '.');
    const p = porNum[String(t['Nº']).toUpperCase()], q = num_(t['Quantidade']), qc = p.quantidade === '' || p.quantidade == null ? q : num_(p.quantidade);
    if (!(qc >= 0) || qc > q + 1e-9) erro_('Quantidade da tarefa ' + t['Nº'] + ': de 0 a ' + q + ' ' + t['Unidade'] + '.');
    const mot = qc < q - 1e-9 ? String(p.motivo || '').trim() : '';
    if (!fracaoInvalida_(t['Unidade'], q) && fracaoInvalida_(t['Unidade'], qc)) erro_('Quantidade da tarefa ' + t['Nº'] + ' precisa ser inteira (' + t['Unidade'] + ').');
    if (qc < q - 1e-9 && motivos.indexOf(mot) < 0) erro_('Tarefa ' + t['Nº'] + ': ' + (arm ? 'armazenou ' : 'separou ') + qc + ' de ' + q + ' ' + t['Unidade'] + '. Informe o motivo da diferença (' + motivos.join(' ou ') + ').');
    const dest = arm ? String(p.destino || t['Local destino'] || '').trim().toUpperCase() : '';
    if (arm && qc > 1e-9 && !dest) erro_('Tarefa ' + t['Nº'] + ': informe o endereço de destino.');
    if (arm && (dest === LOCAL_RECEBIMENTO || dest === LOCAL_PRONTOS)) erro_('Tarefa ' + t['Nº'] + ': o destino não pode ser o ' + dest + '.');
    if (qc > 1e-9) {
      const it = { codigo: t['Código'], quantidade: arred_(qc), local: String(t['Local']).trim().toUpperCase() };
      if (arm) it.localDestino = dest;
      if (t['CA']) it.ca = String(t['CA']);
      const lt = loteTarefa_(t);
      if (lt) { it.lote = lt.lote; it.validade = lt.val; it.entradaLote = lt.ent; }
      itensMov.push(it);
    }
    fim.push({ t: t, qc: arred_(qc), mot: mot, dest: dest });
  });
  const t0 = ts[0], dd = dadosTarefa_(t0), epi = mov === 'S02' || mov === 'S03';
  if (epi && itensMov.length && exigeAssinaturaEPI_() && !d.assinatura)
    erro_('A entrega de EPI exige a assinatura de ' + t0['Retirar por'] + ' na confirmação.');
  let r = { ok: true, ids: [] };
  const opc = { ignorar: ts.map(function (t) { return t['Nº']; }) };
  if (itensMov.length) {
    const g = { mov: mov, documento: arm ? '' : rq, data: fmtData_(new Date()), itens: itensMov, confirmarArmz: d.confirmarArmz,
      observacao: String(d.observacao || dd.observacao || '').slice(0, 500) };
    if (epi) {
      g.pessoa = t0['Retirar por']; g.destino = t0['Destino']; g.motivo = dd.motivo || ''; g.empresa = dd.empresa || ''; g.docOrigem = dd.docOrigem || '';
      if (mov === 'S02') g.devolucoes = d.devolucoes || [];
      if (d.assinatura) { g.assinatura = d.assinatura; g.declaracao = d.declaracao || ''; g.dispositivo = d.dispositivo || ''; }
    }
    if (arm) g.observacao = ('Armazenagem da entrada ' + rq + (g.observacao ? ' | ' + g.observacao : '')).slice(0, 500);
    // quem executa tarefas lança o movimento da tarefa; a armazenagem passa pela checagem de capacidade/estratégia do destino
    const euT = Object.assign({}, eu, { permissoes: eu.permissoes.concat([MOV[g.mov][2]]) });
    r = movimentar_(g, euT, null, !arm, opc);
    if (!r.ok) return r; // avisos (lote vencido / fora da ordem / capacidade): o site confirma e reenvia
  }
  const agora = new Date(), faltas = [], restos = [];
  fim.forEach(function (f) {
    const destOrig = String(f.t['Local destino'] || '').trim().toUpperCase();
    f.t.gravar({ 'Status': 'Concluída', 'Qtd confirmada': f.qc, 'Confirmada em': agora, 'Confirmada por': eu.nome, 'Motivo da diferença': f.mot,
      'Documento': f.qc > 0 ? (arm ? r.documento : rq) : '', 'Responsável': f.t['Responsável'] || eu.nome, 'Local destino': arm ? (f.dest || f.t['Local destino']) : f.t['Local destino'] || '' });
    const loc = String(f.t['Local']).trim().toUpperCase();
    if (f.mot === MOT_FALTA) faltas.push({ rq: rq, tipo: 'Divergência', codigo: f.t['Código'], local: loc, lote: f.t['Lote'] || '', q: arred_(num_(f.t['Quantidade']) - f.qc), ca: f.t['CA'] || '' });
    if (f.mot === 'Armazenar o resto depois') restos.push({ codigo: f.t['Código'], desc: f.t['Material'], un: f.t['Unidade'], local: loc, destino: destOrig,
      lote: f.t['Lote'] || '', val: dataStr_(f.t['Validade']), ent: dataStr_(f.t['Entrada do lote']), q: arred_(num_(f.t['Quantidade']) - f.qc), ca: f.t['CA'] || '' });
  });
  if (restos.length) criarTarefas_(restos, { requisicao: rq, movimento: 'T01', pessoa: '', destino: '', observacao: 'Resto da tarefa ' + fim.map(function (f) { return f.t['Nº']; }).join(', '), status: 'Aberta', dados: dd }, eu);
  const nf = registrarFaltas_(faltas, eu);
  return { ok: true, documento: itensMov.length ? (arm ? r.documento : rq) : '', ids: r.ids, faltas: nf, outras: faltas.length && faltaGeraReq_() ? outroEnderecoEpi_(faltas, t0, dd, eu) : [], restos: restos.length };
}
/** falta na entrega de EPI: o que não foi achado vira outra tarefa, nos endereços com saldo (o da falta está retido). Sem saldo, fica só o registro. Devolve [{ codigo, local, q }]. */
function outroEnderecoEpi_(faltas, t0, dd, eu) {
  const ctx = contexto_(), ca = {}; faltas.forEach(function (f) { ca[f.codigo] = f.ca; });
  const plano = planejarTarefas_(faltas.map(function (f) { return { codigo: f.codigo, quantidade: f.q }; }), ctx, true);
  if (!plano.length) return [];
  plano.forEach(function (p) { p.ca = ca[p.codigo]; });
  criarTarefas_(plano, { requisicao: t0['Requisição'], movimento: t0['Movimento'], pessoa: t0['Retirar por'], destino: t0['Destino'], observacao: 'Falta em ' + faltas.map(function (f) { return f.local; }).join(', '), status: 'Aberta', dados: dd }, eu);
  return plano.map(function (p) { return { codigo: p.codigo, local: p.local, q: p.q }; });
}
/** dados: { numeros: [], motivo } — libera a reserva (entrega de EPI) ou desiste da armazenagem */
function cancelarTarefas_(d, eu) {
  if (!String(d.motivo || '').trim()) erro_('Informe o motivo do cancelamento.');
  const ts = tarefasPorNum_(d.numeros);
  ts.forEach(function (t) { if (TAREFA_ABERTA.indexOf(t['Status']) < 0) erro_('A tarefa ' + t['Nº'] + ' está ' + String(t['Status']).toLowerCase() + '.'); });
  if (ts.some(function (t) { return String(t['Movimento'] || 'S01') === 'S01'; })) erro_('A tarefa é de uma requisição: cancele em Consultar → Requisições.');
  ts.forEach(function (t) { t.gravar({ 'Status': 'Cancelada', 'Cancelada em': new Date(), 'Cancelada por': eu.nome, 'Motivo do cancelamento': String(d.motivo).trim().slice(0, 300) }); });
  return { ok: true, n: ts.length };
}

// ---------------------------------------------------------------------------
// Atendimento da requisição (S01 com as tarefas ligadas). Cada requisição está em uma fila só:
// Pedida (Atender) → entrega na hora (S01 direto do endereço) ou Pronta (T01 para PRONTOS) → Entregue. Sem saldo: Em falta. Encerrada não reabre.
// Cada item guarda no JSON de Itens: res (reservado), pronto, ent (entregue), canc (cancelado), falta (foi para o registro de falta) e pend (falta em aberto).
// pend = aprovado − entregue − cancelado − falta − reservado − pronto.
// ---------------------------------------------------------------------------
/** ações que podem deixar saldo livre: depois delas, as faltas são conferidas (contagem) e as pendências reservadas */
const PEND_ACOES = ['receberLavagem', 'movimentar', 'importarLancamentos', 'estornar', 'confirmarTarefas', 'cancelarTarefas', 'decidirSolicitacao', 'cancelarSolicitacao', 'atenderRequisicao',
  'entregarRequisicao', 'tratarFalta', 'salvarLocal', 'salvarMaterial', 'salvarFerramenta', 'abrirInventario', 'cancelarInventario', 'decidirInventario', 'contarInventario', 'justificarInventario', 'salvarConfigArmazenagem'];
const MOT_FALTA = 'Não achei no endereço', MOT_MENOS = 'Não precisa de tudo';
function cfgReq_(nome) {
  const v = config_()['Requisição: ' + nome];
  return v == null || String(v).trim() === '' ? CONFIG_PADRAO.filter(function (l) { return l[0] === 'Requisição: ' + nome; })[0][1] : v;
}
function faltaGeraReq_() { return String(cfgReq_('depois da falta')) !== 'Encerrar'; }
function posicoesProntos_() { return String(cfgReq_('posições de prontos')).split(/[,;\n]/).map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean); }
/** separado para a requisição e ainda em PRONTOS */
function prontoDe_(t) {
  if (t['Status'] !== 'Concluída' || String(t['Movimento'] || 'S01') !== 'S01' || String(t['Local destino'] || '').trim().toUpperCase() !== LOCAL_PRONTOS) return 0;
  return Math.max(arred_(num_(t['Qtd confirmada']) - num_(t['Qtd entregue']) - num_(t['Qtd devolvida'])), 0);
}
function pessoaAtiva_(nome) {
  const n = String(nome || '').trim().toLowerCase();
  const p = ler_(ABA.PESSOAS).filter(function (x) { return String(x['Nome']).trim().toLowerCase() === n; })[0];
  if (!p) erro_('Pessoa não cadastrada: ' + nome + ' (Cadastros → Pessoas).');
  if (!sim_(p['Ativo'])) erro_('Pessoa inativa: ' + p['Nome'] + '.');
  return p;
}
function frenteReq_(f) {
  const n = String(f || '').trim(); if (!n) return '';
  const x = ler_(ABA.FRENTES).filter(function (y) { return String(y['Frente']).trim().toLowerCase() === n.toLowerCase(); })[0];
  if (!x) erro_('Frente não cadastrada: ' + n + ' (Cadastros → Equipes / frentes).');
  if (!sim_(x['Ativo'])) erro_('Frente inativa: ' + x['Frente'] + '.');
  return String(x['Frente']).trim();
}
function prazoReq_(v) {
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) erro_('Informe até quando precisa do material.');
  const dt = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 23, m[4] ? +m[5] : 59, 0)); // no Worker, a hora de Brasília é guardada como se fosse UTC (gas.js)
  if (fmtData_(dt) < fmtData_(new Date())) erro_('O prazo não pode ser antes de hoje.');
  return dt;
}
function entregasDe_(s) { try { return JSON.parse(s['Entregas'] || '[]') || []; } catch (e) { return []; } }
/** requisição e entrega de um documento S01 gravado no atendimento (e não estornada), ou null */
function entregaDoDoc_(doc) {
  const d = String(doc || '').trim().toUpperCase(); if (!/^RQ-/.test(d)) return null;
  const s = ler_(ABA.SOLIC).filter(function (x) { return d === String(x['Nº']).toUpperCase() || d.indexOf(String(x['Nº']).toUpperCase() + '-') === 0; })[0];
  const e = s && entregasDe_(s).filter(function (x) { return x.doc === d && !x.est; })[0];
  return e ? { rq: s['Nº'], doc: d } : null;
}
/**
 * Refaz os números de cada item e a etapa a partir das tarefas. opc: { cancelar: { código: q }, falta: { código: q }, posicao, entregas }
 * Etapa: Pedida | Pronta | Em falta (em aberto) · Entregue | Cancelada (fechada).
 */
function recalcularReq_(rq, eu, opc) {
  opc = opc || {};
  garantirColunas_(ABA.SOLIC);
  const s = solicitacao_(rq), ts = tarefasDe_(rq), agora = new Date(), tot = { res: 0, pronto: 0, ent: 0, canc: 0, falta: 0, pend: 0 };
  const soma = function (cod, f) { return arred_(ts.reduce(function (a, t) { return a + (t['Código'] === cod && String(t['Movimento'] || 'S01') === 'S01' ? f(t) : 0); }, 0)); };
  const aberta = function (t) { return TAREFA_ABERTA.indexOf(t['Status']) >= 0; };
  s.itens.forEach(function (i) {
    const c = i.codigo, base = i.aprovada != null ? num_(i.aprovada) : num_(i.q);
    i.res = soma(c, function (t) { return aberta(t) ? num_(t['Quantidade']) : 0; });
    i.pronto = soma(c, prontoDe_);
    // tarefa do modo antigo (sem PRONTOS e sem quantidade entregue): a confirmação já era a entrega
    i.ent = soma(c, function (t) { return t['Status'] !== 'Concluída' ? 0 : String(t['Local destino'] || '').trim() || String(t['Qtd entregue'] == null ? '' : t['Qtd entregue']) !== '' ? num_(t['Qtd entregue']) : num_(t['Qtd confirmada']); });
    i.canc = Math.min(arred_(num_(i.canc) + num_((opc.cancelar || {})[c])), base);
    i.falta = Math.min(arred_(num_(i.falta) + num_((opc.falta || {})[c])), base);
    i.pend = Math.max(arred_(base - i.ent - i.canc - i.falta - i.res - i.pronto), 0);
    delete i.dev;
    Object.keys(tot).forEach(function (k) { tot[k] = arred_(tot[k] + i[k]); });
  });
  const campos = { 'Itens': JSON.stringify(s.itens) };
  if (opc.entregas) campos['Entregas'] = JSON.stringify(opc.entregas);
  if (s['Status'] === 'Pendente') { campos['Etapa'] = 'Aguardando aprovação'; s.gravar(campos); s['Etapa'] = campos['Etapa']; return s; }
  const et = tot.pronto > 0 ? 'Pronta' : tot.res > 0 ? 'Pedida' : tot.pend > 0 ? 'Em falta' : tot.ent > 0 ? 'Entregue' : 'Cancelada';
  campos['Etapa'] = et;
  campos['Posição'] = et === 'Pronta' ? (opc.posicao || String(s['Posição'] || '')) : '';
  if (et === 'Pronta' || et === 'Entregue') {
    if (!s['Pronta em']) campos['Pronta em'] = agora;
    if (!s['Completa em']) campos['Completa em'] = agora; // o prazo é medido até aqui
  }
  if (et === 'Entregue') {
    campos['Status'] = 'Atendida'; campos['Atendida em'] = s['Atendida em'] || agora; campos['Atendida por'] = s['Atendida por'] || (eu ? eu.nome : '');
    campos['Documento'] = rq + (tot.canc > 0 || tot.falta > 0 ? ' (parcial)' : '');
  } else if (et === 'Cancelada') campos['Status'] = 'Cancelada';
  s.gravar(campos);
  Object.keys(campos).forEach(function (k) { s[k] = campos[k]; });
  return s;
}
function posicaoValida_(v) {
  const p = String(v || '').trim().toUpperCase(), ps = posicoesProntos_();
  if (!p) erro_('Informe a posição em PRONTOS.');
  if (ps.indexOf(p) < 0) erro_('Posição não cadastrada: ' + p + '. As posições são ' + ps.join(', ') + ' (Administração → Configurações).');
  return p;
}
/** ordem da fila: urgente, depois o prazo mais próximo, depois quem pediu antes */
function ordemFila_(a, b) {
  const u = function (s) { return s['Prioridade'] === 'Urgente' ? 0 : 1; }, t = function (v) { return fmtData_(v, true) || '9999'; };
  return u(a) - u(b) || t(a['Prazo']).localeCompare(t(b['Prazo'])) || t(a['Criada em']).localeCompare(t(b['Criada em'])) || String(a['Nº']).localeCompare(String(b['Nº']));
}
/** Reserva o saldo livre para o que falta nas requisições aprovadas (só = nº de uma requisição). Devolve os números atendidos. */
function reservarPendencias_(eu, so) {
  if (!tarefasReqLig_()) return [];
  const fila = ler_(ABA.SOLIC).filter(function (s) { return s['Status'] === 'Aprovada' && s['Etapa'] && (!so || s['Nº'] === so) && /"pend":(?!0[,}])/.test(String(s['Itens'])); }).sort(ordemFila_);
  if (!fila.length) return [];
  const ctx = contexto_(), out = [];
  fila.forEach(function (s) {
    const itens = JSON.parse(s['Itens']).filter(function (i) { return num_(i.pend) > 0 && ctx.mats[i.codigo]; });
    const plano = planejarTarefas_(itens.map(function (i) { return { codigo: i.codigo, quantidade: i.pend }; }), ctx, true);
    if (!plano.length) return;
    plano.forEach(function (p) { // o que foi reservado agora não serve para a próxima da fila
      ctx.saldo[p.codigo][p.local] = arred_(ctx.saldo[p.codigo][p.local] - p.q);
      if (ctx.lotes) lotesTirar_(ctx.lotes, p.codigo, p.local, p.q, { lote: p.lote, val: p.val, ent: p.ent }, { forcar: true });
    });
    criarTarefas_(plano, { requisicao: s['Nº'], pessoa: s['Retirar por'], destino: s['Destino'], observacao: s['Observação'], status: 'Aberta' }, eu);
    recalcularReq_(s['Nº'], eu);
    out.push(s['Nº']);
  });
  return out;
}

// ----- faltas: registro (aba Faltas), requisição nova e contagem
/** L = [{ rq, tipo: 'Sem saldo' | 'Divergência', codigo, local, lote, q }]. Divergência: o material fica retido naquele endereço até a contagem. */
function registrarFaltas_(L, eu) {
  if (!L.length) return [];
  garantirColunas_(ABA.FALTAS);
  const antes = ler_(ABA.FALTAS), mats = mapaMateriais_(), est = estado_(ler_(ABA.MOV)), pedeInv = sim_(cfgReq_('divergência pede inventário'));
  let n = proximoNum_(antes, 'Nº') - 1;
  const linhas = L.map(function (f) {
    const m = mats[f.codigo] || {}, div = f.tipo === 'Divergência';
    return { 'Nº': 'FT-' + String(++n).padStart(6, '0'), 'Registrada em': new Date(), 'Registrada por': eu.nome, 'Requisição': f.rq, 'Tipo': f.tipo, 'Código': f.codigo, 'Material': m['Descrição'] || '',
      'Unidade': m['Unidade'] || '', 'Local': f.local || '', 'Lote': f.lote || '', 'Quantidade': f.q, 'Saldo no sistema': div ? arred_(((est[f.codigo] || { locais: {} }).locais || {})[f.local] || 0) : 0,
      'Situação': !div ? 'Registrada' : pedeInv ? 'Aguardando contagem' : 'Sem contagem' };
  });
  anexar_(ABA.FALTAS, linhas);
  return linhas.map(function (l) { return l['Nº']; });
}
const FALTA_RETIDA = ['Aguardando contagem', 'Sem contagem', 'Em contagem'];
/** { 'código|endereço': nº da falta } — não entram na reserva nem na sugestão enquanto a divergência não for contada ou liberada */
function faltasRetidas_() {
  const r = {};
  ler_(ABA.FALTAS).forEach(function (f) { if (FALTA_RETIDA.indexOf(f['Situação']) >= 0) r[f['Código'] + '|' + String(f['Local']).trim().toUpperCase()] = f['Nº']; });
  return r;
}
function linhasFaltas_() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.FALTAS); if (!sh || sh.getLastRow() < 2) return [];
  const vals = sh.getDataRange().getValues(), cab = vals[0];
  return vals.slice(1).map(function (l, k) {
    const o = {}; cab.forEach(function (c, j) { o[c] = l[j]; });
    o.gravar = function (campos) { Object.keys(campos).forEach(function (c) { const j = cab.indexOf(c); if (j >= 0) { sh.getRange(k + 2, j + 1).setValue(campos[c]); o[c] = campos[c]; } }); };
    return o;
  });
}
/**
 * Acompanha as divergências. "Aguardando contagem" é a demanda que aparece em WMS → Inventário: quem abre é o inventariante (tratarFalta, acao 'abrir').
 * Inventário aberto que cobre o material no endereço (por qualquer caminho) = Em contagem; concluído = Encerrada; cancelado = volta a aguardar.
 */
function sincFaltas_() {
  const L = linhasFaltas_().filter(function (f) { return FALTA_RETIDA.indexOf(f['Situação']) >= 0; });
  if (!L.length) return;
  const st = {}; ler_(ABA.INV).forEach(function (i) { st[i['ID']] = i['Status']; });
  const mats = mapaMateriais_(), abertos = invAbertos_();
  L.forEach(function (f) {
    if (f['Situação'] === 'Em contagem') {
      const s = st[f['Inventário']];
      if (s === 'Concluído') { f.gravar({ 'Situação': 'Encerrada', 'Encerrada em': new Date(), 'Encerrada por': 'Inventário ' + f['Inventário'] }); return; }
      if (INV_ABERTO.indexOf(s) >= 0) return;
      f.gravar({ 'Situação': 'Aguardando contagem', 'Inventário': '' });
    }
    const id = bloqueioInv_(abertos, f['Código'], (mats[f['Código']] || {})['Família'], String(f['Local']).trim().toUpperCase(), null);
    if (id) f.gravar({ 'Situação': 'Em contagem', 'Inventário': id });
  });
}
/** dados: { numero, acao: 'contar' | 'abrir' | 'liberar', motivo } — pede a contagem, abre o inventário rotativo dela (só aquele material naquele endereço) ou libera sem contar */
function tratarFalta_(d, eu) {
  const f = linhasFaltas_().filter(function (x) { return String(x['Nº']).toUpperCase() === String(d.numero || '').trim().toUpperCase(); })[0];
  if (!f) erro_('Falta não encontrada: ' + d.numero);
  if (['Aguardando contagem', 'Sem contagem'].indexOf(f['Situação']) < 0) erro_('A falta ' + f['Nº'] + ' está ' + String(f['Situação']).toLowerCase() + '.');
  if (d.acao === 'contar') { f.gravar({ 'Situação': 'Aguardando contagem' }); return { ok: true }; }
  if (d.acao === 'abrir') {
    const id = abrirInventario_({ data: fmtData_(new Date()), tipo: 'Rotativo', locais: [f['Local']], materiais: [f['Código']], observacao: 'Falta ' + f['Nº'] + ' · ' + f['Requisição'] }, eu).id;
    f.gravar({ 'Situação': 'Em contagem', 'Inventário': id });
    return { ok: true, id: id };
  }
  if (eu.permissoes.indexOf('ajuste') < 0) erro_('Só quem ajusta o inventário libera o material sem contar.');
  if (!String(d.motivo || '').trim()) erro_('Informe o motivo.');
  f.gravar({ 'Situação': 'Encerrada', 'Encerrada em': new Date(), 'Encerrada por': eu.nome, 'Motivo': String(d.motivo).trim().slice(0, 300) });
  return { ok: true };
}
/** requisição aprovada: tenta reservar o que falta, registra o que não tem saldo e, se nada foi reservado e assim configurado, encerra */
function entrarNaFila_(rq, eu) {
  let s = recalcularReq_(rq, eu);
  if (s.itens.some(function (i) { return i.pend > 0; }) && reservarPendencias_(eu, rq).length) s = solicitacao_(rq);
  const F = s.itens.filter(function (i) { return num_(i.pend) > 0; });
  registrarFaltas_(F.map(function (i) { return { rq: rq, tipo: 'Sem saldo', codigo: i.codigo, q: i.pend }; }), eu);
  return s['Etapa'] === 'Em falta' ? fecharFalta_(rq, eu, false).s : s;
}
/**
 * Fim do atendimento: o que ainda falta sai desta requisição. Configuração "depois da falta":
 * Nova requisição = vai para uma requisição ligada a esta, em falta (se nada foi separado, esta mesma fica em falta) · Encerrar = fica só o registro.
 */
function fecharFalta_(rq, eu, separou) {
  const s = solicitacao_(rq), gera = faltaGeraReq_(), itens = s.itens.filter(function (i) { return num_(i.pend) > 0; });
  if (!itens.length || (gera && !separou)) return { s: s, nova: '' };
  const falta = {}; itens.forEach(function (i) { falta[i.codigo] = num_(i.pend); });
  let nova = '';
  if (gera) {
    nova = proximosDocs_(ler_(ABA.MOV)).novo(MOV.S01[3]);
    const c = function (k) { return s[k] == null ? '' : s[k]; };
    anexar_(ABA.SOLIC, [{ 'Nº': nova, 'Criada em': new Date(), 'Solicitante': s['Solicitante'], 'Retirar por': c('Retirar por'), 'Destino': s['Destino'], 'Observação': c('Observação'), 'Status': 'Aprovada',
      'Aprovador': c('Aprovador'), 'Decidida em': new Date(), 'Motivo da decisão': 'Falta da requisição ' + rq, 'Frente': c('Frente'), 'Prazo': c('Prazo'), 'Prioridade': c('Prioridade') || 'Normal',
      'Motivo da urgência': c('Motivo da urgência'), 'Origem': rq, 'Itens': JSON.stringify(itens.map(function (i) { return { codigo: i.codigo, desc: i.desc, un: i.un, q: falta[i.codigo], aprovada: falta[i.codigo] }; })) }]);
    recalcularReq_(nova, eu);
    linhasFaltas_().forEach(function (f) { if (f['Requisição'] === rq && !f['Nova requisição'] && falta[f['Código']]) f.gravar({ 'Nova requisição': nova }); });
  } else if (!separou) s.gravar({ 'Motivo da decisão': 'Encerrada com registro de falta' });
  return { s: recalcularReq_(rq, eu, { falta: falta }), nova: nova };
}

// ----- atender, entregar, cancelar e estornar
/** quem retira e a assinatura (antes de gravar qualquer coisa); devolve o nome como está no cadastro */
function aceite_(d, s) {
  if (!String(d.pessoa || '').trim()) erro_('Informe quem está retirando.');
  const quem = String(pessoaAtiva_(d.pessoa)['Nome']).trim(), para = String(s['Retirar por'] || '').trim();
  if (para && quem.toLowerCase() !== para.toLowerCase() && !sim_(cfgReq_('outra pessoa pode retirar'))) erro_('Só ' + para + ' pode retirar a requisição ' + s['Nº'] + '.');
  if (sim_(cfgReq_('assinatura na retirada')) && !d.assinatura) erro_('A retirada exige a assinatura de ' + quem + '.');
  if (d.assinatura && (String(d.assinatura).indexOf('data:image/png;base64,') !== 0 || String(d.assinatura).length > 48000)) erro_('Assinatura inválida. Peça para assinar de novo.');
  return quem;
}
function docEntrega_(s) { const n = entregasDe_(s).length; return s['Nº'] + (n ? '-' + (n + 1) : ''); }
/** baixa (S01) da requisição; itens no formato de movimentar_ */
function baixarReq_(s, itens, quem, d, eu, ignorar) {
  const g = { mov: 'S01', documento: docEntrega_(s), requisicao: s['Nº'], data: fmtData_(new Date()), pessoa: quem, destino: s['Destino'], frente: s['Frente'] || '', itens: itens, _prontos: true,
    observacao: String(d.observacao || s['Observação'] || '').slice(0, 500), confirmarArmz: d.confirmarArmz };
  if (d.assinatura) { g.assinatura = d.assinatura; g.declaracao = d.declaracao || ''; g.dispositivo = d.dispositivo || ''; }
  return movimentar_(g, eu, null, true, { ignorar: ignorar });
}
function transferirReq_(rq, itens, obs, eu, ignorar, confirmar) {
  const euT = Object.assign({}, eu, { permissoes: eu.permissoes.concat([MOV.T01[2]]) });
  return movimentar_({ mov: 'T01', requisicao: rq, data: fmtData_(new Date()), itens: itens, _prontos: true, confirmarArmz: confirmar, observacao: obs.slice(0, 500) }, euT, null, true, { ignorar: ignorar });
}
function itemTarefa_(t, q, local, destino) {
  const it = { codigo: t['Código'], quantidade: arred_(q), local: local }, lt = loteTarefa_(t);
  if (destino) it.localDestino = destino;
  if (lt) { it.lote = lt.lote; it.validade = lt.val; it.entradaLote = lt.ent; }
  return it;
}
/** o que sai de PRONTOS volta ao endereço de onde veio (ou ao escolhido): confere todos antes de gravar */
function destinoVolta_(t, escolhido) {
  const dest = String(escolhido || t['Local'] || '').trim().toUpperCase(), l = linhaDe_(ABA.LOCAIS, dest), m = mapaMateriais_()[t['Código']] || {};
  const dica = ' Escolha outro endereço para guardar ' + t['Material'] + '.';
  if (!l || LOCAIS_FORA_SAIDA[dest]) erro_('Endereço inválido: ' + (dest || '(vazio)') + '.' + dica);
  if (!sim_(l['Ativo'])) erro_('O endereço ' + dest + ' está inativo.' + dica);
  if (sim_(l['Bloqueio de entrada'])) erro_('O endereço ' + dest + ' está bloqueado para entrada.' + dica);
  const bl = bloqueioInv_(invAbertos_(), t['Código'], m['Família'], dest, null);
  if (bl) erro_(t['Material'] + ' em ' + dest + ' está em inventário (' + bl + ').' + dica);
  return dest;
}
/**
 * Atende a requisição de uma vez. dados: { numero, modo: 'entregar' | 'pronta', itens: [{ numero (tarefa), quantidade, motivo }], extras: [{ codigo, local, lote, validade, entradaLote, quantidade }],
 *   posicao, pessoa, assinatura, declaracao, dispositivo, observacao, confirmarArmz }
 * motivo quando separou menos: 'Não achei no endereço' (registra a falta) | 'Não precisa de tudo' (sai do pedido). extras = parte da falta achada em outro endereço.
 */
function atenderRequisicao_(d, eu) {
  const s = solicitacao_(d.numero), rq = s['Nº'], entregar = d.modo !== 'pronta', tem = function (p) { return eu.permissoes.indexOf(p) >= 0; };
  if (!tem('saida') && (entregar || !tem('tarefas'))) erro_('Seu perfil (' + eu.perfil + ') não tem permissão para ' + (entregar ? 'entregar' : 'separar') + ' a requisição.');
  if (s['Status'] !== 'Aprovada') erro_('A requisição ' + rq + ' está ' + String(s['Status']).toLowerCase() + '.');
  if (s['Etapa'] === 'Pronta') erro_('A requisição ' + rq + ' já está pronta: use Entregar.');
  const ts = linhasTarefas_().filter(function (t) { return t['Requisição'] === rq && String(t['Movimento'] || 'S01') === 'S01' && ['Aberta', 'Em execução'].indexOf(t['Status']) >= 0; });
  if (!ts.length) erro_('A requisição ' + rq + ' não tem material reservado para separar.');
  const porNum = {}; (d.itens || []).forEach(function (i) { porNum[String(i.numero).trim().toUpperCase()] = i; });
  if ((d.itens || []).length && (Object.keys(porNum).length !== ts.length || ts.some(function (t) { return !porNum[String(t['Nº']).toUpperCase()]; })))
    erro_('A reserva da requisição ' + rq + ' mudou enquanto a tela estava aberta. Feche e abra de novo.');
  const lin = [], canc = {}, falta = {}, faltas = [], itens = [];
  let total = 0;
  ts.forEach(function (t) {
    const p = porNum[String(t['Nº']).toUpperCase()] || {}, q = num_(t['Quantidade']), qc = p.quantidade === '' || p.quantidade == null ? q : num_(p.quantidade), cod = t['Código'];
    if (!(qc >= 0) || qc > q + 1e-9) erro_('Quantidade de ' + t['Material'] + ': de 0 a ' + q + ' ' + t['Unidade'] + '.');
    if (fracaoInvalida_(t['Unidade'], qc)) erro_('Quantidade de ' + t['Material'] + ' precisa ser inteira (' + t['Unidade'] + ').');
    const menos = arred_(q - qc), mot = menos > 1e-9 ? String(p.motivo || '').trim() : '', loc = String(t['Local']).trim().toUpperCase();
    if (menos > 1e-9 && mot !== MOT_FALTA && mot !== MOT_MENOS) erro_(t['Material'] + ': informe por que separou ' + qc + ' de ' + q + ' ' + t['Unidade'] + ' (' + MOT_FALTA + ' ou ' + MOT_MENOS + ').');
    if (mot === MOT_MENOS) canc[cod] = arred_((canc[cod] || 0) + menos);
    if (mot === MOT_FALTA) { falta[cod] = arred_((falta[cod] || 0) + menos); faltas.push({ rq: rq, tipo: 'Divergência', codigo: cod, local: loc, lote: t['Lote'] || '', q: menos }); }
    if (qc > 1e-9) { itens.push(itemTarefa_(t, qc, loc, entregar ? '' : LOCAL_PRONTOS)); total = arred_(total + qc); }
    lin.push({ t: t, q: arred_(qc), mot: mot });
  });
  const retidas = faltasRetidas_(), extras = (d.extras || []).filter(function (x) { return num_(x.quantidade) > 0; }), usado = {}, mats = mapaMateriais_();
  extras.forEach(function (x) {
    const loc = String(x.local || '').trim().toUpperCase(), q = num_(x.quantidade), m = mats[x.codigo] || {};
    if (LOCAIS_FORA_SAIDA[loc] || retidas[x.codigo + '|' + loc] || faltas.some(function (f) { return f.codigo === x.codigo && f.local === loc; })) erro_('O endereço ' + loc + ' não pode ser usado para ' + x.codigo + '.');
    if (fracaoInvalida_(m['Unidade'], q)) erro_('Quantidade de ' + m['Descrição'] + ' precisa ser inteira (' + m['Unidade'] + ').');
    usado[x.codigo] = arred_((usado[x.codigo] || 0) + q);
    if (usado[x.codigo] > (falta[x.codigo] || 0) + 1e-9) erro_('De outro endereço, ' + x.codigo + ' vai só até o que faltou (' + (falta[x.codigo] || 0) + ').');
    const it = { codigo: x.codigo, quantidade: arred_(q), local: loc };
    if (!entregar) it.localDestino = LOCAL_PRONTOS;
    if (x.entradaLote) { it.lote = x.lote || ''; it.validade = dataTxt_(x.validade); it.entradaLote = dataTxt_(x.entradaLote); }
    itens.push(it); total = arred_(total + q);
  });
  let quem = '', pos = '', r = { ids: [], documento: '' };
  if (total > 0) {
    if (entregar) quem = aceite_(d, s); else if (sim_(cfgReq_('posição em prontos'))) pos = posicaoValida_(d.posicao);
    const nums = ts.map(function (t) { return t['Nº']; });
    if (!entregar) garantirLocaisArmz_(eu, false, true);
    r = entregar ? baixarReq_(s, itens, quem, d, eu, nums) : transferirReq_(rq, itens, 'Separação da requisição ' + rq + (d.observacao ? ' | ' + d.observacao : ''), eu, nums, d.confirmarArmz);
    if (!r.ok) return r; // aviso de lote vencido: o site confirma e reenvia
  }
  // daqui para baixo tudo já foi validado
  const fim = function (q) { return { 'Status': 'Concluída', 'Qtd confirmada': q, 'Qtd entregue': entregar ? q : 0, 'Confirmada em': new Date(), 'Confirmada por': eu.nome, 'Documento': q > 0 ? r.documento : '', 'Local destino': !entregar && q > 0 ? LOCAL_PRONTOS : '' }; };
  const feitas = [];
  lin.forEach(function (x) { x.t.gravar(Object.assign(fim(x.q), { 'Motivo da diferença': x.mot, 'Responsável': x.t['Responsável'] || eu.nome })); if (x.q > 0) feitas.push({ t: x.t['Nº'], c: x.t['Código'], q: x.q }); });
  if (extras.length) {
    const ns = criarTarefas_(extras.map(function (x) { const m = mats[x.codigo]; return { codigo: x.codigo, desc: m['Descrição'], un: m['Unidade'], local: String(x.local).trim().toUpperCase(), lote: x.lote || '', val: dataTxt_(x.validade), ent: dataTxt_(x.entradaLote), q: arred_(num_(x.quantidade)) }; }),
      { requisicao: rq, pessoa: s['Retirar por'], destino: s['Destino'], observacao: 'Achado em outro endereço', status: 'Aberta' }, eu);
    linhasTarefas_().forEach(function (t) { const k = ns.indexOf(t['Nº']); if (k < 0) return; const q = num_(t['Quantidade']); t.gravar(Object.assign(fim(q), { 'Responsável': eu.nome })); feitas.push({ t: t['Nº'], c: t['Código'], q: q }); });
  }
  const nf = registrarFaltas_(faltas, eu), opc = { cancelar: canc, posicao: pos };
  if (entregar && total > 0) opc.entregas = entregasDe_(s).concat([{ doc: r.documento, em: fmtData_(new Date(), true), por: eu.nome, quem: quem, ass: !!d.assinatura, pos: '', itens: feitas }]);
  recalcularReq_(rq, eu, opc);
  const f = fecharFalta_(rq, eu, total > 0);
  return { ok: true, documento: r.documento, ids: r.ids, etapa: f.s['Etapa'], nova: f.nova, faltas: nf };
}
/**
 * Entrega do que ficou pronto: baixa (S01) saindo de PRONTOS. Retirou menos: o resto volta ao endereço e a requisição conclui.
 * dados: { numero, pessoa, itens: [{ codigo, quantidade }] (vazio = tudo), destinos: { tarefa: endereço }, observacao, assinatura, declaracao, dispositivo, confirmarArmz }
 */
function entregarRequisicao_(d, eu) {
  const s = solicitacao_(d.numero), rq = s['Nº'];
  if (s['Status'] !== 'Aprovada') erro_('A requisição ' + rq + ' está ' + String(s['Status']).toLowerCase() + '.');
  const ts = linhasTarefas_().filter(function (t) { return t['Requisição'] === rq && prontoDe_(t) > 0; });
  if (!ts.length) erro_('A requisição ' + rq + ' não tem material pronto para retirar.');
  const quem = aceite_(d, s), pede = {}, tudo = !(d.itens || []).length;
  (d.itens || []).forEach(function (i) { const q = num_(i.quantidade); if (q < 0) erro_('Quantidade inválida para ' + i.codigo + '.'); pede[i.codigo] = arred_((pede[i.codigo] || 0) + q); });
  if (tudo) ts.forEach(function (t) { pede[t['Código']] = arred_((pede[t['Código']] || 0) + prontoDe_(t)); });
  const itens = [], lin = [], volta = [], canc = {};
  ts.forEach(function (t) {
    const cod = t['Código'], tem = prontoDe_(t), q = arred_(Math.min(tem, pede[cod] || 0)), resto = arred_(tem - q);
    if (fracaoInvalida_(t['Unidade'], q)) erro_('Quantidade de ' + t['Material'] + ' precisa ser inteira (' + t['Unidade'] + ').');
    if (q > 0) { pede[cod] = arred_(pede[cod] - q); itens.push(itemTarefa_(t, q, LOCAL_PRONTOS)); }
    if (resto > 1e-9) { volta.push(itemTarefa_(t, resto, LOCAL_PRONTOS, destinoVolta_(t, (d.destinos || {})[t['Nº']]))); canc[cod] = arred_((canc[cod] || 0) + resto); }
    lin.push({ t: t, q: q, resto: resto });
  });
  Object.keys(pede).forEach(function (c) { if (pede[c] > 1e-9) erro_('Quantidade de ' + c + ' maior que a pronta.'); });
  if (!itens.length) erro_('Informe a quantidade entregue. Se ninguém vai retirar, cancele a requisição.');
  const nums = ts.map(function (t) { return t['Nº']; }), r = baixarReq_(s, itens, quem, d, eu, nums);
  if (!r.ok) return r;
  if (volta.length) transferirReq_(rq, volta, 'Resto não retirado da requisição ' + rq, eu, nums, true);
  lin.forEach(function (x) { x.t.gravar({ 'Qtd entregue': arred_(num_(x.t['Qtd entregue']) + x.q), 'Qtd devolvida': arred_(num_(x.t['Qtd devolvida']) + x.resto) }); });
  const es = entregasDe_(s).concat([{ doc: r.documento, em: fmtData_(new Date(), true), por: eu.nome, quem: quem, ass: !!d.assinatura, pos: s['Posição'] || '',
    itens: lin.filter(function (x) { return x.q > 0; }).map(function (x) { return { t: x.t['Nº'], c: x.t['Código'], q: x.q }; }) }]);
  return { ok: true, documento: r.documento, ids: r.ids, etapa: recalcularReq_(rq, eu, { cancelar: canc, entregas: es })['Etapa'], voltou: volta.length };
}
/** estorno da entrega, parte 1 (antes de gravar): para onde volta o que tinha saído de PRONTOS */
function prepararEstornoReq_(x) {
  const e = entregasDe_(solicitacao_(x.rq)).filter(function (y) { return y.doc === x.doc; })[0], volta = [];
  linhasTarefas_().forEach(function (t) {
    e.itens.forEach(function (i) { if (i.t === t['Nº'] && String(t['Local destino'] || '').trim().toUpperCase() === LOCAL_PRONTOS) volta.push(itemTarefa_(t, i.q, LOCAL_PRONTOS, destinoVolta_(t))); });
  });
  return volta;
}
/** parte 2: o material volta ao endereço de origem e a requisição fica encerrada como Estornada (não reabre) */
function desfazerEntrega_(x, volta, docEst, eu) {
  const s = solicitacao_(x.rq), es = entregasDe_(s), e = es.filter(function (y) { return y.doc === x.doc; })[0], est = {};
  e.est = docEst;
  linhasTarefas_().forEach(function (t) {
    e.itens.forEach(function (i) {
      if (i.t !== t['Nº']) return;
      const c = { 'Qtd entregue': arred_(num_(t['Qtd entregue']) - i.q) };
      if (String(t['Local destino'] || '').trim()) c['Qtd devolvida'] = arred_(num_(t['Qtd devolvida']) + i.q);
      t.gravar(c); est[i.c] = arred_((est[i.c] || 0) + i.q);
    });
  });
  if (volta.length) transferirReq_(x.rq, volta, 'Estorno ' + docEst + ' da requisição ' + x.rq + ': volta ao endereço', eu, [], true);
  s.itens.forEach(function (i) { const q = est[i.codigo] || 0; i.ent = Math.max(arred_(num_(i.ent) - q), 0); i.est = arred_(num_(i.est) + q); });
  const campos = { 'Itens': JSON.stringify(s.itens), 'Entregas': JSON.stringify(es) };
  if (s['Status'] === 'Atendida' && !es.some(function (y) { return !y.est; })) { campos['Status'] = 'Cancelada'; campos['Etapa'] = 'Estornada'; campos['Motivo da decisão'] = 'Entrega estornada (' + docEst + ')'; }
  s.gravar(campos);
}
/** cancela a requisição inteira; se já está pronta, quem cancela guarda o material e informa onde. itens: [{ numero (tarefa), destino }] */
function cancelarReqEtapas_(s, mot, d, eu) {
  const rq = s['Nº'], motivo = String(d.motivo || '').trim(), onde = {}; (d.itens || []).forEach(function (i) { onde[i.numero] = i.destino; });
  const ts = linhasTarefas_().filter(function (t) { return t['Requisição'] === rq && prontoDe_(t) > 0; });
  if (ts.length) {
    if (eu.permissoes.indexOf('tarefas') < 0 && eu.permissoes.indexOf('saida') < 0) erro_('O material da ' + rq + ' já está separado: peça ao almoxarifado para cancelar e guardar.');
    const volta = ts.map(function (t) { return itemTarefa_(t, prontoDe_(t), LOCAL_PRONTOS, destinoVolta_(t, onde[t['Nº']])); });
    transferirReq_(rq, volta, 'Requisição ' + rq + ' cancelada: volta ao endereço' + (motivo ? ' | ' + motivo : ''), eu, ts.map(function (t) { return t['Nº']; }), true);
    ts.forEach(function (t) { t.gravar({ 'Qtd devolvida': arred_(num_(t['Qtd devolvida']) + prontoDe_(t)) }); });
  }
  cancelarTarefasDaReq_(rq, 'Requisição cancelada' + (motivo ? ': ' + motivo : ''), eu);
  s.gravar({ 'Motivo da decisão': mot, 'Status': 'Aprovada' });
  const n0 = recalcularReq_(rq, eu), canc = {}; n0.itens.forEach(function (i) { canc[i.codigo] = i.pend; });
  return { ok: true, guardou: ts.length, etapa: recalcularReq_(rq, eu, { cancelar: canc })['Etapa'] };
}
// ---------------------------------------------------------------------------
// Ferramentas por unidade (patrimônio = código do material + nº sequencial, ex.: FEM-0001-01)
// ---------------------------------------------------------------------------
/**
 * Nova(s) unidade(s): { codigo, quantidade, serie, modelo, local, observacao, darEntrada, valorUnitario }
 * Editar: { patrimonio, serie, modelo, observacao }
 */
function salvarFerramenta_(d, eu) {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.FERR);
  if (d.patrimonio) {
    const lst = ler_(ABA.FERR).filter(function (u) { return String(u['Patrimônio']).toUpperCase() === String(d.patrimonio).toUpperCase(); });
    if (!lst.length) erro_('Patrimônio não encontrado.');
    exigirPermEmp_(eu, (mapaMateriais_()[lst[0]['Código']] || {})['Família']);
    atualizarUnidade_(d.patrimonio, { 'Nº de série': d.serie || '', 'Marca / modelo': d.modelo || '', 'Observação': d.observacao || '' }, eu);
    return { ok: true, patrimonios: [d.patrimonio] };
  }
  const mat = mapaMateriais_()[d.codigo];
  if (!mat) erro_('Material não encontrado.');
  if (!ehFerramenta_(mat['Família'])) erro_('Só materiais de famílias do tipo Ferramenta, EPC ou Equipamento de apoio têm patrimônio.');
  exigirPermEmp_(eu, mat['Família']);
  const n = Math.round(num_(d.quantidade));
  if (!(n >= 1 && n <= 200)) erro_('Quantidade de unidades entre 1 e 200.');
  const local = String(d.local || (fixosDe_()[String(d.codigo || '').trim().toUpperCase()] || [])[0] || LOCAL_PADRAO).trim().toUpperCase();
  const locais = {}; ler_(ABA.LOCAIS).forEach(function (l) { locais[String(l['Código']).trim().toUpperCase()] = sim_(l['Ativo']); });
  if (!locais[local]) erro_('Local não cadastrado ou inativo: ' + local);
  const existentes = ler_(ABA.FERR).filter(function (u) { return u['Código'] === d.codigo; });
  let max = 0;
  existentes.forEach(function (u) { const k = parseInt(String(u['Patrimônio']).split('-').pop().replace(/^P/i, ''), 10); if (!isNaN(k) && k > max) max = k; });
  const dig = max + n > 99 ? 3 : 2;
  const agora = new Date(), novos = [];
  for (let i = 1; i <= n; i++) {
    const p = d.codigo + '-P' + String(max + i).padStart(dig, '0');
    novos.push([p, d.codigo, mat['Descrição'], n === 1 ? (d.serie || '') : '', d.modelo || '', local, 'Disponível', d.observacao || '', agora, eu.nome, '', '', '']);
  }
  // sem entrada: as unidades precisam caber no que já está no estoque (saldo + emprestado - já cadastradas)
  if (!d.darEntrada) {
    const movs = ler_(ABA.MOV);
    const est = estado_(movs)[d.codigo] || { saldo: 0 };
    const ab = emprestimos_(movs);
    let emprestado = 0; Object.keys(ab).forEach(function (k) { if (ab[k].codigo === d.codigo) emprestado += ab[k].q; });
    const ativas = existentes.filter(function (u) { return u['Situação'] !== 'Baixada'; }).length;
    const livre = Math.round(est.saldo + emprestado - ativas);
    if (n > livre) erro_('O estoque de ' + d.codigo + ' comporta mais ' + Math.max(livre, 0) + ' unidade(s) (saldo ' + est.saldo + ' + emprestadas ' + emprestado + ' − já cadastradas ' + ativas + '). Marque "dar entrada" para lançar as novas unidades no estoque.');
  }
  // a entrada vem antes: se ela não puder ser gravada (erro ou aviso a confirmar), as unidades também não são
  let doc = '';
  if (d.darEntrada) {
    const r = movimentar_({ mov: 'E02', confirmarArmz: d.confirmarArmz, data: fmtData_(agora), fornecedor: 'Cadastro de patrimônio', observacao: 'Unidades ' + novos[0][0] + (n > 1 ? ' a ' + novos[n - 1][0] : ''),
      itens: [{ codigo: d.codigo, quantidade: n, valorUnitario: num_(d.valorUnitario), local: local }] }, eu, null, false, { direto: true });
    if (!r.ok) return r;
    doc = r.documento;
  }
  sh.getRange(sh.getLastRow() + 1, 1, novos.length, novos[0].length).setValues(novos);
  return { ok: true, patrimonios: novos.map(function (l) { return l[0]; }), documento: doc };
}

/** Inspeção / calibração / teste de uma unidade: { patrimonio, data, resultado: 'Aprovado'|'Reprovado', certificado, executante, proxima?, observacao } */
function registrarInspecao_(d, eu) {
  const movs = ler_(ABA.MOV);
  const u = unidades_(movs)[String(d.patrimonio || '').trim().toUpperCase()];
  if (!u) erro_('Patrimônio não encontrado.');
  if (u.situacao === 'Baixada') erro_(u.patrimonio + ' está baixada.');
  const mat = mapaMateriais_()[u.codigo] || {};
  exigirPermEmp_(eu, mat['Família']);
  const tipo = String(mat['Controle periódico'] || '');
  const per = num_(mat['Periodicidade (dias)']);
  if (!tipo || tipo === 'Não tem' || !(per > 0)) erro_(u.codigo + ' não tem controle periódico. Configure em WMS → Materiais (controle periódico e periodicidade).');
  const data = parseData_(d.data);
  if (!data) erro_('Informe a data da ' + tipo.toLowerCase() + '.');
  if (data > new Date()) erro_('A data não pode ser futura.');
  if (['Aprovado', 'Reprovado'].indexOf(d.resultado) < 0) erro_('Informe o resultado (Aprovado ou Reprovado).');
  let prox = '';
  if (d.resultado === 'Aprovado') {
    prox = d.proxima ? parseData_(d.proxima) : new Date(data.getTime() + per * 86400000);
    if (!prox || prox <= data) erro_('Próxima ' + tipo.toLowerCase() + ' inválida.');
  }
  garantirColunas_(ABA.FERR);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.INSP);
  const id = 'IP-' + String(proximoNum_(ler_(ABA.INSP), 'ID')).padStart(6, '0');
  sh.appendRow([id, new Date(), u.patrimonio, u.codigo, tipo, data, d.resultado, String(d.certificado || '').trim(), String(d.executante || '').trim(), prox, String(d.observacao || '').trim(), eu.nome]);
  const campos = { 'Última inspeção': data, 'Próxima inspeção': prox, 'Certificado': String(d.certificado || '').trim() };
  let aviso = '';
  if (d.resultado === 'Reprovado') {
    if (u.emprestimo) aviso = u.patrimonio + ' está emprestada (' + u.emprestimo.doc + '): fica bloqueada para novo empréstimo; registre a devolução e coloque em manutenção.';
    else { campos['Situação'] = 'Em manutenção'; campos['Motivo da situação'] = tipo + ' reprovada em ' + Utilities.formatDate(data, tz_(), 'dd/MM/yyyy') + (d.observacao ? ': ' + d.observacao : ''); }
  }
  atualizarUnidade_(u.patrimonio, campos, eu);
  return { ok: true, id: id, proxima: prox ? Utilities.formatDate(prox, tz_(), 'yyyy-MM-dd') : '', aviso: aviso };
}

/** Produto químico: { codigo, quimico, obrigatoria } — marca o material (a FDS em si é enviada por fds.js) */
function salvarQuimico_(d, eu) {
  const cod = String(d.codigo || '').trim().toUpperCase();
  if (!cod) erro_('Escolha o material.');
  garantirColunas_(ABA.MATERIAIS);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MATERIAIS);
  const v = sh.getDataRange().getValues(), cab = v[0];
  const i = v.findIndex(function (l, k) { return k > 0 && String(l[0]).trim().toUpperCase() === cod; });
  if (i < 1) erro_('Material não encontrado: ' + cod + '.');
  const iq = cab.indexOf('Produto químico'), io = cab.indexOf('FDS obrigatória');
  sh.getRange(i + 1, iq + 1).setValue(d.quimico ? 'Sim' : 'Não');
  sh.getRange(i + 1, io + 1).setValue(d.quimico && d.obrigatoria ? 'Sim' : 'Não');
  return { ok: true };
}

/** Modelo de checklist do empréstimo: { modelo, original, usarEm, obrigatorio, ativo, perguntas: [{ t, tipo: ok|okna|foto, se: bloqueia|obs|registra }] } */
function salvarChecklistModelo_(d, eu) {
  const nome = String(d.modelo || '').trim().slice(0, 80);
  if (!nome) erro_('Informe o nome do modelo.');
  if (nome === 'Não usa') erro_('Nome reservado.');
  const pergs = (Array.isArray(d.perguntas) ? d.perguntas : []).map(function (q) {
    return { t: String(q.t || '').trim().slice(0, 160), tipo: ['ok', 'okna', 'foto'].indexOf(q.tipo) >= 0 ? q.tipo : 'ok', se: ['bloqueia', 'obs', 'registra'].indexOf(q.se) >= 0 ? q.se : 'registra' };
  }).filter(function (q) { return q.t; }).slice(0, 60);
  if (!pergs.length) erro_('Inclua pelo menos uma pergunta.');
  garantirColunas_(ABA.CHK_MOD);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.CHK_MOD);
  const v = sh.getDataRange().getValues();
  const orig = String(d.original || '').trim();
  const achar = function (n) { return v.findIndex(function (l, k) { return k > 0 && String(l[0]).trim().toLowerCase() === n.toLowerCase(); }); };
  if ((!orig || orig.toLowerCase() !== nome.toLowerCase()) && achar(nome) > 0) erro_('Já existe um modelo chamado ' + nome + '.');
  const linha = [nome, d.usarEm === 'Só devolução' ? 'Só devolução' : 'Entrega e devolução', d.obrigatorio === false ? 'Não' : 'Sim', JSON.stringify(pergs), d.ativo === false ? 'Não' : 'Sim', new Date(), eu.nome];
  const i = orig ? achar(orig) : -1;
  if (i > 0) {
    sh.getRange(i + 1, 1, 1, linha.length).setValues([linha]);
    if (orig !== nome) {
      // renomeado: materiais e famílias que usavam o nome antigo passam ao novo
      [[ABA.MATERIAIS, 'Checklist digital'], [ABA.FAMILIAS, 'Checklist padrão']].forEach(function (x) {
        garantirColunas_(x[0]);
        const s2 = SpreadsheetApp.getActive().getSheetByName(x[0]), v2 = s2.getDataRange().getValues(), k = v2[0].indexOf(x[1]);
        if (k >= 0) v2.forEach(function (l, r) { if (r > 0 && String(l[k]).trim() === orig) s2.getRange(r + 1, k + 1).setValue(nome); });
      });
    }
  } else sh.appendRow(linha);
  return { ok: true };
}

/** Tamanho de etiqueta (gerador único): { id?, nome, tipo, largura, altura, midia, dpi, campos[], padrao, ativo, formato (folha adesiva: inteira | compacta | micro) } */
function salvarTamanhoEtiqueta_(d, eu) {
  const nome = String(d.nome || '').trim().slice(0, 60);
  if (!nome) erro_('Informe o nome do tamanho.');
  const tipo = ['material', 'patrimonio', 'endereco'].indexOf(d.tipo) >= 0 ? d.tipo : erro_('Tipo de etiqueta inválido.');
  const midia = ['a4', 'rolo', 'zebra', 'folha'].indexOf(d.midia) >= 0 ? d.midia : erro_('Escolha onde imprimir.');
  const w = Number(d.largura), h = Number(d.altura);
  if (!(w >= 15 && w <= 200) || !(h >= 10 && h <= 150)) erro_('Largura entre 15 e 200 mm e altura entre 10 e 150 mm.');
  if (midia === 'a4' && (w > 194 || h > 281)) erro_('No A4 a etiqueta cabe até 194 × 281 mm.');
  const formato = midia !== 'folha' ? '' : ['compacta', 'micro'].indexOf(d.formato) >= 0 ? d.formato : 'inteira';
  const dpi = midia === 'zebra' ? (Number(d.dpi) === 300 ? 300 : 203) : '';
  const campos = (Array.isArray(d.campos) ? d.campos : []).map(String).filter(function (c) { return /^[a-z0-9]{1,12}$/.test(c); }).slice(0, 12);
  garantirColunas_(ABA.TAM_ETQ);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.TAM_ETQ);
  let v = sh.getDataRange().getValues();
  // folha adesiva de fábrica: só existe no site até a 1ª gravação do tipo; aqui vira cadastro (mesmos IDs do site) e é o padrão
  if (!v.some(function (l, k) { return k > 0 && String(l[2]) === tipo && String(l[5]) === 'folha'; })) {
    v.forEach(function (l, k) { if (k > 0 && String(l[2]) === tipo && String(l[8]) === 'Sim') sh.getRange(k + 1, 9).setValue('Não'); });
    const fab = [['P-' + tipo + '-folha', 'Folha adesiva', 99, 'Sim', 'inteira', 25.4]];
    if (tipo === 'patrimonio') fab.push(['P-' + tipo + '-folha-compacta', 'Folha adesiva compacta', 49.5, 'Não', 'compacta', 25.4], ['P-' + tipo + '-folha-micro', 'Folha adesiva micro', 30, 'Não', 'micro', 20]);
    fab.forEach(function (f) { sh.appendRow([f[0], f[1], tipo, f[2], f[5], 'folha', '', '[]', f[3], 'Sim', new Date(), 'Sistema (tamanhos de fábrica)', f[4]]); });
    v = sh.getDataRange().getValues();
  }
  let i = d.id ? v.findIndex(function (l, k) { return k > 0 && String(l[0]) === String(d.id); }) : -1;
  if (v.some(function (l, k) { return k > 0 && k !== i && String(l[2]) === tipo && String(l[1]).trim().toLowerCase() === nome.toLowerCase() && String(l[9]) !== 'Não'; })) erro_('Já existe um tamanho chamado ' + nome + ' para este tipo.');
  const id = i > 0 ? String(v[i][0]) : 'TE-' + ('000' + (v.length)).slice(-4) + '-' + Utilities.getUuid().slice(0, 4);
  const padrao = d.padrao === true && d.ativo !== false;
  const linha = [id, nome, tipo, Math.round(w * 10) / 10, Math.round(h * 10) / 10, midia, dpi, JSON.stringify(campos), padrao ? 'Sim' : 'Não', d.ativo === false ? 'Não' : 'Sim', new Date(), eu.nome, formato];
  if (padrao) v.forEach(function (l, k) { if (k > 0 && k !== i && String(l[2]) === tipo && String(l[8]) === 'Sim') sh.getRange(k + 1, 9).setValue('Não'); });
  if (i > 0) sh.getRange(i + 1, 1, 1, linha.length).setValues([linha]); else sh.appendRow(linha);
  return { ok: true, id: id };
}

/** Equipe / frente de trabalho: { frente, descricao, ativo, novo } */
function salvarFrente_(d, eu) {
  const nome = String(d.frente || '').trim();
  if (!nome) erro_('Informe o nome da equipe / frente.');
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.FRENTES);
  const vals = sh.getDataRange().getValues();
  const idx = vals.findIndex(function (l, k) { return k > 0 && String(l[0]).trim().toLowerCase() === nome.toLowerCase(); });
  if (d.novo && idx > 0) erro_('Já existe a equipe / frente ' + nome + '.');
  if (idx > 0) sh.getRange(idx + 1, 2, 1, 2).setValues([[String(d.descricao || '').trim(), d.ativo === false ? 'Não' : 'Sim']]);
  else sh.appendRow([nome, String(d.descricao || '').trim(), 'Sim', new Date(), eu ? eu.nome : '']);
  return { ok: true, frente: nome };
}

/** { patrimonio, situacao: 'Disponível' | 'Em manutenção' | 'Baixada', justificativa } */
function situacaoFerramenta_(d, eu) {
  const movs = ler_(ABA.MOV);
  const u = unidades_(movs)[String(d.patrimonio || '').toUpperCase()];
  if (!u) erro_('Patrimônio não encontrado.');
  exigirPermEmp_(eu, (mapaMateriais_()[u.codigo] || {})['Família']);
  if (['Disponível', 'Em manutenção', 'Baixada'].indexOf(d.situacao) < 0) erro_('Situação inválida.');
  if (u.situacao === 'Baixada') erro_(u.patrimonio + ' já está baixada. Para desfazer, estorne a baixa em Movimentações.');
  if (u.emprestimo) erro_(u.patrimonio + ' está emprestada (' + u.emprestimo.doc + '). Registre a devolução antes.');
  if (!String(d.justificativa || '').trim()) erro_('Informe o motivo.');
  if (d.situacao === 'Baixada') {
    // sai do estoque como sucata (D01) e a unidade fica baixada
    const r = movimentar_({ mov: 'D01', data: fmtData_(new Date()), justificativa: d.justificativa,
      itens: [{ codigo: u.codigo, quantidade: 1, patrimonio: u.patrimonio, local: u.local }] }, eu);
    if (!r.ok) return r;
    return { ok: true, documento: r.documento };
  }
  atualizarUnidade_(u.patrimonio, { 'Situação': d.situacao, 'Motivo da situação': d.justificativa }, eu);
  return { ok: true };
}

/** dados: { data, familia, observacao, itens: [{ codigo, contado, justificativa }] } */
// ---------------------------------------------------------------------------
// Cadastros
// ---------------------------------------------------------------------------
function salvarMaterial_(d, eu) {
  garantirColunas_(ABA.MATERIAIS);
  const descricao = String(d.descricao || '').trim().toUpperCase();
  if (!descricao) erro_('Informe a descrição do material.');
  if (!d.familia) erro_('Informe a família.');
  if (!String(d.unidade || '').trim()) erro_('Informe a unidade (UN, L, KG, PCT...).');
  const fam = ler_(ABA.FAMILIAS).filter(function (f) { return f['Família'] === d.familia; })[0];
  if (!fam) erro_('Família não cadastrada: ' + d.familia);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MATERIAIS);
  const mats = ler_(ABA.MATERIAIS);
  const dup = mats.filter(function (m) { return m['Código'] !== d.codigo && String(m['Descrição']).trim().toLowerCase() === descricao.toLowerCase(); })[0];
  if (dup) erro_('Já existe material com essa descrição: ' + dup['Código']);
  const valores = {
    'Descrição': descricao, 'Família': d.familia, 'Unidade': String(d.unidade).trim().toUpperCase(),
    'Local': '', 'Estoque mínimo': num_(d.minimo), 'Estoque máximo': num_(d.maximo),
    'Prazo de reposição (dias)': d.prazo === '' || d.prazo == null ? '' : num_(d.prazo),
    'Controla validade': sim_(d.validade) ? 'Sim' : 'Não', 'Ativo': d.ativo === false ? 'Não' : 'Sim',
    'Observação': d.observacao || '', 'CA padrão': String(d.ca || '').trim()
  };
  if (d.checklist !== undefined) {
    const nm = String(d.checklist || '').trim();
    if (nm && nm !== 'Não usa' && !ler_(ABA.CHK_MOD).some(function (m) { return String(m['Modelo']).trim() === nm; })) erro_('Modelo de checklist não encontrado: ' + nm + '.');
    valores['Checklist digital'] = nm;
    garantirColunas_(ABA.MATERIAIS);
  }
  if (d.controle !== undefined) {
    const ctl = ['Calibração', 'Inspeção', 'Teste'].indexOf(d.controle) >= 0 ? d.controle : '';
    const per = Math.round(num_(d.periodicidade));
    if (ctl && !(per >= 1 && per <= 3650)) erro_('Informe a periodicidade da ' + ctl.toLowerCase() + ' em dias (1 a 3650).');
    valores['Controle periódico'] = ctl; valores['Periodicidade (dias)'] = ctl ? per : '';
    garantirColunas_(ABA.MATERIAIS);
  }
  if (d.armaz !== undefined && d.armaz !== null) {
    Object.assign(valores, armzMaterial_(d.armaz, valores['Controla validade'] === 'Sim'));
    garantirColunas_(ABA.MATERIAIS);
  } else if (d.codigo && valores['Controla validade'] === 'Não') {
    const at = mats.filter(function (m) { return m['Código'] === d.codigo; })[0] || {};
    if (String(at['Controle de saída'] || '').toUpperCase() === 'FEFO') erro_('O controle de saída deste material é FEFO, que usa a validade. Troque para FIFO antes de desmarcar a validade.');
  }
  let higAlvo = '';
  if (d.higienizavel !== undefined) {
    const cod = String(d.codigo || ''), v = String(d.voltaComo || '').trim().toUpperCase(), sou = sim_(d.higienizavel) && ehEPI_(d.familia);
    const usam = cod ? mats.filter(function (m) { return m['Código'] !== cod && voltaComo_(m) === cod; }) : [];
    valores['Higienizável'] = sou ? 'Sim' : 'Não'; valores['Volta como'] = '';
    if (usam.length && (!sou || (v && v !== cod))) erro_(cod + ' é o código com que ' + usam.map(function (m) { return m['Código']; }).join(', ') + ' volta da higienização: ele precisa continuar higienizável e voltar como ele mesmo.');
    if (sou && d.criarHig && usam.length) erro_(cod + ' já é o código higienizado de ' + usam.map(function (m) { return m['Código']; }).join(', ') + ': ele volta como ele mesmo.');
    if (sou && v && v !== cod && !d.criarHig) {
      const al = mats.filter(function (m) { return m['Código'] === v; })[0];
      if (!al) erro_('Volta como: material não encontrado: ' + v + '.');
      if (!ehEPI_(al['Família']) || !sim_(al['Ativo'])) erro_('Volta como: ' + v + ' precisa ser um EPI ativo.');
      if (String(al['Unidade']).trim().toUpperCase() !== valores['Unidade']) erro_('Volta como: ' + v + ' é em ' + al['Unidade'] + ' e este material é em ' + valores['Unidade'] + '.');
      if (voltaComo_(al) && voltaComo_(al) !== v) erro_('Volta como: ' + v + ' já volta como ' + voltaComo_(al) + '. Escolha o código final.');
      const caA = String(al['CA padrão'] || '').trim();
      if (caA && valores['CA padrão'] && caA !== valores['CA padrão']) erro_('Volta como: ' + v + ' é do CA ' + caA + ' e este material é do CA ' + valores['CA padrão'] + '. Cadastre um higienizado para este CA.');
      valores['Volta como'] = v; higAlvo = v;
    }
  }
  if (valores['CA padrão'] && !ler_(ABA.CAS).some(function (c) { return String(c['CA']).trim() === valores['CA padrão']; })) erro_('CA ' + valores['CA padrão'] + ' não cadastrado (Cadastros → CAs).');
  if (d.codigo && ehEPI_(d.familia)) {
    const atual = mats.filter(function (m) { return m['Código'] === d.codigo; })[0] || {};
    const caAntes = String(atual['CA padrão'] || '').trim();
    const usados = {};
    ler_(ABA.MOV).forEach(function (m) { if (m['Código'] === d.codigo && m['Status'] !== 'Estornado' && String(m['CA'] || '').trim()) usados[String(m['CA']).trim()] = true; });
    const outro = Object.keys(usados).filter(function (c) { return c !== valores['CA padrão']; })[0];
    if (caAntes !== valores['CA padrão'] && outro) erro_('Este material já tem movimentações com o CA ' + outro + '. Cada CA / fabricante é um material próprio: para o CA ' + (valores['CA padrão'] || '(vazio)') + ', cadastre outro código.');
  }
  if (d.ultimoCusto !== undefined && d.ultimoCusto !== '' && d.ultimoCusto !== null) {
    const atual = d.codigo ? (mats.filter(function (m) { return m['Código'] === d.codigo; })[0] || {}) : {};
    const v = Math.round(num_(d.ultimoCusto) * 100) / 100;
    if (v < 0) erro_('Último custo inválido.');
    if (Math.abs(v - num_(atual['Último custo'])) > 0.004) {
      valores['Último custo'] = v; valores['Data do último custo'] = new Date();
      valores['Origem do custo'] = 'Informado no cadastro por ' + (eu ? eu.nome : '');
    }
  }
  if (d.codigo) {
    const vals = sh.getDataRange().getValues();
    const cab = vals[0];
    const linha = vals.findIndex(function (l) { return l[0] === d.codigo; });
    if (linha < 1) erro_('Material não encontrado: ' + d.codigo);
    if (vals[linha][cab.indexOf('Família')] !== d.familia) erro_('Não é possível mudar a família de um material já cadastrado (o código depende dela).');
    const criado = criarHigienizado_(d, d.codigo, valores, mats, eu);
    Object.keys(valores).forEach(function (c) { if (cab.indexOf(c) >= 0) sh.getRange(linha + 1, cab.indexOf(c) + 1).setValue(valores[c]); });
    marcarHigienizado_(higAlvo, d.custoHig, eu);
    return { ok: true, codigo: d.codigo, higienizado: criado };
  }
  // Código TIPO-MODELO-VARIAÇÃO (ex.: BOT-001-42): o modelo é o produto (fabricante/referência/CA); a variação é tamanho ou cor.
  const prefixo = String(fam['Prefixo']).trim().toUpperCase();
  const vari = String(d.variacao || '').trim().toUpperCase();
  if (vari && (!/^[A-Z0-9]{1,3}$/.test(vari) || /^P\d+$/.test(vari))) erro_('Variação inválida: use até 3 letras ou números (ex.: 42, G, XXG, AZ).');
  let base;
  if (d.modelo) {
    base = String(d.modelo).trim().toUpperCase();
    if (base.split('-')[0] !== prefixo) erro_('O modelo ' + base + ' não é da família ' + d.familia + '.');
    if (!mats.some(function (m) { return modeloDe_(m['Código']) === base; })) erro_('Modelo não encontrado: ' + base + '.');
    if (!vari) erro_('Informe a variação (tamanho ou cor) para incluir no modelo ' + base + '.');
  } else {
    let max = 0;
    mats.forEach(function (m) { const p = String(m['Código']).split('-'); if (p[0] === prefixo) max = Math.max(max, parseInt(p[1], 10) || 0); });
    base = prefixo + '-' + String(max + 1).padStart(3, '0');
  }
  const codigo = base + (vari ? '-' + vari : '');
  if (mats.some(function (m) { return m['Código'] === codigo; })) erro_('Já existe o código ' + codigo + '.');
  valores['Código'] = codigo;
  valores['Cadastrado em'] = new Date();
  valores['Cadastrado por'] = eu ? eu.nome : '';
  garantirColunas_(ABA.MATERIAIS);
  const criado = criarHigienizado_(d, codigo, valores, mats, eu);
  anexar_(ABA.MATERIAIS, [valores]); // pelo nome da coluna: a ordem no banco pode ser outra
  marcarHigienizado_(higAlvo, d.custoHig, eu);
  return { ok: true, codigo: codigo, higienizado: criado };
}

/**
 * Cria o código do usado higienizado junto com o cadastro do novo e preenche valores['Volta como']. Confere tudo antes de gravar.
 * d.criarHig = { familia, descricao, tamanhos: 'todos' (um código só para o modelo) ou 'cada' (um por tamanho, no mesmo modelo higienizado) }
 */
function criarHigienizado_(d, codigo, valores, mats, eu) {
  const h = d.criarHig; if (!h || valores['Higienizável'] !== 'Sim') return '';
  const pre = 'Item higienizado: ', desc = String(h.descricao || '').trim().toUpperCase(), familia = h.familia || d.familia;
  if (!desc) erro_(pre + 'informe a descrição.');
  const dup = mats.filter(function (m) { return String(m['Descrição']).trim().toUpperCase() === desc; })[0];
  if (dup) erro_(pre + 'já existe material com essa descrição (' + dup['Código'] + '). Escolha "Usar um já cadastrado" ou mude a descrição.');
  if (desc === valores['Descrição']) erro_(pre + 'a descrição precisa ser diferente da do material novo.');
  const fam = ler_(ABA.FAMILIAS).filter(function (f) { return f['Família'] === familia; })[0];
  if (!fam || !ehEPI_(familia) || !sim_(fam['Ativo'])) erro_(pre + 'escolha uma família de EPI ativa.');
  if (num_(d.custoHig) < 0) erro_(pre + 'custo inválido.');
  const pf = String(fam['Prefixo']).trim().toUpperCase(), partes = codigo.split('-'), vari = h.tamanhos === 'cada' ? partes.slice(2).join('-') : '', modelo = modeloDe_(codigo);
  // outro tamanho do mesmo modelo já tem higienizado por tamanho: entra no mesmo modelo dele
  const irmao = vari ? mats.filter(function (m) { const v = voltaComo_(m); return m['Código'] !== codigo && modeloDe_(m['Código']) === modelo && v && v !== m['Código'] && v.split('-')[0] === pf && v.split('-').length > 2; })[0] : null;
  let base = irmao ? modeloDe_(voltaComo_(irmao)) : '';
  if (!base) {
    let max = 0;
    mats.concat([{ 'Código': codigo }]).forEach(function (m) { const p = String(m['Código']).split('-'); if (p[0] === pf) max = Math.max(max, parseInt(p[1], 10) || 0); });
    base = pf + '-' + String(max + 1).padStart(3, '0');
  }
  const cod = base + (vari ? '-' + vari : '');
  if (mats.some(function (m) { return m['Código'] === cod; })) erro_(pre + 'já existe o código ' + cod + '. Escolha "Usar um já cadastrado".');
  const custo = Math.round(num_(d.custoHig) * 100) / 100, novo = {
    'Código': cod, 'Descrição': desc, 'Família': familia, 'Unidade': valores['Unidade'], 'Local': '', 'Estoque mínimo': 0, 'Estoque máximo': 0, 'Prazo de reposição (dias)': '',
    'Controla validade': 'Não', 'Ativo': 'Sim', 'Observação': 'Higienizado de ' + (vari || partes.length < 3 ? codigo : modelo), 'CA padrão': valores['CA padrão'], 'Higienizável': 'Sim', 'Volta como': '',
    'Cadastrado em': new Date(), 'Cadastrado por': eu ? eu.nome : '' };
  ['Altura (m)', 'Largura (m)', 'Profundidade (m)', 'Volume (m³)', 'Peso (kg)'].forEach(function (c) { if (valores[c] !== undefined) novo[c] = valores[c]; });
  if (custo > 0) { novo['Último custo'] = custo; novo['Data do último custo'] = new Date(); novo['Origem do custo'] = 'Custo da higienização informado por ' + (eu ? eu.nome : ''); }
  anexar_(ABA.MATERIAIS, [novo]);
  valores['Volta como'] = cod;
  return cod;
}

/** o código de higienizado também é higienizável (volta como ele mesmo); o último custo dele é o custo da higienização */
function marcarHigienizado_(codigo, custo, eu) {
  if (!codigo) return;
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.MATERIAIS), vals = sh.getDataRange().getValues(), cab = vals[0];
  const i = vals.findIndex(function (l, k) { return k > 0 && l[cab.indexOf('Código')] === codigo; }); if (i < 1) return;
  const campos = { 'Higienizável': 'Sim', 'Volta como': '' }, v = Math.round(num_(custo) * 100) / 100;
  if (custo !== undefined && custo !== null && custo !== '' && v >= 0 && Math.abs(v - num_(vals[i][cab.indexOf('Último custo')])) > 0.004) {
    campos['Último custo'] = v; campos['Data do último custo'] = new Date(); campos['Origem do custo'] = 'Custo da higienização informado por ' + (eu ? eu.nome : '');
  }
  Object.keys(campos).forEach(function (c) { const k = cab.indexOf(c); if (k >= 0) sh.getRange(i + 1, k + 1).setValue(campos[c]); });
}

/** Modelo de um código TIPO-MODELO-VARIAÇÃO: BOT-001-42 → BOT-001; OCU-004 → OCU-004. */
function modeloDe_(codigo) { return String(codigo || '').split('-').slice(0, 2).join('-'); }

/** dados: { ca, tipo, fabricante, descricao, validade (aaaa-mm-dd), preco, base, ativo, novo } */
function salvarCA_(d) {
  const ca = String(d.ca || '').trim();
  if (!/^\d{1,7}$/.test(ca)) erro_('Número de CA inválido (só números).');
  if (!ehEPI_(d.tipo)) erro_('Escolha o tipo de EPI (família que começa com "EPI").');
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.CAS);
  const vals = sh.getDataRange().getValues();
  const idx = vals.findIndex(function (l, k) { return k > 0 && String(l[0]).trim() === ca; });
  if (d.novo && idx > 0) erro_('O CA ' + ca + ' já está cadastrado.');
  const linha = [ca, d.tipo, String(d.fabricante || '').trim(), String(d.descricao || '').trim(), parseData_(d.validade) || '',
    num_(d.preco), String(d.base || '').trim(), d.ativo === false ? 'Não' : 'Sim'];
  if (idx > 0) sh.getRange(idx + 1, 1, 1, linha.length).setValues([linha]); else sh.appendRow(linha);
  return { ok: true, ca: ca };
}

/** dados: { ids: ['A000001', ...] } → { assinaturas: { id: { pessoa, data, imagem, declaracao, registradoPor } } } */
function assinaturas_(d) {
  const ids = (d.ids || []).slice(0, 200);
  const out = {};
  ler_(ABA.ASSINATURAS).forEach(function (a) {
    if (ids.indexOf(a['ID']) >= 0) out[a['ID']] = { pessoa: a['Pessoa'], data: a['Registrado em'], imagem: a['Assinatura'], declaracao: a['Declaração'], registradoPor: a['Registrado por'] };
  });
  return { ok: true, assinaturas: out };
}

function salvarPessoa_(d) {
  const nome = String(d.nome || '').trim().toUpperCase();
  if (!nome) erro_('Informe o nome.');
  return upsert_(ABA.PESSOAS, 'Nome', nome, [nome, String(d.matricula || '').trim(), String(d.funcao || '').trim().toUpperCase(), d.ativo === false ? 'Não' : 'Sim']);
}

function salvarFamilia_(d) {
  const nome = String(d.familia || '').trim();
  const pre = String(d.prefixo || '').trim().toUpperCase();
  if (!nome) erro_('Informe o nome da família.');
  if (!/^[A-Z]{2,4}$/.test(pre)) erro_('Prefixo deve ter de 2 a 4 letras (ex.: FER).');
  if (ler_(ABA.FAMILIAS).some(function (f) { return f['Prefixo'] === pre && f['Família'] !== nome; })) erro_('Prefixo já usado por outra família.');
  const tipo = TIPOS_FAMILIA.indexOf(d.tipo) >= 0 ? d.tipo : tipoPeloNome_(nome);
  garantirColunas_(ABA.FAMILIAS);
  const chk = String(d.checklistPadrao || '').trim();
  if (chk && !ler_(ABA.CHK_MOD).some(function (m) { return String(m['Modelo']).trim() === chk; })) erro_('Modelo de checklist não encontrado: ' + chk + '.');
  return upsert_(ABA.FAMILIAS, 'Família', nome, [nome, pre, d.ativo === false ? 'Não' : 'Sim', tipo, chk]);
}

function upsert_(aba, chave, valor, linha) {
  const sh = SpreadsheetApp.getActive().getSheetByName(aba);
  const vals = sh.getDataRange().getValues();
  const i = vals[0].indexOf(chave);
  const idx = vals.findIndex(function (l, k) { return k > 0 && String(l[i]).trim().toLowerCase() === String(valor).toLowerCase(); });
  if (idx > 0) sh.getRange(idx + 1, 1, 1, linha.length).setValues([linha]);
  else sh.appendRow(linha);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Usuários (administrador)
// dados: { usuario, nome, email, perfil, ativo, senha (obrigatória no cadastro) }
// ---------------------------------------------------------------------------
function validarSenha_(s) {
  s = String(s || '');
  if (s.length < 6) erro_('A senha precisa ter pelo menos 6 caracteres.');
  return s;
}

function salvarUsuario_(d, eu) {
  const login = String(d.usuario || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(login)) erro_('Login inválido: use de 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado.');
  if (!String(d.nome || '').trim()) erro_('Informe o nome.');
  if (!defPerfil_(String(d.perfil || '').trim())) erro_('Perfil inválido.');
  if (d.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(d.email).trim())) erro_('E-mail inválido.');
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.USUARIOS);
  const lista = ler_(ABA.USUARIOS);
  const atual = lista.filter(function (u) { return String(u['Usuário']).toLowerCase() === login; })[0];
  const ativo = d.ativo !== false;

  // Não deixa o sistema sem nenhum administrador ativo
  if (atual && sim_(atual['Ativo']) && atual['Perfil'] === 'Administrador' && (!ativo || d.perfil !== 'Administrador')) {
    const outros = lista.filter(function (u) { return u !== atual && sim_(u['Ativo']) && u['Perfil'] === 'Administrador'; });
    if (!outros.length) erro_('Este é o único administrador ativo. Cadastre outro administrador antes.');
  }
  if (atual) {
    atualizarCampoUsuario_(login, { 'Nome': String(d.nome).trim(), 'E-mail': String(d.email || '').trim(), 'Perfil': d.perfil, 'Ativo': ativo ? 'Sim' : 'Não' });
    if (!ativo) encerrarSessoesDe_(login);
    return { ok: true, usuario: login };
  }
  const senha = validarSenha_(d.senha);
  const salt = Utilities.getUuid();
  const reg = { 'Usuário': login, 'Nome': String(d.nome).trim(), 'E-mail': String(d.email || '').trim(), 'Perfil': d.perfil,
    'Ativo': ativo ? 'Sim' : 'Não', 'Trocar senha': d.trocarSenha === false ? 'Não' : 'Sim', 'Hash': hash_(senha, salt), 'Salt': salt,
    'Criado em': new Date(), 'Criado por': eu ? eu.nome : '' };
  anexar_(ABA.USUARIOS, [reg]);
  return { ok: true, usuario: login };
}

/** dados: { usuario, senha } — senha provisória; o usuário troca no próximo acesso. */
function redefinirSenha_(d) {
  const u = usuarioPorLogin_(d.usuario);
  if (!u) erro_('Usuário não encontrado.');
  const salt = Utilities.getUuid();
  atualizarCampoUsuario_(u['Usuário'], { 'Hash': hash_(validarSenha_(d.senha), salt), 'Salt': salt, 'Trocar senha': 'Sim' });
  CacheService.getScriptCache().remove('falhas_' + String(u['Usuário']).toLowerCase());
  return { ok: true };
}

/** dados: { atual, nova } */
function trocarSenha_(d, eu) {
  const u = usuarioPorLogin_(eu.usuario);
  if (hash_(String(d.atual || ''), u['Salt']) !== u['Hash']) erro_('Senha atual incorreta.');
  const nova = validarSenha_(d.nova);
  if (nova === String(d.atual)) erro_('A nova senha precisa ser diferente da atual.');
  const salt = Utilities.getUuid();
  atualizarCampoUsuario_(u['Usuário'], { 'Hash': hash_(nova, salt), 'Salt': salt, 'Trocar senha': 'Não' });
  return { ok: true };
}

function encerrarSessoesDe_(login) {
  // As sessões ficam no cache; como o usuário foi desativado, sessao_() já recusa o acesso na próxima chamada.
  return login;
}

// ---------------------------------------------------------------------------
// Destinatários dos alertas de e-mail e parâmetros (administrador)
// ---------------------------------------------------------------------------
/** dados: { nome, email, imediato, resumo, ativo, emailOriginal } */
function salvarDestinatario_(d) {
  const email = String(d.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) erro_('E-mail inválido.');
  if (!String(d.nome || '').trim()) erro_('Informe o nome.');
  const chave = String(d.emailOriginal || email).toLowerCase();
  if (chave !== email && ler_(ABA.DEST_EMAIL).some(function (x) { return String(x['E-mail']).toLowerCase() === email; })) erro_('E-mail já cadastrado.');
  const linha = [String(d.nome).trim(), email, d.imediato ? 'Sim' : 'Não', d.resumo ? 'Sim' : 'Não', d.ativo === false ? 'Não' : 'Sim'];
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.DEST_EMAIL);
  const vals = sh.getDataRange().getValues();
  const idx = vals.findIndex(function (l, k) { return k > 0 && String(l[1]).trim().toLowerCase() === chave; });
  if (idx > 0) sh.getRange(idx + 1, 1, 1, linha.length).setValues([linha]); else sh.appendRow(linha);
  return { ok: true };
}

function removerDestinatario_(d) {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.DEST_EMAIL);
  const vals = sh.getDataRange().getValues();
  const idx = vals.findIndex(function (l, k) { return k > 0 && String(l[1]).trim().toLowerCase() === String(d.email || '').toLowerCase(); });
  if (idx < 1) erro_('Destinatário não encontrado.');
  sh.deleteRow(idx + 1);
  return { ok: true };
}

/** dados: { parametros: { 'Nome do parâmetro': valor } } */
/**
 * Visões compartilhadas do Painel (BI): lista gravada na Config, na linha "Painel: visões compartilhadas" (JSON).
 * dados: { visoes: [{ id, nome, ass, preset, de, ate, comparar, f, frot, grp, por }] } — substitui a lista inteira.
 */
function salvarVisoesPainel_(d) {
  const lista = Array.isArray(d.visoes) ? d.visoes : null;
  if (!lista) erro_('Lista de visões inválida.');
  if (lista.length > 40) erro_('No máximo 40 visões compartilhadas.');
  const txtCurto = function (v, n) { return String(v == null ? '' : v).slice(0, n); };
  const mapa = function (o, n) { const r = {}; if (o && typeof o === 'object') Object.keys(o).slice(0, 20).forEach(function (k) { if (o[k] != null && o[k] !== '') r[txtCurto(k, 30)] = txtCurto(o[k], n); }); return r; };
  const limpa = lista.map(function (v) {
    const nome = txtCurto(v && v.nome, 60).trim();
    if (!nome) erro_('Toda visão precisa de nome.');
    return { id: txtCurto(v.id, 20), nome: nome, ass: txtCurto(v.ass, 20), preset: txtCurto(v.preset, 10), de: txtCurto(v.de, 10), ate: txtCurto(v.ate, 10),
      comparar: v.comparar !== false, f: mapa(v.f, 120), frot: mapa(v.frot, 160), grp: mapa(v.grp, 20), por: txtCurto(v.por, 80) };
  });
  const txt = JSON.stringify(limpa);
  if (txt.length > 40000) erro_('Visões grandes demais.');
  const chave = 'Painel: visões compartilhadas';
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.CONFIG);
  const vals = sh.getDataRange().getValues();
  const idx = vals.findIndex(function (l, i) { return i > 0 && l[0] === chave; });
  if (idx > 0) sh.getRange(idx + 1, 2).setValue(txt);
  else sh.appendRow([chave, txt, 'Visões do Painel compartilhadas com todos (gravadas pela tela do Painel)']);
  return { ok: true };
}

function salvarConfig_(d) {
  const p = d.parametros || {};
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.CONFIG);
  const vals = sh.getDataRange().getValues();
  Object.keys(p).forEach(function (k) {
    if (CONFIG_EDITAVEIS.indexOf(k) < 0) return;
    const numerico = typeof CONFIG_PADRAO.filter(function (l) { return l[0] === k; })[0][1] === 'number';
    const v = numerico ? num_(p[k]) : String(p[k] || '').trim();
    if (numerico && !(v > 0) && !(v === 0 && /^(Inventário: aprovar|Inspeção \/ calibração: avisar)/.test(k))) erro_('Valor inválido para "' + k + '".');
    if (k === 'Dia de início do período de medição' && !(v >= 1 && v <= 28 && v === Math.floor(v))) erro_('O dia de início da medição deve ser de 1 a 28.');
    if (k === 'Requisição: depois da falta' && ['Nova requisição', 'Encerrar'].indexOf(v) < 0) erro_('Depois da falta: use "Nova requisição" ou "Encerrar".');
    if (k === 'Ambiente' && ['Produção', 'Testes'].indexOf(v) < 0) erro_('Ambiente: use "Produção" ou "Testes".');
    if (k === 'Tipo de fechamento' && ['Período de medição', 'Mês civil'].indexOf(v) < 0) erro_('Tipo de fechamento: use "Período de medição" ou "Mês civil".');
    if (k === 'Inventário rotativo: dias entre contagens A/B/C' && !/^\d+\/\d+\/\d+$/.test(v)) erro_('Use o formato A/B/C, ex.: 30/90/180.');
    const idx = vals.findIndex(function (l, i) { return i > 0 && l[0] === k; });
    if (idx > 0) sh.getRange(idx + 1, 2).setValue(v);
    else sh.appendRow([k, v, CONFIG_PADRAO.filter(function (l) { return l[0] === k; })[0][2]]);
  });
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Aba Saldo e indicadores (mesmas regras do site)
// ponto de reposição = máx(mínimo, mínimo + consumo médio diário × prazo de reposição)
// ---------------------------------------------------------------------------
function atualizarAbaSaldo() {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.SALDO);
  if (!sh) return;
  const ind = indicadores_();
  const cab = CAB.Saldo;
  sh.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#0047BB').setFontColor('#FFFFFF');
  const linhas = ind.map(function (x) {
    return [x.cod, x.desc, x.fam, x.un, x.local, x.saldo, x.min, x.max, x.ponto,
      x.cobertura == null ? '' : Math.floor(x.cobertura), x.sugestao,
      Math.round(x.custo * 100) / 100, Math.round(Math.max(x.saldo - x.semValor, 0) * x.custo * 100) / 100, x.sit, parseData_(x.ultima) || '',
      Object.keys(x.locais).filter(function (k) { return Math.abs(x.locais[k]) > 1e-9; }).sort().map(function (k) { return k + ': ' + x.locais[k]; }).join(' · '),
      Math.round(x.cm * 100) / 100];
  });
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).clearContent();
  if (linhas.length) {
    sh.getRange(2, 1, linhas.length, cab.length).setValues(linhas);
    sh.getRange(2, cab.indexOf('Último custo') + 1, linhas.length, 2).setNumberFormat('R$ #,##0.00');
    sh.getRange(2, cab.indexOf('Custo médio') + 1, linhas.length, 1).setNumberFormat('R$ #,##0.00');
    sh.getRange(2, cab.indexOf('Última movimentação') + 1, linhas.length, 1).setNumberFormat('dd/mm/yyyy');
  }
  // Saldo por local (uma linha por local × material com saldo)
  const shL = SpreadsheetApp.getActive().getSheetByName(ABA.SALDO_LOCAL);
  if (!shL) return;
  const info = {};
  ler_(ABA.LOCAIS).forEach(function (l) { info[String(l['Código']).trim().toUpperCase()] = l; });
  const porLocal = [];
  ind.forEach(function (x) {
    Object.keys(x.locais).forEach(function (k) {
      const q = x.locais[k];
      if (Math.abs(q) < 1e-9) return;
      const l = info[k] || {};
      porLocal.push([k, l['Descrição'] || '', l['Área'] || '', x.cod, x.desc, x.fam, x.un, q, Math.round(Math.max(q, 0) * x.custo * 100) / 100]);
    });
  });
  porLocal.sort(function (a, b) { return String(a[0]).localeCompare(String(b[0])) || String(a[3]).localeCompare(String(b[3])); });
  const cabL = CAB.SaldoPorLocal;
  shL.getRange(1, 1, 1, cabL.length).setValues([cabL]).setFontWeight('bold').setBackground('#0047BB').setFontColor('#FFFFFF');
  if (shL.getLastRow() > 1) shL.getRange(2, 1, shL.getLastRow() - 1, cabL.length).clearContent();
  if (porLocal.length) {
    shL.getRange(2, 1, porLocal.length, cabL.length).setValues(porLocal);
    shL.getRange(2, 9, porLocal.length, 1).setNumberFormat('R$ #,##0.00');
  }
}

function indicadores_() {
  const cfg = config_();
  const janela = num_(cfg['Janela do consumo médio (dias)']) || 90;
  const prazoPad = num_(cfg['Prazo de reposição padrão (dias)']) || 15;
  const iniJanela = fmtData_(new Date(new Date().getTime() - janela * 864e5));
  const mats = ler_(ABA.MATERIAIS);
  const movs = ler_(ABA.MOV);
  const est = estado_(movs);
  const casI = mapaCAs_(), fixos = fixosDe_();
  const cons = {}, ultSaida = {};
  movs.forEach(function (m) {
    if (m['Status'] === 'Estornado') return;
    const cod = m['Código'], q = num_(m['Quantidade']), d = String(m['Data']);
    if (d >= iniJanela) {
      if (m['Tipo'] === 'Saída' || m['Tipo'] === 'Entrega histórica') cons[cod] = (cons[cod] || 0) + q;
      if (m['Tipo'] === 'Devolução' && !semAbate_(m)) cons[cod] = (cons[cod] || 0) - q;
    }
    if (m['Tipo'] === 'Saída' && (!ultSaida[cod] || d >= ultSaida[cod].data)) {
      ultSaida[cod] = { data: d, pessoa: m['Entregue a / Devolvido por'], destino: m['Destino'] };
    }
  });
  return mats.map(function (m) {
    const cod = m['Código'];
    const e = est[cod] || { saldo: 0, cm: 0, ultima: '', locais: {} };
    const min = num_(m['Estoque mínimo']), max = num_(m['Estoque máximo']);
    const prazoTxt = m['Prazo de reposição (dias)'];
    const prazo = prazoTxt === '' || prazoTxt == null ? prazoPad : num_(prazoTxt);
    const consDia = Math.max(cons[cod] || 0, 0) / janela;
    const ponto = (min || consDia) ? Math.max(min, Math.round(min + consDia * prazo)) : 0;
    let sit = 'OK';
    if (!sim_(m['Ativo'])) sit = 'Inativo';
    else if (e.saldo <= 0) sit = 'Zerado';
    else if (min > 0 && e.saldo < min) sit = 'Abaixo do mínimo';
    else if (ponto > 0 && e.saldo <= ponto) sit = 'Repor';
    else if (max > 0 && e.saldo > max) sit = 'Acima do máximo';
    const alvo = max > 0 ? max : Math.max(ponto * 2, min * 2);
    const sugestao = ['Zerado', 'Abaixo do mínimo', 'Repor'].indexOf(sit) >= 0 ? Math.max(Math.ceil(alvo - Math.max(e.saldo, 0)), 0) : 0;
    return { cod: cod, desc: m['Descrição'], fam: m['Família'], un: m['Unidade'], local: (fixos[cod] || [])[0] || '',
      saldo: e.saldo, cm: e.cm, custo: custoUnit_(m, e, casI), ultima: e.ultima, min: min, max: max, prazo: prazo, ponto: ponto,
      consDia: consDia, cobertura: consDia > 0 ? e.saldo / consDia : null, sit: sit, sugestao: sugestao, ultSaida: ultSaida[cod] || null,
      semMovimento: !e.ultima, locais: e.locais, semValor: Object.keys(e.locais).reduce(function (a, l) { return a + (semValor_(m, l) ? Math.max(e.locais[l], 0) : 0); }, 0) };
  });
}

// ---------------------------------------------------------------------------
// Alertas por e-mail
// ---------------------------------------------------------------------------
const GRAU_ALERTA = { 'Repor': 1, 'Abaixo do mínimo': 2, 'Zerado': 3 };

function destinatarios_(tipo) {
  const col = tipo === 'resumo' ? 'Resumo diário' : 'Alerta imediato';
  return ler_(ABA.DEST_EMAIL).filter(function (x) { return sim_(x['Ativo']) && sim_(x[col]) && /@/.test(x['E-mail']); })
    .map(function (x) { return String(x['E-mail']).trim(); });
}

/**
 * Chamado depois de cada gravação. Envia e-mail só para itens que ENTRARAM em alerta ou PIORARAM
 * (Repor → Abaixo do mínimo → Zerado). Quando o item volta ao normal (após uma entrada), o alerta é rearmado.
 * silencioso = só registra a situação atual, sem enviar (usado na carga inicial).
 */
function verificarAlertas_(silencioso) {
  const props = PropertiesService.getScriptProperties();
  let enviados = {};
  try { enviados = JSON.parse(props.getProperty('ALERTAS') || '{}'); } catch (e) { enviados = {}; }
  const novos = [], atual = {};
  indicadores_().forEach(function (x) {
    const g = GRAU_ALERTA[x.sit];
    if (!g || x.semMovimento) return; // material recém-cadastrado, ainda sem entrada, não gera alerta
    atual[x.cod] = g;
    if (!enviados[x.cod] || g > enviados[x.cod]) novos.push(x);
  });
  props.setProperty('ALERTAS', JSON.stringify(atual));
  if (silencioso || !novos.length) return;
  const para = destinatarios_('imediato');
  if (!para.length) return;
  novos.sort(function (a, b) { return GRAU_ALERTA[b.sit] - GRAU_ALERTA[a.sit]; });
  const n = novos.length;
  const assunto = '[Almoxarifado TPC] ' + (n === 1 ? novos[0].cod + ' ' + novos[0].desc + ': ' + novos[0].sit.toLowerCase() : n + ' itens atingiram o ponto de reposição');
  enviarEmail_(para, assunto, 'Atingiram o ponto de reposição agora', novos, config_(),
    'Este aviso é enviado uma vez quando o item entra em alerta e de novo se a situação piorar.');
}

/** Resumo diário com todos os itens em alerta (gatilho às 7h; não envia aos domingos). */
function resumoDiario() {
  if (new Date().getDay() === 0) return;
  const para = destinatarios_('resumo');
  if (!para.length) return;
  try { avisarEmprestimosAtrasados_(para); } catch (e) { console.error('Empréstimos atrasados: ' + e); }
  const itens = indicadores_().filter(function (x) { return GRAU_ALERTA[x.sit] && !x.semMovimento; })
    .sort(function (a, b) { return GRAU_ALERTA[b.sit] - GRAU_ALERTA[a.sit] || String(a.cod).localeCompare(String(b.cod)); });
  if (!itens.length) return;
  enviarEmail_(para, '[Almoxarifado TPC] Resumo diário: ' + itens.length + ' itens para repor', 'Itens para repor hoje', itens, config_(),
    'Resumo enviado de segunda a sábado às 7h enquanto houver itens em alerta.');
}

/** E-mail (junto com o resumo diário) das ferramentas com devolução prevista vencida. */
function avisarEmprestimosAtrasados_(para) {
  const hoje = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  const mats = mapaMateriais_();
  const ab = emprestimos_(ler_(ABA.MOV));
  const atr = Object.keys(ab).map(function (k) { return ab[k]; })
    .filter(function (e) { return e.q > 1e-9 && e.prevista && String(e.prevista) < hoje; })
    .sort(function (a, b) { return String(a.prevista).localeCompare(String(b.prevista)); });
  if (!atr.length) return;
  const dmy = function (s) { return String(s).split('-').reverse().join('/'); };
  const td = 'padding:6px 10px;border-bottom:1px solid #eeeeee;font-size:13px;';
  const html = '<div style="font-family:Arial,sans-serif;color:#1d1d1b;max-width:760px"><div style="background:#0047bb;color:#fff;padding:14px 20px;font-weight:bold">' +
    'Almoxarifado TPC · Ferramentas com devolução atrasada</div><div style="height:3px;background:#80e0a7"></div><table cellspacing="0" style="border-collapse:collapse;width:100%;margin-top:10px">' +
    '<tr><th style="' + td + 'text-align:left;color:#0047bb">Documento</th><th style="' + td + 'text-align:left;color:#0047bb">Ferramenta</th><th style="' + td + 'text-align:right;color:#0047bb">Qtd</th><th style="' + td + 'text-align:left;color:#0047bb">Com</th><th style="' + td + 'text-align:left;color:#0047bb">Previsto</th></tr>' +
    atr.map(function (e) {
      const m = mats[e.codigo] || {};
      return '<tr><td style="' + td + '">' + esc_(e.doc) + '</td><td style="' + td + '">' + esc_((e.patrimonio || e.codigo) + ' ' + (m['Descrição'] || '')) + '</td><td style="' + td + 'text-align:right">' + e.q +
        '</td><td style="' + td + '">' + esc_(e.pessoa) + '</td><td style="' + td + 'color:#b3261e;font-weight:bold">' + dmy(e.prevista) + '</td></tr>';
    }).join('') + '</table><p style="font-size:11px;color:#626261">Mensagem automática do resumo diário.</p></div>';
  if (ehTeste_()) { console.log('Ambiente de testes: e-mail de atraso não enviado.'); return; }
  MailApp.sendEmail({ to: para.join(','), subject: '[Almoxarifado TPC] ' + atr.length + ' ferramenta(s) com devolução atrasada', htmlBody: html,
    body: atr.map(function (e) { return e.doc + ' ' + e.codigo + ' x' + e.q + ' com ' + e.pessoa + ' (previsto ' + dmy(e.prevista) + ')'; }).join('\n'), name: 'Almoxarifado TPC' });
}

function enviarEmail_(para, assunto, titulo, itens, cfg, rodape) {
  const site = String(cfg['Endereço do site'] || '').trim().replace(/\/+$/, '');
  const fmtQ = function (v) { return Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 }); };
  const corSit = { 'Zerado': ['#fde7e5', '#b3261e'], 'Abaixo do mínimo': ['#fde7e5', '#b3261e'], 'Repor': ['#fff4d6', '#8a5a00'] };
  const td = 'padding:8px 10px;border-bottom:1px solid #eeeeee;font-size:13px;vertical-align:top;';
  const th = 'padding:8px 10px;background:#f0f5fb;color:#0047bb;font-size:12px;text-align:left;';
  const linhas = itens.map(function (x) {
    const c = corSit[x.sit] || ['#eeeeee', '#3b3b3b'];
    const us = x.ultSaida ? 'Última saída ' + String(x.ultSaida.data).split('-').reverse().join('/') + (x.ultSaida.pessoa ? ' para ' + x.ultSaida.pessoa : '') + (x.ultSaida.destino ? ' (' + x.ultSaida.destino + ')' : '') : '';
    return '<tr>' +
      '<td style="' + td + '"><strong>' + esc_(x.cod) + '</strong><br>' + esc_(x.desc) + '<br><span style="color:#626261;font-size:11px">' + esc_(x.fam) + (x.local ? ' · ' + esc_(x.local) : '') + (us ? '<br>' + esc_(us) : '') + '</span></td>' +
      '<td style="' + td + 'text-align:right;white-space:nowrap"><strong>' + fmtQ(x.saldo) + '</strong> ' + esc_(x.un) + '</td>' +
      '<td style="' + td + 'text-align:right">' + fmtQ(x.min) + '</td>' +
      '<td style="' + td + 'text-align:right">' + fmtQ(x.ponto) + '</td>' +
      '<td style="' + td + 'text-align:right">' + (x.cobertura == null ? '—' : fmtQ(Math.floor(x.cobertura)) + ' dias') + '</td>' +
      '<td style="' + td + 'text-align:right;white-space:nowrap"><strong>' + fmtQ(x.sugestao) + ' ' + esc_(x.un) + '</strong></td>' +
      '<td style="' + td + '"><span style="background:' + c[0] + ';color:' + c[1] + ';padding:2px 8px;font-size:11px;font-weight:bold;white-space:nowrap">' + esc_(x.sit) + '</span></td></tr>';
  }).join('');
  const logo = site ? '<img src="' + site + '/assets/tpc-logo-branco.png" alt="TPC Logística Inteligente" height="36" style="display:block;height:36px">' : '<span style="font-size:22px;font-weight:bold;letter-spacing:2px">TPC</span>';
  const html =
    '<div style="font-family:Raleway,Arial,sans-serif;color:#1d1d1b;max-width:760px">' +
    '<div style="background:#0047bb;color:#ffffff;padding:16px 20px">' + logo +
    '<div style="font-size:16px;font-weight:bold;text-transform:uppercase;letter-spacing:.5px;margin-top:10px">Almoxarifado · ' + esc_(titulo) + '</div>' +
    '<div style="font-size:12px;opacity:.9">' + esc_(cfg['Nome da operação'] || '') + ' · ' + Utilities.formatDate(new Date(), tz_(), 'dd/MM/yyyy HH:mm') + '</div></div>' +
    '<div style="height:3px;background:#80e0a7"></div>' +
    '<table cellspacing="0" cellpadding="0" style="border-collapse:collapse;width:100%;margin-top:12px">' +
    '<tr><th style="' + th + '">Material</th><th style="' + th + 'text-align:right">Saldo</th><th style="' + th + 'text-align:right">Mínimo</th><th style="' + th + 'text-align:right">Ponto de reposição</th><th style="' + th + 'text-align:right">Cobertura</th><th style="' + th + 'text-align:right">Sugestão de compra</th><th style="' + th + '">Situação</th></tr>' +
    linhas + '</table>' +
    '<p style="font-size:12px;color:#626261;margin-top:14px">Sugestão de compra = quantidade para chegar ao estoque máximo. ' + esc_(rodape) + '</p>' +
    (site ? '<p><a href="' + site + '/#painel" style="background:#0047bb;color:#ffffff;padding:10px 18px;text-decoration:none;font-weight:bold;display:inline-block">Abrir o painel do almoxarifado</a></p>' : '') +
    '<p style="font-size:11px;color:#626261;border-top:1px solid #eeeeee;padding-top:10px">TPC · Logística Inteligente — Pronto Express Logística S.A. · mensagem automática</p></div>';
  const texto = titulo + '\n\n' + itens.map(function (x) {
    return x.cod + ' ' + x.desc + ' — saldo ' + fmtQ(x.saldo) + ' ' + x.un + ', ponto ' + fmtQ(x.ponto) + ', comprar ' + fmtQ(x.sugestao) + ' ' + x.un + ' (' + x.sit + ')';
  }).join('\n') + (site ? '\n\n' + site : '');
  if (ehTeste_()) { console.log('Ambiente de testes: e-mail "' + assunto + '" não enviado.'); return; }
  MailApp.sendEmail({ to: para.join(','), subject: assunto, body: texto, htmlBody: html, name: 'Almoxarifado TPC' });
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; });
}

function enviarEmailTeste() {
  const ui = SpreadsheetApp.getUi();
  const para = destinatarios_('imediato').concat(destinatarios_('resumo')).filter(function (x, i, a) { return a.indexOf(x) === i; });
  if (!para.length) { ui.alert('Nenhum destinatário ativo. Cadastre em Administração → Alertas por e-mail, no site.'); return; }
  let itens = indicadores_().filter(function (x) { return GRAU_ALERTA[x.sit]; });
  const exemplo = !itens.length;
  if (exemplo) itens = [{ cod: 'FER-0001', desc: 'Item de exemplo', fam: 'Ferramentas', un: 'UN', local: 'Prateleira A-01', saldo: 3, min: 5, ponto: 8, cobertura: 4, sugestao: 37, sit: 'Abaixo do mínimo', ultSaida: null }];
  enviarEmail_(para, '[Almoxarifado TPC] E-mail de teste', exemplo ? 'Teste (item de exemplo)' : 'Teste · itens em alerta agora', itens, config_(), 'Este é um e-mail de teste.');
  if (ehTeste_()) { ui.alert('Esta é a planilha de TESTES (Config → Ambiente = Testes): nenhum e-mail é enviado.'); return; }
  ui.alert('E-mail de teste enviado para: ' + para.join(', ') + '\nCota restante hoje: ' + MailApp.getRemainingDailyQuota() + ' e-mails.');
}

// ---------------------------------------------------------------------------
// Carga inicial: preencha a aba CargaInicial e rode o menu 3
// ---------------------------------------------------------------------------
function importarCargaInicial() {
  const ui = SpreadsheetApp.getUi();
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.CARGA);
  if (!sh || sh.getLastRow() < 2) { ui.alert('A aba CargaInicial está vazia.'); return; }
  const r = ui.prompt('Carga inicial', 'Nome de quem está fazendo a carga (fica como responsável):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  const eu = { nome: String(r.getResponseText() || '').trim() || 'Carga inicial' };
  let docCarga = null;
  const vals = sh.getRange(1, 1, sh.getLastRow(), CAB.CargaInicial.length).getValues();
  const cab = vals[0];
  const c = function (nome) { return cab.indexOf(nome); };
  const hoje = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
  const shL = SpreadsheetApp.getActive().getSheetByName(ABA.LOCAIS);
  const locais = {};
  ler_(ABA.LOCAIS).forEach(function (l) { locais[String(l['Código']).trim().toUpperCase()] = true; });
  let criados = 0, entradas = 0;
  const erros = [], locaisNovos = [];
  for (let i = 1; i < vals.length; i++) {
    const l = vals[i];
    const desc = String(l[c('Descrição')]).trim();
    if (!desc || String(l[c('Importado (código)')]).trim()) continue;
    try {
      const local = String(l[c('Local')] || '').trim().toUpperCase() || LOCAL_PADRAO;
      if (!locais[local]) { shL.appendRow([local, '', '', 'Sim', new Date(), eu.nome]); locais[local] = true; locaisNovos.push(local); }
      const familia = String(l[c('Família')]).trim();
      const lote = String(l[c('Lote')] || '').trim();
      // Mesmo material em outro local (ou outro lote): reaproveita o cadastro e só lança o saldo
      const existente = ler_(ABA.MATERIAIS).filter(function (m) { return String(m['Descrição']).trim().toLowerCase() === desc.toLowerCase(); })[0];
      let codigo;
      if (existente) {
        if (existente['Família'] !== familia) throw new Error('já existe "' + desc + '" na família ' + existente['Família']);
        codigo = existente['Código'];
        const repetida = ler_(ABA.MOV).some(function (m) {
          return m['Código'] === codigo && m['Fornecedor'] === 'SALDO INICIAL' && m['Status'] !== 'Estornado' &&
            localMov_(m) === local && String(m['Lote'] || '').trim() === lote;
        });
        if (repetida) throw new Error('saldo inicial de "' + desc + '" em ' + local + (lote ? ' lote ' + lote : '') + ' já foi importado');
      } else {
        codigo = salvarMaterial_({
          descricao: desc, familia: familia, unidade: l[c('Unidade')],
          minimo: l[c('Estoque mínimo')], maximo: l[c('Estoque máximo')],
          prazo: l[c('Prazo de reposição (dias)')], validade: sim_(l[c('Controla validade')])
        }, eu).codigo;
        criados++;
      }
      const saldo = num_(l[c('Saldo inicial')]);
      if (saldo > 0) {
        if (!docCarga) docCarga = proximosDocs_(ler_(ABA.MOV)).novo(MOV.E05[3]);
        movimentar_({
          mov: 'E05', documento: docCarga, tipo: 'Entrada', data: l[c('Data do saldo')] instanceof Date ? fmtData_(l[c('Data do saldo')]) : hoje,
          fornecedor: 'SALDO INICIAL', justificativa: 'Carga inicial do estoque',
          itens: [{ codigo: codigo, quantidade: saldo, valorUnitario: l[c('Custo unitário')], lote: lote, local: local,
            validade: l[c('Validade')] instanceof Date ? fmtData_(l[c('Validade')]) : '' }]
        }, eu, null, true);
        entradas++;
      }
      sh.getRange(i + 1, c('Importado (código)') + 1).setValue(codigo);
    } catch (err) {
      erros.push('Linha ' + (i + 1) + ': ' + err.message);
    }
  }
  atualizarAbaSaldo();
  verificarAlertas_(true); // a carga inicial não dispara e-mails; só registra a situação de partida
  ui.alert(criados + ' materiais cadastrados e ' + entradas + ' saldos lançados.' +
    (locaisNovos.length ? '\n\nLocais criados automaticamente (complete a descrição em WMS → Endereços): ' + locaisNovos.join(', ') : '') +
    (erros.length ? '\n\nNão importados:\n' + erros.join('\n') : ''));
}

// ===========================================================================
// Versão 7: centros de custo, endereços, inventário em etapas e fechamento mensal
// ===========================================================================
function dataBR_(ymd) { const p = String(ymd || '').slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : String(ymd || ''); }
function normTxt_(s) { return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
function dataStr_(v) { return v instanceof Date ? fmtData_(v) : String(v || '').slice(0, 10); }
function compStr_(v) { return v instanceof Date ? Utilities.formatDate(v, tz_(), 'yyyy-MM') : String(v || '').replace(/^'/, '').slice(0, 7); }

/** Grava objetos no fim da aba, na ordem das colunas que a aba tem de fato. */
function anexar_(aba, objs) {
  if (!objs.length) return;
  const sh = SpreadsheetApp.getActive().getSheetByName(aba);
  const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const linhas = objs.map(function (o) { return cab.map(function (c) { return o[c] === undefined || o[c] === null ? '' : o[c]; }); });
  sh.getRange(sh.getLastRow() + 1, 1, linhas.length, cab.length).setValues(linhas);
}
/** Localiza a linha (1 = cabeçalho) pela primeira coluna e devolve funções para ler/gravar campos. */
function linhaDe_(aba, chave) {
  const sh = SpreadsheetApp.getActive().getSheetByName(aba);
  const vals = sh.getDataRange().getValues();
  const cab = vals[0];
  const i = vals.findIndex(function (l, k) { return k > 0 && String(l[0]).trim().toUpperCase() === String(chave).trim().toUpperCase(); });
  if (i < 1) return null;
  const o = {}; cab.forEach(function (c, k) { o[c] = vals[i][k]; });
  o.gravar = function (campos) { Object.keys(campos).forEach(function (c) { const k = cab.indexOf(c); if (k >= 0) sh.getRange(i + 1, k + 1).setValue(campos[c]); o[c] = campos[c]; }); };
  return o;
}
/** Troca um valor numa coluna inteira (ex.: renomear um local em todas as movimentações). */
function trocarNaColuna_(aba, coluna, de, para) {
  const sh = SpreadsheetApp.getActive().getSheetByName(aba);
  if (!sh || sh.getLastRow() < 2) return 0;
  const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const k = cab.indexOf(coluna);
  if (k < 0) return 0;
  const r = sh.getRange(2, k + 1, sh.getLastRow() - 1, 1);
  const v = r.getValues();
  let n = 0;
  v.forEach(function (l) { if (String(l[0]).trim().toUpperCase() === de) { l[0] = para; n++; } });
  if (n) r.setValues(v);
  return n;
}

// ---------------------------------------------------------------------------
// Centros de custo
// ---------------------------------------------------------------------------
function migrarCentrosCusto_() {
  const ss = SpreadsheetApp.getActive();
  if (!ler_(ABA.CC).length) {
    const antigos = ss.getSheetByName(ABA.DESTINOS) ? ler_(ABA.DESTINOS) : [];
    const base = antigos.length ? antigos.map(function (d) { return [String(d['Destino']).trim(), d['Tipo'] || 'Área', sim_(d['Ativo']) ? 'Sim' : 'Não']; }) : CC_PADRAO.map(function (l) { return l.slice(); });
    if (!base.some(function (b) { return b[0] === DESTINO_EPI; })) base.push([DESTINO_EPI, 'Atividade', 'Sim']);
    const agora = new Date();
    const linhas = base.map(function (b, i) { return { 'Código': 'CC-' + String(i + 1).padStart(3, '0'), 'Centro de custo': b[0], 'Tipo': b[1], 'Ativo': b[2], 'Cadastrado em': agora, 'Cadastrado por': 'Migração dos destinos' }; });
    anexar_(ABA.CC, linhas);
    anexar_(ABA.CC_HIST, linhas.map(function (l) { return { 'Registrado em': agora, 'Código': l['Código'], 'Alteração': 'Criado', 'De': '', 'Para': l['Centro de custo'], 'Por': 'Migração', 'Justificativa': 'Destino transformado em centro de custo' }; }));
  }
  // movimentações antigas: preenche o código do centro de custo pelo nome do destino
  const porNome = {};
  ler_(ABA.CC).forEach(function (c) { porNome[normTxt_(c['Centro de custo'])] = c['Código']; });
  const sh = ss.getSheetByName(ABA.MOV);
  if (sh.getLastRow() < 2) return;
  const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  const iD = cab.indexOf('Destino'), iC = cab.indexOf('Centro de custo');
  if (iD < 0 || iC < 0) return;
  const n = sh.getLastRow() - 1;
  const dest = sh.getRange(2, iD + 1, n, 1).getValues(), rc = sh.getRange(2, iC + 1, n, 1), cc = rc.getValues();
  let mudou = false;
  for (let i = 0; i < n; i++) {
    if (String(cc[i][0] || '').trim() || !String(dest[i][0] || '').trim()) continue;
    const c = porNome[normTxt_(dest[i][0])];
    if (c) { cc[i][0] = c; mudou = true; }
  }
  if (mudou) rc.setValues(cc);
}

function resolverCC_(v, ccs) {
  const t = normTxt_(v);
  if (!t) return null;
  return ccs.filter(function (c) { return normTxt_(c['Código']) === t; })[0] || ccs.filter(function (c) { return normTxt_(c['Centro de custo']) === t; })[0] || null;
}

/** dados: { codigo (vazio = novo), nome, tipo, ativo, justificativa } — não existe exclusão. */
function salvarCentroCusto_(d, eu) {
  const nome = String(d.nome || d.destino || '').trim();
  if (!nome) erro_('Informe o nome do centro de custo.');
  const tipo = ['Equipamento', 'Área', 'Atividade'].indexOf(d.tipo) >= 0 ? d.tipo : 'Área';
  const ativo = d.ativo === false ? 'Não' : 'Sim';
  const ccs = ler_(ABA.CC);
  const cod = String(d.codigo || '').trim().toUpperCase();
  if (ccs.some(function (c) { return normTxt_(c['Centro de custo']) === normTxt_(nome) && c['Código'] !== cod; })) erro_('Já existe um centro de custo com esse nome.');
  const agora = new Date(), por = eu ? eu.nome : '';
  const just = String(d.justificativa || '').trim();
  if (!cod) {
    let max = 0; ccs.forEach(function (c) { max = Math.max(max, parseInt(String(c['Código']).replace(/\D/g, ''), 10) || 0); });
    const novo = 'CC-' + String(max + 1).padStart(3, '0');
    anexar_(ABA.CC, [{ 'Código': novo, 'Centro de custo': nome, 'Tipo': tipo, 'Ativo': ativo, 'Cadastrado em': agora, 'Cadastrado por': por }]);
    anexar_(ABA.CC_HIST, [{ 'Registrado em': agora, 'Código': novo, 'Alteração': 'Criado', 'De': '', 'Para': nome, 'Por': por, 'Justificativa': just }]);
    return { ok: true, codigo: novo };
  }
  const l = linhaDe_(ABA.CC, cod);
  if (!l) erro_('Centro de custo não encontrado: ' + cod);
  const hist = [];
  const muda = function (campo, rot, novo) { if (String(l[campo]) !== String(novo)) hist.push({ 'Registrado em': agora, 'Código': cod, 'Alteração': rot, 'De': l[campo], 'Para': novo, 'Por': por, 'Justificativa': just }); };
  muda('Centro de custo', 'Nome', nome);
  muda('Tipo', 'Tipo', tipo);
  muda('Ativo', ativo === 'Sim' ? 'Reativado' : 'Inativado', ativo);
  if (!hist.length) return { ok: true, codigo: cod };
  if (hist.some(function (h) { return h['Alteração'] === 'Inativado' || h['Alteração'] === 'Nome'; }) && !just) erro_('Informe a justificativa para renomear ou inativar o centro de custo.');
  l.gravar({ 'Centro de custo': nome, 'Tipo': tipo, 'Ativo': ativo, 'Alterado em': agora, 'Alterado por': por });
  anexar_(ABA.CC_HIST, hist);
  return { ok: true, codigo: cod };
}

// ---------------------------------------------------------------------------
// Endereços (Área-Prateleira-Nível)
// ---------------------------------------------------------------------------
function codEndereco_(area, prat, nivel) {
  return area + '-P' + String(prat).padStart(2, '0') + (nivel ? '-N' + nivel : '');
}
function migrarEnderecos_() {
  const ss = SpreadsheetApp.getActive();
  semear_(ABA.AREAS, AREAS_PADRAO);
  const areas = {}; ler_(ABA.AREAS).forEach(function (a) { areas[String(a['Área']).trim().toUpperCase()] = true; });
  const sh = ss.getSheetByName(ABA.LOCAIS);
  const vals = sh.getDataRange().getValues(), cab = vals[0];
  const iA = cab.indexOf('Área'), iT = cab.indexOf('Tipo');
  const novas = [];
  for (let i = 1; i < vals.length; i++) {
    const cod = String(vals[i][0]).trim().toUpperCase();
    if (!cod) continue;
    let area = String(vals[i][iA] || '').trim().toUpperCase();
    if (cod === LOCAL_PADRAO || cod === LOCAL_HIGIENIZACAO) area = cod;
    else { const m = cod.match(/^([A-Z][A-Z0-9]{1,11})-P\d{2}(-N\d{1,2})?$/); if (m && !area) area = m[1]; }
    if (area !== String(vals[i][iA] || '')) sh.getRange(i + 1, iA + 1).setValue(area);
    if (area && !areas[area]) { areas[area] = true; novas.push([area, '', 'Armazenagem', 'Sim']); }
    if (iT >= 0 && !String(vals[i][iT] || '').trim()) sh.getRange(i + 1, iT + 1).setValue(cod === LOCAL_HIGIENIZACAO ? 'Higienização' : 'Armazenagem');
  }
  if (novas.length) { const sa = ss.getSheetByName(ABA.AREAS); sa.getRange(sa.getLastRow() + 1, 1, novas.length, 4).setValues(novas); }
}

/** Estrutura da área: [{ nome, digitos }] (0 a 4 partes). */
function estruturaDe_(txt) {
  return String(txt || '').split('|').map(function (x) { const p = x.split(':'); return { nome: String(p[0] || '').trim(), digitos: parseInt(p[1], 10) || 0 }; })
    .filter(function (x) { return x.nome && x.digitos >= 1 && x.digitos <= 4; });
}
function areaDe_(area) {
  return ler_(ABA.AREAS).filter(function (a) { return String(a['Área']).trim().toUpperCase() === area; })[0] || null;
}
/** Monta o código: ÁREA-parte-parte… Números ganham zeros à esquerda; letras ficam como digitadas (até o nº de dígitos). */
function montarEndereco_(area, est, partes) {
  if (partes.length !== est.length) erro_('Informe ' + est.map(function (e) { return e.nome; }).join(', ') + '.');
  const fmt = partes.map(function (v, i) {
    const t = String(v == null ? '' : v).trim().toUpperCase(), e = est[i];
    if (!t) erro_('Informe ' + e.nome + '.');
    if (/^\d+$/.test(t)) {
      if (t.length > e.digitos && parseInt(t, 10) >= Math.pow(10, e.digitos)) erro_(e.nome + ': no máximo ' + e.digitos + ' dígito(s).');
      return String(parseInt(t, 10)).padStart(e.digitos, '0');
    }
    if (!/^[A-Z0-9]+$/.test(t) || t.length > e.digitos) erro_(e.nome + ': use até ' + e.digitos + ' letra(s) ou número(s).');
    return t;
  });
  return { cod: [area].concat(fmt).join('-'), partes: fmt };
}

/** dados: { area, descricao, tipo, ativo, estrutura: [{ nome, digitos }] } */
/** Acrescenta no fim da aba os títulos que faltam (planilha de versão anterior sem rodar o menu 1). */
function garantirColunas_(aba) {
  const sh = SpreadsheetApp.getActive().getSheetByName(aba), cab = CAB[aba];
  if (!sh || !cab) return;
  const ult = Math.max(sh.getLastColumn(), 1), atual = sh.getRange(1, 1, 1, ult).getValues()[0].map(function (x) { return String(x).trim(); });
  const falta = cab.filter(function (c) { return atual.indexOf(c) < 0; });
  if (!falta.length) return;
  const n = atual.filter(function (x) { return x !== ''; }).length;
  sh.getRange(1, n + 1, 1, falta.length).setValues([falta]).setFontWeight('bold').setBackground('#0047BB').setFontColor('#FFFFFF');
}
function salvarArea_(d, eu) {
  garantirColunas_(ABA.AREAS); garantirColunas_(ABA.LOCAIS);
  const area = String(d.area || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,11}$/.test(area)) erro_('Código da área: de 2 a 12 letras ou números, começando por letra (ex.: ALM, EPI, PATIO).');
  const tipo = TIPOS_LOCAL.indexOf(d.tipo) >= 0 ? d.tipo : 'Armazenagem';
  const ativo = d.ativo === false ? 'Não' : 'Sim';
  const est = (d.estrutura || []).map(function (x) { return { nome: String(x.nome || '').trim().replace(/[|:]/g, ''), digitos: parseInt(x.digitos, 10) }; }).filter(function (x) { return x.nome; });
  if (est.length > 4) erro_('No máximo 4 partes depois da área.');
  est.forEach(function (x) { if (!(x.digitos >= 1 && x.digitos <= 4)) erro_(x.nome + ': de 1 a 4 dígitos.'); });
  if (ativo === 'Não' && ler_(ABA.LOCAIS).some(function (l) { return String(l['Área']).toUpperCase() === area && sim_(l['Ativo']); })) erro_('A área ' + area + ' tem endereços ativos. Inative os endereços antes.');
  const campos = { 'Descrição': String(d.descricao || '').trim(), 'Tipo': tipo, 'Ativo': ativo, 'Estrutura': est.map(function (x) { return x.nome + ':' + x.digitos; }).join('|') };
  const l = linhaDe_(ABA.AREAS, area);
  if (l) l.gravar(campos);
  else anexar_(ABA.AREAS, [Object.assign({ 'Área': area }, campos)]);
  // o tipo é da área: os endereços dela seguem
  const shL = SpreadsheetApp.getActive().getSheetByName(ABA.LOCAIS), vL = shL.getDataRange().getValues(), cA = vL[0].indexOf('Área'), cT = vL[0].indexOf('Tipo');
  let mudou = 0;
  if (cA >= 0 && cT >= 0) for (let i = 1; i < vL.length; i++) if (String(vL[i][cA]).trim().toUpperCase() === area && vL[i][cT] !== tipo) { shL.getRange(i + 1, cT + 1).setValue(tipo); mudou++; }
  return { ok: true, area: area, enderecosAtualizados: mudou };
}

/** dados: { codigo (edição), area, partes: [..], descricao, tipo, ativo, novo } */
function salvarLocal_(d, eu) {
  garantirColunas_(ABA.LOCAIS);
  let cod = String(d.codigo || '').trim().toUpperCase();
  const area = String(d.area || '').trim().toUpperCase();
  let partes = [];
  if (d.novo) {
    const a = areaDe_(area);
    if (!a) erro_('Escolha um tipo de depósito cadastrado (WMS → Endereços → Tipos de depósito).');
    if (!sim_(a['Ativo'])) erro_('A área ' + area + ' está inativa.');
    const est = estruturaDe_(a['Estrutura']);
    if (est.length) { const m = montarEndereco_(area, est, d.partes || []); cod = m.cod; partes = m.partes; }
    else cod = area; // área sem estrutura = local especial (ex.: HIGIENIZACAO)
  }
  if (!/^[A-Z0-9][A-Z0-9 ._\/-]{0,29}$/.test(cod)) erro_('Código do local inválido (até 30 caracteres).');
  const l = linhaDe_(ABA.LOCAIS, cod);
  if (d.novo && l) erro_('Já existe o local ' + cod + '.');
  if (!d.novo && !l) erro_('Local não encontrado: ' + cod);
  const ativo = d.ativo !== false;
  const aTipo = areaDe_(area || String((l || {})['Área'] || '').toUpperCase());
  const tipo = aTipo && TIPOS_LOCAL.indexOf(aTipo['Tipo']) >= 0 ? aTipo['Tipo'] : 'Armazenagem'; // o tipo vem sempre da área
  if (!ativo) {
    const est = estado_(ler_(ABA.MOV));
    const com = Object.keys(est).filter(function (k) { return (est[k].locais[cod] || 0) > 1e-9; });
    if (com.length) erro_('O local ' + cod + ' ainda tem saldo de ' + com.length + ' material(is). Transfira antes de inativar.');
    const fx = usoFixo_(cod);
    if (fx.length) erro_('O endereço ' + cod + ' é endereço fixo na estratégia de ' + fx.join(', ') + '. Tire das estratégias antes de inativar.');
  }
  const armz = armzLocal_(d, area || String((l || {})['Área'] || '').trim().toUpperCase(), l);
  if (l) l.gravar(Object.assign({ 'Descrição': String(d.descricao || '').trim(), 'Ativo': ativo ? 'Sim' : 'Não', 'Tipo': tipo }, armz));
  else anexar_(ABA.LOCAIS, [Object.assign({ 'Código': cod, 'Descrição': String(d.descricao || '').trim(), 'Área': area, 'Ativo': 'Sim', 'Cadastrado em': new Date(), 'Cadastrado por': eu ? eu.nome : '',
    'Tipo': tipo, 'Posição 1': partes[0] || '', 'Posição 2': partes[1] || '', 'Posição 3': partes[2] || '', 'Posição 4': partes[3] || '' }, armz)]);
  return { ok: true, codigo: cod };
}

/** Endereços fixos de cada material, na ordem da estratégia: { código: [endereço, …] } */
function fixosDe_() {
  const out = {};
  ler_(ABA.ESTRAT).slice().sort(function (a, b) { return num_(a['Seq.']) - num_(b['Seq.']); }).forEach(function (x) {
    const f = String(x['Endereço fixo'] || '').trim().toUpperCase();
    if (!f || sim_(x['Ignorar na entrada'])) return;
    const c = String(x['Código']).trim().toUpperCase();
    (out[c] = out[c] || []).push(f);
  });
  return out;
}
/** Materiais que têm o endereço como fixo na estratégia. */
function usoFixo_(cod) {
  const l = [];
  ler_(ABA.ESTRAT).forEach(function (x) { const c = String(x['Código']).trim().toUpperCase(); if (String(x['Endereço fixo'] || '').trim().toUpperCase() === cod && l.indexOf(c) < 0) l.push(c); });
  return l;
}
const LOCAIS_SISTEMA = [LOCAL_PADRAO, LOCAL_HIGIENIZACAO, 'SEM_ESTRATEGIA', 'TRANSITORIO', 'RECEBIMENTO', 'PRONTOS', LOCAL_LAVANDERIA];

/**
 * Exclui endereços de vez (o código continua só no histórico das movimentações e dos fechamentos).
 * Tudo ou nada. dados: { codigos: [..] }
 */
function excluirLocais_(d, eu) {
  const cods = (d.codigos || []).map(function (c) { return String(c || '').trim().toUpperCase(); }).filter(Boolean)
    .filter(function (c, i, a) { return a.indexOf(c) === i; });
  if (!cods.length) erro_('Escolha pelo menos um endereço.');
  if (cods.length > 500) erro_('No máximo 500 endereços por vez.');
  const locs = {}; ler_(ABA.LOCAIS).forEach(function (l) { locs[String(l['Código']).trim().toUpperCase()] = l; });
  const est = estado_(ler_(ABA.MOV)), abertos = invAbertos_(), unidades = ler_(ABA.FERR), estr = ler_(ABA.ESTRAT);
  const erros = [];
  cods.forEach(function (cod) {
    if (!locs[cod]) { erros.push(cod + ': não encontrado.'); return; }
    if (LOCAIS_SISTEMA.indexOf(cod) >= 0) { erros.push(cod + ': local do sistema, não pode ser excluído.'); return; }
    const com = Object.keys(est).filter(function (k) { return Math.abs(est[k].locais[cod] || 0) > 1e-9; });
    if (com.length) erros.push(cod + ': tem saldo de ' + com.length + ' material(is) (ex.: ' + com[0] + '). Transfira antes.');
    if (abertos.some(function (i) { return i.locais[cod]; })) erros.push(cod + ': está num inventário em andamento.');
    const fx = estr.filter(function (x) { return String(x['Endereço fixo'] || '').trim().toUpperCase() === cod; }).map(function (x) { return x['Código']; });
    if (fx.length) erros.push(cod + ': é endereço fixo na estratégia de ' + fx.slice(0, 5).join(', ') + (fx.length > 5 ? '…' : '') + '.');
    const un = unidades.filter(function (u) { return String(u['Local'] || '').trim().toUpperCase() === cod && u['Situação'] !== 'Baixada'; });
    if (un.length) erros.push(cod + ': tem ' + un.length + ' patrimônio(s) guardado(s) aqui (ex.: ' + un[0]['Patrimônio'] + ').');
  });
  if (erros.length) return { ok: false, erro: erros.length === 1 ? erros[0] : erros.length + ' problema(s). Nada foi excluído.', erros: erros.slice(0, 100) };
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.LOCAIS), vals = sh.getDataRange().getValues();
  let n = 0;
  for (let i = vals.length - 1; i >= 1; i--) if (cods.indexOf(String(vals[i][0]).trim().toUpperCase()) >= 0) { sh.deleteRow(i + 1); n++; }
  return { ok: true, excluidos: n };
}
/** Apaga as linhas de uma aba cuja 1ª coluna é a chave. */
function apagarPorChave_(aba, chave) {
  const sh = SpreadsheetApp.getActive().getSheetByName(aba), vals = sh.getDataRange().getValues();
  for (let i = vals.length - 1; i >= 1; i--) if (String(vals[i][0]).trim().toUpperCase() === chave) sh.deleteRow(i + 1);
}
/** Exclui um tipo de depósito vazio (sem endereços, áreas de armazenamento nem linhas de estratégia). dados: { area } */
function excluirArea_(d, eu) {
  const area = String(d.area || '').trim().toUpperCase();
  if (!areaDe_(area)) erro_('Tipo de depósito não encontrado: ' + area);
  if (LOCAIS_SISTEMA.indexOf(area) >= 0) erro_(area + ' é do sistema e não pode ser excluído.');
  const nL = ler_(ABA.LOCAIS).filter(function (l) { return String(l['Área'] || '').trim().toUpperCase() === area; }).length;
  if (nL) erro_('O tipo de depósito ' + area + ' ainda tem ' + nL + ' endereço(s). Exclua os endereços antes.');
  const nA = ler_(ABA.AREAS_ARM).filter(function (a) { return String(a['Tipo de depósito'] || '').trim().toUpperCase() === area; }).length;
  if (nA) erro_('O tipo de depósito ' + area + ' tem ' + nA + ' área(s) de armazenamento. Exclua as áreas antes.');
  const nE = ler_(ABA.ESTRAT).filter(function (x) { return String(x['Tipo de depósito'] || '').trim().toUpperCase() === area; }).length;
  if (nE) erro_('O tipo de depósito ' + area + ' está em ' + nE + ' linha(s) de estratégia de materiais. Tire das estratégias antes.');
  apagarPorChave_(ABA.AREAS, area);
  return { ok: true };
}
/** Exclui uma área de armazenamento sem endereços nem estratégias. dados: { area } */
function excluirAreaArm_(d, eu) {
  const area = String(d.area || '').trim().toUpperCase();
  if (!areaArmDe_(area)) erro_('Área de armazenamento não encontrada: ' + area);
  const nL = ler_(ABA.LOCAIS).filter(function (l) { return String(l['Área de armazenamento'] || '').trim().toUpperCase() === area; }).length;
  if (nL) erro_('A área ' + area + ' está em ' + nL + ' endereço(s). Tire a área desses endereços antes.');
  const nE = ler_(ABA.ESTRAT).filter(function (x) { return String(x['Área de armazenamento'] || '').trim().toUpperCase() === area; }).length;
  if (nE) erro_('A área ' + area + ' está em ' + nE + ' linha(s) de estratégia. Tire das estratégias antes.');
  apagarPorChave_(ABA.AREAS_ARM, area);
  return { ok: true };
}
/** Exclui um tipo de posição sem endereços nem estratégias. dados: { tipo } */
function excluirTipoPosicao_(d, eu) {
  const tipo = String(d.tipo || '').trim().toUpperCase();
  if (!tipoPosDe_(tipo)) erro_('Tipo de posição não encontrado: ' + tipo);
  const nL = ler_(ABA.LOCAIS).filter(function (l) { return String(l['Tipo de posição'] || '').trim().toUpperCase() === tipo; }).length;
  if (nL) erro_('O tipo de posição ' + tipo + ' está em ' + nL + ' endereço(s). Troque o tipo desses endereços antes.');
  const nE = ler_(ABA.ESTRAT).filter(function (x) { return String(x['Tipo de posição'] || '').trim().toUpperCase() === tipo; }).length;
  if (nE) erro_('O tipo de posição ' + tipo + ' está em ' + nE + ' linha(s) de estratégia. Tire das estratégias antes.');
  apagarPorChave_(ABA.TIPOS_POS, tipo);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Layout (planta do estoque em 2D): só desenho. As estruturas apontam para os endereços pelo tipo de depósito
// e pelas partes do código antes do "Nível" (ex.: AL1 + A → AL1-A-01 a AL1-A-06); nada aqui mexe em endereços ou saldos.
// ---------------------------------------------------------------------------
const LAYOUT_TIPOS = ['estante', 'portapalete', 'piso', 'corredor', 'parede', 'porta'];
const LAYOUT_LIGAVEIS = ['estante', 'portapalete', 'piso'];
/** dados: { planta, descricao, largura, comprimento (m), pecas: [...], versao (a que foi aberta; 0 = nova), novo } */
function salvarLayout_(d, eu) {
  const planta = String(d.planta || '').trim().toUpperCase();
  if (!/^[A-Z0-9_]{2,12}$/.test(planta)) erro_('Código da planta: de 2 a 12 letras, números ou _ (ex.: ALMOX).');
  const desc = String(d.descricao || '').trim().toUpperCase();
  if (!desc) erro_('Informe a descrição da planta (ex.: ALMOXARIFADO PRINCIPAL).');
  const larg = medida_(d.largura, 'Largura da sala', 500), comp = medida_(d.comprimento, 'Comprimento da sala', 500);
  if (!(larg >= 1) || !(comp >= 1)) erro_('A sala precisa ter pelo menos 1 m de largura e de comprimento.');
  const lista = Array.isArray(d.pecas) ? d.pecas : [];
  if (lista.length > 600) erro_('No máximo 600 peças por planta.');
  const deps = {}; ler_(ABA.AREAS).forEach(function (a) { deps[String(a['Área']).trim().toUpperCase()] = true; });
  const ligadas = {}, ids = {};
  const pecas = lista.map(function (p, i) {
    const rot = 'Peça ' + (i + 1) + ': ';
    const tipo = String(p.tipo || '');
    if (LAYOUT_TIPOS.indexOf(tipo) < 0) erro_(rot + 'tipo inválido (' + tipo + ').');
    const n = function (v, nome, min, max) { const x = Number(v); if (!isFinite(x) || x < min || x > max) erro_(rot + nome + ' fora do limite (' + min + ' a ' + max + ').'); return Math.round(x * 1000) / 1000; };
    const id = String(p.id || '').slice(0, 20) || ('p' + (i + 1));
    if (ids[id]) erro_(rot + 'identificador repetido.'); ids[id] = true;
    const o = { id: id, tipo: tipo, x: n(p.x, 'posição X', -5, larg + 5), y: n(p.y, 'posição Y', -5, comp + 5), w: n(p.w, 'largura', 0.05, 500), p: n(p.p, 'profundidade', 0.05, 500),
      rot: n(p.rot || 0, 'giro', -360, 360), nome: String(p.nome || '').trim().toUpperCase().slice(0, 30) };
    if (tipo === 'estante' || tipo === 'portapalete') o.h = n(p.h || 2, 'altura', 0.1, 30);
    if (LAYOUT_LIGAVEIS.indexOf(tipo) < 0 && /^#[0-9a-fA-F]{6}$/.test(String(p.cor || ''))) o.cor = String(p.cor).toLowerCase(); // cor escolhida nas peças de referência
    if (LAYOUT_LIGAVEIS.indexOf(tipo) >= 0 && p.dep) {
      o.dep = String(p.dep).trim().toUpperCase();
      if (!deps[o.dep]) erro_(rot + 'tipo de depósito ' + o.dep + ' não existe.');
      o.chave = String(p.chave || '').trim().toUpperCase().slice(0, 40);
      const k = o.dep + '|' + o.chave;
      if (ligadas[k]) erro_(rot + (o.chave ? o.dep + '-' + o.chave : o.dep) + ' já está ligado à peça ' + ligadas[k] + '.');
      ligadas[k] = o.nome || ('peça ' + (i + 1));
    }
    return o;
  });
  const l = linhaDe_(ABA.LAYOUTS, planta);
  if (d.novo && l) erro_('Já existe a planta ' + planta + '.');
  const vAtual = l ? Number(l['Versão']) || 0 : 0;
  if (l && Number(d.versao || 0) !== vAtual) erro_('A planta ' + planta + ' foi alterada por ' + (l['Alterado por'] || 'outra pessoa') + ' depois que você abriu. Atualize os dados e refaça a alteração.');
  // a mesma estrutura não pode estar desenhada em duas plantas
  ler_(ABA.LAYOUTS).forEach(function (x) {
    if (String(x['Planta']).toUpperCase() === planta) return;
    let ps = []; try { ps = JSON.parse(x['Peças'] || '[]'); } catch (e) { ps = []; }
    ps.forEach(function (q) { if (q.dep && ligadas[q.dep + '|' + (q.chave || '')]) erro_((q.chave ? q.dep + '-' + q.chave : q.dep) + ' já está desenhado na planta ' + x['Planta'] + '.'); });
  });
  const campos = { 'Descrição': desc, 'Largura (m)': larg, 'Comprimento (m)': comp, 'Peças': JSON.stringify(pecas), 'Versão': vAtual + 1, 'Alterado em': new Date(), 'Alterado por': eu ? eu.nome : '' };
  if (l) l.gravar(campos); else anexar_(ABA.LAYOUTS, [Object.assign({ 'Planta': planta }, campos)]);
  return { ok: true, planta: planta, versao: vAtual + 1, pecas: pecas.length };
}
/** dados: { planta } — apaga só o desenho */
function excluirLayout_(d, eu) {
  const planta = String(d.planta || '').trim().toUpperCase();
  if (!linhaDe_(ABA.LAYOUTS, planta)) erro_('Planta não encontrada: ' + planta);
  apagarPorChave_(ABA.LAYOUTS, planta);
  return { ok: true };
}

/**
 * Fim do "local padrão" do material: cada local padrão vira a 1ª linha da estratégia, com o endereço fixo
 * (tipo de depósito, área e tipo de posição do próprio endereço) e a coluna Local do material é apagada.
 * Local padrão que não é endereço ativo (GERAL, HIGIENIZACAO, inativo, inexistente) só é apagado.
 * Roda sozinha (na carga dos dados) enquanto houver material com Local preenchido.
 */
function migrarLocalPadrao_() {
  const shM = SpreadsheetApp.getActive().getSheetByName(ABA.MATERIAIS);
  if (!shM) return;
  const vm = shM.getDataRange().getValues(), iLoc = vm[0].indexOf('Local');
  if (iLoc < 0) return;
  const pend = [];
  for (let i = 1; i < vm.length; i++) if (String(vm[i][iLoc] || '').trim()) pend.push([i, String(vm[i][0]).trim().toUpperCase(), String(vm[i][iLoc]).trim().toUpperCase()]);
  if (!pend.length) return;
  garantirColunas_(ABA.ESTRAT);
  const locs = {}; ler_(ABA.LOCAIS).forEach(function (l) { locs[String(l['Código']).trim().toUpperCase()] = l; });
  const est = {}; ler_(ABA.ESTRAT).forEach(function (x) { const c = String(x['Código']).trim().toUpperCase(); (est[c] = est[c] || []).push(x); });
  const porMat = {};
  pend.forEach(function (p) {
    const l = locs[p[2]];
    const serve = l && sim_(l['Ativo']) && String(l['Posição 1'] == null ? '' : l['Posição 1']).trim() && LOCAIS_SISTEMA.indexOf(p[2]) < 0;
    const atuais = (est[p[1]] || []).slice().sort(function (a, b) { return num_(a['Seq.']) - num_(b['Seq.']); });
    if (!serve || atuais.some(function (x) { return String(x['Endereço fixo'] || '').trim().toUpperCase() === p[2]; })) return;
    const nova = { 'Tipo de depósito': String(l['Área'] || '').trim().toUpperCase(), 'Área de armazenamento': String(l['Área de armazenamento'] || '').trim().toUpperCase(), 'Área fixa': 'Não',
      'Tipo de posição': String(l['Tipo de posição'] || '').trim().toUpperCase(), 'Tipo fixo': 'Não', 'Nº máx. de endereços': '', 'Nº máx. fixo': 'Não', 'Quantidade máxima': '',
      'Limite ao juntar (%)': '', 'Sempre posição vazia': 'Não', 'Ignorar na entrada': 'Não', 'Endereço fixo': p[2] };
    const resto = atuais.map(function (x) { const o = {}; CAB.EstrategiaMaterial.slice(2, 13).concat(['Endereço fixo']).forEach(function (k) { o[k] = x[k] == null ? '' : x[k]; }); return o; });
    porMat[p[1]] = [nova].concat(resto).slice(0, 20);
  });
  if (Object.keys(porMat).length) gravarEstrategias_(porMat, 'substituir', { nome: 'Migração (local padrão)' });
  pend.forEach(function (p) { shM.getRange(p[0] + 1, iLoc + 1).setValue(''); });
  console.log('Local padrão: ' + pend.length + ' material(is) limpos, ' + Object.keys(porMat).length + ' com endereço fixo na estratégia.');
}

/** Cria vários endereços pela estrutura da área. dados: { area, faixas: [{ de, ate }] (uma por parte), tipo, descricao } */
/** Valores de uma faixa do gerador: números (1 a 12) ou letras (A a D, AA a AC), respeitando o tamanho da parte. */
function seqFaixa_(de, ate, e) {
  const a = String(de == null ? '' : de).trim().toUpperCase(), b = String(ate == null ? '' : ate).trim().toUpperCase(), nome = e.nome || e.n || 'Parte', dig = e.digitos || e.dig;
  if (/^\d+$/.test(a) && /^\d+$/.test(b)) {
    const x = parseInt(a, 10), y = parseInt(b, 10), max = Math.pow(10, dig) - 1;
    if (x > y || y > max) erro_(nome + ': números de 0 a ' + max + ', com o início menor ou igual ao fim.');
    const l = []; for (let v = x; v <= y && l.length <= 500; v++) l.push(v); return l;
  }
  if (/^[A-Z]+$/.test(a) && /^[A-Z]+$/.test(b)) {
    const n = t => t.split('').reduce(function (s, c) { return s * 26 + c.charCodeAt(0) - 64; }, 0);
    const t = v => { let s = ''; while (v > 0) { const r = (v - 1) % 26; s = String.fromCharCode(65 + r) + s; v = Math.floor((v - 1) / 26); } return s; };
    const x = n(a), y = n(b);
    if (x > y) erro_(nome + ': a letra inicial vem depois da final.');
    if (b.length > dig) erro_(nome + ': no máximo ' + dig + ' letra(s).');
    const l = []; for (let v = x; v <= y && l.length <= 500; v++) l.push(t(v)); return l;
  }
  erro_(nome + ': use números nos dois campos (ex.: 1 a 12) ou letras nos dois (ex.: A a D).');
}
function gerarEnderecos_(d, eu) {
  garantirColunas_(ABA.LOCAIS);
  const area = String(d.area || '').trim().toUpperCase();
  const a = areaDe_(area);
  if (!a) erro_('Área não cadastrada: ' + area);
  if (!sim_(a['Ativo'])) erro_('A área ' + area + ' está inativa.');
  const est = estruturaDe_(a['Estrutura']);
  if (!est.length) erro_('O tipo de depósito ' + area + ' não tem estrutura de endereço. Defina em WMS → Endereços → Tipos de depósito.');
  if ((d.faixas || []).length !== est.length) erro_('Informe a faixa de cada parte: ' + est.map(function (e) { return e.nome; }).join(', ') + '.');
  const fx = d.faixas.map(function (f, i) { return seqFaixa_(f.de, f.ate, est[i]); });
  let total = 1;
  fx.forEach(function (l) { total *= l.length; });
  if (total > 500) erro_('No máximo 500 endereços por vez (pedido: ' + total + ').');
  const existe = {}; ler_(ABA.LOCAIS).forEach(function (l) { existe[String(l['Código']).toUpperCase()] = true; });
  const tipo = TIPOS_LOCAL.indexOf(a['Tipo']) >= 0 ? a['Tipo'] : 'Armazenagem'; // o tipo vem sempre da área
  const armzGer = armzLocal_({ areaArm: d.areaArm, tipoPos: d.tipoPos }, area, null);
  const novos = [], agora = new Date();
  let jaExistiam = 0;
  const combinar = function (i, atual) {
    if (i === fx.length) {
      const m = montarEndereco_(area, est, atual);
      if (existe[m.cod]) { jaExistiam++; return; }
      novos.push(Object.assign({ 'Código': m.cod, 'Descrição': String(d.descricao || '').trim(), 'Área': area, 'Ativo': 'Sim', 'Cadastrado em': agora, 'Cadastrado por': eu ? eu.nome : '', 'Tipo': tipo,
        'Posição 1': m.partes[0] || '', 'Posição 2': m.partes[1] || '', 'Posição 3': m.partes[2] || '', 'Posição 4': m.partes[3] || '' }, armzGer));
      return;
    }
    fx[i].forEach(function (v) { combinar(i + 1, atual.concat([v])); });
  };
  combinar(0, []);
  anexar_(ABA.LOCAIS, novos);
  return { ok: true, criados: novos.length, existentes: jaExistiam, codigos: novos.map(function (x) { return x['Código']; }) };
}

// ---------------------------------------------------------------------------
// Armazenagem: tipos de posição, áreas de armazenamento, medidas dos materiais e configuração
// Medidas sempre gravadas em metros, quilos e m³ (o site converte de cm, mm e g).
// ---------------------------------------------------------------------------
const CONTROLES_SAIDA = ['FIFO', 'FEFO', 'LIFO'];
const ARMZ_MODOS = ['Desligado', 'Avisar', 'Bloquear'];
// destino da entrada quando o material não tem estratégia ativa / quando nenhuma linha acha espaço (locais especiais, criados sozinhos)
const LOCAL_SEM_ESTRATEGIA = 'SEM_ESTRATEGIA', LOCAL_TRANSITORIO = 'TRANSITORIO', LOCAL_RECEBIMENTO = 'RECEBIMENTO', LOCAL_PRONTOS = 'PRONTOS';
const ARMZ_DESEMPATE = ['Mais cheia', 'Mais vazia', 'Ordem do endereço'];
// o que já pode ser ligado (as próximas etapas acrescentam aqui)
const ARMZ_PRONTO = { 'Armazenagem: checagem de capacidade': true, 'Armazenagem: material fora do tipo de depósito ou da área': true, 'Armazenagem: estratégia de entrada': true,
  'Armazenagem: saldo por lote e validade': true, 'Armazenagem: saída de lote vencido': true, 'Armazenagem: lote obrigatório na entrada': true,
  'Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)': true, 'Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)': true, 'Armazenagem: tarefas na requisição (S01)': true,
  'Armazenagem: tarefas na entrega de EPI (S02/S03)': true, 'Armazenagem: tarefas na entrada (E01/E02/E05)': true };
const LOTE_VENCIDO_MODOS = ['Bloquear', 'Avisar', 'Liberar'];

/** número de medida: '' (vazio) ou > 0 até o máximo */
function medida_(v, nome, max) {
  if (v === '' || v == null) return '';
  const n = num_(v);
  if (!(n >= 0) || n > max) erro_(nome + ': valor inválido (0 a ' + max + ').');
  return n === 0 ? '' : Math.round(n * 1e6) / 1e6;
}
function volume_(a, l, p) { return a && l && p ? Math.round(a * l * p * 1e9) / 1e9 : ''; }
function depositoDe_(cod) { cod = String(cod || '').trim().toUpperCase(); return cod ? areaDe_(cod) : null; }
function areaArmDe_(cod) {
  cod = String(cod || '').trim().toUpperCase();
  return cod ? (ler_(ABA.AREAS_ARM).filter(function (a) { return String(a['Área']).trim().toUpperCase() === cod; })[0] || null) : null;
}
function tipoPosDe_(cod) {
  cod = String(cod || '').trim().toUpperCase();
  return cod ? (ler_(ABA.TIPOS_POS).filter(function (t) { return String(t['Tipo']).trim().toUpperCase() === cod; })[0] || null) : null;
}

/** Campos de armazenagem do endereço (só os informados em d). deposito = código da "Área" do endereço. */
function armzLocal_(d, deposito, atual) {
  const o = {};
  atual = atual || {};
  if (d.areaArm !== undefined) {
    const c = String(d.areaArm || '').trim().toUpperCase();
    if (c) {
      const a = areaArmDe_(c);
      if (!a) erro_('Área de armazenamento não cadastrada: ' + c + '.');
      if (!sim_(a['Ativo']) && c !== String(atual['Área de armazenamento'] || '').toUpperCase()) erro_('A área de armazenamento ' + c + ' está inativa.');
      const dep = String(a['Tipo de depósito'] || '').trim().toUpperCase();
      if (dep && deposito && dep !== deposito) erro_('A área de armazenamento ' + c + ' é do tipo de depósito ' + dep + '; o endereço é do ' + deposito + '.');
    }
    o['Área de armazenamento'] = c;
  }
  if (d.tipoPos !== undefined) {
    const c = String(d.tipoPos || '').trim().toUpperCase();
    if (c) {
      const t = tipoPosDe_(c);
      if (!t) erro_('Tipo de posição não cadastrado: ' + c + '.');
      if (!sim_(t['Ativo']) && c !== String(atual['Tipo de posição'] || '').toUpperCase()) erro_('O tipo de posição ' + c + ' está inativo.');
    }
    o['Tipo de posição'] = c;
  }
  if (d.bloqEnt !== undefined || d.bloqSai !== undefined) {
    const be = d.bloqEnt !== undefined ? !!d.bloqEnt : sim_(atual['Bloqueio de entrada']);
    const bs = d.bloqSai !== undefined ? !!d.bloqSai : sim_(atual['Bloqueio de saída']);
    const mot = String(d.motivoBloq == null ? atual['Motivo do bloqueio'] || '' : d.motivoBloq).trim();
    if ((be || bs) && !mot) erro_('Informe o motivo do bloqueio.');
    o['Bloqueio de entrada'] = be ? 'Sim' : 'Não'; o['Bloqueio de saída'] = bs ? 'Sim' : 'Não'; o['Motivo do bloqueio'] = be || bs ? mot : '';
  }
  return o;
}

/** Campos de armazenagem do material. a = { altura, largura, profundidade, peso (m e kg), controleSaida }; validade = controla validade */
function armzMaterial_(a, validade, nome) {
  const pre = nome ? nome + ': ' : '';
  const alt = medida_(a.altura, pre + 'altura', 100), lar = medida_(a.largura, pre + 'largura', 100), pro = medida_(a.profundidade, pre + 'profundidade', 100);
  const peso = medida_(a.peso, pre + 'peso', 100000);
  const n = [alt, lar, pro].filter(function (x) { return x !== ''; }).length;
  if (n && n < 3) erro_(pre + 'informe as três medidas (altura, largura e profundidade) ou nenhuma.');
  const ctl = String(a.controleSaida || '').trim().toUpperCase();
  if (ctl && CONTROLES_SAIDA.indexOf(ctl) < 0) erro_(pre + 'controle de saída inválido: use FIFO, FEFO ou LIFO.');
  if (ctl === 'FEFO' && !validade) erro_(pre + 'FEFO usa a validade: marque "Controla validade / lote" ou escolha FIFO.');
  return { 'Altura (m)': alt, 'Largura (m)': lar, 'Profundidade (m)': pro, 'Volume (m³)': volume_(alt, lar, pro), 'Peso (kg)': peso, 'Controle de saída': ctl };
}

/** Cria (se faltar) os locais especiais SEM_ESTRATEGIA e TRANSITORIO, cada um como tipo de depósito sem estrutura. */
function garantirLocaisArmz_(eu, comRecebimento, comProntos) {
  [[LOCAL_SEM_ESTRATEGIA, 'Entradas de material sem estratégia de armazenagem cadastrada'], [LOCAL_TRANSITORIO, 'Aguardando endereçamento (sem espaço pela estratégia)']]
    .concat(comRecebimento ? [[LOCAL_RECEBIMENTO, 'Recebido, aguardando a tarefa de armazenagem']] : [])
    .concat(comProntos ? [[LOCAL_PRONTOS, 'Separado para requisição, aguardando a retirada']] : []).forEach(function (x) {
    if (!areaDe_(x[0])) anexar_(ABA.AREAS, [{ 'Área': x[0], 'Descrição': x[1], 'Tipo': 'Armazenagem', 'Ativo': 'Sim', 'Estrutura': '' }]);
    if (!linhaDe_(ABA.LOCAIS, x[0])) anexar_(ABA.LOCAIS, [{ 'Código': x[0], 'Descrição': x[1], 'Área': x[0], 'Ativo': 'Sim', 'Cadastrado em': new Date(), 'Cadastrado por': eu ? eu.nome : '', 'Tipo': 'Armazenagem' }]);
  });
}

/** Valida e monta uma linha de estratégia. l = { tipoDeposito, areaArm, areaFixa, tipoPos, tipoFixo, nMax, nMaxFixo, qtdMax, limite, vazia, ignorar } */
function linhaEstrategia_(l, pre) {
  const dep = String(l.tipoDeposito || '').trim().toUpperCase();
  if (!dep) erro_(pre + 'informe o tipo de depósito.');
  const x = depositoDe_(dep);
  if (!x) erro_(pre + 'tipo de depósito não cadastrado: ' + dep + '.');
  if (dep === LOCAL_SEM_ESTRATEGIA || dep === LOCAL_TRANSITORIO || dep === LOCAL_RECEBIMENTO || dep === LOCAL_PRONTOS || dep === LOCAL_LAVANDERIA) erro_(pre + dep + ' não pode ser usado na estratégia.');
  const ar = String(l.areaArm || '').trim().toUpperCase();
  if (ar) {
    const a = areaArmDe_(ar);
    if (!a) erro_(pre + 'área de armazenamento não cadastrada: ' + ar + '.');
    const d2 = String(a['Tipo de depósito'] || '').trim().toUpperCase();
    if (d2 !== dep) erro_(pre + 'a área de armazenamento ' + ar + ' é do tipo de depósito ' + d2 + ', não do ' + dep + '.');
  }
  const tp = String(l.tipoPos || '').trim().toUpperCase();
  if (tp && !tipoPosDe_(tp)) erro_(pre + 'tipo de posição não cadastrado: ' + tp + '.');
  const inteiro = function (v, nome, max) {
    if (v === '' || v == null) return '';
    const n = num_(v);
    if (!(n >= 0) || n > max || Math.round(n) !== n) erro_(pre + nome + ': use um número inteiro de 0 a ' + max + '.');
    return n || '';
  };
  const nMax = inteiro(l.nMax, 'nº máx. de endereços', 9999);
  const qtdMax = l.qtdMax === '' || l.qtdMax == null ? '' : num_(l.qtdMax);
  if (qtdMax !== '' && !(qtdMax >= 0)) erro_(pre + 'quantidade máxima inválida.');
  const lim = inteiro(l.limite, 'limite ao juntar (%)', 100);
  const sn = function (v) { return v === true || sim_(v) ? 'Sim' : 'Não'; };
  if (sim_(sn(l.areaFixa)) && !ar) erro_(pre + 'marque "área fixa" só com uma área de armazenamento informada.');
  if (sim_(sn(l.tipoFixo)) && !tp) erro_(pre + 'marque "tipo fixo" só com um tipo de posição informado.');
  if (sim_(sn(l.nMaxFixo)) && !nMax) erro_(pre + 'marque "nº máx. fixo" só com o número máximo informado.');
  const fx = String(l.enderecoFixo || '').trim().toUpperCase();
  if (fx) {
    const e = linhaDe_(ABA.LOCAIS, fx);
    if (!e) erro_(pre + 'endereço fixo não cadastrado: ' + fx + '.');
    if (!sim_(e['Ativo'])) erro_(pre + 'o endereço fixo ' + fx + ' está inativo.');
    if (String(e['Área'] || '').trim().toUpperCase() !== dep) erro_(pre + 'o endereço fixo ' + fx + ' não é do tipo de depósito ' + dep + '.');
    if (!String(e['Posição 1'] == null ? '' : e['Posição 1']).trim()) erro_(pre + fx + ' é local especial e não pode ser endereço fixo.');
    const ea = String(e['Área de armazenamento'] || '').trim().toUpperCase(), et = String(e['Tipo de posição'] || '').trim().toUpperCase();
    if (sim_(sn(l.areaFixa)) && ar && ar !== ea) erro_(pre + 'a área ' + ar + ' é fixa, mas o endereço fixo ' + fx + ' é da área ' + (ea || 'nenhuma') + '.');
    if (sim_(sn(l.tipoFixo)) && tp && tp !== et) erro_(pre + 'o tipo de posição ' + tp + ' é fixo, mas o endereço fixo ' + fx + ' é ' + (et || 'sem tipo') + '.');
  }
  return { 'Endereço fixo': fx, 'Tipo de depósito': dep, 'Área de armazenamento': ar, 'Área fixa': sn(l.areaFixa), 'Tipo de posição': tp, 'Tipo fixo': sn(l.tipoFixo),
    'Nº máx. de endereços': nMax, 'Nº máx. fixo': sn(l.nMaxFixo), 'Quantidade máxima': qtdMax === 0 ? '' : qtdMax, 'Limite ao juntar (%)': lim,
    'Sempre posição vazia': sn(l.vazia), 'Ignorar na entrada': sn(l.ignorar) };
}
/** Grava as linhas de estratégia de vários materiais. porMat = { código: [linhas já validadas] }; modo 'substituir' | 'acrescentar' */
function gravarEstrategias_(porMat, modo, eu) {
  garantirColunas_(ABA.ESTRAT);
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.ESTRAT), agora = new Date();
  const atuais = ler_(ABA.ESTRAT);
  const cods = Object.keys(porMat);
  if (modo !== 'acrescentar') {
    const vals = sh.getDataRange().getValues();
    for (let i = vals.length - 1; i >= 1; i--) if (cods.indexOf(String(vals[i][0]).trim().toUpperCase()) >= 0) sh.deleteRow(i + 1);
  }
  const novos = [];
  cods.forEach(function (c) {
    let seq = modo === 'acrescentar' ? atuais.filter(function (x) { return String(x['Código']).toUpperCase() === c; }).length : 0;
    porMat[c].forEach(function (l) { seq++; novos.push(Object.assign({ 'Código': c, 'Seq.': seq }, l, { 'Alterado em': agora, 'Alterado por': eu ? eu.nome : '' })); });
  });
  anexar_(ABA.ESTRAT, novos);
  return novos.length;
}
/** dados: { codigos: [..], linhas: [{…}], modo: 'substituir' | 'acrescentar' } — linhas vazias + substituir = apaga a estratégia */
function salvarEstrategia_(d, eu) {
  const mats = mapaMateriais_();
  const cods = (d.codigos || []).map(function (c) { return String(c || '').trim().toUpperCase(); }).filter(Boolean);
  if (!cods.length) erro_('Escolha pelo menos um material.');
  if (cods.length > 1000) erro_('No máximo 1.000 materiais por vez.');
  cods.forEach(function (c) { if (!mats[c]) erro_('Material não encontrado: ' + c + '.'); });
  const linhas = (d.linhas || []).map(function (l, i) { return linhaEstrategia_(l, 'Linha ' + (i + 1) + ': '); });
  if (linhas.length > 20) erro_('No máximo 20 linhas de estratégia por material.');
  const fxs = linhas.map(function (l) { return l['Endereço fixo']; }).filter(Boolean);
  if (fxs.some(function (f, i) { return fxs.indexOf(f) !== i; })) erro_('O mesmo endereço fixo aparece em mais de uma linha.');
  const modo = d.modo === 'acrescentar' ? 'acrescentar' : 'substituir';
  if (modo === 'acrescentar' && !linhas.length) erro_('Inclua pelo menos uma linha para acrescentar.');
  garantirLocaisArmz_(eu);
  const porMat = {}; cods.forEach(function (c) { porMat[c] = linhas; });
  return { ok: true, materiais: cods.length, linhas: gravarEstrategias_(porMat, modo, eu) };
}

/** dados: { tipo, descricao, altura, largura, profundidade (m), pesoMax (kg), ativo, novo } */
function salvarTipoPosicao_(d, eu) {
  const tipo = String(d.tipo || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(tipo)) erro_('Código do tipo de posição: de 1 a 4 letras ou números (ex.: GA, PR, PP).');
  const desc = String(d.descricao || '').trim().toUpperCase();
  if (!desc) erro_('Informe a descrição (ex.: GAVETA).');
  const alt = medida_(d.altura, 'Altura', 100), lar = medida_(d.largura, 'Largura', 100), pro = medida_(d.profundidade, 'Profundidade', 100), peso = medida_(d.pesoMax, 'Peso máximo', 100000);
  if (!alt || !lar || !pro || !peso) erro_('Informe altura, largura, profundidade e peso máximo.');
  const ativo = d.ativo === false ? 'Não' : 'Sim';
  const l = linhaDe_(ABA.TIPOS_POS, tipo);
  if (d.novo && l) erro_('Já existe o tipo de posição ' + tipo + '.');
  if (ativo === 'Não') {
    const n = ler_(ABA.LOCAIS).filter(function (x) { return String(x['Tipo de posição']).toUpperCase() === tipo && sim_(x['Ativo']); }).length;
    if (n) erro_('O tipo de posição ' + tipo + ' está em ' + n + ' endereço(s) ativo(s). Troque o tipo desses endereços antes de inativar.');
    const e = ler_(ABA.ESTRAT).filter(function (x) { return String(x['Tipo de posição']).toUpperCase() === tipo; }).length;
    if (e) erro_('O tipo de posição ' + tipo + ' está em ' + e + ' linha(s) de estratégia de materiais. Tire das estratégias antes de inativar.');
  }
  garantirLocaisArmz_(eu);
  const campos = { 'Descrição': desc, 'Altura (m)': alt, 'Largura (m)': lar, 'Profundidade (m)': pro, 'Volume (m³)': volume_(alt, lar, pro), 'Peso máximo (kg)': peso,
    'Ativo': ativo, 'Alterado em': new Date(), 'Alterado por': eu ? eu.nome : '' };
  if (l) l.gravar(campos); else anexar_(ABA.TIPOS_POS, [Object.assign({ 'Tipo': tipo }, campos)]);
  return { ok: true, tipo: tipo };
}

/** dados: { area, descricao, tipoDeposito, ativo, novo } */
function salvarAreaArm_(d, eu) {
  const area = String(d.area || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(area)) erro_('Código da área de armazenamento: de 2 a 6 letras ou números (ex.: ROL, MEC).');
  const desc = String(d.descricao || '').trim().toUpperCase();
  if (!desc) erro_('Informe a descrição (ex.: ROLAMENTOS).');
  const dep = String(d.tipoDeposito || '').trim().toUpperCase();
  const x = depositoDe_(dep);
  if (!x) erro_('Escolha o tipo de depósito da área.');
  const ativo = d.ativo === false ? 'Não' : 'Sim';
  const l = linhaDe_(ABA.AREAS_ARM, area);
  if (d.novo && l) erro_('Já existe a área de armazenamento ' + area + '.');
  const locs = ler_(ABA.LOCAIS).filter(function (z) { return String(z['Área de armazenamento']).toUpperCase() === area && sim_(z['Ativo']); });
  const mats = ler_(ABA.ESTRAT).filter(function (z) { return String(z['Área de armazenamento']).toUpperCase() === area; });
  if (l && String(l['Tipo de depósito']).toUpperCase() !== dep && (locs.length || mats.length))
    erro_('A área ' + area + ' já está em ' + locs.length + ' endereço(s) e ' + mats.length + ' linha(s) de estratégia. Não dá para trocar o tipo de depósito dela.');
  if (ativo === 'Não' && (locs.length || mats.length)) erro_('A área ' + area + ' está em ' + locs.length + ' endereço(s) ativos e ' + mats.length + ' linha(s) de estratégia. Tire a área deles antes de inativar.');
  garantirLocaisArmz_(eu);
  const campos = { 'Descrição': desc, 'Tipo de depósito': dep, 'Ativo': ativo, 'Alterado em': new Date(), 'Alterado por': eu ? eu.nome : '' };
  if (l) l.gravar(campos); else anexar_(ABA.AREAS_ARM, [Object.assign({ 'Área': area }, campos)]);
  return { ok: true, area: area };
}

/** dados: { parametros: { 'Armazenagem: …': valor } } — só as chaves de armazenagem e só o que já está pronto */
function salvarConfigArmazenagem_(d, eu) {
  const p = d.parametros || {}, out = {};
  Object.keys(p).forEach(function (k) {
    const v = String(p[k] == null ? '' : p[k]).trim();
    if (k.indexOf('Armazenagem: ') !== 0 || CONFIG_EDITAVEIS.indexOf(k) < 0) erro_('Parâmetro desconhecido: ' + k);
    if (k === 'Armazenagem: desempate da estratégia') {
      if (ARMZ_DESEMPATE.indexOf(v) < 0) erro_('Desempate inválido.');
    } else if (k === 'Armazenagem: saída de lote vencido') {
      if (LOTE_VENCIDO_MODOS.indexOf(v) < 0) erro_('Valor inválido para "' + k + '".');
    } else {
      const modos = /checagem|fora do tipo|fora da ordem/.test(k) ? ARMZ_MODOS : ['Sim', 'Não'];
      if (modos.indexOf(v) < 0) erro_('Valor inválido para "' + k + '".');
      if (v !== (modos === ARMZ_MODOS ? 'Desligado' : 'Não') && !ARMZ_PRONTO[k]) erro_('"' + k.replace('Armazenagem: ', '') + '" ainda não está disponível: chega numa próxima etapa.');
    }
    out[k] = v;
  });
  [['Armazenagem: tarefas na requisição (S01)', ['S01'], 'na requisição'], ['Armazenagem: tarefas na entrega de EPI (S02/S03)', ['S02', 'S03'], 'na entrega de EPI'],
    ['Armazenagem: tarefas na entrada (E01/E02/E05)', ['T01'], 'na entrada']].forEach(function (x) {
    if (out[x[0]] !== 'Não') return;
    const ab = tarefasAbertas_().filter(function (t) { return x[1].indexOf(String(t['Movimento'] || 'S01')) >= 0; }).length;
    if (x[1][0] === 'S01') {
      const rq = ler_(ABA.SOLIC).filter(function (s) { return s['Etapa'] && ['Pendente', 'Aprovada'].indexOf(s['Status']) >= 0; });
      if (rq.length) erro_('Há ' + rq.length + ' requisição(ões) em aberto (' + rq.slice(0, 5).map(function (s) { return s['Nº']; }).join(', ') + (rq.length > 5 ? '…' : '') + '). Entregue ou cancele antes de desligar.');
    }
    if (ab) erro_('Há ' + ab + ' tarefa(s) de estoque abertas ' + x[2] + '. Confirme ou cancele (WMS → Tarefas) antes de desligar.');
  });
  return salvarConfig_({ parametros: out });
}

/**
 * Importa medidas e regras de armazenagem de uma planilha. Tudo ou nada: com qualquer erro, nada é gravado.
 * dados: { materiais: [{ codigo, altura, largura, profundidade, peso, controleSaida }], enderecos: [{ codigo, tipoPos, areaArm }],
 *          estrategias: [{ codigo, linha, seq, tipoDeposito, areaArm, areaFixa, tipoPos, tipoFixo, nMax, nMaxFixo, qtdMax, limite, vazia, ignorar }] }
 * Materiais e endereços: célula vazia = mantém o que já está no cadastro. Estratégia: o material que aparece na planilha tem as linhas trocadas.
 */
function importarArmazenagem_(d, eu) {
  const ms = d.materiais || [], es = d.enderecos || [], ts = d.estrategias || [];
  if ((ms.length || ts.length) && eu.permissoes.indexOf('materiais') < 0) erro_('Seu perfil (' + eu.perfil + ') não pode alterar materiais.');
  if (es.length && eu.permissoes.indexOf('locais') < 0) erro_('Seu perfil (' + eu.perfil + ') não pode alterar endereços.');
  if (!ms.length && !es.length && !ts.length) erro_('A planilha não tem linhas para importar.');
  if (ms.length + es.length + ts.length > 3000) erro_('No máximo 3.000 linhas por vez.');
  garantirColunas_(ABA.MATERIAIS); garantirColunas_(ABA.LOCAIS);
  const erros = [], grav = [];
  const vazio = function (v) { return v === '' || v == null; };
  const mats = mapaMateriais_();
  ms.forEach(function (r, i) {
    const cod = String(r.codigo || '').trim().toUpperCase(), m = mats[cod];
    if (!m) { erros.push('Material linha ' + (r.linha || i + 2) + ': código não encontrado (' + cod + ').'); return; }
    const a = {
      altura: vazio(r.altura) ? m['Altura (m)'] : r.altura, largura: vazio(r.largura) ? m['Largura (m)'] : r.largura, profundidade: vazio(r.profundidade) ? m['Profundidade (m)'] : r.profundidade,
      peso: vazio(r.peso) ? m['Peso (kg)'] : r.peso, controleSaida: vazio(r.controleSaida) ? m['Controle de saída'] : r.controleSaida };
    try { grav.push([ABA.MATERIAIS, cod, armzMaterial_(a, sim_(m['Controla validade']), cod)]); } catch (e) { erros.push('Material linha ' + (r.linha || i + 2) + ': ' + e.message); }
  });
  const locs = {}; ler_(ABA.LOCAIS).forEach(function (l) { locs[String(l['Código']).trim().toUpperCase()] = l; });
  es.forEach(function (r, i) {
    const cod = String(r.codigo || '').trim().toUpperCase(), l = locs[cod];
    if (!l) { erros.push('Endereço linha ' + (r.linha || i + 2) + ': endereço não encontrado (' + cod + ').'); return; }
    const x = {};
    if (!vazio(r.tipoPos)) x.tipoPos = r.tipoPos;
    if (!vazio(r.areaArm)) x.areaArm = r.areaArm;
    try { grav.push([ABA.LOCAIS, cod, armzLocal_(x, String(l['Área'] || '').trim().toUpperCase(), l)]); } catch (e) { erros.push('Endereço linha ' + (r.linha || i + 2) + ': ' + e.message); }
  });
  const porMat = {};
  ts.slice().sort(function (a, b) { return num_(a.seq) - num_(b.seq); }).forEach(function (r, i) {
    const cod = String(r.codigo || '').trim().toUpperCase(), nl = 'Estratégia linha ' + (r.linha || i + 2) + ' (' + cod + '): ';
    if (!mats[cod]) { erros.push(nl + 'código não encontrado.'); return; }
    try { (porMat[cod] = porMat[cod] || []).push(linhaEstrategia_(r, '')); } catch (e) { erros.push(nl + e.message); }
  });
  if (Object.keys(porMat).some(function (c) { return porMat[c].length > 20; })) erros.push('Estratégia: no máximo 20 linhas por material.');
  if (erros.length) return { ok: false, erro: erros.length + ' linha(s) com erro. Nada foi gravado.', erros: erros.slice(0, 200) };
  if (ts.length) { garantirLocaisArmz_(eu); gravarEstrategias_(porMat, 'substituir', eu); }
  // grava de uma vez por aba
  [ABA.MATERIAIS, ABA.LOCAIS].forEach(function (aba) {
    const sh = SpreadsheetApp.getActive().getSheetByName(aba), vals = sh.getDataRange().getValues(), cab = vals[0], idx = {};
    vals.forEach(function (l, k) { if (k > 0) idx[String(l[0]).trim().toUpperCase()] = k; });
    grav.filter(function (g) { return g[0] === aba; }).forEach(function (g) {
      const k = idx[g[1]];
      Object.keys(g[2]).forEach(function (c) { const j = cab.indexOf(c); if (j >= 0) sh.getRange(k + 1, j + 1).setValue(g[2][c]); });
    });
  });
  return { ok: true, materiais: ms.length, enderecos: es.length, estrategias: Object.keys(porMat).length };
}

// ---------------------------------------------------------------------------
// Inventário em etapas: abrir (bloqueia) → 1ª contagem cega → 2ª contagem das divergências → aprovação → ajustes
// ---------------------------------------------------------------------------
const INV_ABERTO = ['Em contagem', 'Recontagem', 'Ajuste de diferenças', 'Aguardando aprovação'];

function invAbertos_() {
  return ler_(ABA.INV).filter(function (i) { return INV_ABERTO.indexOf(i['Status']) >= 0; }).map(function (i) {
    const locs = {}; String(i['Locais'] || '').split(',').map(function (x) { return x.trim().toUpperCase(); }).filter(Boolean).forEach(function (x) { locs[x] = true; });
    let mats = null;
    if (String(i['Materiais'] || '').trim()) { mats = {}; String(i['Materiais']).split(',').forEach(function (x) { mats[x.trim()] = true; }); }
    return { id: i['ID'], familia: i['Família'] || 'Todas', locais: locs, todosLocais: !Object.keys(locs).length || locs['TODOS'], materiais: mats, data: dataStr_(i['Data']), status: i['Status'] };
  });
}
/** Devolve o ID do inventário que bloqueia o material naquele local (ou null). */
function bloqueioInv_(invs, codigo, familia, local, invId) {
  for (let k = 0; k < (invs || []).length; k++) {
    const inv = invs[k];
    if (invId && inv.id === invId) continue;
    if (!inv.todosLocais && !inv.locais[local]) continue;
    if (inv.materiais) { if (inv.materiais[codigo]) return inv.id; continue; }
    if (inv.familia === 'Todas' || inv.familia === familia) return inv.id;
  }
  return null;
}

/** dados: { data, tipo: 'Geral'|'Rotativo', locais: [] (vazio = todos), familia, materiais: [] (rotativo), observacao } */
function abrirInventario_(d, eu) {
  const data = parseData_(d.data);
  if (!data) erro_('Informe a data do inventário.');
  if (fmtData_(data) > fmtData_(new Date())) erro_('A data não pode ser futura.');
  const fimF = fimFechado_();
  if (fimF && fmtData_(data) <= fimF) erro_('Período fechado até ' + dataBR_(fimF) + '. Use uma data posterior.');
  const tipo = d.tipo === 'Rotativo' ? 'Rotativo' : d.tipo === 'Item' ? 'Item' : 'Geral';
  const locSel = (d.locais || []).map(function (x) { return String(x).trim().toUpperCase(); }).filter(Boolean);
  const matSel = tipo !== 'Geral' ? (d.materiais || []).map(String) : [];
  if (tipo === 'Rotativo' && !matSel.length) erro_('Escolha os materiais do inventário rotativo.');
  if (tipo === 'Item' && matSel.length !== 1) erro_('Escolha o material do inventário por item.');
  const familia = tipo !== 'Geral' ? 'Todas' : (d.familia || 'Todas');
  const mats = ler_(ABA.MATERIAIS);
  const est = estado_(ler_(ABA.MOV));
  const cas = mapaCAs_();
  const locais = {}; ler_(ABA.LOCAIS).forEach(function (l) { locais[String(l['Código']).trim().toUpperCase()] = sim_(l['Ativo']); });
  locSel.forEach(function (l) { if (!(l in locais)) erro_('Local não cadastrado: ' + l); if (l === LOCAL_PRONTOS) erro_('PRONTOS não entra em inventário: confira pela lista de requisições prontas.'); });
  const abertos = invAbertos_();
  const itens = [], vistos = {}, semLocal = [], fixosInv = fixosDe_();
  // saldo por lote: material que controla validade é contado por lote (lote, validade e entrada aparecem na contagem cega)
  const porLote = loteLigado_(), L = porLote ? lotes_(ler_(ABA.MOV)) : null;
  mats.forEach(function (m) {
    const cod = m['Código'];
    if (tipo !== 'Geral' ? matSel.indexOf(cod) < 0 : (familia !== 'Todas' && m['Família'] !== familia)) return;
    const e = est[cod] || { locais: {}, cm: 0 };
    const add = function (loc) {
      if (!loc || loc === LOCAL_PRONTOS || (loc === LOCAL_LAVANDERIA && locSel.indexOf(loc) < 0) || vistos[cod + '|' + loc] || (locSel.length && locSel.indexOf(loc) < 0)) return;
      if (!sim_(m['Ativo']) && Math.abs(e.locais[loc] || 0) < 1e-9) return;
      vistos[cod + '|' + loc] = true;
      const bl = bloqueioInv_(abertos, cod, m['Família'], loc, null);
      if (bl) erro_(cod + ' em ' + loc + ' já está no inventário ' + bl + '.');
      const ls = porLote && sim_(m['Controla validade']) ? ((L[cod] || {})[loc] || []).filter(function (l) { return Math.abs(l.q) > 1e-9; }).sort(ordemLotes_) : [];
      if (ls.length) ls.forEach(function (l) { itens.push({ cod: cod, desc: m['Descrição'], loc: loc, sis: arred_(l.q), custo: custoEm_(m, e, cas, loc), lote: l.lote, val: l.val, ent: l.ent }); });
      else itens.push({ cod: cod, desc: m['Descrição'], loc: loc, sis: arred_(e.locais[loc] || 0), custo: custoEm_(m, e, cas, loc) });
    };
    // só os locais com saldo
    const comSaldo = Object.keys(e.locais).filter(function (l) { return Math.abs(e.locais[l]) > 1e-9 && l !== SEM_LOCAL; });
    if (tipo === 'Item' || locSel.length && tipo === 'Rotativo') {
      // por item (ou contagem pedida por falta): os endereços escolhidos (com ou sem saldo); nenhum = contagem zerada sem endereço
      if (locSel.length) locSel.forEach(function (l) { vistos[cod + '|' + l] = false; add(l); });
      else { const bl = bloqueioInv_(abertos, cod, m['Família'], SEM_LOCAL, null); if (bl) erro_(cod + ' já está no inventário ' + bl + '.');
        vistos[cod + '|' + SEM_LOCAL] = true; itens.push({ cod: cod, desc: m['Descrição'], loc: SEM_LOCAL, sis: arred_(e.locais[SEM_LOCAL] || 0), custo: custoUnit_(m, e, cas) }); }
      return;
    }
    comSaldo.forEach(add);
    // rotativo: material escolhido sem saldo em nenhum endereço é contado no 1º endereço fixo (se achar, entra como sobra)
    if (tipo === 'Rotativo' && !comSaldo.length) {
      const lp = (fixosInv[cod] || [])[0] || '';
      if (!lp) semLocal.push(cod); else add(lp);
    }
  });
  if (semLocal.length) erro_('Sem saldo e sem endereço fixo: ' + semLocal.join(', ') + '. Informe um endereço fixo na estratégia do material (é onde ele será contado) ou use o inventário por item.');
  if (!itens.length) erro_('Nenhum material neste filtro (local / família).');
  // tarefa de estoque aberta no mesmo material e endereço: confirmar ou cancelar antes de inventariar
  const tAb = tarefasAbertas_().filter(function (t) { return itens.some(function (x) { return x.cod === t['Código'] && x.loc === String(t['Local']).trim().toUpperCase(); }); });
  if (tAb.length) erro_('Há tarefas de estoque abertas nestes itens: ' + tAb.slice(0, 8).map(function (t) { return t['Nº'] + ' (' + t['Código'] + ' em ' + t['Local'] + ')'; }).join(', ') + (tAb.length > 8 ? '…' : '') + '. Atenda a requisição, ou confirme em WMS → Tarefas, antes de abrir o inventário.');
  const id = 'I' + String(proximoNum_(ler_(ABA.INV), 'ID')).padStart(6, '0');
  anexar_(ABA.INV, [{ 'ID': id, 'Data': data, 'Responsável': eu.nome, 'Família': familia, 'Itens contados': 0, 'Observação': String(d.observacao || '').trim(),
    'Registrado em': new Date(), 'Locais': locSel.length ? locSel.join(', ') : 'Todos', 'Status': 'Em contagem', 'Tipo': tipo, 'Materiais': matSel.join(', ') }]);
  itens.sort(function (a, b) { return a.loc.localeCompare(b.loc) || a.cod.localeCompare(b.cod) || ordemLotes_({ val: a.val || '', ent: a.ent || '', lote: a.lote || '' }, { val: b.val || '', ent: b.ent || '', lote: b.lote || '' }); });
  garantirColunas_(ABA.INV_ITENS);
  anexar_(ABA.INV_ITENS, itens.map(function (x) { return { 'Inventário': id, 'Código': x.cod, 'Material': x.desc, 'Saldo no sistema': x.sis, 'Local': x.loc, 'Lote': x.lote || '', 'Validade': parseData_(x.val) || '', 'Entrada do lote': parseData_(x.ent) || '', 'Custo unitário': Math.round(x.custo * 100) / 100 }; }));
  return { ok: true, id: id, itens: itens.length };
}

/** chave da linha do inventário: material + endereço (+ lote, validade e entrada quando a linha é por lote) */
function chaveInv_(cod, loc, lote, val, ent) {
  const k = String(cod) + '|' + String(loc || '').toUpperCase(), l = [String(lote || '').trim().toUpperCase(), dataTxt_(val), dataTxt_(ent)];
  return l.join('') ? k + '|' + l.join('|') : k;
}
function itensInv_(id) {
  const sh = SpreadsheetApp.getActive().getSheetByName(ABA.INV_ITENS);
  const vals = sh.getDataRange().getValues(), cab = vals[0];
  const linhas = [];
  for (let i = 1; i < vals.length; i++) {
    if (vals[i][0] !== id) continue;
    const o = { _linha: i + 1 }; cab.forEach(function (c, k) { o[c] = vals[i][k]; });
    o.k = chaveInv_(o['Código'], o['Local'], o['Lote'], o['Validade'], o['Entrada do lote']);
    linhas.push(o);
  }
  const gravar = function (o, campos) { Object.keys(campos).forEach(function (c) { const k = cab.indexOf(c); if (k >= 0) sh.getRange(o._linha, k + 1).setValue(campos[c]); o[c] = campos[c]; }); };
  return { linhas: linhas, gravar: gravar };
}

/** Resumo depois da contagem final: sem diferença conclui; com diferença vai para o ajuste de diferenças (motivos). */
function resumoContagem_(inv, it, eu) {
  let diverg = 0, valor = 0;
  it.linhas.forEach(function (o) { const dif = arred_(num_(o['Contado']) - num_(o['Saldo no sistema'])); if (dif) { diverg++; valor += dif * num_(o['Custo unitário']); } });
  const n = it.linhas.length;
  inv.gravar({ 'Itens contados': n, 'Itens com divergência': diverg, 'Acuracidade (%)': n ? Math.round((n - diverg) / n * 1000) / 10 : 100, 'Valor ajustado': Math.round(valor * 100) / 100 });
  inv.gravar({ 'Status': diverg ? 'Ajuste de diferenças' : 'Concluído' });
  return diverg ? 'Ajuste de diferenças' : 'Concluído';
}

/** Depois dos motivos: decide se precisa da aprovação do administrador ou se ajusta direto (abaixo do limite). */
function fecharContagem_(inv, it, eu) {
  let diverg = 0, valor = 0, precisaAprov = false;
  const limite = num_(config_()['Inventário: aprovar ajustes acima de (R$)']);
  it.linhas.forEach(function (o) {
    const dif = arred_(num_(o['Contado']) - num_(o['Saldo no sistema']));
    if (dif) { diverg++; const v = dif * num_(o['Custo unitário']); valor += v; if (limite <= 0 || Math.abs(v) > limite) precisaAprov = true; }
  });
  const n = it.linhas.length;
  inv.gravar({ 'Itens contados': n, 'Itens com divergência': diverg, 'Acuracidade (%)': n ? Math.round((n - diverg) / n * 1000) / 10 : 100, 'Valor ajustado': Math.round(valor * 100) / 100 });
  if (!diverg) { inv.gravar({ 'Status': 'Concluído' }); return 'Concluído'; }
  if (precisaAprov) { inv.gravar({ 'Status': 'Aguardando aprovação' }); return 'Aguardando aprovação'; }
  aplicarAjustesInv_(inv, it, eu);
  inv.gravar({ 'Status': 'Concluído', 'Decidido por': 'Automático (abaixo do limite)', 'Decidido em': new Date() });
  return 'Concluído';
}

/**
 * dados: { id, itens: [{ codigo, local, contado, justificativa }], extras: [{ codigo, local, contado, justificativa }] }
 * 1ª contagem: todos os itens da lista (cega). 2ª contagem: só os que divergiram na 1ª.
 */
function contarInventario_(d, eu) {
  const inv = linhaDe_(ABA.INV, d.id);
  if (!inv) erro_('Inventário não encontrado: ' + d.id);
  const st = inv['Status'];
  if (st !== 'Em contagem' && st !== 'Recontagem') erro_('Este inventário não está em contagem (' + st + ').');
  const it = itensInv_(inv['ID']);
  const dig = {};
  (d.itens || []).forEach(function (x) { if (x.contado !== '' && x.contado != null) dig[chaveInv_(x.codigo, x.local, x.lote, x.validade, x.entradaLote)] = x; });
  const neg = Object.keys(dig).filter(function (k) { return num_(dig[k].contado) < 0; });
  if (neg.length) erro_('Contagem negativa em ' + neg[0].replace('|', ' / ') + '.');
  const semEnd = Object.keys(dig).filter(function (k) { return k.split('|')[1] === SEM_LOCAL.toUpperCase() && num_(dig[k].contado) > 0; });
  if (semEnd.length) erro_(semEnd[0].split('|')[0] + ': material encontrado precisa de endereço. Deixe 0 na linha "(sem local)" e use "Achou um material que não está na lista?" com o endereço onde ele está.');
  if (st === 'Em contagem') {
    // itens encontrados fora da lista
    const extras = (d.extras || []).filter(function (x) { return x.contado !== '' && x.contado != null; });
    if (extras.length) {
      const mats = mapaMateriais_(), est = estado_(ler_(ABA.MOV)), cas = mapaCAs_(), porLote = loteLigado_();
      const ab = invAbertos_().filter(function (i) { return i.id === inv['ID']; });
      const novos = [];
      extras.forEach(function (x) {
        const m = mats[x.codigo], loc = String(x.local || '').trim().toUpperCase();
        if (!m) erro_('Material não encontrado: ' + x.codigo);
        const e = est[x.codigo] || { locais: {}, cm: 0 };
        // por lote: o lote achado vira uma linha própria (saldo no sistema 0) ou soma na linha do mesmo lote / validade
        if (porLote && sim_(m['Controla validade'])) {
          const lote = String(x.lote || '').trim().toUpperCase(), val = dataTxt_(x.validade);
          if (!val) erro_('Informe a validade de ' + x.codigo + ' achado em ' + loc + ' (material controla validade).');
          const ja = it.linhas.filter(function (o) { return o['Código'] === x.codigo && String(o['Local']).toUpperCase() === loc && String(o['Lote'] || '').trim().toUpperCase() === lote && dataTxt_(o['Validade']) === val; })[0];
          if (ja) { if (dig[ja.k]) erro_(x.codigo + ' lote ' + (lote || 's/ lote') + ' em ' + loc + ' já está na lista: some na mesma linha.'); dig[ja.k] = x; return; }
          if (!bloqueioInv_(ab, x.codigo, m['Família'], loc, null)) erro_(x.codigo + ' em ' + loc + ' está fora do escopo deste inventário.');
          const k2 = chaveInv_(x.codigo, loc, lote, val, '');
          if (dig[k2]) erro_(x.codigo + ' lote ' + (lote || 's/ lote') + ' em ' + loc + ' foi informado duas vezes.');
          novos.push({ 'Inventário': inv['ID'], 'Código': x.codigo, 'Material': m['Descrição'], 'Saldo no sistema': 0, 'Local': loc, 'Lote': lote, 'Validade': parseData_(val),
            'Custo unitário': Math.round(custoUnit_(m, e, cas) * 100) / 100 });
          dig[k2] = x;
          return;
        }
        const k = x.codigo + '|' + loc;
        if (it.linhas.some(function (o) { return o.k === k; })) { dig[k] = x; return; }
        if (!bloqueioInv_(ab, x.codigo, m['Família'], loc, null)) erro_(x.codigo + ' em ' + loc + ' está fora do escopo deste inventário.');
        novos.push({ 'Inventário': inv['ID'], 'Código': x.codigo, 'Material': m['Descrição'], 'Saldo no sistema': arred_(e.locais[loc] || 0), 'Local': loc, 'Custo unitário': Math.round(custoEm_(m, e, cas, loc) * 100) / 100 });
        dig[k] = x;
      });
      garantirColunas_(ABA.INV_ITENS);
      anexar_(ABA.INV_ITENS, novos);
      const it2 = itensInv_(inv['ID']); it.linhas = it2.linhas; it.gravar = it2.gravar;
    }
    const faltam = it.linhas.filter(function (o) { return !dig[o.k]; });
    if (faltam.length) erro_('Faltam ' + faltam.length + ' itens sem contagem (ex.: ' + faltam[0]['Código'] + ' em ' + faltam[0]['Local'] + '). Digite 0 para o que não foi encontrado.');
    let diverg = 0;
    it.linhas.forEach(function (o) {
      const c1 = num_(dig[o.k].contado);
      const igual = Math.abs(c1 - num_(o['Saldo no sistema'])) < 1e-9;
      if (!igual) diverg++;
      it.gravar(o, igual ? { 'Contagem 1': c1, 'Contado': c1, 'Diferença': 0 } : { 'Contagem 1': c1 });
    });
    inv.gravar({ 'Contagem 1 por': eu.nome, 'Contagem 1 em': new Date() });
    if (!diverg) return { ok: true, id: inv['ID'], status: resumoContagem_(inv, it, eu) };
    inv.gravar({ 'Status': 'Recontagem' });
    return { ok: true, id: inv['ID'], status: 'Recontagem' };
  }
  // 2ª contagem
  const recontar = it.linhas.filter(function (o) { return String(o['Contagem 2']) === '' && Math.abs(num_(o['Contagem 1']) - num_(o['Saldo no sistema'])) > 1e-9; });
  const faltam = recontar.filter(function (o) { return !dig[o.k]; });
  if (faltam.length) erro_('Faltam ' + faltam.length + ' itens da 2ª contagem (ex.: ' + faltam[0]['Código'] + ' em ' + faltam[0]['Local'] + ').');
  // contagem cega: a 2ª contagem só registra a quantidade; o motivo vem depois, no ajuste de diferenças
  recontar.forEach(function (o) {
    const c2 = num_(dig[o.k].contado), dif = arred_(c2 - num_(o['Saldo no sistema']));
    it.gravar(o, { 'Contagem 2': c2, 'Contado': c2, 'Diferença': dif, 'Valor da diferença': Math.round(dif * num_(o['Custo unitário']) * 100) / 100 });
  });
  inv.gravar({ 'Contagem 2 por': eu.nome, 'Contagem 2 em': new Date() });
  return { ok: true, id: inv['ID'], status: resumoContagem_(inv, it, eu) };
}

/** Ajuste de diferenças (perfil Inventário): motivo de cada diferença; depois vai para a aprovação do administrador. dados: { id, itens: [{ codigo, local, justificativa }] } */
function justificarInventario_(d, eu) {
  const inv = linhaDe_(ABA.INV, d.id);
  if (!inv) erro_('Inventário não encontrado: ' + d.id);
  if (inv['Status'] !== 'Ajuste de diferenças') erro_('Este inventário não está no ajuste de diferenças (' + inv['Status'] + ').');
  const it = itensInv_(inv['ID']);
  const just = {};
  (d.itens || []).forEach(function (x) { just[chaveInv_(x.codigo, x.local, x.lote, x.validade, x.entradaLote)] = String(x.justificativa || '').trim(); });
  const dif = it.linhas.filter(function (o) { return Math.abs(num_(o['Diferença'])) > 1e-9; });
  const falta = dif.filter(function (o) { return !just[o.k]; });
  if (falta.length) erro_('Informe o motivo de ' + falta[0]['Código'] + ' em ' + falta[0]['Local'] + ' (' + falta.length + ' diferença(s) sem motivo).');
  dif.forEach(function (o) { it.gravar(o, { 'Justificativa': just[o.k] }); });
  inv.gravar({ 'Observação': String(inv['Observação'] || '') + (inv['Observação'] ? ' | ' : '') + 'Diferenças justificadas por ' + eu.nome });
  const status = fecharContagem_(inv, it, eu);
  return { ok: true, id: inv['ID'], status: status };
}

function aplicarAjustesInv_(inv, it, eu) {
  // o ajuste é gerado pelo sistema em nome de quem aprovou / contou (o perfil Contador não lança ajuste por conta própria)
  eu = { nome: eu.nome, perfil: eu.perfil, permissoes: permsDe_(ADMIN) };
  const doc = String(inv['ID']).replace(/^I/, 'IV-');
  const data = dataStr_(inv['Data']);
  ['A01', 'A02'].forEach(function (c) {
    const itens = it.linhas.filter(function (o) { const dif = num_(o['Diferença']); return c === 'A01' ? dif > 1e-9 : dif < -1e-9; })
      .map(function (o) { return { codigo: o['Código'], quantidade: Math.abs(num_(o['Diferença'])), local: String(o['Local']).toUpperCase() === SEM_LOCAL.toUpperCase() ? '' : String(o['Local']).toUpperCase(), justificativa: String(o['Justificativa'] || '').trim().slice(0, 500),
        lote: String(o['Lote'] || '').trim(), validade: dataTxt_(o['Validade']), entradaLote: dataTxt_(o['Entrada do lote']) }; });
    if (!itens.length) return;
    // cada linha leva só a justificativa digitada no inventário para aquele item (o vínculo fica na coluna Inventário)
    movimentar_({ mov: c, documento: doc, data: data, justificativa: 'Inventário ' + inv['ID'], inventario: inv['ID'], itens: itens }, eu, null, true);
  });
}

/** dados: { id, aprovar: true|false, motivo } — só administrador. Todo ajuste passa por aqui (limite configurável). */
function decidirInventario_(d, eu) {
  const inv = linhaDe_(ABA.INV, d.id);
  if (!inv) erro_('Inventário não encontrado: ' + d.id);
  if (inv['Status'] !== 'Aguardando aprovação') erro_('Este inventário não está aguardando aprovação (' + inv['Status'] + ').');
  const motivo = String(d.motivo || '').trim();
  if (!d.aprovar && !motivo) erro_('Informe o motivo da rejeição.');
  if (d.aprovar) aplicarAjustesInv_(inv, itensInv_(inv['ID']), eu);
  else inv.gravar({ 'Valor ajustado': 0 });
  inv.gravar({ 'Status': d.aprovar ? 'Concluído' : 'Rejeitado', 'Decidido por': eu.nome, 'Decidido em': new Date(), 'Motivo da decisão': motivo });
  return { ok: true, id: inv['ID'], status: d.aprovar ? 'Concluído' : 'Rejeitado' };
}

/** dados: { id, motivo } — quem abriu cancela antes da contagem; depois disso só o administrador. */
function cancelarInventario_(d, eu) {
  const inv = linhaDe_(ABA.INV, d.id);
  if (!inv) erro_('Inventário não encontrado: ' + d.id);
  if (INV_ABERTO.indexOf(inv['Status']) < 0) erro_('Este inventário já foi encerrado (' + inv['Status'] + ').');
  if (inv['Status'] !== 'Em contagem' && eu.permissoes.indexOf('aprovarInventario') < 0) erro_('Depois da 1ª contagem, só o administrador cancela o inventário.');
  if (!String(d.motivo || '').trim()) erro_('Informe o motivo do cancelamento.');
  inv.gravar({ 'Status': 'Cancelado', 'Decidido por': eu.nome, 'Decidido em': new Date(), 'Motivo da decisão': String(d.motivo).trim() });
  return { ok: true, id: inv['ID'] };
}

// ---------------------------------------------------------------------------
// Fechamento mensal (mês civil ou período de medição)
// Competência "2026-12" na medição 26→25 = 26/11/2026 a 25/12/2026.
// Fechar grava a foto do saldo/valor (FechamentoSaldo) e do consumo por centro de custo (FechamentoConsumo)
// e bloqueia lançamentos e estornos com data até o fim do período. O administrador reabre o último período.
// ---------------------------------------------------------------------------
function periodo_(comp, cfg) {
  const m = String(comp || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) erro_('Competência inválida (use AAAA-MM).');
  const y = Number(m[1]), mes = Number(m[2]);
  const tipo = String(cfg['Tipo de fechamento'] || 'Período de medição');
  const dia = Math.round(num_(cfg['Dia de início do período de medição'])) || 1;
  if (tipo === 'Mês civil' || dia <= 1) return { ini: fmtData_(new Date(y, mes - 1, 1, 12)), fim: fmtData_(new Date(y, mes, 0, 12)), tipo: 'Mês civil' };
  return { ini: fmtData_(new Date(y, mes - 2, dia, 12)), fim: fmtData_(new Date(y, mes - 1, dia - 1, 12)), tipo: 'Período de medição (dia ' + dia + ')' };
}
function proxComp_(comp) { const p = comp.split('-').map(Number); return fmtData_(new Date(p[0], p[1], 1, 12)).slice(0, 7); }
function fechados_() {
  return ler_(ABA.FECH).filter(function (f) { return f['Status'] === 'Fechado'; })
    .map(function (f) { return { comp: compStr_(f['Competência']), ini: dataStr_(f['Início']), fim: dataStr_(f['Fim']) }; })
    .sort(function (a, b) { return a.comp.localeCompare(b.comp); });
}
function fimFechado_() { const f = fechados_(); return f.length ? f[f.length - 1].fim : ''; }

/** dados: { competencia } */
function fecharPeriodo_(d, eu) {
  const cfg = config_();
  const comp = String(d.competencia || '').trim();
  const p = periodo_(comp, cfg);
  const fech = fechados_();
  if (fech.length) {
    const ult = fech[fech.length - 1];
    if (comp !== proxComp_(ult.comp)) erro_('O próximo período a fechar é ' + proxComp_(ult.comp) + ' (os fechamentos são em sequência).');
    const diaSeg = fmtData_(new Date(parseData_(ult.fim).getTime() + 864e5));
    if (p.ini !== diaSeg) erro_('A configuração do fechamento mudou: o período ' + comp + ' começaria em ' + dataBR_(p.ini) + ', mas o anterior terminou em ' + dataBR_(ult.fim) + '. Ajuste o tipo / dia de início em Administração → Configurações.');
  }
  if (p.fim >= fmtData_(new Date())) erro_('O período ' + comp + ' termina em ' + dataBR_(p.fim) + '. Só dá para fechar depois que ele terminar.');
  const inv = invAbertos_().filter(function (i) { return i.data <= p.fim; })[0];
  if (inv) erro_('O inventário ' + inv.id + ' (' + dataBR_(inv.data) + ') ainda está em andamento. Conclua ou cancele antes de fechar.');

  const movs = ler_(ABA.MOV).filter(function (m) { return m['Status'] !== 'Estornado' && m['Tipo'] !== 'Estorno'; });
  const ate = movs.filter(function (m) { return dataStr_(m['Data']) <= p.fim; });
  const est = estado_(ate);
  const mats = mapaMateriais_(), cas = mapaCAs_();
  const saldo = [];
  let valorEst = 0;
  const L = loteLigado_(cfg) ? lotes_(ate) : null; // saldo por lote: a foto guarda uma linha por lote
  Object.keys(est).sort().forEach(function (cod) {
    const m = mats[cod] || {}, e = est[cod];
    Object.keys(e.locais).sort().forEach(function (loc) {
      const q = e.locais[loc], custo = custoEm_(m, e, cas, loc);
      if (Math.abs(q) < 1e-9) return;
      const v = Math.round(q * custo * 100) / 100;
      valorEst += Math.max(v, 0);
      const ls = L ? ((L[cod] || {})[loc] || []).slice().sort(ordemLotes_) : [];
      const partes = ls.length ? ls.map(function (l) { return { q: l.q, lote: l.lote, val: l.val, ent: l.ent }; }) : [{ q: q }];
      partes.forEach(function (p) {
        saldo.push({ 'Competência': comp, 'Código': cod, 'Material': m['Descrição'] || '', 'Família': m['Família'] || '', 'Local': loc, 'Saldo': p.q, 'Unidade': m['Unidade'] || '',
          'Último custo': Math.round(custo * 100) / 100, 'Custo médio': Math.round(e.cm * 100) / 100, 'Valor': Math.round(p.q * custo * 100) / 100,
          'Lote': p.lote || '', 'Validade': parseData_(p.val) || '', 'Entrada do lote': parseData_(p.ent) || '' });
      });
    });
  });
  const ccs = {}; ler_(ABA.CC).forEach(function (c) { ccs[c['Código']] = c['Centro de custo']; });
  const agr = {};
  let entradas = 0, ajustes = 0, consumo = 0, descarte = 0;
  movs.forEach(function (m) {
    const dt = dataStr_(m['Data']);
    if (dt < p.ini || dt > p.fim) return;
    const c = codMov_(m), vt = num_(m['Valor total']), q = num_(m['Quantidade']);
    if (c === 'E01' || c === 'E02') { entradas += vt; return; }
    if (c === 'A01') { ajustes += vt; return; }
    if (c === 'A02') { ajustes -= vt; return; }
    let tipo = null, sinal = 1;
    if (m['Tipo'] === 'Saída') tipo = 'Consumo';
    else if ((c === 'E03' || c === 'E04') && !semAbate_(m)) { tipo = 'Consumo'; sinal = -1; }
    else if (m['Tipo'] === 'Entrega histórica') tipo = 'Entrega histórica';
    else if (m['Tipo'] === 'Descarte') tipo = 'Descarte';
    else if (c === 'F03') tipo = 'Baixa de ferramenta';
    if (!tipo) return;
    const cc = String(m['Centro de custo'] || '').trim();
    const k = [cc, tipo, m['Código']].join('|');
    const mt = mats[m['Código']] || {};
    if (!agr[k]) agr[k] = { 'Competência': comp, 'Centro de custo': cc, 'Nome do centro de custo': ccs[cc] || m['Destino'] || '(sem centro de custo)', 'Tipo': tipo,
      'Família': m['Família'] || mt['Família'] || '', 'Código': m['Código'], 'Material': mt['Descrição'] || m['Material'], 'Unidade': m['Unidade'], 'Quantidade': 0, 'Valor': 0 };
    agr[k]['Quantidade'] = arred_(agr[k]['Quantidade'] + sinal * q);
    agr[k]['Valor'] = Math.round((agr[k]['Valor'] + sinal * vt) * 100) / 100;
    if (tipo === 'Descarte') descarte += vt; else if (tipo !== 'Baixa de ferramenta') consumo += sinal * vt;
  });
  const cons = Object.keys(agr).sort().map(function (k) { return agr[k]; }).filter(function (r) { return Math.abs(r['Quantidade']) > 1e-9 || Math.abs(r['Valor']) > 0.004; });
  removerFoto_(comp);
  garantirColunas_(ABA.FECH_SALDO);
  anexar_(ABA.FECH_SALDO, saldo);
  anexar_(ABA.FECH_CONS, cons);
  const campos = { 'Competência': comp, 'Início': parseData_(p.ini), 'Fim': parseData_(p.fim), 'Tipo': p.tipo, 'Status': 'Fechado', 'Fechado em': new Date(), 'Fechado por': eu.nome,
    'Valor do estoque': Math.round(valorEst * 100) / 100, 'Entradas (R$)': Math.round(entradas * 100) / 100, 'Consumo (R$)': Math.round(consumo * 100) / 100,
    'Descarte (R$)': Math.round(descarte * 100) / 100, 'Ajustes de inventário (R$)': Math.round(ajustes * 100) / 100 };
  const l = linhaDe_(ABA.FECH, comp);
  if (l) l.gravar(campos); else anexar_(ABA.FECH, [campos]);
  return { ok: true, competencia: comp, inicio: p.ini, fim: p.fim, valorEstoque: campos['Valor do estoque'], consumo: campos['Consumo (R$)'] };
}

function removerFoto_(comp) {
  [ABA.FECH_SALDO, ABA.FECH_CONS].forEach(function (aba) {
    const sh = SpreadsheetApp.getActive().getSheetByName(aba);
    if (sh.getLastRow() < 2) return;
    const vals = sh.getDataRange().getValues();
    const manter = vals.filter(function (l, i) { return i === 0 || compStr_(l[0]) !== comp; });
    if (manter.length === vals.length) return;
    sh.getRange(2, 1, vals.length - 1, vals[0].length).clearContent();
    if (manter.length > 1) sh.getRange(2, 1, manter.length - 1, vals[0].length).setValues(manter.slice(1));
  });
}

/** dados: { competencia, justificativa } — só o último período fechado. */
function reabrirPeriodo_(d, eu) {
  const comp = String(d.competencia || '').trim();
  const just = String(d.justificativa || '').trim();
  if (!just) erro_('Informe a justificativa da reabertura.');
  const fech = fechados_();
  const arqAte = ultimoArquivo_().ate;
  if (arqAte && fech.length && fech[fech.length - 1].fim <= arqAte) erro_('Este período já foi arquivado e não pode ser reaberto.');
  if (!fech.length || fech[fech.length - 1].comp !== comp) erro_('Só o último período fechado pode ser reaberto' + (fech.length ? ' (' + fech[fech.length - 1].comp + ').' : '.'));
  removerFoto_(comp);
  linhaDe_(ABA.FECH, comp).gravar({ 'Status': 'Reaberto', 'Reaberto em': new Date(), 'Reaberto por': eu.nome, 'Justificativa da reabertura': just });
  return { ok: true, competencia: comp };
}

/** dados: { competencia } → foto de saldo e consumo daquele fechamento */
function fechamentoDetalhe_(d, eu) {
  const comp = String(d.competencia || '').trim(), vc = !eu || eu.permissoes.indexOf('verCustos') >= 0;
  const f = function (aba) { const l = ler_(aba).filter(function (r) { return compStr_(r['Competência']) === comp; }); return vc ? l : semCustos_(l); };
  return { ok: true, competencia: comp, saldo: f(ABA.FECH_SALDO), consumo: f(ABA.FECH_CONS) };
}


// ===========================================================================
// Versão 8: arquivamento de períodos antigos e proteção das abas de dados
// ===========================================================================
/** Último arquivamento: maior ID e maiores números de documento já usados (para não repetir numeração). */
function ultimoArquivo_() {
  const l = SpreadsheetApp.getActive().getSheetByName(ABA.ARQUIVOS) ? ler_(ABA.ARQUIVOS) : [];
  if (!l.length) return { id: 0, docs: {}, ate: '' };
  const u = l[l.length - 1];
  let docs = {}; try { docs = JSON.parse(u['Últimos documentos'] || '{}'); } catch (e) { docs = {}; }
  return { id: parseInt(String(u['Último ID']).replace(/\D/g, ''), 10) || 0, docs: docs, ate: dataStr_(u['Até a data']) };
}

/**
 * Move para a aba MovArquivo as movimentações até o fim de uma competência fechada há mais de N meses
 * ("Meses mantidos no site") e grava o saldo daquela data na aba SaldoAbertura, que vira o ponto de partida do saldo.
 * dados: { competencia }
 */
function arquivarMovimentos_(d, eu) {
  const cfg = config_();
  const comp = String(d.competencia || '').trim();
  const f = fechados_().filter(function (x) { return x.comp === comp; })[0];
  if (!f) erro_('Só dá para arquivar competência fechada.');
  const meses = Math.max(num_(cfg['Meses mantidos no site']) || 12, 1);
  const limite = new Date(); limite.setMonth(limite.getMonth() - meses);
  if (f.fim > fmtData_(limite)) erro_('Ficam no site os últimos ' + meses + ' meses: dá para arquivar só períodos que terminaram até ' + dataBR_(fmtData_(limite)) + '.');
  const ant = ultimoArquivo_();
  if (ant.ate && f.fim <= ant.ate) erro_('As movimentações até ' + dataBR_(ant.ate) + ' já foram arquivadas.');
  const movs = ler_(ABA.MOV);
  const abertos = Object.keys(emprestimos_(movs)).map(function (k) { return emprestimos_(movs)[k]; })
    .filter(function (e) { return e.q > 1e-9 && dataStr_(e.data) <= f.fim; });
  if (abertos.length) erro_('Há empréstimos de ferramenta em aberto feitos até ' + dataBR_(f.fim) + ' (ex.: ' + abertos[0].doc + '). Registre a devolução ou a baixa antes de arquivar.');
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(ABA.MOV);
  const vals = sh.getRange(1, 1, sh.getLastRow(), sh.getLastColumn()).getValues();
  const cab = vals[0], iData = cab.indexOf('Data'), iId = cab.indexOf('ID'), iDoc = cab.indexOf('Documento');
  const sai = [], fica = [];
  for (let i = 1; i < vals.length; i++) (dataStr_(vals[i][iData]) <= f.fim ? sai : fica).push(vals[i]);
  if (!sai.length) erro_('Nenhuma movimentação até ' + dataBR_(f.fim) + '.');
  // saldo na data de corte = saldo de abertura anterior + movimentações arquivadas agora
  const objs = movs.filter(function (m) { return dataStr_(m['Data']) <= f.fim; });
  const est = estado_(objs);
  // o saldo de abertura guarda o lote, a validade e a data de entrada (o saldo por lote continua depois do arquivamento)
  const L = lotes_(objs);
  const base = [];
  Object.keys(est).sort().forEach(function (cod) {
    Object.keys(est[cod].locais).sort().forEach(function (loc) {
      const q = est[cod].locais[loc];
      if (Math.abs(q) < 1e-9) return;
      const ls = ((L[cod] || {})[loc] || []).slice().sort(ordemLotes_);
      const soma = ls.reduce(function (t, l) { return t + l.q; }, 0);
      if (ls.length && Math.abs(soma - q) < 1e-6) ls.forEach(function (l) {
        base.push([f.fim, cod, loc, l.q, Math.round(est[cod].cm * 10000) / 10000, est[cod].ultima || '', l.lote, parseData_(l.val) || '', parseData_(l.ent) || '']);
      });
      else base.push([f.fim, cod, loc, q, Math.round(est[cod].cm * 10000) / 10000, est[cod].ultima || '', '', '', '']);
    });
    if (!Object.keys(est[cod].locais).some(function (l) { return Math.abs(est[cod].locais[l]) > 1e-9; }) && est[cod].cm > 0)
      base.push([f.fim, cod, '', 0, Math.round(est[cod].cm * 10000) / 10000, est[cod].ultima || '', '', '', '']); // guarda o custo médio de quem zerou
  });
  // numeração: maior ID e maior número por prefixo de documento já usados
  let maxId = ant.id;
  const docs = JSON.parse(JSON.stringify(ant.docs));
  sai.concat(fica).forEach(function (l) {
    const n = parseInt(String(l[iId]).replace(/\D/g, ''), 10); if (n > maxId) maxId = n;
    const p = prefixoDoc_(l[iDoc]), k = parseInt(String(l[iDoc] || '').split('-')[1], 10);
    if (p && !isNaN(k) && (!docs[p] || k > docs[p])) docs[p] = k;
  });
  // grava: arquivo, saldo de abertura, movimentações restantes, registro
  let arq = ss.getSheetByName(ABA.MOV_ARQ);
  if (!arq) { arq = ss.insertSheet(ABA.MOV_ARQ); arq.getRange(1, 1, 1, cab.length).setValues([cab]).setFontWeight('bold').setBackground('#0047BB').setFontColor('#FFFFFF'); arq.setFrozenRows(1); protegerAbas_(); }
  arq.getRange(arq.getLastRow() + 1, 1, sai.length, cab.length).setValues(sai);
  garantirColunas_(ABA.SALDO_ABERT);
  const sb = ss.getSheetByName(ABA.SALDO_ABERT);
  if (sb.getLastRow() > 1) sb.getRange(2, 1, sb.getLastRow() - 1, CAB.SaldoAbertura.length).clearContent();
  if (base.length) sb.getRange(2, 1, base.length, CAB.SaldoAbertura.length).setValues(base);
  BASE_CACHE_ = null;
  sh.getRange(2, 1, vals.length - 1, cab.length).clearContent();
  if (fica.length) sh.getRange(2, 1, fica.length, cab.length).setValues(fica);
  anexar_(ABA.ARQUIVOS, [{ 'Arquivado em': new Date(), 'Por': eu.nome, 'Até a competência': comp, 'Até a data': parseData_(f.fim), 'Linhas movidas': sai.length,
    'Último ID': 'M' + String(maxId).padStart(6, '0'), 'Últimos documentos': JSON.stringify(docs) }]);
  return { ok: true, competencia: comp, ate: f.fim, linhas: sai.length, restantes: fica.length };
}

function arquivarPeloMenu() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Arquivar movimentações', 'Competência fechada até onde arquivar (AAAA-MM):', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  try {
    const x = arquivarMovimentos_({ competencia: String(r.getResponseText()).trim() }, { nome: Session.getActiveUser().getEmail() || 'Planilha' });
    atualizarAbaSaldo();
    ui.alert(x.linhas + ' movimentações até ' + dataBR_(x.ate) + ' foram para a aba ' + ABA.MOV_ARQ + '. Ficaram ' + x.restantes + ' na aba Movimentacoes.');
  } catch (e) { ui.alert(e.message); }
}

/** Abas de dados: só o dono da planilha edita (o site grava pelo script, que roda como o dono). */
const ABAS_PROTEGIDAS = ['Movimentacoes', 'MovArquivo', 'Materiais', 'Locais', 'Areas', 'CentrosCusto', 'CentrosCustoHist', 'Pessoas', 'Familias', 'CAs',
  'Inventarios', 'InventarioItens', 'Solicitacoes', 'Tarefas', 'Ferramentas', 'Fechamentos', 'FechamentoSaldo', 'FechamentoConsumo', 'SaldoAbertura', 'Arquivamentos',
  'Saldo', 'SaldoPorLocal', 'Config', 'AlertasEmail', 'Assinaturas', 'LogEdicoes'];
function protegerAbas_() {
  const ss = SpreadsheetApp.getActive();
  ABAS_PROTEGIDAS.forEach(function (nome) {
    const sh = ss.getSheetByName(nome);
    if (!sh) return;
    let ja = [];
    try { ja = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET); } catch (e) { ja = []; }
    if (ja.length) return;
    const p = sh.protect().setDescription('Almoxarifado TPC: edite pelo site (alterações manuais ficam em LogEdicoes)');
    p.removeEditors(p.getEditors());
    if (p.canDomainEdit()) p.setDomainEdit(false);
  });
}

/** Gatilho simples: registra qualquer edição manual feita nas abas de dados (o script não dispara este gatilho). */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const sh = e.range.getSheet(), nome = sh.getName();
    if (nome === ABA.LOG || ABAS_PROTEGIDAS.indexOf(nome) < 0) return;
    const log = SpreadsheetApp.getActive().getSheetByName(ABA.LOG);
    if (!log) return;
    let usuario = '';
    try { usuario = Session.getActiveUser().getEmail(); } catch (x) { usuario = ''; }
    const multi = e.range.getNumRows() * e.range.getNumColumns() > 1;
    log.appendRow([new Date(), nome, e.range.getA1Notation(), multi ? '(várias células)' : (e.oldValue === undefined ? '' : e.oldValue),
      multi ? '(várias células)' : (e.value === undefined ? String(e.range.getValue()) : e.value), usuario || '(não identificado)']);
  } catch (err) { /* o registro nunca impede a edição */ }
}

/** Planilha de testes (Config → Ambiente = Testes): não envia e-mails; o site mostra a faixa de testes. */
function ehTeste_() { return String(config_()['Ambiente'] || '').trim() === 'Testes'; }

/** Pessoas (nome e função) e materiais (descrição) sempre em maiúsculas, inclusive no histórico, para as buscas baterem. */
function migrarMaiusculas_() {
  const alvos = [[ABA.PESSOAS, 'Nome'], [ABA.PESSOAS, 'Função'], [ABA.MATERIAIS, 'Descrição'], [ABA.FAMILIAS, 'Prefixo'],
    [ABA.MOV, 'Material'], [ABA.MOV, 'Entregue a / Devolvido por'], [ABA.MOV_ARQ, 'Material'], [ABA.MOV_ARQ, 'Entregue a / Devolvido por'],
    [ABA.SOLIC, 'Retirar por'], [ABA.FERR, 'Material'], [ABA.INV_ITENS, 'Material'], [ABA.ASSINATURAS, 'Pessoa'],
    [ABA.FECH_SALDO, 'Material'], [ABA.FECH_CONS, 'Material']];
  const ss = SpreadsheetApp.getActive();
  alvos.forEach(function (x) {
    const sh = ss.getSheetByName(x[0]);
    if (!sh || sh.getLastRow() < 2) return;
    const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    const k = cab.indexOf(x[1]);
    if (k < 0) return;
    const r = sh.getRange(2, k + 1, sh.getLastRow() - 1, 1), v = r.getValues();
    let mudou = false;
    v.forEach(function (l) { if (typeof l[0] === 'string' && l[0] !== l[0].toUpperCase()) { l[0] = l[0].toUpperCase(); mudou = true; } });
    if (mudou) r.setValues(v);
  });
}
