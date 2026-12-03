// Announcer voice for the pre-match briefing, made with Google's Gemini text-to-speech models.
//
//   speak(text) -> Buffer (a WAV file). Every clip is cached on disk by a hash of voice + style + text, so a sentence is
//   only ever generated once. The key is read from GEMINI_API_KEY in the environment, sent in a header (never in a URL),
//   and never logged or returned. What leaves this machine: the briefing sentence itself (game rules, model and arena
//   names). Nothing about the viewer.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const CACHE_DIR = nodePath.join(nodePath.dirname(fileURLToPath(import.meta.url)), '..', '.cache', 'tts');
const TTS_MODELS = (process.env.ECLIPSE_TTS_MODELS || 'gemini-3.8-flash-lite-tts,gemini-3.8-flash-tts,gemini-2.5-flash-preview-tts').split(',').map((s) => s.trim()).filter(Boolean);
export const VOICE = process.env.ECLIPSE_TTS_VOICE || 'Fenrir';
// No style instruction is added to the text: tested 2026-12-02, the model reads a "Read this aloud as ..." prefix out loud.
const STYLE = '';
export const MAX_TEXT = 700;
const MAX_PARALLEL = 3;
const TIMEOUT_MS = 40_000;

export const hasVoiceKey = () => !!process.env.GEMINI_API_KEY;

export class VoiceError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

const scrub = (s) => { const k = process.env.GEMINI_API_KEY; const t = String(s ?? ''); return (k ? t.split(k).join('[key]') : t).slice(0, 240); };
const keyFor = (text) => createHash('sha256').update(`${VOICE}\n${STYLE}\n${text}`).digest('hex').slice(0, 32);

/** Raw 16-bit mono PCM -> a WAV file the browser can play. */
export function wavFromPcm(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// ---- a small queue so a burst of sentences does not open a dozen connections at once
let running = 0; const waiting = [];
async function slot(fn) {
  if (running >= MAX_PARALLEL) await new Promise((r) => waiting.push(r));
  running++;
  try { return await fn(); } finally { running--; waiting.shift()?.(); }
}

async function generate(text, model) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', signal: ctl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        contents: [{ parts: [{ text: STYLE + text }] }],
        generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } } },
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new VoiceError(`${model}: ${res.status} ${scrub(data?.error?.message)}`, res.status);
    const part = data?.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
    if (!part) throw new VoiceError(`${model}: the reply had no audio (${scrub(data?.candidates?.[0]?.finishReason || 'empty')})`, 502);
    const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType || '')?.[1]) || 24000;
    return wavFromPcm(Buffer.from(part.inlineData.data, 'base64'), rate);
  } catch (err) {
    if (err instanceof VoiceError) throw err;
    throw new VoiceError(`${model}: ${err?.name === 'AbortError' ? 'timed out' : scrub(err?.message)}`, 504);
  } finally { clearTimeout(timer); }
}

const inFlight = new Map();
let blockedUntil = 0;       // after a quota error from every model, stop asking for a minute

/** @returns {Promise<{wav: Buffer, cached: boolean, model?: string}>} */
export async function speak(rawText) {
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim();
  if (!text) throw new VoiceError('Nothing to say.', 400);
  if (text.length > MAX_TEXT) throw new VoiceError(`Text is longer than ${MAX_TEXT} characters.`, 413);
  const id = keyFor(text);
  const file = nodePath.join(CACHE_DIR, `${id}.wav`);
  try { return { wav: await readFile(file), cached: true }; } catch { /* not cached yet */ }
  if (!hasVoiceKey()) throw new VoiceError('No GEMINI_API_KEY on the server, so the announcer voice is off.', 503);
  if (Date.now() < blockedUntil) throw new VoiceError('The voice service is over its free limit right now.', 429);
  if (inFlight.has(id)) return inFlight.get(id);
  const job = slot(async () => {
    let last;
    for (const model of TTS_MODELS) {
      try {
        const wav = await generate(text, model);
        await mkdir(CACHE_DIR, { recursive: true });
        await writeFile(`${file}.tmp`, wav); await rename(`${file}.tmp`, file);
        return { wav, cached: false, model };
      } catch (err) { last = err; if (![429, 404, 500, 502, 503, 504].includes(err.status)) break; }
    }
    if (last?.status === 429) blockedUntil = Date.now() + 60_000;
    throw last;
  }).finally(() => inFlight.delete(id));
  inFlight.set(id, job);
  return job;
}
