// Furniture and fittings for the house interiors (walk-through and plan view). Every piece
// is axis-aligned inside a rectangle [x0, z0, x1, z1] with its back against one side:
// "z0", "z1", "x0" or "x1". Local coordinates: u runs along the back (0 … width), v away
// from it (0 … depth), y up from the floor y. Pieces are installed on Builder.prototype.

/** Local (u, v) → house (x, z) for a piece backed against `back` of the rectangle. */
function frame(x0, z0, x1, z1, back) {
  switch (back) {
    case "z1": return { W: x1 - x0, D: z1 - z0, at: (u, v) => [x0 + u, z1 - v] };
    case "x0": return { W: z1 - z0, D: x1 - x0, at: (u, v) => [x0 + v, z0 + u] };
    case "x1": return { W: z1 - z0, D: x1 - x0, at: (u, v) => [x1 - v, z1 - u] };
    default: return { W: x1 - x0, D: z1 - z0, at: (u, v) => [x0 + u, z0 + v] }; // "z0"
  }
}

export const FURNITURE_MATS = {
  // fabrics take only the weave relief of their photos (colour comes from here)
  sofaFabric: { color: 0xa3aba4, map: "upholstery", roughness: 1 },
  cushion: { color: 0xe4d6bb, map: "upholstery", roughness: 1 },
  cushionBlue: { color: 0x3e6c86, map: "upholstery", roughness: 1 },
  cushionClay: { color: 0xc06a44, map: "upholstery", roughness: 1 },
  duvet: { color: 0xf6f3ec, map: "linenTex", roughness: 1 },
  headboard: { color: 0xcdbfa6, map: "upholstery", roughness: 1 },
  rug: { color: 0xd3c2a2, map: "rugTex", roughness: 1 },
  rugBlue: { color: 0x7c94a0, map: "rugTex", roughness: 1 },
  furnOak: { color: 0xffffff, map: "oak", roughness: 0.6 },
  furnWalnut: { color: 0xffffff, map: "walnut", roughness: 0.55 },
  ceramic: { color: 0xf8f8f6, roughness: 0.12 },
  chrome: { color: 0xe2e5e8, roughness: 0.12, metalness: 1 },
  mirror: { color: 0xe8eef0, roughness: 0.02, metalness: 1, envMapIntensity: 1.6 },
  lampGlow: { color: 0xfff4de, emissive: 0xffdba6, emissiveIntensity: 2.2, roughness: 0.6 },
  shade: { color: 0xf3ead8, emissive: 0x7a6446, emissiveIntensity: 0.55, roughness: 0.9 },
  tv: { color: 0x0b0e11, roughness: 0.18, metalness: 0.3 },
  steel: { color: 0xc9cdcf, roughness: 0.28, metalness: 0.85 },
  art1: { color: 0xc46a3f, roughness: 0.8 },
  art2: { color: 0x2f6b69, roughness: 0.8 },
  art3: { color: 0xe3b85c, roughness: 0.8 },
  artPaper: { color: 0xf2ede2, roughness: 0.9 },
  pot: { color: 0xb8673f, roughness: 0.85 },
  soil: { color: 0x3b2c22, roughness: 1 },
  plantGreen: { color: 0x4d7a3b, roughness: 0.8 },
  bathTile: { color: 0xffffff, map: "bath", roughness: 0.35 },
  curtain: { color: 0xefe7d8, map: "linenTex", roughness: 1 },
};

