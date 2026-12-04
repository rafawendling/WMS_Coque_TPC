# WMS TPC · Cloudflare

- `wrangler.jsonc`: Worker `almox-teste` (padrão) e `almox` (`--env producao`), cada um com seu banco D1.
- `migrations/0001_esquema.sql`: tabelas (mesmas colunas das abas da planilha).
- `src/index.js`: servidor. Site publicado junto (pasta `dist`, montada pelo GitHub Actions).
- Publicação: `.github/workflows/cloudflare.yml` (testes a cada push; produção manual).
- Endereços: https://almox-teste.rafawendling.workers.dev · https://almox.rafawendling.workers.dev
- Os dados nunca ficam neste repositório (ele é público).
