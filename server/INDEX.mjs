// server/INDEX.mjs

import http from 'node:http';

import {
  CONFIG,
  validateConfig,
} from './CONFIG.mjs';

import {
  ALL_INSTRUMENTS,
  getInstrument,
  getInstrumentCatalogueStatus,
} from './INSTRUMENTS_DATA.mjs';

import { createProvider } from './PROVIDERS/INDEX.mjs';
import { createFlowEngine } from './FLOW_ENGINE.mjs';

import {
  createMarketCache,
  normalizeQuote,
} from './MARKET_FILE.mjs';

import { handleStatusRoute } from './ROUTES/STATUS.mjs';
import { handleQuotesRoute } from './ROUTES/QUOTES.mjs';

import {
  handleStreamRoute,
  broadcastToClients,
} from './ROUTES/STREAM.mjs';

import { handleOptionsAtmRoute } from './ROUTES/OPTIONS_ATM.mjs';
import { handleMarketRoute } from './ROUTES/MARKET.mjs';
import { handleCandlesRoute } from './ROUTES/CANDLES.mjs';
import { handleInstrumentsRoute } from './ROUTES/INSTRUMENTS.mjs';
import { handleNewsRoute } from './ROUTES/NEWS.mjs';

const log = (...args) => {
  console.log(
    new Date().toISOString(),
    '[Server]',
    ...args
  );
};

validateConfig();

const marketCache = createMarketCache({
  dataDir: CONFIG.PATHS.CACHE_DIR,
});

// Start with the current bootstrap catalogue before restoring cache.
marketCache.setUniverse(ALL_INSTRUMENTS);
marketCache.loadFromDisk();

const provider = createProvider(ALL_INSTRUMENTS);

const flowEngine = createFlowEngine({
  getQuoteCache: () => marketCache.getQuotesMap(),
});

const sseClients = new Set();

let shuttingDown = false;
let feedStarted = false;

const timers = new Set();
const jobs = new Set();

const HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store, no-cache, must-revalidate',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Access-Control-Allow-Origin': CONFIG.SERVER.CORS_ORIGIN,
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
});

function sendJson(req, res, code, payload) {
  res.writeHead(code, HEADERS);

  return res.end(
    req.method === 'HEAD'
      ? undefined
      : JSON.stringify(payload)
  );
}

const server = http.createServer(async (req, res) => {
  try {
    if (shuttingDown) {
      return sendJson(req, res, 503, {
        success: false,
        error: 'Server is shutting down',
      });
    }

    let url;
    let pathname;

    try {
      url = new URL(req.url, 'http://localhost');
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return sendJson(req, res, 400, {
        success: false,
        error: 'Malformed URL',
      });
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...HEADERS,
        'Access-Control-Max-Age': '86400',
      });

      return res.end();
    }

    if (
      pathname === '/api/status' ||
      pathname === '/api/health'
    ) {
      return await handleStatusRoute(req, res, {
        provider,
        universe: ALL_INSTRUMENTS,
        quoteCache: marketCache.getQuotesMap(),
        sseClients,
      });
    }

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
          quoteCache: marketCache.getQuotesMap(),
        }
      );
    }

    if (pathname === '/api/stream') {
      return await handleStreamRoute(req, res, {
        quoteCache: marketCache.getQuotesMap(),
        sseClients,
      });
    }

    if (pathname === '/api/options/atm') {
      return await handleOptionsAtmRoute(req, res, {
        provider,
        marketCache,
      });
    }

    if (pathname === '/api/market') {
      return await handleMarketRoute(req, res, {
        flowEngine,
      });
    }

    if (
      pathname === '/api/candles/history' ||
      pathname === '/api/candles/intraday'
    ) {
      return await handleCandlesRoute(
        req,
        res,
        url,
        pathname,
        {
          provider,
        }
      );
    }

    if (pathname === '/api/instruments') {
      return await handleInstrumentsRoute(req, res);
    }

    if (pathname === '/api/news') {
      return await handleNewsRoute(req, res, url);
    }

    if (pathname === '/' || pathname === '/api') {
      if (
        req.method !== 'GET' &&
        req.method !== 'HEAD'
      ) {
        return sendJson(req, res, 405, {
          success: false,
          error: 'Method Not Allowed',
        });
      }

      return sendJson(req, res, 200, {
        name: 'Stock Pulse Backend Server',
        status: 'online',
        provider: CONFIG.PROVIDER.ID,
        mode: 'Spot + Option Chain',
        universeCount: ALL_INSTRUMENTS.length,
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
      });
    }

    return sendJson(req, res, 404, {
      success: false,
      error: 'Route Not Found',
    });
  } catch {
    log('Request handling failed.');

    if (!res.headersSent) {
      return sendJson(req, res, 500, {
        success: false,
        error: 'Internal Server Error',
      });
    }

    res.destroy();
  }
});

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
 * One invocation of the same task runs at a time.
 * Different scheduled tasks can run independently.
 */
