// server/ROUTES/AI.mjs
/**
 * ============================================================================
 * FILE: server/ROUTES/AI.mjs
 * /api/ai/* SECURE PROXY ROUTE (GEMINI 3.8 FLASH + FALLBACKS)
 * ============================================================================
 *
 * Single Responsibility:
 *   Keep all LLM API keys strictly on the backend and serve grounded,
 *   zero-hallucination Hinglish/English market reasoning for Stock Pulse:
 *     - GET/HEAD /api/ai/status  → Provider availability (never leaks keys)
 *     - POST     /api/ai/analyze → Compact snapshot analysis (3m TTL cache)
 *     - POST     /api/ai/chat    → Grounded follow-up Q&A (max 6 prior turns)
 *
 *   Model & Fallback Chain:
 *     1. Primary Gemini model: `process.env.GEMINI_MODEL` (default
 *        `gemini-3.8-flash` — latest Flash model on Google AI Studio)
 *     2. Fallback Gemini model: `process.env.GEMINI_FALLBACK_MODEL` (default
 *        `gemini-3.5-flash-lite`)
 *     3. Optional Groq fallback: `process.env.GROQ_API_KEY`
 *        (`process.env.GROQ_MODEL` || `llama-3.3-70b-versatile`)
 *     4. Honest offline mode: returns `provider: 'offline'` + deterministic
 *        grounding flag so the frontend falls back smoothly without crashing.
 *
 * Security & Guardrails:
 *   - Strict 48KB request body limit.
 *   - Per-IP lightweight rate limiter (20 req / 60s).
 *   - 12s upstream abort timeout per provider call.
 *   - System prompt forbids fabricating prices, Entry, SL, Target, or news.
 *
 * Inputs / Exports / In-Memory State:
 *   - Inputs:  env `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`,
 *              `GROQ_API_KEY`, `GROQ_MODEL`.
 *   - Exports: `createAiRoute`, `DEFAULT_GEMINI_MODEL`,
 *              `DEFAULT_GEMINI_FALLBACK_MODEL`, `DEFAULT_GROQ_MODEL`.
 *   - State:   Bounded 3m LRU response cache (max 64 entries) + IP rate map.
 *
 * Connected Modules:
 *   - Used by: `server/INDEX.mjs`.
 * ============================================================================
 */

import { createHash } from 'node:crypto';
import { buildSecurityHeaders } from '../CONFIG.mjs';

export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export const DEFAULT_GEMINI_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

const MAX_BODY_BYTES = 48 * 1024;
const UPSTREAM_TIMEOUT_MS = 12_000;
const RESPONSE_CACHE_TTL_MS = 3 * 60_000;
const RESPONSE_CACHE_MAX = 64;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_PER_WINDOW = 20;
const MAX_CHAT_HISTORY = 6;
const MAX_QUESTION_LEN = 800;

function readEnvStr(name, fallback = '') {
  const raw = process.env[name];
  return typeof raw === 'string' && raw.trim().length > 0 ? raw.trim() : fallback;
}

function getAiConfig() {
  return {
    geminiApiKey: readEnvStr('GEMINI_API_KEY') || readEnvStr('GOOGLE_AI_API_KEY'),
    geminiModel: readEnvStr('GEMINI_MODEL', DEFAULT_GEMINI_MODEL),
    geminiFallbackModel: readEnvStr(
      'GEMINI_FALLBACK_MODEL',
      DEFAULT_GEMINI_FALLBACK_MODEL,
    ),
    groqApiKey: readEnvStr('GROQ_API_KEY'),
    groqModel: readEnvStr('GROQ_MODEL', DEFAULT_GROQ_MODEL),
  };
}

