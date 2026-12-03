// Spoken briefing before a match: an announcer explains the game in a few short steps while big captions show the same
// words and the camera points at what is being described.
// Voice: clips from the server's Gemini text-to-speech route (/api/tts, cached on disk). Any sentence whose clip is
// missing or late is spoken by the browser's built-in voice instead, so the briefing never waits on the network.
import { briefingSteps } from '/shared/briefing-text.js';
export { briefingSteps };

const KEY = 'eclipse-protocol.briefing.off';
export const briefingEnabled = () => { try { return localStorage.getItem(KEY) !== '1'; } catch { return true; } };
export const setBriefingEnabled = (on) => { try { on ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, '1'); } catch { /* ignore */ } };

// ---- announcer clips: sentence -> Promise<object URL | null>
const clips = new Map();
let voiceOff = false;                                   // the server said it has no voice key: stop asking
function clip(text) {
  if (voiceOff) return Promise.resolve(null);
  if (!clips.has(text)) {
    clips.set(text, fetch('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) })
      .then(async (res) => {
        if (res.status === 503) voiceOff = true;
        if (!res.ok) { clips.delete(text); return null; }
        return URL.createObjectURL(await res.blob());
      })
      .catch(() => { clips.delete(text); return null; }));
  }
  return clips.get(text);
}
/** Start making the clips for this config now, so they are ready when Start is pressed. Safe to call often. */
export function prefetchBriefing(cfg) { try { for (const st of briefingSteps(cfg)) for (const part of st.parts) clip(part); } catch { /* ignore */ } }
const within = (promise, ms) => Promise.race([promise, new Promise((r) => setTimeout(() => r(null), ms))]);

function pickVoice() {
  const voices = window.speechSynthesis?.getVoices?.() || [];
  const want = ['Samantha', 'Daniel', 'Google UK English Male', 'Google US English', 'Alex', 'Karen'];
  for (const name of want) { const v = voices.find((x) => x.name === name); if (v) return v; }
  return voices.find((v) => v.lang?.startsWith('en')) || null;
}

/**
 * Play the briefing. Resolves when it has finished or the viewer skipped it.
 * @param cfg  match config
 * @param ctx  { rig, world, muted?: boolean }
 */
export function runBriefing(cfg, { rig, world, muted = false } = {}) {
  const steps = briefingSteps(cfg);
  const synth = window.speechSynthesis;
  const canSpeak = !!synth && typeof SpeechSynthesisUtterance === 'function' && !muted;
  if (!muted) prefetchBriefing(cfg);

  const el = document.createElement('div');
  el.id = 'briefing';
  el.innerHTML = `
    <style>
      #briefing { position: fixed; inset: 0; z-index: 40; display: flex; align-items: flex-end; justify-content: center; pointer-events: none;
        background: linear-gradient(to top, rgba(4,6,14,.94) 0%, rgba(4,6,14,.78) 30%, rgba(4,6,14,.3) 52%, rgba(4,6,14,0) 70%); font-family: 'Chakra Petch', system-ui, sans-serif; }
      #briefing .box { pointer-events: auto; width: min(980px, 92vw); margin-bottom: 6vh; color: #f1f5f9; }
      #briefing .kicker { font: 600 12px/1 'JetBrains Mono', ui-monospace, monospace; letter-spacing: .22em; color: #e2e8f0; text-shadow: 0 1px 2px #000; text-transform: uppercase; display: flex; gap: 14px; align-items: center; }
      #briefing .kicker .wave { display: inline-flex; gap: 3px; align-items: flex-end; height: 14px; }
      #briefing .kicker .wave i { width: 3px; background: #ffb23e; animation: bfwave .9s ease-in-out infinite; }
      #briefing .kicker .wave i:nth-child(2) { animation-delay: .15s; background: #ffd28a; } #briefing .kicker .wave i:nth-child(3) { animation-delay: .3s; background: #3ee6ff; } #briefing .kicker .wave i:nth-child(4) { animation-delay: .45s; background: #8b5cf6; }
      @keyframes bfwave { 0%,100% { height: 4px; } 50% { height: 14px; } }
      #briefing h2 { margin: 10px 0 8px; font-size: clamp(28px, 4vw, 52px); line-height: 1.05; letter-spacing: .02em; text-transform: uppercase; text-shadow: 0 2px 0 #000; }
      #briefing p { margin: 0; font-size: clamp(16px, 1.55vw, 22px); line-height: 1.45; color: #e2e8f0; max-width: 60ch; text-shadow: 0 1px 0 #000; min-height: 4.4em; }
      #briefing .row { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-top: 18px; }
      #briefing label { white-space: nowrap; }
      #briefing .dots { display: flex; gap: 6px; flex: 1 1 220px; }
      #briefing .dots i { width: 28px; height: 6px; background: rgba(255,255,255,.18); } #briefing .dots i.on { background: #ffb23e; } #briefing .dots i.done { background: rgba(255,255,255,.55); }
      #briefing button { font: 700 13px/1 'Chakra Petch', system-ui, sans-serif; letter-spacing: .14em; text-transform: uppercase; padding: 12px 18px; cursor: pointer;
        color: #f8fafc; background: rgba(15,23,42,.85); border: 1px solid rgba(255,255,255,.35); }
      #briefing button.primary { background: #f8fafc; color: #0b1020; border-color: #f8fafc; }
      #briefing button:hover { border-color: #fff; } #briefing button:focus-visible { outline: 2px solid #3ee6ff; outline-offset: 2px; }
      #briefing label { font: 500 12px/1 'JetBrains Mono', ui-monospace, monospace; color: #94a3b8; display: flex; gap: 6px; align-items: center; cursor: pointer; }
    </style>
    <div class="box" role="dialog" aria-label="Match briefing">
      <div class="kicker"><span class="wave"><i></i><i></i><i></i><i></i></span><span data-k>Briefing</span><span data-v style="opacity:.7"></span></div>
      <h2 data-t></h2>
      <p data-s></p>
      <div class="row">
        <div class="dots" data-d></div>
        <label><input type="checkbox" data-off> Skip this next time</label>
        <button data-back>Back</button>
        <button data-next>Next</button>
        <button class="primary" data-skip>Skip, start the match</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const $ = (s) => el.querySelector(s);
  $('[data-d]').innerHTML = steps.map(() => '<i></i>').join('');
  const dots = [...el.querySelectorAll('[data-d] i')];

  const lookAt = (where) => {
    if (!rig || !world) return;
    try {
      if (where === 'west') rig.lookAt(world.cellPos(1, 7), null, true);
      else if (where === 'east') rig.lookAt(world.cellPos(13, 7), null, true);
      else if (where === 'centre') rig.lookAt(world.cellPos(7, 7), null, true);
      else rig.overview();
    } catch { /* ignore */ }
  };

  return new Promise((resolve) => {
    let i = -1, timer = 0, finished = false, token = 0, wake = null;
    const player = new Audio(); player.preload = 'auto';
    const finish = () => {
      if (finished) return; finished = true;
      token++; stopSound();
      setBriefingEnabled(!$('[data-off]').checked);
      try { rig?.overview(); } catch { /* ignore */ }
      el.remove(); resolve();
    };
    const go = (n) => {
      if (finished) return;
      if (n >= steps.length) return finish();
      i = Math.max(0, n);
      const my = ++token;
      const st = steps[i];
      $('[data-k]').textContent = `Briefing · ${i + 1} of ${steps.length}`;
      $('[data-t]').textContent = st.title;
      $('[data-s]').textContent = st.say.replace(/A I models/g, 'AI models');
      dots.forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'on' : ''; });
      lookAt(st.look);
      stopSound();
      const advance = () => { if (my === token) go(i + 1); };
      if (muted) { timer = setTimeout(advance, 900 + st.say.split(/\s+/).length * 360); return; }
      (async () => {
        for (let k = 0; k < st.parts.length; k++) {
          const text = st.parts[k];
          // wait a little for the announcer clip (longer for the very first sentence), else use the browser voice
          const url = await within(clip(text), i === 0 && k === 0 ? 4000 : 1200);
          if (my !== token) return;
          if (url) { $('[data-v]').textContent = 'Gemini voice'; await playClip(url, text, my); }
          else { $('[data-v]').textContent = canSpeak ? 'Browser voice' : 'Captions only'; await speakLocal(text, my); }
          if (my !== token) return;
        }
        timer = setTimeout(advance, 400);
      })();
    };
    const stopSound = () => {
      clearTimeout(timer); try { synth?.cancel(); } catch { /* ignore */ }
      try { player.pause(); } catch { /* ignore */ }
      wake?.(); wake = null;
    };
    /** Play one announcer clip; resolves when it ends, fails, or the step changes. */
    const playClip = (url, text, my) => new Promise((resolve) => {
      let t = 0; const done = () => { clearTimeout(t); resolve(); };
      wake = done;
      player.onended = done; player.onerror = done; player.src = url;
      player.play().catch(() => { if (my === token) speakLocal(text, my).then(done); else done(); });
      t = setTimeout(done, 45000);
    });
    /** The browser's own voice (or, with no voice at all, a pause long enough to read the caption). */
    const speakLocal = (text, my) => new Promise((resolve) => {
      let t = 0; const done = () => { clearTimeout(t); resolve(); };
      wake = done;
      const estimate = 700 + text.split(/\s+/).length * 360;
      if (!canSpeak) { t = setTimeout(done, estimate); return; }
      const u = new SpeechSynthesisUtterance(text);
      const v = pickVoice(); if (v) u.voice = v;
      u.rate = 1.04; u.pitch = 1; u.volume = 1;
      u.onend = done; u.onerror = () => { /* the timer below still ends it */ };
      try { synth.speak(u); } catch { /* ignore */ }
      t = setTimeout(done, estimate + 4000);
    });
    $('[data-skip]').addEventListener('click', finish);
    $('[data-next]').addEventListener('click', () => go(i + 1));
    $('[data-back]').addEventListener('click', () => go(i - 1));
    const onKey = (e) => { if (e.key === 'Escape') finish(); };
    addEventListener('keydown', onKey, { once: true });
    try { synth?.getVoices(); } catch { /* warm the voice list */ }
    go(0);
  });
}
