# Hallucinatory Phantasmagoria

[![CI](https://github.com/QC20/hallucinatory-phantasmagoria/actions/workflows/ci.yml/badge.svg)](https://github.com/QC20/hallucinatory-phantasmagoria/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An endless, never-repeating generative dream for the browser. A single GLSL fragment shader draws a tunnel of glowing, iridescent tiles on your GPU, and a seeded *director* steers it so that the arms, the spiral, the tile shape, the palette and the motion keep changing. Every visit is a new dream. No dream repeats.

**Live: <https://qc20.github.io/hallucinatory-phantasmagoria/>** (see [Deployment](#deployment) for the one-time Pages setup)

![Six different dreams, all drawn by the same shader](docs/gallery.jpg)

*Six moments from six different dreams. The same shader draws all of them.*

Everything runs in your browser on WebGL2. There is no build step, no runtime dependency, no tracking, and no pre-rendered asset: just mathematics and light.

## Never the same twice

The original piece moved to a fixed set of sine waves, so the same eight arms, the same tile and the same palette returned again and again. Version 2 replaces that with a **director** ([`src/javascript/director.js`](src/javascript/director.js)): a seeded, endless score that is a pure function of `(seed, time)`.

| Layer | What changes | How |
| --- | --- | --- |
| Motion | Travel speed, camera roll, colour drift, how fast the filaments crawl | Smooth random *speeds*, integrated exactly, so positions wander and never return |
| Tile | Roundness (diamond, disc, squircle), size, edge softness, glow, filament frequency, how much the tiles melt | Slow noise, each channel on its own rhythm |
| Scene | Number of arms (4 to 14), spiral twist (−3 to 3), one of 16 colour families | A new scene every 50 to 106 seconds, wiping in from the vanishing point over 9 seconds |
| Dream | How fast, how restless, how bright the whole dream runs | A per-seed personality |

Because the score is a pure function, everything a viewer can do to time just works:

- **A dream is a seed.** The same seed always plays the same dream. Press <kbd>N</kbd> to dream a new one.
- **A moment is a link.** <kbd>C</kbd> copies `…#d=<seed>&t=<seconds>`, which opens that exact moment and plays on from there.
- **Seeking, pausing, restarting and recording** stay perfectly consistent, because there is no simulation state to rewind.
- Every scene gets a title ("Weightless Orchid Vortex") that surfaces like a museum label. <kbd>T</kbd> hides them.

How sure can we be that it does not repeat? The test suite samples four hours of three different dreams every six seconds, then looks for the two moments that come closest to each other (at least 90 seconds apart). A stand-in for the original piece (a fixed set of sine waves) comes back to within 0.001. The director never comes closer than about 0.5, in a space where 0.25 is already clearly different. See [`test/director.test.js`](test/director.test.js).

## Controls

Move the pointer or press any key and the toolbar appears in the top-right corner. After a few idle seconds it fades away so the piece can be watched uninterrupted. Every button has a keyboard shortcut; press `?` in the app to see them all.

| Key | Action |
| --- | --- |
| `N` | Dream a new dream |
| `Z` | Calm mode: the whole dream runs at 40% speed |
| `Space` | Pause / resume |
| `←` `→` | Seek 1 second (`Shift` for 5 seconds) |
| `Home` | Restart this dream |
| `C` | Copy a link to this exact moment |
| `T` | Titles on / off |
| `Q` | Render quality: Auto → Full → Half |
| `F` | Fullscreen |
| `S` | Save a PNG screenshot |
| `R` | Start / stop a WebM recording |
| `M` | Microphone on / off |
| `E` or `Ctrl`+`L` | Show / hide the shader editor |
| `I` | Stats overlay (FPS, resolution, time, dream id) |
| `?` | Help |

**Pointer.** The vanishing point leans towards your cursor and relaxes back when it rests.

**Microphone.** Press `M` and the dream listens: bass swells the glow, mids widen the tiles, treble stirs the melt. The raw signal is analysed on your device (no echo cancellation or gain control) and never played back, recorded or sent anywhere. Browsers only allow this on `https://` or `localhost`.

**Calm mode.** Slows time, scenes included, to 40%. It starts on if your system asks for reduced motion, and the first-visit notice offers it up front.

**Render quality.** *Auto* trades pixels for frame rate: when frames run slow it renders fewer of them (down to 40% of native), and it probes back up after long calm spells, backing off when a probe fails. *Full* and *Half* pin it. Pixel density is capped at 2×, because beyond that the extra pixels are invisible under this much grain.

**Screenshots and video.** `S` saves a PNG, `R` records a WebM (MP4 where that is all the browser offers) at the current canvas size. Frames are composited on black first, because the shader writes transparent border and watermark pixels that would otherwise be lost. Recordings are video only. File names carry the dream id.

**Wake lock.** While the piece plays, the screen stays awake. It is made to be left running on a wall or a TV.

## Share links

The page URL *is* the document, so a link carries everything and no server is involved:

```text
#d=<seed>             a dream: eight hex digits
&t=<seconds>          a moment inside it
&s=<payload>          your shader, deflated and base64url encoded
&r=<payload>          the same without compression, where the browser cannot deflate
```

Any combination works, and links from earlier versions (`#s=…`, `#r=…`) still open. An untouched shader is never part of a link, so a shared moment is only about 20 characters of fragment. While you edit a shader that came from a link, the address bar keeps up. Everything decoded from a link is untrusted input: the output is size-capped (protecting against decompression bombs), numbers are validated, and the shader is only ever treated as text.

## Live shader editor

Press `E` or `Ctrl+L` to toggle the built-in GLSL editor. It provides auto-indentation, tab handling and real-time error reporting with the offending line marked. Changes compile and deploy to the GPU with a debounced hot reload. A shader that fails to compile never replaces the one that is running, so a typo cannot blank the screen.

| Key (in the editor) | Action |
| --- | --- |
| `Ctrl+Enter` | Compile right now instead of waiting for the debounce |
| `Alt+↑` / `Alt+↓` | Nudge the number under the cursor by one unit of its last decimal place (`Shift` for ten). `0.205` becomes `0.206`, `.5` becomes `.6`, `33` becomes `34` |
| `Ctrl+S` | Download the source as a `.glsl` file |
| `Esc` | Close the editor |

Drop a `.glsl` / `.frag` file onto the page to load it. Your edits persist in `localStorage`; a toast tells you when they were restored, and the reset button (shown while the editor is open) returns to the original. An unmodified shader is never stored, so changes you make to `src/shaders/fragment.glsl` on disk always show up.

### Shader inputs

A plain GLSL ES 3.00 shader (`#version 300 es`) can declare any of these uniforms. Unused ones cost nothing.

| Uniform | Type | Meaning |
| --- | --- | --- |
| `time` | `float` | Seconds on the animation clock. Honours pause, seek and calm mode, and never jumps when you recompile |
| `resolution` | `vec2` | Canvas size in pixels |
| `timeDelta` | `float` | Seconds the last frame took |
| `frame` | `int` | Frame counter |
| `date` | `vec4` | Year, month (0-11), day, seconds since midnight |
| `touch` | `vec2` | Primary pointer coordinates (pixels, origin bottom-left) |
| `pointers` | `vec2[]` | All active touch/mouse positions |
| `pointerCount` | `int` | Number of simultaneous touches |
| `move` | `vec2` | Accumulated pointer movement |
| `audio` | `sampler2D` | 512×2 texture, red channel. Row 0 is the spectrum, row 1 the waveform. Silent until the microphone is on |
| `audioLevels` | `vec3` | Low / mid / high band energy, 0 to 1 |
| `backbuffer` | `sampler2D` | The previous frame, for feedback effects. Declaring it switches the renderer to a ping-pong buffer (half-float where the GPU supports it); shaders that do not use it pay nothing |

**The dream uniforms** are the director's score, which any shader can borrow:

| Uniform | Type | Meaning |
| --- | --- | --- |
| `dreamFlow` | `vec4` | Camera roll (rad), travel (cells, wrapped to 2), colour phase (wrapped to 4), filament phase (rad) |
| `dreamShape` | `vec4` | Tile roundness (1 diamond, 2 disc, 8+ square), tile size, edge softness, glow |
| `dreamDetail` | `vec4` | Filament frequency, melt amount, melt scale, wobble phase |
| `dreamLook` | `vec2` | Vanishing point offset in screen heights (the meander plus your cursor) |
| `dreamScene[2]` | `vec4[2]` | Per scene (0 leaving, 1 arriving): arms, spiral twist, filament harmonic |
| `dreamPalette[8]` | `vec3[8]` | Per scene: a, b, c, d of a cosine palette, `a + b·cos(2π(c·x + d))` |
| `dreamBlend` | `float` | 0 to 1, the wipe from scene 0 to scene 1. 0 outside a transition |

[`src/shaders/examples/dream-rings.glsl`](src/shaders/examples/dream-rings.glsl) is a short shader that uses them. A test keeps the GLSL declarations and the JavaScript that feeds them in step, because WebGL silently ignores a uniform that is not there.

### Shadertoy shaders

Source with a `mainImage()` function and neither `#version` nor `main()` is wrapped automatically, so most Shadertoy shaders run when pasted into the editor. Error line numbers still refer to your own code. Provided: `iResolution` (vec3), `iTime`, `iTimeDelta`, `iFrame`, `iFrameRate`, `iMouse` (with Shadertoy's drag and click conventions), `iDate`, `iSampleRate`, `iChannelResolution`, `iChannelTime`, plus:

- `iChannel0` is the microphone texture (same layout as Shadertoy's audio input)
- `iChannel1` is the previous frame
- `iChannel2` and `iChannel3` are black

Multi-pass buffers, video, webcam, cubemaps and sound shaders are not supported.

### Examples

`src/shaders/examples/` holds four shaders. Drag one onto the page, or paste it into the editor.

- `dream-rings.glsl` borrows the director's score for a different kind of tunnel
- `feedback-trails.glsl` uses `backbuffer` for video-feedback trails; drag to paint
- `audio-bars.glsl` is a spectrum and waveform visualiser; press `M`
- `shadertoy-plasma.glsl` is a `mainImage()` shader

### Customising the default shader

With the editor open, `Alt+↑/↓` changes numbers without typing. A few starting points in `src/shaders/fragment.glsl`:

- **Freeze the tile shape.** In `tunnel()`, replace `float q = dreamShape.x;` with `float q = 2.;` for discs, `1.` for diamonds, `8.` for the original squircle.
- **Freeze the structure.** Replace `vec4 sc = dreamScene[s];` with `vec4 sc = vec4(8., 2., 107., 0.);` for the original eight arms. Keep the arm count and the harmonic together: the harmonic is the number of filament waves around the ring, and it has to close seamlessly.
- **Go back to the original colours.** Replace the `pal(s, …)` call that makes `col` with `hue(l*l-dreamFlow.z)`; the original `hue()` macro is still there for the watermark.
- **Vignette.** The power in `pow(vig,.3)` sets how hard the edges fall away. 0.8 is sharper, 0.1 barely there.
- **Motion constants** (how fast the tunnel travels, how quickly colours drift) live in `director.js`, in the "velocity → position" block of `at()`.

## The mathematics

At the core sits a coordinate transformation from screen position into logarithmic-polar space, which turns finite screen coordinates into an infinite recursive tunnel:

```glsl
float d = length(uv)/MN;
uv = vec2(log(d), .205 + atan(uv.x, uv.y)) * arms/PI;
```

The logarithm of the distance makes patterns zoom inward or outward without end; the arctangent wraps the angle around the ring. The scale `arms/PI` makes one cell exactly square in log-polar space, so the tiles look the same at every depth.

For the pattern to close without a seam where the angle wraps, three things have to be whole numbers: the **arm count**, the **spiral twist** (how many whole cells the rows stagger by on one lap: each row is shifted by `2·twist/arms`), and the **filament harmonic** (waves around the ring). The director only ever hands the shader integers, and two terms that used to jump at the seam were rewritten to be periodic.

The tile is a superellipse whose roundness `q` drifts: `pow(abs(uv), vec2(q))` summed and raised to `8/q`. At `q = 8` that is exactly the original squircle; lower and it relaxes to a disc and then a diamond.

Colour comes from a cosine palette (Inigo Quilez): `a + b·cos(2π(c·x + d))`. The original piece's `hue()` is one of the sixteen, written in that form. The shader then squares and square-roots on the way to the screen, which halves the contrast between channels, so a palette only reads as a colour when its channels really differ.

## Console API

For the curious, a small frozen handle is available as `window.phantasmagoria`:

```js
phantasmagoria.seed        // "823a812d"
phantasmagoria.time        // seconds into this dream
phantasmagoria.scene       // { arms, twist, palette, title, … }
phantasmagoria.seek(600)   // jump to ten minutes in
phantasmagoria.load('823a812d', 395)  // open a dream at a moment
phantasmagoria.newDream()
phantasmagoria.director()  // the Director: .at(t), .sceneAt(t), .boundary(k)
```

## Architecture

The site is plain files and ES modules. There is no bundler and no dependency.

| File | Role |
| --- | --- |
| [`src/javascript/script.js`](src/javascript/script.js) | The app: clock, render loop, wiring, share links, dialogs |
| [`director.js`](src/javascript/director.js) | The seeded score. Pure functions, no DOM, no WebGL |
| [`renderer.js`](src/javascript/renderer.js) | WebGL2: compiles shaders (a bad one never replaces a good one), uploads uniforms, feedback buffers, the Shadertoy wrapper |
| [`editor.js`](src/javascript/editor.js) | The GLSL editor: indent, tabs, number nudging, error markers. Compiler output is always rendered as text, never HTML |
| [`store.js`](src/javascript/store.js) | `localStorage` for shader edits and preferences, with an in-memory fallback |
| [`pointer.js`](src/javascript/pointer.js) | Mouse and touch input, multi-touch, hover |
| [`share.js`](src/javascript/share.js) | Dreams and shaders ⇄ URL fragments |
| [`media.js`](src/javascript/media.js) | PNG and WebM capture, microphone analysis |
| [`quality.js`](src/javascript/quality.js) | The adaptive-resolution governor |
| [`caption.js`](src/javascript/caption.js) | The scene title |
| [`sw.js`](sw.js) | Service worker: offline support, network first |

The render loop runs through `requestAnimationFrame` on its own animation clock, so pausing, seeking and recompiling never make time jump. It survives a lost GPU context, pauses with the tab, and keeps the screen awake while it plays.

## Running locally

```sh
git clone https://github.com/QC20/hallucinatory-phantasmagoria.git
cd hallucinatory-phantasmagoria
npm start          # http://127.0.0.1:8000
```

You need Node 18.18 or newer for the tooling, but nothing is installed: there are no dependencies. Any static server works too (`python3 -m http.server`), since the page loads its shader and modules with `fetch`/`import`, which browsers block on `file://`. `npm start` is better because it answers with the same security headers as production (read from [`_headers`](_headers)), so a Content Security Policy mistake shows up on your machine rather than on your users'.

| Command | What it does |
| --- | --- |
| `npm start` | Dev server with the production headers |
| `npm test` | The unit tests (Node's built-in runner) |
| `npm run check` | Repository checks: references, precache list, CSP parity, no third-party hosts, site URL consistency, changelog |
| `npm run build` | Packages `dist/` and stamps the site URL and service-worker version |
| `npm run preview` | Build, then serve `dist/` |
| `npm run verify` | Everything CI runs |

## Quality gates

`npm test` covers: the director (determinism, seekability, finite values for any time, ranges, scene structure, wipe continuity, frame-to-frame continuity, and the four-hour non-recurrence test with its control), share links (round trips, legacy links, validation, decompression bombs), the adaptive-quality governor (against simulated GPUs), the editor's number nudging, the Shadertoy wrapper, and a contract test between the GLSL and the JavaScript. `npm run check` guards the release: it fails if the offline precache list drifts, if the CSP differs between `index.html`, `_headers` and `vercel.json`, if any runtime file mentions a third-party host, or if the site URL is not the same everywhere. GitHub Actions runs both on Node 18, 20 and 22 for every push and pull request ([`ci.yml`](.github/workflows/ci.yml)).

## Deployment

The output of `npm run build` is a folder of static files that any static host can serve. The build packages only what a visitor needs, rewrites the site URL, and stamps the service worker so a deploy retires the old offline cache:

```sh
npm run build -- --url https://your.domain/path/    # or: SITE_URL=… npm run build
```

The default URL is the `homepage` in [`package.json`](package.json).

**GitHub Pages** ([`pages.yml`](.github/workflows/pages.yml)). One-time setup: *Settings → Pages → Build and deployment → Source: GitHub Actions*. After that every push to `main` runs the tests and checks, builds with the Pages URL (including a custom domain, if you set one), and deploys.

**Netlify, Cloudflare Pages.** Build command `npm run build`, publish directory `dist`. [`_headers`](_headers) is picked up automatically.

**Vercel.** Build command `npm run build`, output directory `dist`. [`vercel.json`](vercel.json) carries the same headers.

GitHub Pages cannot send custom headers, so there the policy in the `<meta>` tag of `index.html` is what applies (everything except `frame-ancestors`, which only works as a header). `robots.txt` and `sitemap.xml` only take effect at the root of a domain, so on a GitHub Pages project URL they matter once you add a custom domain.

The Content Security Policy is strict (`default-src 'none'`, scripts and styles from the same origin only, no inline script or style). To allow other sites to embed the piece in an iframe, remove `frame-ancestors` and `X-Frame-Options` from the headers files.

## Browser support

Current Chrome, Edge, Firefox and Safari (roughly 2022 and newer): WebGL2, ES modules, private class fields, `<dialog>`. Recording needs `MediaRecorder`; the microphone needs a secure context; compressed share links need `deflate-raw` streams (Safari 16.4+, Chrome 103+, Firefox 113+). Everything degrades gracefully: without WebGL2 the page explains itself and shows a still from the piece.

## Accessibility, privacy and security

- **Light and motion.** A first-visit notice about pulsing light and motion, Calm mode, automatic Calm under `prefers-reduced-motion`, and no UI animation under reduced motion.
- **Keyboard and screen readers.** Every control is a labelled button with a visible focus ring and a shortcut; toggles expose `aria-pressed`; toasts are a polite live region; dialogs are native `<dialog>` elements with focus trapping.
- **Privacy.** No analytics, no cookies, no third-party requests (checked on every build). Shader edits and preferences live in `localStorage` only. The microphone never leaves your device.
- **Security.** Strict CSP, `Permissions-Policy` (microphone and fullscreen for this origin only), `Referrer-Policy: no-referrer`, `nosniff`, COOP, HSTS, and clickjacking protection. Share links are treated as hostile input. See [SECURITY.md](SECURITY.md).

## Inspiration

The additions were chosen after looking at how comparable tools handle the same problems, keeping only what fits a dependency-free, single-page project:

- [Shadertoy](https://www.shadertoy.com/howto): the input uniforms, `mainImage()`, the audio texture layout
- [twigl](https://github.com/doxas/twigl): URL-encoded shaders, GIF/WebM/PNG capture, `backbuffer` feedback
- [glslEditor](https://github.com/patriciogonzalezvivo/glslEditor) (The Book of Shaders): in-place numeric tweaking, file drops, watching the URL hash
- [Shady](https://github.com/fapoli/shady): microphone input, pause with `Space`, the stats overlay
- [Shader Sandbox](https://github.com/composedbymax/Shader-Sandbox): recording, audio reactivity, share links, runtime metrics
- [Inigo Quilez](https://iquilezles.org/articles/palettes/): cosine palettes

Left out on purpose because they need a build step, a server, or heavy dependencies: Monaco/CodeMirror editors, WebGPU, collaborative editing, accounts and galleries, multi-pass tabs, VR and gamepad input.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md), and the [CHANGELOG](CHANGELOG.md) for what changed.

## License

MIT License. See [LICENSE](LICENSE).
