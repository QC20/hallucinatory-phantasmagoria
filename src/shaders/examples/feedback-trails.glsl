#version 300 es
// Video feedback: every frame re-reads the previous one through `backbuffer`,
// shrinks and twists it a little, fades it, and stamps something new on top.
// Drag on the canvas to paint with the pointer.
precision highp float;
out vec4 O;
uniform float time;
uniform vec2 resolution;
uniform vec2 touch;
uniform sampler2D backbuffer;

void main() {
	float mn = min(resolution.x, resolution.y);
	vec2 uv = gl_FragCoord.xy / resolution;
	vec2 p = (gl_FragCoord.xy - .5 * resolution) / mn;

	float a = .012 * sin(time * .3);
	mat2 r = mat2(cos(a), -sin(a), sin(a), cos(a));
	vec3 prev = texture(backbuffer, r * (uv - .5) * .996 + .5).rgb * .985;

	vec2 e = .28 * vec2(cos(time * 1.1), sin(time * 1.7));
	vec3 col = (.5 + .5 * cos(time + vec3(0, 2, 4))) * smoothstep(.06, .0, length(p - e));
	if (touch != vec2(0)) {
		col += smoothstep(.05, .0, length((gl_FragCoord.xy - touch) / mn));
	}
	O = vec4(max(prev, col), 1);
}