export const furniture = {
  /** Build with rounded edges (radius r) inside fn: cushions, mattresses, duvets. */
  soft(r, fn, seg = 3) {
    const pr = this.round, ps = this.roundSeg;
    this.round = r; this.roundSeg = seg;
    try { fn(); } finally { this.round = pr; this.roundSeg = ps; }
  },

  /** Box in a piece's local frame (u along the back, v away from it). */
  fbox(f, mat, u0, y0, v0, u1, y1, v1, y) {
    const [ax, az] = f.at(u0, v0), [bx, bz] = f.at(u1, v1);
    return this.box(mat, Math.min(ax, bx), y + y0, Math.min(az, bz), Math.max(ax, bx), y + y1, Math.max(az, bz));
  },

  /** Register a light source (house-local) for the walk-through. */
  light(x, y, z, kind = "ceiling") {
    (this.lights || (this.lights = [])).push({ x, y, z, kind, layer: this.layer });
  },

  bed(x0, z0, x1, z1, y, head) {
    const f = frame(x0, z0, x1, z1, head), { W, D } = f;
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    b("furnWalnut", 0.05, 0, 0.1, W - 0.05, 0.28, D - 0.02); // frame
    b("furnWalnut", 0, 0, 0, W, 1.05, 0.08); // headboard back
    this.soft(0.045, () => b("headboard", 0.06, 0.3, 0.06, W - 0.06, 1.0, 0.16)); // upholstered panel
    this.soft(0.07, () => b("linen", 0.07, 0.27, 0.12, W - 0.07, 0.5, D - 0.05)); // mattress
    // duvet: one soft layer over the mattress, falling a little past its sides and foot
    this.soft(0.09, () => b("duvet", 0.02, 0.36, 0.58, W - 0.02, 0.58, D + 0.02));
    this.soft(0.03, () => b("fabric", 0.0, 0.53, D - 0.66, W, 0.6, D - 0.12)); // throw across the foot
    const pw = (W - 0.36) / 2;
    this.soft(0.075, () => {
      for (const u of [0.14, 0.22 + pw]) {
        b("linen", u, 0.47, 0.17, u + pw, 0.68, 0.6);
        b("cushionBlue", u + 0.1, 0.52, 0.5, u + pw - 0.1, 0.76, 0.66);
      }
    });
  },

  /**
   * Built-in closet, framed into the walls like a real reach-in closet: the rectangle's back
   * and ends are first stretched to the walls within 25 cm, then a front wall (the back
   * wall's own plaster, floor to ceiling) closes it off, with side returns at any end that
   * no wall closes. The doors sit in an opening in that wall, a little behind its face,
   * under a header, with a painted casing round them; a shelf and a rail hang inside.
   * The name stays `wardrobe` so the plans need no change.
   */
  wardrobe(x0, z0, x1, z1, y, back) {
    const R = { x0, z0, x1, z1 };
    const SNAP = 0.25;
    // full-height wall boxes (plaster, not window/door frames) recorded so far on this floor
    const walls = this.solids.walls.filter((w) => /^plaster|^interior$/.test(w.mat) && w.min[1] <= y + 0.05 && w.max[1] >= y + 2.3);
    const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0) > 0.05;
    // stretch one side of the rectangle to the nearest wall face within SNAP of it
    const snap = (side) => {
      const ax = side[0] === "x" ? 0 : 2, lo = side[1] === "0";
      const across = ax === 0 ? [R.z0, R.z1, 2] : [R.x0, R.x1, 0];
      let best = null;
      for (const w of walls) {
        if (!overlap(across[0], across[1], w.min[across[2]], w.max[across[2]])) continue;
        const face = lo ? w.max[ax] : w.min[ax], v = R[side];
        const d = lo ? v - face : face - v;
        if (d >= -0.03 && d <= SNAP && (!best || d < best.d)) best = { d, face, w };
      }
      if (best) R[side] = best.face;
      return best && best.w;
    };
    const ends = back[0] === "z" ? ["x0", "x1"] : ["z0", "z1"];
    const backWall = snap(back);
    const endWall = Object.fromEntries(ends.map((e) => [e, snap(e)]));
    const mat = backWall ? backWall.mat : "interior";
    const top = backWall ? backWall.max[1] : y + 2.6; // the wall top: up into the ceiling
    const f = frame(R.x0, R.z0, R.x1, R.z1, back), { W, D } = f;
    const T = top - y;
    // which local end (u = 0 / u = W) lands on which side of the rectangle
    const u0Side = { z0: "x0", z1: "x0", x0: "z0", x1: "z1" }[back];
    const closed0 = !!endWall[u0Side], closedW = !!endWall[ends.find((e) => e !== u0Side)];
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    const tf = 0.1, ts = 0.1, HD = Math.min(2.1, T - 0.25); // front wall, returns, door head
    const m0 = closed0 ? 0.06 : ts, m1 = closedW ? 0.06 : ts; // jamb widths
    const pb = this.bevel;
    this.bevel = 0; // crisp wall corners
    try {
      // framing: side returns where no wall closes an end, front wall with the opening
      if (!closed0) b(mat, 0, 0, 0, ts, T, D - tf);
      if (!closedW) b(mat, W - ts, 0, 0, W, T, D - tf);
      b(mat, 0, 0, D - tf, m0, T, D);
      b(mat, W - m1, 0, D - tf, W, T, D);
      b(mat, m0, HD, D - tf, W - m1, T, D); // header up to the ceiling
      // inside: a dark lining seen through the door gaps, a shelf and a hanging rail
      b("frameDark", m0, 0, D - tf - 0.01, W - m1, HD, D - tf);
      b("cabinet", closed0 ? 0 : ts, 1.72, 0.02, W - (closedW ? 0 : ts), 1.74, D - tf - 0.02);
      b("chrome", closed0 ? 0 : ts, 1.62, (D - tf) / 2 - 0.012, W - (closedW ? 0 : ts), 1.645, (D - tf) / 2 + 0.012);
      // casing round the opening, on the room face
      const cw = 0.06, ct = 0.015;
      b("frameWhite", m0 - cw, 0, D, m0, HD + cw, D + ct);
      b("frameWhite", W - m1, 0, D, W - m1 + cw, HD + cw, D + ct);
      b("frameWhite", m0 - cw, HD, D, W - m1 + cw, HD + cw, D + ct);
    } finally { this.bevel = pb; }
    // door leaves in the opening, set back 2.5 cm from the wall face, with slim pulls
    const ow = W - m0 - m1, n = Math.max(2, Math.round(ow / 0.5)), dw = ow / n;
    const v0 = D - 0.06, v1 = D - 0.025;
    for (let i = 0; i < n; i++) b("doorInner", m0 + i * dw + 0.003, 0.012, v0, m0 + (i + 1) * dw - 0.003, HD - 0.004, v1);
    for (let i = 0; i < n; i += 2) { // pulls meet at each pair's centre line
      const u = m0 + Math.min(ow - 0.06, (i + 1) * dw);
      b("chrome", u - 0.045, 0.95, v1, u - 0.03, 1.4, v1 + 0.028);
      if (i + 1 < n) b("chrome", u + 0.03, 0.95, v1, u + 0.045, 1.4, v1 + 0.028);
    }
  },

  /** Nightstand with a lamp (and its light), centred on (x, z). */
  nightstand(x, z, y) {
    this.box("furnOak", x - 0.24, y, z - 0.2, x + 0.24, y + 0.52, z + 0.2);
    this.box("furnWalnut", x - 0.2, y + 0.3, z - 0.205, x + 0.2, y + 0.31, z + 0.205);
    this.cyl("ceramic", x, z, 0.07, y + 0.52, y + 0.8, 10);
    this.cyl("shade", x, z, 0.16, y + 0.8, y + 1.02, 14);
    this.light(x, y + 0.95, z, "lamp");
  },

  sofa(x0, z0, x1, z1, y, backSide) {
    const f = frame(x0, z0, x1, z1, backSide), { W, D } = f;
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    for (const [u, v] of [[0.06, 0.06], [W - 0.1, 0.06], [0.06, D - 0.1], [W - 0.1, D - 0.1]]) b("furnWalnut", u, 0, v, u + 0.04, 0.1, v + 0.04);
    this.soft(0.05, () => b("sofaFabric", 0, 0.1, 0, W, 0.42, D)); // base
    this.soft(0.08, () => {
      b("sofaFabric", 0, 0.36, 0, W, 0.86, 0.22); // back
      b("sofaFabric", 0, 0.36, 0, 0.19, 0.68, D); // arms
      b("sofaFabric", W - 0.19, 0.36, 0, W, 0.68, D);
    });
    const n = W > 2.2 ? 3 : 2, cw = (W - 0.38) / n;
    this.soft(0.065, () => {
      for (let i = 0; i < n; i++) {
        const u = 0.19 + i * cw;
        b("cushion", u + 0.005, 0.38, 0.2, u + cw - 0.005, 0.56, D - 0.01); // seat cushion
        b("cushion", u + 0.015, 0.52, 0.17, u + cw - 0.015, 0.88, 0.38); // back cushion
      }
    });
    this.soft(0.075, () => {
      b("cushionClay", 0.24, 0.54, 0.34, 0.64, 0.9, 0.5); // throw pillows
      b("cushionBlue", W - 0.64, 0.54, 0.34, W - 0.24, 0.9, 0.5);
    });
  },

  table(x0, z0, x1, z1, y, h = 0.75) {
    this.box("furnOak", x0, y + h - 0.04, z0, x1, y + h, z1);
    const l = h < 0.5 ? 0.05 : 0.06;
    for (const [x, z] of [[x0 + 0.06, z0 + 0.06], [x1 - 0.06 - l, z0 + 0.06], [x0 + 0.06, z1 - 0.06 - l], [x1 - 0.06 - l, z1 - 0.06 - l]]) {
      this.box("furnWalnut", x, y, z, x + l, y + h - 0.04, z + l);
    }
    if (h < 0.5) { // coffee table: a shelf, a book stack and a bowl
      this.box("furnWalnut", x0 + 0.06, y + 0.12, z0 + 0.06, x1 - 0.06, y + 0.14, z1 - 0.06);
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      this.box("art2", cx - 0.25, y + h, cz - 0.12, cx + 0.05, y + h + 0.04, cz + 0.1);
      this.box("art3", cx - 0.23, y + h + 0.04, cz - 0.1, cx + 0.02, y + h + 0.07, cz + 0.08);
      this.cyl("ceramic", cx + 0.22, cz, 0.11, y + h, y + h + 0.06, 14);
    }
  },

  chair(x, z, y, facing) {
    // facing: direction the sitter looks ("+x", "-x", "+z", "-z")
    this.box("furnOak", x - 0.22, y + 0.44, z - 0.22, x + 0.22, y + 0.48, z + 0.22);
    for (const [dx, dz] of [[-0.19, -0.19], [0.16, -0.19], [-0.19, 0.16], [0.16, 0.16]]) this.box("furnWalnut", x + dx, y, z + dz, x + dx + 0.03, y + 0.44, z + dz + 0.03);
    this.soft(0.02, () => this.box("cushion", x - 0.2, y + 0.47, z - 0.2, x + 0.2, y + 0.53, z + 0.2), 2);
    const back = { "+x": [-0.22, -0.2, -0.19, 0.2], "-x": [0.19, -0.2, 0.22, 0.2], "+z": [-0.2, -0.22, 0.2, -0.19], "-z": [-0.2, 0.19, 0.2, 0.22] }[facing];
    this.box("furnOak", x + back[0], y + 0.48, z + back[1], x + back[2], y + 0.92, z + back[3]);
  },

  /** Dining table with chairs along its long sides and a pendant light above. */
  dining(x0, z0, x1, z1, y, ceilY) {
    this.table(x0, z0, x1, z1, y);
    const alongX = x1 - x0 >= z1 - z0;
    const L = alongX ? x1 - x0 : z1 - z0, n = Math.max(1, Math.floor((L - 0.2) / 0.62));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      if (alongX) {
        const x = x0 + (x1 - x0) * t;
        this.chair(x, z0 - 0.3, y, "+z");
        this.chair(x, z1 + 0.3, y, "-z");
      } else {
        const z = z0 + (z1 - z0) * t;
        this.chair(x0 - 0.3, z, y, "+x");
        this.chair(x1 + 0.3, z, y, "-x");
      }
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (ceilY) {
      this.box("frameDark", cx - 0.006, y + 1.55, cz - 0.006, cx + 0.006, ceilY, cz + 0.006);
      this.cyl("shade", cx, cz, 0.24, y + 1.35, y + 1.55, 16);
      this.light(cx, y + 1.3, cz, "pendant");
    }
  },

  /**
   * Kitchen run: base cabinets with door lines, countertop, and optional sink, cooktop,
   * fridge (at the u = 0 end) and wall cabinets.
   */
  kitchen(x0, z0, x1, z1, y, back, { sink = 0.55, stove = 0.25, fridge = false, uppers = true } = {}) {
    const f = frame(x0, z0, x1, z1, back), { W } = f;
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    let u0 = 0;
    if (fridge && W > 1.6) {
      b("steel", 0, 0, 0, 0.72, 1.9, 0.66);
      b("frameDark", 0.66, 0.9, 0.66, 0.69, 1.6, 0.69); // handle
      u0 = 0.76;
    }
    b("frameDark", u0, 0, 0.05, W, 0.1, 0.55); // plinth
    b("cabinet", u0, 0.1, 0, W, 0.86, 0.6);
    for (let u = u0 + 0.6; u < W - 0.1; u += 0.6) b("frameDark", u - 0.006, 0.14, 0.6, u + 0.006, 0.82, 0.605); // door gaps
    b("frameDark", u0, 0.66, 0.6, W, 0.672, 0.605); // drawer line
    b("counter", u0 - 0.02, 0.86, -0.01, W + 0.01, 0.9, 0.63);
    const len = W - u0;
    if (sink && len > 1.2) {
      const su = u0 + len * sink;
      b("steel", su - 0.3, 0.88, 0.14, su + 0.3, 0.905, 0.5);
      b("chrome", su - 0.02, 0.9, 0.06, su + 0.02, 1.18, 0.1);
      b("chrome", su - 0.02, 1.14, 0.06, su + 0.02, 1.18, 0.26);
    }
    if (stove && len > 2) {
      const cu = u0 + len * stove;
      b("tv", cu - 0.3, 0.9, 0.08, cu + 0.3, 0.912, 0.56);
    }
    if (uppers) {
      b("cabinet", u0, 1.45, 0, W, 2.15, 0.34);
      for (let u = u0 + 0.6; u < W - 0.1; u += 0.6) b("frameDark", u - 0.006, 1.48, 0.34, u + 0.006, 2.12, 0.345);
      b("lampGlow", u0 + 0.05, 1.43, 0.24, W - 0.05, 1.45, 0.3); // under-cabinet strip
    }
  },

  /** Bathroom vanity with a basin, tap and a mirror above. */
  vanity(x0, z0, x1, z1, y, back) {
    const f = frame(x0, z0, x1, z1, back), { W, D } = f;
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    b("furnOak", 0, 0.25, 0, W, 0.82, D);
    b("ceramic", 0.02, 0.82, 0.02, W - 0.02, 0.88, D);
    b("ceramic", W / 2 - 0.25, 0.88, 0.12, W / 2 + 0.25, 0.95, D - 0.06);
    b("chrome", W / 2 - 0.02, 0.88, 0.04, W / 2 + 0.02, 1.1, 0.08);
    b("mirror", 0.05, 1.15, 0.0, W - 0.05, 1.95, 0.015);
    b("lampGlow", 0.1, 1.98, 0.0, W - 0.1, 2.02, 0.05);
  },

  toilet(x, z, y, back) {
    const side = back === "x0" || back === "x1";
    const f = side ? frame(x - 0.35, z - 0.22, x + 0.35, z + 0.22, back) : frame(x - 0.22, z - 0.35, x + 0.22, z + 0.35, back);
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    const W = f.W;
    b("ceramic", W / 2 - 0.2, 0.35, 0, W / 2 + 0.2, 0.75, 0.18); // cistern
    b("ceramic", W / 2 - 0.16, 0, 0.12, W / 2 + 0.16, 0.38, 0.62); // bowl
    b("ceramic", W / 2 - 0.19, 0.38, 0.14, W / 2 + 0.19, 0.42, 0.66); // seat
  },

  /** Walk-in shower: tray, glass screen on the open side(s), rain head. */
  shower(x0, z0, x1, z1, y, open) {
    this.box("ceramic", x0, y, z0, x1, y + 0.04, z1);
    const t = 0.012;
    if (open === "z0") this.box("glassRail", x0, y + 0.04, z0, x0 + (x1 - x0) * 0.6, y + 2.0, z0 + t);
    if (open === "z1") this.box("glassRail", x0, y + 0.04, z1 - t, x0 + (x1 - x0) * 0.6, y + 2.0, z1);
    if (open === "x0") this.box("glassRail", x0, y + 0.04, z0, x0 + t, y + 2.0, z0 + (z1 - z0) * 0.6);
    if (open === "x1") this.box("glassRail", x1 - t, y + 0.04, z0, x1, y + 2.0, z0 + (z1 - z0) * 0.6);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    this.cyl("chrome", cx, cz, 0.12, y + 2.1, y + 2.12, 16);
  },

  /** Bathroom floor tiles over the rectangle. */
  bathFloor(x0, z0, x1, z1, y) { this.box("bathTile", x0, y, z0, x1, y + 0.006, z1); },

  rug(x0, z0, x1, z1, y, mat = "rug") { this.box(mat, x0, y, z0, x1, y + 0.012, z1); },

  /** TV on a low unit against a wall. */
  tvWall(x0, z0, x1, z1, y, back) {
    const f = frame(x0, z0, x1, z1, back), { W } = f;
    const b = (m, ...a) => this.fbox(f, m, ...a, y);
    b("furnWalnut", 0, 0.08, 0, W, 0.5, 0.42);
    b("frameDark", 0.05, 0, 0.05, W - 0.05, 0.08, 0.37);
    const tw = Math.min(1.45, W - 0.3);
    b("tv", W / 2 - tw / 2, 0.95, 0.0, W / 2 + tw / 2, 0.95 + tw * 0.56, 0.05);
    this.plant(...f.at(W - 0.2, 0.22), y + 0.5, 0.5);
  },

  /** Flat TV mounted on a wall: centre (x, z) on the wall face, facing `out` ("+x"…"-z"), screen width w. */
  tvMount(x, z, y, out, w = 1.1) {
    const n = { "+x": [1, 0], "-x": [-1, 0], "+z": [0, 1], "-z": [0, -1] }[out];
    const ax = n[1] !== 0, hw = w / 2, h = w * 0.5625, yc = y + 1.3;
    const box = (m, a0, a1, y0, y1, n0, n1) => (ax
      ? this.box(m, x + a0, y0, Math.min(z + n[1] * n0, z + n[1] * n1), x + a1, y1, Math.max(z + n[1] * n0, z + n[1] * n1))
      : this.box(m, Math.min(x + n[0] * n0, x + n[0] * n1), y0, z + a0, Math.max(x + n[0] * n0, x + n[0] * n1), y1, z + a1));
    box("frameDark", -hw * 0.35, hw * 0.35, yc - h * 0.3, yc + h * 0.3, 0, 0.03); // wall bracket
    box("frameDark", -hw, hw, yc - h / 2, yc + h / 2, 0.03, 0.06); // body and bezel
    box("tv", -hw + 0.012, hw - 0.012, yc - h / 2 + 0.012, yc + h / 2 - 0.012, 0.06, 0.063); // screen
  },

  /** Framed print on a wall: centre (x, z) on the wall face, facing `out` ("+x"…"-z"). */
  art(x, z, y, out, w = 0.9, h = 0.65, mat = "art1") {
    const n = { "+x": [1, 0], "-x": [-1, 0], "+z": [0, 1], "-z": [0, -1] }[out];
    const ax = n[1] !== 0, hw = w / 2, d = 0.035;
    const box = (m, a0, a1, y0, y1, n0, n1) => (ax
      ? this.box(m, x + a0, y0, z + n[1] * n0 - (n[1] < 0 ? n1 - n0 : 0), x + a1, y1, z + n[1] * n0 + (n[1] > 0 ? n1 - n0 : 0))
      : this.box(m, x + n[0] * n0 - (n[0] < 0 ? n1 - n0 : 0), y0, z + a0, x + n[0] * n0 + (n[0] > 0 ? n1 - n0 : 0), y1, z + a1));
    box("furnWalnut", -hw, hw, y - h / 2, y + h / 2, 0, d);
    box("artPaper", -hw + 0.05, hw - 0.05, y - h / 2 + 0.05, y + h / 2 - 0.05, d, d + 0.004);
    box(mat, -hw + 0.14, hw - 0.14, y - h / 2 + 0.14, y + h / 2 - 0.14, d + 0.004, d + 0.008);
  },

  /** Potted plant (leaf cards when the scene has foliage materials). */
  plant(x, z, y, s = 1) {
    this.cyl("pot", x, z, 0.17 * s, y, y + 0.34 * s, 14);
    this.cyl("soil", x, z, 0.15 * s, y + 0.3 * s, y + 0.32 * s, 12);
    const T = this.T;
    for (let i = 0; i < 6; i++) {
      const g = new T.PlaneGeometry(0.62 * s, 0.62 * s);
      g.rotateY((i / 6) * Math.PI + 0.3);
      g.rotateX(i % 2 ? 0.25 : -0.2);
      g.translate(x, y + (0.62 + (i % 3) * 0.1) * s, z);
      this.add(g, this.kit.foliage ? "leafCard" : "plantGreen");
    }
  },

  /** Flush ceiling light (and its light source) at (x, z) under a ceiling at yC. */
  ceilingLight(x, z, yC) {
    this.cyl("frameWhite", x, z, 0.2, yC - 0.05, yC, 18);
    this.cyl("lampGlow", x, z, 0.17, yC - 0.06, yC - 0.05, 18);
    this.light(x, yC - 0.35, z, "ceiling");
  },

  /** Curtain panels either side of a window on a wall (x or z constant). */
  curtains(a, b, y0, y1, wallCoord, axis, inside) {
    // axis "x": wall runs along x at z = wallCoord; inside = +1 / −1 (direction into the room)
    const d0 = 0.06, d1 = 0.12, pw = 0.32;
    for (const [p0, p1] of [[a - pw, a + 0.05], [b - 0.05, b + pw]]) {
      if (axis === "x") this.box("curtain", p0, y0, Math.min(wallCoord + inside * d0, wallCoord + inside * d1), p1, y1, Math.max(wallCoord + inside * d0, wallCoord + inside * d1));
      else this.box("curtain", Math.min(wallCoord + inside * d0, wallCoord + inside * d1), y0, p0, Math.max(wallCoord + inside * d0, wallCoord + inside * d1), y1, p1);
    }
  },
};
