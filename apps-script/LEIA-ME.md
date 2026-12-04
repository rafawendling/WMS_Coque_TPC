# Controle de Estoque do Almoxarifado · TPC (versão 8 · fechamento, arquivamento, abas protegidas e script versionado)

| Parte | O que faz | Onde fica |
|---|---|---|
| **Planilha Google Sheets** | Guarda cadastros, movimentações, inventários, usuários e destinatários dos alertas. A aba **Saldo** é atualizada em tempo real. | Google Drive |
| **Apps Script** (`apps-script/Code.gs`) | Faz o login, confere o que cada perfil pode fazer, valida e grava os lançamentos e envia os alertas por e-mail. | Dentro da planilha |
| **Site** (pasta `site/`) | Login, painel, estoque, histórico, lançamentos, inventário, cadastros e administração, no padrão TPC. | GitHub Pages |

O saldo é sempre o atual, sem fechamento de período. O consumo é filtrado por datas: últimos 30 dias, mês atual, mês anterior, últimos 90 dias, ano atual, tudo ou um intervalo que você escolher. O painel também mostra o consumo mensal.

---

## 1. Planilha e Apps Script

1. No Google Drive, crie uma planilha em branco chamada, por exemplo, **Almoxarifado TPC – REFAP**.
2. Na planilha, abra **Extensões → Apps Script**. Apague o conteúdo de `Código.gs`, cole todo o `apps-script/Code.gs` e salve.
3. No seletor de funções, escolha **configurarPlanilha** e clique em **Executar**. Autorize: clique em *Revisar permissões*, escolha sua conta, depois *Avançado*, *Acessar (não seguro)* e *Permitir*. O script pede acesso à planilha, ao envio de e-mails e aos gatilhos (para o resumo diário).
4. Volte à planilha e recarregue a página (F5). Abra o menu **Almoxarifado TPC → 2. Criar usuário administrador** e crie o seu login e a sua senha.

## 2. Publicar a API

1. No Apps Script, clique em **Implantar → Nova implantação**. Em Tipo, escolha **App da Web**.
2. Preencha **Executar como: Eu** e **Quem pode acessar: Qualquer pessoa**. "Qualquer pessoa" só libera o endereço da API. Os dados só são entregues a quem fizer login no site.
3. Copie a **URL do app da Web** (termina em `/exec`).

> Quando você mudar o código depois, use **Implantar → Gerenciar implantações → editar → Nova versão**. Assim a URL continua a mesma.

## 3. Publicar o site no GitHub

1. Crie um repositório, por exemplo `tpc-almoxarifado`, e envie o conteúdo da pasta `site/` (`index.html`, `config.js` e `assets/`).
2. No `config.js`, cole a URL: `apiUrl: 'https://script.google.com/macros/s/XXXX/exec'`.
3. Em **Settings → Pages**, escolha *Deploy from a branch*, depois *main* e */ (root)*.

> Com o `apiUrl` vazio, o site abre em **modo demonstração**, com dados fictícios e quatro usuários de teste (senha `tpc123`), um para cada perfil. Dá para conhecer tudo antes de ligar a planilha.

## 4. Primeiros passos no site (como administrador)

1. **Administração → Usuários**: cadastre cada pessoa com login, nome, e-mail, perfil e uma senha provisória. No primeiro acesso, o usuário cria a própria senha.
2. **Administração → Alertas por e-mail**: cadastre quem recebe o alerta imediato e/ou o resumo diário. Pode ser alguém que não usa o sistema, como o setor de compras.
3. **Administração → Configurações**: nome da operação, endereço do site, prazo de reposição padrão e demais parâmetros.
4. **Cadastros → Pessoas**: quem recebe ou devolve material. Quem lança é sempre o usuário conectado.
5. **Carga inicial**: preencha a aba **CargaInicial** da planilha e rode **Almoxarifado TPC → 3**. Isso não dispara e-mails.

---

## Endereços (Área-Prateleira-Nível)

