#!/usr/bin/env node
// Headless screenshot tool. Lets you LOOK at your own page (WebGL included) and read the browser console.
//
//   node tools/shot.mjs <urlPath> <out.png> [options]
//
//   <urlPath>   path on the project static server, e.g. "/dev/world.html?arena=foundry"
//               (or a full http:// URL, e.g. the running game server)
//   <out.png>   where to save, e.g. shots/world-foundry.png   (then open it with the Read tool)
//
// Options:
//   --size 1440x900     viewport (default 1440x900)
//   --wait 2500         ms to wait after load before the shot (default 2500)
//   --eval "<js>"       run JS in the page before the shot (may return a value; it is printed). Awaited.
//   --after 500         extra ms to wait after --eval (default 300)
//   --frames N --every MS   take N shots MS apart: out-1.png, out-2.png ... (to check animation)
//   --click "<css>"     click a selector before the shot (repeatable, runs in order, before --eval)
//
// It starts its own private static server on a random port, so several agents can use it at once.
// Console errors, page errors and failed requests are printed. Exit code 1 if the page threw.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { serveStatic, ROOT } from './static.mjs';

const args = process.argv.slice(2);
if (args.length < 2) { console.error('usage: node tools/shot.mjs <urlPath> <out.png> [--size WxH] [--wait ms] [--eval js] [--after ms] [--frames n --every ms] [--click css]'); process.exit(2); }
const [urlPath, outArg] = args;
const opt = { size: '1440x900', wait: '2500', after: '300', frames: '1', every: '400', click: [] };
for (let i = 2; i < args.length; i += 2) {
  const k = args[i].replace(/^--/, '');
  if (k === 'click') opt.click.push(args[i + 1]); else opt[k] = args[i + 1];
}
const [w, h] = opt.size.split('x').map(Number);
const out = path.resolve(ROOT, outArg);
fs.mkdirSync(path.dirname(out), { recursive: true });

const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let server = null;
let url = urlPath;
if (!/^https?:/.test(urlPath)) {
  server = http.createServer((req, res) => { if (!serveStatic(req, res)) { res.writeHead(404); res.end('not found'); } });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${server.address().port}${urlPath.startsWith('/') ? '' : '/'}${urlPath}`;
}

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--mute-audio', '--autoplay-policy=no-user-gesture-required', `--window-size=${w},${h}`],
});
let failed = false;
try {
  const page = await browser.newPage();
  await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
  page.on('console', (m) => { const t = m.type(); if (t === 'error' || t === 'warn' || t === 'warning') console.log(`[console.${t}] ${m.text()}`); else if (process.env.SHOT_VERBOSE) console.log(`[console.${t}] ${m.text()}`); });
  page.on('pageerror', (e) => { failed = true; console.log(`[pageerror] ${e.message}\n${(e.stack || '').split('\n').slice(0, 6).join('\n')}`); });
  page.on('requestfailed', (r) => console.log(`[requestfailed] ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) console.log(`[http ${r.status()}] ${r.url()}`); });
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  await sleep(Number(opt.wait));
  for (const sel of opt.click) { await page.click(sel); await sleep(250); }
  if (opt.eval) {
    const result = await page.evaluate(`(async () => { return (${opt.eval}); })()`);
    if (result !== undefined) console.log('[eval]', typeof result === 'string' ? result : JSON.stringify(result));
    await sleep(Number(opt.after));
  }
  const n = Number(opt.frames);
  for (let i = 1; i <= n; i++) {
    const file = n === 1 ? out : out.replace(/\.png$/, `-${i}.png`);
    await page.screenshot({ path: file, type: 'png' });
    console.log(`saved ${path.relative(ROOT, file)}`);
    if (i < n) await sleep(Number(opt.every));
  }
} catch (e) {
  failed = true;
  console.log(`[shot error] ${e.message}`);
} finally {
  await browser.close();
  if (server) server.close();
}
process.exit(failed ? 1 : 0);
