// Procedural canvas textures for the 3D scene (remote images are not allowed).
// Every texture tiles; geometry UVs are in metres, so `repeat = 1 / tileMetres`.

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

function canvas(n) {
  const c = document.createElement("canvas");
  c.width = c.height = n;
  return [c, c.getContext("2d")];
}

const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;

/** Draws `fn` at the 9 wrap offsets so marks crossing an edge tile seamlessly. */
function wrapDraw(n, fn) {
  for (const dx of [-n, 0, n]) for (const dy of [-n, 0, n]) fn(dx, dy);
}

function speckle(g, n, r, count, colorFn, size = [0.6, 1.6]) {
  for (let i = 0; i < count; i++) {
    const x = r() * n, y = r() * n, s = size[0] + r() * (size[1] - size[0]);
    g.fillStyle = colorFn(r);
    g.fillRect(x, y, s, s);
  }
}

// --- individual generators ---------------------------------------------------

function lawn(n = 256) {
  const [c, g] = canvas(n); const r = rng(11);
  g.fillStyle = "#7d9a48"; g.fillRect(0, 0, n, n);
  // soft mottling
  for (let i = 0; i < 70; i++) {
    const x = r() * n, y = r() * n, rad = 10 + r() * 30;
    wrapDraw(n, (dx, dy) => {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      const l = 30 + r() * 12;
      gr.addColorStop(0, hsl(78 + r() * 14, 38, l, 0.35)); gr.addColorStop(1, hsl(80, 38, l, 0));
      g.fillStyle = gr; g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
    });
  }
  // blades
  g.lineWidth = 1;
  for (let i = 0; i < 5200; i++) {
    const x = r() * n, y = r() * n, len = 2 + r() * 4, a = -Math.PI / 2 + (r() - 0.5) * 0.9;
    g.strokeStyle = hsl(70 + r() * 22, 30 + r() * 18, 30 + r() * 22, 0.5);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * len, y + Math.sin(a) * len); g.stroke();
  }
  return c;
}

function field(n = 256) {
  // Dry tropical pasture: olive-tan with green patches.
  const [c, g] = canvas(n); const r = rng(23);
  g.fillStyle = "#cfcca6"; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 140; i++) {
    const x = r() * n, y = r() * n, rad = 6 + r() * 22;
    const green = r() < 0.55;
    wrapDraw(n, (dx, dy) => {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      const col = green ? hsl(74 + r() * 14, 24, 56, 0.14) : hsl(46, 30, 80, 0.12);
      gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
    });
  }
  speckle(g, n, r, 5200, (r) => hsl(56 + r() * 34, 20 + r() * 12, 56 + r() * 20, 0.22), [0.6, 1.4]);
  return c;
}

function tile(n = 256) {
  // Clay barrel tiles: 4 courses × 5 tiles per texture (1 m × 1 m).
  const [c, g] = canvas(n); const r = rng(5);
  const rows = 4, cols = 5, rh = n / rows, cw = n / cols;
  g.fillStyle = "#7a3416"; g.fillRect(0, 0, n, n);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const x0 = i * cw + (j % 2 ? cw / 2 : 0), y0 = j * rh;
      const hue = 14 + r() * 9, sat = 50 + r() * 14, lit = 38 + r() * 10;
      for (const ox of [0, -n]) {
        const x = x0 + ox;
        const gr = g.createLinearGradient(x, 0, x + cw, 0);
        gr.addColorStop(0, hsl(hue, sat, lit - 14));
        gr.addColorStop(0.42, hsl(hue, sat, lit + 9));
        gr.addColorStop(0.6, hsl(hue, sat, lit + 4));
        gr.addColorStop(1, hsl(hue, sat, lit - 16));
        g.fillStyle = gr;
        g.fillRect(x + 1, y0, cw - 2, rh);
      }
    }
    // overlap shadow at the lower edge of each course (v grows up-slope: canvas y grows down)
    const sh = g.createLinearGradient(0, (j + 1) * rh - rh * 0.28, 0, (j + 1) * rh);
    sh.addColorStop(0, "rgba(40,12,2,0)"); sh.addColorStop(1, "rgba(40,12,2,0.5)");
    g.fillStyle = sh; g.fillRect(0, (j + 1) * rh - rh * 0.28, n, rh * 0.28);
    g.fillStyle = "rgba(255,230,200,0.18)"; g.fillRect(0, j * rh, n, 2);
  }
  speckle(g, n, r, 1600, (r) => (r() < 0.5 ? "rgba(60,25,8,0.25)" : "rgba(255,220,180,0.12)"), [0.6, 1.4]);
  return c;
}

function plaster(n = 256) {
  // Grayscale so materials can tint it.
  const [c, g] = canvas(n); const r = rng(7);
  g.fillStyle = "#f4f4f4"; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 140; i++) {
    const x = r() * n, y = r() * n, rad = 6 + r() * 26;
    wrapDraw(n, (dx, dy) => {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      const v = r() < 0.5 ? 228 : 255;
      gr.addColorStop(0, `rgba(${v},${v},${v},0.35)`); gr.addColorStop(1, `rgba(${v},${v},${v},0)`);
      g.fillStyle = gr; g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
    });
  }
  speckle(g, n, r, 3000, (r) => `rgba(${200 + (r() * 40) | 0},${200 + (r() * 40) | 0},${200 + (r() * 40) | 0},0.35)`, [0.5, 1.2]);
  return c;
}