- **Cadastros → Endereços → Áreas**: cada área tem código (ex.: `ALM`, `EPI`, `PATIO`), descrição e tipo (Armazenagem, Higienização, Quarentena, Sucata, Outros).
- **Cadastros → Endereços**: o código do endereço é `ÁREA-Pnn-Nn`. Exemplo: `ALM-P02-N3` é área ALM, prateleira 02, nível 3.
  - Sem prateleira, o local é a própria área. Use isso para locais especiais, como `HIGIENIZACAO` ou `SUCATA`.
  - **Gerar vários endereços de uma vez**: escolha a área e as faixas de prateleira e nível. Exemplo: P01 a P05 × N1 a N4 = 20 endereços.
  - **Imprimir etiquetas**: imprime em A4, com código de barras Code 39, os endereços do filtro.
  - **Renomear** (administrador): troca o código de um endereço em todas as movimentações, materiais, ferramentas e inventários. Exemplo: `PRAT01_A01` → `ALM-P01-N1`.
- **Sugestão de endereço na entrada**, nesta ordem:
  1. o local padrão do material;
  2. o endereço onde o material já tem saldo;
  3. um endereço vazio, de preferência na área da família.
- **Lista de separação**: na requisição aprovada, o botão **Lista de separação** imprime os itens ordenados por endereço, com o saldo de cada endereço.
- O saldo continua por endereço. A transferência (T01) move entre endereços, inclusive com **Esvaziar um local**.
- Para **inativar um endereço**, transfira antes o saldo e troque o local padrão dos materiais que apontam para ele.

## Centros de custo

- Os antigos *destinos* viraram **centros de custo**, com código fixo gerado pelo sistema (`CC-001`, `CC-002`…). Os cadastros estão em **Cadastros → Centros de custo**.
- Centro de custo **não é excluído**, só **inativado**. Renomear ou inativar exige justificativa.
- Toda alteração fica na aba **CentrosCustoHist**: quem, quando, de/para e justificativa. A lista também aparece no site.
- Cada movimentação grava o código do centro de custo (coluna *Centro de custo*). Por isso, renomear não quebra o histórico.
- Saídas (S01), empréstimos e devoluções pedem o centro de custo. A entrega de EPI (S02) usa o centro de custo "Uso individual (EPI)".

## Inventário em etapas

1. **Abrir** (perfis Inventário ou Administrador). Há dois tipos:
   - **Geral**: por área, endereço e/ou família.
   - **Rotativo**: pela curva ABC, calculada sobre o valor consumido em 12 meses. A é recontado a cada 30 dias, B a cada 90 e C a cada 180; esses prazos ficam em Configurações.

   Ao abrir, o sistema grava o saldo de cada material × endereço e **bloqueia** entradas, saídas, transferências e estornos desses itens até o fim do inventário.
2. **1ª contagem (cega)**: quem conta não vê o saldo do sistema.
   - Pode ser pelo perfil **Contador**, que só enxerga o inventário.
   - Todos os itens da lista precisam de quantidade (não encontrado = 0).
   - Material achado fora da lista pode ser incluído.
   - Também é possível imprimir a **folha de contagem**.
3. **2ª contagem** (também cega): só dos itens que não bateram, registrando apenas a quantidade.
   - **Ajuste de diferenças** (perfil Inventário): mostra sistema × 1ª × 2ª contagem e o valor; informe o motivo de cada diferença e envie para aprovação.
4. **Aprovação**: todo ajuste precisa da aprovação do **administrador**.
   - O limite fica em Configurações → "Inventário: aprovar ajustes acima de (R$)"; 0 = tudo.
   - Aprovando, o sistema lança A01/A02 com documento `IV-…` e libera os itens.
   - Rejeitando, nada é ajustado.
5. Inventário sem diferença na 1ª contagem é concluído direto. Antes da 1ª contagem, quem abriu pode cancelar; depois dela, só o administrador.

