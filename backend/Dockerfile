FROM node:20-alpine AS base
WORKDIR /app
RUN apk add --no-cache wget

COPY package*.json ./
RUN npm ci --only=production

COPY src/ ./src/

USER node
EXPOSE 4000
CMD ["node", "src/index.js"]
