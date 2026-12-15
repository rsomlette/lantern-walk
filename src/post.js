// Post chain: RenderPass -> EffectPass(bloom, vignette, AgX tone mapping, grain) -> SMAA. HDR buffers so emissives > 1 bloom.
import * as THREE from 'three';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, VignetteEffect, ToneMappingEffect, ToneMappingMode, NoiseEffect, SMAAEffect } from 'postprocessing';

export function buildPost(renderer, scene, camera) {
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType });
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new BloomEffect({ mipmapBlur: true, intensity: 1.4, luminanceThreshold: 0.55, luminanceSmoothing: 0.2, radius: 0.75 });
  const vignette = new VignetteEffect({ darkness: 0.55, offset: 0.3 });
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  const grain = new NoiseEffect({ premultiply: true }); grain.blendMode.opacity.value = 0.04;
  composer.addPass(new EffectPass(camera, bloom, vignette, tone, grain));
  composer.addPass(new EffectPass(camera, new SMAAEffect()));
  return { composer, bloom, vignette };
}