## Fechamento mensal

- **Gestão → Fechamento**. Em Configurações → "Tipo de fechamento" escolha **Período de medição** ou **Mês civil**, e o **dia de início**.
  - Padrão: período de medição, dia 26. Exemplo: competência 12/2026 = 26/11 a 25/12.
- **Fechar** grava:
  - a foto do saldo e do valor de cada material × endereço no fim do período (aba **FechamentoSaldo**);
  - o consumo por centro de custo e material (aba **FechamentoConsumo**): saídas − devoluções, entregas históricas, descarte e baixas de ferramenta;
  - os totais (aba **Fechamentos**).
- Depois de fechado, **ninguém lança nem estorna** com data até o fim do período.
- Os fechamentos são em sequência. Só o **último** pode ser **reaberto**, pelo administrador, com justificativa; feche de novo depois de corrigir.
- O período só pode ser fechado depois que terminou e sem inventário em andamento dentro dele.

> **Ao atualizar o script para esta versão:** cole o `Code.gs` novo e rode **Almoxarifado TPC → 1. Criar / conferir estrutura** uma vez. Isso:
> - cria as abas **CentrosCusto**, **CentrosCustoHist**, **Areas**, **Fechamentos**, **FechamentoSaldo** e **FechamentoConsumo**;
> - transforma os destinos em centros de custo (CC-001…), preenche o centro de custo das movimentações antigas e oculta a aba Destinos;
> - acrescenta as colunas novas em Locais, Inventarios e InventarioItens;
> - cria as áreas GERAL e HIGIENIZACAO.
>
> Depois publique uma **nova versão** da implantação.

## Códigos de movimento e documentos

Cada lançamento tem um **código de movimento** e um **número de documento**. Todas as linhas gravadas juntas (os itens de uma mesma entrega, por exemplo) recebem o mesmo documento. Em **Movimentações** dá para filtrar por grupo (todas as E, todas as S…) ou por código, e buscar pelo documento.

| Código | Movimento | Saldo | Documento | Tela |
|---|---|---|---|---|
| E01 | Entrada por NF (compra) | soma | NF-000001 | Entradas |
| E02 | Entrada sem NF (bonificação, doação, outra unidade) | soma | EN-000001 | Entradas |
| E03 | Devolução ao estoque | soma | DV-000001 | Entradas |
| E04 | Devolução de EPI p/ higienização (local HIGIENIZACAO) | soma | DV-000001 | Entradas |
| E05 | Carga inicial | soma | CI-000001 | planilha (menu 3) |
| S01 | Requisição de material | baixa | RQ-000001 | Requisição |
| S02 | Entrega de EPI (CA, motivo, assinatura) | baixa | EP-000001 | Entrega EPI |
| D01 | Sucata / descarte | baixa | DS-000001 | Descarte |
| D02 | Devolução de EPI p/ descarte | não mexe | DS-000001 | Descarte |
| T01 | Transferência entre locais | não mexe no total | TR-000001 | Transferência |
| A01 / A02 | Ajuste de inventário (sobra / falta) | soma / baixa | IV-000001 | Inventário |
| H01 | Entrega histórica de EPI | não mexe | HI-000001 | — |
| X01 | Estorno | desfaz o original | ES-000001 | Movimentações → Estornar |
| F01 | Empréstimo de ferramenta | baixa (até voltar) | EM-000001 | Ferramentas |
| F02 | Devolução de empréstimo | soma | RE-000001 | Ferramentas |
| F03 | Baixa de ferramenta emprestada (perda/extravio) | não mexe (já saiu no F01) | BX-000001 | Ferramentas |

- **Estorno (X01)**: em Movimentações, botão Estornar. Estorna o documento inteiro: as linhas originais ficam riscadas (Status "Estornado") e é gravado um documento ES-… apontando para o original. Estorno não se estorna; se errou, lance de novo o movimento correto.
- **Higienização**: E04 coloca o EPI no local HIGIENIZACAO; depois de higienizado, uma transferência T01 devolve ao local normal.

