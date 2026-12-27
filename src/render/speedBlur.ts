import * as THREE from 'three';

/** The followed car and its nearest neighbours. */
export const MAX_CARS = 4;

/**
 * Final pass: motion blur along the direction of travel, plus a darkening of the
 * edges of vision. The world streaks past while the car being followed stays
 * sharp, so lane edges (parallel to the motion) remain readable.
 */
export class SpeedBlur {
  private target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private scene = new THREE.Scene();
  private camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private viewProj = new THREE.Matrix4();
  readonly u = {
    tColor: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.Texture | null },
    viewProj: { value: this.viewProj },
    invViewProj: { value: new THREE.Matrix4() },
    /** World to car space, half sizes, and how far each car moves during the exposure. */
    carInv: { value: Array.from({ length: MAX_CARS }, () => new THREE.Matrix4()) },
    carHalf: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector3()) },
    carMove: { value: Array.from({ length: MAX_CARS }, () => new THREE.Vector3()) },
    /** How far the camera's subject moves during the exposure. */
    move: { value: new THREE.Vector3() },
    vignette: { value: 0 },
    aspect: { value: 1 },
    /** Fog lying at a height, as seen by the driver: bottom, top, edge, and how far they can see in it. 0 is no fog. */
    fog: { value: new THREE.Vector4(0, 0, 1, 0) },
    fogColor: { value: new THREE.Color() },
    eye: { value: new THREE.Vector3() },
    /** Direction the followed car points, and how hard its lamps light the fog up. */
    beam: { value: new THREE.Vector3(1, 0, 0) },
    time: { value: 0 },
  };

  constructor() {
    this.target.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    this.u.tColor.value = this.target.texture;
    this.u.tDepth.value = this.target.depthTexture;
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
      uniforms: this.u, depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: /* glsl */ `
        #define CARS ${MAX_CARS}
        #define TAPS 6
        varying vec2 vUv;
        uniform sampler2D tColor, tDepth;
        uniform mat4 viewProj, invViewProj, carInv[CARS];
        uniform vec3 carHalf[CARS], carMove[CARS], move;
        uniform float vignette, aspect, time;
        uniform vec4 fog;
        uniform vec3 fogColor, eye, beam;

        float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float noise(vec2 p){
          vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
          return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
        }
        float thick(float y){
          return smoothstep(fog.x - fog.z, fog.x + fog.z, y) * (1. - smoothstep(fog.y - fog.z, fog.y + fog.z, y));
        }
        // Fog between the driver and a point, not between the camera and it: the camera
        // hangs far above, and what matters is how much road the driver has left.
        vec3 murk(vec3 col, vec3 w){
          vec3 way = w - eye;
          float far = length(way);
          if (far > 260.) { way *= 260. / far; far = 260.; }
          float sum = 0.;
          for (int i = 0; i < 6; i++) sum += thick(eye.y + way.y * (float(i) + .5) / 6.);
          // Drifting wisps, so it is not a perfect circle.
          float wisp = noise(w.xz * .09 + time * vec2(.35, .2)) * .6 + noise(w.xz * .23 - time * vec2(.2, .45)) * .4;
          float depth = sum / 6. * far * (.78 + .44 * wisp) * 1.6 / fog.w;
          float through = exp(-depth * depth);
          vec3 c = fogColor * (.92 + .16 * wisp);
          // Headlights light up the fog in front of them.
          vec2 dir = way.xz / max(length(way.xz), .01);
          float cone = smoothstep(.55, .98, dot(dir, normalize(beam.xz)));
          c += vec3(1., .9, .72) * length(beam) * cone * exp(-far / 20.);
          return mix(c, col, through);
        }

        vec3 worldAt(vec2 uv){
          vec4 p = invViewProj * vec4(vec3(uv, texture2D(tDepth, uv).x) * 2. - 1., 1.);
          return p.xyz / p.w;
        }
        // Which car a point belongs to, or -1 for the world.
        int owner(vec3 w){
          for (int i = 0; i < CARS; i++) {
            vec3 l = (carInv[i] * vec4(w, 1.)).xyz;
            if (abs(l.x) < carHalf[i].x && abs(l.z) < carHalf[i].z && l.y > .05 && l.y < carHalf[i].y) return i;
          }
          return -1;
        }
        void main(){
          vec3 w = worldAt(vUv);
          int me = owner(w);
          vec3 own = vec3(0.);
          for (int i = 0; i < CARS; i++) if (i == me) own = carMove[i];
          vec4 q = viewProj * vec4(w + move - own, 1.);
          vec2 d = (q.xy / q.w) * .5 + .5 - vUv;
          vec2 da = d * vec2(aspect, 1.);
          d *= min(1., .075 / max(length(da), 1e-5));
          vec4 col = texture2D(tColor, vUv);
          if (length(d) > .0006) {
            // Interleaved gradient noise hides the individual taps.
            float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) - .5;
            float sum = 1.;
            for (int i = -TAPS; i <= TAPS; i++) {
              vec2 uv = vUv + d * (float(i) + j) / float(TAPS * 2);
              if (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) continue;
              // Never drag car pixels into the road or the other way round.
              if (owner(worldAt(uv)) != me) continue;
              col += texture2D(tColor, uv); sum += 1.;
            }
            col /= sum;
          }
          if (fog.w > 0.) col.rgb = murk(col.rgb, w);
          float r = length((vUv - vec2(.5, .46)) * vec2(min(aspect, 1.5), 1.));
          col.rgb *= 1. - vignette * smoothstep(.32, .95, r);
          gl_FragColor = vec4(col.rgb, 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    quad.frustumCulled = false;
    this.scene.add(quad);
  }

  resize(w: number, h: number) {
    this.target.setSize(w, h);
    this.u.aspect.value = w / h;
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
    renderer.setRenderTarget(this.target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    this.viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.u.invViewProj.value.copy(this.viewProj).invert();
    renderer.render(this.scene, this.camera);
  }
}
