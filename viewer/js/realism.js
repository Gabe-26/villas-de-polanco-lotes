// Photographic assets for the high-quality tier: PBR texture sets (Poly Haven, CC0) for
// the materials, an HDR sky for light and reflections, and a 4K photo of the same sky as
// the background. Phones that can't afford them keep the procedural look ("lite").
import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";

const BASE = new URL("../assets/", import.meta.url).href;

/**
 * Texture key used by the material kit → [file prefix in assets/tex, metres per tile,
 * colour gain]. The gain lifts photos darker than the surface they stand for (the plaster
 * photo is mid-grey; houses are painted white) and tints the grass toward a kept lawn.
 */
export const PBR = {
  plaster: ["plaster", 2.6, [1, 1, 1], true],
  concrete: ["concrete", 2.5, [1.25, 1.24, 1.2]],
  tile: ["roof", 2.4, [1, 1, 1]],
  wood: ["wood", 1.8, [1.25, 0.92, 0.66]],
  paving: ["porch", 1.6, [1.1, 1.05, 1]],
  floor: ["woodfloor", 2.6, [1.08, 1.0, 0.94]],
  bath: ["bathtile", 1.4, [1, 1, 1]],
  // furniture: fabrics keep only their weave (normal + roughness), woods their grain
  upholstery: ["upholstery", 0.45, [1, 1, 1], true, 1.0],
  linenTex: ["linen", 0.6, [1, 1, 1], true, 0.8],
  rugTex: ["rugknit", 0.35, [1, 1, 1], true, 1.2],
  oak: ["oak", 1.4, [1.05, 1, 0.95]],
  walnut: ["walnut", 1.4, [0.72, 0.58, 0.48]],
  asphalt: ["asphalt", 4.5, [0.95, 0.95, 0.95]],
  lawn: ["lawn", 2.4, [0.82, 1.12, 0.62]],
  field: ["lawn", 5.5, [0.84, 1.1, 0.62]],
  sidewalk: ["sidewalk", 2.8, [1.3, 1.28, 1.24]],
};

/**
 * "hq" or "lite". Query ?lite / ?hq overrides; otherwise low memory, few cores or small
 * texture limits mean lite.
 */
export function realismTier(renderer) {
  const q = new URLSearchParams(location.search);
  if (q.has("lite")) return "lite";
  if (q.has("hq")) return "hq";
  const mem = navigator.deviceMemory, cores = navigator.hardwareConcurrency;
  if (mem !== undefined && mem < 4) return "lite";
  if (cores !== undefined && cores < 4) return "lite";
  if (renderer.capabilities.maxTextureSize < 4096) return "lite";
  return "hq";
}

/** Brightest direction of an equirect float image → azimuth φ (radians, three.js equirect convention). */
function sunPhi(img) {
  const { data, width, height } = img;
  let best = -1, bx = 0;
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      if (l > best) { best = l; bx = x; }
    }
  }
  return ((bx + 0.5) / width - 0.5) * Math.PI * 2;
}

/** An image as {data, width, height} (0–255 RGBA), downscaled, for sunPhi. */
function imageData(image, w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(image, 0, 0, w, h);
  return { data: g.getImageData(0, 0, w, h).data, width: w, height: h };
}

/** Average colour of the sky photo just above the horizon (sRGB 0–1), for the fog. */
function horizonColour(image) {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 128;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(image, 0, 0, 256, 128);
  const row = g.getImageData(0, 60, 256, 3).data;
  let r = 0, gg = 0, b = 0;
  for (let i = 0; i < row.length; i += 4) { r += row[i]; gg += row[i + 1]; b += row[i + 2]; }
  const n = row.length / 4;
  return [r / n / 255, gg / n / 255, b / n / 255];
}

/**
 * Load everything for the hq tier. onProgress(0…1). Resolves to
 * {tex: {key: {map, normal, arm}}, envRT, background, sunPhi, horizon, dispose()}.
 */
export async function loadRealism(renderer, onProgress = () => {}) {
  const jobs = Object.keys(PBR).length * 3 + 2;
  let done = 0;
  const tick = () => onProgress(++done / jobs);
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const tl = new THREE.TextureLoader();
  const load = async (url, srgb, metres) => {
    const t = await tl.loadAsync(url);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    if (metres) t.repeat.set(1 / metres, 1 / metres);
    t.anisotropy = aniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    tick();
    return t;
  };
  const texJobs = Object.entries(PBR).map(async ([key, [file, m, gain, plain, nScale]]) => {
    const [map, normal, arm] = await Promise.all([
      load(`${BASE}tex/${file}_diff.jpg`, true, m),
      load(`${BASE}tex/${file}_nor.jpg`, false, m),
      load(`${BASE}tex/${file}_arm.jpg`, false, m),
    ]);
    return [key, { map, normal, arm, gain, plain: !!plain, nScale }];
  });
  const bgJob = (async () => {
    const t = await tl.loadAsync(`${BASE}sky_4k.jpg`);
    t.mapping = THREE.EquirectangularReflectionMapping;
    t.colorSpace = THREE.SRGBColorSpace;
    const horizon = horizonColour(t.image);
    tick();
    return { t, horizon };
  })();
  // HDR sky for light and reflections. Hosts that won't serve .hdr (Claude artifacts) fall
  // back to the sky photo itself: same sky, a little less punch in the light.
  const hdrJob = (async () => {
    try {
      const hdr = await new RGBELoader().setDataType(THREE.FloatType).loadAsync(`${BASE}sky_1k.hdr`);
      hdr.mapping = THREE.EquirectangularReflectionMapping;
      return { hdr, phi: sunPhi(hdr.image) };
    } catch {
      const { t } = await bgJob;
      return { hdr: null, phi: sunPhi(imageData(t.image, 512, 256)) };
    }
  })();
  const [texList, sky, { t: background, horizon }] = await Promise.all([Promise.all(texJobs), hdrJob, bgJob]);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envRT = pmrem.fromEquirectangular(sky.hdr || background);
  pmrem.dispose();
  tick();
  const hdr = sky.hdr, phi = sky.phi;
  const tex = Object.fromEntries(texList);
  return {
    tex, envRT, background, sunPhi: phi, horizon,
    hdr: hdr || background, // the path tracer's environment (equirect)
    dispose() {
      for (const s of Object.values(tex)) for (const t of [s.map, s.normal, s.arm]) t.dispose();
      envRT.dispose();
      if (hdr) hdr.dispose();
      background.dispose();
    },
  };
}
