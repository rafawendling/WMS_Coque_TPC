# WMS TPC · mapa do repositório

Controle de estoque do almoxarifado da operação TPC Coque REFAP. Repositório **público**: dados, senhas e
tokens nunca entram aqui.

- Produção: Worker `almox` + D1 `almox-producao` → https://almox.rafawendling.workers.dev
- Testes: Worker `almox-teste` + D1 `almox-teste` → https://almox-teste.rafawendling.workers.dev
- O site antigo (GitHub Pages) só redireciona. A planilha Google e o `config.js` da raiz são legado.

## Como o código está montado
A regra de negócio fica num arquivo só, `apps-script/Code.gs`, escrito para o Apps Script. Na publicação,
`cloudflare/tools/gerar.mjs` embrulha esse arquivo em `cloudflare/src/codigo.gen.js` (gerado, fora do git), e o Worker
roda o mesmo código sobre o D1, com uma "planilha" em memória (`planilha.js`) e imitações do Apps Script (`gas.js`).
Recursos que não cabem nesse modelo têm módulo próprio no Worker (CAEPI, conjuntos de ferramentas, FDS).

## Arquivos grandes: nunca ler inteiros
- `assets/app.js` (~800 KB, ~8.000 linhas, linhas longas), `apps-script/Code.gs` (~210 KB), `assets/demo.js` (~90 KB, só dados fictícios).
- Ache o trecho com `grep -n` e leia com `sed -n 'a,bp' arquivo | cut -c1-250`.
- Seções do app.js: `grep -n "^  // ------" assets/app.js` (PAINEL, PAINEL · EPI, FICHA DE EPI, SINO, ESTOQUE,
  MOVIMENTAÇÕES, LANÇAR, REQUISIÇÃO, CONJUNTOS, FERRAMENTAS, CHECKLIST, QUÍMICOS E FDS, ETIQUETAS, GERADOR ÚNICO DE
  ETIQUETAS, ASSINATURA, IMPORTAÇÃO, INVENTÁRIO, FECHAMENTO, CADASTROS, ADMINISTRAÇÃO, PERFIS DE ACESSO).
- Tarefas de estoque (WMS → Tarefas): Code.gs seção "Tarefas de estoque" (aba `Tarefas`; a reserva entra em `contexto_` por `reservarTarefas_`); app.js seção TAREFAS DE ESTOQUE.
  O menu só tem **WMS → Tarefas**, um painel (`renderTarefas`) com um cartão por tipo: Separar, Entregar, EPI, Armazenar e Contar (atalho das contagens pedidas). Cada cartão abre só a sua fila (rotas `separar`, `entregar`, `epiPedidos`, `armazenar`; no menu ficam em `dentro` do item). Um cartão por documento, um botão, a mesma janela (`atenderReqUI`, `confirmarTarefasUI`). Histórico: Consultar → Tarefas concluídas (`tarefasFeitas`).
  EPI: a entrega na hora é direta mesmo com a chave S02/S03 ligada; só vira tarefa com `entregarDepois: true` (botão "Deixar para depois").
- Requisição: Code.gs seção "Atendimento da requisição"; app.js seção ATENDIMENTO DA REQUISIÇÃO (ver abaixo).
- Seções do Code.gs: `grep -n "^// [A-ZÁ-Ú]" apps-script/Code.gs`. Ações da API: objeto `ACOES` (cada ação tem `perm` e `fn`).

