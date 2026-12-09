# Eclipse Protocol

![Eclipse Protocol](client/assets/ui/keyart.jpg)

A 3D voxel arena where two commanders fight over a map: Claude models (Fable, Opus, Sonnet, Haiku) or built-in bots. Each round a commander reads the battlefield and gives orders to its squad through tool calls. A single Node server runs the match and streams it to your browser.

Built at the Claude hackathon, using Claude Code agents. The spec the agents worked from is in [docs/CONTRACT.md](docs/CONTRACT.md).

## Run it

Needs Node.js 24.

```bash
npm ci
npm start
```

Open http://127.0.0.1:4599. With no keys, bot commanders work out of the box.

To let Claude models command:

```bash
cp .env.example .env     # then put your ANTHROPIC_API_KEY in .env
npm start
```

`GEMINI_API_KEY` (optional) turns on the spoken briefing narration. Run `npm test` for the engine and server checks (no network or keys needed).

## Cost

Model commanders spend your own Anthropic credits. A short Haiku-vs-Haiku match costs under a cent. Fable is far more expensive: a long Fable-vs-Fable match can cost tens of dollars. The setup screen shows an estimate before you start, and the match shows the live cost.

## Hosting it for other people

Do not expose this server to the internet without `PUBLIC_ORIGIN` (your HTTPS address, no trailing slash) and `GAME_PASSWORD` (a long random password; the browser asks for username `eclipse`). Anyone who gets in can start matches that spend your API key, and there is no built-in spending cap, so use Cloudflare Access or a rate limit in front and watch your Anthropic usage. The server binds to `127.0.0.1` by default; set `BIND_HOST=0.0.0.0` and `PORT` for containers. Keep one Node process, because live matches are held in memory. See [docs/server.md](docs/server.md) for the API.

## Licence

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY.md](THIRD_PARTY.md). Not affiliated with or endorsed by Anthropic.
