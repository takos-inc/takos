FROM oven/bun:1.4.5

WORKDIR /workspace/takos

COPY package.json bun.lock bunfig.toml tsconfig.json ./
COPY src ./src
COPY web ./web
COPY db ./db
COPY scripts ./scripts

RUN bun install --frozen-lockfile \
  && bun run web:build \
  && useradd -r -m takos \
  && mkdir -p /workspace/takos/.takos-data \
  && chown -R takos:takos /workspace/takos

USER takos

ENV PORT=8080
ENV TAKOS_LOCAL_DATA_DIR=/workspace/takos/.takos-data
EXPOSE 8080

CMD ["bun", "src/worker/local-platform/unified-entrypoint.ts"]