## Requisição com aprovação (liga e desliga)

Administração → Configurações → **Requisição exige aprovação**.
- **Não** (padrão): o almoxarifado lança a S01 direto na tela Requisição.
- **Sim**: quem precisa cria uma **solicitação** (número RQ) → o **aprovador** aprova (pode reduzir quantidades) ou rejeita → o **almoxarifado atende**, escolhe o local e o sistema grava a S01 com o mesmo número RQ. Atendimento menor que o aprovado fica como "parcial". Quem pediu (ou um aprovador) pode cancelar antes de atender. O menu mostra quantas solicitações esperam por você.
- Perfis novos: **Aprovador** (pede e aprova) e **Solicitante** (só pede e consulta).

## Ferramentas por patrimônio e empréstimo

- **Quais materiais**: os de famílias cujo nome começa com **"Ferrament"** (ex.: "Ferramentas de empréstimo"). Deixe consumíveis (discos, brocas, lâminas) em outra família.
- **Cada unidade física tem um código de patrimônio** gerado pelo sistema: código do material + número (FEM-0001-01, FEM-0001-02…). Cadastro em **Ferramentas → Unidades / patrimônio → Cadastrar unidades**:
  - com "dar entrada no estoque" marcado, o sistema lança junto a entrada E02 das unidades;
  - sem marcar, as unidades precisam caber no saldo que já existe (ex.: ferramenta que entrou por NF na E01).
  - **Imprimir etiquetas** gera etiquetas A4 (3 por linha) no padrão TPC, com o código e código de barras Code 39 (lido por qualquer leitor).
- **Situação de cada unidade**: Disponível · Emprestada · Atrasada · Em manutenção · Baixada. A aba Unidades mostra onde cada uma está (local ou pessoa, documento e prazo).
- **Empréstimo (F01)**: Ferramentas → Novo empréstimo. Escolhe-se a unidade pelo patrimônio (só aparecem as disponíveis), quem retira, destino e devolver até. O funcionário assina o termo na tela (pode desligar em Configurações).
- **Bloqueio por atraso** (Configurações → "Bloquear empréstimo com atraso", padrão Sim): quem está com ferramenta atrasada não retira outra até devolver. O **administrador** pode liberar informando a justificativa, que fica gravada no empréstimo. Os demais perfis ficam bloqueados.
- **Devolução (F02)**: na lista de empréstimos em aberto, botão Devolver, com a condição. **Avariada** ou **Precisa de manutenção** deixa a unidade **Em manutenção**, bloqueada para empréstimo até alguém clicar em **Liberar** (aba Unidades).
- **Baixa**: F03 para ferramenta emprestada que não volta (perda, extravio); na aba Unidades, **Baixar** tira do estoque uma unidade disponível como sucata (D01). Nos dois casos a unidade fica Baixada; estornando o documento, ela volta a Disponível.
- Ferramenta com patrimônio não sai por requisição (S01); descarte e transferência dela pedem o patrimônio.
- O menu mostra quantas ferramentas estão atrasadas, e o resumo diário por e-mail lista os atrasos.

## Último custo e valorização do estoque

- A aba **Materiais** tem as colunas *Último custo*, *Data do último custo* e *Origem do custo*.
- Toda **Entrada por NF (E01)**, **Entrada sem NF (E02)** ou **Carga inicial (E05)** com valor atualiza o último custo do material, se a data da entrada for igual ou mais nova que a do custo gravado. Estornou a NF que definiu o custo? O custo volta para a entrada anterior com valor.
- O custo também pode ser informado à mão em **Cadastros → Materiais** (fica registrado como "Informado no cadastro").
- **Valorização**: estoque, saídas (consumo por pessoa, custo/dia de EPI), inventário e as abas *Saldo* / *SaldoPorLocal* usam o **último custo**. Sem último custo: custo médio das entradas; sem compras: preço de referência do CA. No site, um asterisco ao lado do valor indica que não é o último custo.
- A aba *Saldo* mostra *Último custo* e, na última coluna, o *Custo médio* para comparação.

