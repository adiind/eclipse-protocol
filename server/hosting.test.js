import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import { createServer } from './index.js';

const publicOrigin = 'https://game.example.com';
const publicPassword = 'a password for the test';
const authorization = 'Basic ' + Buffer.from('eclipse:' + publicPassword).toString('base64');

test('public mode requires a password and a canonical HTTPS origin', () => {
  assert.throws(() => createServer({ publicOrigin }), /GAME_PASSWORD/);
  assert.throws(() => createServer({ publicOrigin: 'http://game.example.com', publicPassword }), /HTTPS origin/);
});

test('public mode protects pages, paid routes and match streams', async (t) => {
  const { server } = createServer({ publicOrigin, publicPassword, hasKey: () => false, timing: { botDelayMs: 0 } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path, { body, headers, method } = {}) => new Promise((resolve, reject) => {
    const req = http.request(base + path, { method, headers: { host: 'game.example.com', ...headers } }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        text: Buffer.concat(chunks).toString(),
      }));
    });
    req.setTimeout(5000, () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    req.end(body);
  });

  for (const [path, method] of [['/', 'GET'], ['/api/meta', 'GET'], ['/api/match/test/events', 'GET'], ['/api/match', 'POST'], ['/api/tts', 'POST']]) {
    const response = await request(path, { method });
    assert.equal(response.status, 401, path);
    assert.match(response.headers['www-authenticate'], /Basic/);
  }

  const page = await request('/', { headers: { authorization } });
  assert.equal(page.status, 200);
  assert.match(page.text, /Eclipse Protocol/i);
  const wrongHost = await request('/api/meta', { headers: { authorization, host: 'other.example.com' } });
  assert.equal(wrongHost.status, 403);
  const wrongOrigin = await request('/api/match', { method: 'POST', headers: { authorization, origin: 'https://other.example.com' } });
  assert.equal(wrongOrigin.status, 403);

  const match = await request('/api/match', {
    method: 'POST',
    headers: { authorization, origin: publicOrigin, 'content-type': 'application/json' },
    body: JSON.stringify({ autoAck: true, maxRounds: 2, sides: { sol: { model: 'bot-drill' }, umb: { model: 'bot-drill' } } }),
  });
  assert.equal(match.status, 200);
  const { matchId } = JSON.parse(match.text);
  const events = await request('/api/match/' + matchId + '/events?close=1', {
    headers: { authorization },
  });
  assert.match(events.headers['content-type'], /^text\/event-stream/);
  assert.match(events.text, /event: match_start[\s\S]*event: match_end/);
});
