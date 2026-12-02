# Back-end (Google Apps Script)

`Code.gs` é o script que fica dentro da planilha Google do almoxarifado (Extensões → Apps Script).
Esta cópia é a versão oficial: toda alteração do script é registrada aqui, com histórico no GitHub.

## Para atualizar a planilha com a versão daqui

1. Abra `Code.gs` aqui no GitHub e copie todo o conteúdo (botão "Copy raw file").
2. Na planilha: Extensões → Apps Script → apague o conteúdo de `Code.gs` e cole o novo → Salvar.
3. Na planilha, rode o menu **Almoxarifado TPC → 1. Criar / conferir estrutura**.
4. No Apps Script: **Implantar → Gerenciar implantações → editar (lápis) → Versão: Nova versão → Implantar**. A URL da API continua a mesma.

Para saber qual versão está no ar, compare a data do último commit deste arquivo com a data da última implantação no Apps Script.

## Opcional: publicar pelo terminal (clasp)

Com o [clasp](https://github.com/google/clasp) instalado e logado (`clasp login`), crie nesta pasta um arquivo `.clasp.json`
com o ID do script (Apps Script → Configurações do projeto → ID do script):

```json
{ "scriptId": "COLE_AQUI_O_ID_DO_SCRIPT", "rootDir": "." }
```

Depois, `clasp push` envia o `Code.gs` e `clasp deploy -i <ID_DA_IMPLANTAÇÃO>` publica uma nova versão na mesma URL.
O `.clasp.json` não deve ser enviado ao GitHub (está no `.gitignore`).
