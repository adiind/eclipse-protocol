// Makes clips with the announcer voice and reports time, length and loudness. Reads GEMINI_API_KEY from the environment.
//   node tools/tts-test.mjs "sentence one" "sentence two"      add --hear to have Gemini write down what it hears
import { speak, VOICE } from '../server/tts.js';

const args = process.argv.slice(2);
const hear = args.includes('--hear');
const texts = args.filter((a) => !a.startsWith('--'));
if (!texts.length) texts.push('Welcome to Eclipse Protocol. Two A I models are about to fight in the Sunfall Coliseum. You do not play. You watch.');

async function transcribe(wav) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-lite-latest:generateContent', {
    method: 'POST', signal: AbortSignal.timeout(40000), headers: { 'Content-Type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: 'Write down exactly the words spoken in this audio, nothing else.' }, { inlineData: { mimeType: 'audio/wav', data: wav.toString('base64') } }] }] }),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok ? (data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '(no text)').trim() : `transcribe failed ${res.status}`;
}

console.log('voice', VOICE);
await Promise.all(texts.map(async (text, i) => {
  const t0 = Date.now();
  try {
    const { wav, cached, model } = await speak(text);
    const pcm = new Int16Array(wav.buffer, wav.byteOffset + 44, (wav.length - 44) >> 1);
    let sum = 0, peak = 0; for (const s of pcm) { sum += s * s; peak = Math.max(peak, Math.abs(s)); }
    const secs = pcm.length / wav.readUInt32LE(24);
    console.log(`#${i} ${cached ? 'cache' : model} ${((Date.now() - t0) / 1000).toFixed(1)}s to make | ${secs.toFixed(1)}s long | ${text.split(/\s+/).length} words | rms ${(Math.sqrt(sum / pcm.length) / 32768).toFixed(3)} peak ${(peak / 32768).toFixed(2)}`);
    if (hear) console.log(`#${i} heard: ${await transcribe(wav).catch((e) => 'transcribe error ' + e.name)}`);
  } catch (err) { console.log(`#${i} FAILED ${err.status || ''} ${err.message}`); }
}));
