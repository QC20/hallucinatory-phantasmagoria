# Contributing

Thanks for looking. This is a small, dependency-free project and it is meant to stay that way: plain files and ES modules, no bundler, no runtime dependencies.

## Setup

```sh
git clone https://github.com/QC20/hallucinatory-phantasmagoria.git
cd hallucinatory-phantasmagoria
npm start            # http://127.0.0.1:8000, with the production security headers
```

Node 18.18 or newer is needed for the tooling only. Nothing is installed.

## Before you open a pull request

```sh
npm run verify       # tests, repository checks, and a build
```

CI runs the same on Node 18, 20 and 22. Please also open the app in a browser and look at your change: most of what matters here is visual, and no test can tell you whether a palette is beautiful. If you change the look, include a link to a moment that shows it (press `C` in the app) or a screenshot.

## Conventions

- Two-space indent, no semicolons, single quotes in JavaScript (see `.editorconfig`). GLSL uses tabs.
- Keep `director.js` free of DOM and WebGL so it stays unit-testable.
- No inline `<script>` or `style=""`: the Content Security Policy forbids them. Set styles through classes or `element.style.property`.
- No third-party requests of any kind. `npm run check` fails the build if a runtime file mentions another host.
- User-facing text should be plain and kind. Describe what happened and what to do next.

## Common changes

**Add a colour family.** Add an entry to `PALETTES` in `src/javascript/director.js`. Keep every channel non-negative (`a ≥ b`), keep `c` a multiple of ¼, and look at it: the shader squares and square-roots colour, so a palette only reads as a colour when its channels really differ. The tests check the arithmetic; your eyes check the rest.

**Change how the dream moves.** The velocity fields are in the "velocity → position" block of `at()` in `director.js`; the tile's drift is in the block below it. The continuity test will tell you if a change makes something jump between frames.

**Add a shader uniform.** Declare it in `fragment.glsl`, add its name to `#UNIFORMS` in `renderer.js`, upload it in `render()`, and document it in the README. The contract test fails if any of those is missing.

**Add a file the page needs.** Add it to `PRECACHE` in `sw.js` so it works offline. `npm run check` fails if you forget.

## Releasing

1. Bump `version` in `package.json` and add a matching `## [x.y.z]` entry to `CHANGELOG.md` (`npm run check` verifies this).
2. `npm run verify`.
3. Merge to `main`. The Pages workflow builds, checks and deploys.
4. Tag the release: `git tag vX.Y.Z && git push --tags`.
