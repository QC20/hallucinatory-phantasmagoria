# Hallucinatory Phantasmagoria

A real-time generative shader experience that transforms your browser into an infinite, breathing abstract landscape. Built entirely with WebGL2, the project renders complex procedural forms directly on the GPU through fragment shader computations, creating saturated dreamlike patterns that evolve continuously across the screen.

## What It Does

The experience maps screen-space coordinates into a logarithmic-polar domain, then applies a series of mathematical transformations including folding, distortion, and time-based rotations. The result is a looping visual field where geometric patterns ripple and breathe, their colors derived from procedural hue functions and luminance-based tone mapping.

Everything happens in real-time on your graphics card. No pre-rendered assets, no image files. Just mathematics and light.

## The Mathematics Behind It

At the core of the rendering pipeline sits a coordinate transformation that converts Cartesian screen positions into logarithmic-polar space. This transformation allows the shader to create infinite recursive patterns from finite screen coordinates.

```glsl
float d = length(uv) / MN;
uv = vec2(log(d), 0.205 + atan(uv.x, uv.y)) * 8.0 / PI;
```

The logarithm of the distance creates a radial scaling effect where patterns appear to zoom infinitely inward or outward. The arctangent component wraps angular information around this radial axis, establishing the rotational symmetry you see in the forms.

Time drives multiple transformation layers. A rotation matrix modulates with both sine and exponential functions:

```glsl
uv *= mat2(cos(sin(T*0.2) - vec4(0,11,33,0))) * exp(cos(T)*0.321) * (0.7 + 0.5*cos(T*0.5));
```

This creates the breathing, pulsing quality as geometric forms expand and contract. The multiplication by different phase-shifted cosine values ensures the scaling never settles into a simple periodic loop.

Color generation uses a custom hue function that maps scalar values to RGB through phase-shifted sine waves:

```glsl
#define hue(a) (0.5 + 0.5*sin(PI*(a) + vec3(1,2,3)))
```

This produces saturated colors across the spectrum without requiring lookup tables or color space conversions. The final color passes through a hyperbolic tangent function for tone mapping, compressing the dynamic range while preserving the vivid saturation.

<div align="center">
  <img src="https://images.ctfassets.net/3prze68gbwl1/assetglossary-17su9wok1ui0z7w/c4e7d5afe82efc6a8d2c32b0e5d1b2fa/what-is-a-fragment-shader.jpeg" alt="Fragment shader visualization" width="600"/>
  <p><em>Fragment shaders process each pixel independently, enabling parallel computation of complex visual effects</em></p>
</div>

## Controls

Move the pointer or press any key and the control bar appears in the top-right corner. After a few idle seconds it fades away again, so the piece can be watched uninterrupted. Every button also has a keyboard shortcut; press `?` in the app to see them all.

| Key | Action |
| --- | --- |
| `Space` | Pause / resume |
| `←` `→` | Seek 1 second (`Shift` for 5 seconds) |
| `Home` | Restart time |
| `E` or `Ctrl`+`L` | Show / hide the shader editor |
| `F` | Fullscreen |
| `S` | Save a PNG screenshot |
| `R` | Start / stop a WebM recording |
| `M` | Microphone on / off |
| `C` | Copy a link that contains the current shader |
| `I` | Stats overlay (FPS, frame time, resolution, time) |
| `?` | Help |

The 1️⃣ / 2️⃣ button switches between full and half resolution, which is the quickest way to win back frame rate on heavy shaders or very large screens. The ⏮ button resets the shader to the original and restarts time.

## Live Shader Editor

Press `E` or `Ctrl+L` to toggle the built-in GLSL editor. The interface provides syntax-aware editing with auto-indentation, tab handling, and real-time error reporting. When you modify the shader source, changes compile and deploy to the GPU with debounced hot-reload, letting you experiment with the mathematics while the experience runs. A shader that fails to compile never replaces the one that is running, so a typo cannot blank the screen.

The editor tracks cursor position to maintain proper scroll state even as you insert line breaks or indentation. Error messages display with line-number precision, and a visual indicator points to the problematic line in your source.

