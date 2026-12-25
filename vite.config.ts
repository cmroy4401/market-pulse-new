// vite.config.ts
/**
 * ============================================================================
 * FILE: vite.config.ts — ROOT BUILD & DEV SERVER CONFIGURATION
 * VITE 8 + REACT 19 + TAILWIND 4 + SSE-SAFE BACKEND PROXY (PORT 8787)
 * ============================================================================
 *
 * Single Responsibility:
 *   Configure the Vite development server, preview server, production bundle,
 *   path aliases (`@/` -> `src/`), strict `VITE_` env prefix isolation (never
 *   exposing server secrets), and non-buffering `/api/stream` + `/api` +
 *   `/health` proxies targeting `server/INDEX.mjs`.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  .env / .env.local via Vite `loadEnv(mode, process.cwd(), '')`,
 *              process.env.PORT (optional dev/preview port override)
 *   - Exports: Default Vite UserConfigFn (`defineConfig`)
 *   - State:   Stateless build-time configuration module
 *
 * Connected Modules:
 *   - Imports: node:path, node:url, vite, @vitejs/plugin-react, @tailwindcss/vite
 *   - Used by: Vite CLI (`npm run dev`, `npm run build`, `npm run preview`)
 * ============================================================================
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DEV_PORT = 5173;
const DEFAULT_PREVIEW_PORT = 8000;
const DEFAULT_BACKEND_TARGET = 'http://localhost:8787';

/**
 * Parses a positive TCP port from environment input with safe fallback.
 */
function resolvePort(raw: string | undefined, fallback: number): number {
  if (typeof raw !== 'string' || !/^\d+$/.test(raw.trim())) {
    return fallback;
  }
  const parsed = Number(raw.trim());
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 65_535
    ? parsed
    : fallback;
}

/**
 * Resolves and validates the local/remote backend proxy target from `.env`
 * or process environment, stripping trailing slashes and any trailing `/api`
 * segment so `/api/*` proxy rules never double-prefix to `/api/api/*`.
 */
function resolveProxyTarget(env: Record<string, string>): string {
  const candidates: Array<string | undefined> = [
    env.VITE_API_BASE,
    env.VITE_API_BASE_URL,
    env.VITE_BACKEND_URL,
    process.env.VITE_API_BASE,
    process.env.VITE_API_BASE_URL,
    process.env.VITE_BACKEND_URL,
  ];

  for (const raw of candidates) {
    if (typeof raw !== 'string') {
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const cleanedPath = parsed.pathname
          .replace(/\/+$/, '')
          .replace(/\/api$/i, '');
        return `${parsed.origin}${cleanedPath}`;
      }
    } catch {
      // Ignore malformed candidate and check next fallback.
    }
  }

  return DEFAULT_BACKEND_TARGET;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiTarget = resolveProxyTarget(env);
  const devPort = resolvePort(process.env.PORT, DEFAULT_DEV_PORT);
  const previewPort = resolvePort(process.env.PORT, DEFAULT_PREVIEW_PORT);

  return {
    plugins: [react(), tailwindcss()],

    // Strict client env prefix so server secrets (UPSTOX_ACCESS_TOKEN, etc.) never bundle.
    envPrefix: 'VITE_',

    resolve: {
      alias: {
        '@': path.resolve(ROOT_DIR, 'src'),
      },
    },

    server: {
      host: '0.0.0.0',
      port: devPort,
      strictPort: true,
      proxy: {
        // Long-lived SSE stream rule MUST precede `/api` with zero proxy timeout & no buffering.
        '/api/stream': {
          target: apiTarget,
          changeOrigin: true,
          timeout: 0,
          proxyTimeout: 0,
          headers: {
            'Cache-Control': 'no-cache',
            'Accept-Encoding': 'identity',
            'X-Accel-Buffering': 'no',
          },
        },
        '/api': {
          target: apiTarget,
          changeOrigin: true,
          timeout: 30_000,
          proxyTimeout: 30_000,
        },
        '/health': {
          target: apiTarget,
          changeOrigin: true,
          timeout: 10_000,
          proxyTimeout: 10_000,
        },
        '/healthz': {
          target: apiTarget,
          changeOrigin: true,
          timeout: 10_000,
          proxyTimeout: 10_000,
        },
      },
    },

    preview: {
      host: '0.0.0.0',
      port: previewPort,
      allowedHosts: true,
    },

    build: {
      outDir: 'dist',
      target: 'es2022',
      sourcemap: false,
      reportCompressedSize: true,
      chunkSizeWarningLimit: 900,
    },
  };
});
