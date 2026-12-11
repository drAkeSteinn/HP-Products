---
Task ID: 5
Agent: Main Agent
Task: New app from scratch — HP Product Database: datasheet extraction with LLM + global DB webhook sync

Work Log:
- Tested webhook (Make.com) with { type: "getdata" } — returns { "text": "<json-string>" } with Google Sheets rows;
  inner JSON has unescaped quotes in cell values, required a lenient row/cell parser (split by "],[" and `","`)
- Deleted previous Style Transform app code; kept shadcn/ui components
- New Prisma schema: Datasheet, Product (rowId/sku/name/data JSON/published/source), AppConfig (key-value)
- `src/lib/fields.ts` — 32 product field definitions grouped (Identificación, Rendimiento, etc.)
- `src/lib/llm-providers.ts` — 6 LLM providers via OpenAI-compatible protocol: Z.ai (SDK), OpenAI, Grok/xAI,
  Ollama, LM Studio, llama.cpp; model listing per provider (Ollama uses /api/tags)
- `src/lib/zai-chat.ts` — server-only module (import 'server-only') so SDK never reaches client bundle
- `src/lib/webhook-client.ts` — getdata/newproduct clients, lenient parser, positional row→product mapper
  (COL constant, 0-based: 0=rowId, 1=sku, 2=marca, ..., CPU split cols, GPU 5 cols, image URL, dates, people)
- `src/lib/app-config.ts` — webhook URL + LLM config persisted in DB (default provider: zai)
- API routes: /api/config (GET/PUT), /api/llm/models, /api/datasheets (list/upload),
  /api/datasheets/resync (folder scan), /api/datasheets/[id]/file (PDF serve),
  /api/datasheets/[id]/extract (unpdf text + LLM JSON extraction), /api/products (CRUD),
  /api/products/[id]/publish (newproduct webhook), /api/sync (getdata → rebuild local global-mirror)
- Frontend: 3 tabs — Fichas técnicas (dropdown + Subir PDF + Resincronizar + iframe PDF viewer +
  Extraer datos con IA + 32-field form with green "extraído" highlights + Guardar/Publicar),
  Productos (published badges, sync button, expandable data, delete), Configuración (webhook URL +
  test connection + LLM provider/model with "Actualizar modelos")
- Fixed: pdf-parse v2 API mismatch → replaced with unpdf (serverless, no worker issues in Turbopack)
- Fixed: z-ai-web-dev-sdk broke client bundle → isolated in server-only zai-chat.ts + serverExternalPackages
- Fixed: OpenAI 403 region restriction in sandbox → Z.ai integrated provider works out of the box
- Verified end-to-end in browser: synced 12 products from global DB, generated test datasheet PDF
  (14-hy0030la), resync detected it, PDF viewer renders, LLM extraction filled 31 fields,
  saved to local DB, published via webhook (Make acknowledged with data)
- Mobile layout fixed: dropdown full-width + Subir/Resincronizar buttons in one row

Stage Summary:
- Full datasheet→fields extraction pipeline works with Z.ai (default) and 5 configurable providers
- Global DB sync via webhook works (getdata) — 12 products mirrored locally with correct field mapping
- Publish flow (newproduct) verified — webhook receives product JSON
- Folder resync detects manually added PDFs; PDF viewer shows datasheets inline