| Key (in the editor) | Action |
| --- | --- |
| `Ctrl+Enter` | Compile right now instead of waiting for the debounce |
| `Alt+↑` / `Alt+↓` | Nudge the number under the cursor by one unit of its last decimal place (`Shift` for ten). `0.205` becomes `0.206`, `.5` becomes `.6`, `33` becomes `34` |
| `Ctrl+S` | Download the source as a `.glsl` file |
| `Esc` | Close the editor |

You can also drag a `.glsl` / `.frag` file onto the page to load it.

Shader state persists to localStorage, so your modifications survive page reloads. A toast tells you when edits were restored, and the ⏮ button returns to the original. An unmodified shader is never stored, which means that changes you make to `src/shaders/fragment.glsl` on disk always show up. This makes it practical to develop and refine shaders entirely within the browser environment.

## Sharing, Capture and Audio

**Share links.** Press `C` (or 🔗) and the whole shader is compressed into the URL fragment and copied to your clipboard: `index.html#s=…`. There is no server involved; the default shader becomes a link of roughly 1,400 characters. Opening such a link loads that shader, and while you edit it the address bar keeps up, so the URL is always the current document and survives reloads. Your own saved shader is left alone in that mode.

**Screenshots and video.** `S` saves a PNG, `R` records a WebM (MP4 where that is all the browser offers) at the current canvas size. Frames are composited on black first, because the shader writes transparent border and watermark pixels that would otherwise be lost. Recordings are video only.

**Microphone.** Press `M` to feed the microphone into the shader. The raw signal is analysed (no echo cancellation or gain control) and never played back. See `audio` and `audioLevels` below. Browsers only allow this on `https://` or `localhost`.

## Shader Inputs

A plain GLSL ES 3.00 shader (`#version 300 es`) can declare any of these uniforms. Unused ones cost nothing.

| Uniform | Type | Meaning |
| --- | --- | --- |
| `time` | `float` | Seconds on the animation clock. Honours pause and seek, and never jumps when you recompile |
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

### Shadertoy shaders