function writeAiJson(req, res, statusCode, payload, extraHeaders = undefined) {
  const body = JSON.stringify(payload);
  const headers = buildSecurityHeaders(req, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...(extraHeaders || {}),
  });
  res.writeHead(statusCode, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function clientIpKey(req) {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let total = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    let aborted = false;

    req.on('data', (chunk) => {
      if (aborted) return;
      total += chunk.length;
      if (total > maxBytes) {
        aborted = true;
        reject(Object.assign(new Error('Request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (aborted) return;
      try {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        if (!text) {
          resolve({});
          return;
        }
        resolve(JSON.parse(text));
      } catch {
        reject(Object.assign(new Error('Invalid JSON payload'), { statusCode: 400 }));
      }
    });

    req.on('error', (err) => {
      if (aborted) return;
      reject(err);
    });
  });
}

function buildSystemInstruction(language) {
  const langLine =
    language === 'english'
      ? 'Respond concisely in clear, direct English.'
      : 'Respond concisely in natural Hinglish (simple Hindi written in English letters + crisp trading terms).';

  return [
    'You are Stock Pulse AI Copilot for Indian NSE/BSE Spot & F&O traders.',
    langLine,
    'STRICT GROUNDING RULES:',
    '- Use ONLY numbers, levels, SMC zones, MTF states, OI walls, and news headlines present in the provided JSON snapshot.',
    '- NEVER invent prices, Entry, Stop Loss, Target, IV, delta, win-rate, or fake news.',
    '- If a field is null or missing, explicitly state it is unavailable.',
    '- Keep responses tight, scannable, mobile-friendly (short bullets, max ~180 words unless asked for detail).',
    '- Highlight conflicts honestly (e.g., bullish chart structure vs bearish news or mixed higher-TF MTF bias).',
    '- Never promise guaranteed profits; add a brief risk-discipline line when relevant.',
  ].join('\n');
}

function compactSnapshotText(context) {
  try {
    const raw = JSON.stringify(context ?? {}, null, 0);
    return raw.length > 16_000 ? `${raw.slice(0, 16_000)}...` : raw;
  } catch {
    return '{}';
  }
}

async function callGeminiModel({ apiKey, model, systemText, contents }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: controller.signal,
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemText }] },
        contents,
        generationConfig: {
          temperature: 0.25,
          maxOutputTokens: 700,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`Gemini ${model} HTTP ${res.status}: ${errText.slice(0, 200)}`);
      err.statusCode = res.status;
      throw err;
    }

    const data = await res.json();
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts)
      ? parts
          .map((p) => (typeof p?.text === 'string' ? p.text : ''))
          .join('')
          .trim()
      : '';

    if (!text) {
      throw new Error(`Gemini ${model} returned empty output`);
    }

    return {
      text,
      provider: 'gemini',
      model,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callGroqModel({ apiKey, model, systemText, messages }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);

  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.25,
        max_tokens: 700,
        messages: [{ role: 'system', content: systemText }, ...messages],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`Groq ${model} HTTP ${res.status}: ${errText.slice(0, 200)}`);
      err.statusCode = res.status;
      throw err;
    }

    const data = await res.json();
    const text = String(data?.choices?.[0]?.message?.content ?? '').trim();
    if (!text) {
      throw new Error(`Groq ${model} returned empty output`);
    }

    return {
      text,
      provider: 'groq',
      model,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function generateWithFallback({ systemText, userText, history = [] }) {
  const cfg = getAiConfig();
  /** @type {string[]} */
  const errors = [];

  const geminiContents = [
    ...history.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.text ?? '').slice(0, 1_500) }],
    })),
    { role: 'user', parts: [{ text: userText }] },
  ];

  if (cfg.geminiApiKey) {
    const models = [cfg.geminiModel];
    if (cfg.geminiFallbackModel && cfg.geminiFallbackModel !== cfg.geminiModel) {
      models.push(cfg.geminiFallbackModel);
    }

    for (const model of models) {
      try {
        return await callGeminiModel({
          apiKey: cfg.geminiApiKey,
          model,
          systemText,
          contents: geminiContents,
        });
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  if (cfg.groqApiKey) {
    try {
      const groqMessages = [
        ...history.map((m) => ({
          role: m.role === 'assistant' ? 'assistant' : 'user',
          content: String(m.text ?? '').slice(0, 1_500),
        })),
        { role: 'user', content: userText },
      ];
      return await callGroqModel({
        apiKey: cfg.groqApiKey,
        model: cfg.groqModel,
        systemText,
        messages: groqMessages,
      });
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  return {
    text: null,
    provider: 'offline',
    model: 'deterministic-local',
    errors,
  };
}

/**
 * Factory creating the `/api/ai/*` route handler matching `server/INDEX.mjs`.
 */
export function createAiRoute(deps = {}) {
  const isShuttingDown =
    typeof deps.isShuttingDown === 'function' ? deps.isShuttingDown : () => false;

  /** @type {Map<string, { at: number, value: object }>} */
  const cache = new Map();
  /** @type {Map<string, { windowStart: number, count: number }>} */
  const rateBuckets = new Map();

  function checkRateLimit(req) {
    const now = Date.now();
    const key = clientIpKey(req);
    const bucket = rateBuckets.get(key);
    if (!bucket || now - bucket.windowStart >= RATE_WINDOW_MS) {
      rateBuckets.set(key, { windowStart: now, count: 1 });
      if (rateBuckets.size > 500) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey) rateBuckets.delete(oldestKey);
      }
      return true;
    }
    if (bucket.count >= RATE_MAX_PER_WINDOW) {
      return false;
    }
    bucket.count += 1;
    return true;
  }

  function cacheGet(key) {
    const entry = cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.at > RESPONSE_CACHE_TTL_MS) {
      cache.delete(key);
      return null;
    }
    return entry.value;
  }

  function cacheSet(key, value) {
    if (cache.size >= RESPONSE_CACHE_MAX) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }
    cache.set(key, { at: Date.now(), value });
  }

  async function handleAi(req, res, url) {
    if (isShuttingDown()) {
      writeAiJson(req, res, 503, {
        ok: false,
        code: 'SERVICE_UNAVAILABLE',
        error: 'Server is shutting down.',
      });
      return;
    }

    const pathname = (url.pathname || '').replace(/\/+$/, '') || '/';

    if (pathname === '/api/ai/status') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        writeAiJson(
          req,
          res,
          405,
          { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
          { Allow: 'GET, HEAD' },
        );
        return;
      }
      const cfg = getAiConfig();
      writeAiJson(req, res, 200, {
        ok: true,
        geminiConfigured: Boolean(cfg.geminiApiKey),
        groqConfigured: Boolean(cfg.groqApiKey),
        primaryModel: cfg.geminiModel,
        fallbackModel: cfg.geminiFallbackModel,
        groqModel: cfg.groqModel,
        activeProvider: cfg.geminiApiKey
          ? 'gemini'
          : cfg.groqApiKey
            ? 'groq'
            : 'offline',
        cacheEntries: cache.size,
      });
      return;
    }

    if (pathname !== '/api/ai/analyze' && pathname !== '/api/ai/chat') {
      writeAiJson(req, res, 404, {
        ok: false,
        code: 'NOT_FOUND',
        error: `AI route not found: ${pathname}`,
      });
      return;
    }

    if (req.method !== 'POST') {
      writeAiJson(
        req,
        res,
        405,
        { ok: false, code: 'METHOD_NOT_ALLOWED', error: 'Method not allowed' },
        { Allow: 'POST' },
      );
      return;
    }

    if (!checkRateLimit(req)) {
      writeAiJson(
        req,
        res,
        429,
        {
          ok: false,
          code: 'RATE_LIMITED',
          error: 'Too many AI requests. Wait a minute or use offline quant summary.',
        },
        { 'Retry-After': '60' },
      );
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      const code = err?.statusCode === 413 ? 413 : 400;
      writeAiJson(req, res, code, {
        ok: false,
        code: code === 413 ? 'PAYLOAD_TOO_LARGE' : 'INVALID_JSON',
        error: err instanceof Error ? err.message : 'Invalid request body.',
      });
      return;
    }

    const language = body?.language === 'english' ? 'english' : 'hinglish';
    const snapshotText = compactSnapshotText(body?.context);
    const systemText = buildSystemInstruction(language);

    if (pathname === '/api/ai/analyze') {
      const mode = typeof body?.mode === 'string' ? body.mode.slice(0, 32) : 'chart';
      const cacheKey = createHash('sha256')
        .update(`${language}:${mode}:${snapshotText}`)
        .digest('hex')
        .slice(0, 24);

      const cached = cacheGet(cacheKey);
      if (cached) {
        writeAiJson(req, res, 200, { ...cached, cached: true });
        return;
      }

      const userText = [
        `Mode: ${mode}`,
        'Analyze ONLY the verified Stock Pulse JSON snapshot below.',
        'Return 4 short sections with crisp bullets:',
        '1. Overall Bias (Bullish / Bearish / Neutral + why)',
        '2. Key Levels & Structure (SMC/MTF/OI walls from JSON only)',
        '3. News vs Chart Match (conflict or confirmation)',
        '4. Action & Risk Note (clear caution if data is missing or mixed)',
        `SNAPSHOT_JSON:\n${snapshotText}`,
      ].join('\n\n');

      const out = await generateWithFallback({ systemText, userText });
      const payload = {
        ok: true,
        provider: out.provider,
        model: out.model,
        text: out.text,
        cached: false,
        generatedAt: Date.now(),
        fallbackUsed: out.provider === 'offline',
        reason:
          out.provider === 'offline'
            ? out.errors?.length
              ? out.errors[0]
              : 'No GEMINI_API_KEY or GROQ_API_KEY configured on backend.'
            : null,
      };
      if (out.text) {
        cacheSet(cacheKey, payload);
      }
      writeAiJson(req, res, 200, payload);
      return;
    }

    // POST /api/ai/chat
    const question =
      typeof body?.question === 'string'
        ? body.question.trim().slice(0, MAX_QUESTION_LEN)
        : '';
    if (!question) {
      writeAiJson(req, res, 400, {
        ok: false,
        code: 'MISSING_QUESTION',
        error: 'Field "question" is required.',
      });
      return;
    }

    const rawHistory = Array.isArray(body?.history) ? body.history : [];
    const history = rawHistory
      .filter(
        (m) =>
          m &&
          (m.role === 'user' || m.role === 'assistant') &&
          typeof m.text === 'string' &&
          m.text.trim().length > 0,
      )
      .slice(-MAX_CHAT_HISTORY);

    const userText = [
      `ACTIVE_CONTEXT_JSON:\n${snapshotText}`,
      `USER_QUESTION:\n${question}`,
    ].join('\n\n');

    const out = await generateWithFallback({ systemText, userText, history });
    writeAiJson(req, res, 200, {
      ok: true,
      provider: out.provider,
      model: out.model,
      text: out.text,
      cached: false,
      generatedAt: Date.now(),
      fallbackUsed: out.provider === 'offline',
      reason:
        out.provider === 'offline'
          ? out.errors?.length
            ? out.errors[0]
            : 'No GEMINI_API_KEY or GROQ_API_KEY configured on backend.'
          : null,
    });
  }

  return {
    handleAi,
    clearCache: () => cache.clear(),
  };
}
