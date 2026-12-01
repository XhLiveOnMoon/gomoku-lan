FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
RUN mkdir -p /data && chown node:node /data
COPY server ./server
COPY public ./public
EXPOSE 38473
USER node
CMD ["node", "server/index.js"]
