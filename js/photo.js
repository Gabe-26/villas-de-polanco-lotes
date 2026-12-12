// "Foto realista": a path-traced still of the current view (three-gpu-pathtracer). Light
// is simulated bouncing between surfaces the way film renderers do, so a few seconds of
// sampling give soft shadows, sky light and reflections a live view can't afford.
// The tracer does not read InstancedMesh, so plants are expanded into plain meshes first,
// and it needs the equirect HDR (not the prefiltered PMREM) as its environment.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

/**
 * Next animation frame, or a short timer when frames don't come (page in the background,
 * embedded views that pause rendering): the photo keeps going either way.
 */
function nextFrame() {
  return new Promise((r) => {
    let done = false;
    const go = () => { if (!done) { done = true; r(); } };
    requestAnimationFrame(go);
    setTimeout(go, 50);
  });
}

function expandInstances(scene) {
  const added = [], hidden = [];
  const m = new THREE.Matrix4();
  scene.traverseVisible((o) => {
    if (!o.isInstancedMesh || !o.count) return;
    const parts = [];
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      parts.push(o.geometry.clone().applyMatrix4(m));
    }
    const geo = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, o.material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(o.matrix);
    mesh.castShadow = o.castShadow; mesh.receiveShadow = o.receiveShadow;
    o.parent.add(mesh);
    added.push(mesh);
    hidden.push(o);
  });
  for (const o of hidden) o.visible = false;
  scene.updateMatrixWorld(true);
  return () => {
    for (const mesh of added) { mesh.removeFromParent(); mesh.geometry.dispose(); }
    for (const o of hidden) o.visible = true;
  };
}

/**
 * Trace the scene as seen by `camera`. opts: samples (target), env (equirect HDR texture),
 * onProgress(0…1). Returns {done: Promise<string jpeg dataURL>, stop()} — stop() finishes
 * early with the samples gathered so far.
 */
export function tracePhoto(renderer, scene, camera, { samples = 200, maxSeconds = 40, env, onProgress = () => {} } = {}) {
  let stopped = false, cancelled = false;
  const done = (async () => {
    const { WebGLPathTracer, DenoiseMaterial } = await import("three-gpu-pathtracer");
    const restore = expandInstances(scene);
    const prevEnv = scene.environment, prevFog = scene.fog;
    if (env) scene.environment = env;
    scene.fog = null;
    const pt = new WebGLPathTracer(renderer);
    try {
      pt.renderDelay = 0;
      pt.minSamples = 0;
      pt.fadeDuration = 0;
      pt.rasterizeScene = false;
      pt.bounces = 5;
      pt.filterGlossyFactor = 0.5;
      pt.tiles.set(2, 2);
      await nextFrame(); // let the progress card paint first
      pt.setScene(scene, camera); // builds the BVH on this thread (a second or two)
      let url = null;
      const t0 = performance.now();
      while (!cancelled) {
        pt.renderSample();
        // done at the sample target or the time budget (slow devices), whichever is first
        const k = Math.min(1, Math.max(pt.samples / samples, (performance.now() - t0) / 1000 / maxSeconds));
        onProgress(k);
        if (k >= 1 || (stopped && pt.samples >= 1)) {
          // final frame through an edge-aware denoiser (smooths grain, keeps edges)
          const dm = new DenoiseMaterial({
            map: pt.target.texture, blending: THREE.NoBlending,
            premultipliedAlpha: renderer.getContextAttributes().premultipliedAlpha,
          });
          dm.sigma = 2.6; dm.kSigma = 1.0; dm.threshold = 0.09;
          const quad = new FullScreenQuad(dm);
          renderer.setRenderTarget(null);
          quad.render(renderer);
          url = renderer.domElement.toDataURL("image/jpeg", 0.92); // same task as the draw
          quad.dispose(); dm.dispose();
          break;
        }
        await nextFrame();
      }
      return url;
    } finally {
      try { pt.dispose(); } catch { /* a failed setup leaves parts unbuilt */ }
      scene.environment = prevEnv;
      scene.fog = prevFog;
      restore();
    }
  })();
  return {
    done,
    stop() { stopped = true; },
    cancel() { cancelled = true; },
  };
}
