# Quickstart

Boot Takos locally in under two minutes using Bun and local SQLite storage.

## Prerequisites

- [Bun](https://bun.sh/) `1.4+`
- At least one AI provider key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GOOGLE_API_KEY`), or a local OpenAI-compatible endpoint such as Ollama

## 1. Install and Configure

```bash
git clone https://github.com/takos-inc/takos.git
cd takos
bun install --frozen-lockfile
cp .env.example .env
```

Edit `.env` to set your AI provider credentials. For example:

```dotenv
# Direct OpenAI
OPENAI_API_KEY=sk-...

# Or Anthropic Claude
ANTHROPIC_API_KEY=sk-ant-...

# Or Google Gemini
GOOGLE_API_KEY=AIza...

# Or OpenRouter / Ollama via OpenAI-compatible base URL
OPENAI_API_KEY=ollama
OPENAI_BASE_URL=http://localhost:11434/v1
TAKOS_DEFAULT_MODEL=qwen2.5-coder:32b
```

## 2. Build the UI and Start Takos

```bash
bun run web:build
bun run dev
```

`bun run dev` starts the unified local runtime (`src/worker/local-platform/unified-entrypoint.ts`), serving both the built SolidJS SPA (`dist/`) and the API + background queue worker loop on `http://localhost:8787`.

Verify health:

```bash
curl -s http://localhost:8787/health
# {"status":"ok"}
```

## 3. Choose Your AI Model

In the Takos UI, open **Agent Settings -> AI Model** (or use the chat header model switcher) to:

- Switch between **OpenAI / Compatible**, **Anthropic**, and **Google Gemini** (with live configured status badges).
- Select from live-discovered or built-in preset models.
- Enter any **Custom Model ID** (such as `anthropic/claude-sonnet-4.6` on OpenRouter or `qwen2.5-coder:32b` on Ollama) unless restricted by `TAKOS_ALLOWED_MODELS`.

## Next Steps

- [Local Development & Docker Compose](/get-started/local-development)
- [Environment & AI Models](/deploy/environment)
- [Self-Hosting & Deploy](/deploy/)
