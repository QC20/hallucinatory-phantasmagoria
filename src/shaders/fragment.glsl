#version 300 es
// Hallucinatory Phantasmagoria
//
// A log-polar tunnel of rounded tiles. The page's Director feeds this shader a
// seeded score (the dream* uniforms) so that the arms, spiral, palette, tile
// shape and motion keep changing and never come back. Delete any of them and
// replace it with a constant to freeze that part of the dream.
precision highp float;
out vec4 O;
uniform float time;
uniform vec2 resolution;

uniform vec4 dreamFlow;       // x camera roll (rad) · y travel (cells) · z colour phase · w filament phase (rad)
uniform vec4 dreamShape;      // x tile roundness (1 diamond, 2 disc, 8+ square) · y tile size · z edge softness · w glow
uniform vec4 dreamDetail;     // x filament frequency · y melt · z melt scale · w wobble phase (rad)
uniform vec2 dreamLook;       // vanishing point offset, in screen heights
uniform vec4 dreamScene[2];   // x arms · y spiral twist · z filament harmonic · w unused      (scene 0 = leaving, 1 = arriving)
uniform vec3 dreamPalette[8]; // a, b, c, d of a cosine palette, for each scene
uniform float dreamBlend;     // 0..1 wipe from scene 0 to scene 1, growing out of the vanishing point
uniform vec3 audioLevels;     // microphone low / mid / high, 0 when the microphone is off

#define FC gl_FragCoord.xy
#define R resolution
#define T time
#define MN min(R.x,R.y)
#define S smoothstep
#define PI radians(180.)
#define lum(a) dot(a,vec3(.21,.71,.07))
#define hue(a)(.5+.5*sin(PI*(a)+vec3(1,2,3)))

// The three little squares of the signature, bottom right.
vec3 watermark() {
	vec3 col=vec3(0);
	float rel=R.x/R.y;
	vec2 z=FC/R;
	z.x*=rel;
	z.x-=rel;
	z+=vec2(.1,-.1);
	float j=.025, id=round(z.y/j);
	z.y-=clamp(round(z.y/j),-1.,1.)*j;
	float bx=max(abs(z.x),abs(z.y)), rect=step(bx,.01), frame=rect-step(bx,.008);
	return clamp(mix(col,rect*hue(cos(T*.2)-id*PI*2.),mix(frame,rect,.5)),.0,1.);
}

// Cosine palette of scene s. The original piece's hue() is one of them ("Phantasm").
// Clamped at zero: the callers take square roots, and one NaN pixel poisons everything it is mixed into.
vec3 pal(int s, float x) {
	return max(vec3(0), dreamPalette[s*4] + dreamPalette[s*4+1]*cos(2.*PI*(dreamPalette[s*4+2]*x + dreamPalette[s*4+3])));
}

// One scene of the dream. `uv` is the view in uv units (2 * pixels - resolution), `st` the same in screen heights.
vec3 tunnel(vec2 uv, vec2 st, int s) {
	vec4 sc = dreamScene[s];
	float arms = sc.x, twist = 2.*sc.y/arms, ky = PI*sc.z/arms;
	float q = dreamShape.x;
	float size = dreamShape.y + .07*audioLevels.y;
	float glow = dreamShape.w*(1. + 1.5*audioLevels.x);

	float d = length(uv)/MN;
	uv = vec2(log(d), .205+atan(uv.x,uv.y))*arms/PI;
	// melt: the tiles sag and swell. Whole-number harmonics around the ring keep it seamless.
	float m = max(1., floor(dreamDetail.z*arms/PI + .5));
	uv += dreamDetail.y*(1. + audioLevels.z)*vec2(
		sin(uv.y*PI*m/arms + T*.31) + .5*sin(uv.y*PI*m*2./arms - T*.47),
		sin(uv.x*dreamDetail.z*1.3 - T*.23));
	vec2 p=uv;
	uv.x+=floor(uv.y*.5)*twist-dreamFlow.y;
	uv=mod(uv,2.)-1.;
	// the original's wobble of 30 waves, rounded to a whole number per lap so it has no seam
	p+=sin(dreamDetail.w-p*vec2(10,PI*floor(30.*arms/PI+.5)/arms))*.01;

	// The tile is a superellipse. Its roundness q drifts: 1 is a diamond, 2 a disc, 8 the original squircle.
	vec2 a=pow(abs(uv),vec2(q));
	float l=pow(a.x+a.y,8./q);
	vec2 w=pow(abs(uv),vec2(4.));
	l=abs(d-(1.-S(-dreamShape.z,0.,l-size)));
	vec3 col=pal(s,l*l-dreamFlow.z);
	col=tanh(col*col)/(.01+glow*lum(vec3(distance(cos(p.x*dreamDetail.x-dreamFlow.w),sin(p.y*ky)))));
	col=sqrt(col);
	// The original divides by dot(p,4.5*p), whose angular part (p.y) jumps at the ring's seam. Swap p.y*p.y for
	// a periodic twin that agrees with it near the top, so the light leak stays and the seam goes.
	float pp=p.x*p.x+2.*(1.-cos(p.y*PI/arms))*arms*arms/(PI*PI);
	l=dot(w/(4.5*pp)-.9,st);
	return mix(2.*sqrt(pal(s,.1+l)/max(l*l*l*l,.1)),col,S(-.5,.5,length(st)));
}

void main() {
	vec3 wm=watermark();
	O=vec4(wm,0);
	vec3 bg=vec3(.08);
	vec2 uv=2.*FC-R, st=(FC-.5*R)/MN;
	float bs=MN*.05;
	if ((R.x>R.y) && (abs(st.x)>1. || abs(st.y)>.5)) {
		O=max(O,vec4(bg,0));
		return;
	}
	// camera: move the vanishing point, then roll
	uv-=2.*MN*dreamLook;
	float c=cos(dreamFlow.x), n=sin(dreamFlow.x);
	uv=vec2(c*uv.x-n*uv.y, n*uv.x+c*uv.y);

	vec3 col=tunnel(uv,st,0);
	vec3 flare=vec3(0);
	if (dreamBlend>0.) {
		// The next scene grows out of the vanishing point as a ragged, glowing ring.
		float rho=max(0.,length(st)/(.5*length(R)/MN)+.035*sin(6.*atan(st.x,st.y)+T*.7));
		float f=dreamBlend*1.32, feather=.12;
		col=mix(col,tunnel(uv,st,1),1.-S(f-feather,f,rho));
		flare=S(feather,0.,abs(rho-f+feather*.5))*sin(PI*dreamBlend)*pal(1,rho-dreamFlow.z);
	}
	col/=4.;
	col+=.35*flare;
	col=mix(vec3(.85),col,mix(.6,1.,fract(sin(dot(st, vec2(12.9898,78.233)))*345678.)));
	col=max(col,.1);
	col=mix(col,vec3(1),S(1e-5,-1e-2,dot(st,st)));
	// vignette
	vec2 v=FC/R;
	v*=1.-v.yx;
	float vig=v.x*v.y*25.;
	vig=S(.0,1.,pow(vig,.3));
	col=mix(vec3(lum(col)),col,vig);
	col=mix(vec3(0),col,vig);
	col*=vec3(1.2*lum(col));
	col=sqrt(col);
	if (R.x>R.y) {
		if (FC.x > R.x-bs || FC.x < bs || FC.y > R.y-bs || FC.y < bs) {
			O=max(O,vec4(bg,0));
			return;
		}
	}
	col=max(col,wm);
	O=vec4(col,1);
}
