FROM mcr.microsoft.com/playwright:v1.49.1-noble

WORKDIR /app

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright

COPY package.json package-lock.json ./
RUN npm ci \
  && npx playwright install --with-deps chromium \
  && rm -rf /root/.npm

COPY . .
RUN npm run build:worker \
  && mkdir -p /app/test-results/worker-artifacts \
  && chown -R pwuser:pwuser /app

ENV NODE_ENV=production
ENV PORT=8787
ENV HOST=0.0.0.0
ENV QAFORGE_ARTIFACT_DIR=/app/test-results/worker-artifacts

USER pwuser

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/readyz').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "worker/server.mjs"]
