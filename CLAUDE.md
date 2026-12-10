# Working on the Annie's Havens website

Annie's Havens is an Ontario foster-care agency that supports children and youth with developmental needs, special needs, and medical conditions. This site exists to recruit foster parents and explain the program. Tone is **warm, trustworthy, and human** — never salesy or clinical.

## Repo layout (important)

- **`web/`** — the **LIVE site** and the whole project. An Astro app deployed to Cloudflare Workers. **All real work happens here.**
- The retired v1 (Express + Handlebars + MaterializeCSS) used to live at the repo root; it was deleted on 2026-05-31 and remains recoverable from git history (it was last present at commit `b537f39`).

## Stack (web/)

- **Astro 7**, static output, `@astrojs/cloudflare` v14 adapter (Cloudflare **Workers** target), `@astrojs/sitemap`. `wrangler` is a devDependency (a peer of the adapter) and is what CI deploys with.
- **Images** live in `web/src/assets/images/` and go through `astro:assets`: `<Picture>` / `<Image>` from `astro:assets` in pages, `getImage()` for plain URLs (the video poster, news `og:image`), and `image()` in the news schema. The adapter's `imageService: 'compile'` makes every size and format with `sharp` at build time; the Worker only serves the results (no Cloudflare Images binding). Don't hand-make `-640.avif`-style copies. `web/public/images/` keeps only files that need a fixed URL (the default share image `logo_w_name_1200x630.jpg`, icons) and a few old, unused photos. Images moved to `src/assets` no longer have their old `/images/...` URLs (removed 2026-12-08; old share cards re-scrape the page and pick up the new image).
- The base CSS sets `img { height: auto }`, so an image's CSS `aspect-ratio` decides its shape and the `width`/`height` attributes only reserve space.
- We don't use Astro sessions; `session: false` in `astro.config.mjs` keeps the adapter from emitting a `SESSION` KV binding that would need a provisioned namespace.
- Markdown runs on the **unified (remark) pipeline** via `@astrojs/markdown-remark`, not Astro 7's default Satteri processor, because the article directives (`web/src/lib/remark-article.mjs`) are remark plugins.
- `compressHTML: true` keeps Astro 6's whitespace handling (Astro 7 defaults to JSX rules, which drop spaces between inline elements on separate lines).
- Fonts: **Fraunces** (display/headings, with its optical-size axis) + **Mulish** (body), self-hosted through Astro's Fonts API (`fonts` in `astro.config.mjs`, `<Font>` in `BaseLayout.astro`): downloaded at build time, so visitors never contact Google Fonts. Design tokens live in `web/src/styles/global.css`.
- `web/wrangler.jsonc` pins the Worker's `compatibility_date`; move it on purpose and test. After adding bindings or vars there, run `npm run cf-types` (Env types only: Cloudflare's runtime types would replace the browser types the client scripts use). Secrets are typed in `web/src/env.d.ts` (all optional); the script reads no secrets file, so a local `.dev.vars` can't make them required. Don't add a `secrets` list to `wrangler.jsonc`: with one, local dev loads only the listed secrets from `.dev.vars`.
- Three server endpoints run inside the Worker (`prerender = false`): `web/src/pages/api/contact.ts` (the contact form), `web/src/pages/api/apply.ts` (the job application form on `/careers`, ported from the Safe Harbours site with the same questions; it emails the application with the résumé attached to the recruitment mailbox) and `web/src/pages/api/resend-events.ts` (delivery alerts, below). Both forms share `lib/turnstile.ts` and, in the browser, `lib/form-ui.ts`. They read runtime env (RESEND etc.) via `import { env } from 'cloudflare:workers'` (Astro 6+ removed `Astro.locals.runtime.env`). Everything else is static, served from the Worker's `ASSETS` binding.
- **FileDrop:** alongside the email, `contact.ts` also posts each inquiry to FileDrop (`web/src/lib/filedrop.ts`) in `waitUntil`, with the website's FileDrop connection code as `Authorization: Bearer` (`FILEDROP_CONNECTION_CODE`, made by an administrator in FileDrop's Settings > Website Connections; `FILEDROP_URL`). Job applications go the same way, then their résumé is uploaded to the one-time address FileDrop answers with; they also need `FILEDROP_JOB_APPLICATIONS=on`, because FileDrop takes them after inquiries. It's off while the code is unset, retries only 5xx and network failures with the same `webhook-id` (plus, for an application, one post without the résumé if FileDrop refuses it, and one for a fresh upload address if the upload's expired), and emails `ALERT_TO` if FileDrop never takes something. The visitor's answer depends only on the email.
- **Delivery alerts:** a Resend webhook posts `email.bounced`, `email.failed`, `email.suppressed` and `email.complained` events to `https://www.annieshavens.ca/api/resend-events`, which emails `ALERT_TO` (an agency mailbox other than `CONTACT_TO`) with the lost message. If an alert itself isn't delivered, `CONTACT_TO` gets one notice a day saying alerts are failing. Every email the site sends carries a `source` tag (`contact-form`, `job-application`, `delivery-alert`, `delivery-alert-notice`) that keeps this loop-free. Resend answers a send to a suppressed address with a success, so without this a broken inbox goes unnoticed: from July to November 2026 every inquiry was dropped after `recruitment@annieshavens.ca` bounced once and landed on Resend's suppression list.

