// ---------- realism for the real UK map (stage 8; see docs/UK_WORLD_PLAN.md) ----------
// Adds to what js/ukworld.js builds, never changes its collision or roads:
//  - facades: one atlas of four styles (London brick terrace with sash windows, Portland stone / stucco, glass curtain
//    wall, concrete office), picked per building from its wall colour, with a shopfront or door row on the ground
//    floor; window glass is glossy and reflects the sky, and a random share of windows light up at night
//  - ground: fine asphalt / paving grain in world space so the painted map does not look blurry up close
//  - street lamps along real roads (instanced, one draw per tile), glowing after dusk
// Hooks (in ukworld.js): UKW.mats after makeMats(), and G.ukRealism.tile(t, r) after a tile is built.
(function () {
  if (!G.UK) return;
  // facade atlas: 8 London styles across, 3 rows down (upper floors, plain ground floor, shopfront ground floor)
  const AW = 8, AH = 3, CELL = 256;
  const ST = { GEO: 0, VIC: 1, STU: 2, POR: 3, GLA: 4, CON: 5, MOD: 6, WAR: 7 };
  const U = { night: { value: 0 }, wet: { value: 0 }, time: { value: 0 }, skyHor: { value: new THREE.Color(0.8, 0.85, 0.9) }, skyTop: { value: new THREE.Color(0.5, 0.65, 0.85) },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(1, 0.95, 0.85) }, sunK: { value: 1 } };
  let atlas = null, mask = null, detail = null, waves = null, lampGeo = null, poleGeo = null, poleMat = null, headMat = null, poolGeo = null, poolMat = null, patched = false;
  const pools = new Set(); // light-pool meshes, shown only after dusk

  // ---------- textures ----------
  // One cell = one window bay, 4 m wide and one 3.5 m storey high (64 px per metre across, 73 down).
  // The wall is near-white so each building's own colour tints it. Mask channels: R = glass (glossy, untinted),
  // G = window that can light up at night, B = 255 paint (doors, shop fascias: a colour picked per bay in the shader),
  // B = 128 keep (white window frames, stone dressings, railings: not tinted by the wall colour).
  function makeAtlas() {
    const c = document.createElement("canvas"), m = document.createElement("canvas");
    c.width = m.width = AW * CELL; c.height = m.height = AH * CELL;
    const g = c.getContext("2d", { willReadFrequently: true }), k = m.getContext("2d");
    let X = 0, Y = 0, rnd = 12345;
    const R = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
    const MASK = { w: "#000", g: "#ff0000", gl: "#ffff00", p: "#0000ff", k: "#000080" };
    const rect = (x, y, w, h, col, kind = "w") => { g.fillStyle = col; g.fillRect(X + x, Y + y, w, h); k.fillStyle = MASK[kind]; k.fillRect(X + x, Y + y, w, h); };
    const shade = (x, y, w, h, a) => { g.fillStyle = a > 0 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${-a})`; g.fillRect(X + x, Y + y, w, h); };
    const glassGrad = (y, h, warm) => { const gr = g.createLinearGradient(0, Y + y, 0, Y + y + h); gr.addColorStop(0, warm ? "#6a7a86" : "#5b6f80"); gr.addColorStop(0.5, "#2c3843"); gr.addColorStop(1, "#1a2028"); return gr; };
    const glass = (x, y, w, h, lit = true) => rect(x, y, w, h, glassGrad(y, h), lit ? "gl" : "g");
    // grain: each step x step block lightened or darkened a little; done on the pixels (one fillRect per block was ~0.5 s)
    const noise = (a, step = 2) => {
      const id = g.getImageData(X, Y, CELL, CELL), d = id.data;
      for (let y = 0; y < CELL; y += step) for (let x = 0; x < CELL; x += step) {
        const v = R(), al = Math.abs(v - 0.5) * a, c = v > 0.5 ? 255 * al : 0, k1 = 1 - al;
        for (let yy = y; yy < y + step && yy < CELL; yy++) for (let xx = x; xx < x + step && xx < CELL; xx++) { const i = (yy * CELL + xx) * 4; d[i] = d[i] * k1 + c; d[i + 1] = d[i + 1] * k1 + c; d[i + 2] = d[i + 2] * k1 + c; }
      }
      g.putImageData(id, X, Y);
    };
    const bricks = (ch, len, varA, burnt) => { // courses of bricks with lighter mortar
      for (let by = 0; by < CELL; by += ch) for (let bx = -((by / ch) % 2) * (len / 2); bx < CELL; bx += len) {
        let v = 0.84 + R() * 0.18; if (R() < burnt) v *= 0.72;
        g.fillStyle = `rgb(${255 * v | 0},${246 * v | 0},${236 * v | 0})`; g.fillRect(X + Math.max(0, bx) + 1, Y + by + 1, Math.min(len - 2, CELL - Math.max(0, bx)), ch - 2);
      }
      noise(varA);
    };
    const sash = (x, y, w, h, cols, rows, frame = "#f2efe8") => { // white sash window with glazing bars
      rect(x - 6, y - 6, w + 12, h + 12, frame, "k"); glass(x, y, w, h);
      for (let q = 1; q < cols; q++) rect(x + (w * q) / cols - 2, y, 4, h, frame, "k");
      const half = h / 2; rect(x, y + half - 4, w, 8, frame, "k");
      for (let q = 1; q < rows; q++) { rect(x, y + (half * q) / rows - 2, w, 4, frame, "k"); rect(x, y + half + (half * q) / rows - 2, w, 4, frame, "k"); }
    };
    const door = (x, y, w, h) => { rect(x, y, w, h, "#e6e6e6", "p"); shade(x + 6, y + 8, w - 12, h * 0.38, -0.12); shade(x + 6, y + h * 0.5, w - 12, h * 0.42, -0.12); rect(x + w - 14, y + h * 0.52, 6, 6, "#c9a54a", "k"); };
    const shopfront = (fasciaCol) => { // fascia sign, pilasters, display window, glazed door, stall riser
      rect(0, 10, CELL, 50, "#e8e8e8", "p"); shade(0, 54, CELL, 6, -0.3);
      for (let q = 0; q < 6; q++) rect(48 + q * 28, 26, 18, 18, "#f1e6c8", "k");
      rect(0, 60, 12, 196, fasciaCol, "k"); rect(244, 60, 12, 196, fasciaCol, "k");
      rect(12, 60, 232, 196, "#2a2a2c", "k");
      glass(20, 70, 146, 150); rect(20, 220, 146, 36, "#d8d8d8", "p"); shade(20, 220, 146, 36, -0.25);
      glass(176, 70, 60, 186); rect(176, 140, 60, 4, "#2a2a2c", "k");
    };
    k.fillStyle = "#000"; k.fillRect(0, 0, m.width, m.height);
    for (let s = 0; s < AW; s++) for (let row = 0; row < AH; row++) {
      X = s * CELL; Y = row * CELL; g.fillStyle = "#f4f2ee"; g.fillRect(X, Y, CELL, CELL);
      // ---- wall surface ----
      if (s === ST.GEO) bricks(7, 20, 0.1, 0.12); // London stock brick: small, mottled, some burnt headers
      else if (s === ST.VIC || s === ST.WAR) bricks(8, 24, 0.12, s === ST.WAR ? 0.25 : 0.06);
      else if (s === ST.MOD) bricks(6, 32, 0.06, 0.04); // long modern brick slips
      else if (s === ST.STU) { noise(0.05, 4); shade(0, 0, CELL, 8, -0.12); shade(0, 8, CELL, 3, 0.4); } // painted stucco, cornice line
      else if (s === ST.POR) { noise(0.08, 3); for (let by = 0; by < CELL; by += 44) { shade(0, by, CELL, 2, -0.16); for (let bx = (by / 44) % 2 ? 48 : 0; bx < CELL; bx += 96) shade(bx, by, 2, 44, -0.12); } }
      else if (s === ST.CON) { noise(0.12, 3); shade(0, 0, CELL, 3, -0.15); shade(127, 0, 3, CELL, -0.12); }
      else noise(0.04, 4);
      if (row === 0) { // ---- upper floors ----
        if (s === ST.GEO) { shade(84, 34, 88, 14, -0.18); sash(94, 52, 68, 148, 3, 2); rect(84, 206, 88, 8, "#e2ded4", "k"); shade(84, 214, 88, 3, -0.3); }
        else if (s === ST.VIC) { rect(0, 30, CELL, 10, "#e4dccb", "k"); rect(0, 216, CELL, 10, "#e4dccb", "k"); sash(92, 46, 72, 164, 2, 1); }
        else if (s === ST.STU) { rect(74, 28, 108, 12, "#f6f4ee", "k"); shade(74, 40, 108, 4, -0.25); shade(80, 44, 96, 172, -0.06); sash(90, 52, 76, 156, 2, 2);
          for (let q = 0; q < 12; q++) rect(80 + q * 8, 186, 2, 30, "#1b1b1b", "k"); rect(78, 184, 100, 4, "#1b1b1b", "k"); }
        else if (s === ST.POR) { shade(82, 34, 92, 182, -0.28); glass(92, 44, 72, 164); rect(92, 96, 72, 5, "#d9d4c6", "k"); rect(126, 44, 4, 164, "#d9d4c6", "k");
          rect(72, 20, 112, 12, "#f1ede3", "k"); shade(72, 32, 112, 4, -0.3); rect(80, 210, 96, 8, "#ebe6da", "k"); }
        else if (s === ST.GLA) { glass(0, 0, CELL, 222); for (const x of [0, 85, 170]) rect(x, 0, 6, CELL, "#8a939a", "k"); rect(0, 222, CELL, 34, "#56606a", "k"); shade(0, 222, CELL, 3, 0.25);
          for (const x of [6, 91, 176]) shade(x, 0, 79, 222, (R() - 0.5) * 0.12); }
        else if (s === ST.CON) { rect(18, 36, 150, 112, "#eeeeea", "k"); glass(24, 42, 138, 100); rect(92, 42, 4, 100, "#eeeeea", "k"); door(184, 34, 52, 150);
          rect(0, 168, CELL, 52, "#c6c1b7", "k"); shade(0, 168, CELL, 4, 0.3); shade(0, 220, CELL, 8, -0.35); for (let q = 0; q < CELL; q += 16) rect(q, 156, 2, 12, "#2b2d30", "k"); rect(0, 154, CELL, 3, "#2b2d30", "k"); }
        else if (s === ST.MOD) { rect(30, 26, 132, 200, "#2b2d30", "k"); glass(38, 34, 116, 184); rect(94, 34, 4, 184, "#2b2d30", "k"); rect(38, 150, 116, 3, "#cfd6da", "k");
          rect(180, 26, 56, 200, "#62666b", "k"); shade(180, 26, 56, 200, -0.1); }
        else { shade(80, 40, 96, 20, -0.25); glass(88, 56, 80, 150); for (let q = 1; q < 4; q++) rect(88 + q * 20 - 1, 56, 3, 150, "#26282a", "k"); for (let q = 1; q < 6; q++) rect(88, 56 + q * 25 - 1, 80, 3, "#26282a", "k");
          rect(84, 206, 88, 8, "#bdb3a2", "k"); }
      } else if (row === 1) { // ---- plain ground floor ----
        if (s === ST.GEO) { rect(16, 20, 8, 236, "#f2efe8", "k"); rect(96, 20, 8, 236, "#f2efe8", "k"); rect(16, 14, 88, 8, "#f2efe8", "k");
          rect(24, 22, 72, 34, glassGrad(22, 34), "gl"); for (let q = 1; q < 6; q++) rect(24 + q * 12, 22, 2, 34, "#f2efe8", "k"); door(26, 58, 68, 198);
          sash(146, 60, 64, 130, 3, 2); for (let q = 0; q < 32; q++) rect(q * 8, 206, 2, 50, "#151515", "k"); rect(0, 204, CELL, 4, "#151515", "k"); }
        else if (s === ST.VIC) { rect(14, 30, 154, 226, "#e4dccb", "k"); shade(14, 30, 154, 6, 0.3); for (const x of [24, 74, 124]) glass(x, 60, 38, 140); rect(14, 200, 154, 56, "#d6cdb9", "k");
          rect(182, 20, 64, 30, "#e4dccb", "k"); door(188, 52, 52, 204); }
        else if (s === ST.STU) { for (let by = 0; by < CELL; by += 24) shade(0, by, CELL, 3, -0.14); rect(8, 18, 128, 16, "#f8f6f0", "k"); shade(8, 34, 128, 4, -0.25);
          rect(16, 34, 18, 222, "#f8f6f0", "k"); rect(110, 34, 18, 222, "#f8f6f0", "k"); shade(34, 34, 76, 222, -0.18); door(44, 64, 56, 192); sash(162, 60, 66, 140, 2, 2); }
        else if (s === ST.POR) { for (let by = 0; by < CELL; by += 32) shade(0, by, CELL, 6, -0.22); shade(74, 50, 108, 206, -0.3);
          g.save(); g.beginPath(); g.rect(X + 82, Y + 100, 92, 156); g.ellipse(X + 128, Y + 100, 46, 46, 0, Math.PI, 0); g.clip(); rect(82, 50, 92, 206, glassGrad(50, 206), "gl"); g.restore();
          rect(126, 54, 4, 202, "#d9d4c6", "k"); }
        else if (s === ST.GLA) { glass(0, 0, CELL, CELL); rect(0, 0, 8, CELL, "#7d868e", "k"); rect(124, 0, 8, CELL, "#7d868e", "k"); rect(0, 0, CELL, 10, "#56606a", "k"); rect(150, 120, 4, 136, "#c0c6cb", "k"); }
        else if (s === ST.CON) { rect(12, 40, 232, 216, "#7d8084", "k"); for (let q = 44; q < CELL; q += 10) shade(12, q, 232, 3, -0.25); shade(12, 40, 232, 6, -0.4); }
        else if (s === ST.MOD) { rect(10, 26, 236, 230, "#2b2d30", "k"); glass(18, 34, 150, 222); glass(178, 34, 60, 222); rect(178, 140, 60, 4, "#2b2d30", "k"); }
        else { g.save(); g.beginPath(); g.rect(X + 40, Y + 90, 176, 166); g.ellipse(X + 128, Y + 90, 88, 50, 0, Math.PI, 0); g.clip(); rect(40, 40, 176, 216, "#e2e2e2", "p");
          for (let q = 1; q < 8; q++) shade(40 + q * 22, 40, 2, 216, -0.25); g.restore(); shade(36, 36, 184, 10, -0.3); }
      } else { // ---- shopfront ground floor ----
        if (s === ST.POR) { for (let by = 0; by < CELL; by += 32) shade(0, by, CELL, 6, -0.22); rect(40, 40, 176, 216, "#2a2a2c", "k"); glass(48, 48, 160, 200); rect(126, 48, 4, 200, "#2a2a2c", "k"); rect(36, 16, 184, 22, "#e8e8e8", "p"); for (let q = 0; q < 5; q++) rect(70 + q * 24, 22, 14, 10, "#f1e6c8", "k"); }
        else if (s === ST.GLA) { glass(0, 0, CELL, CELL); rect(0, 0, CELL, 30, "#e8e8e8", "p"); rect(0, 0, 8, CELL, "#7d868e", "k"); rect(124, 30, 8, 226, "#7d868e", "k"); }
        else shopfront(["#1d1f22", "#2d2d2d", "#3a3532", "#26302a"][s % 4]);
      }
    }
    const tex = (cv) => { const t = new THREE.CanvasTexture(cv); t.anisotropy = G.render.renderer.capabilities.getMaxAnisotropy(); return t; };
    atlas = tex(c); atlas.colorSpace = THREE.SRGBColorSpace; mask = tex(m);
  }
  function makeDetail() { // tileable grain: asphalt speckle + faint paving joints, centred on 1.0 so it only modulates
    const N = 256, c = document.createElement("canvas"); c.width = c.height = N; const g = c.getContext("2d"), img = g.createImageData(N, N);
    for (let i = 0; i < N * N; i++) { const v = 128 + (Math.random() - 0.5) * 70 + (Math.random() < 0.03 ? 40 : 0); img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255; }
    g.putImageData(img, 0, 0); g.fillStyle = "rgba(0,0,0,0.10)"; for (let q = 0; q < N; q += 64) { g.fillRect(q, 0, 2, N); g.fillRect(0, q, N, 2); }
    detail = new THREE.CanvasTexture(c); detail.wrapS = detail.wrapT = THREE.RepeatWrapping; detail.anisotropy = 4;
    // water ripples: a tileable height field from whole-number sine waves; RG = surface slope, B = height (puddle shapes)
    const W = 256, wc = document.createElement("canvas"); wc.width = wc.height = W; const wg = wc.getContext("2d"), wi = wg.createImageData(W, W), hf = new Float32Array(W * W);
    const comps = []; for (let q = 0; q < 14; q++) comps.push([1 + Math.floor(Math.random() * 7) * (Math.random() < 0.5 ? -1 : 1), 1 + Math.floor(Math.random() * 7), Math.random() * 6.283, 1 / (1 + q * 0.35)]);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { let h = 0; for (const [a, b, p, amp] of comps) h += Math.sin(((a * x + b * y) / W) * 6.283 + p) * amp; hf[y * W + x] = h; }
    let lo = 1e9, hi = -1e9; for (const v of hf) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, dx = hf[y * W + ((x + 1) % W)] - hf[y * W + ((x + W - 1) % W)], dy = hf[((y + 1) % W) * W + x] - hf[((y + W - 1) % W) * W + x];
      wi.data[i * 4] = 128 + Math.max(-127, Math.min(127, dx * 40)); wi.data[i * 4 + 1] = 128 + Math.max(-127, Math.min(127, dy * 40)); wi.data[i * 4 + 2] = ((hf[i] - lo) / (hi - lo)) * 255; wi.data[i * 4 + 3] = 255;
    }
    wg.putImageData(wi, 0, 0); waves = new THREE.CanvasTexture(wc); waves.wrapS = waves.wrapT = THREE.RepeatWrapping;
  }

  // Each block's London style (district by real lat/lon, height, footprint) and its shopfronts are picked in the map
  // worker (js/uktilework.js styleBuildings), which sends the per-vertex style as the ukS attribute.

  // ---------- building material ----------
  function patchBuildings(mat) {
    mat.map = atlas; mat.roughness = 0.85; mat.metalness = 0;
    mat.customProgramCacheKey = () => "ukfacade2";
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.ukMask = { value: mask }; sh.uniforms.ukNight = U.night; sh.uniforms.ukWet = U.wet; sh.uniforms.ukDetail = { value: detail };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float ukS; varying float vUkS; varying vec3 ukW;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvUkS = ukS; ukW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", `#include <common>
          uniform sampler2D ukMask; uniform sampler2D ukDetail; uniform float ukNight; uniform float ukWet; varying float vUkS; varying vec3 ukW;
          float ukH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          vec3 ukPaintOf(float h) { // front doors and shop fascias: black, navy, racing green, oxblood, blue, mustard, red, slate
            return h < 0.2 ? vec3(0.012, 0.012, 0.014) : h < 0.33 ? vec3(0.014, 0.03, 0.08) : h < 0.46 ? vec3(0.012, 0.05, 0.022) : h < 0.57 ? vec3(0.1, 0.012, 0.016)
              : h < 0.67 ? vec3(0.028, 0.065, 0.2) : h < 0.75 ? vec3(0.5, 0.3, 0.03) : h < 0.87 ? vec3(0.34, 0.02, 0.02) : vec3(0.06, 0.07, 0.08); }`)
        .replace("#include <map_fragment>", `
          float sId = floor(vUkS + 0.5), plain = step(15.5, sId), shop = step(7.5, sId) * (1.0 - plain), style = sId - 8.0 * shop;
          vec2 uu = vMapUv; float row = uu.y < 1.0 ? 1.0 + shop : 0.0; // ground floor: plain or shopfront
          vec2 cell = 0.004 + 0.992 * fract(uu);
          vec2 auv = vec2((style + cell.x) / 8.0, 1.0 - (row + 1.0) / 3.0 + cell.y / 3.0);
          vec2 gx = dFdx(uu) * vec2(0.125, 0.3333), gy = dFdy(uu) * vec2(0.125, 0.3333);
          vec4 sampledDiffuseColor = textureGrad(map, auv, gx, gy);
          vec3 mk = textureGrad(ukMask, auv, gx, gy).rgb;
          if (plain > 0.5) { sampledDiffuseColor = vec4(vec3(0.82 + 0.36 * texture2D(ukDetail, ukW.xz / 40.0).r), 1.0); mk = vec3(0.0); } // roofs: felt / slate grain
          float ukGlass = mk.r, ukLitMask = mk.g, ukPaint = smoothstep(0.6, 0.9, mk.b), ukKeep = smoothstep(0.2, 0.45, mk.b) * (1.0 - ukPaint);
          diffuseColor *= sampledDiffuseColor;
          vec2 win = floor(uu) + vColor.rg * 97.0 + floor(ukW.xz / 300.0) * 7.13; // per bay, varied block to block
          float ukLit = ukLitMask * step(row > 1.5 ? 0.35 : 0.72, ukH(win)) * ukNight; // most shop windows stay lit after dark
          vec3 ukTint = mix(mix(vColor.rgb, ukPaintOf(ukH(win + 5.3)), ukPaint), vec3(1.0), max(ukGlass, ukKeep));`)
        .replace("#include <color_fragment>", "diffuseColor.rgb *= ukTint;")
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(mix(roughnessFactor * (1.0 - 0.45 * ukWet), 0.35, ukPaint), 0.06, ukGlass);")
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.55, ukGlass);")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += ukLit * mix(vec3(1.0, 0.78, 0.48), vec3(0.85, 0.92, 1.0), ukH(win + 3.1)) * (0.22 + 0.3 * ukH(win + 7.7) + 0.35 * step(1.5, row));");
    };
    mat.needsUpdate = true;
  }
  // ---------- ground: grain, the Thames and wet roads ----------
  // The painted map's water colour (#3f6f8f) marks rivers, docks and ponds: those pixels get a dark water body with
  // moving ripples that reflect the sky and the sun. When it rains, tarmac turns into a darker mirror with puddles.
  function patchGround(mat) {
    if (mat.userData.uk) return; mat.userData.uk = true;
    mat.customProgramCacheKey = () => "ukground2";
    const base = mat.onBeforeCompile; // js/ukworld.js groundMat: the map read with its sRGB decode (sampledDiffuseColor is linear)
    mat.onBeforeCompile = (sh, r) => {
      base.call(mat, sh, r);
      Object.assign(sh.uniforms, { ukDetail: { value: detail }, ukWaves: { value: waves }, ukWet: U.wet, ukTime: U.time, ukSkyHor: U.skyHor, ukSkyTop: U.skyTop, ukSunDir: U.sunDir, ukSunCol: U.sunCol, ukSunK: U.sunK });
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 ukWP;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nukWP = (modelMatrix * vec4(transformed, 1.0)).xz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
          varying vec2 ukWP; uniform sampler2D ukDetail; uniform sampler2D ukWaves; uniform float ukWet; uniform float ukTime;
          uniform vec3 ukSkyHor; uniform vec3 ukSkyTop; uniform vec3 ukSunDir; uniform vec3 ukSunCol; uniform float ukSunK;`)
        .replace("#include <map_fragment>", `#include <map_fragment>
          vec3 mc = sampledDiffuseColor.rgb; // linear map colour
          float ukWater = 1.0 - smoothstep(0.035, 0.09, distance(mc, vec3(0.0497, 0.159, 0.275)));
          float lum = dot(mc, vec3(0.333)), satr = max(mc.r, max(mc.g, mc.b)) - min(mc.r, min(mc.g, mc.b));
          float ukTar = (1.0 - smoothstep(0.15, 0.21, lum)) * (1.0 - smoothstep(0.025, 0.05, satr)) * (1.0 - ukWater);
          // fine grain at ~0.25 m and ~2 m (6 game units = 1 m), fading out with distance so it never shimmers
          float dd = length(vViewPosition);
          float gr = texture2D(ukDetail, ukWP / 64.0).r * 0.6 + texture2D(ukDetail, ukWP / 420.0).r * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.55 + 0.9 * gr, clamp(1.0 - dd / 2600.0, 0.0, 1.0) * (1.0 - ukWater));
          diffuseColor.rgb *= 1.0 - 0.35 * ukWet * (1.0 - ukWater);
          // water and wet-road reflections (the ground is Lambert, so the mirror term is added as emitted light)
          float puddle = smoothstep(0.55, 0.72, texture2D(ukWaves, ukWP / 1500.0).b) * ukTar;
          float refK = max(ukWater, ukWet * ukTar * (0.25 + 0.75 * puddle));
          vec2 w1 = texture2D(ukWaves, ukWP / 700.0 + vec2(ukTime * 0.011, ukTime * 0.004)).rg * 2.0 - 1.0;
          vec2 w2 = texture2D(ukWaves, ukWP / 260.0 - vec2(ukTime * 0.017, -ukTime * 0.012)).rg * 2.0 - 1.0;
          float rip = ukWater * 0.5 + ukWet * 0.06 * (1.0 - puddle);
          vec3 nW = normalize(vec3((w1.x + w2.x) * rip, 1.0, (w1.y + w2.y) * rip));
          vec3 Vw = normalize(cameraPosition - vec3(ukWP.x, 0.0, ukWP.y)), Rw = reflect(-Vw, nW);
          float fres = 0.03 + 0.97 * pow(1.0 - max(dot(nW, Vw), 0.0), 5.0);
          vec3 ukRefl = (mix(ukSkyHor, ukSkyTop, clamp(Rw.y * 1.4, 0.0, 1.0)) * fres * 0.78 + ukSunCol * pow(max(dot(Rw, ukSunDir), 0.0), 220.0) * ukSunK * 6.0) * refK;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.026, 0.032, 0.024), ukWater); // the Thames: murky green-brown`)
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += ukRefl;");
    };
    mat.needsUpdate = true;
  }

  // ---------- street lamps ----------
  function makeLamps() {
    // metres (the tile group is scaled to game units): a 6 m column with an arm and a lantern
    const pole = new THREE.CylinderGeometry(0.06, 0.1, 6, 6).translate(0, 3, 0);
    const arm = new THREE.BoxGeometry(0.08, 0.08, 1.2).translate(0, 5.9, -0.6);
    const base = new THREE.CylinderGeometry(0.16, 0.18, 0.6, 6).translate(0, 0.3, 0);
    poleGeo = mergeGeos([pole, arm, base]);
    lampGeo = new THREE.BoxGeometry(0.42, 0.16, 0.7).translate(0, 5.82, -1.15);
    poleMat = new THREE.MeshStandardMaterial({ color: 0x24272b, roughness: 0.55, metalness: 0.6 });
    // a warm pool of light on the road under each lamp (additive decal, no real light: that would cost too much)
    const pc = document.createElement("canvas"); pc.width = pc.height = 128; const pg = pc.getContext("2d"), rg = pg.createRadialGradient(64, 64, 0, 64, 64, 64);
    rg.addColorStop(0, "rgba(255,255,255,1)"); rg.addColorStop(0.35, "rgba(255,255,255,0.55)"); rg.addColorStop(1, "rgba(255,255,255,0)"); pg.fillStyle = rg; pg.fillRect(0, 0, 128, 128);
    poolGeo = new THREE.PlaneGeometry(11, 11).rotateX(-Math.PI / 2).translate(0, 0.08, -2.2);
    poolMat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(pc), color: 0xffb870, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, fog: true });
    headMat = new THREE.MeshStandardMaterial({ color: 0x9a9a92, emissive: 0xffc98a, emissiveIntensity: 0, roughness: 0.4 });
  }
  function mergeGeos(list) { // non-indexed merge of plain position/normal geometries
    const parts = list.map((g) => (g.index ? g.toNonIndexed() : g)); let n = 0; for (const p of parts) n += p.attributes.position.count;
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3); let o = 0;
    for (const p of parts) { pos.set(p.attributes.position.array, o * 3); nor.set(p.attributes.normal.array, o * 3); o += p.attributes.position.count; }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); return g;
  }

  // ---------- street furniture: kerbs, bus shelters, phone boxes, pillar boxes ----------
  // Props are merged from coloured parts (vertex colours) so each kind is one instanced draw per tile.
  function colored(parts) { // parts: [geometry, hex colour]
    const list = parts.map(([g, c]) => { const n = g.index ? g.toNonIndexed() : g, col = new THREE.Color(c), k = n.attributes.position.count, a = new Float32Array(k * 3); for (let i = 0; i < k; i++) { a[i * 3] = col.r; a[i * 3 + 1] = col.g; a[i * 3 + 2] = col.b; } n.setAttribute("color", new THREE.BufferAttribute(a, 3)); return n; });
    let n = 0; for (const g of list) n += g.attributes.position.count;
    const out = new THREE.BufferGeometry(), P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
    for (const g of list) { P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); C.set(g.attributes.color.array, o * 3); o += g.attributes.position.count; }
    out.setAttribute("position", new THREE.BufferAttribute(P, 3)); out.setAttribute("normal", new THREE.BufferAttribute(N, 3)); out.setAttribute("color", new THREE.BufferAttribute(C, 3));
    out.computeBoundingSphere(); return out;
  }
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  let props = null;
  function makeProps() { // metres; local -z faces the road
    const red = 0xb3121b, dark = 0x1d1f22, glass = 0x3b4a55, steel = 0x6d737a;
    props = {
      mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }),
      kerbMat: new THREE.MeshStandardMaterial({ color: 0xb9b5ab, roughness: 0.9 }),
      phone: colored([[box(1, 2.4, 1, 0, 1.2, 0), red], [box(1.06, 0.3, 1.06, 0, 2.55, 0), red], [box(0.7, 1.3, 1.02, 0, 1.45, 0), glass], [box(1.02, 1.3, 0.7, 0, 1.45, 0), glass],
        [box(0.9, 0.16, 1.03, 0, 2.28, 0), dark], [box(1.03, 0.16, 0.9, 0, 2.28, 0), dark], [box(1.1, 0.12, 1.1, 0, 0.06, 0), dark]]),
      post: colored([[new THREE.CylinderGeometry(0.26, 0.26, 1.25, 12).translate(0, 0.72, 0), red], [new THREE.SphereGeometry(0.29, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.33, 0), red],
        [new THREE.CylinderGeometry(0.3, 0.32, 0.12, 12).translate(0, 0.06, 0), dark], [box(0.22, 0.04, 0.05, 0, 1.12, -0.26), dark]]),
      shelter: colored([[box(4, 0.08, 1.6, 0, 2.5, 0), steel], [box(4, 1.9, 0.04, 0, 1.4, 0.75), glass], [box(0.04, 1.9, 1.4, -1.98, 1.4, 0.05), glass], [box(0.04, 1.9, 1.4, 1.98, 1.4, 0.05), glass],
        [box(0.08, 2.5, 0.08, -1.96, 1.25, 0.76), steel], [box(0.08, 2.5, 0.08, 1.96, 1.25, 0.76), steel], [box(0.08, 2.5, 0.08, -1.96, 1.25, -0.7), steel], [box(0.08, 2.5, 0.08, 1.96, 1.25, -0.7), steel],
        [box(2.4, 0.08, 0.4, 0, 0.5, 0.5), dark], [box(0.5, 0.5, 0.05, 1.5, 2.2, -0.78), 0xd62828], [box(0.06, 2.8, 0.06, 2.3, 1.4, -0.75), steel]]),
    };
  }
  function instanced(geo, mat, L, group) { const n = L.length / 3; if (!n) return 0; const m = new THREE.InstancedMesh(geo, mat, n), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) { q.setFromAxisAngle(up, L[i * 3 + 2]); m.setMatrixAt(i, M.compose(v.set(L[i * 3], 0, L[i * 3 + 1]), q, one)); }
    m.castShadow = true; m.computeBoundingSphere(); group.add(m); return n; }

  // kerbs and lamps come in pieces of the tile: js/ukworld.js shows each piece when it is in reach (userData.cull)
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0), _one = new THREE.Vector3(1, 1, 1), _v = new THREE.Vector3();
  function morePieces(t, r) {
    const st = r.street, m = _m, q = _q, up = _up, one = _one, v = _v, t0 = performance.now(); let did = 0;
    while (r.dressAt < st.pieces.length && (did++ === 0 || performance.now() - t0 < 4)) {
      const pc = st.pieces[r.dressAt++];
      const g = new THREE.Group(); g.userData.cull = pc.sphere; g.userData.hold = true; g.visible = false;
      if (pc.kerbPos.length) { const kg = new THREE.BufferGeometry(); kg.setAttribute("position", new THREE.BufferAttribute(pc.kerbPos, 3)); kg.setAttribute("normal", new THREE.BufferAttribute(pc.kerbNor, 3)); kg.computeBoundingSphere();
        const k = new THREE.Mesh(kg, props.kerbMat); k.receiveShadow = true; g.add(k); UR.kerbTris += kg.attributes.position.count / 3; }
      const L = pc.lamps, n = L.length / 3;
      if (n) {
        const poles = new THREE.InstancedMesh(poleGeo, poleMat, n), heads = new THREE.InstancedMesh(lampGeo, headMat, n), pool = new THREE.InstancedMesh(poolGeo, poolMat, n);
        for (let i = 0; i < n; i++) { q.setFromAxisAngle(up, L[i * 3 + 2]); m.compose(v.set(L[i * 3], 0, L[i * 3 + 1]), q, one); poles.setMatrixAt(i, m); heads.setMatrixAt(i, m); pool.setMatrixAt(i, m); }
        poles.computeBoundingSphere(); heads.computeBoundingSphere(); pool.computeBoundingSphere(); pool.renderOrder = 2; pool.visible = poolMat.opacity > 0; pool.userData.tile = t; pools.add(pool);
        g.add(poles, heads, pool); UR.lampTotal += n;
      }
      if (G.ukStreets) G.ukStreets.piece(g, pc); // markings, zebras, street trees (js/ukstreets.js)
      t.group.add(g);
    }
    return r.dressAt < st.pieces.length;
  }
  const UR = (G.ukRealism = {
    uniforms: U,
    // Called once per frame until it returns false: the first call does the tile-wide things, later calls add its
    // pieces (kerbs, lamps, markings, trees) a few milliseconds' worth at a time, instead of ~30 ms in one frame.
    tile(t, r) {
      if (r.dressAt != null) return morePieces(t, r);
      r.dressAt = 0;
      UR.prep();
      const ground = t.group.children[0]; if (ground && ground.material && ground.material.map) patchGround(ground.material);
      if (G.ukLandmarks) G.ukLandmarks.tile(t, r); // real landmark models replace the map's blocks (js/uklandmarks.js)
      const st = r.street; if (!st) return; // placed in the map worker (js/uktilework.js)
      if (st.styles) { for (let i = 0; i < 8; i++) UR.styleCount[i] += st.styles.styleCount[i]; UR.shopWalls += st.styles.shopWalls; } // London building styles (picked in the worker)
      UR.props.shelter += instanced(props.shelter, props.mat, st.shelter, t.group); UR.props.phone += instanced(props.phone, props.mat, st.phone, t.group); UR.props.post += instanced(props.post, props.mat, st.post, t.group);
      return st.pieces.length > 0;
    },
    // textures, lamp and prop shapes, and the building shader patch: made behind the title (below), else on the first tile
    prep() {
      if (!atlas) { makeAtlas(); makeDetail(); makeLamps(); makeProps(); }
      const mats = G.ukWorld && G.ukWorld.mats; if (mats && !patched) { patched = true; patchBuildings(mats.bld); }
    },
    groundPatch: (mat) => { if (!atlas) UR.prep(); patchGround(mat); }, // js/ukworld.js, as each tile's ground is made: compiled once, patched
    lampTotal: 0, kerbTris: 0, styleCount: [0, 0, 0, 0, 0, 0, 0, 0], shopWalls: 0, styles: ST, props: { shelter: 0, phone: 0, post: 0 }, facadePatched: () => patched, colored, propMat: () => props.mat,
  });
  // behind the title: the facade pictures and the patched building shader are ready before the first building is drawn
  (function prepSoon() { if (G.ukWorld && G.ukWorld.mats) { try { UR.prep(); } catch (e) { /* made on the first tile instead */ } return; } requestAnimationFrame(prepSoon); })();
  // ---------- real London weather on start (Open-Meteo: free, no key; only London's fixed coordinates are sent) ----------
  // Rain and cloud now in London set the game's weather for its first stretch; after that the usual cycle takes over.
  // Automated test browsers (navigator.webdriver) keep the game's own weather so test runs stay repeatable.
  UR.applyWeather = (cur) => {
    const mm = +cur.precipitation || 0, cloud = +cur.cloud_cover || 0, code = +cur.weather_code || 0, fog = code === 45 || code === 48;
    const rain = mm <= 0.05 ? 0 : Math.min(1, 0.35 + mm * 0.2);
    Object.assign(G.weather, { rain, target: rain, t: 600, overcast: Math.max(fog ? 1 : 0, Math.max(0, cloud - 40) / 60), live: { mm, cloud, code } });
    return G.weather;
  };
  if (!navigator.webdriver && !/[?&]weather=off/.test(location.search)) {
    fetch("https://api.open-meteo.com/v1/forecast?latitude=51.5074&longitude=-0.1278&current=precipitation,cloud_cover,weather_code")
      .then((r) => (r.ok ? r.json() : null)).then((j) => { if (j && j.current) UR.applyWeather(j.current); }).catch(() => {});
  }
  let sunLight = null; const SKY_TOP = new THREE.Color(0.72, 0.84, 1.08);
  // night / wet levels follow the game's clock and weather
  (function tick() {
    const h = G.state ? G.state.hour : 12, dark = G.render.darkness ? Math.min(1, G.render.darkness(h) / 0.68) : 0;
    U.night.value = Math.max(0, Math.min(1, (dark - 0.25) / 0.6)); U.wet.value = G.render.wetness ? G.render.wetness() : 0;
    U.time.value = performance.now() / 1000;
    const sc = G.render.scene; if (sc) { // sky and sun for the water / wet-road reflections
      if (sc.fog) { U.skyHor.value.copy(sc.fog.color); U.skyTop.value.copy(sc.fog.color).multiply(SKY_TOP); }
      if (!sunLight) sc.traverse((o) => { if (o.isDirectionalLight && o.castShadow) sunLight = o; });
      if (sunLight) { U.sunDir.value.subVectors(sunLight.position, sunLight.target.position).normalize(); U.sunCol.value.copy(sunLight.color); U.sunK.value = Math.max(0, Math.min(1, U.sunDir.value.y * 4)) * (1 - U.night.value) * Math.min(1, sunLight.intensity / 2); }
    }
    if (headMat) { headMat.emissiveIntensity = U.night.value * 3.5; poolMat.opacity = U.night.value * (0.55 + 0.35 * U.wet.value); /* wet pavement throws the lamp light back brighter */ for (const p of pools) { if (p.userData.tile.dead) pools.delete(p); else p.visible = poolMat.opacity > 0.01; } }
    requestAnimationFrame(tick);
  })();
})();