## Mapa dos arquivos
| Arquivo | O que faz |
|---|---|
| `index.html` | Página única; carrega CSS e scripts com `?v=AAAAMMDDx` |
| `assets/app.js` | Site inteiro (telas, cálculos do painel, etiquetas, impressão) |
| `assets/colunas.js`, `autocompletar.js`, `scanner.js` | Largura de colunas, campos com busca, leitura de código pela câmera |
| `assets/qr.js`, `caepi-csv.js` | Gerador de QR (MIT), leitura do CSV do CAEPI |
| `assets/demo.js` | Modo demonstração (dados fictícios, usuários de teste com senha `tpc123`) |
| `assets/styles.css` | Estilos (padrão TPC) |
| `apps-script/Code.gs` | Regra de negócio: `ABA`/`CAB` (tabelas e colunas), códigos de movimento, `MODULOS`/perfis, `CONFIG_PADRAO`, `ACOES` |
| `cloudflare/src/index.js` | Worker: recebe `/api`, roda as ações do Code.gs, migração, cron do resumo diário |
| `cloudflare/src/planilha.js` | Abas sobre o D1; `NOVAS_TABELAS` cria tabelas novas na primeira leitura; checa concorrência por `Controle.versao` |
| `cloudflare/src/gas.js` | SpreadsheetApp, Utilities etc. recriados; hora de Brasília |
| `cloudflare/src/caepi.js` | Consulta e conferência de CA na base CAEPI guardada no D1 |
| `cloudflare/src/conjuntos.js` | Fotos e composição de conjuntos de ferramentas, faltas de peças |
| `cloudflare/src/fds.js` | FDS de químicos (arquivos em partes) e página pública `/fds/<código>` |
| `cloudflare/src/arquivos.js` | Gestão → Arquivos: envio e download em partes, versões, permissão |
| `cloudflare/migrations/0001_esquema.sql` | Esquema inicial do D1 |
| `cloudflare/teste/` | `d1fake.mjs` (D1 em `node:sqlite`), `teste1.mjs`, `teste2.mjs`, `teste3.mjs` (armazenagem), `teste4.mjs` (saldo por lote), `teste5.mjs` (sugestão de saída), `teste6.mjs` (exclusão de endereços, endereço fixo, fim do local padrão), `teste7.mjs` (layout), `teste8.mjs` (tarefas), `teste9.mjs` (correções do teste geral), `teste10.mjs` (atendimento da requisição e faltas), `teste11.mjs` (tamanhos de etiqueta e folha adesiva), `teste12.mjs` (arquivos), `teste13.mjs` (EPI higienizável), `servidor.mjs` (site + API local para conferir telas) |
| `cloudflare/tools/` | `gerar.mjs`; `caepi-baixar.mjs` e `caepi-atualizar.mjs` (robô do CAEPI) |
| `.github/workflows/cloudflare.yml` | Publicação: testes e, se der certo, produção |
| `.github/workflows/caepi.yml` | Atualiza a base de CAs todo dia às 21h17 (Brasília) nos dois bancos |
| `.github/workflows/copiar-teste-para-producao.yml` | **Apaga a produção** e copia a base de testes. Só com pedido explícito |

## Armazenagem (estilo SAP WM/EWM)
- "Área" na tabela `Areas` é o **tipo de depósito** (AL1, EPI…); na tela aparece assim, e o "Tipo" dela aparece como **Finalidade**.
- `AreasArmazenamento`: subdivisão de um tipo de depósito (ROL, MEC…). `TiposPosicao`: gaveta, prateleira… com A×L×P e peso máximo (iguais para todos os endereços do tipo).
- `Locais` ganhou área de armazenamento, tipo de posição e bloqueio de entrada/saída (com motivo; o bloqueio já vale nos lançamentos, menos nos ajustes de inventário).
- `Materiais` ganhou A×L×P, volume, peso (por unidade de estoque) e controle de saída (FIFO/FEFO/LIFO).
- `EstrategiaMaterial`: estratégia de armazenagem por material (como o "Dados do tipo de depósito" do SAP), uma linha por tipo de depósito
  em sequência: área e tipo de posição (com "fixo"), nº máx. de endereços, quantidade máxima, limite ao juntar (%), sempre posição vazia,
  ignorar. Sem linha ativa → SEM_ESTRATEGIA; nenhuma linha com espaço → TRANSITORIO (os dois locais especiais são criados por `garantirLocaisArmz_`).
- Medidas gravadas sempre em m, kg e m³; a tela converte de cm, mm e g. Funções no Code.gs: seção "Armazenagem"; no app.js: seção ARMAZENAGEM.
- Chaves `Armazenagem: …` em `CONFIG_PADRAO`. Só ligam as que estão em `ARMZ_PRONTO` (etapas 1 a 5 prontas).
  Em produção desde 24/12/2026, com todas as chaves de armazenagem desligadas.
- Etapa 2 (pronta): `armzChecar_` roda depois de `validarGrupos_` em `movimentar_` (só lançamentos das telas, não os internos) e em
  `importarLancamentos_`, para E01–E05, T01 (destino) e F02. Bloquear = erro; Avisar = devolve `avisosArmz` e o site reenvia com
  `confirmarArmz` (o aviso vai para a observação). Item sem peso/medidas volta em `semMedida` (só aviso depois de lançar).
  No site: `gravar()` mostra a janela de avisos; `celulaArmzLanc` mostra a ocupação antes → depois na linha do lançamento.