function schedule(name, interval, task, immediate = false) {
  let running = false;

  const run = () => {
    if (shuttingDown || running) {
      return;
    }

    running = true;

    const job = Promise.resolve()
      .then(task)
      .catch(() => {
        log(`${name} failed; will retry.`);
      })
      .finally(() => {
        running = false;
        jobs.delete(job);
      });

    jobs.add(job);
  };

  const timer = setInterval(run, interval);
  timers.add(timer);

  if (immediate) {
    run();
  }
}

/**
 * Accept and publish only quote records that belong to the
 * current catalogue and can be normalized by MARKET_FILE.
 */
function acceptQuotes(batch) {
  if (
    shuttingDown ||
    !batch ||
    typeof batch !== 'object'
  ) {
    return;
  }

  const current = marketCache.getQuotesMap();
  const accepted = Object.create(null);

  for (const [key, raw] of Object.entries(batch)) {
    const instrument = getInstrument(key);

    if (!instrument) {
      continue;
    }

    const normalized = normalizeQuote(
      instrument.symbol,
      raw,
      current.get(instrument.symbol)
    );

    if (normalized) {
      accepted[instrument.symbol] = normalized;
    }
  }

  if (!Object.keys(accepted).length) {
    return;
  }

  marketCache.mergeQuotes(accepted);
  broadcastToClients(accepted, sseClients);
}

server.listen(
  CONFIG.SERVER.PORT,
  CONFIG.SERVER.HOST,
  () => {
    log(
      `Listening on ${CONFIG.SERVER.HOST}:${CONFIG.SERVER.PORT}; ` +
      `catalogue count ${ALL_INSTRUMENTS.length}.`
    );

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

    try {
      provider.startFeed(acceptQuotes);
      feedStarted = true;
    } catch {
      log(
        'Stream startup failed; provider initialization retry remains scheduled.'
      );
    }

    let providerInitialized = false;

    schedule(
      'Provider initialization',
      5 * 60_000,
      async () => {
        if (!providerInitialized) {
          await provider.init();
          providerInitialized = true;
        }

        if (!feedStarted && !shuttingDown) {
          provider.startFeed(acceptQuotes);
          feedStarted = true;
        }
      },
      true
    );

    schedule(
      'Spot snapshot refresh',
      CONFIG.TIMERS.SNAPSHOT_UPDATE_MS,
      async () => {
        const revision =
          getInstrumentCatalogueStatus().revision;

        const result = await provider.fetchSnapshotQuotes();

        if (
          !shuttingDown &&
          revision ===
            getInstrumentCatalogueStatus().revision &&
          !feedStarted &&
          result
        ) {
          marketCache.mergeQuotes(result);
        }
      },
      true
    );

    schedule(
      'Option premium refresh',
      CONFIG.TIMERS.ATM_OPTIONS_REFRESH_MS,
      async () => {
        const revision =
          getInstrumentCatalogueStatus().revision;

        const result =
          await provider.refreshAtmOptionPremiums();

        if (
          !shuttingDown &&
          revision ===
            getInstrumentCatalogueStatus().revision &&
          result
        ) {
          marketCache.setAtmPremiums(result);
        }
      },
      true
    );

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

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  log(`Received ${signal}; shutting down.`);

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

  const closeServer = new Promise((resolve) => {
    server.close(() => resolve());
  });

  server.closeIdleConnections?.();

  const timeout = new Promise((resolve) => {
    const timer = setTimeout(resolve, 5000);
    timer.unref();
  });

  await Promise.race([
    Promise.allSettled([...jobs, closeServer]),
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

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});

process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});