## EPI (famílias que começam com "EPI")

- **Um material por CA / fabricante**: cada código de EPI tem um CA só (o *CA padrão*), com seu saldo e seu custo. Os lançamentos usam sempre o CA do material; o sistema recusa outro CA. Comprou um modelo de outro fabricante? Cadastre um material novo (ex.: PFF-0001 3M Aura CA 42476 e PFF-0002 Air Safety CA 38955). O CA de um material que já tem movimentações não pode ser trocado.
- **CA**: cada entrada/saída grava o CA do material. Saída com CA vencido ou inativo é bloqueada. Cadastro em **Cadastros → CAs** (validade e preço de referência).
- **Entrega com assinatura na tela**: na Saída de EPI, informe pessoa e motivo (Kit de admissão, Troca por desgaste, Perda, Dano, Outro); o recebedor assina no próprio celular/tablet. A assinatura fica na aba oculta `Assinaturas` e o lançamento recebe o código (A000001…) na coluna *Aceite*.
- **Ficha de EPI (NR-6)**: Painel → EPI → clique na pessoa → *Ficha de EPI* (imprimível, com as assinaturas).
- **Devolução**: *Devolução* (volta ao estoque; para higienizar, use o local HIGIENIZACAO) ou *Devolução p/ descarte* (registra, sem voltar ao estoque). Material de estoque inutilizado: *Descarte* (saída como sucata).
- **Entrega histórica**: consumo anterior importado das fichas RE0492 (31/07 a 30/11/2026). Conta para consumo e durabilidade, **não** mexe no saldo.
- **Painel EPI**: durabilidade por tipo, por CA (custo/dia) e por função; consumo por pessoa (alerta > 1,5× a média da função); trocas previstas em 15 dias; CAs vencendo. Kit inicial (15 dias) e rodízio de macacão/jaqueta (30 dias) não entram na durabilidade.

## Planilhas Excel de apoio (pasta `planilhas/`)

- **`TPC_Levantamento_Estoque.xlsx`**: contagem física para a carga inicial. As colunas A a M seguem a mesma ordem da aba **CargaInicial**. Preencha, copie da linha 13 para baixo e cole em CargaInicial!A2, depois rode o menu **3. Importar carga inicial**.
- **`TPC_Solicitacao_Material.xlsx`**:
  - aba **Ficha**: modelo A4 para imprimir, assinar e arquivar;
  - aba **Lançamentos**: transcrição das fichas. Importe no site em **Administração → Importação de lançamentos**. Na coluna Tipo use o código (S01, S02, E01, E02, E03, E04, D01, D02 ou T01). O site mostra uma prévia, aponta os erros e grava tudo de uma vez ou nada. Fichas já lançadas antes são recusadas.
  - aba **Materiais**: para a conferência automática, cole a lista baixada em **Administração → Importação de lançamentos → Baixar lista de materiais**.

> Arquivos do site e do script alterados nesta versão: `site/index.html`, `site/assets/app.js`, `site/assets/demo.js`, `site/assets/styles.css` e `apps-script/Code.gs`. Depois de enviar ao GitHub e colar o `Code.gs` novo, publique uma **nova versão** da implantação.

## Arquivamento de períodos antigos

- Mantém a planilha e o site leves. Fica em **Gestão → Fechamento → Arquivar movimentações antigas** (administrador) ou no menu **Almoxarifado TPC → 6** da planilha.
- Só dá para arquivar competência **fechada** que terminou há mais de **"Meses mantidos no site"** (padrão 12; está em Configurações).
- O que acontece ao arquivar:
  - as movimentações até o fim da competência saem da aba Movimentacoes e vão para a aba **MovArquivo** (nada é apagado);
  - o saldo e o custo médio daquela data ficam na aba **SaldoAbertura**, que passa a ser o ponto de partida do saldo;
  - a numeração de IDs e documentos continua de onde parou (registro na aba **Arquivamentos**).
