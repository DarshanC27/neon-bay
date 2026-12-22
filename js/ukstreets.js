// ---------- London street detail on the real UK map (M1 roads; see docs/GAME_PLAN.md) ----------
// Built per tile from the map's own road centre lines (metres, tile local), called by js/ukrealism.js:
//  - road markings as one flat mesh per tile: centre and lane lines, double yellow lines on side streets and double
//    red lines on main roads (London red routes), parking bays, red bus lanes, stop lines with pedestrian crossing
//    studs at junctions, give-way lines where side streets join
//  - zebra crossings mid-block on quieter roads: stripes, zig-zags, give-way lines and flashing Belisha beacons
//  - London plane trees along residential streets
// Nothing here collides or changes the roads the traffic uses.
(function () {
  if (!G.UK) return;
  const col = (h) => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
  const WHITE = col(0xeeeee6), YELLOW = col(0xe2ac14), RED = col(0xb3161c), BUS = col(0x7a2a25), BLACK = col(0x2a2b2d);
  const hash = (n) => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); return ((n ^ (n >>> 15)) >>> 0) / 4294967296; };
  let mat = null, beaconGeo = null, globeGeo = null, globeMat = null;

  function setup() {
    mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    // Belisha beacon: a black-and-white banded post (metres) with an amber globe that flashes
    const parts = [[new THREE.CylinderGeometry(0.16, 0.18, 0.2, 10).translate(0, 0.1, 0), 0x1d1f22]];
    for (let b = 0; b < 8; b++) parts.push([new THREE.CylinderGeometry(0.06, 0.06, 0.3, 8).translate(0, 0.2 + b * 0.3 + 0.15, 0), b % 2 ? 0x111111 : 0xf2f2f2]);
    beaconGeo = G.ukRealism.colored(parts);
    globeGeo = new THREE.SphereGeometry(0.2, 14, 10).translate(0, 2.82, 0);
    globeMat = new THREE.MeshStandardMaterial({ color: 0xd98a1a, emissive: 0xffa31a, emissiveIntensity: 1, roughness: 0.3 });
  }

  // the markings, zebras and trees are laid out in the map worker (js/uktilework.js markings) and arrive per piece

  const US = (G.ukStreets = {
    markTris: 0, zebras: 0, streetTrees: 0,
    piece(g, pc) { // g: one piece of a tile (js/ukrealism.js), pc: its arrays from the worker
      if (!mat) setup();
      if (pc.markPos && pc.markPos.length) {
        const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.BufferAttribute(pc.markPos, 3)); geo.setAttribute("color", new THREE.BufferAttribute(pc.markCol, 3));
        const nn = new Float32Array(pc.markPos.length); for (let i = 1; i < nn.length; i += 3) nn[i] = 1; geo.setAttribute("normal", new THREE.BufferAttribute(nn, 3)); geo.computeBoundingSphere();
        const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.name = "markings"; g.add(m); US.markTris += pc.markPos.length / 9;
      }
      const B = pc.beacons, nb = B ? B.length / 2 : 0;
      if (nb) {
        const posts = new THREE.InstancedMesh(beaconGeo, G.ukRealism.propMat(), nb), glo = new THREE.InstancedMesh(globeGeo, globeMat, nb), M = new THREE.Matrix4();
        for (let i = 0; i < nb; i++) { M.makeTranslation(B[i * 2], 0, B[i * 2 + 1]); posts.setMatrixAt(i, M); glo.setMatrixAt(i, M); }
        posts.computeBoundingSphere(); glo.computeBoundingSphere(); posts.castShadow = true; g.add(posts, glo); US.zebras += nb / 2;
      }
      const Tr = pc.trees, nt = Tr ? Tr.length / 3 : 0, W = G.ukWorld.mats;
      if (nt && W) {
        const tm = new THREE.InstancedMesh(W.trunkGeo, W.trunk, nt), cm = new THREE.InstancedMesh(W.crownGeo, W.crownM, nt), M = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
        for (let i = 0; i < nt; i++) { const k = Tr[i * 3 + 2]; M.compose(v.set(Tr[i * 3], 0, Tr[i * 3 + 1]), q, s.set(k, k * 1.15, k)); tm.setMatrixAt(i, M); cm.setMatrixAt(i, M); cm.setColorAt(i, c.setHSL(0.22 + (i % 7) * 0.012, 0.36, 0.24 + (i % 5) * 0.02)); }
        tm.computeBoundingSphere(); cm.computeBoundingSphere(); tm.castShadow = cm.castShadow = true; tm.userData.near = cm.userData.near = true; /* near: only drawn close up (js/ukworld.js cullParts) */ g.add(tm, cm); US.streetTrees += nt;
      }
    },
  });
  (function flash() { // Belisha beacons blink about once a second, day and night
    if (globeMat) globeMat.emissiveIntensity = Math.sin(performance.now() / 1000 * Math.PI * 1.1) > 0 ? 2.6 : 0.15;
    requestAnimationFrame(flash);
  })();
})();
