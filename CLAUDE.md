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
- `assets/app.js` (~480 KB, ~4.800 linhas, linhas longas), `apps-script/Code.gs` (~210 KB), `assets/demo.js` (~90 KB, só dados fictícios).
- Ache o trecho com `grep -n` e leia com `sed -n 'a,bp' arquivo | cut -c1-250`.
- Seções do app.js: `grep -n "^  // ------" assets/app.js` (PAINEL, PAINEL · EPI, FICHA DE EPI, SINO, ESTOQUE,
  MOVIMENTAÇÕES, LANÇAR, REQUISIÇÃO, CONJUNTOS, FERRAMENTAS, CHECKLIST, QUÍMICOS E FDS, ETIQUETAS, GERADOR ÚNICO DE
  ETIQUETAS, ASSINATURA, IMPORTAÇÃO, INVENTÁRIO, FECHAMENTO, CADASTROS, ADMINISTRAÇÃO, PERFIS DE ACESSO).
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
| `cloudflare/migrations/0001_esquema.sql` | Esquema inicial do D1 |
| `cloudflare/teste/` | `d1fake.mjs` (D1 em `node:sqlite`), `teste1.mjs`, `teste2.mjs` |
| `cloudflare/tools/` | `gerar.mjs`; `caepi-baixar.mjs` e `caepi-atualizar.mjs` (robô do CAEPI) |
| `.github/workflows/cloudflare.yml` | Publicação: testes e, se der certo, produção |
| `.github/workflows/caepi.yml` | Atualiza a base de CAs todo dia às 21h17 (Brasília) nos dois bancos |
| `.github/workflows/copiar-teste-para-producao.yml` | **Apaga a produção** e copia a base de testes. Só com pedido explícito |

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

## Testar
1. Sintaxe do site: `node -e "new Function(require('fs').readFileSync('assets/app.js','utf8'))"`.
2. Servidor: `node cloudflare/tools/gerar.mjs && node cloudflare/teste/teste1.mjs && node cloudflare/teste/teste2.mjs` (Node 22+).
3. Tela: modo demonstração (servir a pasta com `config.js` de `apiUrl` vazio; login `admin` / `tpc123`) e conferir com
   navegador automático. O servidor local usado nas conversas ficava em `/tmp`, fora do repositório.

## Publicar e conferir
1. `git push` no `main` (caminhos `cloudflare/**`, `index.html`, `manifest.webmanifest`, `assets/**`, `apps-script/Code.gs`).
2. Esperar ~2 min e conferir: `gh api repos/rafawendling/WMS_Coque_TPC/actions/workflows/cloudflare.yml/runs --jq '.workflow_runs[0] | .head_sha[0:7]+" "+.status+" "+(.conclusion//"")'`.
3. Pedir ao Rafael para recarregar a página.
