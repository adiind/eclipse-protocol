// Lists Gemini models that can produce audio. Reads GEMINI_API_KEY from the environment; never prints it.
const key = process.env.GEMINI_API_KEY; if (!key) { console.log('no GEMINI_API_KEY in env'); process.exit(1); }
const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } });
const data = await res.json();
if (!res.ok) { console.log('error', res.status, JSON.stringify(data.error?.message || data).slice(0, 300)); process.exit(1); }
for (const m of data.models || []) if (/tts|audio|speech/i.test(m.name)) console.log(m.name, '|', (m.supportedGenerationMethods || []).join(','));
console.log('total models', (data.models || []).length);
