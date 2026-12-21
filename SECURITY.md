# Security policy

## Supported versions

Only the latest release (the `main` branch and the version in `package.json`) receives fixes.

## Reporting a vulnerability

Please report security problems privately, not in a public issue. Use GitHub's private vulnerability reporting: the **Security** tab of this repository, then **Report a vulnerability**. If that option is not available, open an issue that says you have a security report and asks for a private way to send it, without including the details.

You can expect an acknowledgement within a few days. Please give a reasonable time to fix the problem before disclosing it publicly.

## What is in scope

This is a static site with no server, no accounts and no stored user data, so the interesting surface is the browser:

- **Share links** (`#d=`, `#t=`, `#s=`, `#r=`) are decoded from the address bar and are untrusted input. They are size-capped (decompression bombs are refused), numbers are validated, and a shader is only ever treated as text. Anything that lets a crafted link run script, exceed those limits, or read or write another origin's data is in scope.
- **The shader editor** renders compiler output as text, never as HTML. Anything that breaks that is in scope.
- **The Content Security Policy** (`index.html`, `_headers`, `vercel.json`) is deliberately strict: no inline script or style, same-origin only. A way around it is in scope.
- **The service worker** only handles same-origin GET requests and reads and writes the browser's own cache.

## How the project helps itself

`npm run check` fails the build when the CSP differs between its three copies, when it gains `unsafe-inline`, `unsafe-eval` or a wildcard, or when any runtime file references a third-party host. The shader is compiled by the browser's own GLSL compiler on the visitor's device; no user shader is ever sent anywhere.