- Etapa 3 (pronta): estratégia de entrada no site (`planoEstrategia`, seção ESTRATÉGIA DE ENTRADA do app.js): sugere o endereço nas
  entradas E01/E02/E03/E05 e no destino da transferência e divide a quantidade quando não cabe (mantido o sugerido ao adicionar).
  Em cada linha: local padrão → endereço com o item (limite %) → vazio; passada estrita e depois só com as regras fixas; desempate
  da config. `enderecarPendentes` transfere o saldo de SEM_ESTRATEGIA/TRANSITORIO (botão na Transferência). O servidor só confere (etapa 2).
- Etapa 4 (pronta): saldo por lote e validade (chave `Armazenagem: saldo por lote e validade`). Saldo = material + endereço + lote + validade +
  data de entrada (`lotes_` no Code.gs; `lotesAdd`/`lotesTirar` no app.js, mesma regra). Colunas novas em `Movimentacoes`: `Entrada do lote`,
  `Lote destino`, `Validade destino`; lote também em `InventarioItens`, `FechamentoSaldo` e `SaldoAbertura`. Linhas antigas sem lote saem por
  "vence primeiro, depois a entrada mais antiga" (não precisa migrar). `loteDoItem_` (em `validarGrupos_`) tira do lote escolhido ou pela ordem
  padrão e divide o item em uma linha por lote; devolução (E03/E04) volta ao lote da última entrega, F02 ao lote do F01. **T02** (identificação
  de lote) troca lote/validade no mesmo endereço sem ajuste em R$ (botão "Informar lote/validade" no detalhe do material). Lote vencido na saída
  (S01/S02/S03): `Armazenagem: saída de lote vencido` = Bloquear/Avisar/Liberar (aviso volta em `avisosArmz`). `Armazenagem: lote obrigatório
  na entrada` = Sim/Não. Estorno confere o saldo do lote. Inventário conta por lote (chave `chaveInv_`), com lote achado fora da lista. Teste: `teste4.mjs`.
- Etapa 5 (pronta): sugestão de saída (chave `Armazenagem: sugestão de saída (FIFO/FEFO/LIFO)`). Ordem pelo controle de saída do material
  (FIFO entrada mais antiga, FEFO vence primeiro, LIFO entrada mais recente; empate: menor saldo) em todos os endereços com saldo, fora
  SEM_ESTRATEGIA/TRANSITORIO/HIGIENIZACAO/SUCATA, bloqueados para saída e em inventário. Material sem controle: sem sugestão. Code.gs:
  `ordemSaida_`, `planoSaida_`, `conferirOrdem_` (em `validarGrupos_`, só tipo Saída); `lotesTirar_` aceita `ordem`. Sem saldo por lote, a ordem
  usa `ctx.lotesSug` (lotes do histórico, por endereço). Site: `planoSaida`/`textoPlanoSaida` (S01/S02/S03 dividem ao adicionar se o sugerido
  foi mantido), atendimento da requisição (uma linha por endereço/lote) e folha de separação. `Armazenagem: saída fora da ordem (FIFO/FEFO/LIFO)` =
  Desligado/Avisar/Bloquear (aviso em `ctx.avisosLote` com `pref`). Saída, descarte e empréstimo de SEM_ESTRATEGIA/TRANSITORIO são bloqueados
  sempre (só transferência). Teste: `teste5.mjs`.
- Locais: **não existe mais local padrão no material** (a coluna `Materiais.Local` fica sempre vazia). O papel é do
  **endereço fixo** da estratégia (`EstrategiaMaterial.Endereço fixo`, última coluna). `fixosDe_()` no Code.gs e `m.fixos`/`m.local` (1º fixo) no app.js.
  Linha com endereço fixo: a entrada vai só para ele; a sobra vai para o TRANSITORIO (ou para a próxima linha, se ela também tiver fixo) —
  `planoEstrategia`. `migrarLocalPadrao_()` (chamada em `dados_`) converte o Local antigo em linha 1 com o fixo e apaga a coluna, enquanto houver Local preenchido.
- Exclusão: `excluirLocais_` (tudo ou nada; recusa saldo, inventário aberto, endereço fixo, patrimônio guardado e `LOCAIS_SISTEMA`), `excluirArea_`
  (tipo de depósito vazio), `excluirAreaArm_`, `excluirTipoPosicao_`. O código excluído continua só no histórico. Renomear endereço não existe.
