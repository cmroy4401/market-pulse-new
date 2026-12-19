/**
 * FILE: server/INDEX.mjs
 * STEP 16/16 — MASTER HTTP SERVER & ORCHESTRATOR
 *
 * Uppercase backend orchestrator.
 * Lowercase legacy entry remains untouched.
 *
 * Responsibilities:
 *   - Load configuration and catalogue
 *   - Create provider, Flow Engine and market cache
 *   - Connect CAPITAL route handlers
 *   - Schedule independent background tasks
 *   - Handle SSE clients and graceful shutdown
 *
 * IMPORTANT:
 * Automatic F&O catalogue download and DATA_HUB synchronization
 * are not implemented in this file.
 */

import http from 'node:http';

import {
  CONFIG,
  validateConfig,
} from './CONFIG.mjs';

import {
  ALL_INSTRUMENTS,
} from './INSTRUMENTS_DATA.mjs';

import {
  createProvider,
} from './PROVIDERS/INDEX.mjs';

import {
  createFlowEngine,
} from './FLOW_ENGINE.mjs';

import {
  createMarketCache,
} from './MARKET_FILE.mjs';

import {
  handleStatusRoute,
} from './ROUTES/STATUS.mjs';

import {
  handleQuotesRoute,
} from './ROUTES/QUOTES.mjs';

import {
  handleStreamRoute,
  broadcastToClients,
} from './ROUTES/STREAM.mjs';

import {
  handleOptionsAtmRoute,
} from './ROUTES/OPTIONS_ATM.mjs';

import {
  handleMarketRoute,
} from './ROUTES/MARKET.mjs';

import {
  handleCandlesRoute,
} from './ROUTES/CANDLES.mjs';

import {
  handleInstrumentsRoute,
} from './ROUTES/INSTRUMENTS.mjs';

import {
  handleNewsRoute,
} from './ROUTES/NEWS.mjs';

/**
 * Server log helper.
 *
 * Do not include access-token values in logs.
 */
const log = (...args) => {
  console.log(
    new Date().toISOString(),
    '[Server]',
    ...args
  );
};

/**
 * Validate environment configuration.
 */
validateConfig();

/**
 * Central in-memory market cache.
 *
 * The cache may restore a compatible disk snapshot.
 * Restored values are not automatically proof of live data.
 */
const marketCache = createMarketCache({
  dataDir: CONFIG.PATHS.CACHE_DIR,
});

marketCache.loadFromDisk();

/**
 * Provider and Flow Engine.
 */
const provider = createProvider(
  ALL_INSTRUMENTS
);

const flowEngine = createFlowEngine({
  getQuoteCache: () =>
    marketCache.getQuotesMap(),
});

/**
 * Active SSE response objects.
 */
const sseClients = new Set();

let shuttingDown = false;
let feedStarted = false;

/**
 * Track timers and in-flight background jobs for shutdown.
 */
const timers = new Set();
const jobs = new Set();

const HEADERS = Object.freeze({
  'Content-Type':
    'application/json; charset=utf-8',

  'Cache-Control':
    'no-store, no-cache, must-revalidate',

  'X-Content-Type-Options':
    'nosniff',

  'Referrer-Policy':
    'no-referrer',

  'Access-Control-Allow-Origin':
    CONFIG.SERVER.CORS_ORIGIN,

  'Access-Control-Allow-Methods':
    'GET, HEAD, OPTIONS',

  'Access-Control-Allow-Headers':
    'Content-Type, Authorization',
});

/**
 * Send JSON without a body for HEAD requests.
 */
function sendJson(
  req,
  res,
  code,
  payload
) {
  res.writeHead(code, HEADERS);

  return res.end(
    req.method === 'HEAD'
      ? undefined
      : JSON.stringify(payload)
  );
}

/**
 * Main CAPITAL backend HTTP server.
 */
