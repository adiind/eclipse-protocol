// ECLIPSE PROTOCOL — HTTP server (contract section 6).
//
//   GET  /api/meta
//   POST /api/match            { config }  -> { matchId }
//   GET  /api/match/:id/events             text/event-stream (replays everything so far, then live)
//   POST /api/match/:id/ack    { round }   -> {}
//   POST /api/match/:id/stop               -> {}
//   POST /api/tts              { text }    -> audio/wav (announcer voice for the briefing, cached on disk)
//   everything else                        static files (tools/static.mjs)
//
// Listens on loopback by default. Hosted mode requires an HTTPS origin and a password.
// Provider keys stay in the server environment.

import http from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { serveStatic } from '../tools/static.mjs';
import { MODELS, DEFAULT_CONFIG } from '../shared/data.js';
import { toolSummaries } from './tools.js';
import { normalizeConfig, hasApiKey, ConfigError } from './config.js';
import { MatchRunner, loadEngine } from './match.js';
import { speak, hasVoiceKey, VOICE } from './tts.js';

const LOCAL_HOST = '127.0.0.1';
const KEEP_FINISHED_MS = 10 * 60_000;     // a finished match stays replayable this long
const MAX_LIVE_MATCHES = 6;
const MAX_BODY = 64 * 1024;
const HEARTBEAT_MS = 15_000;
const UNWATCHED_STOP_MS = 20_000;

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
  res.end(text);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Request body is too large.'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try { resolve(JSON.parse(text)); } catch { reject(Object.assign(new Error('The request body is not valid JSON.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

/**
 * Build the server without listening (tests use this with their own engine and port).
 * @param {object} [opts]
 * @param {object} [opts.engine]   engine functions; default: the real engine, loaded on first use
 * @param {object} [opts.client]   Anthropic client override
 * @param {object} [opts.timing]   MatchRunner timing overrides
 * @param {()=>boolean} [opts.hasKey]
 */
