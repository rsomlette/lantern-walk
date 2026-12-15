// Post chain: RenderPass -> depth of field (desktop) -> EffectPass(bloom, vignette, AgX tone mapping, grain) -> SMAA.
// HDR buffers so emissives > 1 bloom. Depth of field keeps the mage sharp and softens the far forest into bokeh (a
// toy-diorama look); phones skip it to save GPU time.
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, DepthOfFieldEffect, BloomEffect, VignetteEffect, ToneMappingEffect, ToneMappingMode, NoiseEffect, SMAAEffect } from 'postprocessing';

export function buildPost(renderer, scene, camera, { dof: useDof = true } = {}) {
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
  composer.addPass(new RenderPass(scene, camera));
  let dof = null;
  if (useDof) {   // focus follows dof.target (set to the mage each frame); sharp out to ~20 m, only the far forest softens
    dof = new DepthOfFieldEffect(camera, { focusDistance: 6.5, focusRange: 16, bokehScale: 1.8, resolutionScale: 0.5 });
    dof.target = new THREE.Vector3();
    composer.addPass(new EffectPass(camera, dof));
  }
  const bloom = new BloomEffect({ mipmapBlur: true, intensity: 1.4, luminanceThreshold: 0.55, luminanceSmoothing: 0.2, radius: 0.75 });
  const vignette = new VignetteEffect({ darkness: 0.55, offset: 0.3 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  const grain = new NoiseEffect({ premultiply: true }); grain.blendMode.opacity.value = 0.04;
  composer.addPass(new EffectPass(camera, bloom, vignette, tone, grain));
  composer.addPass(new EffectPass(camera, new SMAAEffect()));
  return { composer, bloom, vignette, dof };
}