function wood(n = 256) {
  // Vertical boards, 6 per metre, warm teak.
  const [c, g] = canvas(n); const r = rng(9);
  const boards = 6, bw = n / boards;
  for (let i = 0; i < boards; i++) {
    const hue = 24 + r() * 6, lit = 34 + r() * 10;
    g.fillStyle = hsl(hue, 45, lit); g.fillRect(i * bw, 0, bw, n);
    for (let k = 0; k < 26; k++) {
      const x = i * bw + r() * bw;
      g.strokeStyle = hsl(hue - 4, 40, lit - 8 - r() * 8, 0.45);
      g.lineWidth = 0.6 + r();
      g.beginPath(); g.moveTo(x, 0);
      for (let y = 0; y <= n; y += 16) g.lineTo(x + Math.sin(y * 0.05 + k) * 1.4, y);
      g.stroke();
    }
    g.fillStyle = "rgba(30,14,4,0.55)"; g.fillRect(i * bw, 0, 1.5, n);
  }
  return c;
}

function paving(n = 256) {
  // Square pavers, 3 × 3 per texture.
  const [c, g] = canvas(n); const r = rng(13);
  const k = 3, s = n / k;
  g.fillStyle = "#8f8576"; g.fillRect(0, 0, n, n);
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
    const l = 70 + r() * 8;
    g.fillStyle = hsl(36, 18, l); g.fillRect(i * s + 2, j * s + 2, s - 4, s - 4);
  }
  speckle(g, n, r, 2400, (r) => `rgba(${90 + r() * 60 | 0},${80 + r() * 50 | 0},${70 + r() * 40 | 0},0.25)`, [0.6, 1.5]);
  return c;
}

function floorTile(n = 256) {
  // Interior floor: warm cream tiles, 4 × 4 per texture.
  const [c, g] = canvas(n); const r = rng(17);
  const k = 4, s = n / k;
  g.fillStyle = "#b9ab95"; g.fillRect(0, 0, n, n);
  for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
    g.fillStyle = hsl(34, 30, 80 + r() * 5); g.fillRect(i * s + 1, j * s + 1, s - 2, s - 2);
  }
  return c;
}

function concrete(n = 256) {
  // Sidewalk slabs: joints every 1.5 m (texture = 1.5 m).
  const [c, g] = canvas(n); const r = rng(19);
  g.fillStyle = "#d8d3c8"; g.fillRect(0, 0, n, n);
  speckle(g, n, r, 5000, (r) => `rgba(${150 + r() * 90 | 0},${145 + r() * 90 | 0},${135 + r() * 90 | 0},0.35)`, [0.5, 1.5]);
  g.fillStyle = "rgba(90,85,75,0.45)"; g.fillRect(0, 0, n, 2); g.fillRect(0, 0, 2, n);
  return c;
}

function asphalt(n = 256) {
  const [c, g] = canvas(n); const r = rng(29);
  g.fillStyle = "#6e7172"; g.fillRect(0, 0, n, n);
  for (let i = 0; i < 26; i++) {
    const x = r() * n, y = r() * n, rad = 20 + r() * 50;
    wrapDraw(n, (dx, dy) => {
      const gr = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      gr.addColorStop(0, r() < 0.5 ? "rgba(60,62,64,0.10)" : "rgba(140,140,135,0.08)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(x + dx - rad, y + dy - rad, rad * 2, rad * 2);
    });
  }
  const v = (r) => 95 + (r() * 60) | 0;
  speckle(g, n, r, 9000, (r) => { const k = v(r); return `rgba(${k},${k},${k - 3},0.35)`; }, [0.5, 1.0]);
  return c;
}

function water(n = 256) {
  // Pool water: turquoise with caustic ribbons.
  const [c, g] = canvas(n); const r = rng(31);
  const gr = g.createLinearGradient(0, 0, n, n);
  gr.addColorStop(0, "#58c3d3"); gr.addColorStop(1, "#3aa6c0");
  g.fillStyle = gr; g.fillRect(0, 0, n, n);
  g.lineCap = "round";
  for (let i = 0; i < 70; i++) {
    const x = r() * n, y = r() * n, len = 14 + r() * 30, a = r() * Math.PI;
    g.strokeStyle = `rgba(225,250,255,${0.15 + r() * 0.25})`;
    g.lineWidth = 1 + r() * 2;
    wrapDraw(n, (dx, dy) => {
      g.beginPath();
      g.moveTo(x + dx, y + dy);
      g.quadraticCurveTo(x + dx + Math.cos(a) * len * 0.5 + 6, y + dy + Math.sin(a) * len * 0.5 - 6,
        x + dx + Math.cos(a) * len, y + dy + Math.sin(a) * len);
      g.stroke();
    });
  }
  return c;
}

/** Textures (and their metre tile sizes) for one scene. Call dispose() when done. */
export function makeTextures(THREE, { anisotropy = 4 } = {}) {
  const make = (cv, metres, srgb = true) => {
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(1 / metres, 1 / metres);
    t.anisotropy = anisotropy;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const tex = {
    lawn: make(lawn(), 2.5),
    field: make(field(), 7),
    tile: make(tile(), 1.1),
    plaster: make(plaster(), 2.2),
    wood: make(wood(), 1.0),
    paving: make(paving(), 1.2),
    floor: make(floorTile(), 2.4),
    concrete: make(concrete(), 1.5),
    asphalt: make(asphalt(), 5),
    sidewalk: make(concrete(), 1.5),
    bath: make(floorTile(), 1.2),
    // lite tier stand-ins for the furniture photos
    upholstery: make(plaster(), 0.8),
    linenTex: make(plaster(), 1.2),
    rugTex: make(plaster(), 0.6),
    oak: make(wood(), 1.0),
    walnut: make(wood(), 1.0),
    water: make(water(), 2.2),
  };
  tex.dispose = () => {
    // only our canvas textures: the photographic set (tex.pbr) belongs to the scene
    for (const v of Object.values(tex)) if (v && v.isTexture) v.dispose();
  };
  return tex;
}
