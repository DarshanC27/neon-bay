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
  const AW = 4, AH = 2, CELL = 256; // atlas: 4 styles across; top row = upper floors, bottom row = ground floor
  const U = { night: { value: 0 }, wet: { value: 0 } };
  let atlas = null, mask = null, detail = null, lampGeo = null, poleGeo = null, poleMat = null, headMat = null, poolGeo = null, poolMat = null, patched = false;
  const pools = new Set(); // light-pool meshes, shown only after dusk

  // ---------- textures ----------
  function makeAtlas() {
    const c = document.createElement("canvas"), m = document.createElement("canvas");
    c.width = m.width = AW * CELL; c.height = m.height = AH * CELL;
    const g = c.getContext("2d"), k = m.getContext("2d");
    // mask channels: R = glass (glossy, not tinted by the wall colour), G = window that can light up at night
    const rect = (x, y, w, h, col, glass, lit) => { g.fillStyle = col; g.fillRect(x, y, w, h); k.fillStyle = `rgb(${glass ? 255 : 0},${lit ? 255 : 0},0)`; k.fillRect(x, y, w, h); };
    const glassGrad = (x, y, w, h) => { const gr = g.createLinearGradient(x, y, x, y + h); gr.addColorStop(0, "#4f6272"); gr.addColorStop(0.55, "#2a3540"); gr.addColorStop(1, "#1a2129"); return gr; };
    const noise = (x0, y0, w, h, a, step = 2) => { for (let y = y0; y < y0 + h; y += step) for (let x = x0; x < x0 + w; x += step) { const v = Math.random(); g.fillStyle = `rgba(${v > 0.5 ? 255 : 0},${v > 0.5 ? 255 : 0},${v > 0.5 ? 255 : 0},${Math.abs(v - 0.5) * a})`; g.fillRect(x, y, step, step); } };
    k.fillStyle = "#000"; k.fillRect(0, 0, m.width, m.height);
    for (let s = 0; s < AW; s++) for (let row = 0; row < AH; row++) {
      const X = s * CELL, Y = row * CELL, ground = row === 1;
      // wall: near-white so the building's own colour tints it
      g.fillStyle = "#f4f2ee"; g.fillRect(X, Y, CELL, CELL);
      if (s === 0) { // London brick: courses of bricks with lighter mortar, varied bricks
        for (let by = 0; by < CELL; by += 8) for (let bx = -((by / 8) % 2) * 12; bx < CELL; bx += 24) { const v = 0.86 + Math.random() * 0.16; g.fillStyle = `rgb(${255 * v | 0},${250 * v | 0},${244 * v | 0})`; g.fillRect(X + Math.max(0, bx) + 1, Y + by + 1, Math.min(22, CELL - Math.max(0, bx)), 6); }
        noise(X, Y, CELL, CELL, 0.12);
      } else if (s === 1) { // stone / stucco: smooth with rusticated joints and a cornice band
        noise(X, Y, CELL, CELL, 0.06, 4); g.fillStyle = "rgba(0,0,0,0.12)"; for (let by = 0; by < CELL; by += 32) g.fillRect(X, Y + by, CELL, 2);
        if (!ground) { g.fillStyle = "rgba(0,0,0,0.18)"; g.fillRect(X, Y + 14, CELL, 4); g.fillStyle = "rgba(255,255,255,0.5)"; g.fillRect(X, Y + 8, CELL, 6); }
      } else if (s === 2) { // glass curtain wall: almost all glass, thin mullions
        noise(X, Y, CELL, CELL, 0.04, 4);
      } else { // concrete office: ribbon windows between spandrel bands
        noise(X, Y, CELL, CELL, 0.1, 3); g.fillStyle = "rgba(0,0,0,0.08)"; for (let bx = 0; bx < CELL; bx += 64) g.fillRect(X + bx, Y, 3, CELL);
      }
      if (!ground) {
        if (s === 0) { // tall sash window with a white frame, glazing bars and a stone sill
          rect(X + 78, Y + 46, 100, 172, "#efece6", false, false);
          rect(X + 86, Y + 54, 84, 156, glassGrad(X, Y + 54, 84, 156), true, true);
          rect(X + 86, Y + 128, 84, 6, "#efece6", false, false); rect(X + 125, Y + 54, 5, 156, "#efece6", false, false);
          rect(X + 70, Y + 218, 116, 10, "#dcd8cf", false, false);
          g.fillStyle = "rgba(0,0,0,0.25)"; g.fillRect(X + 70, Y + 228, 116, 4); // sill shadow
        } else if (s === 1) {
          rect(X + 64, Y + 40, 128, 186, "#e9e5dc", false, false); // architrave
          rect(X + 76, Y + 52, 104, 166, glassGrad(X, Y + 52, 104, 166), true, true);
          rect(X + 76, Y + 120, 104, 5, "#e9e5dc", false, false); rect(X + 125, Y + 52, 6, 166, "#e9e5dc", false, false);
          rect(X + 58, Y + 30, 140, 10, "#d8d3c8", false, false); // pediment line
        } else if (s === 2) {
          rect(X + 4, Y + 4, CELL - 8, CELL - 26, glassGrad(X, Y, CELL, CELL), true, true);
          rect(X, Y + CELL - 22, CELL, 22, "#8d969e", false, false); // floor slab band
          rect(X + CELL / 2 - 2, Y, 4, CELL, "#7d868e", false, false);
        } else {
          rect(X, Y + 70, CELL, 120, glassGrad(X, Y + 70, CELL, 120), true, true);
          for (let bx = 0; bx < CELL; bx += 64) rect(X + bx, Y + 70, 5, 120, "#cfccc6", false, false);
        }
      } else { // ground floor
        if (s === 0) { // front door with fanlight and a window
          rect(X + 30, Y + 70, 62, 186, "#1d2a24", false, false); rect(X + 30, Y + 48, 62, 22, glassGrad(X, Y + 48, 62, 22), true, true);
          rect(X + 84, Y + 160, 4, 10, "#c9a54a", false, false);
          rect(X + 128, Y + 70, 96, 140, "#efece6", false, false); rect(X + 136, Y + 78, 80, 124, glassGrad(X, Y + 78, 80, 124), true, true);
        } else { // shopfront: fascia sign, big display window, door
          const fascia = ["#1f3b5a", "#5a1f2a", "#20402c", "#2b2b2b", "#6a4a1a"][Math.floor(Math.random() * 5)];
          rect(X, Y + 20, CELL, 42, fascia, false, false);
          g.fillStyle = "rgba(255,240,200,0.75)"; for (let q = 0; q < 6; q++) g.fillRect(X + 40 + q * 30, Y + 34, 18, 14); // lettering blocks
          rect(X + 8, Y + 70, CELL - 16, 186, "#2a2a2c", false, false);
          rect(X + 16, Y + 78, 150, 150, glassGrad(X, Y + 78, 150, 150), true, true);
          rect(X + 176, Y + 78, 64, 178, glassGrad(X, Y + 78, 64, 178), true, true);
          rect(X + 8, Y + 228, 168, 28, "#3a3a3c", false, false); // stall riser
        }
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
  }

  // ---------- building material ----------
  function patchBuildings(mat) {
    mat.map = atlas; mat.roughness = 0.85; mat.metalness = 0;
    mat.customProgramCacheKey = () => "ukfacade1";
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.ukMask = { value: mask }; sh.uniforms.ukNight = U.night; sh.uniforms.ukWet = U.wet;
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nuniform sampler2D ukMask; uniform float ukNight; uniform float ukWet;\nfloat ukH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }")
        .replace("#include <map_fragment>", `
          // style from the wall colour: brick (red / yellow stock), light stone / stucco, glass (blue-grey), concrete
          vec3 wc = vColor.rgb; float lum = dot(wc, vec3(0.33));
          float style = wc.b > wc.r + 0.03 ? 2.0 : (wc.r - wc.b > 0.22 ? 0.0 : (lum > 0.8 ? 1.0 : (wc.r - wc.b > 0.12 ? 0.0 : 3.0)));
          vec2 uu = vMapUv; float row = uu.y < 1.0 ? 1.0 : 0.0; // the ground floor
          vec2 cell = 0.004 + 0.992 * fract(uu);
          // canvas row 0 (upper floors) is the top half of the texture, which is v in [0.5, 1]
          vec2 auv = vec2((style + cell.x) / 4.0, row > 0.5 ? cell.y * 0.5 : 0.5 + cell.y * 0.5);
          vec2 gx = dFdx(uu) * vec2(0.25, 0.5), gy = dFdy(uu) * vec2(0.25, 0.5);
          vec4 sampledDiffuseColor = textureGrad(map, auv, gx, gy);
          vec3 mk = textureGrad(ukMask, auv, gx, gy).rgb;
          float ukGlass = mk.r, ukLitMask = mk.g;
          diffuseColor *= sampledDiffuseColor;
          vec2 win = floor(uu) + wc.rg * 97.0;
          float ukLit = ukLitMask * step(0.72, ukH(win)) * ukNight;`)
        .replace("#include <color_fragment>", "diffuseColor.rgb *= mix(vColor.rgb, vec3(1.0), ukGlass);")
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor * (1.0 - 0.45 * ukWet), 0.06, ukGlass);")
        .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.55, ukGlass);")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += ukLit * mix(vec3(1.0, 0.78, 0.48), vec3(0.85, 0.92, 1.0), ukH(win + 3.1)) * (0.22 + 0.3 * ukH(win + 7.7));");
    };
    mat.needsUpdate = true;
  }
  function patchGround(mat) {
    if (mat.userData.uk) return; mat.userData.uk = true;
    mat.customProgramCacheKey = () => "ukground1";
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.ukDetail = { value: detail }; sh.uniforms.ukWet = U.wet;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 ukWP;")
        .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nukWP = (modelMatrix * vec4(transformed, 1.0)).xz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec2 ukWP; uniform sampler2D ukDetail; uniform float ukWet;")
        .replace("#include <map_fragment>", `#include <map_fragment>
          // fine grain at ~0.25 m and ~2 m (6 game units = 1 m), fading out with distance so it never shimmers
          float dd = length(vViewPosition);
          float gr = texture2D(ukDetail, ukWP / 64.0).r * 0.6 + texture2D(ukDetail, ukWP / 420.0).r * 0.4;
          diffuseColor.rgb *= mix(1.0, 0.55 + 0.9 * gr, clamp(1.0 - dd / 2600.0, 0.0, 1.0));
          diffuseColor.rgb *= 1.0 - 0.35 * ukWet;`);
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
  function lampsFor(r) { // lamp spots along roads (metres, tile local), both sides, ~32 m apart, staggered
    const out = [], step = 32, mob = G.settings && G.settings.mobile;
    for (const rd of r.roadLines || []) {
      if (rd.rank < 3 || rd.br) continue; const a = rd.p, off = rd.w / 2 + 1.4; let acc = 0, side = 1;
      for (let i = 0; i < a.length - 2; i += 2) {
        const x0 = a[i], z0 = a[i + 1], x1 = a[i + 2], z1 = a[i + 3], l = Math.hypot(x1 - x0, z1 - z0); if (l < 0.01) continue;
        const dx = (x1 - x0) / l, dz = (z1 - z0) / l;
        for (let s = step - acc; s < l; s += step) {
          side = -side; const x = x0 + dx * s - dz * off * side, z = z0 + dz * s + dx * off * side;
          if (x < 0 || z < 0 || x > r.T || z > r.T) continue; // the neighbouring tile owns it
          out.push(x, z, Math.atan2(-dz * side, dx * side)); // the arm (local -z) reaches over the road
        }
        acc = (acc + l) % step;
      }
      if (out.length > (mob ? 600 : 1500) * 3) break;
    }
    return out;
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
  function wallGrid(r) { // 10 m cells of building walls (metres), to keep props off and out of buildings
    const g = new Map(), w = r.walls || [], C = 10;
    for (let i = 0; i < w.length; i += 5) { const x0 = Math.min(w[i], w[i + 2]), x1 = Math.max(w[i], w[i + 2]), z0 = Math.min(w[i + 1], w[i + 3]), z1 = Math.max(w[i + 1], w[i + 3]);
      for (let cx = Math.floor(x0 / C); cx <= Math.floor(x1 / C); cx++) for (let cz = Math.floor(z0 / C); cz <= Math.floor(z1 / C); cz++) { const k = cx * 4096 + cz; let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(i); } }
    return (x, z, pad) => { const cx = Math.floor(x / C), cz = Math.floor(z / C);
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const a = g.get((cx + dx) * 4096 + cz + dz); if (a) for (const i of a) {
        const ax = w[i], az = w[i + 1], bx = w[i + 2] - ax, bz = w[i + 3] - az, l = bx * bx + bz * bz; let k = l ? ((x - ax) * bx + (z - az) * bz) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k;
        if (Math.hypot(x - ax - bx * k, z - az - bz * k) < pad) return true; } }
      return false; };
  }
  function junctions(r) { // road vertices shared by two or more road lines (or a line's own ends): kerbs stop short of these
    const cnt = new Map(), key = (x, z) => Math.round(x * 2) + "," + Math.round(z * 2), pts = [];
    for (const rd of r.roadLines || []) { if (rd.rank < 2) continue; const a = rd.p, seen = new Set();
      for (let i = 0; i < a.length; i += 2) { const k = key(a[i], a[i + 1]); if (seen.has(k)) continue; seen.add(k); const end = i === 0 || i === a.length - 2; const c = cnt.get(k) || { n: 0, x: a[i], z: a[i + 1] }; c.n += end ? 1 : 2; cnt.set(k, c); } }
    for (const c of cnt.values()) if (c.n >= 2) pts.push(c.x, c.z);
    const C = 20, g = new Map(); for (let i = 0; i < pts.length; i += 2) { const k = Math.floor(pts[i] / C) * 4096 + Math.floor(pts[i + 1] / C); let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(pts[i], pts[i + 1]); }
    return (x, z, rad) => { const cx = Math.floor(x / C), cz = Math.floor(z / C); for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { const a = g.get((cx + dx) * 4096 + cz + dz); if (a) for (let i = 0; i < a.length; i += 2) if (Math.hypot(a[i] - x, a[i + 1] - z) < rad) return true; } return false; };
  }
  function kerbsFor(r, nearJ) { // a 15 cm kerb (top + road-facing side) along both edges of every real road, broken at junctions
    const P = [], N = [], H = 0.15, KW = 0.3, step = 6;
    const quad = (a, b, c, d, nx, ny, nz) => { P.push(...a, ...b, ...c, ...a, ...c, ...d); for (let i = 0; i < 6; i++) N.push(nx, ny, nz); };
    for (const rd of r.roadLines || []) {
      if (rd.rank < 2 || rd.br) continue; const a = rd.p, half = rd.w / 2, jr = half + 6;
      for (let i = 0; i < a.length - 2; i += 2) {
        const x0 = a[i], z0 = a[i + 1], x1 = a[i + 2], z1 = a[i + 3], l = Math.hypot(x1 - x0, z1 - z0); if (l < 0.2) continue;
        const dx = (x1 - x0) / l, dz = (z1 - z0) / l, n = Math.max(1, Math.round(l / step));
        for (let q = 0; q < n; q++) {
          const s0 = (q / n) * l, s1 = ((q + 1) / n) * l, mx = x0 + dx * (s0 + s1) / 2, mz = z0 + dz * (s0 + s1) / 2;
          if (nearJ(mx, mz, jr)) continue;
          for (const sd of [-1, 1]) {
            const ox = -dz * sd, oz = dx * sd, ax = x0 + dx * s0, az = z0 + dz * s0, bx = x0 + dx * s1, bz = z0 + dz * s1;
            const i0 = [ax + ox * half, 0, az + oz * half], i1 = [bx + ox * half, 0, bz + oz * half];
            const t0 = [i0[0], H, i0[2]], t1 = [i1[0], H, i1[2]], o0 = [ax + ox * (half + KW), H, az + oz * (half + KW)], o1 = [bx + ox * (half + KW), H, bz + oz * (half + KW)];
            if (sd > 0) { quad(t0, t1, o1, o0, 0, 1, 0); quad(i0, i1, t1, t0, -ox, 0, -oz); } else { quad(t0, o0, o1, t1, 0, 1, 0); quad(i0, t0, t1, i1, -ox, 0, -oz); }
          }
        }
      }
    }
    if (!P.length) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3)); g.computeBoundingSphere(); return g;
  }
  function nearestRoadIn(r, x, z) { let best = null, bd = 40; for (const rd of r.roadLines || []) { const a = rd.p; for (let i = 0; i < a.length - 2; i += 2) {
    const ax = a[i], az = a[i + 1], bx = a[i + 2] - ax, bz = a[i + 3] - az, l = bx * bx + bz * bz; let k = l ? ((x - ax) * bx + (z - az) * bz) / l : 0; k = k < 0 ? 0 : k > 1 ? 1 : k;
    const px = ax + bx * k, pz = az + bz * k, d = Math.hypot(x - px, z - pz); if (d < bd) { bd = d; best = { px, pz, w: rd.w, dx: bx / Math.sqrt(l || 1), dz: bz / Math.sqrt(l || 1) }; } } } return best; }
  function propsFor(r, hit) { // [kind, x, z, angle]: bus shelters at real bus stops, phone and pillar boxes spread along the pavements
    const out = { shelter: [], phone: [], post: [] }, face = (px, pz, x, z) => Math.atan2(-(px - x), -(pz - z)); // local -z toward the road point
    for (const p of r.pois || []) { if (p.c !== "bus" && p.s !== "bus_stop") continue; const rd = nearestRoadIn(r, p.x, p.z); if (!rd) continue;
      const vx = p.x - rd.px, vz = p.z - rd.pz, vl = Math.hypot(vx, vz) || 1, off = rd.w / 2 + 2.2, x = rd.px + vx / vl * off, z = rd.pz + vz / vl * off;
      if (!hit(x, z, 1.6)) out.shelter.push(x, z, face(rd.px, rd.pz, x, z)); }
    let acc = 0, seed = 1;
    for (const rd of r.roadLines || []) { if (rd.rank < 3 || rd.rank > 6 || rd.br) continue; const a = rd.p;
      for (let i = 0; i < a.length - 2; i += 2) { const x0 = a[i], z0 = a[i + 1], l = Math.hypot(a[i + 2] - x0, a[i + 3] - z0); if (l < 1) continue; const dx = (a[i + 2] - x0) / l, dz = (a[i + 3] - z0) / l;
        for (acc += l; acc > 140; acc -= 140) { seed = (seed * 16807) % 2147483647; const sd = seed & 1 ? 1 : -1, s = l - (acc - 140) * 0.5, off = rd.w / 2 + 1.1;
          const rx = x0 + dx * Math.max(0, Math.min(l, s)), rz = z0 + dz * Math.max(0, Math.min(l, s)), x = rx - dz * sd * off, z = rz + dx * sd * off;
          if (x < 0 || z < 0 || x > r.T || z > r.T || hit(x, z, 1)) continue;
          (seed % 3 === 0 ? out.phone : out.post).push(x, z, face(rx, rz, x, z)); } } }
    return out;
  }
  function instanced(geo, mat, L, group) { const n = L.length / 3; if (!n) return 0; const m = new THREE.InstancedMesh(geo, mat, n), M = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) { q.setFromAxisAngle(up, L[i * 3 + 2]); m.setMatrixAt(i, M.compose(v.set(L[i * 3], 0, L[i * 3 + 1]), q, one)); }
    m.castShadow = true; m.computeBoundingSphere(); group.add(m); return n; }

  const UR = (G.ukRealism = {
    uniforms: U,
    tile(t, r) {
      if (!atlas) { makeAtlas(); makeDetail(); makeLamps(); makeProps(); }
      const mats = G.ukWorld && G.ukWorld.mats; if (mats && !patched) { patched = true; patchBuildings(mats.bld); }
      const ground = t.group.children[0]; if (ground && ground.material && ground.material.map) patchGround(ground.material);
      if (G.ukLandmarks) G.ukLandmarks.tile(t, r); // real landmark models replace the map's blocks (js/uklandmarks.js)
      const hit = wallGrid(r), nearJ = junctions(r);
      const kg = kerbsFor(r, nearJ); if (kg) { const k = new THREE.Mesh(kg, props.kerbMat); k.receiveShadow = true; t.group.add(k); UR.kerbTris += kg.attributes.position.count / 3; }
      const pp = propsFor(r, hit); UR.props.shelter += instanced(props.shelter, props.mat, pp.shelter, t.group); UR.props.phone += instanced(props.phone, props.mat, pp.phone, t.group); UR.props.post += instanced(props.post, props.mat, pp.post, t.group);
      const L0 = lampsFor(r), L = []; for (let i = 0; i < L0.length; i += 3) if (!hit(L0[i], L0[i + 1], 0.8)) L.push(L0[i], L0[i + 1], L0[i + 2]); // no lamps inside buildings
      const n = L.length / 3; if (!n) return;
      const poles = new THREE.InstancedMesh(poleGeo, poleMat, n), heads = new THREE.InstancedMesh(lampGeo, headMat, n), pool = new THREE.InstancedMesh(poolGeo, poolMat, n), m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < n; i++) { q.setFromAxisAngle(up, L[i * 3 + 2]); m.compose(new THREE.Vector3(L[i * 3], 0, L[i * 3 + 1]), q, one); poles.setMatrixAt(i, m); heads.setMatrixAt(i, m); pool.setMatrixAt(i, m); }
      poles.computeBoundingSphere(); heads.computeBoundingSphere();
      pool.computeBoundingSphere(); pool.renderOrder = 2; pool.visible = poolMat.opacity > 0; pools.add(pool); pool.addEventListener("removed", () => pools.delete(pool));
      t.group.add(poles, heads, pool); UR.lampTotal += n;
    },
    lampTotal: 0, kerbTris: 0, props: { shelter: 0, phone: 0, post: 0 }, facadePatched: () => patched, colored,
  });
  // night / wet levels follow the game's clock and weather
  (function tick() {
    const h = G.state ? G.state.hour : 12, dark = G.render.darkness ? Math.min(1, G.render.darkness(h) / 0.68) : 0;
    U.night.value = Math.max(0, Math.min(1, (dark - 0.25) / 0.6)); U.wet.value = G.render.wetness ? G.render.wetness() : 0;
    if (headMat) { headMat.emissiveIntensity = U.night.value * 3.5; poolMat.opacity = U.night.value * 0.55; for (const p of pools) { if (!p.parent || !p.parent.parent) pools.delete(p); else p.visible = poolMat.opacity > 0.01; } }
    requestAnimationFrame(tick);
  })();
})();