- WMS → **Posições históricas** (`renderHistPos`, aba `wmsHistorico`): por material ou por endereço (inclusive excluídos), calculado das movimentações ativas.
- Permissão `armazenagem` (módulo `cad_armazenagem`): tipos de posição, áreas de armazenamento e estratégia.
- Menu **WMS**: Entradas, Transferência, Inventário, Estoque (repetido de Consultar), Materiais e Endereços (as abas `wmsMateriais`
  e `wmsEnderecos` usam o mesmo `renderCadastros`, ver `cadWms()`) e Estratégia (`renderEstrategia`). Gestão → Cadastros ficou com CAs,
  Pessoas, Equipes, Checklists, Centros de custo e Famílias.

## Casca de sistema (em produção)
- `index.html`: `.cabeca` (faixa de teste + barra de cima fina com ☰, migalhas, Ir para, sino e menu do usuário) e `#app.casca`
  com `aside#menu` (árvore gerada em JS) + `.conteudo` (main + rodapé). Não existe mais `nav.abas`.
- app.js, seção MENU EM ÁRVORE E NAVEGAÇÃO: `estruturaMenu()` (grupos Consultar, Lançar, WMS, Segurança, Cadastros, Gestão),
  rotas `aba` ou `aba/sub` (`SUBROTA`: cadastros, administracao, wmsEnderecos, ferramentas/equipamentos/epc), `irRota()`,
  `sincronizarNav()` (hash + menu + migalhas a cada desenho), Ir para (Ctrl+K), recentes no localStorage por usuário.
  O menu recolhe para ícones; "Fixar menu aberto" fica no localStorage. Tela inicial: `inicio` (`renderInicio`: recentes e atalhos em cards).
- As sub-abas de Cadastros, Administração, Endereços e Ferramentas/EPC/Equip. viraram itens do menu (as telas só mostram o título).
- Cadastros em LISTA × FICHA: `listaFicha(el, redesenhar)` roda no fim de `renderCadastros`/`renderAdmin` e trabalha sobre o HTML
  de sempre: o 1º painel "Novo…/Editar…" vira a ficha (tela cheia, Voltar, rodapé fixo, seções com atalhos no material: `secoesFicha`),
  a tabela `#tCad`/`#tAdm` é a lista; outros painéis viram botões que abrem em janela (`barraLista`). Novo salvo volta à lista.
- Operação: `ajustarApos()` embrulha `renderLancar` (`estiloDocumento`: dados do documento, itens, rodapé fixo), `renderRequisicao`
  (com aprovação: lista + "Nova solicitação" em `modoDocumento`), `renderFerramentas` ("+ Novo empréstimo" e vista `novo` como documento),
  `renderInventario` ("+ Abrir inventário") e `renderFechamento` (fechar e arquivar em janela).

## Painel (BI por assuntos, em produção)
- Menu **Painel** com um item por assunto: rota `painel/<assunto>` (`SUBROTA.painel` → `UI.pAss`). Assuntos em `BI_ASSUNTOS`
  (geral, estoque, consumo, armazenagem, epi, emprestimos, requisicoes, inventario), cada um com a sua função `biGeral`, `biEstoque`…
  que devolve `{ html, D (dimensões que os filtros entendem), extra (filtros próprios), ligar }`. Seção PAINEL do app.js.
- Filtros globais em `UI.bi` (período `BI_PRESETS`, padrão 30 dias; medição pela `compDe`/`periodoDe`; comparação `biAnterior`;
  `f` = filtros por dimensão; `frot` = texto dos chips; `grp` = "Agrupar por" de cada quadro; `tab` = quadro em tabela).
- `quadro(o)`: gráfico de barras, colunas ou rosca + tabela + CSV. Clique numa barra abre a janela de detalhamento (`biDetalhe`: registros
  da barra com colunas por tipo em `biDetCols`/`BI_DET_Q`, CSV e clique para o kardex, que volta à janela ao fechar); na janela, o botão
  "Filtrar a página por isto" grava `UI.bi.f[dimensão]` (ou "Usar este período", se a dimensão tem `periodo`). `biAplica` só aplica os filtros que as dimensões do assunto conhecem (os outros ficam como chip riscado). `kpiC` = KPI com variação.
