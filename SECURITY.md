# Security

Forest Survival is a static client-side game with a Convex backend. There is no game
server: multiplayer is peer-to-peer over WebRTC, with the host authoritative.

## Reporting a vulnerability

Please report security issues privately via
[GitHub Security Advisories](https://github.com/suryanarayanrenjith/Forest-Survival/security/advisories/new)
rather than opening a public issue.

---

## Response headers

All headers are configured in [`vercel.json`](vercel.json). **`vercel.json` is schema-validated
and rejects unknown properties — it cannot contain comments of any kind** (`//`, `$comment`
and JSONC all fail the build with *"should NOT have additional property"*). That is why this
file exists: it is the commentary the config itself cannot carry.

| Header | Value | Why |
|---|---|---|
| `Content-Security-Policy` | see below | Egress allowlist + XSS containment |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains; preload` | Force HTTPS |
| `X-Content-Type-Options` | `nosniff` | No MIME sniffing |
| `X-Frame-Options` / `frame-ancestors` | `DENY` / `'none'` | Anti-clickjacking |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | Don't leak paths off-site |
| `Cross-Origin-Opener-Policy` | `same-origin` | Process isolation |
| `Cross-Origin-Resource-Policy` | `same-origin`, `cross-origin` for media | See note below |
| `X-Permitted-Cross-Domain-Policies` | `none` | No Flash/PDF cross-domain policy |
| `Origin-Agent-Cluster` | `?1` | Request origin-keyed agent cluster |
| `Permissions-Policy` | 17 features denied | Least privilege |

### `connect-src` is an allowlist — keep it in sync

It was previously `'self' https: wss:`, meaning an XSS or one compromised npm package could
exfiltrate to any host on the internet. It is now restricted to the **five** origins this app
genuinely talks to:

| Origin | Used by | Notes |
|---|---|---|
| `*.convex.cloud` (https + wss) | Realtime sync, queries/mutations, file storage | **Wildcarded deliberately** — prod, dev and every Vercel preview use a *different* deployment subdomain. Pinning one host breaks previews. |
| `*.convex.site` (https + wss) | Convex HTTP actions (`convex/http.ts`) | Same wildcard reasoning. |
| `0.peerjs.com` (https + wss) | PeerJS signalling | The code calls bare `new Peer()`, so it uses PeerJS's `CLOUD_HOST`. Multiplayer path only. |
| `dl.polyhaven.org` | HDRI environment maps | ⚠ Easy to miss — see [`src/utils/HDRIEnvironment.ts`](src/utils/HDRIEnvironment.ts). High/Ultra tiers only. |
| `huggingface.co` + `*.hf.co` | Story neural voice-over **fallback**: the Kokoro-82M model (≈92 MB, q8 ONNX), its tokenizer/config and the ten voice embeddings — only when a line isn't pre-rendered (baked lines are same-origin `/voice/*.mp3`) | Fetched from the voice **worker** ([`src/story/tts.worker.ts`](src/story/tts.worker.ts)) once, then served from Cache Storage. `huggingface.co/…/resolve/main/…` **redirects** to the HF CDN (`us.aws.cdn.hf.co`, `cas-bridge.xethub.hf.co`, `cdn-lfs*.hf.co` — region-dependent), hence the `*.hf.co` wildcard. The ONNX Runtime WASM binary is **self-hosted** (bundled by Vite), so no script CDN is allowed. |

Vercel Analytics and Speed Insights are **same-origin** (`/_vercel/*`), covered by `'self'`.
WebRTC STUN/TURN is **not** governed by `connect-src`, so peer connectivity is unaffected.

**If you add a network call to a new host, add it here — CSP failures appear in production
only, because local dev serves no CSP.**

### Other CSP notes

- `'wasm-unsafe-eval'` in `script-src` is **load-bearing for Rapier** (the physics WASM
  module behind ragdolls, throwables and debris) **and for the story voice worker** (ONNX
  Runtime's WASM backend). Do not remove it. The voice worker needs no `'unsafe-eval'` —
  the bundle was checked for `eval`/`new Function`.
- `img-src` does not allow arbitrary `https:`. Auth is username/password with **no OAuth
  provider**, so there are no external avatar hosts; `users.image` is never written by app
  code, and `UserAvatar` already falls back to initials on load error.
- `manifest-src 'self'` is required — manifests fall back to `default-src`.
- The static content pages (`/guide`, `/weapons`, …) get their **own much stricter policy**
  (`default-src 'none'`), because they are pure HTML with no scripts, no network calls and no
  WASM. `script-src` stays `'self'` there for exactly one reason: to guarantee the
  `application/ld+json` structured-data block is never at risk. Nothing is exploitable via
  that allowance — it would require placing a `.js` file on this origin, which a static build
  makes impossible.

### Permissions-Policy: two features are intentionally NOT denied

`fullscreen` and `screen-wake-lock` must stay allowed — the game uses `requestFullscreen`
(`src/App.tsx`) and `src/utils/wakeLock.ts`. Denying them breaks gameplay.

### Cross-Origin-Resource-Policy

`same-origin` globally, overridden to `cross-origin` for images/media. Social scrapers fetch
`og-image.jpg` server-side where CORP is not enforced, so this is belt-and-braces — it simply
removes a class of "why is my link preview blank" failure.

---

## Known trade-offs

- **`X-Frame-Options: DENY` blocks game-portal embedding.** CrazyGames, Poki and itch.io
  embed games in an iframe, which this forbids. Relaxing it means replacing `DENY` with a
  named `frame-ancestors` allowlist **and deleting `X-Frame-Options`** (it would otherwise
  override `frame-ancestors`). That is a distribution decision, not a routine config change.
- **AI crawlers must not be firewalled.** `public/robots.txt` explicitly welcomes retrieval
  crawlers (OAI-SearchBot, Claude-SearchBot, PerplexityBot, …). If Vercel's Firewall or Bot
  Management challenges them, they receive `403` and the stated policy is a lie. Verify with:
  ```bash
  for UA in GPTBot ClaudeBot PerplexityBot OAI-SearchBot; do
    curl -A "Mozilla/5.0 (compatible; $UA/1.0)" -sS -o /dev/null \
         -w "$UA %{http_code}\n" https://forestsurvival.live/guide
  done
  ```
- **One third-party runtime origin remains:** the Poly Haven HDRI CDN
  (`dl.polyhaven.org`). Self-hosting the `.hdr` files would let it be dropped from the CSP
  entirely, leaving the app with zero third-party runtime dependencies.
  *(Google Fonts was the other one and is now gone — see below.)*

## Fonts are self-hosted

Oswald and Chakra Petch are served from **this origin** (`public/fonts/`, declared at the top
of `src/index.css` and inlined in each static page). `fonts.googleapis.com` and
`fonts.gstatic.com` have been removed from `style-src` and `font-src` accordingly.

**Do not reintroduce the Google Fonts `<link>`.** It was a render-blocking cross-origin
stylesheet on the critical path, cost two extra DNS+TLS handshakes, leaked visitor IPs and
User-Agents to a third party, and forced two origins into the CSP.

Notes for anyone touching the fonts:
- Only the **latin** and **latin-ext** subsets are shipped (this site is English). Glyphs
  outside those `unicode-range`s fall back per-glyph to the system stack.
- **Oswald is a variable font** — one file per subset covers weights 300–700, declared once
  with a `font-weight` range. Do not split it back into five static weights.
- Chakra Petch is static: one file per weight per subset.
- The `<link rel="preload" as="font" … crossorigin>` tags **must** keep `crossorigin`; fonts
  are always fetched in CORS mode, and without it the browser downloads them twice.
- Total cost: 10 files, 148 KB on disk, and a browser only fetches the subsets and weights a
  given page actually renders.

## Dependencies

`npm audit` is expected to report **0 vulnerabilities**. Run it before releasing.
`package.json` can't carry comments either, so the non-obvious entries are explained here:

| Entry | Why |
|---|---|
| `overrides.postcss-selector-parser: ^7.1.7` | Tailwind 3 (via `postcss-nested`) still asks for `^6`, and every 6.x is affected by GHSA-rj75-hqrm-r3gf / GHSA-w9m9-85wc-3x92. The only fix is 7.1.6+, whose one major change (safe insertion during iteration) Tailwind doesn't depend on — the generated CSS was verified **byte-identical** before and after. Drop the override once Tailwind is upgraded to v4. |
| `overrides.minimatch: 11.0.3` | GHSA-g3hv-75wg-m249 (glob-pattern DoS) affects every `minimatch` below 11.0.1 with **no** 3.x / 9.x / 10.x backport, and even the latest ESLint (10.x) still asks for `^10`. Forced to 11.x for `eslint`, `@eslint/config-array`, `@eslint/eslintrc` and `typescript-estree` — all of them only use the `Minimatch` class or the named `minimatch` export, which v11 keeps; lint output was verified identical. **Exception to the two-week rule:** every patched release was under a week old, so 11.0.3 (the release after the fix's follow-ups) was chosen; it is lint-time tooling and never ships. Drop the override once ESLint depends on minimatch ≥ 11.0.1. |
| `overrides.ws`, `overrides.@auth/core` | Pin patched versions of transitive deps from `peerjs` / `@convex-dev/auth`. |
| `lucia` (direct dependency) | `convex/auth.ts` imports `Scrypt` from it for password hashing. It used to arrive only transitively through `@convex-dev/auth`; declared explicitly (same `^3.2` range, deduped) so a future auth release that drops it can't silently break sign-in. |
| `motion` (exact pin) | UI animation library, pinned exactly to a release that had been public for over two weeks when adopted. Bump deliberately, not via `^`. |
| `assemblyscript` (devDependency, exact pin) | Compiles the WebAssembly bake kernels (`wasm/assembly/bakery.ts`) during `vite build` — Vercel's image has Node but no Rust/C toolchain, and AssemblyScript is pure JS + `binaryen` (wasm), so the module is built from source on every deploy and no binary is committed. Exact-pinned to a release that had been public for over two weeks when adopted. It never ships to users — only its output (`dist/assets/bakery-*.wasm`, ~13 KB gzipped) does, and the game falls back to its JS bakers if that output can't load. |
| `kokoro-js` + `@huggingface/transformers` (exact pins) | The story's neural voice-over (Kokoro-82M, Apache-2.0) runs in a Web Worker on ONNX Runtime's WASM backend. `@huggingface/transformers` is declared directly (same version kokoro-js resolves, deduped) because the worker imports its `env` to self-host the ORT binary and pin it to one thread. Both were public for months when adopted. Every scripted line and squad bark is **pre-rendered** (`npm run voice:bake` → `public/voice/*.mp3`, same origin), so the in-browser model is only a fallback — fetched when no baked lines are available or the player asks for it in Settings. Only browser code ships (`tts.worker-*.js` + ORT's `.wasm` and its `.mjs` loader, both self-hosted); Vite aliases `onnxruntime-web` to its WASM-only build. |
| `overrides.sharp: 0.35.5` | `@huggingface/transformers` pulls `sharp` (Node-only image decoding — never in the browser bundle) and asks for `^0.34.1`, every release of which is affected by the libvips/libheif advisories. 0.35.5 is the first patched release that was over two weeks old; transformers' Node image path (unused here) is API-compatible. Drop the override once transformers depends on a patched `sharp`. |
| `@breezystack/lamejs` (devDependency, exact pin) | MP3 encoder for `scripts/voice-bake.mjs` (pure JS, zero dependencies, public since 2023). LGPL-3.0 — it runs only on the developer's machine; nothing from it ships, only the MP3s it writes. |
| `.npmrc`: `onnxruntime-node-install-cuda=skip`; `tar` advisories | `onnxruntime-node` arrives through `@huggingface/transformers` (used only by the local voice bake). Its postinstall would download and untar ONNX Runtime's CUDA build (hundreds of MB) on every **Linux x64** install — every Vercel build — and it is the only user of `tar@7`, which `npm audit` flags (GHSA-25mm-r35j-6hgm and siblings, all fixed only in 8.x). The `.npmrc` flag makes that script exit before `tar` is ever loaded, so the vulnerable code never runs. **Exception to the two-week rule:** every `tar` 8.x was under two weeks old when this was written (8.0.3: 2026-11-30), so no override yet — add `overrides.tar` once one has aged. |
| `vite`, `baseline-browser-mapping` floors | Raised to the first patched versions so a lockfile-less install can't resolve a vulnerable release. |

Dependabot alerts on GitHub track the same advisory database as `npm audit`; if the two
disagree, re-run `npm audit` against a fresh `npm install`.