const server = http.createServer(
  async (req, res) => {
    try {
      if (shuttingDown) {
        return sendJson(
          req,
          res,
          503,
          {
            success: false,
            error: 'Server is shutting down',
          }
        );
      }

      let url;
      let pathname;

      try {
        /*
         * Fixed base is used only to parse a relative request URL.
         * Browser-facing requests still use the configured backend.
         */
        url = new URL(
          req.url,
          'http://localhost'
        );

        // Route handlers receive an already decoded pathname.
        pathname = decodeURIComponent(
          url.pathname
        );
      } catch {
        return sendJson(
          req,
          res,
          400,
          {
            success: false,
            error: 'Malformed URL',
          }
        );
      }

      /**
       * Global CORS preflight.
       */
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          ...HEADERS,

          'Access-Control-Max-Age':
            '86400',
        });

        return res.end();
      }

      /**
       * Status and health.
       */
      if (
        pathname === '/api/status' ||
        pathname === '/api/health'
      ) {
        return await handleStatusRoute(
          req,
          res,
          {
            provider,

            universe:
              ALL_INSTRUMENTS,

            quoteCache:
              marketCache.getQuotesMap(),

            sseClients,
          }
        );
      }

      /**
       * All spot quotes or one spot quote.
       */
      if (
        pathname === '/api/quotes' ||
        pathname.startsWith('/api/quotes/')
      ) {
        return await handleQuotesRoute(
          req,
          res,
          url,
          pathname,
          {
            quoteCache:
              marketCache.getQuotesMap(),
          }
        );
      }

      /**
       * Real-time SSE stream.
       */
      if (pathname === '/api/stream') {
        return await handleStreamRoute(
          req,
          res,
          {
            quoteCache:
              marketCache.getQuotesMap(),

            sseClients,
          }
        );
      }

      /**
       * ATM and ITM option premiums.
       *
       * marketCache is passed explicitly so File 11 can use
       * its optional cached-premium fallback.
       */
      if (pathname === '/api/options/atm') {
        return await handleOptionsAtmRoute(
          req,
          res,
          {
            provider,
            marketCache,
          }
        );
      }

      /**
       * Schema-1 option-chain snapshot.
       */
      if (pathname === '/api/market') {
        return await handleMarketRoute(
          req,
          res,
          { flowEngine }
        );
      }

      /**
       * Spot candle routes.
       */
      if (
        pathname === '/api/candles/history' ||
        pathname === '/api/candles/intraday'
      ) {
        return await handleCandlesRoute(
          req,
          res,
          url,
          pathname,
          { provider }
        );
      }

      /**
       * Backend instrument catalogue.
       */
      if (pathname === '/api/instruments') {
        return await handleInstrumentsRoute(
          req,
          res
        );
      }

      /**
       * Financial news.
       */
      if (pathname === '/api/news') {
        return await handleNewsRoute(
          req,
          res,
          url
        );
      }

      /**
       * Root diagnostic response.
       */
      if (
        pathname === '/' ||
        pathname === '/api'
      ) {
        if (
          req.method !== 'GET' &&
          req.method !== 'HEAD'
        ) {
          return sendJson(
            req,
            res,
            405,
            {
              success: false,
              error: 'Method Not Allowed',
            }
          );
        }

        return sendJson(
          req,
          res,
          200,
          {
            name: 'Stock Pulse Backend Server',

            status: 'online',

            provider: CONFIG.PROVIDER.ID,

            mode: 'Spot + Option Chain',

            universeCount:
              ALL_INSTRUMENTS.length,

            endpoints: [
              '/api/status',
              '/api/quotes',
              '/api/quotes/:symbol',
              '/api/stream',
              '/api/options/atm',
              '/api/market',
              '/api/candles/history',
              '/api/candles/intraday',
              '/api/instruments',
              '/api/news',
            ],
          }
        );
      }

      return sendJson(
        req,
        res,
        404,
        {
          success: false,
          error: 'Route Not Found',
        }
      );
    } catch {
      /*
       * Do not expose raw internal errors or URLs to clients.
       */
      log('Request handling failed.');

      if (!res.headersSent) {
        return sendJson(
          req,
          res,
          500,
          {
            success: false,
            error: 'Internal Server Error',
          }
        );
      }

      res.destroy();
    }
  }
);

/**
 * HTTP server timeout settings.
 */
server.headersTimeout = 15_000;
server.requestTimeout = 30_000;
server.keepAliveTimeout = 5_000;

server.on('error', () => {
  console.error(
    '[Server] HTTP server failed to start or listen.'
  );

  process.exitCode = 1;
});

/**
 * Schedule one non-overlapping task.
 *
 * A task cannot overlap itself. Different tasks are independent.
 * Failed tasks are logged without exposing raw errors and will be
 * attempted again on their next interval.
 */
function schedule(
  name,
  interval,
  task,
  immediate = false
) {
  let running = false;

  const run = () => {
    if (
      shuttingDown ||
      running
    ) {
      return;
    }

    running = true;

    const job = Promise.resolve()
      .then(task)
      .catch(() => {
        log(
          `${name} failed; will retry.`
        );
      })
      .finally(() => {
        running = false;
        jobs.delete(job);
      });

    jobs.add(job);
  };

  const timer = setInterval(
    run,
    interval
  );

  timers.add(timer);

  if (immediate) {
    run();
  }
}

/**
 * Receive quote batches from the provider.
 */