## Local dev

Pinned to **Node 24** (`web/.nvmrc`; CI reads the same file). Run commands inside `web/`:

```bash
cd web
nvm use            # or: source ~/.nvm/nvm.sh && nvm use
npm install --ignore-scripts   # first time
npm run dev        # local dev server
npm run check      # type check (astro check), also run in CI
npm run build      # production build into web/dist
```

If you ever deploy manually, use `./node_modules/.bin/wrangler` (the global `npx wrangler@latest` fails silently in this sandbox).

## Deploy: just push

**Push to `master` → GitHub Actions auto-builds and deploys to Cloudflare Workers** (`.github/workflows/deploy.yml`). No manual step. Live in ~40s. Pull requests into `master` run the same type check and build without deploying. The deploy runs `wrangler deploy --config dist/server/wrangler.json` (the config the adapter emits at build time). The Worker is named **`annies-havens-web`** (`name` in `web/wrangler.jsonc`, the same as `package.json`).

- The GH Actions secret **`CLOUDFLARE_API_TOKEN`** must have **Workers Scripts:Edit** scope (the old Pages:Edit scope does not work for `wrangler deploy`). It's persistent; don't roll it without updating the secret.
- Runtime secrets (`RESEND_TOKEN`, `TURNSTILE_SECRET_KEY`, `RESEND_WEBHOOK_SECRET`, `ALERT_TO`, the optional `CONTACT_TO` / `CONTACT_FROM`, which default to the addresses in `lib/resend.ts`, and the optional `FILEDROP_CONNECTION_CODE` / `FILEDROP_URL` / `FILEDROP_JOB_APPLICATIONS`) live on the **Worker** (set with `wrangler secret put <NAME> --name annies-havens-web`), not in the repo, and persist across deploys.
- Migrated off Cloudflare Pages on 2026-05-31 when Astro 6 / adapter v13 dropped Pages support. The old Pages project can be deleted once the Worker + DNS are confirmed live.

## Adding a news article

One Markdown file = one article. Create `web/src/content/news/<slug>.md`; the filename becomes the URL (`/news/<slug>`). Frontmatter: `title`, `description`, `date` (YYYY-MM-DD), optional `author` (defaults to "Annie's Havens"), optional `youtube` (video ID), optional `image` (a hero photo, relative to the article: `../../assets/images/<file>.jpg`) with `imageAlt`. Body is plain Markdown. It auto-appears on `/news`. Commit + push to publish.

## Conventions (the user cares about these)

- **Title Case** for headings and buttons.
- **No em dashes** — use a regular hyphen or rephrase.
- **No emojis** anywhere in the UI.
- **Analytics is opt-in** (`ConsentBanner.astro`, GA4 `G-MEVS4XBLNL`) — nothing loads until the visitor clicks Accept. Gate any new tracking the same way (`window.gtag?.(...)`).
- Use **real Annie's Havens content**, not placeholder/mockup copy.

## DNS / infrastructure — handle with care

- Canonical host is **`www.annieshavens.ca`**; the apex 301-redirects to it (a Cloudflare Dynamic Redirect rule that excludes `/api/`).
- **Never touch the mail / Microsoft 365 / Resend DNS records** (SPF, DKIM, DMARC, autodiscover, sip, lync, sendlayer, `send.`, `resend._domainkey`, enterprise enrollment/registration). Only the `www` and apex web records point at Cloudflare (now the Worker's custom-domain route, formerly the Pages project).
- Analytics property to use is **`annieshavens.ca - GA4` (`G-MEVS4XBLNL`)**. A second property (`ah-foster-care` / `G-RED0CX4VTP`) is a dormant duplicate — ignore it.