- Restrições:
  - empréstimo de ferramenta em aberto, feito antes da data, impede o arquivamento;
  - período arquivado não pode ser reaberto.
- No extrato do item, o site mostra o saldo de abertura. As análises do site (consumo, durabilidade de EPI, curva ABC) usam o que ficou no site. Por isso o padrão mantém 12 meses.

## Abas protegidas e registro de edições

- Ao rodar o menu 1, as abas de dados (Movimentacoes, Materiais, Locais, Centros de custo, Inventários, Fechamentos etc.) ficam **protegidas**: só o dono da planilha edita. O site continua gravando normalmente, porque o script roda como o dono.
- A aba **CargaInicial** continua livre para preencher.
- Toda edição manual nessas abas, inclusive do dono, fica registrada na aba **LogEdicoes**: quando, aba, célula, valor anterior, valor novo e usuário. O usuário aparece quando o Google informa o e-mail.
- O ideal é corrigir sempre pelo site (estorno, inventário, cadastros). Assim as validações e o histórico valem.

## Script versionado no GitHub

- O `Code.gs` oficial fica no repositório, em `apps-script/Code.gs`, com histórico de cada alteração. O `apps-script/LEIA-ME.md` explica como colar na planilha e, opcionalmente, publicar pelo terminal com o `clasp`.
- Quando o script mudar, o commit no GitHub mostra exatamente o que mudou. Basta copiar de lá e publicar uma nova versão.

## Versão 10 (dez/2026)

- **Listas sempre em ordem alfabética**: ao cadastrar um item, uma pessoa, uma família etc., as listas suspensas são reordenadas na hora.
- **Maiúsculas**: o prefixo da família, o nome e a função da pessoa e a descrição do material são gravados sempre em MAIÚSCULAS. O menu 1 (Configurar planilha) converte os cadastros e também o histórico (movimentações, arquivo, solicitações, ferramentas, inventário, assinaturas, fechamentos).
- **Endereços flexíveis por área** (como no SAP): a 1ª parte é sempre a área. Cada área define de 0 a 4 partes, cada uma com nome e quantidade de dígitos (ex.: Corredor 3 · Coluna 3 · Nível 3 → `ALM-001-002-003`). Números são completados com zeros; letras são aceitas até o tamanho da parte. Área sem partes = local especial (o código do local é o da área). O gerador em lote pede uma faixa "de/até" por parte (máx. 500 por vez) e mostra a prévia antes de criar. Na planilha: aba Areas, coluna **Estrutura** (`Corredor:3|Coluna:3|Nível:3`); aba Locais, colunas **Posição 1–4**. Endereços antigos (A-P-N) continuam válidos. **O código de um endereço não muda** (padrão WMS): para trocar, cadastre o endereço novo, transfira o saldo (Lançar → Transferência → Esvaziar um local) e inative o antigo. **O tipo do endereço vem sempre da área**: mudar o tipo da área muda o de todos os endereços dela. Se a planilha não tiver as colunas Estrutura/Posição (menu 1 não rodado), o sistema as cria na primeira gravação de área ou endereço.
- **Painel → Ficha de EPI**: terceiro botão ao lado de "Visão geral" e "EPI durabilidade", para abrir a ficha de qualquer pessoa.

## Sino de avisos e alertas de estoque (dez/2026)

- **Sino no topo** (ao lado do nome): número vermelho com o que precisa da ação do usuário, conforme o perfil — ferramentas com devolução atrasada, solicitações para aprovar ou atender, inventário para contar, justificar ou aprovar, e período terminado e não fechado (quem fecha). Cada aviso leva à tela certa. Os números vermelhos saíram do menu.
- **Painel → Alertas de estoque**: cards de zerados, repor/abaixo do mínimo, lotes vencendo, CA de EPI vencido/vencendo, troca de EPI prevista e itens parados (cada card some quando é zero e leva à lista). Os indicadores do topo do Painel ficaram só com números (itens, valor, consumo, acuracidade).
- Novos parâmetros em Configurações: **CA de EPI: avisar vencimento com antecedência (dias)** (padrão 30) e **Troca de EPI: avisar com antecedência (dias)** (padrão 15).

