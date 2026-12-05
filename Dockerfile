# Voight Gateway as a container: the same engine as `npx @voightxyz/gateway`,
# without installing Node. Built from this repository's source.
#
#   docker run --rm -p 4000:4000 -e PROVIDER_API_KEY=... ghcr.io/voightxyz/gateway \
#     --upstream https://api.your-provider.com/v1 --api-key-env PROVIDER_API_KEY --model your-model-id

FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5 AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.json tsconfig.build.json ./
RUN npm ci --ignore-scripts
COPY src ./src
RUN npm run build

FROM node:26.13.1-alpine@sha256:6bd9ab43c0ec0190ca7b2d193906cb8b7edf6e7f4afa43ddeccd6452710bffb5
LABEL org.opencontainers.image.title="Voight Gateway" \
      org.opencontainers.image.description="Open-source AI gateway: any agent or app that speaks the OpenAI or Anthropic API, on any OpenAI-compatible model" \
      org.opencontainers.image.source="https://github.com/Voightxyz/gateway" \
      org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /src/package.json ./
COPY --from=build /src/dist ./dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Listen on all interfaces inside the container; later flags win, so --host can still be overridden.
ENTRYPOINT ["node", "dist/bin.js", "--host", "0.0.0.0"]
