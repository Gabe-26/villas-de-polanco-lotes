// One shared, memoised WebGL probe. The probe's context is released at once
// (WEBGL_lose_context) so it never counts against the browser's live-context cap,
// which would otherwise evict the 3D renderer's context.
let cached = null;

/** WebGL usable here? `?nowebgl` forces "no" (used by the checks). */
export function webglAvailable() {
  if (typeof location !== "undefined" && /[?&]nowebgl\b/.test(location.search)) return false;
  if (cached !== null) return cached;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    cached = !!gl;
    if (gl) {
      const ext = gl.getExtension("WEBGL_lose_context");
      if (ext) ext.loseContext();
    }
  } catch {
    cached = false;
  }
  return cached;
}
