FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    PILOT_DB_PATH=/app/data/pilot.sqlite

WORKDIR /app
COPY package.json server.mjs pilot-store.mjs pilot-server.mjs ./
COPY index.html styles.css i18n.js app.js manifest.webmanifest sw.js ./
COPY icons ./icons
RUN mkdir -p /app/data

VOLUME ["/app/data"]
EXPOSE 4173
HEALTHCHECK --interval=30s --timeout=3s --start-period=8s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4173/api/health').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