function acceptQuotes(batch) {
  if (
    shuttingDown ||
    !batch ||
    typeof batch !== 'object'
  ) {
    return;
  }

  marketCache.mergeQuotes(batch);

  broadcastToClients(
    batch,
    sseClients
  );
}

/**
 * Start HTTP server and background tasks.
 */
server.listen(
  CONFIG.SERVER.PORT,
  CONFIG.SERVER.HOST,
  () => {
    log(
      `Listening on ${CONFIG.SERVER.HOST}:${CONFIG.SERVER.PORT}; ` +
      `catalogue count ${ALL_INSTRUMENTS.length}.`
    );

    /**
     * SSE heartbeat runs independently of provider initialization.
     */
    schedule(
      'SSE heartbeat',
      CONFIG.STREAM.HEARTBEAT_INTERVAL_MS,
      () => {
        if (sseClients.size) {
          broadcastToClients(
            {
              type: 'ping',
              timestamp: Date.now(),
            },
            sseClients
          );
        }
      }
    );

    /**
     * Cache persistence is independent of live provider startup.
     */
    schedule(
      'Snapshot persistence',
      30_000,
      () => marketCache.saveToDisk()
    );

    if (!CONFIG.UPSTOX.ACCESS_TOKEN) {
      log(
        'Live data unavailable: UPSTOX_ACCESS_TOKEN is not configured.'
      );

      return;
    }

    /**
     * Start stream independently of option-master initialization.
     */
    try {
      provider.startFeed(acceptQuotes);
      feedStarted = true;
    } catch {
      log(
        'Stream startup failed; provider initialization retry remains scheduled.'
      );
    }

    /**
     * Retry provider initialization if the first attempt fails.
     */
    let providerInitialized = false;

    schedule(
      'Provider initialization',
      5 * 60_000,
      async () => {
        if (!providerInitialized) {
          await provider.init();
          providerInitialized = true;
        }

        if (
          !feedStarted &&
          !shuttingDown
        ) {
          provider.startFeed(acceptQuotes);
          feedStarted = true;
        }
      },
      true
    );

    /**
     * Periodic spot snapshot.
     *
     * Updated provider calls acceptQuotes itself when the stream
     * handler is attached. Avoid merging that same result twice.
     */
    schedule(
      'Spot snapshot refresh',
      CONFIG.TIMERS.SNAPSHOT_UPDATE_MS,
      async () => {
        const result =
          await provider.fetchSnapshotQuotes();

        if (
          !shuttingDown &&
          !feedStarted &&
          result
        ) {
          marketCache.mergeQuotes(result);
        }
      },
      true
    );

    /**
     * Periodic real ATM/ITM premium refresh.
     */
    schedule(
      'Option premium refresh',
      CONFIG.TIMERS.ATM_OPTIONS_REFRESH_MS,
      async () => {
        const result =
          await provider.refreshAtmOptionPremiums();

        if (
          !shuttingDown &&
          result
        ) {
          marketCache.setAtmPremiums(
            result
          );
        }
      },
      true
    );

    /**
     * Periodic option-chain snapshot build.
     */
    schedule(
      'Option chain refresh',
      CONFIG.TIMERS.MARKET_CHAIN_REFRESH_MS,
      async () => {
        await flowEngine.getMarket();
      },
      true
    );

    log(
      'Daily F&O catalogue download and DATA_HUB synchronization are not configured.'
    );
  }
);

/**
 * Graceful shutdown.
 *
 * Stop scheduling, close stream connections and allow a bounded
 * amount of time for already-running background work.
 */
async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  log(
    `Received ${signal}; shutting down.`
  );

  for (const timer of timers) {
    clearInterval(timer);
  }

  timers.clear();

  try {
    provider.stopFeed();
  } catch {
    log('Provider stop failed.');
  }

  for (const client of sseClients) {
    try {
      client.end();
    } catch {
      // Ignore client close errors during shutdown.
    }
  }

  sseClients.clear();

  const closeServer = new Promise(
    (resolve) => {
      server.close(() => resolve());
    }
  );

  server.closeIdleConnections?.();

  const timeout = new Promise(
    (resolve) => {
      const timer = setTimeout(
        resolve,
        5000
      );

      timer.unref();
    }
  );

  await Promise.race([
    Promise.allSettled([
      ...jobs,
      closeServer,
    ]),
    timeout,
  ]);

  try {
    marketCache.saveToDisk();
  } catch {
    log('Final snapshot save failed.');
  }

  server.closeAllConnections?.();

  process.exitCode = 0;
}

process.once(
  'SIGINT',
  () => {
    void shutdown('SIGINT');
  }
);

process.once(
  'SIGTERM',
  () => {
    void shutdown('SIGTERM');
  }
);