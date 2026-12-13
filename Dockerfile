FROM node:24-alpine

WORKDIR /app

COPY package.json tsconfig.json tsconfig.core.json ./
RUN npm install --no-audit --no-fund

COPY src ./src
COPY public ./public
COPY scripts ./scripts
COPY flutter ./flutter
COPY server.mjs deploy-server.mjs ./

RUN npm run build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
EXPOSE 3000

CMD ["node", "deploy-server.mjs"]
