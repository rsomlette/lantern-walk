// base './' makes every asset URL relative, so the build works at any path (e.g. GitHub Pages /<repo>/).
// __ASSET_SIZES__: byte size of every model/texture file, so the loading bar can fill by bytes rather than by file.
import { readdirSync, statSync } from 'node:fs';

const sizes = {};
for (const dir of ['nature', 'kaykit'])
  for (const f of readdirSync(`public/models/${dir}`)) if (/\.(gltf|bin|webp|png|glb)$/.test(f)) sizes[`${dir}/${f}`] = statSync(`public/models/${dir}/${f}`).size;

export default { base: './', define: { __ASSET_SIZES__: JSON.stringify(sizes) } };
