FROM node:22-alpine

WORKDIR /app

COPY package.json server.mjs ./
COPY public ./public
COPY config ./config

RUN mkdir -p /app/data && chown -R node:node /app/data
USER node

ENV PORT=8080
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data

VOLUME ["/app/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
