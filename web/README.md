# BALSONS EOS V2 - web app (Phase 1: login screen and app shell)

React + Vite. PIN-only sign-in against the TEST Apps Script API. No PIN, hash or secret is stored in this code;
the only setting is the public web-app address (`VITE_API_URL`).

## Cloudflare Pages (one-time, owner signs in as balsonsportals@gmail.com)
1. Cloudflare dashboard -> Workers & Pages -> Create -> Pages -> Connect to Git -> GitHub `balsonsportals/balsons-eos-v2`.
2. Production branch: `test` (this is the TEST site; there is no PROD site until management approves it in writing).
3. Build settings: Root directory `web`, Build command `npm ci && npm run build`, Output directory `dist`.
4. Environment variables: `VITE_API_URL` = the TEST web-app address (see `.env.example`), `VITE_ENV_LABEL` = `TEST`.
5. Save and deploy. Every push to `test` then publishes automatically.

## Local checks
`npm ci`, `npm test`, `npm run build`.