- Visões salvas: do usuário em `lerPrefs`/`salvarPrefs` (chave `paineis`, tratada no `cloudflare/src/index.js`); compartilhadas na Config
  "Painel: visões compartilhadas" (JSON), gravadas pela ação `salvarVisoesPainel` (permissão `config`).
- O Painel de EPI antigo virou o assunto EPI (`biEPI`); a Ficha de EPI saiu do Painel e foi para Segurança (aba `fichaEpi`, `renderFichaEpi`).

## Layout do estoque (em produção)
- WMS → **Layout** (aba `wmsLayout`, `renderLayout`, seção LAYOUT do app.js). Ver: acesso ao Estoque. Montar/salvar/excluir: permissão `armazenagem`.
- Tabela `Layouts` (uma linha por planta = local físico): medidas da sala e `Peças` em JSON (`id, tipo, x, y, w, p, rot, nome`, `h` em estante/porta-palete,
  `dep` + `chave` nas peças ligadas). Tipos: estante, portapalete, piso, corredor, parede, porta (as três de referência aceitam `cor` #rrggbb). `Versão` contra edição simultânea.
  Ações `salvarLayout` / `excluirLayout` no Code.gs (seção Layout). Só desenho: não mexe em endereços nem saldos.
- Ligação pelos endereços: a parte chamada **Nível** na estrutura do tipo de depósito é a altura (01 embaixo); as partes antes dela formam a `chave`
  da estante (AL1 + A → AL1-A-01…06; `layGrupos`, `layEstrutura`). Tipo de depósito sem Nível vira área de piso (uma casa por endereço).
  Endereço novo numa estante já ligada entra sozinho. A mesma estrutura não pode estar em duas peças nem em duas plantas.
- Cores (`layCorLoc`/`layResumo`): com saldo × vazio, ocupação (maior entre peso e volume; estante = nível mais cheio), área de armazenamento,
  tipo de posição, bloqueio, material. Detalhe do endereço com Kardex e Transferir (`layTransferir` abre a T01 preenchida).
- Exportar/Importar (arquivo `layout-<PLANTA>.json`, formato `wms-tpc-layout`) para levar a planta do teste para a produção.
- Código com menos partes que a estrutura: o nível é a última parte (`layNivI`; ALM-P01-N1 → estante P01, nível N1).
- Lista "Peças" do Montar separada em Estruturas (ligáveis) e Referências; estrutura sem endereços (`layNaoLigada`) tem contorno laranja, aviso no painel e no Salvar.
- **3D** (só no Ver, botões 2D | 3D, escolha no localStorage `layVista`): seção LAYOUT 3D do app.js, canvas sem biblioteca. `lay3Cena` monta caixas e planos
  das peças (mesmas cores/filtros do 2D: `layCorLoc`, `layApagada`; estante com níveis iguais pela altura; paredes e portas na altura da estrutura mais alta, `lay3Alt`),
  `lay3Render` projeta com câmera em órbita (`UI.lay.cam`), corta faces de costas e pinta da mais longe para a mais perto; o piso, corredores e áreas de piso vão antes.
  `lay3Pick` acha a face clicada (posição → mesmo detalhe do 2D). Topo/Frente/Canto/Ajustar em `LAY3_VISTAS`/`lay3Ajustar`. `laySvg()` desvia para `lay3d()` quando a vista é 3D.

## Ajustes gerais e celular (em produção)
- Menu: item com subitens (`data-pai`) só abre/fecha a lista (`MENU.itens`/`itensFech`); a tela abre pelo subitem. No Início, os cards também abrem os subitens (`details.cg-pai`).
- **Entrega de EPI enxuta** (`epiEnxuta`, junto de `estiloDocumento`): só reordena os campos que `renderLancar` montou (mesmos ids); motivo em botões sobre o `lMotivo` escondido;
  data, responsável, centro de custo, justificativa e observação em "Mais dados". Em S02/S03, `gravarLanc` inclui sozinho o material que ainda está na linha.
- **Centro de custo na E04:** o servidor preenche sozinho em `validarGrupos_` (uso individual ou, com `docOrigem` EV, o da entrega S03); a tela não pede. Teste: `teste9.mjs`.
- **EPI higienizável** (`Materiais`: `Higienizável`, `Volta como`; vazio = ele mesmo; `voltaComo_` / `m.volta`): o usado volta sempre com o código de higienizado, nunca no do novo (a E04 troca o código em `validarGrupos_`).
  `salvarMaterial_` confere unidade, CA e encadeamento e marca o código de destino (`marcarHigienizado_`; o último custo dele é o custo da higienização).
  Na S02, `movimentar` aceita `devolucoes: [{ codigo, quantidade, destino: higienizar|descartar }]`: grava E04/D02 junto com a entrega, com `Doc. origem` = nº EP; o estorno da EP desfaz as duas. Na entrega deixada para depois, vai no `confirmarTarefas`.
  Pendente da pessoa: `pendenteEPI_` / `pendenteEPI` (tudo do mesmo tipo junto, `tipoHig_`/`tipoHig` = família do código de higienizado; na tela dá para escolher o que voltou; motivo Perda baixa a unidade perdida). Quadro na tela: `desenharDev`/`lerDev`. Teste: `teste13.mjs`.
  No cadastro, `criarHig` (`criarHigienizado_` / `ligarHigCad`) cria o item higienizado junto: código sempre o do material + `-HIG`, um por tamanho (MAC-001-G-HIG) ou um só para o modelo (BAL-002-HIG); a família escolhida só define o que se troca entre si (LVU-001 e LVU-002 são anteriores e ficam). Opções: criar, usar um já cadastrado, ou ele mesmo.
- **Ciclo da lavagem** (Segurança → Higienização: `higienizacao/painel` e `higienizacao/avulsa`; seção HIGIENIZAÇÃO do app.js, `renderHigienizacao`): HIGIENIZACAO → `enviarLavagem` (T01, documento LV, remessa impressa) → LAVANDERIA → `receberLavagem`
  (boas = T01 para o endereço, reprovadas = D01, gravados juntos; o que falta continua lá). LAVANDERIA é local de sistema: só essas ações mexem ali (`_lavagem`, apagado se vier da API); fora do inventário geral. Prazo do sino: Config `Higienização: avisar peça parada há (dias)`.
  Custo: a E04 de item higienizável grava Motivo `Higienização` (`MOT_HIG`) e valor 0 e não abate o consumo (`semAbate_` / `consumoMov`); as E04 antigas, sem o motivo, continuam abatendo. Usado não lavado vale 0 (`semValor_` / `valorEm`); na volta entra pelo último custo do higienizado.
- **Pessoas:** `opPessoa` põe `data-detalhe` (matrícula · função, usado na busca) e `data-cod` (matrícula, usada pela câmera e pelo Enter); `data-busca` liga a busca em lista curta.
- **Voltar do navegador:** `sincronizarNav` empilha cada tela no histórico; o `popstate` fecha antes câmera, foto, janela, menu ou ficha. Janela `data-travado` não fecha.
- **Celular (até 760 px): nenhuma tela rola para o lado.** `cartoes()` (app.js, antes de `ajustarListas`) transforma em cartões a tabela com cabeçalho que tem mais de
  4 colunas, texto longo ou não cabe: põe `data-rot` em cada campo, classe de largura (`ct-p` 1/3, `ct-m` 1/2, `ct-g` inteira), esconde campo vazio e cria a barra "Ordenar por" / "Todos".
  Tabela sem cabeçalho ganha `tab-cel`. CSS no fim do `styles.css` (`@media screen and (max-width: 760px)`; não vale na impressão). Para deixar uma tabela de fora: classe `sem-cartao` num pai.
- Gravação sempre pelo nome da coluna (`anexar_`), nunca pela ordem do `CAB`: a ordem no D1 pode ser outra.
- `avisosLancamento_` (em `validarGrupos_`): NF repetida (E01, mesmo número e fornecedor) e devolução de EPI maior que o pendente da pessoa (exige justificativa) viram aviso em
  `ctx.avisosLote`, que o usuário confirma (`confirmarArmz`). `fracaoInvalida_`: UN, PAR, CJ… só aceitam quantidade inteira. S02 só para pessoa cadastrada e ativa.
- A01/A02 só pelo inventário: `validarGrupos_` recusa sem `g.inventario`, e `movimentar_` (não interno) e a importação apagam esse campo do pedido.
- Estorno recusa tirar saldo ou lote reservado em tarefa aberta. Cadastro de patrimônio com entrada lança direto no endereço (`opc.direto`, sem RECEBIMENTO) e só cria as unidades se a entrada for gravada.

## Atendimento da requisição S01
Vale com a chave `Armazenagem: tarefas na requisição (S01)` ligada; desligada, a S01 direta continua como antes. Cada requisição está em **uma fila só** e tem um próximo passo.
- **Uma tela para cada tarefa**: Pedir material (Lançar, `renderReqEtapas`: formulário + meus pedidos), Separar (`renderSeparar`) e Entregar (`renderEntregar`), abertas pelo painel WMS → Tarefas, e Consultar → Requisições (`renderRequisicoes`, sub-rotas abertas/aprovar/falta/encerradas/faltas). `filaReq`: atender (Pedida ou Aguardando aprovação), entregar (Pronta), falta (Em falta). Encerradas: Entregue, Cancelada, Estornada, Rejeitada; não reabrem.
- `recalcularReq_` refaz tudo a partir das tarefas e grava por item, no JSON de `Itens`: `res, pronto, ent, canc, falta, pend` (e `est`). O site só lê. `Status` continua Pendente/Aprovada/Rejeitada/Atendida/Cancelada.
- **`atenderRequisicao`** resolve a requisição inteira de uma vez: `pronta` = T01 para PRONTOS (é o que a tela Separar usa; no fim ela oferece ir direto para Entregar); `entregar` = S01 direto do endereço, com aceite (só pela API). Separou menos: "Não achei no endereço" (falta) ou "Não precisa de tudo" (cancela); `extras` = parte achada em outro endereço.
- **`entregarRequisicao`**: S01 saindo de PRONTOS; retirou menos, o resto volta ao endereço (T01) e a requisição conclui. **Cancelar** a que está pronta guarda no mesmo passo. **Estorno** da entrega volta ao endereço de origem (`prepararEstornoReq_`/`desfazerEntrega_`) e a requisição fica Estornada.
- **PRONTOS** (local de sistema): só estas ações mexem ali (`_prontos`; a API apaga esse campo); fora do inventário. `prontoDe_(tarefa)` = confirmada − entregue − devolvida (igual a `t.pronto` no app.js).
- **Faltas** (tabela `Faltas`): "Sem saldo" (registrada quando entra na fila, `entrarNaFila_`) e "Divergência" (sistema x físico). `fecharFalta_`: conforme `Requisição: depois da falta`, o que faltou vira outra requisição (`Origem`) ou fica só no registro; se nada foi separado, a própria requisição fica Em falta.
- A falta na entrega de EPI segue a mesma regra (`confirmarTarefas_`): registro, contagem pedida e material retido; com `depois da falta` = Nova requisição, o que faltou vira outra tarefa em outro endereço com saldo (`outroEnderecoEpi_`); sem saldo, fica só o registro. O endereço não é mais bloqueado.
- Divergência retém o material **só naquele endereço** (`faltasRetidas_` → `ctx.retidas`; `C.retidas` no app.js) até contar ou liberar. A falta fica "Aguardando contagem" (demanda, no topo de WMS → Inventário) e **quem abre é o inventariante** (`tratarFalta`, acao `abrir` = Rotativo de um material em um endereço). `sincFaltas_` só acompanha: Em contagem → Encerrada. Liberar sem contar também é `tratarFalta`.
- `sincFaltas_` e `reservarPendencias_` rodam no fim das ações de `PEND_ACOES`, na ordem de `ordemFila_` (urgente, prazo, criação; a mesma no app.js). Prazo só é pedido no urgente.
- Saldo em RECEBIMENTO não é reservado: `it.receb` no app.js; `it.disp` = saldo − reservado − em recebimento.
- Configurações `Requisição: …`, lidas por `cfgReq_` / `cfgReq`.
- **Erro depois de gravar não desfaz**: o Worker grava a planilha em memória mesmo quando a ação termina em erro. Validar tudo antes da primeira gravação.

## Convenções
- Português em tudo; padrão visual TPC (azul `#0047BB`; vermelho `#C00000` e faixa verde marca-texto no ambiente de testes).
- Sem bibliotecas novas. Já existem só duas: `assets/qr.js` (MIT, embutido) e ZXing (baixado na publicação).
- Mexeu em `assets/` ou `index.html`: troque o `?v=` de **todos** os arquivos no `index.html` (ex.: `20261217a` → `20261217b`).
- Tabela nova: em `ABA` e `CAB` do Code.gs **e** em `NOVAS_TABELAS` do `planilha.js`.
- Ação nova na API: entrada em `ACOES` com a permissão do módulo; o servidor sempre confere a permissão.
- Descrição, nome, função e prefixo de família gravados em MAIÚSCULAS; listas em ordem alfabética.
- Correção direta no D1 (só com pedido do Rafael): `UPDATE` com `WHERE` pela linha exata, depois
  `UPDATE Controle SET valor = CAST(CAST(valor AS INTEGER)+1 AS TEXT) WHERE chave = 'versao'`. Não fica no histórico do sistema.
  Nunca mexer em período já fechado.

## Etiquetas: tamanhos e folha adesiva
- `TamanhosEtiqueta.Mídia` = a4 / rolo / zebra / **folha**; na folha, `Formato` = inteira, compacta (metade da largura) ou micro (30 × 20 mm; `corteFolha`) e a medida vem do modelo
  da folha do usuário (`medidaFolha`), não de Largura/Altura. `tamanhosTodos(tipo)` junta cadastrados e de fábrica.
- Folha de fábrica (`FOLHA_PADRAO`, IDs `P-<tipo>-folha`): é o padrão do tipo enquanto ele não tiver folha cadastrada, mesmo com outro tamanho marcado
  como padrão. A 1ª gravação do tipo (`salvarTamanhoEtiqueta_`) cria o cadastro dela com os mesmos IDs.
- Por usuário em `lerPrefs`/`salvarPrefs`: `etiquetas` (modelo, margens e posições usadas) e `tamEtq` (último tamanho por tipo).

## Arquivos (Gestão → Arquivos)
- Repositório de PDFs, apresentações etc. na última versão. Aba `arquivos` (`renderArquivos`, seção ARQUIVOS do app.js); servidor só no `arquivos.js` (ações `arq…`), sem passar pelo Code.gs.
- Tabelas `RepoArquivos` (`atual` = id da versão), `RepoVersoes`, `RepoPartes` (base64 em partes de 1,5 MB). O prefixo `Repo` fica fora da "planilha" (`esquema()`): não usar em tabela do Code.gs.
- Envio: `arqIniciar` → `arqParte` (uma por chamada) → `arqConcluir`; só aparece depois de concluir. Guarda a atual e 2 anteriores. Limites: 25 MB por arquivo, 200 MB no total.
- Baixar: qualquer usuário com login. Enviar, trocar e excluir: módulo `arquivos` ("Arquivos (enviar e trocar)"). As FDS não aparecem aqui.

## Testar
1. Sintaxe do site: `node -e "new Function(require('fs').readFileSync('assets/app.js','utf8'))"`.
2. Servidor: `node cloudflare/tools/gerar.mjs && node cloudflare/teste/teste1.mjs && node cloudflare/teste/teste2.mjs && node cloudflare/teste/teste3.mjs && node cloudflare/teste/teste4.mjs && node cloudflare/teste/teste5.mjs && node cloudflare/teste/teste6.mjs && node cloudflare/teste/teste7.mjs && node cloudflare/teste/teste8.mjs && node cloudflare/teste/teste9.mjs && node cloudflare/teste/teste10.mjs && node cloudflare/teste/teste11.mjs && node cloudflare/teste/teste12.mjs && node cloudflare/teste/teste13.mjs` (Node 22+; rode com `TZ=UTC`, como no Worker).
3. Tela: `node cloudflare/teste/servidor.mjs [porta] [arquivo.db]` sobe o site com a API de verdade sobre um D1 local
   (cria admin / `tpc123` e dados de exemplo na primeira vez) e confere-se com navegador automático (Chrome em `/usr/bin/google-chrome`).
   O modo demonstração (`assets/demo.js`) é antigo e não tem as telas novas de armazenagem.

## Publicar e conferir
- Só no ambiente de testes (sem passar pela produção): enviar para outro ramo e rodar
  `gh workflow run cloudflare.yml --ref <ramo> -f ambiente=teste`. Depois, para a produção, juntar no `main`.
- No teste, o workflow troca o ícone e o nome do app instalado pela versão vermelha "TESTE" (`assets/*-teste.png`).
1. `git push` no `main` (caminhos `cloudflare/**`, `index.html`, `manifest.webmanifest`, `assets/**`, `apps-script/Code.gs`).
2. Esperar ~2 min e conferir: `gh api repos/rafawendling/WMS_Coque_TPC/actions/workflows/cloudflare.yml/runs --jq '.workflow_runs[0] | .head_sha[0:7]+" "+.status+" "+(.conclusion//"")'`.
3. Pedir ao Rafael para recarregar a página.
