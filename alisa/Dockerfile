# =============================================================
# Dockerfile — Multi-stage production build for ALISA on Cloud Run
#
# Stage 1 (deps):    Install node_modules
# Stage 2 (builder): Build the Next.js standalone output
# Stage 3 (runner):  Minimal production image (~150MB)
#
# Uses Next.js `output: "standalone"` which bundles only the
# files needed to run, including a built-in server.js.
# =============================================================

# ---- Stage 1: Install dependencies ----
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat
WORKDIR /app

# Copy package files
COPY package.json package-lock.json* yarn.lock* pnpm-lock.yaml* ./

# Install dependencies based on lockfile
RUN \
  if [ -f yarn.lock ]; then yarn --frozen-lockfile; \
  elif [ -f package-lock.json ]; then npm ci; \
  elif [ -f pnpm-lock.yaml ]; then corepack enable pnpm && pnpm i --frozen-lockfile; \
  else echo "No lockfile found." && npm install; \
  fi


# ---- Stage 2: Build the application ----
FROM node:20-alpine AS builder
WORKDIR /app

# Copy deps from previous stage
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Disable Next.js telemetry during build
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

# Build the Next.js application (produces .next/standalone)
RUN npm run build


# ---- Stage 3: Production runner ----
FROM node:20-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

# Create non-root user for security
RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

# Copy the standalone build output
# The standalone folder contains server.js + minimal node_modules
COPY --from=builder /app/.next/standalone ./

# Copy static assets (CSS, JS bundles, fonts)
COPY --from=builder /app/.next/static ./.next/static

# Copy public assets (AudioWorklet processors, noise texture, etc.)
COPY --from=builder /app/public ./public

# Switch to non-root user
USER nextjs

# Cloud Run injects the PORT env var (default 8080)
EXPOSE 8080
ENV PORT=8080
ENV HOSTNAME="0.0.0.0"

# Start the standalone Next.js server
CMD ["node", "server.js"]