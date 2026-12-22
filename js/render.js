// ---------- 3D renderer (Three.js): city, vehicles, people, heroes, lighting, weather, particles, camera ----------
// 2D sim coords (x, y) + height z  ->  three.js (X = x, Y = z, Z = y).
(function () {
  const T = G.TILE, W = G.world, TT = W.TT, P = G.player;
  const R = (G.render = {});
  const cam = (G.cam = { x: 0, y: 0, zoom: 1, tz: 1, shake: 0 });
  const cam3 = (G.cam3 = { yaw: -Math.PI / 2, pitch: 0.3, lastMouse: -99, pos: new THREE.Vector3(), tgt: new THREE.Vector3(), fov: 62 });
  G.fx = []; G.skids = [];
  G.shake = (a) => { if (G.settings && G.settings.calm) a *= 0.35; cam.shake = Math.max(cam.shake, a); }; // "Reduce flashing" also tames the shake
  let renderer, scene, camera, sun, hemi, canvasEl, Wd = 0, Hd = 0, basePR = 1, baseShadow = 2048, ibl = false, haloMat = null;
  const HM = () => G.humanoid;
  const V = (x, y, z = 0) => new THREE.Vector3(x, z, y);

  // ---------- small texture helpers ----------
  function canvasTex(w, h, fn, srgb = true) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; fn(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
  }
  const radialTex = canvasTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.35, "rgba(255,255,255,0.55)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 128, 128); });
  // headlight pool on the road: two overlapping beams, bright near the car, feathered at the sides and the far end
  const coneTex = canvasTex(128, 256, (g) => {
    g.clearRect(0, 0, 128, 256);
    for (let k = 0; k < 14; k++) { // nested, ever narrower wedges build a soft edge (no canvas blur filter: Safari lacks it)
      const f = k / 13, half = 60 - f * 44, top = 6 + f * 70;
      const r = g.createLinearGradient(0, 256, 0, top); r.addColorStop(0, "rgba(255,246,222,0.085)"); r.addColorStop(0.55, "rgba(255,246,222,0.05)"); r.addColorStop(1, "rgba(255,246,222,0)");
      g.fillStyle = r; g.beginPath(); g.moveTo(64 - 5 - f * 3, 256); g.lineTo(64 + 5 + f * 3, 256); g.lineTo(64 + half, top); g.lineTo(64 - half, top); g.fill();
    }
  });
  const beamTex = canvasTex(32, 128, (g) => { const r = g.createLinearGradient(0, 128, 0, 0); r.addColorStop(0, "rgba(255,255,255,0.85)"); r.addColorStop(1, "rgba(255,255,255,0)"); g.fillStyle = r; g.fillRect(0, 0, 32, 128); });
  const iconCache = {};
  function iconTex(s, color = "#fff") {
    const k = s + color; if (iconCache[k]) return iconCache[k];
    return (iconCache[k] = canvasTex(128, 128, (g) => { g.font = "92px 'Segoe UI Emoji','Apple Color Emoji',sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = color; g.shadowColor = "#000"; g.shadowBlur = 8; g.fillText(s, 64, 70); }));
  }
  function textTex(text, color, w = 512, h = 96, font = "bold 54px Bahnschrift, 'Segoe UI', sans-serif", bg = "rgba(10,10,20,0.85)") {
    return canvasTex(w, h, (g) => {
      if (bg) { g.fillStyle = bg; g.beginPath(); g.roundRect(4, 4, w - 8, h - 8, 18); g.fill(); }
      g.font = font; g.textAlign = "center"; g.textBaseline = "middle"; g.shadowColor = color; g.shadowBlur = 18; g.fillStyle = color; g.fillText(text, w / 2, h / 2 + 2); g.shadowBlur = 0; g.fillText(text, w / 2, h / 2 + 2);
    });
  }
  const r01 = mulberry32(7);
  const speck = (g, s, cols, n, rmax) => { for (let i = 0; i < n; i++) { g.fillStyle = cols[Math.floor(r01() * cols.length)]; g.globalAlpha = 0.25 + r01() * 0.5; const r = 0.5 + r01() * rmax; g.fillRect(r01() * s, r01() * s, r, r); } g.globalAlpha = 1; };

  // ---------- init ----------
  R.init = function (canvas) {
    canvasEl = canvas;
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    const mob = !!(G.settings && G.settings.mobile); // phones/tablets: lighter profile
    basePR = Math.min(window.devicePixelRatio || 1, mob ? 1.25 : 1.5); baseShadow = mob ? 1024 : 2048; ibl = !mob;
    initPR = basePR; initShadow = baseShadow;
    renderer.setPixelRatio(basePR);
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = mob ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    // aerial perspective: on top of the distance fog, a thin haze starts right at the camera, so far streets fade
    // towards the sky colour the way real air does
    THREE.ShaderChunk.fog_fragment = `#ifdef USE_FOG
      #ifdef FOG_EXP2
        float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
      #else
        float fogFactor = max( smoothstep( fogNear, fogFar, vFogDepth ), 1.0 - exp( -vFogDepth * 0.6 / fogFar ) );
      #endif
      gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
    #endif`;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
    scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x8fb8e8, 700, 3800);
    camera = new THREE.PerspectiveCamera(62, 1, 2, 12000);
    hemi = new THREE.HemisphereLight(0xbfdcff, 0x40384a, 0.8); scene.add(hemi);
    sun = new THREE.DirectionalLight(0xffffff, 2); sun.castShadow = true;
    sun.shadow.mapSize.set(baseShadow, baseShadow); const sc = sun.shadow.camera; sc.near = 10; sc.far = 4000;
    sun.shadow.bias = -0.0005; sun.shadow.autoUpdate = false; // the shadow map is re-rendered by placeSun()
    scene.add(sun); scene.add(sun.target);
    R.scene = scene; R.camera = camera; R.renderer = renderer;
    R.project = (x, y, z = 0) => { const v = new THREE.Vector3(x, z, y).project(camera); return { sx: ((v.x + 1) / 2) * Wd, sy: ((1 - v.y) / 2) * Hd, behind: v.z > 1 }; };
    buildGround(); buildSky(); buildCity(); buildTrees(); buildStreetlights(); buildStreetProps(); buildCurbs(); buildProps(); buildFx(); buildRain(); buildDynamic(); buildEnv(); buildClouds(); carShared(); buildFarPeds(); bakeStatics(); ambientEnv(scene);
    camera.position.set(40 * T, 400, 40 * T); updateGround(true);
    buildPost();
    R.resize(); addEventListener("resize", R.resize);
    warmShaders();
    // Built-in (integrated) graphics start two steps down the quality ladder instead of at the top, so the first
    // minute isn't spent stuttering while adaptive quality finds its level. It still steps up when there's headroom.
    R.gpu = (() => { try { const gl = renderer.getContext(), e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL)) : ""; } catch (e) { return ""; } })();
    R.weakGpu = /Intel|UHD|Iris|Radeon\(TM\) Graphics|Radeon Graphics|Vega \d|Mali|Adreno|PowerVR|SwiftShader|llvmpipe/i.test(R.gpu) && !/RTX|GTX|Radeon RX|Arc A/i.test(R.gpu);
    if (R.weakGpu && !mob && G.settings.autoQuality !== false) applyQuality(2);
    // mouse look (pointer lock while playing)
    canvas.addEventListener("mousedown", () => { if (G.state.mode === "play" && document.pointerLockElement !== canvas && canvas.requestPointerLock) { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* not allowed */ } } });
    // fallback when pointer lock is unavailable: hold the right mouse button and drag to look
    let rdrag = false;
    canvas.addEventListener("mousedown", (e) => { if (e.button === 2) rdrag = true; });
    addEventListener("mouseup", (e) => { if (e.button === 2) rdrag = false; });
    document.addEventListener("mousemove", (e) => {
      if (document.pointerLockElement !== canvas && !rdrag) return;
      const sn = (G.settings && G.settings.sens) || 1; cam3.yaw += e.movementX * 0.0026 * sn; cam3.pitch = clamp(cam3.pitch + e.movementY * 0.0022 * sn * (G.settings && G.settings.invertY ? -1 : 1), -0.2, 1.15); cam3.lastMouse = G.time;
    });
    const hint = document.getElementById("mousehint");
    // the hint shows until the player has locked the mouse once, and fades by itself after 12 s so it never sits on the HUD for good
    let hintDone = false;
    document.addEventListener("pointerlockchange", () => { if (document.pointerLockElement === canvas) hintDone = true; if (hint) hint.style.display = document.pointerLockElement === canvas || hintDone ? "none" : ""; });
    if (hint) { const arm = setInterval(() => { if (G.state.mode !== "play") return; clearInterval(arm); // count from when play starts, not from the title screen
      setTimeout(() => { hint.style.opacity = "0"; setTimeout(() => { hint.style.display = "none"; hintDone = true; }, 700); }, 12000); }, 500); }
  };
  R.releaseMouse = () => { if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock(); };
  R.resize = function () {
    Wd = innerWidth; Hd = innerHeight; renderer.setSize(Wd, Hd); camera.aspect = Wd / Hd; camera.updateProjectionMatrix();
    if (post) post.resize();
  };

  // ---------- post-processing: HDR scene -> bloom -> filmic tone map -> colour grade -> vignette / grain ----------
  // The scene renders into a half-float target (4x MSAA), so neon, headlights, the sun and wet reflections keep values
  // above 1. Those bleed into a soft multi-scale bloom; ACES filmic tone mapping and a light grade finish the frame.
  let post = null;
  const FS_VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
  function buildPost() {
    if (G.settings && (G.settings.mobile || G.settings.post === false)) return;
    if (!renderer.capabilities.isWebGL2) return;
    const HF = { type: THREE.HalfFloatType, depthBuffer: false };
    const sceneRT = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    sceneRT.depthTexture = new THREE.DepthTexture(4, 4); sceneRT.depthTexture.type = THREE.UnsignedIntType; // read by the AO pass
    const aoRT = [new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false }), new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false })]; // half res
    const blur = [0, 1, 2].map(() => [new THREE.WebGLRenderTarget(4, 4, HF), new THREE.WebGLRenderTarget(4, 4, HF)]); // 1/2, 1/4, 1/8 res
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), qScene = new THREE.Scene(), qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quad.frustumCulled = false; qScene.add(quad);
    const mat = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });
    const bright = mat(`uniform sampler2D src; uniform float thr; varying vec2 vUv;
      void main(){ vec4 t = texture2D(src, vUv); vec3 c = t.rgb * step(0.5, t.a); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); float k = clamp((l - thr) / max(l, 1e-4), 0.0, 1.0);
        gl_FragColor = vec4(min(c * k, vec3(24.0)), 1.0); }`, { src: { value: null }, thr: { value: 1 } });
    const blurM = mat(`uniform sampler2D src; uniform vec2 dir; varying vec2 vUv;
      void main(){ vec3 s = texture2D(src, vUv).rgb * 0.2270270270;
        s += texture2D(src, vUv + dir * 1.3846153846).rgb * 0.3162162162; s += texture2D(src, vUv - dir * 1.3846153846).rgb * 0.3162162162;
        s += texture2D(src, vUv + dir * 3.2307692308).rgb * 0.0702702703; s += texture2D(src, vUv - dir * 3.2307692308).rgb * 0.0702702703;
        gl_FragColor = vec4(s, 1.0); }`, { src: { value: null }, dir: { value: new THREE.Vector2() } });
    // Ambient occlusion from the depth buffer: creases, wall feet, car undersides, kerbs and the gaps between
    // buildings collect less sky light. 12 taps in a rotated spiral within ~1.6 m, at half resolution, then blurred.
    const aoM = mat(`uniform sampler2D dep; uniform vec2 res; uniform float near, far, projY, aspect, radius, power; varying vec2 vUv;
      float viewZ(vec2 uv){ float d = texture2D(dep, uv).x; return (near * far) / ((far - near) * d - far); }
      vec3 viewPos(vec2 uv){ float z = viewZ(uv); vec2 n = uv * 2.0 - 1.0; return vec3(n.x * aspect / projY * -z, n.y / projY * -z, z); }
      void main(){
        float d0 = texture2D(dep, vUv).x; if (d0 >= 0.9999) { gl_FragColor = vec4(1.0); return; }
        vec3 p = viewPos(vUv), n = normalize(cross(dFdx(p), dFdy(p)));
        float rs = clamp(radius * projY * 0.5 * res.y / -p.z, 3.0, 70.0), occ = 0.0;
        float ang = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
        for (int i = 0; i < 12; i++) {
          float f = (float(i) + 0.5) / 12.0, a = ang + float(i) * 2.39996;
          vec3 q = viewPos(vUv + vec2(cos(a), sin(a)) * f * rs / res) ; vec3 v = q - p; float l = length(v);
          occ += max(0.0, dot(n, v / max(l, 1e-3)) - 0.1) * (1.0 - smoothstep(radius * 0.7, radius * 1.8, l));
        }
        float ao = 1.0 - occ / 12.0 * power;
        ao = mix(clamp(ao, 0.0, 1.0), 1.0, smoothstep(1400.0, 2600.0, -p.z));   // far away: fog does the work
        gl_FragColor = vec4(vec3(ao), 1.0); }`,
      { dep: { value: null }, res: { value: new THREE.Vector2() }, near: { value: 2 }, far: { value: 12000 }, projY: { value: 1 }, aspect: { value: 1 }, radius: { value: 16 }, power: { value: 1.9 } });
    aoM.extensions = { derivatives: true };
    const comp = mat(`uniform sampler2D src; uniform sampler2D b0; uniform sampler2D aoT; uniform float aoK; uniform sampler2D b1; uniform sampler2D b2;
      uniform float bloom, exposure, sat, contrast, vig, grain, time, ca; uniform vec3 lift, gain; varying vec2 vUv;
      vec3 RRTAndODTFit(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
      vec3 aces(vec3 c){ const mat3 I = mat3(vec3(0.59719,0.07600,0.02840), vec3(0.35458,0.90834,0.13383), vec3(0.04823,0.01566,0.83777));
        const mat3 O = mat3(vec3(1.60475,-0.10208,-0.00327), vec3(-0.53108,1.10813,-0.07276), vec3(-0.07367,-0.00605,1.07602));
        c = I * (c * exposure / 0.6); c = RRTAndODTFit(c); return clamp(O * c, 0.0, 1.0); }
      vec3 toSRGB(vec3 c){ return mix(pow(c, vec3(1.0 / 2.4)) * 1.055 - 0.055, c * 12.92, vec3(lessThanEqual(c, vec3(0.0031308)))); }
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
      void main(){
        vec2 d = vUv - 0.5; float r2 = dot(d, d);
        vec4 s0 = texture2D(src, vUv);
        vec3 c = ca > 0.0 ? vec3(texture2D(src, vUv - d * ca).r, s0.g, texture2D(src, vUv + d * ca).b) : s0.rgb;
        float ao = texture2D(aoT, vUv).r; ao = mix(1.0, ao, aoK * clamp(s0.a, 0.0, 1.0) * (1.0 - smoothstep(1.5, 4.0, dot(c, vec3(0.2126, 0.7152, 0.0722)))));
        c *= ao;                                                   // ambient occlusion (not on the sky or on bright lights)
        vec3 bl = (texture2D(b0, vUv).rgb * 0.5 + texture2D(b1, vUv).rgb * 0.8 + texture2D(b2, vUv).rgb * 1.1) * bloom;
        float a = clamp(s0.a, 0.0, 1.0);                            // 0 = sky (already display colours)
        c = mix(c + toSRGB(aces(bl)) * 0.8, toSRGB(aces(c + bl)), a);
        float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, sat);                                  // saturation
        c = (c - 0.5) * contrast + 0.5;                            // contrast
        c = c * gain + lift * (1.0 - c);                           // split-tone: tinted shadows, warm highlights
        c *= 1.0 - vig * smoothstep(0.12, 0.62, r2 * 1.6);        // vignette
        c += (hash(vUv * 1000.0) - 0.5) * grain;                   // film grain (hides banding)
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0); }`,
      { src: { value: null }, b0: { value: null }, b1: { value: null }, b2: { value: null }, aoT: { value: null }, aoK: { value: 1 }, bloom: { value: 0.5 }, exposure: { value: 1 }, sat: { value: 1.08 }, contrast: { value: 1.05 },
        vig: { value: 0.35 }, grain: { value: 0.018 }, time: { value: 0 }, ca: { value: 0 }, lift: { value: new THREE.Color(0.02, 0.025, 0.04) }, gain: { value: new THREE.Color(1.02, 1.0, 0.97) } });
    const pass = (m, target) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(qScene, qCam); };
    post = {
      comp, sceneRT, ao: true,
      resize() {
        const pr = renderer.getPixelRatio(), w = Math.max(4, Math.floor(Wd * pr)), h = Math.max(4, Math.floor(Hd * pr));
        sceneRT.setSize(w, h); aoRT.forEach((rt) => rt.setSize(Math.max(2, w >> 1), Math.max(2, h >> 1))); blur.forEach((pair, i) => pair.forEach((rt) => rt.setSize(Math.max(2, w >> (i + 1)), Math.max(2, h >> (i + 1)))));
      },
      render(n01) {
        const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping; // tone mapping happens in the composite
        skyMat.uniforms.inv.value = 1; skyMat.uniforms.expo.value = renderer.toneMappingExposure;
        renderer.setRenderTarget(sceneRT); renderer.render(scene, camera);
        if (post.ao) {
          const a = aoM.uniforms, w = aoRT[0].width, h = aoRT[0].height;
          a.dep.value = sceneRT.depthTexture; a.res.value.set(w, h); a.near.value = camera.near; a.far.value = camera.far; a.projY.value = camera.projectionMatrix.elements[5]; a.aspect.value = camera.aspect;
          pass(aoM, aoRT[0]);
          blurM.uniforms.src.value = aoRT[0].texture; blurM.uniforms.dir.value.set(1 / w, 0); pass(blurM, aoRT[1]);
          blurM.uniforms.src.value = aoRT[1].texture; blurM.uniforms.dir.value.set(0, 1 / h); pass(blurM, aoRT[0]);
        }
        comp.uniforms.aoT.value = aoRT[0].texture; comp.uniforms.aoK.value = post.ao ? lerp(0.9, 0.6, n01) : 0;
        bright.uniforms.src.value = sceneRT.texture; bright.uniforms.thr.value = lerp(1.5, 1.05, n01); pass(bright, blur[0][0]);
        let src = blur[0][0].texture;
        blur.forEach((pair, i) => {
          if (i > 0) { blurM.uniforms.src.value = src; blurM.uniforms.dir.value.set(0, 0); pass(blurM, pair[0]); src = pair[0].texture; }
          const w = pair[0].width, h = pair[0].height;
          blurM.uniforms.src.value = src; blurM.uniforms.dir.value.set(1 / w, 0); pass(blurM, pair[1]);
          blurM.uniforms.src.value = pair[1].texture; blurM.uniforms.dir.value.set(0, 1 / h); pass(blurM, pair[0]); src = pair[0].texture;
        });
        const u = comp.uniforms; u.src.value = sceneRT.texture; u.b0.value = blur[0][0].texture; u.b1.value = blur[1][0].texture; u.b2.value = blur[2][0].texture;
        u.exposure.value = renderer.toneMappingExposure; u.time.value = (G.time || 0) % 100; u.bloom.value = lerp(0.18, 0.6, n01) + G.weather.rain * 0.12;
        const sp = P.car ? P.car.speed : 0; u.ca.value = P.car && P.car.ctrl.boost ? 0.006 : clamp((sp - 380) / 30000, 0, 0.004);
        u.sat.value = lerp(0.98, 0.84, G.weather.rain) * (1 - n01 * 0.04); /* real daylight is less saturated than a cartoon; overcast rain mutes it further */ u.lift.value.setRGB(0.012 + n01 * 0.01, 0.018 + n01 * 0.012, 0.03 + n01 * 0.035);
        pass(comp, null); renderer.setRenderTarget(null); renderer.toneMapping = tm; skyMat.uniforms.inv.value = 0;
      },
    };
    post.resize();
  }
  R.setPost = (on) => { G.settings.post = on; if (on && !post) { buildPost(); if (post) applyQuality(qLevel); } else if (!on && post) { post.sceneRT.dispose(); post = null; } };
  R.postFx = () => post; // tests and the quality ladder
  R.mergeParts = mergeParts; // other modules bake their fixed parts into one draw too
  R.size = () => [Wd, Hd];
  R.screenToWorld = (sx, sy) => [cam.x, cam.y];

  // ---------- ground ----------
  // The region is ~14 km across, far too big for one texture. A low-res base map covers everything (seen far away,
  // through fog), and 24x24-tile chunks get a detailed texture while the camera is near them (built one per frame).
  // Water pixels are transparent, so the reflective sea mesh shows through.
  let groundMat, seaMat, seaTex;
  const groundMats = [], GCH = 24 * T, GCN = Math.ceil(W.SIZE / GCH), gChunks = new Map();
  let patSrc = null, edges = null;
  const landChunk = new Uint8Array(GCN * GCN);
  function groundPatterns() {
    const pat = (base, cols, n, r, sz = 64) => { const c = document.createElement("canvas"); c.width = c.height = sz; const x = c.getContext("2d"); x.fillStyle = base; x.fillRect(0, 0, sz, sz); speck(x, sz, cols, n, r); return c; };
    patSrc = {
      [TT.GRASS]: pat("#4a7a3c", ["#3f6c33", "#5a8c47", "#365e2c", "#6b9650", "#7a8a4a"], 320, 1.4), [TT.PARK]: pat("#468a3f", ["#3a7735", "#56a14c", "#6bb35e"], 260, 1.5),
      [TT.SAND]: pat("#e6d3a3", ["#d9c28c", "#f0e2bd", "#cdb37a"], 200, 1), [TT.ROAD]: pat("#2c2f36", ["#25282e", "#353840", "#1f2227"], 300, 0.9),
      [TT.WALK]: pat("#9a9ca3", ["#8c8e95", "#a8aab0"], 80, 1), [TT.PLAZA]: pat("#a59f96", ["#968f86", "#b5afa6"], 80, 1),
      [TT.LOT]: pat("#4a4d54", ["#3f4249", "#565961"], 220, 1), [TT.PARKING]: pat("#33363d", ["#2b2e34", "#3b3e45"], 200, 1),
      [TT.DIRT]: pat("#c49a6c", ["#b5895a", "#d4ab7c", "#a87b4f", "#caa070"], 320, 1.6),
    };
    // road segments between neighbouring junctions, for lane markings
    edges = [];
    for (const n of W.nodes) for (const id of n.nb) { const m = W.nodes[id]; if (m.id < n.id) continue; edges.push({ a: n, b: m, h: n.y === m.y }); }
    for (let cy = 0; cy < GCN; cy++) for (let cx = 0; cx < GCN; cx++) {
      let land = 0; for (let ty = cy * 24; ty < Math.min(W.N, cy * 24 + 24) && !land; ty += 2) for (let tx = cx * 24; tx < Math.min(W.N, cx * 24 + 24); tx += 2) if (W.tiles[ty * W.N + tx] !== TT.WATER) { land = 1; break; }
      landChunk[cy * GCN + cx] = land;
    }
  }
  function paintGround(g, x0, y0, x1, y1, detail) {
    const N = W.N, tAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= N || ty >= N ? TT.WATER : W.tiles[ty * N + tx]);
    const pats = {}; for (const k in patSrc) pats[k] = detail ? g.createPattern(patSrc[k], "repeat") : null;
    const flat = { [TT.GRASS]: "#4a7a3c", [TT.PARK]: "#468a3f", [TT.SAND]: "#e3cf9d", [TT.ROAD]: "#2c2f36", [TT.WALK]: "#9a9ca3", [TT.PLAZA]: "#a59f96", [TT.LOT]: "#4a4d54", [TT.PARKING]: "#33363d", [TT.DIRT]: "#c49a6c" };
    const tx0 = Math.max(0, Math.floor(x0 / T) - 1), ty0 = Math.max(0, Math.floor(y0 / T) - 1), tx1 = Math.min(N - 1, Math.ceil(x1 / T)), ty1 = Math.min(N - 1, Math.ceil(y1 / T));
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const t = tAt(tx, ty); if (t === TT.WATER) continue;
      g.fillStyle = detail ? pats[t] : flat[t]; g.fillRect(tx * T, ty * T, T + 1, T + 1);
    }
    if (!detail) return;
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const t = tAt(tx, ty);
      if (t === TT.WALK) {
        g.fillStyle = "rgba(255,255,255,0.22)";
        if (tAt(tx + 1, ty) === TT.ROAD) g.fillRect(tx * T + T - 4, ty * T, 4, T);
        if (tAt(tx - 1, ty) === TT.ROAD) g.fillRect(tx * T, ty * T, 4, T);
        if (tAt(tx, ty + 1) === TT.ROAD) g.fillRect(tx * T, ty * T + T - 4, T, 4);
        if (tAt(tx, ty - 1) === TT.ROAD) g.fillRect(tx * T, ty * T, T, 4);
        g.strokeStyle = "rgba(0,0,0,0.1)"; g.lineWidth = 2; g.strokeRect(tx * T + 1, ty * T + 1, 31, 31); g.strokeRect(tx * T + 33, ty * T + 33, 30, 30);
      }
      if (t === TT.SAND && [tAt(tx + 1, ty), tAt(tx, ty + 1), tAt(tx - 1, ty), tAt(tx, ty - 1)].includes(TT.WATER)) { g.fillStyle = "rgba(255,255,255,0.3)"; g.fillRect(tx * T, ty * T, T, T); }
      if (t === TT.ROAD && [tAt(tx + 1, ty), tAt(tx, ty + 1), tAt(tx - 1, ty), tAt(tx, ty - 1)].some((k) => k === TT.GRASS || k === TT.DIRT || k === TT.SAND)) { // highway shoulders
        g.fillStyle = "rgba(160,150,130,0.35)";
        if ([TT.GRASS, TT.DIRT, TT.SAND].includes(tAt(tx + 1, ty))) g.fillRect(tx * T + T - 7, ty * T, 7, T);
        if ([TT.GRASS, TT.DIRT, TT.SAND].includes(tAt(tx - 1, ty))) g.fillRect(tx * T, ty * T, 7, T);
        if ([TT.GRASS, TT.DIRT, TT.SAND].includes(tAt(tx, ty + 1))) g.fillRect(tx * T, ty * T + T - 7, T, 7);
        if ([TT.GRASS, TT.DIRT, TT.SAND].includes(tAt(tx, ty - 1))) g.fillRect(tx * T, ty * T, T, 7);
      }
    }
    const inR = (x, y, pad) => x > x0 - pad && x < x1 + pad && y > y0 - pad && y < y1 + pad;
    // Large-scale variation, so the ground stops reading as flat colour: real grass has drier and lusher patches and
    // goes bare where people walk along its edge; pavements pick up grime. Soft blobs, seeded per tile like the wear below.
    const isGrass = (k) => k === TT.GRASS || k === TT.PARK, paved = (k) => k === TT.WALK || k === TT.PLAZA || k === TT.ROAD;
    const blob = (x, y, r, col) => { const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, col); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); };
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      const t = tAt(tx, ty), rr = mulberry32(tx * 4337 + ty * 92821 + 17), X = tx * T, Y = ty * T;
      if (isGrass(t)) {
        if (rr() < 0.55) blob(X + rr() * T, Y + rr() * T, 40 + rr() * 70, rr() < 0.55 ? "rgba(176,168,92,0.3)" : "rgba(24,58,22,0.32)"); // dry / lush patch
        g.fillStyle = "rgba(122,104,74,0.32)"; // trodden, earthy strip where the grass meets a pavement
        if (paved(tAt(tx + 1, ty))) g.fillRect(X + T - 5, Y, 5, T);
        if (paved(tAt(tx - 1, ty))) g.fillRect(X, Y, 5, T);
        if (paved(tAt(tx, ty + 1))) g.fillRect(X, Y + T - 5, T, 5);
        if (paved(tAt(tx, ty - 1))) g.fillRect(X, Y, T, 5);
      } else if (t === TT.PLAZA) { // laid stone: 4x4 slabs a tile, each a slightly different shade, with dark joints
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { const v = rr(); g.fillStyle = v < 0.5 ? `rgba(60,52,44,${(0.03 + v * 0.1).toFixed(3)})` : `rgba(255,250,240,${((v - 0.5) * 0.14).toFixed(3)})`; g.fillRect(X + i * 16, Y + j * 16, 16, 16); }
        g.strokeStyle = "rgba(40,36,32,0.22)"; g.lineWidth = 1.2; g.beginPath();
        for (let k = 0; k <= 64; k += 16) { g.moveTo(X + k, Y); g.lineTo(X + k, Y + T); g.moveTo(X, Y + k); g.lineTo(X + T, Y + k); }
        g.stroke();
        if (rr() < 0.45) blob(X + rr() * T, Y + rr() * T, 20 + rr() * 34, "rgba(44,38,30,0.2)"); // grime
      } else if (t === TT.WALK && rr() < 0.4) blob(X + rr() * T, Y + rr() * T, 18 + rr() * 30, "rgba(40,36,30,0.2)"); // grime
    }
    // worn asphalt: patch repairs, cracks, manhole covers (seeded per tile, so a chunk always repaints the same)
    for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
      if (tAt(tx, ty) !== TT.ROAD) continue;
      const rr = mulberry32(tx * 7919 + ty * 104729), X = tx * T, Y = ty * T;
      if (rr() < 0.16) { g.fillStyle = rr() < 0.5 ? "rgba(20,22,26,0.45)" : "rgba(70,72,78,0.3)"; g.fillRect(X + rr() * 30, Y + rr() * 30, 14 + rr() * 30, 10 + rr() * 26); }
      if (rr() < 0.3) { g.strokeStyle = "rgba(12,13,16,0.55)"; g.lineWidth = 1 + rr(); g.beginPath(); let x = X + rr() * T, y = Y + rr() * T, a = rr() * TAU; g.moveTo(x, y); for (let k = 0; k < 6; k++) { a += (rr() - 0.5) * 1.4; x += Math.cos(a) * 7; y += Math.sin(a) * 7; g.lineTo(x, y); } g.stroke(); }
      if (rr() < 0.035) { const x = X + 16 + rr() * 32, y = Y + 16 + rr() * 32; g.fillStyle = "#1c1d21"; g.beginPath(); g.arc(x, y, 6.5, 0, TAU); g.fill(); g.strokeStyle = "rgba(120,120,125,0.6)"; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 6.5, 0, TAU); g.stroke(); g.beginPath(); g.moveTo(x - 4.5, y); g.lineTo(x + 4.5, y); g.moveTo(x, y - 4.5); g.lineTo(x, y + 4.5); g.stroke(); }
    }
    // soft contact shadow where walls meet the ground (cheap ambient occlusion)
    g.save(); g.shadowColor = "rgba(0,0,0,0.55)"; g.shadowBlur = 12; g.fillStyle = "rgba(0,0,0,0.5)";
    for (const b of W.buildings) if (b.kind === "rect" && b.x < x1 + 40 && b.x + b.w > x0 - 40 && b.y < y1 + 40 && b.y + b.h > y0 - 40) g.fillRect(b.x, b.y, b.w, b.h);
    g.restore();
    for (const d of W.decor) {
      if (d.type === "field" && inR(d.x + d.w / 2, d.y + d.h / 2, Math.max(d.w, d.h))) {
        const cols = [["#7a8f3a", "#93a845"], ["#c9a646", "#dcbc5a"], ["#5d7a2e", "#6e3f22"]][d.crop];
        g.fillStyle = cols[0]; g.fillRect(d.x, d.y, d.w, d.h); g.fillStyle = cols[1];
        if (d.a) for (let k = 0; k < d.w; k += 16) g.fillRect(d.x + k, d.y, 7, d.h); else for (let k = 0; k < d.h; k += 16) g.fillRect(d.x, d.y + k, d.w, 7);
        g.strokeStyle = "rgba(60,40,20,0.5)"; g.lineWidth = 4; g.strokeRect(d.x, d.y, d.w, d.h);
      }
    }
    g.strokeStyle = "rgba(255,255,255,0.6)"; g.lineWidth = 3;
    for (const sp of W.parkingSpots) if (inR(sp.x, sp.y, 60)) g.strokeRect(sp.x - 24, sp.y - 44, 48, 88);
    // lane markings: double yellow centre line, white edge lines, zebra crossings at city junctions
    const zebra = (x, y, w, h, v) => { g.fillStyle = "rgba(255,255,255,0.7)"; if (v) for (let k = 0; k < h; k += 14) g.fillRect(x, y + k, w, 7); else for (let k = 0; k < w; k += 14) g.fillRect(x + k, y, 7, h); };
    for (const e of edges) {
      const ax = Math.min(e.a.x, e.b.x), bx = Math.max(e.a.x, e.b.x), ay = Math.min(e.a.y, e.b.y), by = Math.max(e.a.y, e.b.y);
      if (bx < x0 - T * 2 || ax > x1 + T * 2 || by < y0 - T * 2 || ay > y1 + T * 2) continue;
      const lo = e.h ? e.a.x < e.b.x ? e.a : e.b : e.a.y < e.b.y ? e.a : e.b, hi = lo === e.a ? e.b : e.a;
      const s0 = (e.h ? lo.x : lo.y) + (lo.hwy ? 0 : T), s1 = (e.h ? hi.x : hi.y) - (hi.hwy ? 0 : T), c = e.h ? lo.y : lo.x, hw = !!(lo.hwy || hi.hwy);
      const line = (o, a0, a1) => { if (e.h) { g.moveTo(a0, c + o); g.lineTo(a1, c + o); } else { g.moveTo(c + o, a0); g.lineTo(c + o, a1); } };
      g.lineWidth = 7; g.strokeStyle = "rgba(10,10,12,0.13)"; g.beginPath(); for (const o of [-45, -23, 23, 45]) line(o, s0, s1); g.stroke(); // polished wheel tracks
      g.fillStyle = "rgba(8,8,10,0.28)"; if (lo.sig) for (let k = 0; k < 3; k++) { const q = s0 + 70 + k * 52; if (e.h) { g.beginPath(); g.ellipse(q, c - 34, 9, 5, 0, 0, TAU); g.fill(); } else { g.beginPath(); g.ellipse(c + 34, q, 5, 9, 0, 0, TAU); g.fill(); } }
      g.lineWidth = 3; g.strokeStyle = "#f2c94c"; g.setLineDash([26, 18]); g.beginPath(); line(-3, s0 + 30, s1 - 30); line(3, s0 + 30, s1 - 30); g.stroke(); g.setLineDash([]);
      g.strokeStyle = "rgba(255,255,255,0.55)"; g.beginPath(); line(-T + 6, s0, s1); line(T - 6, s0, s1); g.stroke();
      g.fillStyle = "rgba(255,255,255,0.8)"; // stop lines where traffic waits for a light (right-hand lane of each approach)
      if (lo.sig) { if (e.h) g.fillRect(s0 + 30, c - T + 6, 5, T - 8); else g.fillRect(c + 2, s0 + 30, T - 8, 5); }
      if (hi.sig) { if (e.h) g.fillRect(s1 - 35, c + 2, 5, T - 8); else g.fillRect(c - T + 6, s1 - 35, T - 8, 5); }
      if (!hw || !lo.hwy) { if (e.h) zebra(s0 + 4, c - T + 8, 22, 2 * T - 16, true); else zebra(c - T + 8, s0 + 4, 2 * T - 16, 22, false); }
      if (!hw || !hi.hwy) { if (e.h) zebra(s1 - 26, c - T + 8, 22, 2 * T - 16, true); else zebra(c - T + 8, s1 - 26, 2 * T - 16, 22, false); }
    }
    for (const d of W.decor) {
      if (!inR(d.x, d.y, 200)) continue;
      if (d.type === "pool") { g.fillStyle = "#e9ecef"; g.beginPath(); g.roundRect(d.x - 5, d.y - 5, d.w + 10, d.h + 10, 8); g.fill(); g.fillStyle = "#3cc1ee"; g.beginPath(); g.roundRect(d.x, d.y, d.w, d.h, 6); g.fill(); }
      if (d.type === "pond") { g.fillStyle = "#c2b280"; g.beginPath(); g.ellipse(d.x, d.y, d.rx + 9, d.ry + 9, 0, 0, TAU); g.fill(); g.fillStyle = "#1f6f8b"; g.beginPath(); g.ellipse(d.x, d.y, d.rx, d.ry, 0, 0, TAU); g.fill(); }
    }
  }
  // Rain does not wet a road evenly: water collects in the dips. A tiling blotch map marks where the puddles form
  // on paved ground (not grass or sand); as the road gets wetter they turn into dark mirrors of the sky and the neon.
  const wetU = { value: 0 };
  let puddleTex = null;
  function puddleMap() {
    if (puddleTex) return puddleTex;
    puddleTex = canvasTex(256, 256, (g) => {
      g.fillStyle = "#000"; g.fillRect(0, 0, 256, 256);
      const r = mulberry32(4242);
      for (let i = 0; i < 46; i++) {
        const x = r() * 256, y = r() * 256, rad = 10 + r() * 30, sq = 0.5 + r() * 0.9, rot = r() * 3.14;
        for (const [ox, oy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]]) { // tileable
          g.save(); g.translate(x + ox, y + oy); g.rotate(rot); g.scale(1, sq);
          const gr = g.createRadialGradient(0, 0, 0, 0, 0, rad); gr.addColorStop(0, "rgba(255,255,255,0.95)"); gr.addColorStop(0.6, "rgba(255,255,255,0.6)"); gr.addColorStop(1, "rgba(255,255,255,0)");
          g.fillStyle = gr; g.beginPath(); g.arc(0, 0, rad, 0, TAU); g.fill(); g.restore();
        }
      }
    }, false);
    puddleTex.repeat.set(4, 4);
    return puddleTex;
  }
  function groundMaterial(map) {
    const m = new THREE.MeshStandardMaterial({ map, roughness: 0.92, metalness: 0, alphaTest: 0.5 });
    if (groundMat) { // a detailed chunk (the low-res base map far away stays plain)
      m.roughness = groundMat.roughness; m.metalness = groundMat.metalness; m.color.copy(groundMat.color); withEnv(m, groundMat.envMapIntensity);
      m.roughnessMap = puddleMap();
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uWet = wetU;
        sh.fragmentShader = "uniform float uWet;\n" + sh.fragmentShader.replace("#include <roughnessmap_fragment>", `float roughnessFactor = roughness;
          #ifdef USE_ROUGHNESSMAP
            float paved = 1.0 - smoothstep(0.05, 0.14, max(max(diffuseColor.r, diffuseColor.g), diffuseColor.b) - min(min(diffuseColor.r, diffuseColor.g), diffuseColor.b));
            float pud = smoothstep(0.38, 0.6, texture2D(roughnessMap, vRoughnessMapUv).g) * smoothstep(0.2, 0.75, uWet) * paved;
            roughnessFactor = mix(roughnessFactor, 0.09, pud);
            diffuseColor.rgb *= 1.0 - 0.4 * pud;
          #endif`);
      };
      m.customProgramCacheKey = () => "puddles";
    }
    groundMats.push(m); return m;
  }
  R.wetUniform = wetU;
  const streamStats = (R.streamStats = { chunks: 0, ms: 0, worst: 0 });
  function buildChunk(cx, cy) {
    const t0 = performance.now();
    const mob = !!(G.settings && G.settings.mobile), S = mob ? 0.375 : 0.5, px = Math.round(GCH * S), x0 = cx * GCH, y0 = cy * GCH;
    const tex = canvasTex(px, px, (g) => { g.clearRect(0, 0, px, px); g.scale(S, S); g.translate(-x0, -y0); paintGround(g, x0, y0, x0 + GCH, y0 + GCH, true); });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 8;
    const mesh = new THREE.Mesh(chunkGeo, groundMaterial(tex)); mesh.rotation.x = -Math.PI / 2; mesh.position.set(x0 + GCH / 2, 0, y0 + GCH / 2); mesh.receiveShadow = true; scene.add(mesh);
    gChunks.set(cy * GCN + cx, { mesh, tex, cx, cy });
    const dt0 = performance.now() - t0; streamStats.chunks++; streamStats.ms += dt0; streamStats.worst = Math.max(streamStats.worst, dt0);
  }
  let chunkGeo;
  function updateGround(all) {
    if (G.UK) return;
    const cx = camera.position.x, cz = camera.position.z, HI = 2300, DROP = 3400;
    const rectD = (k) => { const x = (k % GCN) * GCH, y = Math.floor(k / GCN) * GCH; return Math.hypot(Math.max(x - cx, 0, cx - x - GCH), Math.max(y - cz, 0, cz - y - GCH)); };
    for (const [k, c] of gChunks) if (rectD(k) > DROP) { scene.remove(c.mesh); c.tex.dispose(); c.mesh.material.dispose(); groundMats.splice(groundMats.indexOf(c.mesh.material), 1); envMats.delete(c.mesh.material); gChunks.delete(k); }
    let best = -1, bd = HI;
    for (let k = 0; k < GCN * GCN; k++) {
      if (!landChunk[k] || gChunks.has(k)) continue;
      const d = rectD(k); if (d >= HI) continue;
      if (all) buildChunk(k % GCN, Math.floor(k / GCN)); else if (d < bd) { bd = d; best = k; }
    }
    if (best >= 0) buildChunk(best % GCN, Math.floor(best / GCN));
  }
  R.updateGround = updateGround;
  function buildGround() {
    groundPatterns();
    chunkGeo = new THREE.PlaneGeometry(GCH, GCH);
    const S = 1 / 16, size = Math.round(W.SIZE * S);
    const tex = canvasTex(size, size, (g) => { g.clearRect(0, 0, size, size); g.scale(S, S); paintGround(g, 0, 0, W.SIZE, W.SIZE, false); });
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.anisotropy = 4;
    groundMat = groundMaterial(tex);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(W.SIZE, W.SIZE), groundMat);
    ground.rotation.x = -Math.PI / 2; ground.position.set(W.SIZE / 2, -0.5, W.SIZE / 2); ground.receiveShadow = true; scene.add(ground); ground.visible = !G.UK; // the real UK map draws its own ground
    seaTex = canvasTex(256, 256, (g) => { g.fillStyle = "#808080"; g.fillRect(0, 0, 256, 256); for (let i = 0; i < 900; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.25})`; g.beginPath(); g.ellipse(Math.random() * 256, Math.random() * 256, rand(4, 14), rand(1, 3), 0, 0, TAU); g.fill(); } }, false);
    seaTex.repeat.set(140, 140);
    seaMat = new THREE.MeshStandardMaterial({ color: 0x115f8e, roughness: 0.18, metalness: 0.35, bumpMap: seaTex, bumpScale: 1.2 });
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(60000, 60000), seaMat); sea.rotation.x = -Math.PI / 2; sea.position.set(W.SIZE / 2, -1.5, W.SIZE / 2); sea.receiveShadow = true; scene.add(sea);
  }
  // keep every ground chunk's material in step with the weather / time-of-day look set on the base material
  function syncGround() { for (const m of groundMats) if (m !== groundMat) { m.roughness = groundMat.roughness; m.metalness = groundMat.metalness; m.envMapIntensity = groundMat.envMapIntensity; m.color.copy(groundMat.color); } }

  // ---------- static scenery is grouped per 24x24-tile chunk and hidden beyond the fog ----------
  const statics = new Map();
  function cg(x, z) {
    const cx = clamp(Math.floor(x / GCH), -1, GCN), cy = clamp(Math.floor(z / GCH), -1, GCN), k = (cy + 1) * (GCN + 2) + cx + 1;
    let gr = statics.get(k); if (!gr) { gr = new THREE.Group(); gr.userData.rect = [cx * GCH, cy * GCH]; scene.add(gr); statics.set(k, gr); }
    return gr;
  }
  let staticT = 0;
  function updateStatics(dt) {
    staticT -= dt; if (staticT > 0) return; staticT = 0.2;
    if (G.UK) { for (const gr of statics.values()) gr.visible = false; return; } // the made-up city stays hidden on the real UK map
    const cx = camera.position.x, cz = camera.position.z, lim = Math.max(2600 * QL[qLevel].view, scene.fog.far) + 400 + camera.position.y * 0.5; // the lowest quality steps draw a shorter way out
    for (const gr of statics.values()) {
      const [x, y] = gr.userData.rect, want = Math.hypot(Math.max(x - cx, 0, cx - x - GCH), Math.max(y - cz, 0, cz - y - GCH)) < lim, u = gr.userData;
      // a chunk coming into view gets its shaders compiled in the background first (it is at the edge of the fog, so a
      // few frames' wait is invisible), instead of stalling the frame it first appears in
      if (want && !gr.visible && !u.ready && renderer.compileAsync) { if (!u.pending) { u.pending = true; asDrawn(() => renderer.compileAsync(gr, camera, scene)).then(() => { u.ready = true; }, () => { u.ready = true; }); } continue; }
      gr.visible = want;
    }
  }
  // ---------- baking: merge many small fixed meshes into one mesh per material (one draw call instead of dozens) ----------
  const _bv = new THREE.Vector3(), _bn = new THREE.Matrix3();
  // parts: [{ geo, matrix, group }]: the triangles of each part (or just one material group of it), moved by its matrix
  function mergeParts(parts) {
    let n = 0;
    for (const q of parts) { const g = q.geo, tot = g.index ? g.index.count : g.attributes.position.count; q.start = q.group ? q.group.start : 0; q.count = q.group ? Math.min(q.group.count, tot - q.start) : tot; n += q.count; }
    const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = parts.some((q) => q.color) ? new Float32Array(n * 3).fill(1) : null;
    let o = 0;
    for (const q of parts) {
      const g = q.geo, P0 = g.attributes.position, N0 = g.attributes.normal, U0 = g.attributes.uv, ix = g.index;
      _bn.getNormalMatrix(q.matrix);
      for (let k = 0; k < q.count; k++, o++) {
        if (q.color) { col[o * 3] = q.color.r; col[o * 3 + 1] = q.color.g; col[o * 3 + 2] = q.color.b; }
        const i = ix ? ix.getX(q.start + k) : q.start + k;
        _bv.fromBufferAttribute(P0, i).applyMatrix4(q.matrix); pos[o * 3] = _bv.x; pos[o * 3 + 1] = _bv.y; pos[o * 3 + 2] = _bv.z;
        if (N0) { _bv.fromBufferAttribute(N0, i).applyMatrix3(_bn).normalize(); nor[o * 3] = _bv.x; nor[o * 3 + 1] = _bv.y; nor[o * 3 + 2] = _bv.z; } else nor[o * 3 + 1] = 1;
        if (U0) { uv[o * 2] = U0.getX(i); uv[o * 2 + 1] = U0.getY(i); }
      }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute("position", new THREE.BufferAttribute(pos, 3)); out.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    if (col) out.setAttribute("color", new THREE.BufferAttribute(col, 3));
    return out;
  }
  // collect the plain meshes under `root` (not instanced, not in `skip`), grouped by material; matrices are relative to `root`
  function collectParts(root, skip) {
    const byMat = new Map(), gone = [], m4 = new THREE.Matrix4();
    const walk = (obj, mat) => {
      for (const ch of obj.children) {
        if (skip && skip.has(ch)) continue;
        ch.updateMatrix(); const cm = new THREE.Matrix4().multiplyMatrices(mat, ch.matrix);
        if (ch.isMesh && !ch.isInstancedMesh && ch.geometry && ch.geometry.attributes.position && ch.visible && !ch.userData.keep) {
          const mats = Array.isArray(ch.material) ? ch.material : null, groups = mats ? ch.geometry.groups : [null];
          for (const gr of groups) {
            const mt = mats ? mats[gr.materialIndex] : ch.material, key = mt.uuid + (ch.castShadow ? "c" : "") + (ch.receiveShadow ? "r" : "") + ch.renderOrder;
            let e = byMat.get(key); if (!e) byMat.set(key, (e = { mat: mt, cast: ch.castShadow, recv: ch.receiveShadow, order: ch.renderOrder, parts: [] }));
            const tint = ch.userData.tint; // a colour (or one per material slot) painted into the merged shape's vertex colours
            e.parts.push({ geo: ch.geometry, matrix: cm, group: gr, color: tint ? (Array.isArray(tint) ? tint[gr.materialIndex] : tint) : undefined });
          }
          gone.push(ch);
        }
        if (ch.children.length && !ch.isInstancedMesh) walk(ch, cm);
      }
    };
    walk(root, m4);
    return { byMat, gone };
  }
  let bakedStatics = 0;
  function bakeStatics() {
    for (const gr of statics.values()) {
      const { byMat, gone } = collectParts(gr, null);
      for (const m of gone) { if (m.children.length) continue; m.parent.remove(m); }
      for (const e of byMat.values()) {
        const mesh = new THREE.Mesh(mergeParts(e.parts), e.mat); mesh.castShadow = e.cast; mesh.receiveShadow = e.recv; mesh.renderOrder = e.order; gr.add(mesh); bakedStatics++;
      }
      gr.traverse((o) => { o.updateMatrix(); o.matrixAutoUpdate = false; });
      gr.updateMatrixWorld(true); gr.matrixWorldAutoUpdate = false; // nothing in a chunk ever moves: skip it in the per-frame matrix pass
    }
  }
  R.bakedStatics = () => bakedStatics;
  const byChunk = (list, xf = (o) => o.x, yf = (o) => o.y) => { const m = new Map(); for (const o of list) { const gr = cg(xf(o), yf(o)); if (!m.has(gr)) m.set(gr, []); m.get(gr).push(o); } return m; };

  // ---------- sky ----------
  let skyMat, stars, sunSprite, moonSprite;
  function buildSky() {
    skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color(0x3b8cff) }, hor: { value: new THREE.Color(0xbfe3ff) }, bot: { value: new THREE.Color(0x1b3a5a) }, inv: { value: 0 }, expo: { value: 1 },
        sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color(0xfff1c0) }, sunK: { value: 1 } },
      vertexShader: "varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
      // sky colours are display colours: with post-processing on, alpha 0 tells the composite to skip tone mapping here
      // sunK: how much of the sun's scattered light shows (0 at night and in rain). The glow is three lobes: a wide warm
      // wash, a tighter halo, and extra brightening where the low sun meets the horizon haze.
      fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 bot; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunK; uniform float inv; uniform float expo; varying vec3 vP;
        void main(){ vec3 v = normalize(vP); float h = v.y;
          vec3 c = h > 0.0 ? mix(hor, top, pow(clamp(h,0.0,1.0),0.55)) : mix(hor, bot, clamp(-h*4.0,0.0,1.0));
          float haze = exp(-abs(h) * 7.0);                         // thicker, paler air near the horizon
          c = mix(c, hor * 1.06 + 0.02, haze * 0.45);
          float d = max(dot(v, sunDir), 0.0);
          float glow = pow(d, 6.0) * 0.22 + pow(d, 48.0) * 0.38 + pow(d, 5.0) * haze * 0.45;
          c += sunCol * glow * sunK * step(-0.12, h);
          gl_FragColor = vec4(c, inv > 0.5 ? 0.0 : 1.0); }`,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(9000, 32, 16), skyMat); sky.renderOrder = -10; sky.frustumCulled = false; R.sky = sky; scene.add(sky);
    const sg = new THREE.BufferGeometry(), sp = [];
    for (let i = 0; i < 1400; i++) { const u = Math.random() * TAU, v = Math.random() * 0.9 + 0.08; const r = 8500; sp.push(Math.cos(u) * Math.cos(Math.asin(v)) * r, v * r, Math.sin(u) * Math.cos(Math.asin(v)) * r); }
    sg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    stars.frustumCulled = false; sky.add(stars);
    sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex, color: 0xfff1c0, blending: THREE.AdditiveBlending, fog: false, depthWrite: false, transparent: true }));
    sunSprite.scale.set(1500, 1500, 1); sky.add(sunSprite);
    moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex, color: 0xc8d8ff, blending: THREE.AdditiveBlending, fog: false, depthWrite: false, transparent: true }));
    moonSprite.scale.set(600, 600, 1); sky.add(moonSprite);
    // add light but leave the sky's alpha alone: the composite pass reads alpha 0 as "sky" (already display colours),
    // and an additive sprite raising it made the low winter sun's centre go through the scene path and turn dark
    for (const sp of [sunSprite, moonSprite]) Object.assign(sp.material, { blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor });
  }

  // ---------- city ----------
  const windowMats = []; let neonMats = [];
  function boxUV(w, h, d, uw, uh) {
    const geo = new THREE.BoxGeometry(w, h, d), uv = geo.attributes.uv;
    const faces = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let k = 0; k < 4; k++) { const i = f * 4 + k; uv.setXY(i, uv.getX(i) * faces[f][0] / uw, uv.getY(i) * faces[f][1] / uh); }
    return geo;
  }
  // physically based wall maps: green channel = roughness, blue = metalness. Walls stay matte; window panes are
  // smooth and mirror the sky, so by day the glass shows the weather and at dusk it catches the sunset.
  const paneMap = (w, h, rects) => canvasTex(w, h, (g) => { g.fillStyle = "#00ff00"; g.fillRect(0, 0, w, h); g.fillStyle = "#0024ff"; for (const [x, y, ww, hh] of rects) g.fillRect(x, y, ww, hh); }, false);
  // Surface relief for facades: a grey height map (white = proud of the wall, black = recessed) drawn with the same
  // layout as the colour texture, turned into a tangent-space normal map. Sunlight then picks out recessed windows,
  // brick mortar, siding boards and corrugated metal instead of lighting a flat painted box.
  function normalTex(w, h, drawHeight, strength = 3) {
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); drawHeight(g, w, h);
    const src = g.getImageData(0, 0, w, h).data, out = g.createImageData(w, h), o = out.data;
    const H = (x, y) => src[(((y + h) % h) * w + ((x + w) % w)) * 4] / 255;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const dx = (H(x + 1, y) - H(x - 1, y)) * strength, dy = (H(x, y + 1) - H(x, y - 1)) * strength; // canvas y runs down, texture v runs up
      const nx = -dx, ny = dy, nz = 1, l = Math.hypot(nx, ny, nz), i = (y * w + x) * 4;
      o[i] = (nx / l * 0.5 + 0.5) * 255; o[i + 1] = (ny / l * 0.5 + 0.5) * 255; o[i + 2] = (nz / l * 0.5 + 0.5) * 255; o[i + 3] = 255;
    }
    g.putImageData(out, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
  }
  const rectsH = (g, list, v) => { g.fillStyle = `rgb(${v},${v},${v})`; for (const [x, y, ww, hh] of list) g.fillRect(x, y, ww, hh); };
  const RELIEF = {
    tower: () => normalTex(128, 96, (g) => { for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { rectsH(g, [[c * 32 + 3, r * 24 + 3, 26, 18]], 150); rectsH(g, [[c * 32 + 5, r * 24 + 5, 22, 14]], 40); } rectsH(g, [0, 1, 2, 3].map((r) => [0, r * 24 + 22, 128, 2]), 235); }),
    house: () => normalTex(128, 64, (g) => { for (let y = 0; y < 64; y += 6) rectsH(g, [[0, y, 128, 1]], 175); rectsH(g, [[20, 14, 30, 26], [78, 14, 30, 26]], 255); rectsH(g, [[23, 17, 24, 20], [81, 17, 24, 20]], 50); rectsH(g, [[34, 17, 2, 20], [92, 17, 2, 20]], 200); }, 2.5),
    brick: () => normalTex(128, 96, (g) => { g.fillStyle = "rgb(165,165,165)"; for (let y = 0; y < 96; y += 6) { g.fillRect(0, y, 128, 1); for (let x = (y / 6) % 2 ? 0 : 6; x < 128; x += 12) g.fillRect(x, y, 1, 6); }
      for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) { const x = 14 + c * 40, y = 10 + r * 48; rectsH(g, [[x - 3, y - 3, 26, 34]], 255); rectsH(g, [[x, y, 20, 28]], 30); rectsH(g, [[x, y + 13, 20, 2], [x + 9, y, 2, 28]], 120); rectsH(g, [[x - 4, y + 31, 28, 4]], 255); } }, 3.5),
    adobe: () => normalTex(128, 64, (g) => { const r = mulberry32(91); for (let i = 0; i < 700; i++) { const v = 215 + Math.floor(r() * 40); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(r() * 128, r() * 64, 1 + r() * 3, 1 + r() * 3); } for (const x of [18, 82]) { rectsH(g, [[x - 3, 16, 30, 4]], 255); rectsH(g, [[x, 20, 24, 20]], 0); rectsH(g, [[x - 2, 40, 28, 3]], 255); } }, 2.5),
    glass: () => normalTex(128, 128, (g) => { g.fillStyle = "rgb(190,190,190)"; g.fillRect(0, 0, 128, 128); for (let c = 0; c < 8; c++) rectsH(g, [[c * 16, 0, 1, 128]], 255); for (let r = 0; r < 4; r++) rectsH(g, [[0, r * 32, 128, 3]], 255); }, 2),
    ware: () => normalTex(64, 64, (g) => { for (let x = 0; x < 64; x++) { const v = Math.round(128 + 120 * Math.sin((x / 8) * Math.PI * 2)); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, 64); } }, 1.6),
  };
  function facade(kind) {
    const lit = mulberry32(kind.length * 31 + 5);
    const dirty = (w, h, fn) => canvasTex(w, h, (g) => { fn(g); // weathering: rain streaks and grime
      const r = mulberry32(w * 13 + h + kind.length);
      for (let i = 0; i < w / 5; i++) { const x = r() * w, y = r() * h * 0.6, L = 8 + r() * h * 0.5, gr = g.createLinearGradient(0, y, 0, y + L); gr.addColorStop(0, `rgba(40,36,30,${0.08 + r() * 0.12})`); gr.addColorStop(1, "rgba(40,36,30,0)"); g.fillStyle = gr; g.fillRect(x, y, 1 + r() * 2.5, L); }
      const b = g.createLinearGradient(0, 0, 0, h); b.addColorStop(0, "rgba(0,0,0,0.05)"); b.addColorStop(0.5, "rgba(0,0,0,0)"); b.addColorStop(1, "rgba(30,25,20,0.1)"); g.fillStyle = b; g.fillRect(0, 0, w, h); });
    if (kind === "tower") return [
      dirty(128, 96, (g) => { g.fillStyle = "#ffffff"; g.fillRect(0, 0, 128, 96); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) { g.fillStyle = "#c9ced8"; g.fillRect(c * 32 + 3, r * 24 + 3, 26, 18); g.fillStyle = "#6f86a3"; g.fillRect(c * 32 + 5, r * 24 + 5, 22, 14); g.fillStyle = "rgba(190,225,255,0.3)"; g.fillRect(c * 32 + 5, r * 24 + 5, 9, 14); } }),
      canvasTex(128, 96, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, 128, 96); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) if (lit() < 0.45) { g.fillStyle = lit() < 0.8 ? "#ffd27a" : "#9fe8ff"; g.fillRect(c * 32 + 5, r * 24 + 5, 22, 14); } }),
      paneMap(128, 96, [0, 1, 2, 3].flatMap((r) => [0, 1, 2, 3].map((c) => [c * 32 + 5, r * 24 + 5, 22, 14]))),
    ];
    if (kind === "house") return [
      dirty(128, 64, (g) => { g.fillStyle = "#ffffff"; g.fillRect(0, 0, 128, 64); g.fillStyle = "#e3e3e3"; for (let y = 0; y < 64; y += 6) g.fillRect(0, y, 128, 1); g.fillStyle = "#f4f4f4"; g.fillRect(20, 14, 30, 26); g.fillRect(78, 14, 30, 26); g.fillStyle = "#6c7f99"; g.fillRect(23, 17, 24, 20); g.fillRect(81, 17, 24, 20); g.fillStyle = "#e9e9e9"; g.fillRect(34, 17, 2, 20); g.fillRect(92, 17, 2, 20); }),
      canvasTex(128, 64, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, 128, 64); g.fillStyle = "#ffcf7a"; g.fillRect(23, 17, 24, 20); if (lit() < 0.5) g.fillRect(81, 17, 24, 20); }),
      paneMap(128, 64, [[23, 17, 11, 20], [36, 17, 11, 20], [81, 17, 11, 20], [94, 17, 11, 20]]),
    ];
    if (kind === "glass") return [ // curtain-wall glass: blue-grey panes, thin mullions, a floor band every 32 units
      dirty(128, 128, (g) => { g.fillStyle = "#2a3a50"; g.fillRect(0, 0, 128, 128); for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) { const k = 0.8 + lit() * 0.4; g.fillStyle = `rgb(${Math.round(150 * k)},${Math.round(178 * k)},${Math.round(205 * k)})`; g.fillRect(c * 16 + 1, r * 32 + 3, 14, 27); g.fillStyle = "rgba(255,255,255,0.18)"; g.fillRect(c * 16 + 1, r * 32 + 3, 5, 27); } g.fillStyle = "#c9d2dc"; for (let r = 0; r < 4; r++) g.fillRect(0, r * 32, 128, 3); }),
      canvasTex(128, 128, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, 128, 128); for (let r = 0; r < 4; r++) for (let c = 0; c < 8; c++) if (lit() < 0.4) { g.fillStyle = lit() < 0.75 ? "#ffe2a8" : "#d6f1ff"; g.fillRect(c * 16 + 1, r * 32 + 3, 14, 27); } }),
    ];
    if (kind === "brick") return [ // red-brick harbour buildings: brick courses, white-framed sash windows
      dirty(128, 96, (g) => { g.fillStyle = "#f2f2f2"; g.fillRect(0, 0, 128, 96); g.fillStyle = "#d8d2cc"; for (let y = 0; y < 96; y += 6) { g.fillRect(0, y, 128, 1); for (let x = (y / 6) % 2 ? 0 : 6; x < 128; x += 12) g.fillRect(x, y, 1, 6); } for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) { const x = 14 + c * 40, y = 10 + r * 48; g.fillStyle = "#fafafa"; g.fillRect(x - 3, y - 3, 26, 34); g.fillStyle = "#66788f"; g.fillRect(x, y, 20, 28); g.fillStyle = "#fafafa"; g.fillRect(x, y + 13, 20, 2); g.fillRect(x + 9, y, 2, 28); g.fillStyle = "#cfc6bc"; g.fillRect(x - 4, y + 31, 28, 4); } }),
      canvasTex(128, 96, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, 128, 96); for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) if (lit() < 0.5) { g.fillStyle = "#ffcf7a"; g.fillRect(14 + c * 40, 10 + r * 48, 20, 28); } }),
      paneMap(128, 96, [0, 1].flatMap((r) => [0, 1, 2].flatMap((c) => { const x = 14 + c * 40, y = 10 + r * 48; return [[x, y, 9, 13], [x + 11, y, 9, 13], [x, y + 15, 9, 13], [x + 11, y + 15, 9, 13]]; }))),
    ];
    if (kind === "adobe") return [ // desert stucco: soft plaster speckle, small deep windows with wooden lintels
      dirty(128, 64, (g) => { g.fillStyle = "#ffffff"; g.fillRect(0, 0, 128, 64); speck(g, 128, ["#ece4da", "#f6efe6", "#e0d6ca"], 380, 2.2); for (const x of [18, 82]) { g.fillStyle = "#5a3b28"; g.fillRect(x - 3, 16, 30, 4); g.fillStyle = "#5d6c80"; g.fillRect(x, 20, 24, 20); g.fillStyle = "#d9cfc2"; g.fillRect(x - 2, 40, 28, 3); } }),
      canvasTex(128, 64, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, 128, 64); g.fillStyle = "#ffb85a"; g.fillRect(18, 20, 24, 20); if (lit() < 0.6) g.fillRect(82, 20, 24, 20); }),
      paneMap(128, 64, [[18, 20, 24, 20], [82, 20, 24, 20]]),
    ];
    if (kind === "shop") { // street-level shopfronts: 3 bays a repeat (big framed windows, a glass door in the middle one), sign band on top, kick plate below
      const bays = [0, 1, 2].map((i) => [Math.round(i * 42.67) + 4, 8, 35, 21]);
      return [
        dirty(128, 32, (g) => { g.fillStyle = "#f2f0ec"; g.fillRect(0, 0, 128, 32); g.fillStyle = "#2a2c30"; g.fillRect(0, 0, 128, 6); // frames + sign band
          for (const [x, y, w, h] of bays) { g.fillStyle = "#56616e"; g.fillRect(x, y, w, h); g.fillStyle = "#e9e7e2"; g.fillRect(x + w / 2 - 0.5, y, 1.5, h); g.fillRect(x, y + 7, w, 1); }
          g.fillStyle = "#3d4650"; g.fillRect(bays[1][0] + 11, 8, 13, 24); g.fillStyle = "#9a9aa0"; g.fillRect(0, 30, 128, 2); }),
        canvasTex(128, 32, (g) => { g.fillStyle = "#000"; g.fillRect(0, 0, 128, 32); bays.forEach(([x, y, w, h], i) => { if (lit() < 0.75) { g.fillStyle = i === 1 ? "#b8935e" : "#c2a47a"; g.fillRect(x, y + 8, w, h - 8); } }); }),
        paneMap(128, 32, bays.map(([x, y, w, h]) => [x, y + 8, w, h - 8])),
      ];
    }
    if (kind === "ware") return [dirty(64, 64, (g) => { g.fillStyle = "#ffffff"; g.fillRect(0, 0, 64, 64); for (let x = 0; x < 64; x += 8) { g.fillStyle = "#d4d4d4"; g.fillRect(x, 0, 3, 64); } g.fillStyle = "#bdbdbd"; g.fillRect(0, 60, 64, 4); }), null];
    return [null, null];
  }
  // Rooms behind the glass ("interior mapping"): every window pane traces a ray into a box-shaped room one window
  // cell wide and ~1.1 cells deep (back wall, side walls, floor, ceiling, a piece of furniture, sometimes blinds),
  // so facades have real depth that shifts with the camera instead of flat painted windows. The room shows through
  // the glass where it is not mirroring the sky (Fresnel), is dim by day, and is lit by the window glow at night.
  const roomLightU = { value: 0.3 };
  const CELLS = { tower: [4, 4], house: [2, 1], brick: [3, 2], adobe: [2, 1], shop: [3, 1] };
  function interiorWindows(m, cells) {
    const cu = { value: new THREE.Vector2(cells[0], cells[1]) };
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uCells = cu; sh.uniforms.uRoomLight = roomLightU;
      sh.fragmentShader = "uniform vec2 uCells; uniform float uRoomLight;\n" + sh.fragmentShader.replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        if (texture2D(roughnessMap, vRoughnessMapUv).b > 0.5) {
          vec3 dp1 = dFdx(-vViewPosition), dp2 = dFdy(-vViewPosition); vec2 du1 = dFdx(vMapUv), du2 = dFdy(vMapUv);
          float det = du1.x * du2.y - du2.x * du1.y;
          if (abs(det) > 1e-12) {
            vec3 Tu = (dp1 * du2.y - dp2 * du1.y) / det, Tv = (dp2 * du1.x - dp1 * du2.x) / det;
            vec3 Nf = normalize(cross(dp1, dp2)), V = normalize(vViewPosition); if (dot(Nf, V) < 0.0) Nf = -Nf;
            vec3 r = -V; float lu = length(Tu);
            vec3 d = vec3(dot(r, Tu) / dot(Tu, Tu) * uCells.x, dot(r, Tv) / dot(Tv, Tv) * uCells.y, min(dot(r, Nf), -1e-3) / lu * uCells.x);
            vec2 cell = vMapUv * uCells, id = floor(cell); vec3 o = vec3(fract(cell), 0.0);
            const float D = 1.1;
            float tx = ((d.x > 0.0 ? 1.0 : 0.0) - o.x) / (abs(d.x) < 1e-5 ? 1e-5 : d.x);
            float ty = ((d.y > 0.0 ? 1.0 : 0.0) - o.y) / (abs(d.y) < 1e-5 ? 1e-5 : d.y);
            float tz = -D / d.z, t = min(min(tx, ty), tz);
            vec3 hp = o + d * t;
            float hs = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453), hs2 = fract(hs * 7.31);
            vec3 wallC = mix(vec3(0.8, 0.75, 0.66), vec3(0.6, 0.66, 0.72), hs), room;
            if (t == tz) {                                                  // back wall, with a sofa / shelf silhouette
              room = wallC * (0.8 + 0.2 * hp.y);
              if (hp.y < 0.32 && abs(hp.x - 0.25 - hs2 * 0.5) < 0.2) room = mix(vec3(0.22, 0.2, 0.2), vec3(0.4, 0.28, 0.2), hs2);
            } else if (t == ty) room = d.y > 0.0 ? vec3(0.92, 0.91, 0.88) : mix(vec3(0.36, 0.25, 0.17), vec3(0.48, 0.46, 0.44), hs2); // ceiling / floor
            else room = wallC * 0.78;                                         // side walls
            room *= 1.0 - 0.5 * clamp(-hp.z / D, 0.0, 1.0);                   // darker towards the back
            if (hs > 0.78 && o.y > 0.45) room = vec3(0.86, 0.83, 0.76) * (0.75 + 0.25 * step(0.5, fract(o.y * 18.0)));  // blinds half down
            float fres = 0.06 + 0.94 * pow(1.0 - max(dot(Nf, V), 0.0), 5.0);
            totalEmissiveRadiance = totalEmissiveRadiance * (0.45 + room) + room * uRoomLight * (1.0 - fres);
          }
        }`);
    };
    m.customProgramCacheKey = () => "rooms";
  }
  const roofTex = canvasTex(128, 128, (g) => { g.fillStyle = "#ffffff"; g.fillRect(0, 0, 128, 128); speck(g, 128, ["#cfcfcf", "#e6e6e6", "#b9b9b9"], 500, 2); g.strokeStyle = "rgba(0,0,0,0.12)"; g.lineWidth = 2; g.strokeRect(4, 4, 120, 120); });
  function buildCity() {
    const F = { tower: facade("tower"), house: facade("house"), ware: facade("ware"), glass: facade("glass"), brick: facade("brick"), adobe: facade("adobe"), shop: facade("shop") };
    const matCache = {};
    // Every building has its own wall and roof colour. Those are painted into the vertex colours of the merged chunk
    // mesh, so all the towers of a chunk share one material (one draw call) instead of one per colour.
    const tintCache = {}, tintOf = (c) => tintCache[c] || (tintCache[c] = new THREE.Color(c));
    const wallMat = (b, kind) => {
      const k = kind + (b.glass ? "g" : "");
      if (matCache[k]) return matCache[k];
      const [map, em, pane] = F[kind] || [null, null];
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, map, roughness: b.glass ? 0.15 : 0.8, metalness: b.glass ? 0.6 : 0.05, emissiveMap: em, emissive: em ? 0xffffff : 0x000000, emissiveIntensity: 0 });
      if (kind === "glass") withEnv(m, 0.9);
      else if (pane && !b.glass && ibl) { m.roughnessMap = pane; m.metalnessMap = pane; m.roughness = 0.9; m.metalness = 0.8; withEnv(m, 0.75); if (CELLS[kind]) interiorWindows(m, CELLS[kind]); }
      if (ibl && RELIEF[kind]) { m.normalMap = RELIEF[kind](); m.normalScale.set(0.9, 0.9); } // desktop only: phones skip the extra texture fetch
      if (em) windowMats.push(m);
      return (matCache[k] = m);
    };
    const roofMat = () => matCache.roof || (matCache.roof = new THREE.MeshStandardMaterial({ vertexColors: true, map: roofTex, roughness: 0.9 }));
    const trimMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 }); // parapets and ledges
    const acGeo = new THREE.BoxGeometry(14, 8, 10), acMat = new THREE.MeshStandardMaterial({ color: 0xb8bcc4, roughness: 0.6, metalness: 0.4 });
    const acs = [];
    for (const b of W.buildings) {
      const H = b.h3, cx = b.x + b.w / 2, cz = b.y + b.h / 2, SG = cg(cx, cz);
      if (b.house) {
        const wallH = H * 0.6, kind = "house";
        const walls = new THREE.Mesh(boxUV(b.w, wallH, b.h, 64, 32), wallMat(b, kind)); walls.position.set(cx, wallH / 2, cz); walls.castShadow = walls.receiveShadow = true; walls.userData.tint = tintOf(b.color); SG.add(walls);
        const roof = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4, 1), roofMat()); roof.rotation.y = Math.PI / 4; roof.userData.tint = tintOf(b.roof);
        roof.scale.set((b.w * 1.08) / Math.SQRT2, H - wallH, (b.h * 1.08) / Math.SQRT2); roof.position.set(cx, wallH + (H - wallH) / 2, cz); roof.castShadow = true; SG.add(roof);
        const door = new THREE.Mesh(new THREE.BoxGeometry(14, 22, 1), HM().mat("#5a3b28")); door.position.set(cx, 11, b.y + b.h + 0.4); SG.add(door);
        continue;
      }
      const kind = b.adobe ? "adobe" : b.brick ? "brick" : b.glass && !b.poi ? "glass" : b.container || b.ridges ? "ware" : b.windows !== false || b.poi ? "tower" : "ware";
      const mats = [wallMat(b, kind), wallMat(b, kind), roofMat(), roofMat(), wallMat(b, kind), wallMat(b, kind)];
      const wc = tintOf(b.color), rc = tintOf(b.roof), tints = [wc, wc, rc, rc, wc, wc];
      const UVS = { tower: [128, 96], glass: [128, 128], brick: [128, 96], adobe: [128, 64] }, uvs = UVS[kind] || [64, 64];
      const m = new THREE.Mesh(boxUV(b.w, H, b.h, uvs[0], uvs[1]), mats); m.userData.tint = tints;
      if (b.stack) { const m2 = new THREE.Mesh(boxUV(b.w, H, b.h, 64, 64), mats); m2.position.set(cx, H * 1.5, cz); m2.castShadow = true; m2.userData.tint = tints; SG.add(m2); }
      if (b.spire) { // landmark tower crown: setback, mast and a red aircraft beacon
        const crown = new THREE.Mesh(new THREE.BoxGeometry(b.w * 0.6, 40, b.h * 0.6), mats[0]); crown.position.set(cx, H + 20, cz); crown.castShadow = true; crown.userData.tint = wc; SG.add(crown);
        const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 3, 120, 8), HM().mat("#c9ced6", { metalness: 0.8, roughness: 0.3 })); mast.position.set(cx, H + 100, cz); SG.add(mast);
        const bea = new THREE.Mesh(new THREE.SphereGeometry(3, 8, 6), beaconMat); bea.position.set(cx, H + 162, cz); SG.add(bea);
      }
      if (b.adobe) { for (const [w, d2, x, z] of [[b.w, 3, cx, b.y + 1.5], [b.w, 3, cx, b.y + b.h - 1.5], [3, b.h, b.x + 1.5, cz], [3, b.h, b.x + b.w - 1.5, cz]]) { const pp = new THREE.Mesh(new THREE.BoxGeometry(w, 5, d2), trimMat); pp.position.set(x, H + 2.5, z); pp.userData.tint = wc; SG.add(pp); } }
      m.position.set(cx, H / 2, cz); m.castShadow = m.receiveShadow = true; SG.add(m);
      if (!b.container && !b.ridges && !b.poi) { const rr = mulberry32(b.seed); for (let k = 0; k < 3; k++) acs.push([b.x + 20 + rr() * (b.w - 40), H + 4, b.y + 20 + rr() * (b.h - 40), rr() * 3]); }
      if (!b.container && !b.adobe && H > 50 && kind !== "ware") { // first-floor ledge / shop canopy line: breaks the plain box
        const lc = tintOf(G.shade(b.color, 0.6)), lh = 22;
        for (const [w, d, x, z] of [[b.w + 3, 2.5, cx, b.y - 0.2], [b.w + 3, 2.5, cx, b.y + b.h + 0.2], [2.5, b.h + 3, b.x - 0.2, cz], [2.5, b.h + 3, b.x + b.w + 0.2, cz]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(w, 1.6, d), trimMat); p.position.set(x, lh, z); p.userData.tint = lc; p.receiveShadow = true; SG.add(p); }
      }
      if ((kind === "tower" || kind === "glass") && !b.container && !b.poi && H > 50) { // a street-level storey of shopfronts instead of office windows down to the pavement
        const rr = mulberry32(b.seed + 77), frame = ["#9aa0a8", "#c4beb2", "#b09878", "#ecebe6", "#8fa39a"][Math.floor(rr() * 5)]; // the tint multiplies the whole texture (glass too), so keep it light;
        const shop = new THREE.Mesh(boxUV(b.w + 1.2, 22, b.h + 1.2, 120, 22), wallMat({}, "shop")); shop.position.set(cx, 11, cz); shop.receiveShadow = true; shop.userData.tint = tintOf(frame); SG.add(shop);
      }
      if (!b.container && H > 60) { // parapet ledge
        const lc = tintOf(G.shade(b.color, 0.7)); // (THREE.Color reads "rgb(r,g,b)")
        for (const [w, d, x, z] of [[b.w, 3, cx, b.y + 1.5], [b.w, 3, cx, b.y + b.h - 1.5], [3, b.h, b.x + 1.5, cz], [3, b.h, b.x + b.w - 1.5, cz]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(w, 4, d), trimMat); p.position.set(x, H + 2, z); p.userData.tint = lc; SG.add(p); }
      }
      if (b.helipad) { const hp = new THREE.Mesh(new THREE.CircleGeometry(40, 32), padMat()); hp.rotation.x = -Math.PI / 2; hp.position.set(cx, H + 0.3, cz); SG.add(hp); }
      if (b.cross) { const cm = new THREE.MeshStandardMaterial({ color: 0xe63946, emissive: 0xe63946, emissiveIntensity: 0.6 }); for (const [w, d] of [[60, 20], [20, 60]]) { const c = new THREE.Mesh(new THREE.BoxGeometry(w, 3, d), cm); c.position.set(cx, H + 1.5, cz); SG.add(c); } }
      if (b.neon) {
        // neon trim: one material per colour and flicker phase (not per building), so a chunk's neon merges into a few draw calls
        const nk = "neon" + b.neon + (b.seed % 3);
        let nm = matCache[nk];
        if (!nm) { nm = matCache[nk] = new THREE.MeshBasicMaterial({ color: b.neon, toneMapped: false, transparent: true }); nm.userData.base = new THREE.Color(b.neon); nm.userData.seed = (b.seed % 3) * 33; neonMats.push(nm); }
        for (const [w, d, x, z] of [[b.w + 2, 2.5, cx, b.y], [b.w + 2, 2.5, cx, b.y + b.h], [2.5, b.h + 2, b.x, cz], [2.5, b.h + 2, b.x + b.w, cz]]) { const n = new THREE.Mesh(new THREE.BoxGeometry(w, 2.5, d), nm); n.position.set(x, H + 5, z); SG.add(n); }
        for (const [x, z] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) { const n = new THREE.Mesh(new THREE.BoxGeometry(2, H, 2), nm); n.position.set(x, H / 2, z); SG.add(n); }
      }
      if (b.sign) {
        const tt = textTex(b.sign, b.neon || "#fff"), tw = Math.min(b.w - 10, b.sign.length * 11 + 30);
        const sm = new THREE.MeshBasicMaterial({ map: tt, toneMapped: false, transparent: true });
        const front = new THREE.Mesh(new THREE.PlaneGeometry(tw, tw * 96 / 512), sm); front.rotation.y = Math.PI; front.position.set(cx, Math.min(H - 10, 34), b.y - 0.8); SG.add(front);
        // the rooftop sign is two one-sided faces back to back, so it reads the right way round from the street and from
        // behind (a single two-sided plane showed mirrored text to everyone on the street side)
        const topGeo = new THREE.PlaneGeometry(tw * 1.3, tw * 1.3 * 96 / 512);
        for (const [ry, dz] of [[Math.PI, -0.3], [0, 0.3]]) { const top = new THREE.Mesh(topGeo, sm); top.rotation.y = ry; top.position.set(cx, H + 20, b.y + 6 + dz); SG.add(top); }
        const gk = "glow" + (b.neon || "#fff");
        let gm = matCache[gk]; if (!gm) { gm = matCache[gk] = new THREE.MeshBasicMaterial({ map: radialTex, color: b.neon, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }); signGlows.push(gm); }
        const glow = new THREE.Mesh(new THREE.PlaneGeometry(220, 120), gm);
        glow.rotation.x = -Math.PI / 2; glow.position.set(cx, 0.6, b.y - 40); SG.add(glow);
      }
    }
    const d = new THREE.Object3D();
    for (const [gr, list] of byChunk(acs, (o) => o[0], (o) => o[2])) {
      const ac = new THREE.InstancedMesh(acGeo, acMat, list.length);
      list.forEach(([x, y, z, r], i) => { d.position.set(x, y, z); d.rotation.y = r; d.updateMatrix(); ac.setMatrixAt(i, d.matrix); });
      ac.castShadow = true; gr.add(ac);
    }
    buildRegionProps(); buildSignals();
    // ground helipads: an "H" pad with a pale ring so you can find (and land back on) them
    for (const k in W.helipads || {}) {
      const h = W.helipads[k], [g] = W.groundAt(h.x, h.y);
      const pad = new THREE.Mesh(new THREE.CircleGeometry(44, 32), padMat()); pad.rotation.x = -Math.PI / 2; pad.rotation.z = (h.a || 0) - Math.PI / 2; pad.position.set(h.x, g + 0.5, h.y); pad.receiveShadow = true; cg(h.x, h.y).add(pad);
      const ring = new THREE.Mesh(new THREE.RingGeometry(44, 48, 40), HM().mat("#e9ecef", { roughness: 0.7 })); ring.rotation.x = -Math.PI / 2; ring.position.set(h.x, g + 0.55, h.y); cg(h.x, h.y).add(ring);
    }
    // fountain
    for (const s of W.decor) if (s.type === "fountain") {
      const basin = new THREE.Mesh(new THREE.CylinderGeometry(s.r, s.r + 2, 12, 32, 1, true), HM().mat("#cfc7bb")); basin.position.set(s.x, 6, s.y); basin.castShadow = true; cg(s.x, s.y).add(basin);
      const water = new THREE.Mesh(new THREE.CircleGeometry(s.r - 1, 32), new THREE.MeshStandardMaterial({ color: 0x3aa6d6, roughness: 0.1, metalness: 0.3, transparent: true, opacity: 0.9 })); water.rotation.x = -Math.PI / 2; water.position.set(s.x, 10, s.y); cg(s.x, s.y).add(water);
      const col = new THREE.Mesh(new THREE.CylinderGeometry(5, 8, 30, 12), HM().mat("#e9ecef")); col.position.set(s.x, 15, s.y); cg(s.x, s.y).add(col);
      R.fountain = s;
    }
  }
  const signGlows = [];
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2030, toneMapped: false });
  // ---------- traffic lights: a pole on the far-right corner of every approach, red / amber / green lamps ----------
  const sigHeads = []; let sigT = 0;
  const LAMP_ON = [new THREE.Color(6, 0.35, 0.25), new THREE.Color(5, 3.2, 0.2), new THREE.Color(0.3, 5, 1.6)], LAMP_OFF = [new THREE.Color(0.18, 0.03, 0.03), new THREE.Color(0.16, 0.11, 0.02), new THREE.Color(0.02, 0.13, 0.06)];
  function buildSignals() {
    const heads = [];
    for (const n of W.signals) for (const id of n.nb) {
      const m = W.nodes[id], dx = Math.sign(n.x - m.x), dy = Math.sign(n.y - m.y), rx = -dy, ry = dx; // approach direction (m -> n) and its right side
      heads.push({ n, horiz: dx !== 0, x: n.x + dx * (T + 14) + rx * (T + 14), y: n.y + dy * (T + 14) + ry * (T + 14), face: Math.atan2(-dy, -dx) });
    }
    const poleGeo = new THREE.CylinderGeometry(0.9, 1.1, 34, 6), headGeo = new THREE.BoxGeometry(3.4, 10, 3.6), lampGeo = new THREE.SphereGeometry(1.25, 10, 8), visorGeo = new THREE.BoxGeometry(1.6, 0.5, 3);
    const poleMat = HM().mat("#2b2e35", { metalness: 0.6, roughness: 0.45 }), headMat = HM().mat("#15161a", { roughness: 0.6 }), lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const d = new THREE.Object3D();
    for (const [gr, list] of byChunk(heads)) {
      const pole = new THREE.InstancedMesh(poleGeo, poleMat, list.length), head = new THREE.InstancedMesh(headGeo, headMat, list.length), visor = new THREE.InstancedMesh(visorGeo, headMat, list.length * 3), lamp = new THREE.InstancedMesh(lampGeo, lampMat, list.length * 3);
      list.forEach((h, i) => {
        d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.position.set(h.x, 17, h.y); d.updateMatrix(); pole.setMatrixAt(i, d.matrix);
        d.rotation.set(0, -h.face, 0); d.position.set(h.x, 36, h.y); d.updateMatrix(); head.setMatrixAt(i, d.matrix);
        const fx = Math.cos(h.face), fy = Math.sin(h.face);
        for (let k = 0; k < 3; k++) {
          d.position.set(h.x + fx * 1.6, 39.2 - k * 3.2, h.y + fy * 1.6); d.updateMatrix(); lamp.setMatrixAt(i * 3 + k, d.matrix); lamp.setColorAt(i * 3 + k, LAMP_OFF[k]);
          d.position.set(h.x + fx * 2.3, 40.5 - k * 3.2, h.y + fy * 2.3); d.updateMatrix(); visor.setMatrixAt(i * 3 + k, d.matrix);
        }
        h.lamp = lamp; h.i = i; h.state = "";
      });
      pole.castShadow = head.castShadow = true; gr.add(pole, head, visor, lamp);
      sigHeads.push(...list);
    }
  }
  function updateSignals(dt) {
    sigT -= dt; if (sigT > 0) return; sigT = 0.12;
    const cx = camera.position.x, cz = camera.position.z, dirty = new Set();
    for (const h of sigHeads) {
      if (Math.abs(h.x - cx) > 1800 || Math.abs(h.y - cz) > 1800) continue;
      const st = W.signalState(h.n, h.horiz, G.time); if (st === h.state) continue;
      h.state = st; const on = st === "r" ? 0 : st === "y" ? 1 : 2;
      for (let k = 0; k < 3; k++) h.lamp.setColorAt(h.i * 3 + k, k === on ? LAMP_ON[k] : LAMP_OFF[k]);
      dirty.add(h.lamp);
    }
    for (const l of dirty) l.instanceColor.needsUpdate = true;
  }
  // ---------- region props: bridges, highway gantries, harbour cranes ----------
  function buildRegionProps() {
    const concrete = HM().mat("#9a9ea6", { roughness: 0.85 }), steel = HM().mat("#b8bec8", { metalness: 0.7, roughness: 0.35 }), cable = HM().mat("#e8ecf2", { metalness: 0.6, roughness: 0.3 });
    for (const br of W.bridges) {
      const c = (W.LAT(br.k) + 1) * T, u0 = (br.u0 - 1) * T, u1 = (br.u1 + 2) * T, len = u1 - u0, mid = (u0 + u1) / 2;
      const P3 = (along, across, y) => (br.h ? [along, y, c + across] : [c + across, y, along]);
      const box = (l, h, w, along, across, y, mat) => { const m = new THREE.Mesh(br.h ? new THREE.BoxGeometry(l, h, w) : new THREE.BoxGeometry(w, h, l), mat); m.position.set(...P3(along, across, y)); m.castShadow = m.receiveShadow = true; cg(...(br.h ? [along, c] : [c, along])).add(m); return m; };
      box(len, 8, 2 * T + 24, mid, 0, -4.6, concrete); // deck
      for (const sd of [-1, 1]) { box(len, 6, 3, mid, sd * (T + 9), 3, steel); box(len, 2, 2, mid, sd * (T + 9), 0.8, concrete); }
      for (let a = u0 + 80; a < u1 - 40; a += 160) for (const sd of [-1, 1]) box(10, 60, 10, a, sd * (T - 4), -32, concrete); // piers into the water
      // two suspension towers + cables over the longest crossings
      if (len > 500) for (const f of [0.28, 0.72]) {
        const a = u0 + len * f;
        for (const sd of [-1, 1]) box(8, 130, 8, a, sd * (T + 16), 65, steel);
        box(8, 8, 2 * T + 40, a, 0, 126, steel);
        for (const sd of [-1, 1]) for (const dir of [-1, 1]) {
          const end = dir < 0 ? u0 + 20 : u1 - 20, run = Math.abs(end - a), h = 120, L = Math.hypot(run, h);
          const m = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, L, 5), cable);
          const [x, y, z] = P3((a + end) / 2, sd * (T + 16), 6 + h / 2); m.position.set(x, y, z);
          const th = (Math.PI / 2 - Math.atan2(h, run)) * (dir < 0 ? -1 : 1);
          if (br.h) m.rotation.z = th; else m.rotation.x = -th;
          cg(br.h ? (a + end) / 2 : c, br.h ? c : (a + end) / 2).add(m);
        }
      }
    }
    // overhead highway signs at both ends of every highway
    const signMat = (text) => new THREE.MeshBasicMaterial({ map: textTex(text, "#ffffff", 512, 128, "bold 58px Bahnschrift, 'Segoe UI', sans-serif", "#0d6b3a"), toneMapped: false });
    for (const h of W.HIGHWAYS) {
      const c = (W.LAT(h.k) + 1) * T, ends = [[W.LAT(h.a) + 6, 1, h.b], [W.LAT(h.b) - 5, -1, h.a]];
      for (const [u, dir, toK] of ends) {
        const tn = h.h ? W.node(toK, h.k) : W.node(h.k, toK), city = W.cityAt(tn.x, tn.y), km = Math.round(Math.abs((h.b - h.a) * 12 * T) / 1000 * 10) / 10;
        const along = (u + 0.5) * T, gr = cg(h.h ? along : c, h.h ? c : along);
        for (const sd of [-1, 1]) { const pole = new THREE.Mesh(new THREE.BoxGeometry(3, 52, 3), steel); pole.position.set(h.h ? along : c + sd * (T + 8), 26, h.h ? c + sd * (T + 8) : along); gr.add(pole); }
        const beam = new THREE.Mesh(h.h ? new THREE.BoxGeometry(3, 3, 2 * T + 18) : new THREE.BoxGeometry(2 * T + 18, 3, 3), steel); beam.position.set(h.h ? along : c, 51, h.h ? c : along); gr.add(beam);
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(2 * T - 10, 30), signMat(`${city ? city.name.toUpperCase() : "CITY"}  ${km} km`));
        sign.material.side = THREE.DoubleSide; sign.position.set(h.h ? along - dir * 2 : c, 42, h.h ? c : along - dir * 2);
        sign.rotation.y = h.h ? (dir > 0 ? -Math.PI / 2 : Math.PI / 2) : dir > 0 ? Math.PI : 0;
        gr.add(sign);
      }
    }
    // harbour cranes
    const yellow = HM().mat("#f2b707", { metalness: 0.4, roughness: 0.5 });
    for (const d of W.decor) if (d.type === "crane") {
      const gr = cg(d.x, d.y);
      for (const [ox, oz] of [[-18, -10], [18, -10], [-18, 10], [18, 10]]) { const leg = new THREE.Mesh(new THREE.BoxGeometry(4, 120, 4), yellow); leg.position.set(d.x + ox, 60, d.y + oz); leg.castShadow = true; gr.add(leg); }
      const top = new THREE.Mesh(new THREE.BoxGeometry(46, 14, 26), yellow); top.position.set(d.x, 124, d.y); gr.add(top);
      const jib = new THREE.Mesh(new THREE.BoxGeometry(8, 6, 170), yellow); jib.position.set(d.x, 132, d.y + 50); jib.castShadow = true; gr.add(jib);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(14, 10, 12), HM().mat("#e9ecef")); cab.position.set(d.x, 114, d.y + 18); gr.add(cab);
    }
  }

  // ---------- trees ----------
  function buildTrees() {
    const d = new THREE.Object3D(), col = new THREE.Color();
    const trunkGeo = new THREE.CylinderGeometry(1.5, 2.6, 1, 8), trunkMat = HM().mat("#5e4630", { roughness: 1 });
    const crownGeo = new THREE.IcosahedronGeometry(1, 2), cp = crownGeo.attributes.position, v = new THREE.Vector3();
    const cn = crownGeo.attributes.normal; // smooth sphere normals (bent a little by the lumps) so the crown shades round, not faceted
    for (let i = 0; i < cp.count; i++) { v.fromBufferAttribute(cp, i); const n = 1 + 0.13 * Math.sin(v.x * 5.1 + v.y * 3.3) * Math.cos(v.z * 4.7 - v.y * 2.1) + 0.07 * Math.sin(v.x * 11 + v.z * 9); cn.setXYZ(i, v.x, v.y * 1.2, v.z); v.multiplyScalar(n); v.y *= v.y < 0 ? 0.7 : 1; cp.setXYZ(i, v.x, v.y, v.z); }
    crownGeo.normalizeNormals();
    const leafTex = canvasTex(128, 128, (g) => { g.fillStyle = "#d8d8d8"; g.fillRect(0, 0, 128, 128); for (let i = 0; i < 900; i++) { const l = 150 + Math.random() * 105 | 0; g.fillStyle = `rgb(${l},${l},${l})`; g.beginPath(); g.ellipse(Math.random() * 128, Math.random() * 128, 2.5, 1.4, Math.random() * TAU, 0, TAU); g.fill(); } });
    leafTex.wrapS = leafTex.wrapT = THREE.RepeatWrapping; leafTex.repeat.set(3, 3);
    const crownMat = new THREE.MeshStandardMaterial({ map: leafTex, roughness: 0.9, color: 0x9a9a9a }); // the dense, shaded core of a crown
    // Foliage the way open-world games draw it: each crown is a cluster of alpha-cut "leaf cards" around a dark core.
    // The cards carry spherical normals, so the crown shades as one leafy volume, and light leaks through the gaps.
    const cardTex = canvasTex(256, 256, (g) => {
      g.clearRect(0, 0, 256, 256); const r = mulberry32(99);
      for (let i = 0; i < 900; i++) {
        const a = r() * TAU, d = Math.sqrt(r()) * 112, x = 128 + Math.cos(a) * d, y = 128 + Math.sin(a) * d, l = 110 + r() * 145 | 0;
        g.fillStyle = `rgb(${l * 0.86 | 0},${l},${l * 0.72 | 0})`; g.beginPath(); g.ellipse(x, y, 7 + r() * 5, 3 + r() * 2.5, r() * TAU, 0, TAU); g.fill();
      }
    });
    const cardGeo = (() => {
      const r = mulberry32(5), pos = [], nor = [], uv = [], idx = [], q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), c = new THREE.Vector3();
      for (let k = 0; k < 20; k++) {
        c.set(r() * 2 - 1, r() * 1.6 - 0.6, r() * 2 - 1).normalize().multiplyScalar(0.45 + r() * 0.3);
        q.setFromEuler(e.set(r() * TAU, r() * TAU, r() * TAU)); const sz = 0.55 + r() * 0.25, b = pos.length / 3;
        for (const [u, w] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          v.set((u - 0.5) * 2 * sz, (w - 0.5) * 2 * sz, 0).applyQuaternion(q).add(c);
          pos.push(v.x, v.y, v.z); v.normalize(); nor.push(v.x, v.y * 0.8 + 0.2, v.z); uv.push(u, w);
        }
        idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
      }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
      g.normalizeNormals(); return g;
    })();
    const cardMat = new THREE.MeshStandardMaterial({ map: cardTex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.82 });
    // palm frond: a blade that rises from the crown and droops towards the tip, cut into leaflets by an alpha texture
    const frondTex = canvasTex(64, 256, (g) => {
      g.clearRect(0, 0, 64, 256); g.lineCap = "round";
      for (let y = 6; y < 250; y += 3.2) { const reach = 30 * Math.pow(Math.sin(Math.PI * Math.min(1, y / 240)), 0.7) + 2, l = 90 + Math.random() * 70 | 0; g.strokeStyle = `rgb(${l * 0.5 | 0},${l},${l * 0.4 | 0})`; g.lineWidth = 2.2;
        for (const sd of [-1, 1]) { g.beginPath(); g.moveTo(32, y); g.lineTo(32 + sd * reach, y + reach * 0.55); g.stroke(); } }
      g.strokeStyle = "#5d6b2e"; g.lineWidth = 3; g.beginPath(); g.moveTo(32, 0); g.lineTo(32, 256); g.stroke();
    });
    const frondGeo = (() => {
      const pos = [], uv = [], idx = [], N = 8;
      for (let i = 0; i <= N; i++) { const t = i / N, z = t * 5, y = (1.1 * t - 2.4 * t * t) * 5 * 0.35;
        pos.push(-0.5, y, z, 0.5, y, z); uv.push(0, t, 1, t); if (i) { const b = (i - 1) * 2; idx.push(b, b + 2, b + 1, b + 1, b + 2, b + 3); } }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
    })();
    const pTrunkGeo = new THREE.CylinderGeometry(1.4, 2.2, 1, 6), pTrunkMat = HM().mat("#8a6a3d"), frondMat = new THREE.MeshStandardMaterial({ map: frondTex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.75 });
    const cacGeo = new THREE.CylinderGeometry(1, 1, 1, 8), cacMat = new THREE.MeshStandardMaterial({ color: 0x4f7a3a, roughness: 0.85 });
    const rockGeo = new THREE.IcosahedronGeometry(1, 0), rockMat = new THREE.MeshStandardMaterial({ color: 0x9a6b4a, roughness: 1, flatShading: true });
    for (const [gr, list] of byChunk(W.trees)) {
      const trees = list.filter((t) => t.tree === "tree"), palms = list.filter((t) => t.tree === "palm"), cacti = list.filter((t) => t.tree === "cactus");
      if (trees.length) {
        const trunk = new THREE.InstancedMesh(trunkGeo, trunkMat, trees.length), crown = new THREE.InstancedMesh(crownGeo, crownMat, trees.length * 3), cards = new THREE.InstancedMesh(cardGeo, cardMat, trees.length * 3);
        trees.forEach((t, i) => {
          d.position.set(t.x, 11, t.y); d.scale.set(1, 22, 1); d.rotation.set(0, 0, 0); d.updateMatrix(); trunk.setMatrixAt(i, d.matrix);
          const s = t.size * 1.05;
          d.position.set(t.x, 22 + s * 0.6, t.y); d.scale.set(s, s * 0.9, s); d.rotation.y = t.hue * 6; d.updateMatrix(); crown.setMatrixAt(i * 3, d.matrix);
          d.position.set(t.x + s * 0.35, 22 + s * 1.15, t.y - s * 0.2); d.scale.set(s * 0.68, s * 0.62, s * 0.68); d.rotation.y = t.hue * 9; d.updateMatrix(); crown.setMatrixAt(i * 3 + 1, d.matrix);
          d.position.set(t.x - s * 0.4, 22 + s * 0.85, t.y + s * 0.3); d.scale.set(s * 0.6, s * 0.55, s * 0.6); d.rotation.y = t.hue * 13; d.updateMatrix(); crown.setMatrixAt(i * 3 + 2, d.matrix);
          col.setHSL((95 + t.hue * 35) / 360, 0.42, 0.2 + t.hue * 0.06); crown.setColorAt(i * 3, col); col.offsetHSL(0.01, 0, 0.05); crown.setColorAt(i * 3 + 1, col); col.offsetHSL(-0.02, 0.03, -0.02); crown.setColorAt(i * 3 + 2, col);
        });
        // leaf cards around each blob (slightly larger than the core, so the outline is leaves, not a smooth ball)
        const m4 = new THREE.Matrix4(), sc = new THREE.Matrix4().makeScale(1.32, 1.32, 1.32);
        for (let k = 0; k < trees.length * 3; k++) { crown.getMatrixAt(k, m4); cards.setMatrixAt(k, m4.multiply(sc)); crown.getMatrixAt(k, m4); crown.setMatrixAt(k, m4.multiply(new THREE.Matrix4().makeScale(0.82, 0.82, 0.82))); crown.getColorAt(k, col); cards.setColorAt(k, col.offsetHSL(0, 0.04, 0.06)); }
        trunk.castShadow = crown.castShadow = cards.castShadow = true; crown.receiveShadow = cards.receiveShadow = true; gr.add(trunk, crown, cards);
      }
      if (palms.length) {
        const ptrunk = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, palms.length), frond = new THREE.InstancedMesh(frondGeo, frondMat, palms.length * 7);
        palms.forEach((t, i) => {
          const h = 40 + t.size, lean = (t.hue - 0.5) * 0.25;
          d.position.set(t.x + Math.sin(lean) * h / 2, h / 2, t.y); d.scale.set(1, h, 1); d.rotation.set(0, 0, -lean); d.updateMatrix(); ptrunk.setMatrixAt(i, d.matrix);
          const tx = t.x + Math.sin(lean) * h, ty = h;
          for (let k = 0; k < 7; k++) {
            const a = (k / 7) * TAU + t.hue * 5, L = t.size * 1.1;
            d.position.set(tx + Math.cos(a) * 1.5, ty - 1, t.y + Math.sin(a) * 1.5); d.rotation.set(0, -a + Math.PI / 2, 0); d.rotateX(-0.15 - (k % 3) * 0.12); d.scale.set(L * 0.34, L / 5, L / 5); d.updateMatrix(); frond.setMatrixAt(i * 7 + k, d.matrix);
          }
        });
        ptrunk.castShadow = frond.castShadow = true; gr.add(ptrunk, frond);
      }
      if (cacti.length) { // saguaro: a trunk and two raised arms
        const cac = new THREE.InstancedMesh(cacGeo, cacMat, cacti.length * 5);
        cacti.forEach((t, i) => {
          const h = t.size * 1.6, r = 2.4 + t.size * 0.08, a = t.hue * 6;
          const put = (k, x, y, z, sx, sy, rz) => { d.position.set(x, y, z); d.rotation.set(0, a, rz); d.scale.set(sx, sy, sx); d.updateMatrix(); cac.setMatrixAt(i * 5 + k, d.matrix); };
          const ca = Math.cos(a), sa = Math.sin(a);
          put(0, t.x, h / 2, t.y, r, h, 0);
          put(1, t.x + ca * r * 2.2, h * 0.45, t.y - sa * r * 2.2, r * 0.75, h * 0.18, Math.PI / 2);
          put(2, t.x + ca * r * 3.2, h * 0.6, t.y - sa * r * 3.2, r * 0.7, h * 0.32, 0);
          put(3, t.x - ca * r * 2.2, h * 0.55, t.y + sa * r * 2.2, r * 0.7, h * 0.16, Math.PI / 2);
          put(4, t.x - ca * r * 3.1, h * 0.68, t.y + sa * r * 3.1, r * 0.65, h * 0.26, 0);
        });
        cac.castShadow = true; gr.add(cac);
      }
    }
    for (const [gr, list] of byChunk(W.rocks)) {
      const rk = new THREE.InstancedMesh(rockGeo, rockMat, list.length);
      list.forEach((t, i) => { d.position.set(t.x, t.r * 0.35, t.y); d.rotation.set(t.hue * 3, t.hue * 7, 0); d.scale.set(t.r * 1.1, t.r * 0.8, t.r); d.updateMatrix(); rk.setMatrixAt(i, d.matrix); col.setHSL(0.06, 0.35, 0.32 + t.hue * 0.15); rk.setColorAt(i, col); });
      rk.castShadow = rk.receiveShadow = true; gr.add(rk);
    }
  }

  // ---------- streetlights ----------
  let poolMat, lampMat;
  function buildStreetlights() {
    const d = new THREE.Object3D(), poleGeo = new THREE.CylinderGeometry(1, 1.4, 50, 6), armGeo = new THREE.BoxGeometry(22, 1.6, 1.6), poleMat = HM().mat("#2a2d35", { metalness: 0.6, roughness: 0.4 });
    lampMat = new THREE.MeshStandardMaterial({ color: 0xfff2cc, emissive: 0xffc780, emissiveIntensity: 0 });
    poolMat = new THREE.MeshBasicMaterial({ map: radialTex, color: 0xffbe78, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    // the glow you see around a lamp in night air: one soft point per lamp head, all the lamps of a chunk in one draw call
    haloMat = new THREE.PointsMaterial({ map: radialTex, color: 0xffcf90, size: 18, sizeAttenuation: true, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const lampGeo = new THREE.BoxGeometry(8, 2.5, 5), poolGeo = new THREE.PlaneGeometry(190, 190);
    for (const [gr, list] of byChunk(W.lights)) {
    const n = list.length;
    const pole = new THREE.InstancedMesh(poleGeo, poleMat, n), arm = new THREE.InstancedMesh(armGeo, poleMat, n), lamp = new THREE.InstancedMesh(lampGeo, lampMat, n), pool = new THREE.InstancedMesh(poolGeo, poolMat, n);
    const halo = new Float32Array(n * 3);
    list.forEach((l, i) => {
      let a; if (l.a !== undefined) a = l.a;
      else if (l.hwy) { const t = W.tileAt(l.x + 40, l.y) === TT.ROAD ? 0 : W.tileAt(l.x - 40, l.y) === TT.ROAD ? Math.PI : W.tileAt(l.x, l.y + 40) === TT.ROAD ? Math.PI / 2 : -Math.PI / 2; a = t; }
      else { const nd = W.nearestNode(l.x, l.y); a = Math.atan2(nd.y - l.y, nd.x - l.x); }
      d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); d.position.set(l.x, 25, l.y); d.updateMatrix(); pole.setMatrixAt(i, d.matrix);
      d.position.set(l.x + Math.cos(a) * 10, 49, l.y + Math.sin(a) * 10); d.rotation.y = -a; d.updateMatrix(); arm.setMatrixAt(i, d.matrix);
      d.position.set(l.x + Math.cos(a) * 20, 47.5, l.y + Math.sin(a) * 20); d.updateMatrix(); lamp.setMatrixAt(i, d.matrix);
      halo[i * 3] = d.position.x; halo[i * 3 + 1] = 46.5; halo[i * 3 + 2] = d.position.z;
      d.position.set(l.x + Math.cos(a) * 24, 0.5, l.y + Math.sin(a) * 24); d.rotation.set(-Math.PI / 2, 0, 0); d.updateMatrix(); pool.setMatrixAt(i, d.matrix);
    });
    pole.castShadow = true; gr.add(pole, arm, lamp, pool);
    const hg = new THREE.BufferGeometry(); hg.setAttribute("position", new THREE.BufferAttribute(halo, 3));
    const pts = new THREE.Points(hg, haloMat); pts.renderOrder = 3; gr.add(pts);
    }
  }

  // ---------- street furniture: clusters of small things on the pavements, instanced per chunk ----------
  // Each kind of cluster (a bench with a bin and a planter, a bus shelter, a hydrant with bollards and a post box,
  // cafe tables under parasols) is ONE shape with painted-in colours, so a whole chunk of them is one draw call.
  let propCount = 0;
  R.propCount = () => propCount;
  function buildStreetProps() {
    if (!W.props || !W.props.length) return;
    const m4 = (x, y, z, sx = 1, sy = 1, sz = 1, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, rz)), new THREE.Vector3(sx, sy, sz));
    const box = new THREE.BoxGeometry(1, 1, 1), cyl = new THREE.CylinderGeometry(1, 1, 1, 10), ball = new THREE.IcosahedronGeometry(1, 1), cone = new THREE.ConeGeometry(1, 1, 10);
    const P_ = (geo, col, ...t) => ({ geo, color: new THREE.Color(col), matrix: m4(...t) });
    // local frame: x runs along the street, +z points away from the road, the origin is the middle of the pavement
    const wood = "#7a5433", iron = "#2b2e35", conc = "#9a9da4", leaf = "#3f8040", leaf2 = "#4f9a4c";
    const bench = (x, z) => [P_(box, wood, x, 4.6, z, 18, 0.8, 5), P_(box, wood, x, 8, z + 2.7, 18, 3.6, 0.7), P_(box, iron, x - 7.5, 2.3, z, 0.8, 4.6, 5), P_(box, iron, x + 7.5, 2.3, z, 0.8, 4.6, 5)];
    const sets = {
      rest: [...bench(0, 20), P_(cyl, "#2f5d3a", 15, 3.3, 21, 2.2, 6.6, 2.2), P_(cyl, "#1b1d21", 15, 6.8, 21, 2.45, 0.5, 2.45),
        P_(box, conc, -18, 2.3, 21, 12, 4.6, 6), P_(ball, leaf, -20, 6.6, 21, 4.4, 3.4, 3.2), P_(ball, leaf2, -15.5, 7.2, 21.4, 3.6, 3.2, 3)],
      stop: [...[[-12, 14], [12, 14], [-12, 23], [12, 23]].map(([x, z]) => P_(box, iron, x, 8.2, z, 0.8, 16.4, 0.8)), P_(box, "#3a3f49", 0, 16.8, 17.5, 28, 0.9, 12.5),
        P_(box, "#a9bfd0", 0, 9.2, 23.2, 23, 11, 0.35), P_(box, wood, 0, 4.6, 20.5, 15, 0.8, 3.4), P_(box, iron, -6, 2.3, 20.5, 0.7, 4.6, 3), P_(box, iron, 6, 2.3, 20.5, 0.7, 4.6, 3),
        P_(cyl, "#c9ced6", 17, 8.5, -22, 0.45, 17, 0.45), P_(box, "#1f6feb", 17, 15.5, -22, 4.4, 4.4, 0.5)],
      kerb: [P_(cyl, "#c1121f", 0, 2.3, -22, 1.5, 4.6, 1.5), P_(ball, "#c1121f", 0, 4.6, -22, 1.5, 1.2, 1.5), P_(box, "#a50f1a", 0, 3, -22, 4.2, 1.1, 1.1), P_(cyl, "#8f0d17", 0, 5.9, -22, 0.6, 0.7, 0.6),
        P_(cyl, "#d5d8de", -13, 3, -25, 0.9, 6, 0.9), P_(cyl, "#d5d8de", 13, 3, -25, 0.9, 6, 0.9), P_(cyl, "#23252b", -13, 6.1, -25, 1, 0.5, 1), P_(cyl, "#23252b", 13, 6.1, -25, 1, 0.5, 1),
        P_(box, "#1d4ed8", 22, 4.4, -21, 4.2, 5.6, 3.6), P_(box, "#16399e", 22, 7.5, -21, 4.4, 0.7, 3.8), P_(box, iron, 20.4, 0.8, -21, 0.6, 1.6, 3), P_(box, iron, 23.6, 0.8, -21, 0.6, 1.6, 3)],
      cafe: [...[[-10, "#e76f51"], [10, "#2a9d8f"]].flatMap(([x, c]) => [P_(cyl, "#e9e4da", x, 6.2, 18, 3.4, 0.5, 3.4), P_(cyl, iron, x, 3, 18, 0.5, 6, 0.5), P_(cyl, iron, x, 0.3, 18, 2, 0.6, 2),
        P_(cyl, "#d9dce2", x, 10, 18, 0.35, 20, 0.35), P_(cone, c, x, 18.6, 18, 9.5, 3.4, 9.5), P_(cyl, "#f4f1ea", x, 16.7, 18, 9.5, 0.4, 9.5),
        P_(box, "#3d4047", x - 5.2, 3.7, 18, 2.6, 0.5, 2.6), P_(box, "#3d4047", x - 6.4, 5.6, 18, 0.4, 3.4, 2.6), P_(box, iron, x - 5.2, 1.7, 18, 0.5, 3.4, 0.5),
        P_(box, "#3d4047", x + 5.2, 3.7, 18, 2.6, 0.5, 2.6), P_(box, "#3d4047", x + 6.4, 5.6, 18, 0.4, 3.4, 2.6), P_(box, iron, x + 5.2, 1.7, 18, 0.5, 3.4, 0.5)])],
    };
    const geos = {}; for (const k in sets) geos[k] = mergeParts(sets[k]);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.72, metalness: 0.08 });
    // bus-shelter advert: a light box on the end wall, lit at night like the windows
    const adTex = canvasTex(64, 96, (g) => { const gr = g.createLinearGradient(0, 0, 0, 96); gr.addColorStop(0, "#ff5fa8"); gr.addColorStop(1, "#3b6cff"); g.fillStyle = gr; g.fillRect(0, 0, 64, 96); g.fillStyle = "rgba(255,255,255,0.9)"; g.font = "bold 15px Bahnschrift, sans-serif"; g.textAlign = "center"; g.fillText("NEON", 32, 40); g.fillText("BAY", 32, 60); g.strokeStyle = "rgba(255,255,255,0.8)"; g.lineWidth = 2; g.strokeRect(5, 5, 54, 86); });
    const adMat = new THREE.MeshStandardMaterial({ map: adTex, emissiveMap: adTex, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.4 }); windowMats.push(adMat);
    const adGeo = new THREE.BoxGeometry(0.6, 10, 7.5);
    const d = new THREE.Object3D(), col = new THREE.Color();
    for (const [gr, list] of byChunk(W.props)) {
      for (const k in geos) {
        const items = list.filter((q) => q.type === k); if (!items.length) continue;
        const im = new THREE.InstancedMesh(geos[k], mat, items.length), ad = k === "stop" ? new THREE.InstancedMesh(adGeo, adMat, items.length) : null;
        items.forEach((q, i) => {
          d.position.set(q.x, 0, q.y); d.rotation.set(0, Math.PI / 2 - q.a, 0); d.scale.set(1, 1, 1); d.updateMatrix(); im.setMatrixAt(i, d.matrix);
          col.setScalar(0.86 + q.hue * 0.14); im.setColorAt(i, col); // a little wear / sun-fade from one cluster to the next
          if (ad) { const ox = -12.6, oz = 18.5, c = Math.sin(q.a), sn = Math.cos(q.a); d.position.set(q.x + ox * c + oz * sn, 8.4, q.y - ox * sn + oz * c); d.updateMatrix(); ad.setMatrixAt(i, d.matrix); }
        });
        im.castShadow = im.receiveShadow = true; gr.add(im); if (ad) gr.add(ad);
        propCount += items.length;
      }
    }
  }

  // ---------- kerbs: a raised concrete edge wherever the pavement meets the road ----------
  // A 14 cm lip with its own shadow line turns the painted sidewalk into a real kerb. Straight runs along a road are
  // joined into one long stone, and each chunk draws all its kerbs in one instanced call.
  function buildCurbs() {
    const N = W.N, tAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= N || ty >= N ? -1 : W.tiles[ty * N + tx]), runs = [];
    const isWalk = (t) => t === TT.WALK || t === TT.PLAZA;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const horiz = dy !== 0; // the kerb runs along x when the road is above / below
      for (let a = 0; a < N; a++) {
        let start = -1;
        for (let b = 0; b <= N; b++) {
          const tx = horiz ? b : a, ty = horiz ? a : b, ok = b < N && isWalk(tAt(tx, ty)) && tAt(tx + dx, ty + dy) === TT.ROAD;
          if (ok && start < 0) start = b;
          if ((!ok || b - start >= 6) && start >= 0) { runs.push({ horiz, a, b0: start, b1: b, dx, dy }); start = ok ? b : -1; }
        }
      }
    }
    const geo = new THREE.BoxGeometry(1, 1, 1), mat = HM().mat("#b9b6ae", { roughness: 0.9 }), d = new THREE.Object3D(), K = 3, Hk = 1.4;
    const list = runs.map((r) => { const len = (r.b1 - r.b0) * T, mid = (r.b0 + r.b1) / 2 * T;
      const edge = r.horiz ? r.a * T + (r.dy > 0 ? T - K / 2 : K / 2) : r.a * T + (r.dx > 0 ? T - K / 2 : K / 2);
      return r.horiz ? { x: mid, y: edge, sx: len, sz: K } : { x: edge, y: mid, sx: K, sz: len }; });
    for (const [gr, l] of byChunk(list)) {
      const im = new THREE.InstancedMesh(geo, mat, l.length);
      l.forEach((k, i) => { d.position.set(k.x, Hk / 2, k.y); d.scale.set(k.sx, Hk, k.sz); d.updateMatrix(); im.setMatrixAt(i, d.matrix); });
      im.receiveShadow = true; gr.add(im);
    }
    R.curbCount = list.length;
  }
  // ---------- props: ramps, tokens, hay ----------
  const tokenMeshes = [];
  function buildProps() {
    const stripe = canvasTex(128, 64, (g) => { g.fillStyle = "#ffd60a"; g.fillRect(0, 0, 128, 64); g.fillStyle = "#111"; for (let x = -64; x < 128; x += 32) { g.beginPath(); g.moveTo(x, 64); g.lineTo(x + 16, 64); g.lineTo(x + 48, 0); g.lineTo(x + 32, 0); g.fill(); } });
    stripe.repeat.set(2, 1);
    const rm = new THREE.MeshStandardMaterial({ map: stripe, roughness: 0.6 });
    for (const r of W.ramps) {
      const sh = new THREE.Shape(); sh.moveTo(-r.w / 2, 0); sh.lineTo(r.w / 2, 0); sh.lineTo(r.w / 2, 16); sh.lineTo(-r.w / 2, 0);
      const geo = new THREE.ExtrudeGeometry(sh, { depth: r.h, bevelEnabled: false }); geo.translate(0, 0, -r.h / 2);
      const m = new THREE.Mesh(geo, rm); m.position.set(r.x, 0, r.y); m.rotation.y = -r.a; m.castShadow = m.receiveShadow = true; cg(r.x, r.y).add(m);
    }
    const tm = new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x22d3ee, emissiveIntensity: 1.4, metalness: 0.8, roughness: 0.25, map: textTex("N", "#083344", 128, 128, "bold 100px Bahnschrift", "#7ff0ff") });
    const tg = new THREE.CylinderGeometry(9, 9, 2.4, 24); tg.rotateX(Math.PI / 2);
    for (const t of W.tokens) {
      const m = new THREE.Mesh(tg, tm); m.position.set(t.x, 14, t.y);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTex, color: 0x22d3ee, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.45 }));
      glow.scale.set(30, 30, 1); m.add(glow); scene.add(m); tokenMeshes.push([t, m]);
    }
    const hayM = new THREE.MeshStandardMaterial({ color: 0xe9c46a, roughness: 1, flatShading: true }), cartM = HM().mat("#7a4e2d");
    for (const h of W.hay) {
      const cart = new THREE.Mesh(new THREE.BoxGeometry(46, 8, 34), cartM); cart.position.set(h.x, 7, h.y); cart.castShadow = true; cg(h.x, h.y).add(cart);
      const hay = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), hayM); hay.scale.set(23, 12, 17); hay.position.set(h.x, 13, h.y); hay.castShadow = true; cg(h.x, h.y).add(hay);
      for (const sx of [-16, 16]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 2, 10), HM().mat("#3b2a1a")); w.rotation.x = Math.PI / 2; w.position.set(h.x + sx, 5, h.y + 18); cg(h.x, h.y).add(w); }
    }
  }

  // ---------- particles ----------
  const MAXP = 1600;
  let pSmoke, pSpark;
  function makePoints(blending) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(MAXP * 3), 3));
    geo.setAttribute("size", new THREE.BufferAttribute(new Float32Array(MAXP), 1));
    geo.setAttribute("alpha", new THREE.BufferAttribute(new Float32Array(MAXP), 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending, uniforms: { scale: { value: 800 } },
      vertexShader: "attribute float size; attribute float alpha; attribute vec3 color; varying float vA; varying vec3 vC; uniform float scale; void main(){ vA = alpha; vC = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }",
      fragmentShader: "varying float vA; varying vec3 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d); if (r > 0.5) discard; gl_FragColor = vec4(vC, vA * smoothstep(0.5, 0.1, r)); }",
    });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; scene.add(pts); return pts;
  }
  const textSprites = new Map(), textLive = new Set();
  function buildFx() { pSmoke = makePoints(THREE.NormalBlending); pSpark = makePoints(THREE.AdditiveBlending); }
  G.spawnFx = function (kind, x, y, o = {}) {
    if (G.fx.length > 1400) G.fx.shift();
    const p = Object.assign({ kind, x, y, vx: rand(-20, 20), vy: rand(-20, 20), life: 1, max: 1, size: 6, color: "#999" }, o);
    if (p.z === undefined) p.z = kind === "smoke" ? 4 : kind === "text" ? (P.car ? 30 : P.z + 30) : 6;
    if (p.vz === undefined) p.vz = kind === "smoke" ? rand(8, 22) : kind === "spark" ? rand(40, 220) : kind === "text" ? 30 : 0;
    G.fx.push(p);
  };
  G.floatText = (x, y, text, color = "#19f5a0") => G.spawnFx("text", x, y, { vx: 0, vy: 0, life: 1.6, max: 1.6, text, color });
  R.updateFx = function (dt) {
    for (const p of G.fx) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.kind === "smoke") { p.size += dt * 16; p.vx *= 0.97; p.vy *= 0.97; p.vz *= 0.99; }
      if (p.kind === "spark") { p.vx *= 0.93; p.vy *= 0.93; p.vz -= 420 * dt; if (p.z < 0.5) { p.z = 0.5; p.vz *= -0.35; } }
      if (p.kind === "fw") { const f = Math.pow(0.35, dt); p.vx *= f; p.vy *= f; p.vz = p.vz * f - 55 * dt; }
    }
    let n = 0; const fx = G.fx; for (let i = 0; i < fx.length; i++) if (fx[i].life > 0) fx[n++] = fx[i]; // compact in place
    fx.length = n;
  };
  const tmpC = new THREE.Color();
  function drawFx() {
    const smokeLit = 1 - lastN01 * 0.72;
    const fill = (pts, smoke) => {
      const g = pts.geometry, pos = g.attributes.position.array, col = g.attributes.color.array, size = g.attributes.size.array, al = g.attributes.alpha.array;
      let n = 0;
      for (const p of G.fx) {
        if (smoke ? p.kind !== "smoke" : p.kind !== "spark" && p.kind !== "fw") continue;
        if (n >= MAXP) break;
        const a = clamp(p.life / p.max, 0, 1);
        pos[n * 3] = p.x; pos[n * 3 + 1] = p.z; pos[n * 3 + 2] = p.y;
        if (p._cs !== p.color) { tmpC.set(p.color); p._cs = p.color; p._r = tmpC.r; p._g = tmpC.g; p._b = tmpC.b; } // parse the colour string once
        const lit = smoke && !(p._r > 0.9 && p._b < 0.3) ? smokeLit : 1; // smoke, dust and spray are lit by the scene; flames and sparks glow
        col[n * 3] = p._r * lit; col[n * 3 + 1] = p._g * lit; col[n * 3 + 2] = p._b * lit;
        size[n] = smoke ? p.size * 2.2 : p.size * 1.6 * (0.4 + a); al[n] = smoke ? a * 0.5 : a;
        n++;
      }
      g.setDrawRange(0, n);
      if (n || pts.userData.n) { g.attributes.position.needsUpdate = g.attributes.color.needsUpdate = g.attributes.size.needsUpdate = g.attributes.alpha.needsUpdate = true; }
      pts.userData.n = n; pts.visible = n > 0;
    };
    fill(pSmoke, true); fill(pSpark, false);
    pSmoke.material.uniforms.scale.value = pSpark.material.uniforms.scale.value = Hd / (2 * Math.tan((camera.fov * Math.PI) / 360));
    // floating text sprites
    const live = textLive; live.clear();
    for (const p of G.fx) if (p.kind === "text") {
      live.add(p); let s = textSprites.get(p);
      if (!s) { s = new THREE.Sprite(new THREE.SpriteMaterial({ map: textTex(p.text, p.color, 512, 96, "bold 60px Bahnschrift, sans-serif", null), transparent: true, depthTest: false })); s.scale.set(64, 12, 1); s.renderOrder = 10; scene.add(s); textSprites.set(p, s); }
      s.position.set(p.x, p.z, p.y); s.material.opacity = clamp(p.life / p.max * 2, 0, 1);
    }
    for (const [p, s] of textSprites) if (!live.has(p)) { scene.remove(s); s.material.map.dispose(); s.material.dispose(); textSprites.delete(p); }
  }

  // ---------- rain ----------
  let rain; const RAIN_N = 1800;
  // Rain: thin streaks that fade from the drop to its tail (motion blur rather than solid sticks), lit like the scene
  // (bright on a grey day, faint at night except near lights), plus spray thrown up by tyres on a wet road.
  function buildRain() {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(RAIN_N * 6), 3));
    const col = new Float32Array(RAIN_N * 8); for (let i = 0; i < RAIN_N; i++) col.set([1, 1, 1, 1, 1, 1, 1, 0], i * 8); // lower end solid, upper end clear
    g.setAttribute("color", new THREE.BufferAttribute(col, 4));
    rain = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xbfd2ff, vertexColors: true, transparent: true, opacity: 0, depthWrite: false })); rain.frustumCulled = false; scene.add(rain);
    rain.userData.drops = Array.from({ length: RAIN_N }, () => [rand(-600, 600), rand(0, 500), rand(-600, 600), rand(0.8, 1.2)]);
  }
  const RAIN_DAY = new THREE.Color(0xc4d2ea), RAIN_NIGHT = new THREE.Color(0x4a5670);
  function drawRain(dt) {
    const r = G.weather.rain; rain.visible = r > 0.02; if (!rain.visible) return;
    rain.material.opacity = 0.5 * r; rain.material.color.copy(RAIN_DAY).lerp(RAIN_NIGHT, lastN01);
    const pos = rain.geometry.attributes.position.array, c = cam3.tgt, n = Math.floor(RAIN_N * r);
    rain.userData.drops.forEach((d, i) => {
      d[1] -= 760 * d[3] * dt; if (d[1] < 0) { d[1] += 500; d[0] = rand(-600, 600); d[2] = rand(-600, 600); }
      const x = c.x + d[0], y = d[1], z = c.z + d[2], on = i < n;
      pos[i * 6] = x; pos[i * 6 + 1] = on ? y : -999; pos[i * 6 + 2] = z; pos[i * 6 + 3] = x + 2.2; pos[i * 6 + 4] = on ? y + 13 * d[3] : -999; pos[i * 6 + 5] = z + 1.5;
    });
    rain.geometry.attributes.position.needsUpdate = true;
    // tyre spray: a fine mist behind each wheel of fast cars near the camera (paved ground only, not boats or aircraft)
    const wet = r;
    if (wet > 0.25) for (const k of G.cars) {
      if (k.wrecked || k.s.air || k.s.boat || k.speed < 160 || Math.abs(k.x - c.x) > 700 || Math.abs(k.y - c.z) > 700 || Math.random() > wet * 0.9) continue;
      const ca = Math.cos(k.a), sa = Math.sin(k.a), back = k.s.w * 0.42, side = k.s.h * 0.4, sp = Math.min(1, k.speed / 420);
      for (const sd of [-1, 1]) G.spawnFx("smoke", k.x - ca * back - sa * side * sd, k.y - sa * back + ca * side * sd, { z: 2, vx: -ca * k.speed * 0.25 + rand(-12, 12), vy: -sa * k.speed * 0.25 + rand(-12, 12), vz: rand(6, 16), size: 4 + sp * 5, life: 0.45, max: 0.45, color: "#d5dde8" });
    }
  }

  // ---------- dynamic objects (cars, people, heli, markers, ropes) ----------
  let playerSpot, heliSpot, sirenLights = [], heliMesh, rope, webMeshes = [], shockMeshes = [], markerPool = [], tagPool = [], chargeRing;
  function buildDynamic() {
    playerSpot = new THREE.SpotLight(0xfff2d6, 0, 700, 0.5, 0.5, 1); scene.add(playerSpot, playerSpot.target);
    heliSpot = new THREE.SpotLight(0xe8f0ff, 0, 900, 0.22, 0.4, 1); scene.add(heliSpot, heliSpot.target);
    for (let i = 0; i < 2; i++) { const l = new THREE.PointLight(0xff2040, 0, 320, 1); scene.add(l); sirenLights.push(l); }
    rope = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xeafffd }));
    rope.frustumCulled = false; rope.visible = false; scene.add(rope);
    chargeRing = new THREE.Mesh(new THREE.RingGeometry(10, 14, 32), new THREE.MeshBasicMaterial({ color: 0xffd24a, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false }));
    chargeRing.rotation.x = -Math.PI / 2; chargeRing.visible = false; scene.add(chargeRing);
    // helicopter
    const h = (heliMesh = new THREE.Group()), body = HM().mat("#1b263b", { metalness: 0.5, roughness: 0.4 });
    const hull = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), body); hull.scale.set(26, 13, 13); h.add(hull);
    const glass = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 10), HM().mat("#7fb7ff", { metalness: 0.8, roughness: 0.1 })); glass.scale.set(11, 9, 10); glass.position.set(14, 2, 0); h.add(glass);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(44, 4, 4), body); tail.position.set(-40, 3, 0); h.add(tail);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(6, 13.5, 13.5), HM().mat("#e9ecef")); h.add(stripe);
    for (const z of [-9, 9]) { const sk = new THREE.Mesh(new THREE.BoxGeometry(40, 1.5, 1.5), HM().mat("#111")); sk.position.set(0, -15, z); h.add(sk); }
    h.userData.rotor = new THREE.Group(); h.userData.rotor.position.y = 15; h.add(h.userData.rotor);
    for (let k = 0; k < 4; k++) { const b = new THREE.Mesh(new THREE.BoxGeometry(56, 0.6, 3.5), HM().mat("#333")); b.position.x = 28; const p = new THREE.Group(); p.rotation.y = (k * Math.PI) / 2; p.add(b); h.userData.rotor.add(p); }
    h.userData.trotor = new THREE.Mesh(new THREE.BoxGeometry(1, 16, 2), HM().mat("#333")); h.userData.trotor.position.set(-62, 4, 3); h.add(h.userData.trotor);
    h.userData.beacon = new THREE.Mesh(new THREE.SphereGeometry(2, 8, 6), new THREE.MeshBasicMaterial({ color: 0xff2040 })); h.userData.beacon.position.set(-60, 8, 0); h.add(h.userData.beacon);
    h.userData.cone = new THREE.Mesh(new THREE.ConeGeometry(70, 260, 24, 1, true), new THREE.MeshBasicMaterial({ color: 0xdfe9ff, transparent: true, opacity: 0.08, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    scene.add(h.userData.cone); h.userData.cone.visible = false;
    h.traverse((m) => m.isMesh && (m.castShadow = true)); h.visible = false; scene.add(h);
  }
  // ---------- realism: reflections, clouds, wet roads ----------
  // A tiny "reflection world" (the same sky + sun + a band of city neon) is turned into an environment map every
  // couple of seconds. Car paint, glass, chrome, the sea and rain-soaked roads reflect it.
  let pmrem, envRT, envScene, envGlow, envSun, envT = 0, clouds, cloudTex, wet = 0;
  const envMats = new Set();
  const withEnv = (m, k = 1) => { m.envMapIntensity = k; if (envRT) m.envMap = envRT.texture; envMats.add(m); return m; };
  // Image-based lighting: every other standard material is lit by the same sky map (scene.environment) at a low
  // level, so shaded walls pick up sky colour and anything smooth gets a soft highlight. Phones skip it.
  // At night the map is mostly neon and lamp glow, which is far too warm and bright to light whole streets with, so the
  // level drops after dark and the lamps, headlights and windows do the work.
  const AMBIENT_ENV = (G.AMBIENT_ENV = 0.42), ambMats = new Set();
  let ambNow = AMBIENT_ENV;
  function ambientEnv(root) {
    root.traverse((o) => { const mm = o.material; if (!mm) return; for (const m of Array.isArray(mm) ? mm : [mm]) {
      // see-through, two-sided things (beams, rings, signs): three.js would draw each twice and re-check its shader
      // on both passes, every frame. One pass looks the same for these and is far cheaper.
      if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) m.forceSinglePass = true;
      if (ibl && m.isMeshStandardMaterial && !envMats.has(m) && !ambMats.has(m)) { ambMats.add(m); m.envMapIntensity = ambNow; }
    } });
  }
  function ambientLevel(n01) {
    const lvl = AMBIENT_ENV * (1 - n01 * 0.62);
    if (Math.abs(lvl - ambNow) < 0.008) return;
    ambNow = lvl; for (const m of ambMats) m.envMapIntensity = lvl;
  }
  function buildEnv() {
    pmrem = new THREE.PMREMGenerator(renderer);
    envScene = new THREE.Scene();
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(40, 32, 16), skyMat));
    const glowTex = canvasTex(1024, 64, (g) => {
      for (let i = 0; i < 260; i++) { g.fillStyle = pick(["#ff3df2", "#22d3ee", "#ffd60a", "#c77dff", "#ff7b00", "#fff4d6", "#fff4d6", "#9fd8ff"]); g.globalAlpha = 0.35 + Math.random() * 0.65; const w = 2 + Math.random() * 14, h = 6 + Math.random() * 50; g.fillRect(Math.random() * 1024, 64 - h, w, h); }
    });
    envGlow = new THREE.Mesh(new THREE.CylinderGeometry(36, 36, 9, 48, 1, true), new THREE.MeshBasicMaterial({ map: glowTex, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false }));
    envGlow.position.y = 2; envScene.add(envGlow);
    envSun = new THREE.Mesh(new THREE.SphereGeometry(2.4, 12, 8), new THREE.MeshBasicMaterial({ color: 0xffffff })); envScene.add(envSun);
    const gnd = new THREE.Mesh(new THREE.CircleGeometry(39, 24), new THREE.MeshBasicMaterial({ color: 0x26282d })); gnd.rotation.x = -Math.PI / 2; gnd.position.y = -1.5; envScene.add(gnd);
    withEnv(groundMat, ibl ? ambNow : 0.12); withEnv(seaMat, 1.2);
    refreshEnv();
  }
  function useEnv(rt) {
    const old = envRT; envRT = rt;
    for (const m of envMats) { const had = !!m.envMap; m.envMap = envRT.texture; if (!had) m.needsUpdate = true; }
    if (ibl) scene.environment = envRT.texture;
    if (old) old.dispose();
    envRefreshes++;
  }
  function refreshEnv() { useEnv(pmrem.fromScene(envScene, 0.015, 0.1, 100)); } // at start: all at once
  // Later refreshes are spread out: a small (64 px) sky cube is drawn one face per frame, then blurred into the
  // lighting map. Doing it all in one frame (a 256 px cube and ~45 passes) stalled the game for 50-100 ms each time
  // the light changed, about every 40 s of play. The lighting map is soft anyway, so the smaller cube looks the same.
  let envCube = null, envCam = null, envFace = -1;
  function stepEnv() {
    if (envFace < 0) return;
    if (!envCube) { envCube = new THREE.WebGLCubeRenderTarget(64, { type: THREE.HalfFloatType }); envCam = new THREE.CubeCamera(0.1, 100, envCube); envScene.add(envCam); }
    const prevRT = renderer.getRenderTarget(), prevTM = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
    try {
      if (envFace < 6) {
        if (envFace === 0) { envCam.coordinateSystem = renderer.coordinateSystem || THREE.WebGLCoordinateSystem; envCam.updateCoordinateSystem(); envCam.updateMatrixWorld(true); }
        renderer.setRenderTarget(envCube, envFace); renderer.render(envScene, envCam.children[envFace]); envFace++;
      } else { envFace = -1; useEnv(pmrem.fromCubemap(envCube.texture)); }
    } finally { renderer.setRenderTarget(prevRT); renderer.toneMapping = prevTM; }
  }
  let envRefreshes = 0, envKey = "";
  R.envRefreshes = () => envRefreshes;
  function updateEnv(dt, n01, sunDir, sunCol, dusk) {
    stepEnv();
    envGlow.material.opacity = Math.min(1, n01 * 1.1);
    envSun.visible = sunDir.y > -0.05; envSun.position.copy(sunDir).multiplyScalar(30); envSun.material.color.copy(sunCol).multiplyScalar(1.5 + dusk);
    ambientLevel(n01);
    envT -= dt; if (envT > 0) return;
    envT = 2;
    ambientEnv(scene); // anything built since the last sweep (other modules add their own models) joins the sky lighting
    // re-render the reflection map only when the sky really changed (time of day moved on, or the weather did)
    // (each refresh stalls a frame for 30-100 ms, so only a visible change counts: ~40 game minutes, or a clear shift in light / rain)
    const key = Math.round(G.state.hour * 1.5) + "|" + Math.round(G.weather.rain * 4) + "|" + Math.round(n01 * 6);
    if (key !== envKey) { envKey = key; if (envFace < 0) envFace = 0; } // drawn over the next 7 frames (stepEnv)
  }
  function buildClouds() {
    cloudTex = canvasTex(512, 512, (g) => {
      g.clearRect(0, 0, 512, 512);
      for (let i = 0; i < 140; i++) {
        const x = Math.random() * 512, y = Math.random() * 512, r = 18 + Math.random() * 70;
        for (const [ox, oy] of [[0, 0], [512, 0], [-512, 0], [0, 512], [0, -512]]) { // tileable
          const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r); gr.addColorStop(0, "rgba(255,255,255,0.38)"); gr.addColorStop(1, "rgba(255,255,255,0)");
          g.fillStyle = gr; g.beginPath(); g.arc(x + ox, y + oy, r, 0, TAU); g.fill();
        }
      }
    });
    cloudTex.repeat.set(6, 6);
    clouds = new THREE.Mesh(new THREE.PlaneGeometry(24000, 24000), new THREE.MeshBasicMaterial({ map: cloudTex, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
    clouds.rotation.x = Math.PI / 2; clouds.position.y = 1600; clouds.renderOrder = -5; scene.add(clouds);
  }
  function updateWeatherLook(dt, n01, hor, dayK) {
    const rain = G.weather.rain;
    wet = rain > wet ? Math.min(rain, wet + dt * 0.25) : Math.max(rain, wet - dt * 0.012); // roads soak fast, dry slowly
    wetU.value = wet;
    // damp tarmac is darker and has a soft sheen; the puddles (see groundMaterial) are the real mirrors
    groundMat.roughness = lerp(0.92, 0.45, wet); groundMat.envMapIntensity = lerp(ibl ? ambNow : 0.12, 0.85, wet);
    groundMat.color.setScalar(lerp(1, 0.66, wet));
    const t = cam3.tgt; clouds.position.x = t.x; clouds.position.z = t.z;
    cloudTex.offset.x = (G.time * 0.0016 + t.x / 24000 * 6) % 1; cloudTex.offset.y = (G.time * 0.0007 - t.z / 24000 * 6) % 1;
    clouds.material.opacity = lerp(0.5, 0.95, rain) * (1 - n01 * 0.45);
    clouds.material.color.copy(hor).lerp(K_.white, dayK * (1 - rain) * 0.75).multiplyScalar(lerp(1, 0.55, rain));
  }
  R.wetness = () => wet;

  // ----- cars -----
  const carMeshes = new Map();
  const BODY = { compact: [7.5, 6], sedan: [7.5, 6], taxi: [7.5, 6], police: [7.5, 6.2], van: [15, 0], muscle: [7.5, 5.5], sports: [6, 5.1], super: [5.5, 4.9], hatch: [7.4, 6.4], suv: [10, 7.2], pickup: [9.6, 6.8] };
  // cabin shape per body style: [cabin length (fraction of the car), cabin centre, windscreen rake, rear-window slope]
  const CAB = { sports: [0.4, -0.05, 0.42, 0.3], super: [0.4, -0.05, 0.42, 0.3], hatch: [0.57, -0.13, 0.32, 0.05], suv: [0.62, -0.1, 0.24, 0.05], pickup: [0.33, 0.1, 0.28, 0.05], muscle: [0.44, -0.1, 0.32, 0.22] };
  const cabOf = (t) => CAB[t] || [0.48, -0.08, 0.3, 0.16];
  // alloy wheel face (tyre sidewall + 5-spoke rim), drawn once and shared
  const rimTex = canvasTex(128, 128, (g) => {
    g.fillStyle = "#131313"; g.fillRect(0, 0, 128, 128); // the corners are the tyre tread (see wheelGeo)
    g.fillStyle = "#151515"; g.beginPath(); g.arc(64, 64, 64, 0, TAU); g.fill();
    g.fillStyle = "#2a2a2a"; g.beginPath(); g.arc(64, 64, 60, 0, TAU); g.fill();
    g.fillStyle = "#c9cdd3"; g.beginPath(); g.arc(64, 64, 44, 0, TAU); g.fill();
    g.fillStyle = "#1c1d20"; g.beginPath(); g.arc(64, 64, 38, 0, TAU); g.fill();
    g.fillStyle = "#d9dde3"; for (let k = 0; k < 5; k++) { g.save(); g.translate(64, 64); g.rotate((k / 5) * TAU); g.beginPath(); g.moveTo(-6, 0); g.lineTo(6, 0); g.lineTo(4, 40); g.lineTo(-4, 40); g.fill(); g.restore(); }
    g.fillStyle = "#e8ebef"; g.beginPath(); g.arc(64, 64, 11, 0, TAU); g.fill(); g.fillStyle = "#8a9099"; for (let k = 0; k < 5; k++) { const a = (k / 5) * TAU + 0.6; g.beginPath(); g.arc(64 + Math.cos(a) * 6, 64 + Math.sin(a) * 6, 1.6, 0, TAU); g.fill(); }
  });
  const spokeTex = canvasTex(128, 128, (g) => { // bicycle wheel: thin rim + 24 spokes, transparent between
    g.clearRect(0, 0, 128, 128); g.strokeStyle = "#cfd3da"; g.lineWidth = 1.2; for (let k = 0; k < 24; k++) { const a = (k / 24) * TAU; g.beginPath(); g.moveTo(64 + Math.cos(a) * 6, 64 + Math.sin(a) * 6); g.lineTo(64 + Math.cos(a + 0.3) * 60, 64 + Math.sin(a + 0.3) * 60); g.stroke(); }
    g.lineWidth = 5; g.strokeStyle = "#b9bec6"; g.beginPath(); g.arc(64, 64, 60, 0, TAU); g.stroke(); g.fillStyle = "#9aa0a8"; g.beginPath(); g.arc(64, 64, 7, 0, TAU); g.fill();
  });
  const plateTex = canvasTex(128, 32, (g) => { g.fillStyle = "#f4f4f0"; g.fillRect(0, 0, 128, 32); g.strokeStyle = "#1d3557"; g.lineWidth = 3; g.strokeRect(2, 2, 124, 28); g.fillStyle = "#1d3557"; g.font = "bold 20px Bahnschrift, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText("BAY·7K2", 64, 17); });
  // wheel: a lathe-turned tyre (rounded sidewalls and tread shoulders) around a dished alloy face; the rim texture is
  // projected flat onto both faces, and the tread lands on its dark outer ring
  const wheelGeo = (() => {
    const prof = [[0.001, -0.5], [1.0, -0.62], [2.3, -0.88], [2.6, -1.12], [2.78, -1.26], [3.2, -1.4], [3.6, -1.32], [3.8, -1.02], [3.87, -0.4],
      [3.87, 0.4], [3.8, 1.02], [3.6, 1.32], [3.2, 1.4], [2.78, 1.26], [2.6, 1.12], [2.3, 0.88], [1.0, 0.62], [0.001, 0.5]].map(([r, y]) => new THREE.Vector2(r, y));
    const g = new THREE.LatheGeometry(prof, 28), p = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) uv.setXY(i, 0.5 + p.getX(i) / 7.6, 0.5 + p.getZ(i) / 7.6);
    g.rotateX(Math.PI / 2); return g;
  })();
  const ukPlateF = [], ukPlateR = []; let ukPlateN = 0;
  let rimMat, spokeMat, plateMat, carGlassClear, interiorMat, headlinerMat;
  const BODY_CH = (t) => (BODY[t] || [7.5, 6])[1];
  // shared "H" pad material: the police roof and the ground helipads
  let padM = null;
  function padMat() { return padM || (padM = new THREE.MeshStandardMaterial({ map: textTex("H", "#ffd60a", 128, 128, "bold 90px Bahnschrift", "rgba(40,40,40,1)"), roughness: 0.8 })); }
  // A car is ~40 small parts. Everything that never moves on its own is merged into one mesh per material, and the
  // merged shapes are cached per car type, so a street full of traffic costs a fraction of the draw calls.
  const carBake = {};
  function bakeVehicle(key, tilt, skip, roles) {
    const { byMat, gone } = collectParts(tilt, skip);
    for (const m of gone) if (!m.children.length) m.parent.remove(m);
    let list = carBake[key];
    if (!list) {
      list = carBake[key] = [];
      for (const e of byMat.values()) {
        let role = null; for (const k in roles) if (roles[k] === e.mat) role = k;
        list.push({ geo: mergeParts(e.parts), role, mat: role ? null : e.mat, cast: e.cast && (role === "paint" || e.parts.length > 3), order: e.order });
      }
    }
    const made = [];
    for (const q of list) {
      const mat = q.role ? roles[q.role] : q.mat; if (!mat) continue;
      const m = new THREE.Mesh(q.geo, mat); m.castShadow = q.cast; m.renderOrder = q.order; tilt.add(m); made.push(m);
    }
    return made;
  }
  R.carBakeKeys = () => Object.keys(carBake);
  // shared box / plane shapes by size (cars are built and scrapped all the time; these are never thrown away)
  const geoCache = new Map();
  const BX = (w, h, d) => { const k = "b" + w + "," + h + "," + d; let g = geoCache.get(k); if (!g) geoCache.set(k, (g = new THREE.BoxGeometry(w, h, d))); return g; };
  const PL = (w, h) => { const k = "p" + w + "," + h; let g = geoCache.get(k); if (!g) geoCache.set(k, (g = new THREE.PlaneGeometry(w, h))); return g; };
  function buildCar(c) {
    if (c.s.bike) return buildBike(c);
    if (c.s.air) return buildHeliCar(c);
    if (c.s.boat) return buildBoat(c);
    const s = c.s, L = s.w, Wd = s.h, ty = s.body || c.type, [bh, ch] = BODY[ty] || [7.5, 6]; // ty: body shape (emergency vehicles reuse van / pickup)
    const root = new THREE.Group(), tilt = new THREE.Group(); root.add(tilt);
    const shell = carGeo(ty, L, Wd, bh, ch), S = shell.S, sporty = S.sporty;
    // shut lines from the body's own pillars: front door from the A-pillar base back to the B-pillar (two-door cars: one long door),
    // rear door back to the C-pillar, hood seam just ahead of the windscreen, boot seam behind the rear window (not on hatches)
    const gz = shell.gz, twoDoor = sporty || ty === "muscle" || ty === "compact";
    const panel = S.van ? null : { door: new THREE.Vector4(gz[3] - 0.6, twoDoor ? gz[0] + 1.2 : gz[4], twoDoor ? 1e4 : gz[0] + 1.2, S.top - 0.5), lid: new THREE.Vector3(gz[3] + 1.6, ty === "hatch" || ty === "suv" || ty === "pickup" ? 1e4 : gz[0] - 1.4, S.y0 + 2.2) };
    const paint = crushable(withEnv(new THREE.MeshPhysicalMaterial({ color: c.color, metalness: 0.5, roughness: 0.34, clearcoat: 1, clearcoatRoughness: 0.05 }), 0.6), L, Wd, panel);
    const glass = carGlass, fG = new THREE.Group(), rG = new THREE.Group(), front = { push(m) { fG.add(m); } }, rear = { push(m) { rG.add(m); } };
    tilt.add(fG, rG);
    const add = (geo, mat, x, y, z, par = tilt) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; par.add(m); return m; };
    add(shell.body, paint, 0, 0, 0);
    const bumper = add(shell.trim, carTrim, 0, 0, 0); // dark sills, wheel wells and underside (squeezed by the crumple zones)
    if (ty === "van") add(shell.glass, glass, 0, 0, 0);
    // where the nose / tail surface is at a given height (the lower body narrows towards the top and bottom)
    const noseY = S.y0 + 0.9 + bh * (S.tall ? 0.3 : 0.26) + 0.5, lampY = S.y0 + bh * (sporty ? 0.5 : S.van ? 0.36 : 0.56);
    const onNose = (z, d = 0.35) => S.noseX(z) - d, onTail = (z, d = 0.35) => S.tailX(z) + d;
    const slope = (f, z) => Math.atan((f(z + 0.3) - f(z - 0.3)) / 0.6);
    let cabinMesh = null, cl = L * 0.5, cx = 0;
    if (ty !== "van") {
      const cb = cabOf(ty); cl = L * cb[0]; cx = L * cb[1];
      cabinMesh = add(shell.glass, glass, 0, 0, 0);
      // door mirrors (on a short arm from the door), grille, number plates
      for (const sd of [-1, 1]) { const zm = sd * (S.W2 * 0.87 + 1.5); add(mirrorGeo, paint, cx + cl / 2 - 1.6, 3 + bh + 1.3, zm).scale.set(1.1, 0.75, 1.1); add(mirrorArmGeo, carTrim, cx + cl / 2 - 1.4, 3 + bh + 0.9, sd * (S.W2 * 0.87 + 0.5)); }
      const gH = Math.max(0.8, (lampY - noseY) * 1.3);
      front.push(add(BX(0.6, gH, Wd * 0.42), HM().mat("#0d0e10", { metalness: 0.5, roughness: 0.4 }), onNose(0, 0.15), noseY + gH * 0.35, 0));
      const pk = ukPlateF.length ? ukPlateN++ % ukPlateF.length : -1;
      const fp = add(plateGeo, pk >= 0 ? ukPlateF[pk] : plateMat, onNose(0, -0.12), noseY - 0.2, 0); fp.rotation.y = Math.PI / 2; front.push(fp);
      const rp = add(plateGeo, pk >= 0 ? ukPlateR[pk] : plateMat, onTail(0, -0.12), S.y0 + bh * 0.46, 0); rp.rotation.y = -Math.PI / 2; rear.push(rp);
      // cracked-windscreen overlay, shown once the car has taken a real hit
      const crack = add(cabinMesh.geometry, crackMat, 0, 0, 0); crack.scale.set(1.004, 1.004, 1.004); crack.castShadow = false; crack.visible = false; crack.renderOrder = 2; cabinMesh.userData.crack = crack;
      if (ty === "pickup") { // open load bed behind the cab
        const bedL = L * 0.36, bx = -L / 2 + bedL / 2 + 0.8, dark = HM().mat("#202226", { roughness: 0.9 });
        add(BX(bedL, 0.6, Wd - 3), dark, bx, 3 + bh - 0.2, 0);
        for (const sd of [-1, 1]) add(BX(bedL, 3.2, 0.9), paint, bx, 3 + bh + 1.4, sd * (Wd / 2 - 1.3));
        add(BX(0.9, 3.2, Wd - 2.6), paint, -L / 2 + 1.1, 3 + bh + 1.4, 0);
      }
      if (ty === "suv") { for (const sd of [-1, 1]) add(BX(cl * 0.85, 0.7, 0.7), carChrome, cx, 3 + bh + ch + 1.1, sd * (Wd * 0.34)); } // roof rails
      if (ty === "muscle") for (const z of [-1.8, 1.8]) add(BX(L * 0.3, 0.3, 1.6), HM().mat("#f5f5f5"), L * 0.32, 3 + bh + 0.1, z);
      if (ty === "sports" || ty === "super") { add(BX(3.2, 0.45, Wd * 0.86), paint, -L / 2 + 2.6, 3 + bh + 1.4, 0); for (const z of [-Wd / 4, Wd / 4]) add(BX(1.4, 1.6, 0.5), carTrim, -L / 2 + 2.8, 3 + bh + 0.5, z); }
      if (s.taxi) add(BX(5, 2.5, 8), new THREE.MeshStandardMaterial({ color: 0xffe066, emissive: 0xffd000, emissiveIntensity: 0.6 }), cx, 3 + bh + ch + 2, 0);
    }
    // headlamp: a chrome reflector behind clear glass (mirror-like, picks up the sky), glowing when the lamps are on
    const head = withEnv(new THREE.MeshStandardMaterial({ color: 0xc9d2da, metalness: 0.92, roughness: 0.1, emissive: 0xfff4d6, emissiveIntensity: 0.4 }), 1);
    const tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.3 });
    // indicators: amber lamps at the four corners, one material per side so each side can flash on its own
    const blL = new THREE.MeshStandardMaterial({ color: 0x5a3500, emissive: 0xff9a00, emissiveIntensity: 0 }), blR = blL.clone();
    // lamps sit on the curved nose and tail, turned to follow the surface: lens-shaped headlamps, wide tail-light strips
    const tailY = S.y0 + bh * (S.van ? 0.5 : 0.6);
    for (const sd of [-1, 1]) {
      const zh = sd * (S.W2 - (sporty ? 3.6 : 3.4)), hl = add(lensGeo, head, onNose(zh, 0.7), lampY, zh); hl.scale.set(0.85, sporty ? 0.6 : 0.85, sporty ? 2.9 : 2.3); hl.rotation.y = slope(S.noseX, zh); front.push(hl);
      const zt = sd * (S.W2 - 3.4), tl = add(BX(1, sporty ? 1 : 1.5, 5.2), tail, onTail(zt, 0.25), tailY, zt); tl.rotation.y = slope(S.tailX, zt); rear.push(tl);
      const m = sd < 0 ? blL : blR, zb = sd * (S.W2 - 0.9);
      const fb = add(blinkGeo, m, onNose(zb, 0.25), lampY - 0.2, zb); fb.rotation.y = slope(S.noseX, zb); front.push(fb);
      const rb = add(blinkGeo, m, onTail(zb, 0.25), tailY, zb); rb.rotation.y = slope(S.tailX, zb); rear.push(rb);
    }
    for (const m of fG.children.concat(rG.children)) m.castShadow = false;
    const o = { root, tilt, paint, head, tail, blL, blR, bumper, front: fG, rear: rG, crack: cabinMesh && cabinMesh.userData.crack, crushK: [0, 0, 0, 0], wheels: [], steer: [], spin: 0, pvF: 0, pa: c.a, pitch: 0, roll: 0, type: ty, cabin: cabinMesh, L, Wd, bh, cl, cx };
    const wy = S.wy, wsc = wy / 3.8;
    for (const [wx, wz] of [[S.wx, S.W2 - 1.9], [S.wx, -S.W2 + 1.9], [-S.wx, S.W2 - 1.9], [-S.wx, -S.W2 + 1.9]]) {
      const holder = new THREE.Group(); holder.position.set(wx, wy, wz); root.add(holder);
      const w = add(wheelGeo, rimMat, 0, 0, 0, holder); w.scale.set(wsc, wsc, 1); w.castShadow = false; // one mesh per wheel; the body's shadow covers them
      o.wheels.push(w); if (wx > 0) o.steer.push(holder);
    }
    if (s.police) {
      const bar = new THREE.Group(); bar.position.set(-L * 0.08, 3 + bh + ch + 1.2, 0); tilt.add(bar);
      o.red = new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff2040, emissiveIntensity: 0 }); o.blue = new THREE.MeshStandardMaterial({ color: 0x000040, emissive: 0x2070ff, emissiveIntensity: 0 });
      add(BX(3, 1.6, 5), o.red, 0, 0, -3, bar); add(BX(3, 1.6, 5), o.blue, 0, 0, 3, bar);
      for (const z of [Wd / 2 + 0.05, -Wd / 2 - 0.05]) add(BX(L * 0.34, bh * 0.75, 0.2), HM().mat("#e9ecef"), -L * 0.05, 3 + bh / 2, z);
    }
    if (s.ems) { // emergency kit: light bar, livery and equipment
      const top = 3 + bh + (ty === "van" ? 0 : ch), white = HM().mat("#f4f4f2", { roughness: 0.5 }), red = HM().mat("#c1121f", { roughness: 0.5 }), steel = carChrome;
      const amber = s.ems === "tow";
      o.amber = amber;
      o.red = new THREE.MeshStandardMaterial({ color: amber ? 0x402800 : 0x400000, emissive: amber ? 0xffa000 : 0xff2030, emissiveIntensity: 0 });
      o.blue = new THREE.MeshStandardMaterial({ color: amber ? 0x402800 : 0x303030, emissive: amber ? 0xffa000 : 0xffffff, emissiveIntensity: 0 });
      const bar = new THREE.Group(); bar.position.set(ty === "van" ? L * 0.36 : cx, top + 1, 0); tilt.add(bar);
      add(BX(3, 1.8, 6), o.red, 0, 0, -3.4, bar); add(BX(3, 1.8, 6), o.blue, 0, 0, 3.4, bar);
      if (s.ems === "med") { // red band, red crosses on the sides and roof, rear corner lights
        for (const z of [Wd / 2 + 0.06, -Wd / 2 - 0.06]) { add(BX(L * 0.98, 1.6, 0.2), red, 0, 3 + bh * 0.45, z); for (const [w, h] of [[7, 2.2], [2.2, 7]]) add(BX(w, h, 0.25), red, -L * 0.12, 3 + bh * 0.72, z); }
        for (const [w, d] of [[10, 3], [3, 10]]) add(BX(w, 0.4, d), red, -L * 0.15, top + 0.3, 0);
        for (const z of [Wd / 2 - 1.5, -Wd / 2 + 1.5]) add(BX(1.2, 1.6, 1.6), o.red, -L / 2 - 0.2, top - 1.5, z);
      } else if (s.ems === "fire") { // ladder on the roof, hose reels, white band
        for (const z of [-Wd * 0.22, Wd * 0.22]) add(BX(L * 0.72, 0.9, 0.9), steel, -L * 0.06, top + 3.2, z);
        for (let k = 0; k < 11; k++) add(BX(0.6, 0.6, Wd * 0.44), steel, -L * 0.4 + k * L * 0.066, top + 3.2, 0);
        for (const x of [-L * 0.3, L * 0.18]) add(BX(1.5, 2.6, 1.5), steel, x, top + 1.6, 0);
        for (const z of [Wd / 2 + 0.06, -Wd / 2 - 0.06]) { add(BX(L * 0.98, 1.2, 0.2), white, 0, 3 + bh * 0.3, z); const reel = add(new THREE.CylinderGeometry(3.2, 3.2, 1.4, 14), HM().mat("#d9d9d9", { metalness: 0.4 }), -L * 0.18, 3 + bh * 0.62, z * 1.02); reel.rotation.x = Math.PI / 2; }
      } else { // tow: boom + hook at the back of the bed
        const boom = add(BX(14, 1.8, 2), HM().mat("#2b2d31", { metalness: 0.6, roughness: 0.4 }), -L / 2 + 4, 3 + bh + 6, 0); boom.rotation.z = 0.55;
        add(new THREE.CylinderGeometry(0.3, 0.3, 6, 6), steel, -L / 2 - 1.5, 3 + bh + 4, 0);
        add(new THREE.TorusGeometry(1, 0.3, 6, 10, Math.PI * 1.4), steel, -L / 2 - 1.5, 3 + bh + 0.6, 0);
        for (const z of [Wd / 2 + 0.06, -Wd / 2 - 0.06]) for (let k = 0; k < 4; k++) add(BX(2.6, 1.2, 0.2), k % 2 ? white : HM().mat("#111"), -L * 0.15 + k * 2.6, 3 + bh * 0.4, z);
      }
    }
    if (ty === "super") { const glow = new THREE.Mesh(new THREE.PlaneGeometry(L * 1.4, Wd * 1.8), new THREE.MeshBasicMaterial({ map: radialTex, color: c.color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 })); glow.rotation.x = -Math.PI / 2; glow.position.y = 0.7; root.add(glow); }
    const cone = new THREE.Mesh(PL(90, 170), new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
    cone.rotation.x = -Math.PI / 2; cone.rotation.z = -Math.PI / 2; cone.position.set(L / 2 + 85, 0.8, 0); root.add(cone); o.cone = cone;
    const blob = new THREE.Mesh(PL(L * 1.25, Wd * 1.55), blobMat); blob.rotation.x = -Math.PI / 2; blob.position.y = 0.45; blob.renderOrder = 1; root.add(blob); o.blob = blob;
    o.seatY = 3 + bh * (ty === "suv" || ty === "pickup" ? 0.42 : sporty ? 0.05 : 0.36); o.recline = sporty ? 0.36 : 0.14; o.seatX = cx - cl * 0.08; // low sports seats lean back
    bumper.castShadow = false;
    const skip = new Set([fG, rG, bumper]); if (cabinMesh) { skip.add(cabinMesh); skip.add(cabinMesh.userData.crack); }
    const key = c.type + "|" + L + "x" + Wd, lampRoles = { head, tail, blL, blR };
    bakeVehicle(key, tilt, skip, { paint, red: o.red, blue: o.blue });
    // far away only the lamps themselves matter: indicators, plates and the grille are hidden beyond ~500 units
    o.details = bakeVehicle(key + "|front", fG, null, lampRoles).concat(bakeVehicle(key + "|rear", rG, null, lampRoles)).filter((m) => m.material !== head && m.material !== tail);
    o.soft = ty === "suv" || ty === "pickup" || ty === "van" ? 1.4 : ty === "sports" || ty === "super" ? 0.65 : 1; // how much the body leans on its springs
    ambientEnv(root); scene.add(root); return o;
  }
  const lensGeo = new THREE.SphereGeometry(1, 16, 10), mirrorArmGeo = new THREE.BoxGeometry(0.8, 0.5, 1.4);
  const mirrorGeo = new THREE.SphereGeometry(1, 12, 8), plateGeo = new THREE.PlaneGeometry(6, 1.6), blinkGeo = new THREE.BoxGeometry(1, 1.3, 1.6);
  // crumple zones: the body shader pushes the front / rear / sides in by the car's crush depths, with a buckle so it looks bent, not scaled
  function crushable(m, L, Wd, panel) {
    // panel: door / lid shut lines and metallic flake in the paint (no extra draws): uDoor = (front door front x, B-pillar x,
    // rear door back x, belt y), uLid = (hood line x, boot line x, sill top y); far-away values switch a line off
    const u = { uCrush: { value: new THREE.Vector4() }, uHalf: { value: new THREE.Vector2(L / 2, Wd / 2) }, uDoor: { value: new THREE.Vector4(1e4, 1e4, 1e4, -1e4) }, uLid: { value: new THREE.Vector3(1e4, 1e4, 1e4) } };
    if (panel) { u.uDoor.value.copy(panel.door); u.uLid.value.copy(panel.lid); }
    m.userData.crush = u.uCrush.value;
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = "uniform vec4 uCrush; uniform vec2 uHalf;\nvarying vec3 vOP; varying vec3 vON;\n" + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        vOP = transformed; vON = objectNormal;
        { float f = smoothstep(uHalf.x - uCrush.x * 3.0 - 0.01, uHalf.x, transformed.x), r = smoothstep(uHalf.x - uCrush.y * 3.0 - 0.01, uHalf.x, -transformed.x);
          float wob = sin(transformed.z * 0.8 + transformed.y * 1.3);
          transformed.x += -uCrush.x * f + uCrush.y * r;
          transformed.y -= (uCrush.x * f + uCrush.y * r) * (0.3 + 0.25 * wob);
          float sl = smoothstep(uHalf.y - uCrush.z * 2.5 - 0.01, uHalf.y, -transformed.z), sr = smoothstep(uHalf.y - uCrush.w * 2.5 - 0.01, uHalf.y, transformed.z);
          float bulge = 0.65 + 0.35 * sin(transformed.x * 0.35 + transformed.y);
          transformed.z += (uCrush.z * sl - uCrush.w * sr) * bulge; }`);
      sh.fragmentShader = "uniform vec2 uHalf; uniform vec4 uDoor; uniform vec3 uLid;\nvarying vec3 vOP; varying vec3 vON;\n"
        + "float cLine(float d) { float w = max(0.05, fwidth(d) * 0.9); return 1.0 - smoothstep(w * 0.4, w, abs(d)); }\n"
        + "vec3 cHash(vec3 p) { p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yxz + 19.19); return fract((p.xxy + p.yxx) * p.zyx); }\n"
        + sh.fragmentShader
          .replace("#include <color_fragment>", `#include <color_fragment>
          { // shut lines: doors on the sides between sill and belt, hood and boot across the top
            float sideK = step(0.55, abs(vON.z)) * step(uLid.z, vOP.y) * step(vOP.y, uDoor.w);
            float topK = step(0.5, vON.y) * step(abs(vOP.z), uHalf.y * 0.82);
            float pl = sideK * max(cLine(vOP.x - uDoor.x), max(cLine(vOP.x - uDoor.y), cLine(vOP.x - uDoor.z)));
            pl = max(pl, topK * max(cLine(vOP.x - uLid.x), cLine(vOP.x - uLid.y)));
            diffuseColor.rgb *= 1.0 - 0.8 * pl; }`)
          .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
          { // metallic flake: tiny facets tilt the base coat's normal; the clear coat on top stays glassy smooth
            vec3 fl = cHash(floor(vOP * 16.0)) - 0.5; normal = normalize(normal + fl * 0.035); }`);
    };
    m.customProgramCacheKey = () => "crush2";
    return m;
  }
  let tyreMat;
  // ---- motorbikes and bicycles ----
  function tube(par, a, b, r, mat) { // a cylinder from point a to point b (local x/y, z)
    const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], (b[2] || 0) - (a[2] || 0)), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 6), mat);
    m.position.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, ((a[2] || 0) + (b[2] || 0)) / 2); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()); m.castShadow = true; par.add(m); return m;
  }
  function buildBike(c) {
    const s = c.s, pedal = !!s.pedal, root = new THREE.Group(), tilt = new THREE.Group(); root.add(tilt);
    const paint = withEnv(new THREE.MeshPhysicalMaterial({ color: c.color, metalness: 0.35, roughness: 0.4, clearcoat: 0.8, clearcoatRoughness: 0.08 }), 0.55);
    const dark = HM().mat("#16171b", { roughness: 0.6 }), add = (geo, mat, x, y, z, par = tilt) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; par.add(m); return m; };
    const wr = pedal ? 3.4 : 3.2, half = pedal ? 5.3 : 7.2;
    const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 0.4 }), tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.3 });
    const o = { root, tilt, paint, head, tail, wheels: [], steer: [], spin: 0, pvF: 0, pitch: 0, roll: 0, type: c.type, bike: true, pedal };
    const fork = new THREE.Group(); fork.position.set(half, 0, 0); tilt.add(fork); o.steer.push(fork);
    for (const [x, par] of [[0, fork], [-half, tilt]]) {
      const holder = new THREE.Group(); holder.position.set(x, wr, 0); par.add(holder);
      const w = new THREE.Group(); holder.add(w);
      add(new THREE.TorusGeometry(wr - (pedal ? 0.25 : 0.75), pedal ? 0.32 : 0.85, 8, 22), tyreMat, 0, 0, 0, w);
      const face = add(new THREE.CircleGeometry(wr - (pedal ? 0.3 : 1.2), 20), pedal ? spokeMat : rimMat, 0, 0, 0, w); face.material.side = THREE.DoubleSide;
      o.wheels.push(w);
    }
    if (pedal) { // diamond frame
      const rear = [-half, wr, 0], bb = [0, 3.6, 0], seat = [-1.7, 9.4, 0], headT = [half - 1.3, 10.4, 0], headB = [half - 0.9, 8.6, 0];
      tube(tilt, bb, seat, 0.45, paint); tube(tilt, bb, headB, 0.5, paint); tube(tilt, seat, headT, 0.42, paint); tube(tilt, rear, bb, 0.3, paint); tube(tilt, rear, seat, 0.3, paint); tube(tilt, headB, headT, 0.55, paint);
      for (const sd of [-0.7, 0.7]) tube(fork, [0, 0, sd], [-1.1, 8.8, sd], 0.3, carChrome);
      tube(fork, [-1.3, 10.5, 0], [-1.3, 11.6, 0], 0.3, carChrome); tube(fork, [-1.8, 11.6, -2.8], [-1.8, 11.6, 2.8], 0.32, dark);
      add(new THREE.BoxGeometry(3.4, 0.9, 1.6), dark, -2, 10.1, 0); tube(tilt, [-1.7, 9.4, 0], [-2, 10, 0], 0.25, carChrome);
      o.crank = add(new THREE.BoxGeometry(0.6, 4.4, 0.5), carChrome, 0, 3.6, 1.1);
      o.seatX = -2.4; o.seatY = 10.4; o.pillion = null;
    } else { // sport bike: fairing, tank, tail, exhaust
      const prof = [[-9, 10.6], [-4, 9.1], [-2.5, 9.4], [1.2, 11.3], [3.8, 11.4], [5.4, 12.6], [6.4, 12.2], [7.4, 9.2], [6.6, 6.2], [3, 3.8], [-2.6, 4.2], [-5.2, 6.8], [-9, 9.8]];
      add(carGeoCache.bikeBody || (carGeoCache.bikeBody = extrudeProfile(prof, 4.4, 0.7)), paint, 0, 0, 0);
      add(new THREE.BoxGeometry(5.5, 1.1, 3.4), dark, -5.4, 9.6, 0); // seat
      add(new THREE.BoxGeometry(6, 3.4, 3.6), HM().mat("#2b2d33", { metalness: 0.6, roughness: 0.4 }), -0.6, 5, 0); // engine
      tube(tilt, [-half, wr, 1.6], [-1, 4.6, 1.6], 0.6, dark); tube(tilt, [-half, wr, -1.6], [-1, 4.6, -1.6], 0.6, dark); // swingarm
      tube(tilt, [-2, 4, 1.8], [-8.5, 7.2, 2.2], 0.75, carChrome); // exhaust
      for (const sd of [-1.3, 1.3]) tube(fork, [0, 0, sd], [-2.2, 10.6, sd], 0.45, carChrome);
      tube(fork, [-2.6, 11.2, -3.4], [-2.6, 11.2, 3.4], 0.38, dark);
      const scr = add(new THREE.PlaneGeometry(3.2, 2.2), carGlass, 5.8, 12.6, 0); scr.rotation.set(0, Math.PI / 2, -0.7);
      add(new THREE.BoxGeometry(0.6, 1.3, 2.4), head, 7.3, 9.6, 0); add(new THREE.BoxGeometry(0.5, 0.9, 2.2), tail, -9.1, 10.2, 0);
      add(plateGeo, plateMat, -9.3, 8.6, 0).scale.set(0.45, 0.9, 1);
      o.seatX = -5.2; o.seatY = 10.2; o.pillion = [-8.6, 10.9];
    }
    if (pedal) { add(new THREE.BoxGeometry(0.4, 0.6, 1.2), head, half - 0.6, 9.6, 0, tilt); add(new THREE.BoxGeometry(0.3, 0.5, 0.9), tail, -half - 0.6, 7, 0, tilt); }
    const cone = new THREE.Mesh(new THREE.PlaneGeometry(60, 130), new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
    cone.rotation.x = -Math.PI / 2; cone.rotation.z = -Math.PI / 2; cone.position.set(half + 66, 0.8, 0); root.add(cone); o.cone = cone;
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(s.w * 1.3, 9), blobMat); blob.rotation.x = -Math.PI / 2; blob.position.y = 0.45; blob.renderOrder = 1; root.add(blob); o.blob = blob;
    { const skip = new Set([fork]); for (const w of o.wheels) skip.add(w.parent); if (o.crank) skip.add(o.crank); bakeVehicle(c.type, tilt, skip, { paint, head, tail }); }
    ambientEnv(root); scene.add(root); return o;
  }
  // ---- helicopter (flyable): glass canopy you can see the pilot through, spinning rotors, skids ----
  function buildHeliCar(c) {
    const root = new THREE.Group(), tilt = new THREE.Group(); root.add(tilt);
    const paint = withEnv(new THREE.MeshPhysicalMaterial({ color: c.color, metalness: 0.4, roughness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.06 }), 0.6);
    const dark = HM().mat("#202228", { metalness: 0.5, roughness: 0.4 }), add = (geo, mat, x, y, z, par = tilt) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; par.add(m); return m; };
    const hull = add(new THREE.SphereGeometry(1, 20, 14), paint, -1, 11, 0); hull.scale.set(15, 8, 8.5);
    const canopy = add(new THREE.SphereGeometry(1, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), carGlassClear, 6, 12.5, 0); canopy.scale.set(10, 8, 8); canopy.rotation.z = -1.0;
    add(new THREE.CylinderGeometry(1.4, 2.6, 30, 10), paint, -27, 13, 0).rotation.z = Math.PI / 2; // tail boom
    const fin = add(new THREE.BoxGeometry(6, 9, 0.8), paint, -41, 17, 0); fin.rotation.z = -0.3;
    add(new THREE.BoxGeometry(8, 0.8, 9), paint, -38, 13.5, 0);
    for (const z of [-6.5, 6.5]) { add(new THREE.BoxGeometry(30, 1, 1.2), dark, 0, 0.6, z); for (const x of [-7, 7]) add(new THREE.BoxGeometry(1, 5, 1), dark, x, 3, z * 0.85); }
    add(new THREE.CylinderGeometry(1.6, 2.2, 4, 10), dark, -1, 19.5, 0);
    const rotor = new THREE.Group(); rotor.position.set(-1, 21.5, 0); tilt.add(rotor);
    for (let k = 0; k < 4; k++) { const p = new THREE.Group(); p.rotation.y = (k * Math.PI) / 2; rotor.add(p); add(new THREE.BoxGeometry(30, 0.4, 2.4), dark, 15, 0, 0, p); }
    const trotor = new THREE.Group(); trotor.position.set(-41, 18, 1.4); tilt.add(trotor);
    for (let k = 0; k < 2; k++) { const b = add(new THREE.BoxGeometry(0.8, 9, 0.4), dark, 0, 0, 0, trotor); b.rotation.z = k * Math.PI / 2; }
    const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 0.4 }), tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.3 });
    add(new THREE.SphereGeometry(0.9, 8, 6), head, 13.5, 7, 0); add(new THREE.SphereGeometry(0.8, 8, 6), tail, -43, 21, 0);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(60, 34), blobMat); blob.rotation.x = -Math.PI / 2; blob.renderOrder = 1; root.add(blob);
    const cone = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ visible: false }));
    scene.add(root);
    return { root, tilt, paint, head, tail, wheels: [], steer: [], spin: 0, pvF: 0, pitch: 0, roll: 0, type: c.type, heli: true, rotor, trotor, blob, cone, seatX: 4, seatY: 8.6, Wd: 18, eye: [6.5, 17.5, -4] };
  }
  // ---- boat: planing hull with a pointed bow, console + windscreen, outboard motor, rails ----
  function buildBoat(c) {
    const root = new THREE.Group(), tilt = new THREE.Group(); root.add(tilt);
    const L = c.s.w, Wd = c.s.h;
    const paint = withEnv(new THREE.MeshPhysicalMaterial({ color: c.color, metalness: 0.2, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 }), 0.7);
    const white = HM().mat("#f4f4f2", { roughness: 0.45 }), dark = HM().mat("#1d1f24", { roughness: 0.6 }), add = (geo, mat, x, y, z, par = tilt) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; par.add(m); return m; };
    if (!carGeoCache.boatHull) {
      const g = extrudeProfile([[-L / 2, -2], [L * 0.2, -3], [L / 2, 4.5], [L / 2 - 1.5, 7], [-L / 2, 6]], Wd, 1.2);
      const pa = g.attributes.position; // taper to a pointed bow and a V-shaped bottom
      for (let i = 0; i < pa.count; i++) { const x = pa.getX(i), y = pa.getY(i), t = clamp((x - L * 0.05) / (L * 0.45), 0, 1), v = clamp((4 - y) / 7, 0, 1); pa.setZ(i, pa.getZ(i) * (1 - 0.92 * t * t) * (1 - 0.45 * v)); }
      g.computeVertexNormals(); carGeoCache.boatHull = g;
    }
    add(carGeoCache.boatHull, paint, 0, 0, 0);
    add(new THREE.BoxGeometry(L * 0.62, 0.6, Wd - 4), white, -L * 0.08, 6.4, 0); // deck
    add(new THREE.BoxGeometry(5, 5, Wd * 0.45), white, 2, 9, -Wd * 0.18); // console
    const ws = add(new THREE.BoxGeometry(0.4, 4, Wd * 0.5), carGlassClear, 4.8, 12.4, -Wd * 0.18); ws.rotation.z = 0.35;
    for (const z of [-Wd * 0.2, Wd * 0.2]) add(new THREE.BoxGeometry(3.4, 1.6, Wd * 0.26), dark, -4, 7.6, z); // seats
    add(new THREE.BoxGeometry(4, 6, 4), dark, -L / 2 - 1.8, 5, 0); add(new THREE.CylinderGeometry(0.8, 0.8, 7, 8), dark, -L / 2 - 2.6, -0.5, 0); // outboard motor
    for (const sd of [-1, 1]) tube(tilt, [-L * 0.35, 8.5, sd * (Wd / 2 - 1.5)], [L * 0.3, 8.5, sd * (Wd / 2 - 3.5)], 0.35, carChrome);
    const head = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d6, emissiveIntensity: 0.4 }), tail = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1a1a, emissiveIntensity: 0.3 });
    add(new THREE.SphereGeometry(0.7, 8, 6), head, L / 2 - 2, 8, 0); add(new THREE.SphereGeometry(0.6, 8, 6), tail, -L / 2 + 1, 8, 0);
    const blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ visible: false })), cone = blob.clone();
    scene.add(root);
    return { root, tilt, paint, head, tail, wheels: [], steer: [], spin: 0, pvF: 0, pitch: 0, roll: 0, type: c.type, boat: true, blob, cone, seatX: -4.5, seatY: 7.8, Wd, eye: [-3, 16.5, -Wd * 0.2] };
  }
  // ---- people inside vehicles: you, your friends, and the riders of AI motorbikes ----
  function occupantsOf(c) {
    const out = [], net = G.net;
    if (c === P.car) out.push({ key: "me", outfit: JSON.stringify(G.heroes.LIST[P.hero].outfit), seat: 0 });
    else if (c.driver === "remote" && c.remote) out.push({ key: "d:" + c.remote.id, outfit: heroOutfit(c.remote.hero), seat: 0 });
    else if (c.s.bike && c.driver && !c.wrecked) out.push({ key: "ai", outfit: c._rider || (c._rider = JSON.stringify({ style: "civ", skin: pick(["#f1c27d", "#c68642", "#8d5524", "#e0ac69"]), shirt: pick(["#222", "#e63946", "#1d3557", "#f4a261", "#2a9d8f"]), pants: "#1b1b2f", hair: "#111" })), seat: 0 });
    if (net && net.passengersOf) for (const q of net.passengersOf(c)) out.push({ key: q.key, outfit: q.local ? JSON.stringify(G.heroes.LIST[P.hero].outfit) : heroOutfit(q.hero), seat: 1 });
    return out;
  }
  function updateOccupants(c, o, dt) {
    const occ = occupantsOf(c), keep = new Set();
    o.occ = o.occ || new Map();
    for (const q of occ) {
      if (o.bike && q.seat === 1 && !o.pillion) continue;
      const id = q.seat + "|" + q.key; keep.add(id);
      let r = o.occ.get(id);
      if (r && r.outfitKey !== q.outfit) { o.tilt.remove(r.root); o.occ.delete(id); r = null; }
      if (!r) { r = HM().build(JSON.parse(q.outfit)); r.outfitKey = q.outfit; r.root.traverse((m) => m.isMesh && (m.castShadow = true)); o.tilt.add(r.root); o.occ.set(id, r); }
      if (!o.bike) realBody(r, id, "seat"); // bikes keep the procedural riders (their poses are built around the bike)
      r.root.visible = !(q.key === "me" && G.state.camMode === 2);
      if (o.bike) {
        if (q.seat === 0) r.root.position.set(o.seatX, o.seatY - 9.6, 0); else r.root.position.set(o.pillion[0], o.pillion[1] - 9.6, 0);
        HM().animate(r, { mode: q.seat === 1 ? "pillion" : o.pedal ? "pedal" : "ride", speed: Math.abs(c.vF || 0) }, dt);
      } else {
        r.root.position.set(o.seatX, o.seatY - 9.6, (q.seat === 0 ? -1 : 1) * o.Wd * 0.22);
        HM().animate(r, { mode: "sit", speed: 0 }, dt); r.torso.rotation.z = o.recline || 0.14;
      }
    }
    for (const [id, r] of o.occ) if (!keep.has(id)) { if (r.real) G.people.detach(r); o.tilt.remove(r.root); o.occ.delete(id); }
    // see-through glass + a simple interior when someone we care about is inside
    if (o.cabin) {
      const show = o.occ.size > 0;
      if (show && !o.interior) {
        o.interior = new THREE.Group(); o.tilt.add(o.interior);
        for (const sd of [-1, 1]) { const seat = new THREE.Mesh(new THREE.BoxGeometry(3, 1.6, o.Wd * 0.3), interiorMat); seat.position.set(o.seatX - 0.5, o.seatY - 0.6, sd * o.Wd * 0.22); o.interior.add(seat); const back = new THREE.Mesh(new THREE.BoxGeometry(1.2, 6, o.Wd * 0.3), interiorMat); back.position.set(o.seatX - 2.6, o.seatY + 2.6, sd * o.Wd * 0.22); back.rotation.z = 0.16; o.interior.add(back); }
        const dash = new THREE.Mesh(new THREE.BoxGeometry(3, 2.2, o.Wd * 0.82), interiorMat); dash.position.set(o.cx + o.cl / 2 - 3.2, 3 + o.bh + 0.4, 0); o.interior.add(dash);
        const cb = cabOf(o.type), roofL = o.cl * (1 - cb[2] - cb[3]) + 1;
        const liner = new THREE.Mesh(new THREE.BoxGeometry(roofL, 0.3, o.Wd * 0.7), headlinerMat); liner.position.set(o.cx - o.cl / 2 + o.cl * cb[3] + roofL / 2 - 0.5, 3 + o.bh + BODY_CH(o.type) - 0.5, 0); o.interior.add(liner);
        const wheel = new THREE.Mesh(new THREE.TorusGeometry(1.5, 0.28, 6, 16), interiorMat); wheel.position.set(Math.max(o.cx + o.cl / 2 - 5.2, o.seatX + 7.2), 3 + o.bh + 1.4, -o.Wd * 0.22); wheel.rotation.y = Math.PI / 2; wheel.rotation.x = 0.4; o.interior.add(wheel);
      }
      if (o.interior) o.interior.visible = show;
      o.cabin.material = show ? carGlassClear : carGlass;
    }
  }
  // three.js builds a different shader for drawing into the post-processing target (linear, no tone mapping) than for
  // drawing straight to the screen, so compile in the same state the frame is drawn in, or the work is wasted
  function asDrawn(fn) {
    const rt = renderer.getRenderTarget(), tm = renderer.toneMapping;
    if (post) { renderer.setRenderTarget(post.sceneRT); renderer.toneMapping = THREE.NoToneMapping; }
    try { return fn(); } finally { renderer.setRenderTarget(rt); renderer.toneMapping = tm; }
  }
  // Compile every shader during loading. Scenery beyond the fog is hidden, and three.js only compiles a material the
  // first time it is drawn, so driving into a new district used to freeze the game for up to 0.7 s. One car of each
  // type is built for the same reason, then thrown away.
  function warmShaders() {
    const tmp = [], hid = [];
    for (const t in G.CAR_TYPES) { try { tmp.push(buildCar(new G.Car(t, camera.position.x, camera.position.z, 0)).root); } catch (e) { /* skip */ } }
    scene.traverse((o) => { if (!o.visible && !o.isLight) { o.visible = true; hid.push(o); } }); // lights stay as they are: the light count is part of every shader
    try { asDrawn(() => renderer.compile(scene, camera)); } catch (e) { /* compile is an optimisation only */ }
    for (const o of hid) o.visible = false;
    for (const r of tmp) scene.remove(r);
  }
  // Models that stream in after start (the 3D people) get their shaders compiled in the background, using the GPU's
  // parallel compile where it has one, so their first appearance on screen doesn't freeze the game.
  const texQueue = [];
  const TEX_SLOTS = ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap", "aoMap", "alphaMap", "bumpMap"];
  R.warm = (obj, keepLook) => { // keepLook: leave the materials' reflection strength alone (map tiles set their own) obj.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) for (const k of TEX_SLOTS) if (m[k] && !texQueue.includes(m[k])) texQueue.push(m[k]); });
    try { if (!keepLook) ambientEnv(obj); const p = asDrawn(() => (renderer.compileAsync ? renderer.compileAsync(obj, camera, scene) : (renderer.compile(obj, camera, scene), null))); /* same target as a real frame, so the same shader variant */ if (p && p.catch) { p.catch(() => {}); return p; } } catch (e) { /* an optimisation only */ } return null; };
  // does any texture of this object still wait in the upload queue? (people.js keeps a model off screen until not)
  R.texPending = (obj) => { let n = false; obj.traverse((o) => { if (!n && o.material) for (const m of [].concat(o.material)) for (const k of TEX_SLOTS) if (m[k] && texQueue.includes(m[k])) n = true; }); return n; };
  // Shadows use their own small shaders, which a compile pass doesn't cover. The model spends two frames out of
  // sight below the street inside the shadow box, so those compile now (once for all people) rather than the moment
  // the first person steps into the sunlight.
  const shadowWarm = [];
  // A model's first draw in the main view prepares its full shader on the GPU side (300 ms on a laptop iGPU, and it
  // cannot be split up). people.js has each model drawn once here, for one frame under the street, so that happens
  // behind the title screen (the cast starts loading there) rather than the first time someone walks into view.
  const preDrawQ = [];
  R.preDraw = (obj, done) => { preDrawQ.push({ obj, done, t: -1 }); };
  function preDrawStep() { // one mesh of the model a frame (each first draw of a person's part costs ~50 ms here)
    const w = preDrawQ[0]; if (!w) return;
    if (w.t < 0) { w.obj.scale.setScalar(10); w.obj.position.set(cam3.tgt.x, -60, cam3.tgt.z); w.ms = []; w.obj.traverse((o) => { if (o.isMesh) { w.ms.push(o); o.visible = false; } }); scene.add(w.obj); w.t = 0; }
    if (w.t > 0) w.ms[w.t - 1].visible = false;
    if (w.t < w.ms.length) { w.ms[w.t].visible = true; w.t++; return; }
    scene.remove(w.obj); preDrawQ.shift(); w.done();
  }
  function warmShadows() {
    preDrawStep(); if (G.people && G.people.settle) G.people.settle();
    for (let i = shadowWarm.length - 1; i >= 0; i--) { const w = shadowWarm[i]; if (w.t-- > 0) { w.obj.position.set(cam3.tgt.x, -60, cam3.tgt.z); sun.shadow.needsUpdate = true; } else { scene.remove(w.obj); shadowWarm.splice(i, 1); } }
  }
  // the copy is on a layer only the shadow camera sees: the main view must not draw it (that would upload every
  // texture and compile the full shader in one frame; those go gradually through warm() and the upload queue)
  const WARM_LAYER = 30;
  // Shadow shaders compiled in the background: a stand-in for each shadow-casting mesh, with the depth material the
  // shadow pass would make for it (same packing, side, cut-out map, skinning or instancing), compiled with no fog into
  // the same kind of target, so the program the shadow pass asks for later is already built (else 100-350 ms each).
  const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
  R.warmShadowAsync = (obj) => {
    if (!renderer.compileAsync || !renderer.shadowMap.enabled) return null;
    const holder = new THREE.Group(), seen = new Set();
    obj.traverse((o) => { if (!o.isMesh || !o.castShadow) return;
      for (const m of [].concat(o.material)) {
        const key = [o.isSkinnedMesh, o.isInstancedMesh, !!m.map, !!m.alphaMap, m.alphaTest > 0, m.shadowSide != null ? m.shadowSide : SHADOW_SIDE[m.side]].join();
        if (seen.has(key)) continue; seen.add(key);
        const d = o.customDepthMaterial ? o.customDepthMaterial.clone() : new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
        d.side = m.shadowSide != null ? m.shadowSide : SHADOW_SIDE[m.side]; d.map = m.map || null; d.alphaMap = m.alphaMap || null; d.alphaTest = m.alphaTest;
        const k = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, d) : o.isInstancedMesh ? new THREE.InstancedMesh(o.geometry, d, 1) : new THREE.Mesh(o.geometry, d);
        if (o.isSkinnedMesh) k.bind(o.skeleton, o.bindMatrix);
        holder.add(k);
      } });
    if (!holder.children.length) return null;
    const fog = scene.fog, rt = renderer.getRenderTarget(), tm = renderer.toneMapping; scene.fog = null;
    try { renderer.setRenderTarget(sun.shadow.map || (post && post.sceneRT) || null); renderer.toneMapping = THREE.NoToneMapping; return renderer.compileAsync(holder, sun.shadow.camera, scene); }
    catch (e) { return null; } finally { scene.fog = fog; renderer.setRenderTarget(rt); renderer.toneMapping = tm; }
  };
  R.warmShadow = (obj) => { if (obj.parent) return; obj.scale.setScalar(10); obj.traverse((o) => o.layers.set(WARM_LAYER)); sun.shadow.camera.layers.enable(WARM_LAYER); scene.add(obj); shadowWarm.push({ obj, t: 2 }); };
  // ...and their textures go up to the GPU one per frame, instead of all at once the first time someone is on screen
  function uploadQueued() { // behind the title a hitch is unseen: send several, so the cast is ready sooner
    for (let k = G.state && G.state.started ? 1 : 6; k > 0; k--) { const t = texQueue.shift(); if (!t) return; try { renderer.initTexture(t); } catch (e) { /* uploads on first use instead */ } }
  }
  let carGlass, carChrome, carTrim, blobMat, crackMat;
  // Car bodies: a side profile (bumper, sloped hood, raked windshield, tapered cabin, trunk) extruded across the
  // car's width with rounded edges. Built once per car type and part, then shared by every car of that type.
  const carGeoCache = {};
  function extrudeProfile(pts, depth, bevel) {
    const sh = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 4 });
    g.translate(0, 0, -(depth - bevel * 2) / 2); g.computeVertexNormals(); return g;
  }
  // Car bodies are lofted, the way a car is sculpted: ~80 cross-sections from tail to nose. Each section is a rounded
  // lower body (a superellipse) with a glasshouse on top that leans inwards. Smooth curves give the side profile (nose,
  // hood, windscreen, roof, rear window, deck), the plan shape (rounded nose and tail corners, flared fenders) and the
  // wheel-arch cut-outs, so the car is one continuous shell. Windows, pillars, roof and the dark sills / wheel wells are
  // picked out of that shell by position, so the glass sits flush in the body like the real thing.
  function monoCurve(pts) { // monotone cubic through [x, y] points (x ascending): smooth and never overshoots
    const n = pts.length, xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]), d = [], m = [];
    for (let i = 0; i < n - 1; i++) d.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]));
    m[0] = d[0]; m[n - 1] = d[n - 2];
    for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
    for (let i = 0; i < n - 1; i++) {
      if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
      const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
      if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
    }
    return (x) => {
      if (x <= xs[0]) return ys[0]; if (x >= xs[n - 1]) return ys[n - 1];
      let i = 0; while (x > xs[i + 1]) i++;
      const hh = xs[i + 1] - xs[i], t = (x - xs[i]) / hh, t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * hh * m[i] + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * hh * m[i + 1];
    };
  }
  const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);
  // plan shape and wheel layout of a body style (shared by the loft and by the parts placed on it)
  function carShape(ty, L, Wd, bh) {
    const sporty = ty === "sports" || ty === "super", tall = ty === "suv" || ty === "pickup", van = ty === "van";
    const y0 = 3, h = L / 2, W2 = Wd / 2, wy = tall ? 4.2 : sporty ? 3.6 : van ? 3.7 : 3.45;
    const pe = van ? 11 : tall ? 8.5 : sporty ? 5 : 7, pr = van ? 13 : tall ? 9.5 : sporty ? 6 : 8.5; // plan-view corner squareness (higher = crisper corners)
    const planU = (az, p) => Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, az / W2), p)), 1 / p);
    return { y0, top: y0 + bh, h, W2, wx: L * 0.32, wy, ra: wy + (sporty ? 0.9 : 1.1), pe, pr, sporty, tall, van,
      noseX: (z) => h * planU(Math.abs(z), pe), tailX: (z) => -h * planU(Math.abs(z), pr) };
  }
  const NA = 12, NB = 10, KP = 6; // lower-body / glasshouse segments per half section; KP: the pillar / roof-edge band
  function carGeo(ty, L, Wd, bh, ch) {
    const key = ty + "|" + L + "x" + Wd; if (carGeoCache[key]) return carGeoCache[key];
    const S = carShape(ty, L, Wd, bh), { y0, top, h, W2, wx, wy, ra, sporty, tall, van } = S;
    const roof = van ? top : top + ch + 0.6;
    let tp, gz; // tp: side profile [x, y] tail -> nose; gz: where the glass goes [rear base, rear-window top, windscreen top, windscreen base, B-pillar x]
    if (van) {
      const belt = y0 + bh * 0.58, wsb = h - L * 0.2, wst = h - L * 0.27;
      tp = [[-h, roof - 1], [-h + 1.2, roof], [wst - 1.5, roof], [wst, roof - 0.4], [wsb, belt + 0.5], [wsb + 2, belt], [h - 2.5, belt - 1.2], [h, y0 + bh * 0.4]];
      gz = [h - L * 0.42, h - L * 0.42, wst, wsb, 1e9];
    } else {
      const cb = cabOf(ty), cl = L * cb[0], cx = L * cb[1], b0 = cx - cl / 2, b1 = cx + cl / 2, wt = b1 - cl * cb[2], rt = b0 + cl * cb[3];
      const nose = sporty ? 0.56 : tall ? 0.8 : 0.66, deck = sporty ? 0.86 : ty === "hatch" ? 0.97 : tall ? 0.95 : 0.9;
      const raw = [[-h, y0 + bh * 0.72], [-h + 1.4, y0 + bh * deck - 0.2]];
      if (b0 - (-h + 1.4) > 5) raw.push([(-h + 1.4 + b0) / 2, top - (1 - deck) * bh * 0.25]);
      raw.push([b0, top + 0.35], [rt, roof - 0.35], [(rt + wt) / 2, roof], [wt, roof - 0.3], [b1, top + 0.3], [b1 + 2.2, top + 0.12],
        [h - L * 0.08, y0 + bh * nose + (top - y0 - bh * nose) * 0.72], [h, y0 + bh * nose]);
      tp = []; for (const p of raw) if (!tp.length || p[0] > tp[tp.length - 1][0] + 0.4) tp.push(p);
      gz = [b0, rt, wt, b1, wt - (wt - rt) * (sporty ? 0.62 : 0.46)];
    }
    const topC = monoCurve(tp);
    // section exponents: nb = lower body (higher = flatter sides, tighter shoulder), ng = glasshouse; kg = tumblehome
    const kg = van ? 0.95 : sporty ? 0.84 : 0.88, nb = van ? 11 : sporty ? 8 : 9.5, nbl = van ? 22 : 18, ng = van ? 8 : sporty ? 3.6 : 4.6;
    const flare = sporty ? 0.8 : tall ? 0.6 : 0.45;
    const fo = wx + ra * 0.55, ro = -wx - ra * 0.55, tuck = bh * (tall ? 0.3 : 0.26) + 1.4;
    const NS = 84, M = NA + NB, RS = 2 * M, pos = [], uv = [], st = [];
    for (let i = 0; i < NS; i++) {
      const t = i / (NS - 1), u = -Math.cos(Math.PI * t) * 0.55 + (2 * t - 1) * 0.45, x = u * h; // denser near nose and tail
      const yTop = topC(x), belt = van ? y0 + bh * 0.58 : top - x / h * 0.3, ys = Math.min(belt, yTop);
      let w = W2 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(u), u > 0 ? S.pe : S.pr)), 1 / (u > 0 ? S.pe : S.pr));
      let yb = y0 - 0.5;
      for (const c of [wx, -wx]) { const dx = x - c; w += flare * Math.exp(-dx * dx / (ra * ra) * 1.6) * Math.min(1, w / W2 * 3); if (Math.abs(dx) < ra) yb = Math.max(yb, wy + Math.sqrt(ra * ra - dx * dx) * 0.93); }
      if (x > fo) yb = Math.max(yb, y0 - 0.5 + Math.pow((x - fo) / (h - fo), 1.7) * tuck);
      if (x < ro) yb = Math.max(yb, y0 - 0.5 + Math.pow((ro - x) / (ro + h), 1.7) * tuck * 1.1);
      yb = Math.min(yb, ys - (sporty ? 0.7 : 1.1));
      const ymid = (yb + ys) / 2, hb = (ys - yb) / 2, wg = w * kg, thg = Math.acos(Math.min(1, Math.pow(kg, nb / 2)));
      const yB = ymid + hb * spow(Math.sin(thg), 2 / nb), gh = Math.max(yTop, yB) - yB;
      const half = [];
      // below the waist the sides drop near-vertically to the sill / arch edge (nbl), so fenders cover the tyres like a real car's
      for (let k = 0; k <= NA; k++) { const th = -Math.PI / 2 + (thg + Math.PI / 2) * k / NA, e = 2 / (th < 0 ? nbl : nb); half.push([w * spow(Math.cos(th), e), ymid + hb * spow(Math.sin(th), e)]); }
      for (let k = 1; k <= NB; k++) { const ph = Math.PI / 2 * k / NB; half.push([wg * spow(Math.cos(ph), 2 / ng), yB + gh * spow(Math.sin(ph), 2 / ng)]); }
      for (let j = 0; j < RS; j++) { const [z, y] = half[j <= M ? j : RS - j], zz = j <= M ? z : -z; pos.push(x, y, zz); uv.push(x + zz * 0.35, y); }
      st.push({ x, gh });
    }
    const idx = { paint: [], glass: [], trim: [] }, all = [];
    for (let i = 0; i < NS - 1; i++) {
      const xm = (st[i].x + st[i + 1].x) / 2, gh = Math.min(st[i].gh, st[i + 1].gh);
      for (let j = 0; j < RS; j++) {
        const s = j < M ? j : RS - 1 - j, a = i * RS + j, b = (i + 1) * RS + j, c = i * RS + (j + 1) % RS, d = (i + 1) * RS + (j + 1) % RS;
        let g = "paint";
        if (s <= 2) g = "trim";
        else if (s >= NA) {
          const q = s - NA, inCab = xm > gz[0] + 0.3 && xm < gz[3] - 0.2 && gh > (van ? 1 : 1.3) && q > 0;
          if (inCab) {
            if (xm > gz[2]) g = q === KP ? "paint" : "glass";                         // windscreen + front side glass, A-pillar
            else if (xm < gz[1]) g = q === KP || q === KP - 1 ? "paint" : "glass";    // rear window, C-pillar
            else g = q < KP && Math.abs(xm - gz[4]) > 0.9 ? "glass" : "paint";        // side windows, B-pillar; roof
          }
        }
        idx[g].push(a, b, c, b, d, c); all.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(all); geo.computeVertexNormals();
    const part = (list) => { const g = new THREE.BufferGeometry(); for (const k of ["position", "normal", "uv"]) g.setAttribute(k, geo.attributes[k]); g.setIndex(list); g.computeBoundingSphere(); return g; };
    return (carGeoCache[key] = { S, gz, roof, body: part(idx.paint), glass: part(idx.glass), trim: part(idx.trim) });
  }
  function carShared() {
    carGlass = withEnv(new THREE.MeshStandardMaterial({ color: 0x0e151d, metalness: 0.9, roughness: 0.06 }), 1.4);
    carGlassClear = withEnv(new THREE.MeshStandardMaterial({ color: 0x5f7584, metalness: 0.2, roughness: 0.05, transparent: true, opacity: 0.32, depthWrite: false }), 1.6);
    interiorMat = HM().mat("#2a2b2f", { roughness: 0.85 }); headlinerMat = HM().mat("#cfc8bc", { roughness: 0.95 });
    tyreMat = HM().mat("#121212", { roughness: 0.92 });
    rimMat = withEnv(new THREE.MeshStandardMaterial({ map: rimTex, metalness: 0.6, roughness: 0.36 }), 1.0);
    spokeMat = new THREE.MeshStandardMaterial({ map: spokeTex, metalness: 0.6, roughness: 0.35, transparent: true, alphaTest: 0.3 });
    plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.5 });
    if (G.UK) { // British plates: white at the front, yellow at the back, the UK band on the left, made-up London registrations
      const L = "ABCDEFGHJKLMNOPRSTUVWXY", pick = (i) => L[Math.floor(Math.random() * L.length)], ages = ["19", "69", "20", "70", "21", "71", "22", "72", "23", "73", "24", "74"];
      for (let i = 0; i < 8; i++) {
        const reg = "L" + "ABCDEFGHJKLMNOPRSTUVWXY"[Math.floor(Math.random() * 23)] + ages[i % ages.length] + " " + pick() + pick() + pick();
        for (const rear of [false, true]) {
          const t = canvasTex(256, 56, (g) => { g.fillStyle = rear ? "#f7cf1d" : "#f6f6f2"; g.fillRect(0, 0, 256, 56); g.fillStyle = "#1f4aa0"; g.fillRect(0, 0, 30, 56);
            g.fillStyle = "#fff"; g.font = "bold 13px Arial, sans-serif"; g.textAlign = "center"; g.fillText("UK", 15, 46);
            g.fillStyle = "#111"; g.font = "bold 40px 'Arial Narrow', Bahnschrift, Arial, sans-serif"; g.textBaseline = "middle"; g.fillText(reg, 144, 30); g.strokeStyle = "rgba(0,0,0,0.35)"; g.lineWidth = 2; g.strokeRect(1, 1, 254, 54); });
          (rear ? ukPlateR : ukPlateF).push(new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 }));
        }
      }
    }
    carChrome = withEnv(new THREE.MeshStandardMaterial({ color: 0xd8dce4, metalness: 1, roughness: 0.18 }), 1.2);
    carTrim = HM().mat("#111215", { roughness: 0.7, metalness: 0.1 }); // black plastic: sills, wheel wells, mirror arms
    blobMat = new THREE.MeshBasicMaterial({ map: radialTex, color: 0x000000, transparent: true, opacity: 0.55, depthWrite: false });
    const crackTex = canvasTex(256, 256, (g) => { // shattered safety glass: impact stars with radial and ring cracks
      g.clearRect(0, 0, 256, 256); g.strokeStyle = "rgba(235,245,255,0.85)"; g.lineCap = "round";
      for (let k = 0; k < 3; k++) { const cx = rand(40, 216), cy = rand(40, 216);
        for (let i = 0; i < 14; i++) { let a = rand(0, TAU), x = cx, y = cy; g.lineWidth = rand(0.6, 1.6); g.beginPath(); g.moveTo(x, y); for (let j = 0; j < 6; j++) { a += rand(-0.35, 0.35); x += Math.cos(a) * rand(8, 22); y += Math.sin(a) * rand(8, 22); g.lineTo(x, y); } g.stroke(); }
        for (let rr = 10; rr < 60; rr += rand(9, 18)) { g.lineWidth = 0.7; g.beginPath(); for (let i = 0; i <= 12; i++) { const a = (i / 12) * TAU, q = rr * rand(0.85, 1.15); if (i) g.lineTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); else g.moveTo(cx + Math.cos(a) * q, cy + Math.sin(a) * q); } g.stroke(); }
        g.fillStyle = "rgba(240,248,255,0.7)"; g.beginPath(); g.arc(cx, cy, 3, 0, TAU); g.fill(); } });
    crackTex.wrapS = crackTex.wrapT = THREE.RepeatWrapping; crackTex.repeat.set(1 / 26, 1 / 26);
    crackMat = new THREE.MeshBasicMaterial({ map: crackTex, transparent: true, depthWrite: false, opacity: 0.6 });
  }
  function updateCraft(c, o, dt, time) {
    const vF = c.vF || 0;
    if (o.heli) {
      const [g] = W.groundAt(c.x, c.y, 10), hgt = c.z - g;
      o.blob.position.y = 0.6 - hgt; o.blob.visible = hgt < 400; o.blob.scale.setScalar(1 + hgt / 300);
      o.rotor.rotation.y += c.rotor * dt * 38; o.trotor.rotation.x += c.rotor * dt * 60;
      o.pitch += ((hgt > 2 ? -(c.ctrl.t || 0) * 0.2 : 0) - o.pitch) * Math.min(1, dt * 3); o.roll += ((hgt > 2 ? (c.ctrl.s || 0) * 0.16 : 0) - o.roll) * Math.min(1, dt * 3);
      if (c.rotor > 0.6 && hgt < 70 && Math.random() < 0.6 && dist(c.x, c.y, cam3.tgt.x, cam3.tgt.z) < 900) { const a = Math.random() * TAU; G.spawnFx("smoke", c.x + Math.cos(a) * 30, c.y + Math.sin(a) * 30, { z: g + 2, vx: Math.cos(a) * 160, vy: Math.sin(a) * 160, vz: 10, size: 9, life: 0.8, max: 0.8, color: W.tileAt(c.x, c.y) === TT.WATER ? "#e8f6ff" : "#c9bfa8" }); } // downwash
    } else { // boat: bob on the swell, bow rises with speed, lean into turns, wake behind
      const bobY = Math.sin(time * 1.7 + c.bob) * 0.7 + Math.sin(time * 2.9 + c.bob * 2) * 0.3;
      o.root.position.y = -1.2 + bobY;
      const tp = clamp(Math.abs(vF) / 340, 0, 1) * 0.1 + Math.sin(time * 1.3 + c.bob) * 0.02;
      o.pitch += (tp - o.pitch) * Math.min(1, dt * 2); o.roll += (clamp(c.ctrl.s * Math.min(1, Math.abs(vF) / 200) * 0.14, -0.14, 0.14) + Math.sin(time * 1.1 + c.bob) * 0.03 - o.roll) * Math.min(1, dt * 3);
      if (Math.abs(vF) > 40 && dist(c.x, c.y, cam3.tgt.x, cam3.tgt.z) < 1100) {
        const fx = Math.cos(c.a), fy = Math.sin(c.a);
        G.spawnFx("smoke", c.x - fx * c.s.w * 0.55, c.y - fy * c.s.w * 0.55, { z: 0.4, vx: -fx * 30 + rand(-25, 25), vy: -fy * 30 + rand(-25, 25), vz: 1, size: 3 + Math.abs(vF) / 140, life: 0.9, max: 0.9, color: "#cfe6f2" });
        if (Math.random() < 0.5) for (const sd of [-1, 1]) G.spawnFx("spark", c.x + fx * 14 - fy * sd * 8, c.y + fy * 14 + fx * sd * 8, { z: 3, vx: -fy * sd * 60, vy: fx * sd * 60, vz: 40, size: 2.4, life: 0.5, max: 0.5, color: "#dff3ff" });
      }
    }
    o.tilt.rotation.set(o.roll, 0, o.pitch);
    if (c.wrecked) o.tilt.rotation.set(o.heli ? 0.5 : 0.3, 0, -0.1);
    if (c === P.car || c.driver === "remote" || o.occ) updateOccupants(c, o, dt);
    const driven = !!c.driver && !c.wrecked, n01 = lastN01;
    o.head.emissiveIntensity = driven ? 1 + n01 * 3 : 0.1; o.tail.emissiveIntensity = driven ? (Math.floor(time * 1.5) % 2 ? 3 : 0.3) : 0.1;
  }
  // crumple zones, broken lamps, cracked glass and indicators (bikes skip this)
  const ZERO4 = [0, 0, 0, 0];
  R.debugCar = (c) => carMeshes.get(c); // tests: inspect a car's mesh state
  R.carMeshCount = (c) => { const o = carMeshes.get(c); let n = 0; if (o) o.root.traverse((m) => { if (m.isMesh && m.visible) n++; }); return n; };
  function updateDamage(c, o, dt, time) {
    if (!o.front) return;
    const cr = c.crush || ZERO4, k = o.crushK, wr = c.wrecked;
    for (let i = 0; i < 4; i++) { const want = wr ? Math.max(cr[i], i === 0 ? o.L * 0.08 : 0.8) : cr[i]; k[i] += (want - k[i]) * Math.min(1, dt * 12); }
    if (o.paint.userData.crush) o.paint.userData.crush.set(k[0], k[1], k[2], k[3]);
    if (k[0] + k[1] > 0.05) {
      o.bumper.scale.x = 1 - (k[0] + k[1]) / (o.L + 0.6); o.bumper.position.x = (k[1] - k[0]) / 2;
      o.front.position.x = -k[0]; o.rear.position.x = k[1];
    }
    o.headBroken = k[0] > 2.2; o.tailBroken = k[1] > 2.2;
    if (o.crack) o.crack.visible = k[0] > 1.6 || wr || c.hp < c.s.hp * 0.4;
    // indicators: c.blink = -1 left, 1 right, 2 hazards; wrecked cars put their hazards on for a while
    const bl = wr ? (c.wreckT < 30 ? 2 : 0) : c.blink || 0, on = bl && Math.floor(time * 3) % 2 === 0, dead = o.headBroken && o.tailBroken;
    o.blL.emissiveIntensity = on && (bl === -1 || bl === 2) && !dead ? 4 : 0;
    o.blR.emissiveIntensity = on && (bl === 1 || bl === 2) && !dead ? 4 : 0;
  }
  function updateCars(dt, n01, time) {
    const seen = carsSeen, tgt = cam3.tgt, cops = copList;
    seen.clear(); cops.length = 0;
    const allCars = G.net && G.net.peers.size ? G.cars.concat(G.net.cars()) : G.cars;
    for (const c of allCars) {
      if (Math.abs(c.x - tgt.x) > 1700 || Math.abs(c.y - tgt.z) > 1700) continue;
      seen.add(c);
      let o = carMeshes.get(c); if (!o) { o = buildCar(c); carMeshes.set(c, o); }
      if (o.color !== c.color || o.wrecked !== c.wrecked) { o.color = c.color; o.wrecked = c.wrecked; o.paint.color.set(c.wrecked ? "#262626" : c.color); o.paint.roughness = c.wrecked ? 1 : 0.32; }
      o.root.position.set(c.x, o.heli ? c.z : c.z * 0.9, c.y); o.root.rotation.y = -c.a;
      o.blob.position.y = 0.45 - c.z * 0.9; o.blob.visible = c.z < 120;
      if (o.heli || o.boat) { updateCraft(c, o, dt, time); continue; }
      if (o.details) { const far = Math.abs(c.x - tgt.x) + Math.abs(c.y - tgt.z) > (o.far ? 480 : 560); if (far !== o.far) { o.far = far; for (const m of o.details) m.visible = !far; } }
      // a parked car that has come to rest needs nothing: its matrices are frozen until someone drives or hits it
      const sig = c.hp + (c.crushV || 0) * 1e3 + (c.wrecked ? 1e6 : 0) + (c.blink || 0) * 1e7 + c.x * 3.1 + c.y * 7.7 + c.a * 13; // anything that changes how the car looks, or moves it, wakes it up
      const still = sig === o.sig && !c.driver && c.speed < 0.5 && c.z === 0 && c !== P.car && !c.towed && !c.siren && !c.beacon && !(c.wrecked && c.wreckT < 31) && !(o.occ && o.occ.size);
      o.sig = sig;
      if (still) {
        if (o.stillN > 40) {
          if (!o.frozen) { o.frozen = true; o.cone.visible = false; o.head.emissiveIntensity = o.headBroken ? 0 : 0.1; o.tail.emissiveIntensity = c.wrecked || o.tailBroken ? 0 : 0.1; if (o.blL) o.blL.emissiveIntensity = o.blR.emissiveIntensity = 0; o.root.updateMatrixWorld(true); o.root.matrixWorldAutoUpdate = false; }
          continue;
        }
        o.stillN = (o.stillN || 0) + 1;
      } else { o.stillN = 0; if (o.frozen) { o.frozen = false; o.root.matrixWorldAutoUpdate = true; } }
      const vF = c.vF || 0;
      o.spin += (vF / 3.8) * dt * (c === P.car ? G.TRUE_SCALE : 1); for (const w of o.wheels) w.rotation.z = -o.spin;
      for (const s of o.steer) s.rotation.y += (-c.ctrl.s * 0.45 - s.rotation.y) * Math.min(1, dt * 10);
      const acc = (vF - o.pvF) / Math.max(dt, 1e-3); o.pvF = vF;
      const yawRate = angDiff(o.pa, c.a) / Math.max(dt, 1e-3); o.pa = c.a; // turning one way rolls the body out the other, braking dips the nose
      const tp = c.z > 0 ? clamp(c.vz * 0.0009, -0.35, 0.35) : clamp(acc * 0.0005, -0.045, 0.035);
      const tr = c.z > 0 ? 0 : clamp(-vF * yawRate * 0.0008, -0.075, 0.075);
      if (o.bike) { // two wheels lean into the corner; a parked bike rests on its side stand
        const lean = !c.driver ? 0.2 : c.z > 0 ? 0 : clamp(-c.ctrl.s * Math.min(1, Math.abs(vF) / 260) * 0.62 - (c.slip || 0) * 0.0006 * Math.sign(c.ctrl.s), -0.62, 0.62);
        o.roll += (lean - o.roll) * Math.min(1, dt * (c.driver ? 5 : 2));
        const wl = !o.pedal && c.driver && c.z === 0 ? clamp(acc * 0.00011, 0, 0.16) : c.z > 0 ? clamp(c.vz * 0.0006, -0.2, 0.2) : 0;
        o.pitch += (wl - o.pitch) * Math.min(1, dt * 5);
        if (o.crank) o.crank.rotation.z = -o.spin * 0.6;
      } else {
        // the body sits on springs and dampers: it leans, overshoots a little and settles (about 1.7 Hz, like a road car),
        // squats when it lands and shivers over rough ground
        const st = Math.min(dt, 1 / 30), sf = o.soft || 1, K = 120, D = 12;
        o.pitchV = (o.pitchV || 0) + ((tp * sf - o.pitch) * K - (o.pitchV || 0) * D) * st; o.pitch += o.pitchV * st;
        o.rollV = (o.rollV || 0) + ((tr * sf - o.roll) * K - (o.rollV || 0) * D) * st; o.roll += o.rollV * st;
        let hv = o.heaveV || 0, hh = o.heave || 0;
        if (o.pz > 0 && c.z === 0) hv -= Math.min(26, 6 + o.pz * 0.5) * sf;                       // landing: the springs compress
        if (c === P.car && c.z === 0 && c.speed > 20) hv += (Math.random() - 0.5) * (c.speed * 0.012 + (1 - (c.surf || 1)) * 55) * sf; // road texture
        hv += (-hh * 150 - hv * 13) * st; hh = clamp(hh + hv * st, -1.7, 1.1);
        o.heaveV = hv; o.heave = hh; o.pz = c.z; o.tilt.position.y = hh;
        o.pitch = clamp(o.pitch, -0.4, 0.4); o.roll = clamp(o.roll, -0.16, 0.16);
      }
      o.tilt.rotation.set(o.roll, 0, o.pitch);
      if (c.wrecked) o.tilt.rotation.set(o.bike ? 1.4 : 0.12, 0, -0.05);
      if (!o.bike) updateDamage(c, o, dt, time);
      if (o.bike || c === P.car || c.driver === "remote" || o.occ) updateOccupants(c, o, dt);
      const driven = !!c.driver && !c.wrecked;
      o.head.emissiveIntensity = o.headBroken ? 0 : driven ? 0.6 + n01 * 3 : 0.1;
      o.tail.emissiveIntensity = c.wrecked || o.tailBroken ? 0 : c.braking ? 4 : driven ? 0.4 + n01 * 1.2 : 0.1;
      o.cone.material.opacity = driven && n01 > 0.15 && !o.headBroken ? n01 * (0.6 - wet * 0.3) : 0; // a wet road swallows the beam
      o.cone.visible = o.cone.material.opacity > 0;
      if (o.red) { const lit = c.siren || c.beacon, on = lit && Math.floor(time * (o.amber ? 4 : 8)) % 2 === 0; o.red.emissiveIntensity = lit ? (on ? 5 : 0.2) : 0; o.blue.emissiveIntensity = lit ? (!on ? 5 : 0.2) : 0; if (c.siren) cops.push(c); }
    }
    for (const [c, o] of carMeshes) if (!seen.has(c)) { scene.remove(o.root); o.root.traverse((m) => { if (m.isMesh && m.material.dispose && m.material !== o.paint) { /* shared mats kept */ } }); o.paint.dispose(); envMats.delete(o.paint); o.head.dispose(); o.tail.dispose(); if (o.blL) { o.blL.dispose(); o.blR.dispose(); }
      for (const m of [o.head, o.tail, o.blL, o.blR, o.red, o.blue]) if (m) ambMats.delete(m);
      carMeshes.delete(c); }
    cops.sort((a, b) => dist(a.x, a.y, tgt.x, tgt.z) - dist(b.x, b.y, tgt.x, tgt.z));
    sirenLights.forEach((l, i) => { const c = cops[i]; if (!c) { l.intensity = 0; return; } const on = Math.floor(time * 8) % 2 === 0; l.color.set(on ? 0xff2040 : 0x2070ff); l.intensity = 900 * (0.4 + n01); l.position.set(c.x, 26, c.y); });
    const pc = P.car;
    if (pc && n01 > 0.1 && !pc.wrecked) { const fx = Math.cos(pc.a), fy = Math.sin(pc.a); let hit = 220; for (let d = 25; d < 220; d += 15) { if (W.groundAt(pc.x + fx * d, pc.y + fy * d)[0] > 6) { hit = d; break; } }
      playerSpot.intensity = (G.UK ? 1200 : 3500) * n01 * Math.min(1, Math.max(0.08, (hit - 20) / 160)); playerSpot.position.set(pc.x + fx * 20, 9 + pc.z, pc.y + fy * 20); playerSpot.target.position.set(pc.x + fx * 220, 0, pc.y + fy * 220); }
    else playerSpot.intensity = 0;
  }
  // ----- people -----
  const rigs = new Map(), peopleSeen = new Set(), carsSeen = new Set(), copList = [];
  function rigFor(key, outfit, role) {
    let r = rigs.get(key);
    if (r && r.outfitKey !== outfit) { if (r.real) G.people.detach(r); scene.remove(r.root); rigs.delete(key); r = null; }
    if (!r) { const o = typeof outfit === "string" ? JSON.parse(outfit) : outfit; r = HM().build(o); r.outfitKey = typeof outfit === "string" ? outfit : JSON.stringify(outfit); ambientEnv(r.root); scene.add(r.root); rigs.set(key, r); }
    realBody(r, key, role);
    return r;
  }
  // Realistic people (people.js): civilians, gang members, crews and the plain-clothes player get a real human body
  // when they're near the camera; superhero suits keep their own models. The cast streams in after the game starts.
  const REAL_STYLES = { civ: 1, gang: 1, kai: 1 };
  function realBody(r, key, role) {
    const PE = G.people; if (!PE || !role || !REAL_STYLES[r.style]) return;
    if (!PE.ready) { if (!PE.loading && !PE.failed && G.state.started) PE.load(); return; }
    if (r.seed === undefined) r.seed = key && typeof key === "object" ? (key._pid = key._pid || (key.id != null ? key.id : Math.random() * 1e9 | 0)) : key; // the same person always gets the same body
    const p = r.root.position, d = Math.abs(p.x - cam3.tgt.x) + Math.abs(p.z - cam3.tgt.z);
    if (r.real) { if (d > 560 && role !== "player" && role !== "seat") PE.detach(r); return; }
    if (d < 460 || role === "player" || role === "seat") { const k = role === "player" || role === "seat" ? (PE.has(r.playerKey = r.playerKey || "athletic_man") ? r.playerKey : PE.pick(r.seed, "civ")) : PE.pick(r.seed, role); if (k) PE.attach(r, k, role === "player" || role === "seat"); }
  }
  R.realPeople = () => (G.people ? G.people.active : 0);
  const outfitCache = {}; const heroOutfit = (id) => outfitCache[id] || (outfitCache[id] = JSON.stringify((G.heroes.LIST[id] || G.heroes.LIST.kai).outfit));
  const pedOutfit = (p) => p._of || (p._of = JSON.stringify({ style: "civ", skin: p.skin, shirt: p.shirt, pants: p.pants, hair: p.hair }));
  // People more than ~450 units away are drawn as simple figures (legs that swing, a body, a head): five instanced
  // draw calls for the whole distant crowd instead of 25 per person. Up close they get the full animated model.
  const FAR_MAX = 160;
  let farPeds = null, farN = 0;
  const farD = new THREE.Object3D(), farM = new THREE.Matrix4(), farLeg = new THREE.Matrix4(), farC = new THREE.Color();
  function buildFarPeds() {
    const box = new THREE.BoxGeometry(1, 1, 1), M4 = (x, y, z, sx, sy, sz) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion(), new THREE.Vector3(sx, sy, sz));
    const white = new THREE.Color(1, 1, 1), dark = new THREE.Color(0.2, 0.17, 0.15);
    const leg = mergeParts([{ geo: box, matrix: M4(0, -4.3, 0, 1.9, 8.6, 1.9) }, { geo: box, matrix: M4(0.6, -8.2, 0, 3, 0.9, 1.9), color: dark }, { geo: box, matrix: M4(0, -4, 0, 1.91, 7.6, 1.91), color: white }]); // pivot at the hip, dark shoe
    const body = mergeParts([{ geo: box, matrix: M4(0, 11.9, 0, 2.8, 6.8, 4.7) }, { geo: box, matrix: M4(0, 11.7, 3.1, 1.4, 6.4, 1.4) }, { geo: box, matrix: M4(0, 11.7, -3.1, 1.4, 6.4, 1.4) }]);
    const head = mergeParts([{ geo: new THREE.SphereGeometry(2.1, 10, 8), matrix: M4(0, 17.3, 0, 1, 1.05, 1), color: white }, { geo: new THREE.SphereGeometry(2.3, 10, 6, 0, TAU, 0, Math.PI * 0.52), matrix: M4(-0.25, 17.45, 0, 1, 1.05, 1), color: dark },
      { geo: box, matrix: M4(0, 15.3, 0, 1.2, 1.2, 1.2), color: white }]);
    const mk = (geo, vc) => { const m = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.8, vertexColors: vc }), FAR_MAX); m.frustumCulled = false; m.count = 0; m.setColorAt(0, white); scene.add(m); return m; };
    farPeds = { legL: mk(leg, true), legR: mk(leg, true), body: mk(body, false), head: mk(head, true) };
  }
  R.farPeople = () => farN;
  function farPed(p, time) {
    if (farN >= FAR_MAX) return;
    const i = farN++, f = farPeds, down = p.state === "down", moving = !down && p.state !== "idle" && p.state !== "wait" && p.state !== "curb";
    const cs = p._c3 || (p._c3 = [new THREE.Color(p.pants || "#333"), new THREE.Color(p.shirt || "#888"), new THREE.Color(p.skin || "#c68642")]);
    farD.position.set(p.x, down ? 1.6 : moving ? Math.abs(Math.sin(p.walk || 0)) * 0.35 : 0, p.y); farD.rotation.set(0, -p.a, down ? Math.PI / 2 : 0); farD.updateMatrix();
    f.body.setMatrixAt(i, farD.matrix); f.head.setMatrixAt(i, farD.matrix); f.body.setColorAt(i, cs[1]); f.head.setColorAt(i, cs[2]);
    const sw = moving ? Math.sin(p.walk || 0) * (p.state === "flee" || p.state === "fleeAway" ? 0.85 : 0.5) : 0;
    for (const sd of [-1, 1]) {
      farLeg.makeRotationZ(sw * sd); farLeg.setPosition(0, 8.6, 1.25 * sd); farM.multiplyMatrices(farD.matrix, farLeg);
      const im = sd < 0 ? f.legL : f.legR; im.setMatrixAt(i, farM); im.setColorAt(i, cs[0]);
    }
  }
  function flushFarPeds() {
    for (const k in farPeds) { const im = farPeds[k]; im.count = farN; im.visible = farN > 0; if (farN) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; } }
  }
  // people far from the camera stop casting shadows (each one is ~20 small meshes in the shadow pass)
  function rigLod(r, x, y) {
    const far = Math.abs(x - cam3.tgt.x) + Math.abs(y - cam3.tgt.z) > shadowHalf * 0.9;
    if (r.far === far) return;
    r.far = far; if (!r.casters) { r.casters = []; r.root.traverse((m) => { if (m.isMesh && m.castShadow) r.casters.push(m); }); }
    for (const m of r.casters) m.castShadow = !far;
  }
  function updatePeople(dt, time) {
    const seen = peopleSeen, tgt = cam3.tgt, near = (x, y, r) => Math.abs(x - tgt.x) < r && Math.abs(y - tgt.z) < r;
    seen.clear(); farN = 0; if (G.people) G.people.budget = 1;
    for (const p of G.peds) {
      if (!near(p.x, p.y, 1000)) continue;
      const dC = Math.abs(p.x - tgt.x) + Math.abs(p.y - tgt.z);
      p._far = !p.crew && dC > (p._far ? 420 : 480); // (a little slack so nobody flickers between the two at the boundary)
      if (p._far) { farPed(p, time); tag(p.fare && p.state === "wait" ? "🙋" : p.bubble > 0 && p.state !== "wait" ? "❗" : null, p.x, 30, p.y); continue; }
      seen.add(p); const r = rigFor(p, pedOutfit(p), p.crew ? "medic" : "civ"); rigLod(r, p.x, p.y);
      const st = p.state, a = r.pa || (r.pa = {});
      a.mode = st === "down" ? "down" : st === "flee" || st === "fleeAway" ? "flee" : st === "wait" ? (p.fare ? "wave" : "idle") : st === "curb" || st === "idle" ? "idle" : "walk";
      a.speed = st === "flee" || st === "fleeAway" ? 170 : st === "cross" ? p.speed * 1.2 : st === "wait" || st === "curb" || st === "idle" ? 0 : p.speed;
      a.action = null;
      if (p.crew) { // emergency crews: walk, or work (CPR compressions, holding the hose, hooking up a tow)
        a.mode = p.moving ? "walk" : "idle"; a.speed = p.moving ? p.speed : 0;
        if (!p.moving && p.act) { a.action = { cpr: "pound", kneel: "smoke", hose: "shoot", hook: "zip" }[p.act]; a.actionT = p.act === "cpr" ? (time * 1.7) % 1 : 0.45; }
      }
      HM().animate(r, a, dt); r.root.position.set(p.x, p.crew && !p.moving && (p.act === "cpr" || p.act === "kneel") ? -4.5 : 0, p.y); r.root.rotation.y = -p.a; // kneeling crews
      tag(p.fare && st === "wait" ? "🙋" : p.bubble > 0 && st !== "wait" ? "❗" : null, p.x, 30, p.y);
    }
    for (const e of G.gang) {
      if (!near(e.x, e.y, 1100)) continue;
      seen.add(e); const r = rigFor(e, e._of || (e._of = JSON.stringify(e.outfit)), "gang"); rigLod(r, e.x, e.y);
      HM().animate(r, e.anim, dt); r.root.position.set(e.x, e.z, e.y); r.root.rotation.y = -e.a;
      if (e.state === "webbed") { if (!r.cocoon) { r.cocoon = new THREE.Mesh(new THREE.CylinderGeometry(5, 6, 17, 10), new THREE.MeshStandardMaterial({ color: 0xf2fffd, roughness: 1, transparent: true, opacity: 0.85 })); r.cocoon.position.y = 10; r.root.add(r.cocoon); } r.cocoon.visible = true; }
      else if (r.cocoon) r.cocoon.visible = false;
      if (e.aware && e.state !== "down") tag("🔻", e.x, e.z + 30, e.y);
    }
    // player hero
    if (G.state.started && !P.car && !P.ride) {
      seen.add(P); const r = rigFor(P, heroOutfit(P.hero), "player");
      HM().animate(r, P.anim || { mode: "idle" }, dt);
      r.root.position.set(P.x, P.z || 0, P.y); r.root.rotation.y = -P.a;
      if (P.hitCd > 0.3) r.root.position.x += Math.sin(time * 80) * 0.6;
      // grapple line
      if (P.swing) { const h = new THREE.Vector3(); r.R.hand.getWorldPosition(h); const pa = rope.geometry.attributes.position; pa.setXYZ(0, h.x, h.y, h.z); pa.setXYZ(1, P.swing.x, P.swing.z, P.swing.y); pa.needsUpdate = true; rope.visible = true; }
      else rope.visible = false;
      chargeRing.visible = P.charge > 0.2; if (chargeRing.visible) { chargeRing.position.set(P.x, (P.z || 0) + 0.8, P.y); chargeRing.scale.setScalar(0.6 + P.charge * 1.8); chargeRing.material.opacity = 0.4 + Math.sin(time * 30) * 0.3; }
    } else { rope.visible = false; chargeRing.visible = false; }
    // other online players
    if (G.net && G.net.peers.size) for (const p of G.net.avatars()) {
      if (!near(p.x, p.y, 2500)) continue;
      seen.add(p.key); const r = rigFor(p.key, heroOutfit(p.hero));
      r.root.position.set(p.x, p.z, p.y); r.root.rotation.y = -p.a; HM().animate(r, p.anim, dt);
    }
    flushFarPeds();
    for (const [k, r] of rigs) if (!seen.has(k)) { if (r.real) G.people.detach(r); scene.remove(r.root); rigs.delete(k); }
    if (G.people) G.people.prune(scene);
    if (G.dogs) G.dogs.update(dt, time, scene, cam3.tgt.x, cam3.tgt.z);
    // web projectiles & shockwaves
    while (webMeshes.length < G.webs.length) { const m = new THREE.Mesh(new THREE.SphereGeometry(2.4, 8, 6), new THREE.MeshBasicMaterial({ color: 0xeafffd })); scene.add(m); webMeshes.push(m); }
    webMeshes.forEach((m, i) => { const w = G.webs[i]; m.visible = !!w; if (w) m.position.set(w.x, w.z, w.y); });
    while (shockMeshes.length < G.shocks.length) { const m = new THREE.Mesh(new THREE.RingGeometry(0.8, 1, 48), new THREE.MeshBasicMaterial({ color: 0xffe7a0, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false })); m.rotation.x = -Math.PI / 2; scene.add(m); shockMeshes.push(m); }
    shockMeshes.forEach((m, i) => { const s = G.shocks[i]; m.visible = !!s; if (s) { const k = s.t / 0.7; m.position.set(s.x, s.z + 1, s.y); m.scale.setScalar(20 + k * (90 + s.power * 90)); m.material.opacity = 1 - k; } });
  }
  // ----- floating tags (emoji above heads) -----
  let tagN = 0;
  function tag(icon, x, z, y) {
    if (!icon) return;
    let s = tagPool[tagN];
    if (!s) { s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false })); s.scale.set(12, 12, 1); s.renderOrder = 9; scene.add(s); tagPool.push(s); }
    const t = iconTex(icon); if (s.material.map !== t) { s.material.map = t; s.material.needsUpdate = true; }
    s.visible = true; s.position.set(x, z + Math.sin(G.time * 5 + x) * 1.2, y); tagN++;
  }
  // ----- markers -----
  function marker(i) {
    if (markerPool[i]) return markerPool[i];
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 48), new THREE.MeshBasicMaterial({ transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, toneMapped: false })); ring.rotation.x = -Math.PI / 2; ring.position.y = 1;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false })); disc.rotation.x = -Math.PI / 2; disc.position.y = 0.8;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 24, 1, true), new THREE.MeshBasicMaterial({ map: beamTex, transparent: true, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    const icon = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true })); icon.scale.set(26, 26, 1);
    g.add(ring, disc, beam, icon); scene.add(g);
    return (markerPool[i] = { g, ring, disc, beam, icon });
  }
  function updateMarkers(list, time) {
    markerPool.forEach((m) => (m.g.visible = false));
    list.forEach((m, i) => {
      const o = marker(i), p = (Math.sin(time * 4) + 1) / 2;
      o.g.visible = true; o.g.position.set(m.x, m.z || 0, m.y); // rooftop drop-offs float at roof height
      for (const k of [o.ring, o.disc, o.beam]) k.material.color.set(m.color);
      o.ring.scale.setScalar(m.r * (0.88 + p * 0.12)); o.disc.scale.setScalar(m.r); o.ring.material.opacity = m.dim ? 0.35 : 0.95;
      // the light column is a far-off beacon: up close (or standing in it) it fades to a faint shimmer instead of a wall of colour
      const cd = Math.hypot(camera.position.x - m.x, camera.position.z - m.y), near = clamp((cd - m.r * 1.2) / (m.r * 3 + 260), 0.06, 1);
      const hgt = m.cp ? 260 : 150; o.beam.visible = !m.dim; o.beam.scale.set(m.cp ? m.r * 0.9 : 9, hgt, m.cp ? m.r * 0.9 : 9); o.beam.position.y = hgt / 2; o.beam.material.opacity = (m.cp ? 0.35 : 0.6) * near;
      o.disc.material.opacity = 0.18 * (0.4 + 0.6 * near);
      o.icon.visible = !m.dim; const t = iconTex(m.icon, m.color); if (o.icon.material.map !== t) { o.icon.material.map = t; o.icon.material.needsUpdate = true; }
      o.icon.position.y = 70 + Math.sin(time * 3) * 6;
    });
  }

  // ---------- time of day ----------
  // The real UK map puts the sun where it really is over London at this hour on today's real date (UK clock time,
  // BST in summer), so December days are short with low winter light and June evenings stay bright until ten.
  const ukSunV = { x: 0, y: 1, z: 0, el: 90 };
  R.ukSun = function (h, date) {
    const d = date || new Date(), y0 = Date.UTC(d.getUTCFullYear(), 0, 0), N = Math.floor((d.getTime() - y0) / 864e5), rad = Math.PI / 180;
    const yr = d.getUTCFullYear(), lastSun = (m) => { const e = new Date(Date.UTC(yr, m + 1, 0)); return Date.UTC(yr, m, e.getUTCDate() - e.getUTCDay(), 1); };
    const bst = d.getTime() >= lastSun(2) && d.getTime() < lastSun(9); // last Sunday of March to last Sunday of October
    const decl = 23.44 * rad * Math.sin((2 * Math.PI * (284 + N)) / 365), B = (2 * Math.PI * (N - 81)) / 364;
    const eot = 9.87 * Math.sin(2 * B) - 7.53 * Math.cos(B) - 1.5 * Math.sin(B), lat = 51.507 * rad, lon = -0.1276; // equation of time, minutes
    const ha = (((h - (bst ? 1 : 0)) * 60 + 4 * lon + eot) / 4 - 180) * rad; // hour angle
    const sinEl = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha), el = Math.asin(Math.max(-1, Math.min(1, sinEl)));
    const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI; // from north, clockwise
    ukSunV.x = Math.sin(az) * Math.cos(el); ukSunV.y = Math.sin(el); ukSunV.z = -Math.cos(az) * Math.cos(el); ukSunV.el = el / rad; // +x east, -z north
    return ukSunV;
  };
  R.darkness = function (h) {
    if (G.UK) { const e = R.ukSun(h).el; return Math.max(0, Math.min(1, (5 - e) / 15)) * 0.68; } // full day above 5 degrees, full night below -10
    if (h >= 7.5 && h <= 17.5) return 0;
    if (h > 17.5 && h < 20.5) return ((h - 17.5) / 3) * 0.68;
    if (h >= 20.5 || h <= 4.5) return 0.68;
    return (1 - (h - 4.5) / 3) * 0.68;
  };
  const C = (h) => new THREE.Color(h);
  const SKY = { day: [C(0x3b8cff), C(0xbfe3ff)], dusk: [C(0x2a1b5a), C(0xff7b54)], night: [C(0x03040c), C(0x161c40)] };
  // the real UK map gets a natural grade instead of the neon city's: a paler British sky, an amber (not pink) dusk,
  // and a blue-grey night with neutral bounce light, so pavements are not lit lavender
  if (new URLSearchParams(location.search).get("world") === "uk") { SKY.day = [C(0x5d8fd0), C(0xd6e2ec)]; SKY.dusk = [C(0x37405e), C(0xf0a870)]; SKY.night = [C(0x05070c), C(0x1b2330)]; }
  // scratch objects: the lighting runs every frame and must not allocate
  const L_ = { top: C(0), hor: C(0), grey: C(0), tmp: C(0), dir: new THREE.Vector3(), sdir: new THREE.Vector3(), right: new THREE.Vector3(), up: new THREE.Vector3(), ctr: new THREE.Vector3(), fwd: new THREE.Vector3() };
  const K_ = { ukMoon: C(0x6f7a8a), greyD: C(0x5a6270), greyN: C(0x101420), dusk: C(0xff9a5c), white: C(0xffffff), noon: C(0xfff3e2), moon: C(0x9fb4ff), sunDisc: C(0xfff1c0), sunLow: C(0xff6a3d), sunGlow: C(0xffe2b0), Y: new THREE.Vector3(0, 1, 0) };
  // ---- shadows: one tight box around what the camera is looking at (bigger when flying high), snapped to whole
  // shadow-map texels so the edges do not swim as the camera moves ----
  let shadowHalf = 360, shadowEvery = 1, shadowTick = 0;
  function placeSun(dir) {
    const h = camera.position.y - cam3.tgt.y, half = h < 150 ? 360 : h < 320 ? 560 : h < 600 ? 860 : 1300, sc = sun.shadow.camera;
    if (half !== shadowHalf || sc.right !== half) {
      shadowHalf = half; sc.left = -half; sc.right = half; sc.top = half; sc.bottom = -half; sc.updateProjectionMatrix();
    }
    sun.shadow.normalBias = Math.max(0.3, ((2 * half) / sun.shadow.mapSize.x) * 1.3);
    camera.getWorldDirection(L_.fwd); L_.fwd.y = 0; if (L_.fwd.lengthSq() < 1e-4) L_.fwd.set(1, 0, 0); L_.fwd.normalize();
    L_.ctr.set(cam3.tgt.x + L_.fwd.x * half * 0.45, 0, cam3.tgt.z + L_.fwd.z * half * 0.45);
    const texel = (2 * half) / sun.shadow.mapSize.x;
    L_.right.crossVectors(K_.Y, dir).normalize(); L_.up.crossVectors(dir, L_.right).normalize();
    const cx = Math.round(L_.ctr.dot(L_.right) / texel) * texel, cy = Math.round(L_.ctr.dot(L_.up) / texel) * texel, cz = L_.ctr.dot(dir);
    L_.ctr.set(0, 0, 0).addScaledVector(L_.right, cx).addScaledVector(L_.up, cy).addScaledVector(dir, cz);
    sun.target.position.copy(L_.ctr); sun.position.copy(L_.ctr).addScaledVector(dir, 1500);
    sun.target.updateMatrixWorld(); sun.updateMatrixWorld();
    sun.shadow.needsUpdate = true;
  }
  R.shadowBox = () => shadowHalf;
  function lighting(h, time) {
    const n01 = R.darkness(h) / 0.68, rain = G.weather.rain, us = G.UK ? R.ukSun(h) : null;
    const gloom = Math.max(rain, (G.weather.overcast || 0) * 0.55); // a grey overcast sky dims and greys the light without rain
    const dusk = us ? clamp(1 - Math.abs(us.el - 1.5) / 9, 0, 1) : h > 16.5 && h < 20.5 ? Math.sin(((h - 16.5) / 4) * Math.PI) : h > 4.5 && h < 8 ? Math.sin(((h - 4.5) / 3.5) * Math.PI) : 0;
    const top = L_.top.copy(SKY.day[0]).lerp(SKY.night[0], n01).lerp(SKY.dusk[0], dusk * 0.6), hor = L_.hor.copy(SKY.day[1]).lerp(SKY.night[1], n01).lerp(SKY.dusk[1], dusk * 0.75);
    const grey = L_.grey.copy(K_.greyD).lerp(K_.greyN, n01); top.lerp(grey, gloom * 0.7); hor.lerp(grey, gloom * 0.6);
    const su = skyMat.uniforms;
    su.top.value.copy(top); su.hor.value.copy(hor); su.bot.value.copy(hor).multiplyScalar(0.5);
    const view = QL[qLevel].view; // the lowest quality steps pull the haze in a little: fewer far blocks to draw
    scene.fog.color.copy(hor); scene.fog.near = lerp(700, 300, rain) * view; scene.fog.far = lerp(4200, 2000, rain) * (1 - n01 * 0.25) * view;
    const az = (h / 24) * TAU - Math.PI / 2, el = us ? us.y : Math.sin(((h - 6) / 12) * Math.PI);
    const dayK = us ? clamp(us.y * 4, 0, 1) : clamp(el * 1.6, 0, 1), sunUp = us ? us.el > 0.5 : el > 0.05;
    const dir = L_.dir;
    if (sunUp && us) { const yy = Math.max(0.3, us.y), k = Math.sqrt((1 - yy * yy) / Math.max(1e-4, us.x * us.x + us.z * us.z)); dir.set(us.x * k, yy, us.z * k); } // shadows at most ~3x the height
    else if (sunUp) dir.set(Math.cos(az) * Math.cos(el * 1.2), Math.max(0.25, el), Math.sin(az) * 0.6).normalize(); else dir.set(-0.4, 0.85, 0.35).normalize();
    if (++shadowTick >= shadowEvery) { shadowTick = 0; placeSun(dir); }
    sun.intensity = (sunUp ? 0.4 + dayK * 2.5 : 0.4) * (1 - gloom * 0.6);
    sun.color.copy(sunUp ? K_.noon : K_.moon).lerp(K_.dusk, dusk * 0.7);
    // sky light: with image-based lighting on, the environment map supplies most of the ambient and the hemisphere light just fills in
    hemi.intensity = ((0.35 + dayK * 0.65) * (1 - rain * 0.3)) * (ibl ? 0.55 : 1) + G.state.flash * (G.settings.calm ? 0.4 : 3);
    hemi.color.copy(hor).lerp(K_.white, 0.4); hemi.groundColor.set(n01 > 0.5 ? (G.UK ? 0x1e2228 : 0x2a1840) : 0x5a4e44);
    if (G.UK) hemi.color.lerp(K_.ukMoon, n01 * 0.7);
    renderer.toneMappingExposure = 1.05 + n01 * 0.25;
    stars.material.opacity = n01 * (1 - rain);
    const sd = us ? L_.sdir.set(us.x, Math.max(0.02, us.y), us.z).normalize() : L_.sdir.set(Math.cos(az), Math.max(0.02, el), Math.sin(az) * 0.6).normalize(), vis = el > -0.05;
    sunSprite.visible = vis; sunSprite.position.copy(sd).multiplyScalar(8500); sunSprite.material.color.copy(K_.sunDisc).lerp(K_.sunLow, dusk);
    sunSprite.material.opacity = 1 - gloom * 0.85;
    su.sunDir.value.copy(sd); su.sunCol.value.copy(K_.sunGlow).lerp(K_.sunLow, dusk * 0.8); su.sunK.value = vis ? (1 - gloom * 0.9) * clamp((el + 0.05) * 6, 0, 1) * (0.55 + dusk * 0.9) : 0;
    moonSprite.visible = n01 > 0.3; moonSprite.position.set(-3400, 7400, 3000); moonSprite.material.opacity = n01 * (1 - rain);
    R.sky.position.copy(camera.position);
    if (!vis) sd.set(0, -1, 0);
    updateEnv(frameDt, n01, sd, sun.color, dusk);
    updateWeatherLook(frameDt, n01, hor, dayK);
    for (const m of windowMats) m.emissiveIntensity = n01 * 1.5 + 0.02;
    roomLightU.value = (0.04 + dayK * 0.24) * (1 - rain * 0.4);
    lampMat.emissiveIntensity = n01 * 4.5; poolMat.opacity = n01 * (0.32 - wet * 0.12); // a wet road shows less of the lamp's pool and more of its mirror image
    if (haloMat) { haloMat.opacity = n01 * (0.5 + rain * 0.2); haloMat.size = 18 + rain * 6; } // rain makes the glow around each lamp bigger
    for (const g of signGlows) g.opacity = n01 * 0.6;
    for (const m of neonMats) { const k = n01 > 0.15 ? 0.7 + 0.3 * Math.abs(Math.sin(time * 2 + m.userData.seed)) : 0.35; m.color.copy(m.userData.base).multiplyScalar(k * (n01 > 0.15 ? 1.6 : 1)); }
    groundMat.metalness = rain * 0.2; syncGround();
    seaTex.offset.set(time * 0.004, time * 0.0025);
    return n01;
  }

  // ---------- camera ----------
  function blockedAt(x, y, z) { const [g] = W.groundAt(x, y); return g > z; }
  R.updateCamera = function (dt, attract) {
    if (!isFinite(cam3.pos.x + cam3.pos.y + cam3.pos.z)) cam3.pos.set(0, 0, 0); // a bad frame must not poison the smoothed camera for good
    if (!(isFinite(camera.position.x) && isFinite(camera.position.y) && isFinite(camera.position.z))) { camera.position.set(cam3.tgt.x || 0, 200, (cam3.tgt.z || 0) + 200); if (!isFinite(cam3.tgt.x)) cam3.tgt.set(0, 0, 0); }
    const fc = G.finale && G.finale.cam;
    if (fc) {
      camera.position.set(fc.px, fc.pz, fc.py); camera.lookAt(fc.lx, fc.lz, fc.ly);
      camera.fov = fc.fov; camera.updateProjectionMatrix(); cam3.tgt.set(fc.lx, fc.lz, fc.ly); cam.x = fc.lx; cam.y = fc.ly; return;
    }
    const k = 1 - Math.exp(-dt * 7);
    if (attract && G.UK) { // London title: a slow, low orbit over Trafalgar Square, the map's start point (it sits at 40*64, 40*64 until a game starts)
      const t = G.time * 0.04, cx = 40 * 64, cy = 40 * 64;
      cam3.tgt.set(cx, 0, cy); P.x = cx; P.y = cy; cam.x = cx; cam.y = cy;
      camera.position.set(cx + Math.cos(t) * 520, 170, cy + Math.sin(t) * 520); camera.lookAt(cx, 30, cy);
      camera.fov = 55; camera.updateProjectionMatrix(); return;
    }
    if (attract) {
      const t = G.time * 0.05, cx = 40 * 64 + Math.cos(t) * 1400, cy = 40 * 64 + Math.sin(t * 1.3) * 1200;
      cam3.tgt.set(cx, 0, cy); P.x = cx; P.y = cy; cam.x = cx; cam.y = cy;
      camera.position.set(cx + Math.cos(t * 2) * 700, 420, cy + Math.sin(t * 2) * 700); camera.lookAt(cx, 40, cy);
      camera.fov = 58; camera.updateProjectionMatrix(); return;
    }
    const c = P.car || (P.ride && G.net && G.net.rideCar()), zm = G.state.zoomMul || 1;
    let tx, ty, tz, distc, wantYaw = null, fov = 62;
    const camMode = G.state.camMode || 0;
    if (c && camMode === 2) { // first-person: from the driver's (or passenger's) eyes, inside the car
      const o = carMeshes.get(c);
      if (o) {
        const side = P.ride ? -1 : 1;
        const e = o.eye || (o.bike ? [o.seatX + 2.6, o.seatY + 9.6, 0] : [o.seatX + 1.6, o.seatY + 8.2, -o.Wd * 0.22]);
        // from the car's live state (the mesh is positioned later this frame), plus the body's current pitch/roll
        const fx = Math.cos(c.a), fy = Math.sin(c.a), base = o.heli ? c.z : o.boat ? -1.2 : c.z * 0.9;
        const at = (lx, ly, lz) => new THREE.Vector3(c.x + fx * lx - fy * lz, base + ly + lx * Math.sin(o.pitch) - lz * Math.sin(o.roll), c.y + fy * lx + fx * lz);
        const eye = at(e[0], e[1], e[2] * side), look = at(e[0] + 60, e[1] - 2.2, e[2] * side);
        const lookYaw = clamp(angDiff(c.a, cam3.yaw), -1.2, 1.2) * (G.time - cam3.lastMouse < 1.6 ? 1 : 0); // mouse can glance sideways
        if (lookYaw) { const d = look.clone().sub(eye); d.applyAxisAngle(new THREE.Vector3(0, 1, 0), -lookYaw); look.copy(eye).add(d); } else cam3.yaw = c.a;
        camera.position.copy(eye); camera.near = 0.6; camera.lookAt(look);
        camera.fov = 66 + Math.min(10, c.speed / 60); camera.updateProjectionMatrix();
        cam3.tgt.set(c.x, c.z + 12, c.y); cam3.pos.copy(eye); cam.x = c.x; cam.y = c.y; return;
      }
    }
    if (camera.near !== 2) { camera.near = 2; camera.updateProjectionMatrix(); }
    if (c) {
      const fx = Math.cos(c.a), fy = Math.sin(c.a);
      tx = c.x + fx * c.speed * 0.04; ty = c.y + fy * c.speed * 0.04; tz = 12 + c.z * 0.9;
      distc = (82 + c.speed * 0.06) / zm * (c.s.bike ? 0.72 : c.s.air ? 1.75 : c.s.boat ? 1.15 : 1) * (camMode === 1 ? 1.6 : 1); wantYaw = c.a; if (c.s.bike) tz -= 2;
      if (c.s.air) tz = c.z + 26; if (c.s.boat) tz += 8; if (camMode === 1) tz += 10;
      fov = 62 + Math.min(18, c.speed / 36) + (c.ctrl.boost ? 6 : 0);
    } else {
      tx = P.x; ty = P.y; tz = (P.z || 0) + 15;
      distc = (P.mode === "swing" ? 105 : P.mode === "climb" ? 80 : 66) / zm;
      const sp = Math.hypot(P.vx || 0, P.vy || 0);
      if (sp > 60) { const md = Math.atan2(P.vy, P.vx); if (Math.abs(angDiff(cam3.yaw, md)) < 2.2) wantYaw = md; }
      if (P.mode === "climb" && P.wall) wantYaw = Math.atan2(-P.wall.ny, -P.wall.nx);
      fov = 62 + Math.min(14, sp / 40) + (G.timeScale < 1 ? 10 : 0);
    }
    const mouseRecent = G.time - cam3.lastMouse < 1.6;
    if (wantYaw !== null && !mouseRecent) cam3.yaw += angDiff(cam3.yaw, wantYaw) * Math.min(1, dt * (c ? 3.2 : 1.6));
    if (!mouseRecent) cam3.pitch += ((c ? (c.s.air ? 0.42 : 0.3) : P.mode === "swing" ? 0.35 : 0.28) - cam3.pitch) * Math.min(1, dt * 1.5);
    cam3.tgt.lerp(new THREE.Vector3(tx, tz, ty), c ? 1 : k * 2.2 > 1 ? 1 : k * 2.2);
    const t = cam3.tgt, cp = Math.cos(cam3.pitch), sp2 = Math.sin(cam3.pitch);
    let px = t.x - Math.cos(cam3.yaw) * cp * distc, py = t.z - Math.sin(cam3.yaw) * cp * distc, pz = t.y + sp2 * distc + 6;
    // keep the camera out of buildings
    // if a building sits between the target and the camera: rise over it when it's low enough, otherwise pull in (never closer than 45%)
    for (let i = 1; i <= 12; i++) {
      const f = i / 12, x = lerp(t.x, px, f), y = lerp(t.z, py, f), z = lerp(t.y, pz, f), [g] = W.groundAt(x, y);
      if (g > z) {
        if (g - t.y < 140 && f > 0.25) { pz = Math.max(pz, g + 18 + (pz - z)); }
        else {
          // pull in to just before the wall, then lift the camera so it looks down at the hero instead of jamming into them
          let f2 = Math.max(0.05, f - 1 / 12);
          for (; f2 > 0.05; f2 -= 0.02) if (!blockedAt(lerp(t.x, px, f2), lerp(t.z, py, f2), t.y)) break;
          px = lerp(t.x, px, f2); py = lerp(t.z, py, f2); pz = t.y + 34 + (1 - f2) * 26; break;
        }
      }
    }
    pz = Math.max(pz, W.groundAt(px, py)[0] + 4, 4);
    const desired = new THREE.Vector3(px, pz, py);
    if (cam3.pos.lengthSq() === 0 || cam3.snap) { cam3.pos.copy(desired); cam3.snap = false; } else cam3.pos.lerp(desired, Math.min(1, dt * (c ? 9 + Math.min(9, c.speed / 60) : 10))); // a stiffer follow at speed, so the camera never trails behind
    camera.position.copy(cam3.pos);
    if (cam.shake > 0.1) { camera.position.x += rand(-cam.shake, cam.shake) * 0.4; camera.position.y += rand(-cam.shake, cam.shake) * 0.4; }
    cam.shake *= Math.pow(0.02, dt);
    camera.lookAt(t.x, t.y + 4, t.z);
    cam3.fov += (fov - cam3.fov) * Math.min(1, dt * 3); camera.fov = cam3.fov; camera.updateProjectionMatrix();
    cam.x = t.x; cam.y = t.z;
  };
  R.snapCamera = () => {
    cam3.snap = true; cam3.tgt.set(P.x, (P.z || 0) + 15, P.y);
    if (P.car) { cam3.yaw = P.car.a; return; }
    // on foot: pick the facing whose camera line is clear of buildings (camera sits behind the hero, so test the opposite side)
    const z = (P.z || 0) + 30, base = cam3.yaw;
    for (let k = 0; k < 16; k++) {
      const yaw = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8);
      let clear = true;
      for (const d of [36, 66]) if (blockedAt(P.x - Math.cos(yaw) * d, P.y - Math.sin(yaw) * d, z + 10)) clear = false;
      if (clear) { cam3.yaw = yaw; cam3.pitch = 0.28; return; }
    }
  };

  // ---------- adaptive quality ----------
  // Watches the real frame rate. If the game cannot hold ~55 fps (aiming for 60) it steps down: shadows re-render every 2nd frame,
  // then the resolution drops, then the shadow map halves. When there is headroom again it steps back up, and it
  // backs off for longer each time a step up turns out to be too much. Phone -> Settings can switch it off.
  // ---------- graphics presets (Phone -> Settings) ----------
  // LOW: no film look, 75% resolution, small shadows. MEDIUM: film look, 90% resolution. HIGH: the default.
  // ULTRA: up to 2x resolution, 4K shadows, adaptive quality off. Applied lazily from the frame loop so a loaded save
  // (whose settings arrive after init) gets its preset too.
  let initPR = 1, initShadow = 2048, presetOn = null;
  const PRESETS = { low: { pr: 0.75, sh: 0.5, post: false, auto: true }, med: { pr: 0.9, sh: 1, post: true, auto: true }, high: { pr: 1, sh: 1, post: true, auto: true }, ultra: { pr: 1.35, sh: 2, post: true, auto: false } };
  // The frame loop only keeps the resolution / shadow size in step with the saved preset (so a loaded save gets it).
  // The bloom and adaptive-quality switches change only when the player picks a preset, never behind their back.
  function syncPreset() {
    const id = (G.settings && G.settings.preset) || "high"; if (id === presetOn) return;
    const first = presetOn === null; presetOn = id; if (first && id === "high") return;
    const p = PRESETS[id] || PRESETS.high;
    basePR = Math.min(id === "ultra" && !G.settings.mobile ? 2 : 1.5, initPR * p.pr); baseShadow = Math.round(initShadow * p.sh);
    applyQuality(qLevel);
  }
  R.setPreset = (id) => {
    if (id === "ultra" && G.settings.mobile) id = "low"; // phones never get ultra
    const p = PRESETS[id] || PRESETS.high; G.settings.preset = id; syncPreset();
    if (!G.settings.mobile && (G.settings.post !== false) !== p.post) R.setPost(p.post);
    G.settings.autoQuality = p.auto; applyQuality(p.auto ? qLevel : 0);
  };
  // Each step trades the least visible detail first: shadows re-rendered every 2nd frame and no ambient occlusion,
  // then no multisampling in the film-look pass (on built-in graphics that one alone is worth ~25% of the frame),
  // then lower resolution, then smaller shadows.
  // view: how far the haze (and so the drawing) reaches. On built-in graphics the frame is limited by the CPU sending
  // draw calls, which resolution does not help, so the last steps draw a little less of the far city instead.
  const QL = [{ pr: 1, sh: 1, every: 1, ao: true, msaa: 4, view: 1 }, { pr: 1, sh: 1, every: 2, ao: false, msaa: 4, view: 1 }, { pr: 1, sh: 1, every: 2, ao: false, msaa: 0, view: 1 },
    { pr: 0.85, sh: 1, every: 2, ao: false, msaa: 0, view: 0.85 }, { pr: 0.75, sh: 0.5, every: 3, ao: false, msaa: 0, view: 0.7 }];
  let qLevel = 0, qAcc = 0, qN = 0, qSq = 0, qHold = 4, qGood = 0, qNeed = 12, qLast = 0, qTrial = 0, qFps = 60;
  function applyQuality(l) {
    qLevel = clamp(Math.round(l), 0, QL.length - 1); const q = QL[qLevel];
    shadowEvery = q.every; shadowTick = 99;
    const pr = Math.max(0.6, basePR * q.pr); if (Math.abs(renderer.getPixelRatio() - pr) > 0.01) { renderer.setPixelRatio(pr); R.resize(); }
    const sz = Math.round(baseShadow * q.sh); if (sun.shadow.mapSize.x !== sz) { sun.shadow.mapSize.set(sz, sz); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    if (post) { post.ao = q.ao; if (post.sceneRT.samples !== q.msaa) { post.sceneRT.samples = q.msaa; post.sceneRT.dispose(); } }
  }
  R.quality = () => ({ msaa: post ? post.sceneRT.samples : 0, ao: !!(post && post.ao), level: qLevel, auto: G.settings.autoQuality !== false, pixelRatio: renderer.getPixelRatio(), shadowEvery, shadowMap: sun.shadow.mapSize.x, fps: Math.round(qFps) });
  R.setQuality = (v) => { if (v === "auto") { G.settings.autoQuality = true; qHold = 2; qAcc = qN = qSq = 0; } else { G.settings.autoQuality = false; applyQuality(v); } };
  function autoQuality() {
    const now = performance.now(), ms = now - qLast; qLast = now;
    if (G.settings.autoQuality === false || ms > 250 || ms <= 0 || document.hidden) return; // switched off, or the tab was hidden / stalled
    qAcc += ms; qN++; qSq += ms * ms; if (qAcc < 2000) return;
    const mean = qAcc / qN, fps = 1000 / mean, jitter = Math.sqrt(Math.max(0, qSq / qN - mean * mean));
    qAcc = qN = qSq = 0; qFps = fps;
    if (qTrial > 0) qTrial -= 2;
    if (qHold > 0) { qHold -= 2; return; }
    const capped = fps > 28.5 && fps < 31.5 && jitter < 3; // a steady 30 is a frame-rate cap (battery saver), not a struggling device
    // aim for a full 60: step down below 55 (a 60 Hz screen shows ~59.9 when the game keeps up), step up only on a solid 58+
    if (fps < 55 && !capped && qLevel < QL.length - 1) { if (qTrial > 0) qNeed = Math.min(240, qNeed * 2); applyQuality(qLevel + 1); qHold = 4; qGood = 0; qTrial = 0; }
    else if (fps > 58 && qLevel > 0) { qGood += 2; if (qGood >= qNeed) { applyQuality(qLevel - 1); qHold = 4; qGood = 0; qTrial = 10; } }
    else qGood = 0;
  }

  // ---------- frame ----------
  let warmedPlay = false, lastT = 0, frameDt = 1 / 60, lastN01 = 0, vgEl, flEl, vgV = -1, flV = -1;
  R.draw = function (time, opts = {}) {
    if (!warmedPlay && G.state.mode === "play") { warmedPlay = true; warmShaders(); } // again once the street is populated: people, parked cars, plates
    const dt = clamp(time - lastT, 0, 0.1); lastT = time; frameDt = dt;
    syncPreset(); autoQuality(); uploadQueued(); warmShadows();
    const n01 = lighting(G.state.hour, time); lastN01 = n01;
    tagN = 0; tagPool.forEach((s) => (s.visible = false));
    updateCars(dt, n01, time);
    updatePeople(dt, time);
    updateMarkers(opts.markers || [], time);
    for (const [t, m] of tokenMeshes) { m.visible = !t.got && Math.abs(t.x - cam3.tgt.x) < 1500 && Math.abs(t.y - cam3.tgt.z) < 1500; if (m.visible) { m.rotation.y = time * 2 + t.x; m.position.y = 14 + Math.sin(time * 2 + t.y) * 3; } }
    // helicopter
    const h = G.heli; heliMesh.visible = !!h; heliMesh.userData.cone.visible = false; heliSpot.intensity = 0;
    if (h) {
      heliMesh.position.set(h.x, 230 + Math.sin(time * 0.8) * 8, h.y); heliMesh.rotation.set(0, -h.a, 0.08);
      heliMesh.userData.rotor.rotation.y = time * 30; heliMesh.userData.trotor.rotation.z = time * 40;
      heliMesh.userData.beacon.material.color.set(Math.floor(time * 4) % 2 ? 0xff2040 : 0x2080ff);
      const tg = P.car || P; heliSpot.position.copy(heliMesh.position); heliSpot.target.position.set(tg.x, 0, tg.y); heliSpot.intensity = 3200 * (0.3 + n01);
      const cone = heliMesh.userData.cone, top = heliMesh.position, bot = new THREE.Vector3(tg.x, 0, tg.y), mid = top.clone().add(bot).multiplyScalar(0.5);
      cone.visible = n01 > 0.2; cone.position.copy(mid); cone.scale.set(1, top.distanceTo(bot) / 260, 1); cone.lookAt(bot); cone.rotateX(-Math.PI / 2);
    }
    // fountain spray
    if (R.fountain && Math.random() < 0.6 && Math.abs(R.fountain.x - cam3.tgt.x) < 900 && Math.abs(R.fountain.y - cam3.tgt.z) < 900) G.spawnFx("spark", R.fountain.x + rand(-3, 3), R.fountain.y + rand(-3, 3), { z: 30, vx: rand(-40, 40), vy: rand(-40, 40), vz: rand(80, 140), size: 2.5, life: 0.9, max: 0.9, color: "#bfe9ff" });
    drawFx(); drawRain(dt);
    updateGround(false); updateStatics(dt); updateSignals(dt);
    if (post) post.render(lastN01); else renderer.render(scene, camera);
    // screen-space overlays
    if (vgEl === undefined) { vgEl = document.getElementById("vignette"); flEl = document.getElementById("flash"); }
    if (vgEl) { const sp = P.car ? P.car.speed : Math.hypot(P.vx || 0, P.vy || 0), v = Math.round(clamp(0.55 + (sp - 380) / 600, 0.55, 1) * 50) / 50; if (v !== vgV) { vgV = v; vgEl.style.opacity = v; } }
    if (flEl) { const v = Math.round((G.state.flash || 0) * (G.settings.calm ? 0.15 : 1) * 50) / 50; if (v !== flV) { flV = v; flEl.style.opacity = v; } }
  };
})();
