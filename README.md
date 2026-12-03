# Eclipse Protocol

Eclipse Protocol is a 3D arena game where two AI or bot commanders face off. A single Node server serves the game and streams the match to the browser.

## Run locally

Use Node.js 24. Run `npm ci`, then `npm start` and open http://127.0.0.1:4599. Bot commanders work without any keys. Anthropic enables model commanders, and Gemini enables briefing narration. Run `npm test` for the engine and server checks.

## Hosting

The intended address is `https://game.adidesign.org`. This repository was created from the original session workspace and has no verified GitHub-to-Cloudflare deployment connection yet.

Set `PUBLIC_ORIGIN` to the canonical HTTPS origin with no trailing slash and set `GAME_PASSWORD` as a secret. The browser prompts for the username `eclipse` and the configured password. Set `ANTHROPIC_API_KEY` and `GEMINI_API_KEY` through the host's secret settings when needed.

The server binds to `127.0.0.1` by default, which works with a tunnel connector on the same machine. A container can set `BIND_HOST=0.0.0.0` and optionally `PORT`. The HTTPS proxy must preserve the configured Host header, pass through the authentication challenge, and forward the event stream without buffering. Keep one Node process for the match API because active matches and reconnect history live in that process's memory. On restart, players can return to setup and start a new match.

See [server details](docs/server.md) for the API and match lifecycle.
