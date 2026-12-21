#version 300 es
// A small shader that plugs into the Director. It writes none of its own motion: the roll,
// the travel, the colours and the number of arms all come from the dream, so this
// one never repeats either, and it changes scene (with the wipe) exactly when the dream does.
//
//   dreamFlow     x camera roll (rad) · y travel (cells) · z colour phase
//   dreamScene[2] x arms: scene 0 is the one leaving, scene 1 the one arriving
//   dreamPalette  a, b, c, d of a cosine palette per scene
//   dreamBlend    0..1, the wipe from scene 0 to scene 1
precision highp float;
out vec4 O;
uniform float time;
uniform vec2 resolution;
uniform vec4 dreamFlow;
uniform vec4 dreamShape;
uniform vec4 dreamScene[2];
uniform vec3 dreamPalette[8];
uniform float dreamBlend;

#define TAU 6.2831853

vec3 pal(int s, float x) {
	return max(vec3(0), dreamPalette[s*4] + dreamPalette[s*4+1]*cos(TAU*(dreamPalette[s*4+2]*x + dreamPalette[s*4+3])));
}

// Rings in log-radius, broken into `arms` petals around the circle.
vec3 scene(vec2 p, int s) {
	float arms = dreamScene[s].x;
	float r = log(length(p));
	float a = atan(p.y, p.x);
	float petals = .5 + .5*cos(arms*a + 3.*sin(r*3. + dreamFlow.z));
	float rings = .5 + .5*cos(TAU*(r*arms/TAU*2. - dreamFlow.y*.5));
	float shape = pow(petals*rings, 1.5);
	float glow = dreamShape.w*.05/(abs(rings - .5) + .02);
	// a*4/TAU changes by exactly 4 around the circle, a whole number of periods for every palette, so there is no seam
	return pal(s, r + a*4./TAU + dreamFlow.z) * (shape*1.4 + glow);
}

void main() {
	vec2 p = (gl_FragCoord.xy - .5*resolution)/min(resolution.x, resolution.y);
	float c = cos(dreamFlow.x), s = sin(dreamFlow.x);
	p = mat2(c, -s, s, c)*p;
	vec3 col = scene(p, 0);
	if (dreamBlend > 0.) {
		float reveal = smoothstep(dreamBlend*1.6 - .25, dreamBlend*1.6, length(p));
		col = mix(scene(p, 1), col, reveal);
	}
	col *= 1. - .6*smoothstep(.4, 1.1, length(p));
	O = vec4(pow(col, vec3(.8)), 1.);
}
