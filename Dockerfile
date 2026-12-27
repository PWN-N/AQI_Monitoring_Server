# Stage 1: Build dependencies
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./

RUN apk add --no-cache python3 make g++

RUN npm ci --omit=dev


# Stage 2: Production image
FROM node:22-alpine AS production

WORKDIR /app

# Install runtime library for native modules
RUN apk add --no-cache libstdc++

# Copy dependencies from builder
COPY --from=builder /app/node_modules ./node_modules

# Copy application files
COPY package*.json ./
COPY src/ ./src/
COPY scripts/ ./scripts/
COPY test/ ./test/

# Gate backend image publication on the full backend test suite.
RUN npm run test:backend

# Create data directories
RUN mkdir -p /app/data/readings /app/data/logs

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

CMD ["node", "src/server.js"]
