# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.0] - 2026-12-09

### Added

- **The Director** (`src/javascript/director.js`): a seeded, endless score that steers the shader so the piece never repeats. Camera travel, roll, colour and filament motion are exact integrals of smooth random speeds, tile roundness, size, softness, glow and melt drift on slow noise, and every 50 to 110 seconds a new *scene* arrives with its own arm count, spiral twist and colour family, wiping in from the vanishing point. Sixteen colour families, nine arm counts, seven twists.
- Every visit is a new dream. A dream is a seed; the same seed always plays the same dream. `N` dreams a new one, and the link button now copies a link to the exact moment (`#d=<seed>&t=<seconds>`). Links that carry a shader (`#s=`) still work, alone or combined.
- A title for every scene ("Weightless Orchid Vortex") that surfaces like a museum label (`T` toggles it).
- Pointer parallax: the vanishing point leans towards the cursor and relaxes when it rests.
- A microphone that matters: bass swells the glow, mids widen the tiles, treble stirs the melt.
- First-visit intro with a photosensitivity notice, **Calm mode** (`Z`, 40% speed, on by default under `prefers-reduced-motion`).
- Adaptive render quality (Auto / Full / Half, `Q`) that trades pixels for frame rate and probes back up with back-off. Pixel density is capped at 2x.
- Screen Wake Lock while the piece plays.
- Installable and offline-capable: web app manifest, service worker (network-first with cache fallback), icons, maskable icon.
- Open Graph and Twitter cards, JSON-LD, canonical URL, sitemap, robots.txt, a 404 page.
- Security: Content Security Policy (meta and headers), Permissions-Policy, Referrer-Policy, COOP, `nosniff`, `frame-ancestors 'none'`. `_headers` (Netlify, Cloudflare Pages) and `vercel.json`.
- Tooling without dependencies: `npm start` (a dev server that sends the production headers), `npm test`, `npm run check`, `npm run build` (packages `dist/` and stamps the site URL and service-worker version), GitHub Actions for CI and GitHub Pages.
- Unit tests for the Director (determinism, continuity, non-repetition), share links, the adaptive-quality governor, the editor's number nudging, and a contract test that keeps the GLSL uniforms and the JavaScript in step.
- `SECURITY.md`, `CONTRIBUTING.md`, this changelog.

### Changed

- The code is split from one 1,300-line script into ES modules: `renderer`, `editor`, `store`, `pointer`, `share`, `media`, `director`, `quality`, `caption`, and `script` (the app).
- The shader takes its motion, shape and colour from the Director instead of fixed sine waves; at the "Phantasm" palette and eight arms it still draws the original piece.
- The interface uses an inline SVG icon set instead of emoji (consistent everywhere, themeable, accessible), a frosted-glass toolbar, and system fonts only.
- The reset button only shows while the editor is open.
- The soft tile edge uses `1 - smoothstep(-w, 0, x)` rather than a reversed-edge `smoothstep`, whose result is undefined in GLSL.

### Fixed

- Two angular discontinuities in the shader. The outer light leak divided by the unwrapped angle, which jumps where `atan` wraps, and the wobble used a wave count that did not close around the ring. Both were hard to see in the original, but would show once the camera can roll all the way round; the leak now uses a periodic equivalent and the wobble a whole number of waves per lap.
- NaN pixels from palettes that dip below zero are clamped before the square root.
- `Store` no longer carries unused multi-shader methods.

### Removed

- A leftover cube-map loader that fetched six images from a third-party CDN the shader never used. The site now makes no third-party requests.

[2.0.0]: https://github.com/QC20/hallucinatory-phantasmagoria/releases/tag/v2.0.0