Source with a `mainImage()` function and neither `#version` nor `main()` is wrapped automatically, so most Shadertoy shaders run when pasted into the editor. Error line numbers still refer to your own code. Provided: `iResolution` (vec3), `iTime`, `iTimeDelta`, `iFrame`, `iFrameRate`, `iMouse` (with Shadertoy's drag and click conventions), `iDate`, `iSampleRate`, `iChannelResolution`, `iChannelTime`, plus:

- `iChannel0` is the microphone texture (same layout as Shadertoy's audio input)
- `iChannel1` is the previous frame
- `iChannel2` and `iChannel3` are black

Multi-pass buffers, video, webcam, cubemaps and sound shaders are not supported.

### Examples

`src/shaders/examples/` holds three shaders that show the newer inputs. Drag one onto the page, or paste it into the editor.

- `feedback-trails.glsl` uses `backbuffer` for video-feedback trails; drag to paint
- `audio-bars.glsl` is a spectrum and waveform visualiser; press `M`
- `shadertoy-plasma.glsl` is a `mainImage()` shader

## Customization Possibilities

You can reshape the entire visual character by modifying key parameters in the fragment shader. Here are some starting points (with the editor open, `Alt+↑/↓` changes these numbers without typing):

**Time scaling** affects how quickly patterns evolve. Change `T*1.5` to `T*0.5` for slower, more meditative motion. Increase it to `T*3.0` for rapid morphing forms.

**Rotation matrices** determine how the coordinate space twists and folds. The current implementation uses `cos(sin(T*0.2) - vec4(0,11,33,0))`. Try replacing this with `cos(T + vec4(0,11,33,0))` for smoother, more predictable rotations. Or use `cos(T*T*0.1 - vec4(0,11,33,0))` for accelerating temporal dynamics.

**Color mapping** can shift entirely by modifying the hue function input. The current `hue(l*l - T*0.5)` creates colors that pulse with the geometric forms. Change it to `hue(l + T)` for colors that sweep through the spectrum independently of the geometry. Using `hue(atan(uv.x, uv.y))` would map colors radially around the center point.

**Domain repetition** is controlled by the modulo operation `mod(uv, 2.0) - 1.0`. Changing the 2.0 to 4.0 doubles the size of the repeated cells, creating larger, more expansive patterns. Values below 1.0 create dense, intricate tiling.

**Vignette intensity** affects the edge darkening. The current power value of 0.3 in `pow(vig, 0.3)` creates a subtle gradient. Increase it to 0.8 for sharper falloff, or reduce it to 0.1 for barely perceptible edge dimming.

**Audio reactivity** needs one new uniform. Declare `uniform vec3 audioLevels;`, press `M`, and for example replace the breathing term `exp(cos(T)*0.321)` with `exp(cos(T)*0.321 + audioLevels.x)` so that the bass pushes the forms outward.

These aren't just parameter tweaks. Each modification reshapes the mathematical relationships that generate the forms, leading to genuinely different visual systems. A simple change to the rotation matrix phase can transform smooth spirals into jagged crystalline structures.

<div align="center">
  <img src="https://uploads-ssl.webflow.com/6009ec8cda7f305645c9d91b/637a851a93c6e27e2c8e29ad_60b9f3de1cf3eb3d75e6c53e_Screen%2520Shot%25202021-06-03%2520at%25207.18.54%2520PM-p-1080.png" alt="Shader art examples showing different mathematical transformations" width="600"/>
  <p><em>Different mathematical transformations create vastly different visual systems from the same rendering pipeline</em></p>
</div>

## Technical Architecture

The project separates concerns across several specialized classes:

**Renderer** manages the WebGL2 context, compiles shaders, and drives the render loop. A new shader is compiled and linked on the side and only replaces the running program when both succeed; otherwise the compiler log is returned so the editor can show it. It also owns the audio texture, the optional feedback buffers, and the Shadertoy wrapper.

**PointerHandler** normalizes mouse and touch input into the shader's coordinate system. It maintains a map of active pointers for multi-touch support, calculates movement deltas for interactive effects, and keeps a Shadertoy-style `iMouse`. Drags that leave the canvas keep tracking.

**Editor** provides the GLSL editing environment with keyboard handling for indentation, line breaks, tab management, and number nudging. It uses DOM measurement to position error indicators at the correct line offsets. Compiler output is always rendered as text, never as HTML.

**Store** persists shader source to localStorage using base64-encoded keys derived from the page location (without the `#` fragment). This allows multiple shader projects to coexist without namespace collisions. If localStorage is blocked, it falls back to memory.

Two small modules sit next to `script.js`: `share.js` turns a shader into a URL fragment and back (with a size cap so a hostile link cannot inflate into memory), and `media.js` holds the PNG/WebM capture and the microphone analysis.

The render loop runs through requestAnimationFrame on its own animation clock, so pausing, seeking and recompiling never make time jump. It also survives a lost GPU context.

## Running Locally

The page loads its shader with `fetch()`, which browsers block for files opened straight from disk (`file://`). Serve the folder with any static server, for example:

```sh
python3 -m http.server 8000
```

and open `http://localhost:8000`. There is no build process and there are no dependencies. The experience runs entirely client-side. (If you do open `index.html` from disk, the page tells you this and falls back to a plain gradient.)

If you want to work with the repository: `git clone https://github.com/ionas/hallucinatory-phantasmagoria.git`

## Inspiration

The additions were chosen after looking at how comparable tools handle the same problems, keeping only what fits a dependency-free, single-page project:

- [Shadertoy](https://www.shadertoy.com/howto): the input uniforms, `mainImage()`, the audio texture layout
- [twigl](https://github.com/doxas/twigl): URL-encoded shaders, GIF/WebM/PNG capture, `backbuffer` feedback
- [glslEditor](https://github.com/patriciogonzalezvivo/glslEditor) (The Book of Shaders): in-place numeric tweaking, file drops, watching the URL hash
- [Shady](https://github.com/fapoli/shady): microphone input, pause with `Space`, the stats overlay
- [Shader Sandbox](https://github.com/composedbymax/Shader-Sandbox): recording, audio reactivity, share links, runtime metrics

Left out on purpose because they need a build step, a server, or heavy dependencies: Monaco/CodeMirror editors, WebGPU, collaborative editing, accounts and galleries, multi-pass tabs, VR and gamepad input.

## License

MIT License - see LICENSE file for details.
