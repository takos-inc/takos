---
layout: home
hero:
  name: Takos
  text: Pure JS/TS AI Agent Workspace
  tagline: Run multi-provider AI agents with threads, memory, storage, and MCP tools on Bun, Docker, Cloudflare Workers, or Takoform Edge v1.
  actions:
    - theme: brand
      text: Get Started
      link: /get-started/
    - theme: alt
      text: Self-Host & Deploy
      link: /deploy/
    - theme: alt
      text: HTTP API Reference
      link: /reference/api
features:
  - title: Pure JS/TS Agent Loop
    details: Multi-turn tool calling, checkpointing, cancellation, and usage accounting execute directly inside the Worker runtime with no separate Rust or Docker agent container.
  - title: Multi-Provider & Custom Models
    details: Switch workspaces across OpenAI / compatible gateways (OpenRouter, Ollama, LiteLLM), Anthropic Claude, Google Gemini, or any custom model ID.
  - title: Portable Deployment
    details: Boot locally with Bun + SQLite, run single-node PostgreSQL via Docker Compose, deploy to Cloudflare Workers via OpenTofu + Wrangler, or run on Takoform Edge v1.
---