export function createServer(opts = {}) {
  const { publicOrigin, publicPassword } = opts;
  let publicUrl;
  let passwordDigest;
  const digest = (value) => createHash('sha256').update(value).digest();
  if (publicOrigin !== undefined) {
    publicUrl = URL.parse(publicOrigin);
    if (publicUrl?.protocol !== 'https:' || publicUrl.origin !== publicOrigin) {
      throw new Error('PUBLIC_ORIGIN must be a canonical HTTPS origin with no trailing slash.');
    }
    if (!publicPassword?.trim()) {
      throw new Error('GAME_PASSWORD is required when PUBLIC_ORIGIN is configured.');
    }
    passwordDigest = digest('Basic ' + Buffer.from('eclipse:' + publicPassword).toString('base64'));
  }
  const matches = new Map();
  const hasKey = opts.hasKey || (() => hasApiKey());
  let enginePromise = opts.engine ? Promise.resolve(opts.engine) : null;
  const getEngine = () => (enginePromise ||= loadEngine().catch((err) => { enginePromise = null; throw err; }));

  function sweep() {
    const cutoff = Date.now() - KEEP_FINISHED_MS;
    for (const [id, m] of matches) if (m.finished && m.finishedAt < cutoff) matches.delete(id);
  }
  const sweeper = setInterval(sweep, 60_000);
  sweeper.unref();
  // A match nobody is watching (tab closed, page reloaded) is stopped after 20 s, so it cannot keep spending on model calls
  // or hold one of the live-match slots.
  const orphanCheck = setInterval(() => {
    const now = Date.now();
    for (const m of matches.values()) {
      if (!m.finished && !m.stopped && !(m.watchers > 0) && now - (m.lastWatchedAt || m.startedAt) > UNWATCHED_STOP_MS) m.stop();
    }
  }, 5_000);
  orphanCheck.unref();

  /** Block other websites from starting paid matches. */
  function sameOrigin(req) {
    const host = String(req.headers.host || '');
    const origin = req.headers.origin;
    if (publicUrl) return host === publicUrl.host && (!origin || origin === publicUrl.origin);
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return false;
    if (!origin) return true;
    try { return new URL(origin).host === host; } catch { return false; }
  }

  async function handle(req, res) {
    if (publicUrl) {
      if (req.headers.host !== publicUrl.host) return json(res, 403, { error: 'Unexpected host.' });
      if (!timingSafeEqual(passwordDigest, digest(req.headers.authorization || ''))) {
        res.setHeader('WWW-Authenticate', 'Basic realm="Eclipse Protocol", charset="UTF-8"');
        return json(res, 401, { error: 'Sign in to play Eclipse Protocol.' });
      }
    }
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;
    if (!path.startsWith('/api/')) {
      if (serveStatic(req, res)) return;
      return json(res, 404, { error: `Nothing at ${path}.` });
    }
    if (!sameOrigin(req)) return json(res, 403, { error: 'This API only answers requests from its own page.' });

    if (req.method === 'GET' && path === '/api/meta') {
      const key = hasKey();
      return json(res, 200, {
        hasKey: key,
        voice: hasVoiceKey() ? { provider: 'Gemini', name: VOICE } : null,
        models: MODELS.map((m) => ({ ...m, available: m.kind === 'bot' || key })),
        defaults: DEFAULT_CONFIG,
        tools: toolSummaries({ fog: true, comms: true, memory: true }, null),   // the full toolbelt; a match offers the subset its config enables
      });
    }

    if (req.method === 'POST' && path === '/api/tts') {
      const body = await readJson(req);
      try {
        const { wav, cached } = await speak(body.text);
        res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': wav.length, 'Cache-Control': 'no-store', 'X-Voice-Cache': cached ? 'hit' : 'miss' });
        return res.end(wav);
      } catch (err) { return json(res, err.status || 502, { error: String(err.message || err).slice(0, 240) }); }
    }

    if (req.method === 'POST' && path === '/api/match') {
      const body = await readJson(req);
      const config = normalizeConfig(body.config ?? body, { hasKey: hasKey() });
      sweep();
      const live = [...matches.values()].filter((m) => !m.finished).length;
      if (live >= MAX_LIVE_MATCHES) return json(res, 429, { error: `${live} matches are already running. Stop one first.` });
      let engine;
      try { engine = await getEngine(); } catch (err) {
        return json(res, 503, { error: `The game engine could not be loaded: ${String(err?.message || err).slice(0, 200)}` });
      }
      const runner = new MatchRunner(config, { engine, client: opts.client, timing: opts.timing });
      matches.set(runner.id, runner);
      runner.start();
      return json(res, 200, { matchId: runner.id });
    }

    const m = /^\/api\/match\/([A-Za-z0-9_-]+)\/(events|ack|stop)$/.exec(path);
    if (m) {
      const runner = matches.get(m[1]);
      if (!runner) return json(res, 404, { error: `No match with id "${m[1]}" (finished matches are dropped after ${KEEP_FINISHED_MS / 60_000} minutes).` });
      const action = m[2];

      if (action === 'events' && req.method === 'GET') {
        // EventSource reconnects send Last-Event-ID: then only newer messages are replayed. A fresh connection gets everything.
        const after = Number(req.headers['last-event-id'] ?? url.searchParams.get('after') ?? 0) || 0;
        const closeAtEnd = url.searchParams.get('close') === '1';      // for curl: end the response after match_end
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
        });
        res.write('retry: 2000\n\n');
        let unsubscribe = () => {};
        const beat = setInterval(() => res.write(': keep-alive\n\n'), HEARTBEAT_MS);
        let open = true; runner.watchers = (runner.watchers || 0) + 1;
        const close = () => { if (!open) return; open = false; runner.watchers--; runner.lastWatchedAt = Date.now(); clearInterval(beat); unsubscribe(); };
        unsubscribe = runner.subscribe((entry) => {
          res.write(`id: ${entry.seq}\nevent: ${entry.event}\ndata: ${JSON.stringify(entry.data)}\n\n`);
          if (closeAtEnd && entry.event === 'match_end') setImmediate(() => { close(); res.end(); });
        }, after);
        req.on('close', close);
        return undefined;
      }
      if (action === 'ack' && req.method === 'POST') {
        const body = await readJson(req);
        const round = Number(body.round);
        if (!Number.isFinite(round)) return json(res, 400, { error: 'ack needs a body like {"round": 3}.' });
        runner.ack(round);
        return json(res, 200, {});
      }
      if (action === 'stop' && req.method === 'POST') {
        runner.stop();
        return json(res, 200, {});
      }
    }
    return json(res, 404, { error: `No API endpoint ${req.method} ${path}.` });
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) { res.end(); return; }
      const status = err instanceof ConfigError ? 400 : err?.status || 500;
      json(res, status, { error: status === 500 ? 'Server error.' : err.message });
      if (status === 500) console.error('[server]', err?.stack || err);
    });
  });
  server.on('close', () => { clearInterval(sweeper); clearInterval(orphanCheck); for (const m of matches.values()) m.stop(); });
  return { server, matches };
}

// ---------------------------------------------------------------------------------- npm start
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT) || 4599;
  const publicOrigin = process.env.PUBLIC_ORIGIN;
  const host = process.env.BIND_HOST || LOCAL_HOST;
  if (host !== LOCAL_HOST && !publicOrigin) {
    throw new Error('PUBLIC_ORIGIN is required when BIND_HOST is set to a non-loopback address.');
  }
  const { server } = createServer({ publicOrigin, publicPassword: process.env.GAME_PASSWORD });
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the server running already?` : err.message);
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`Eclipse Protocol server: http://${host}:${port}/  (API key: ${hasApiKey() ? 'found, Claude models available' : 'missing, bots only'})`);
    // Fail early and readably if the engine is not there yet; bots and models both need it.
    loadEngine().then(() => console.log('Engine loaded.'), (err) => console.error(`Engine NOT loaded (${String(err?.message || err).slice(0, 160)}). POST /api/match will answer 503 until it is.`));
  });
  // Never die on a stray error: one broken request, stream or model call must not take a running match down with it.
  const scrubKeys = (t) => [process.env.ANTHROPIC_API_KEY, process.env.GEMINI_API_KEY].filter(Boolean).reduce((x, k) => x.split(k).join('[key]'), String(t));
  process.on('uncaughtException', (err) => console.error('[server] survived an error:', scrubKeys(err?.stack || err).slice(0, 600)));
  process.on('unhandledRejection', (err) => console.error('[server] survived a rejected promise:', scrubKeys(err?.stack || err).slice(0, 600)));
  const shutdown = () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 500).unref(); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