## Perfis de acesso configuráveis (dez/2026)

- **Admin. → Perfis de acesso**: crie, duplique, renomeie e exclua perfis. Para cada módulo (tela) escolha **Sem acesso**, **Leitura** ou **Gravação**; mais as permissões especiais: ver custos e valores (R$), aprovar solicitações, aprovar ajuste de inventário, estornar, fechar/reabrir período e liberar empréstimo com atraso.
- Os perfis ficam na aba **Perfis** da planilha (uma coluna por módulo). O menu 1 cria a aba e migra os perfis antigos com os mesmos acessos. O **Administrador** é fixo (tem tudo) e não aparece na aba.
- **Leitura** numa tela de lançamento mostra os lançamentos daquela tela, sem o formulário. Nos cadastros e no Admin., mostra os dados sem os botões de gravar.
- Sem **Ver custos**, o servidor nem envia custos e valores: o site mostra "R$ •••" e esconde os gráficos em R$.
- O servidor confere tudo: mesmo que alguém force a tela, a ação é recusada se o perfil não tiver Gravação no módulo.
- Entrega de EPI (S02) passou a ter permissão própria (módulo Entrega de EPI), separada da Requisição (S01).
- Renomear um perfil leva junto os usuários dele; excluir só é possível sem usuários vinculados.

## Etiqueta de material (dez/2026)

Etiqueta 8 × 5 cm com logo TPC, código, descrição, família, unidade, selo "CA nnn" (quando o material tem CA), lote/validade/entrada (só quando controla validade) e QR Code com o código do material (lido por leitor 2D ou celular).
- Onde: **Estoque → Etiquetas** (itens do filtro, uma por lote), **extrato do item → Imprimir etiqueta**, **Cadastros → Materiais → editar → Imprimir etiqueta** e automaticamente **após registrar uma entrada** (cópias = quantidade recebida, com lote, validade, data e CA da entrada).
- Formatos: **impressora comum** (A4, 10 por folha, recortar), **rolo 8 × 5 em PDF** (1 por página; escolher papel 80 × 50 mm no driver) e **Zebra** (arquivo .zpl, 203 dpi, com o logo embutido).
- **Endereço**: 6,3 × 3 cm (3 por linha no A4), com código, área, tipo e QR Code com o código do endereço. **Patrimônio** (ferramentas): 5 × 2 cm com QR Code do número de patrimônio e a descrição. Ambas também em rolo (PDF) e Zebra (ZPL). O código de barras Code 128 saiu: todas as etiquetas usam QR.
- O QR é gerado no próprio site (assets/qr.js, baseado no "QRCode for JavaScript" de Kazuhiko Arase, licença MIT).

## Ambiente de testes

- Planilha de testes: **Almoxarifado TPC · TESTES**, uma cópia da planilha real, com **Config → Ambiente = Testes**. Nessa planilha:
  - nenhum e-mail é enviado;
  - o site mostra a faixa laranja "AMBIENTE DE TESTES" e o título começa com [TESTE].
- O site é o mesmo do GitHub. Endereços:
  - base real: `https://rafawendling.github.io/WMS_Coque_TPC/`
  - testes: `https://rafawendling.github.io/WMS_Coque_TPC/?teste`
- O endereço de testes usa o `apiUrlTeste` do `config.js`. A sessão de testes é separada da sessão real.
- Proteção contra engano:
  - se o endereço de testes apontar para uma planilha marcada como Produção, o site mostra uma faixa vermelha de alerta;
  - se a base real apontar para a planilha de testes, também avisa.
