# Pendel-Pilot

Pendel-Pilot plans the daily commute. It combines a home address, home station, work station, and work address and answers one question: when do I have to leave — on foot or by bike — to catch one of the next trains, to work and back home.

## Features

- A start page (`/`) that explains who the app is for, what it does and does not do, and which apps suit other needs.
- Dashboards for both directions (`/towork`, `/tohome`) with walk and bike times at both ends.
- Every leg with track and real-time departure.
- **Glance** — a mobile countdown to the next departure.
- **Planner** — a desktop timeline for planning ahead.
- **Usual connection** — remember the connection you usually take; Pendel-Pilot shows it first, says when it is late or does not run, and when another one now leaves at about its time and gets you there earlier.
- Dark mode, German and English (following the browser language until you pick one), installable as a web app.

See the [changelog](./CHANGELOG.md) for what changed in each release.

## How it works

The UI is a React single-page app; the backend runs as Cloudflare Pages Functions. Journeys come from [Transitous](https://transitous.org), walking and cycling times from OSRM, and address search from Photon. The backend normalizes provider responses into a canonical journey model and handles caching, rate limits, and provider attribution.

- [Architecture](./docs/architecture.md) — data flow, API contracts, providers, storage, and operational constraints.
- [Decisions](./docs/decisions.md) — durable product and technical choices.

## Development

### Requirements

- Node.js 22 or newer

### Setup

```sh
npm install
npm run check
```

### Running locally

```sh
npm run dev:pages   # build the UI and serve UI + Functions on http://localhost:8788 (like production)
npm run dev         # Vite dev server with hot reload; proxies /api to a running `dev:pages` on :8788
```

Wrangler is a pinned devDependency (installed by `npm install`, updated by Dependabot); run it with `npx wrangler`.

### Project layout

| Path | Contents |
| --- | --- |
| `client/` | React UI (Vite, Tailwind, shadcn/ui, wouter, TanStack Query). Built into `dist/`. |
| `shared/` | Client-side schemas (settings, card model). |
| `functions/api/` | Cloudflare Pages Functions — the HTTP layer of the backend. |
| `src/` | Backend services, provider clients (Transitous, OSRM, Photon), and the canonical journey model. |
| `tests/` | Backend tests. Client tests live next to their modules as `client/src/**/*.test.ts`. |

### Scripts

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Type-check backend (`tsconfig.json`) and client (`tsconfig.client.json`). |
| `npm run build` | Type-check and build the UI into `dist/`. |
| `npm test` | Run backend and client tests. |
| `npm run check` | Build and test — the gate for CI and deployment. |
| `npm run deploy:preview` | Build and deploy to the Cloudflare Pages `preview` branch (normally done by the `Deploy preview` workflow). |
| `npm run deploy:production` | Build and deploy to the Cloudflare Pages `main` branch. |

### Releases and deployment

Pendel-Pilot runs as the Cloudflare Pages project `pendel-pilot`: static UI from `dist/`, API routes from `functions/api/`, configuration in `wrangler.toml`.

Publishing a GitHub release runs the workflow `Deploy production` (`.github/workflows/deploy-production.yml`). It checks out the release tag, runs `npm run check`, and deploys `dist/` and `functions/` to production. Pre-releases are not deployed. The workflow uses the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`; the repository variable `CLOUDFLARE_PAGES_PROJECT_NAME` overrides the project name.

Every push to `main` runs the workflow `Deploy preview` (`.github/workflows/deploy-preview.yml`): it runs `npm run check` and deploys to the Cloudflare Pages branch `preview`, reachable at `https://preview.pendel-pilot.pages.dev`. To try a feature branch before merging, run the workflow by hand (Actions → Deploy preview → Run workflow) and pick the branch: it is deployed to an address of its own, `https://<branch>.pendel-pilot.pages.dev` (lower case, other characters as `-`, at most 28 characters; the run summary shows the address), so pushes to `main` do not overwrite it. Production stays untouched; it uses the same secrets. Preview builds (`VITE_PREVIEW=1`, also `npm run dev`) include a safe-area diagnostic for testing on different screens: tap "Pendel-Pilot" in the title bar five times. Production builds leave it out.

### Access by invitation

Pendel-Pilot can be limited to invited people without user accounts. It is off until the secret `ADMIN_CODE` is set; then every page and `/api` route needs an invitation (`functions/_middleware.ts`, logic in `src/access/`). Scripts, styles, icons and the web app manifest stay public.

**One-time setup**

1. The KV namespace for the invitations is bound as `ACCESS` in `wrangler.toml`. The id there belongs to the Cloudflare account of the original deployment; it is not a secret, since it only works inside that account. **If you fork Pendel-Pilot and deploy it yourself, you must replace it:** create your own namespace (dashboard: Storage & Databases → Workers KV → Create, the id is the last part of the namespace page's address; or `npx wrangler kv namespace create pendel-pilot-access`) and put its id into `wrangler.toml`. With an id from another account the deployment fails. Bindings set in the dashboard are ignored while `wrangler.toml` exists.
2. Set your admin code as a secret, a long random one (e.g. `openssl rand -base64 24`): `npx wrangler pages secret put ADMIN_CODE --project-name pendel-pilot`. Add `--env preview` to protect the preview addresses too; without it they stay open.
3. Deploy. Open the site, enter the admin code once; you land in Settings, where the section "Share access" appears (only for you).

**Inviting someone:** Settings → Share access → enter a name (optionally a validity of 1 month or 1 year) → Invite. Let them scan the QR code or share the link (`/join/<code>`). One link works on all of their devices: opening it once per browser sets a cookie for 400 days, renewed while the app is used. An installed web app may keep its own cookies (iPhone home screen); there they paste the link into the code page. The code is shown only then; the server keeps only its SHA-256 hash.

**Revoking:** tap "Revoke" next to the name. It takes effect within about a minute (KV edge cache). Changing `ADMIN_CODE` logs the admin out everywhere; guests keep their access.

Locally: put `ADMIN_CODE=...` into `.dev.vars` and run `npm run dev:pages`; Wrangler simulates the KV namespace on your machine.

## Contributing

Contributions are welcome — bug reports, ideas, and pull requests alike.

1. Open an issue first for larger changes, so the approach can be discussed before you invest time.
2. Create a branch from `main` and keep each pull request focused on one change.
3. Add or update tests next to the code you change (`tests/` for the backend, `client/src/**/*.test.ts` for the client).
4. Run `npm run check` before pushing. CI runs the same check on every pull request, and it must pass before merging.
5. Note user-visible changes in [`CHANGELOG.md`](./CHANGELOG.md).
6. Product or technical choices that should last belong in [`docs/decisions.md`](./docs/decisions.md); changes to data flow, APIs, or providers in [`docs/architecture.md`](./docs/architecture.md).

By contributing, you agree that your contributions are licensed under the project's license.

## License

[Apache License 2.0](./LICENSE)

The train symbol and app icon use the "train" icon from [Tabler Icons](https://tabler.io/icons) (MIT License, © 2020–2024 Paweł Kuna).
