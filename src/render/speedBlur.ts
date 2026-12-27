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
        uniform float vignette, aspect;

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
