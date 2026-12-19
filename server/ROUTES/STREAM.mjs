/**
 * FILE: server/ROUTES/STREAM.mjs
 * STEP 10/16 — REAL-TIME SSE STREAM ROUTE HANDLER
 *
 * Server-Sent Events for cached spot quotes and live updates.
 *
 * Initial snapshot cache se aata hai. Is module mein uski
 * individual quote freshness guarantee nahi ki jaati.
 *
 * Heartbeats INDEX.mjs se aate hain; ye module apna alag
 * heartbeat timer create nahi karta.
 */

import { CONFIG } from '../CONFIG.mjs';

const SSE_HEADERS = Object.freeze({
  'Content-Type':
    'text/event-stream; charset=utf-8',

  'Cache-Control':
    'no-cache, no-transform',

  Connection:
    'keep-alive',

  'Access-Control-Allow-Origin':
    CONFIG.SERVER.CORS_ORIGIN,

  // Reverse proxy buffering disable karne ka standard header.
  'X-Accel-Buffering':
    'no',
});

const JSON_HEADERS = Object.freeze({
  'Content-Type':
    'application/json; charset=utf-8',

  'Cache-Control':
    'no-store',

  'Access-Control-Allow-Origin':
    CONFIG.SERVER.CORS_ORIGIN,
});

/**
 * res.write() ka false return ye nahi batata ki frame reject hua.
 * Frame Node ke buffer mein accept hua hai, lekin next write se
 * pehle `drain` ka wait karna chahiye.
 */
const waitingForDrain = new WeakSet();

/**
 * Remove and close an unusable or stalled client.
 */
function removeClient(
  client,
  clients
) {
  waitingForDrain.delete(client);
  clients.delete(client);

  if (
    !client.destroyed &&
    !client.writableEnded
  ) {
    if (
      typeof client.destroy === 'function'
    ) {
      client.destroy();
    } else if (
      typeof client.end === 'function'
    ) {
      client.end();
    }
  }
}

/**
 * Write one SSE frame.
 *
 * Agar previous frame ke baad client abhi bhi drain nahi hua,
 * connection close karte hain. Browser EventSource baad mein
 * reconnect kar sakta hai aur fresh cache snapshot le sakta hai.
 */
function writeEvent(
  client,
  message,
  clients
) {
  if (
    client.destroyed ||
    client.writableEnded ||
    waitingForDrain.has(client)
  ) {
    removeClient(client, clients);
    return false;
  }

  try {
    const accepted = client.write(message);

    if (accepted === false) {
      waitingForDrain.add(client);

      client.once('drain', () => {
        waitingForDrain.delete(client);
      });
    }

    return true;
  } catch {
    removeClient(client, clients);
    return false;
  }
}

/**
 * Broadcast one quote batch or control frame.
 *
 * Existing INDEX.mjs quote batches aur ping events isi function
 * se bhejta hai. Payload ek baar serialize hota hai.
 *
 * @param {Object} payload
 * @param {Set<import('node:http').ServerResponse>} sseClients
 */
export function broadcastToClients(
  payload,
  sseClients
) {
  if (
    !(sseClients instanceof Set) ||
    !sseClients.size
  ) {
    return;
  }

  let message;

  try {
    message =
      `data: ${JSON.stringify(payload)}\n\n`;
  } catch (err) {
    console.warn(
      '[Stream] Cannot serialize event:',
      err?.message || err
    );

    return;
  }

  for (const client of sseClients) {
    writeEvent(
      client,
      message,
      sseClients
    );
  }
}

/**
 * Handle GET /api/stream.
 *
 * Existing server router supplies:
 *   quoteCache — current in-memory quote Map
 *   sseClients — shared Set of active responses
 */
export function handleStreamRoute(
  req,
  res,
  {
    quoteCache,
    sseClients,
  } = {}
) {
  /**
   * CORS preflight.
   */
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin':
        CONFIG.SERVER.CORS_ORIGIN,

      'Access-Control-Allow-Methods':
        'GET, OPTIONS',

      'Access-Control-Allow-Headers':
        'Content-Type, Authorization',

      'Access-Control-Max-Age':
        '86400',
    });

    return res.end();
  }

  /**
   * SSE stream GET request par hi open hota hai.
   */
  if (req.method !== 'GET') {
    res.writeHead(405, JSON_HEADERS);

    return res.end(
      JSON.stringify({
        success: false,
        error: 'Method Not Allowed',
      })
    );
  }

  /**
   * Existing server integration Map aur Set provide karta hai.
   * Missing dependencies par fake successful stream na kholen.
   */
  if (
    !(quoteCache instanceof Map) ||
    !(sseClients instanceof Set)
  ) {
    res.writeHead(503, JSON_HEADERS);

    return res.end(
      JSON.stringify({
        success: false,
        error: 'Stream cache unavailable',
      })
    );
  }

  /*
   * Headers commit karne se pehle snapshot serialize karein.
   * Agar snapshot invalid ho toh JSON error return ho sake.
   */
  let initial;

  try {
    initial = quoteCache.size
      ? `data: ${JSON.stringify(
          Object.fromEntries(quoteCache)
        )}\n\n`
      : null;
  } catch {
    res.writeHead(500, JSON_HEADERS);

    return res.end(
      JSON.stringify({
        success: false,
        error:
          'Unable to serialize stream snapshot',
      })
    );
  }

  /**
   * Persistent SSE connection ke socket options.
   */
  req.socket?.setTimeout?.(0);
  req.socket?.setNoDelay?.(true);
  req.socket?.setKeepAlive?.(true);

  res.writeHead(200, SSE_HEADERS);

  /**
   * Close/error/abort par subscriber Set se removal.
   */
  const cleanup = () => {
    waitingForDrain.delete(res);
    sseClients.delete(res);
  };

  res.once('close', cleanup);
  res.once('error', cleanup);
  req.once('aborted', cleanup);

  sseClients.add(res);

  /**
   * Existing frontend-compatible handshake.
   */
  const handshake = {
    type: 'connected',
    timestamp: Date.now(),
  };

  const handshakeSent = writeEvent(
    res,
    `data: ${JSON.stringify(handshake)}\n\n`,
    sseClients
  );

  if (!handshakeSent) {
    return;
  }

  /**
   * Existing frontend-compatible quote snapshot.
   *
   * Snapshot cached values hain; yeh independent proof nahi
   * ki har quote current market tick hai.
   */
  if (initial) {
    writeEvent(
      res,
      initial,
      sseClients
    );
  }
}