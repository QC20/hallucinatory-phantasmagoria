// A Shadertoy-style shader: no #version and no main(), only mainImage().
// The page wraps it automatically and provides iTime, iResolution, iMouse,
// iFrame, iDate, iChannel0 (microphone) and iChannel1 (previous frame).
// Click and drag to move the glow.
void mainImage(out vec4 fragColor, in vec2 fragCoord) {
	vec2 uv = fragCoord / iResolution.xy;
	vec3 col = .5 + .5 * cos(iTime + uv.xyx + vec3(0, 2, 4));

	vec2 m = iMouse.z > 0. ? iMouse.xy / iResolution.xy : .5 + .25 * vec2(cos(iTime), sin(iTime * 1.3));
	col += .6 * smoothstep(.3, .0, distance(uv, m));

	fragColor = vec4(col, 1.);
}
