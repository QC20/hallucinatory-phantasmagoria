#version 300 es
// Microphone visualiser. Press M (or the 🎤 button) to switch the microphone on.
//   audio        sampler2D, 512 x 2: row 0 = spectrum, row 1 = waveform
//   audioLevels  vec3: low / mid / high band energy, 0..1
precision highp float;
out vec4 O;
uniform float time;
uniform vec2 resolution;
uniform sampler2D audio;
uniform vec3 audioLevels;

void main() {
	vec2 uv = gl_FragCoord.xy / resolution;
	float spectrum = texture(audio, vec2(uv.x, .25)).r;
	float wave = texture(audio, vec2(uv.x, .75)).r;

	vec3 tint = .5 + .5 * cos(6.2831 * (uv.x + time * .05 + vec3(0, .33, .67)));
	vec3 col = tint * step(uv.y, spectrum);
	col += smoothstep(.012, .0, abs(uv.y - wave));
	col += audioLevels * (1. - uv.y) * .35;
	O = vec4(col, 1);
}
