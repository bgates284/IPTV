// A post-processing step for the 3D games' glow (bloom). One pixel that comes out of a shader as "not a number"
// or infinite (a rounding slip in an effect, or very bright effects stacked past what the half-precision buffer
// holds) is harmless on its own, but the glow blurs it across large blocks and the screen flashes black for a
// frame. This replaces such pixels with black and caps very bright ones before the glow sees them.
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";

export function cleanPass(limit = 64) {
  return new ShaderPass({
    uniforms: { tDiffuse: { value: null }, limit: { value: limit } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform sampler2D tDiffuse; uniform float limit; varying vec2 vUv;
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        float s = c.r + c.g + c.b + c.a;
        // NaN fails every comparison, so "not below the limit" catches it as well as infinity.
        if (isnan(s) || isinf(s) || !(s < limit * 4.0)) c = all(lessThan(c, vec4(limit))) ? c : vec4(0.0, 0.0, 0.0, 1.0);
        gl_FragColor = vec4(clamp(c.rgb, 0.0, limit), clamp(c.a, 0.0, 1.0));
      }`,
  });
}