- Para "zerar" os testes com os dados reais de hoje:
  1. apague a planilha de testes;
  2. faça uma nova cópia da planilha real;
  3. mude **Ambiente** para **Testes**;
  4. publique o script da cópia (nova implantação) e atualize o `apiUrlTeste`.
- Os usuários e senhas da cópia são os mesmos da base real (a aba Usuarios vai junto).

## Perfis de acesso

| Permissão | Administrador | Entrada e saída | Inventário | Contador | Aprovador | Solicitante | Consulta |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Consultar painel, estoque, movimentações, cadastros e fechamentos | ✔ | ✔ | ✔ | | ✔ | ✔ | ✔ |
| Entradas (E01–E04), requisição (S01), entrega de EPI (S02) | ✔ | ✔ | | | | | |
| Sucata/descarte (D01, D02) e transferência (T01) | ✔ | ✔ | ✔ | | | | |
| Empréstimo de ferramentas (F01–F03) e cadastro de patrimônios | ✔ | ✔ | | | | | |
| Liberar empréstimo para quem está com atraso | ✔ | | | | | | |
| Pedir material (requisição com aprovação) | ✔ | ✔ | | | ✔ | ✔ | |
| Aprovar requisições | ✔ | | | | ✔ | | |
| Abrir e cancelar inventário | ✔ | | ✔ | | | | |
| Digitar contagem de inventário (cega) | ✔ | | ✔ | ✔ | | | |
| Aprovar ajustes de inventário (A01, A02) | ✔ | | | | | | |
| Fechar e reabrir períodos | ✔ | | | | | | |
| Estornar (X01) | ✔ | | | | | | |
| Carga inicial (E05) e entregas históricas (H01) | ✔ | | | | | | |
| Cadastrar pessoas | ✔ | ✔ | | | | | |
| Cadastrar materiais, CAs, endereços, centros de custo e famílias | ✔ | | | | | | |
| Usuários, alertas por e-mail, configurações e renomear endereço | ✔ | | | | | | |

O perfil **Contador** não vê saldo, valores nem movimentações: só a tela de inventário, para digitar a contagem.

Para mudar a combinação de um perfil, edite a constante `PERFIS` no início do `Code.gs` e publique uma nova versão.

## Segurança

- As senhas são guardadas só como hash com salt, nunca em texto. A aba `Usuarios` fica oculta e protegida na planilha.
- Sem login, o site não mostra nenhum dado. A sessão expira após 6 horas sem uso.
- Depois de 5 senhas erradas, o login fica bloqueado por 15 minutos.
- Usuário desativado perde o acesso na hora, e o histórico dele é mantido.
- O sistema não deixa o último administrador ativo ser desativado ou rebaixado.
- Quem esquecer a senha pede ao administrador: **Administração → Usuários → (clique no usuário) → Redefinir senha**.
- Quem é editor da planilha no Google Drive vê os dados direto nela. Compartilhe a planilha só com quem administra o sistema.

## Alertas por e-mail

- **Alerta imediato**: chega quando um lançamento faz um item atingir o ponto de reposição, ficar abaixo do mínimo ou zerar. Cada item avisa uma vez e só volta a avisar se a situação piorar, ou depois que uma entrada normalizar o saldo.
- **Resumo diário**: chega de segunda a sábado, às 7h, com todos os itens para repor. Se não houver nenhum, nada é enviado.
- Material recém-cadastrado, ainda sem entrada, não gera alerta.
- O menu **5. Enviar e-mail de teste** confere os destinatários e mostra a cota de envio do dia: cerca de 100 por dia em conta Gmail e 1.500 em Google Workspace.

## Regras de gravação

- Saída e Ajuste − não podem passar do saldo.
- Saída exige *entregue a* e destino. Devolução exige *devolvido por*. Ajuste e estorno exigem justificativa.
- A data não pode ser futura. Material que controla validade exige a validade na entrada.
- Lançamentos simultâneos entram em fila, sem conflito.
