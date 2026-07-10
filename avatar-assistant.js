/* ============================================================================
 *  MANI · 3D AI AVATAR ASSISTANT
 *  A self-contained, framework-free widget that renders a realistic 3D human
 *  avatar (Ready Player Me GLB) in the bottom-right corner with:
 *    - idle breathing, blinking, subtle head sway
 *    - a "wave + welcome" greeting on first load
 *    - mouse tracking (head + eyes follow the cursor)
 *    - a click-to-open chat panel with a swappable message backend
 *    - talking animation + viseme-based lip sync while it "speaks"
 *    - proper lighting, soft shadow, transparent background
 *    - responsive + performance-aware (pauses when hidden/off-screen)
 *    - light / dark theme aware
 *
 *  ARCHITECTURE (component-style modules inside one IIFE):
 *    CONFIG            – all tunables in one place
 *    loadThreeJS()     – lazy-loads three.js + GLTFLoader from CDN
 *    Scene             – renderer, camera, lights, shadow, resize
 *    Avatar            – model load, bones/morphs, all animation behaviours
 *    AnimationController – per-frame orchestration + state transitions
 *    ChatPanel         – chat UI + swappable sendMessage() backend
 *    Widget            – wires everything together, DOM + lifecycle
 *
 *  INTEGRATION:  add ONE line before </body> in index.html:
 *      <script src="avatar-assistant.js" defer></script>
 *  Everything else (DOM, styles, Three.js) is injected by this file.
 * ========================================================================== */
(function () {
  'use strict';

  /* ---------------------------------------------------------------------------
   * CONFIG — everything you might want to tweak lives here.
   * ------------------------------------------------------------------------ */
  const CONFIG = {
    // Ready Player Me avatar. Swap `avatarUrl` for your own RPM avatar.
    // morphTargets=ARKit gives blink + viseme blendshapes needed for lip sync.
    avatarUrl:
      'https://models.readyplayer.me/64bfa15f0e72c63d7c3934a6.glb' +
      '?morphTargets=ARKit,Oculus%20Visemes&textureAtlas=1024&quality=medium',

    threeVersion: '0.160.0',       // pinned for reproducibility
    greeting: 'Welcome! How can I help you today?',
    greetingDelayMs: 3200,         // wait for the intro splash to clear first

    // Chat backend. Leave proxyUrl empty for safe canned replies (deployable
    // as-is). To use a REAL AI, host a serverless proxy (see README) and put
    // its URL here — the key stays server-side, never in this file.
    proxyUrl: '',

    // Brand
    accent: '#e0a428',
    size: { desktop: 340, mobile: 220 }, // widget px (square)
    ownerEmail: 'maniannam5243@gmail.com',
  };

  // Respect users who prefer no motion / very small screens for the 3D part.
  const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------------------------------------------------------------------------
   * loadThreeJS — lazily pull three.js + GLTFLoader via an ES-module shim so we
   * don't add a build step. Resolves with { THREE, GLTFLoader }.
   * ------------------------------------------------------------------------ */
  function loadThreeJS() {
    return new Promise((resolve, reject) => {
      const v = CONFIG.threeVersion;
      // import-map so bare "three" specifiers resolve inside the module below
      const map = document.createElement('script');
      map.type = 'importmap';
      map.textContent = JSON.stringify({
        imports: {
          three: `https://unpkg.com/three@${v}/build/three.module.js`,
          'three/addons/': `https://unpkg.com/three@${v}/examples/jsm/`,
        },
      });
      document.head.appendChild(map);

      const mod = document.createElement('script');
      mod.type = 'module';
      // Expose the loaded APIs on window so the rest of this (classic) script can use them.
      mod.textContent = `
        import * as THREE from 'three';
        import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
        window.__AV_THREE = { THREE, GLTFLoader };
        window.dispatchEvent(new Event('__av_three_ready'));
      `;
      mod.onerror = () => reject(new Error('Failed to load three.js'));
      window.addEventListener('__av_three_ready', () => resolve(window.__AV_THREE), { once: true });
      document.head.appendChild(mod);

      // hard timeout so we can fall back gracefully if the CDN is blocked
      setTimeout(() => { if (!window.__AV_THREE) reject(new Error('three.js load timeout')); }, 15000);
    });
  }

  /* ---------------------------------------------------------------------------
   * Scene — owns the renderer, camera, lights, and resize handling.
   * Transparent background so it blends into the page in any theme.
   * ------------------------------------------------------------------------ */
  class Scene {
    constructor(THREE, canvas, size) {
      this.THREE = THREE;
      this.canvas = canvas;

      this.renderer = new THREE.WebGLRenderer({
        canvas, antialias: true, alpha: true, // alpha => transparent bg
        powerPreference: 'high-performance',
      });
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

      this.scene = new THREE.Scene();

      // Camera framed on the face/upper body.
      this.camera = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
      this.camera.position.set(0, 1.5, 2.1);
      this.camera.lookAt(0, 1.45, 0);

      this._addLights();
      this.resize(size);
    }

    _addLights() {
      const T = this.THREE;
      // soft ambient so shadows never go pure black in dark theme
      this.scene.add(new T.HemisphereLight(0xffffff, 0x8a7a6a, 0.9));

      // key light with shadows — warm, matches the gold brand
      const key = new T.DirectionalLight(0xfff2d8, 1.5);
      key.position.set(1.4, 3, 2.2);
      key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024);
      key.shadow.camera.near = 0.5; key.shadow.camera.far = 12;
      key.shadow.bias = -0.0005;
      this.scene.add(key);

      // cool rim light for separation from any background
      const rim = new T.DirectionalLight(0xbfd4ff, 0.6);
      rim.position.set(-2, 2, -2);
      this.scene.add(rim);

      // subtle fill from the front
      const fill = new T.DirectionalLight(0xffffff, 0.4);
      fill.position.set(0, 1, 3);
      this.scene.add(fill);

      // invisible ground that only receives the contact shadow
      const ground = new T.Mesh(
        new T.PlaneGeometry(6, 6),
        new T.ShadowMaterial({ opacity: 0.18 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.position.y = 0;
      ground.receiveShadow = true;
      this.scene.add(ground);
    }

    resize(size) {
      this.renderer.setSize(size, size, false);
      this.camera.aspect = 1;
      this.camera.updateProjectionMatrix();
    }

    render() { this.renderer.render(this.scene, this.camera); }
    dispose() { this.renderer.dispose(); }
  }

  /* ---------------------------------------------------------------------------
   * Avatar — loads the GLB, finds the bones + morph targets we need, and
   * exposes behaviours: breathe, blink, look(at), wave(), setTalking().
   * ------------------------------------------------------------------------ */
  class Avatar {
    constructor(THREE) { this.THREE = THREE; this.root = null; this.ready = false; }

    async load(GLTFLoader, url, onProgress) {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url, (e) => {
        if (onProgress && e.total) onProgress(e.loaded / e.total);
      });
      this.root = gltf.scene;
      this.root.traverse((o) => {
        if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; }
        // collect meshes that carry morph targets (face + teeth)
        if (o.morphTargetDictionary) {
          if (!this.morphMeshes) this.morphMeshes = [];
          this.morphMeshes.push(o);
        }
      });

      // grab the bones we animate (RPM uses Mixamo-style names)
      this.bones = {};
      this.root.traverse((o) => {
        if (!o.isBone) return;
        const n = o.name;
        if (n === 'Head') this.bones.head = o;
        else if (n === 'Neck') this.bones.neck = o;
        else if (n === 'Spine2' || n === 'Spine1') this.bones.chest = o;
        else if (n === 'RightArm') this.bones.rArm = o;
        else if (n === 'RightForeArm') this.bones.rForeArm = o;
        else if (n === 'LeftEye') this.bones.lEye = o;
        else if (n === 'RightEye') this.bones.rEye = o;
      });
      // remember arm rest pose so we can return to it after waving
      if (this.bones.rArm) this._rArmRest = this.bones.rArm.rotation.clone();
      if (this.bones.rForeArm) this._rForeArmRest = this.bones.rForeArm.rotation.clone();

      this.root.position.y = 0;    // feet on the ground plane
      this.root.scale.setScalar(1);
      this.ready = true;
      return this.root;
    }

    // set a named morph target influence (safely across all face meshes)
    _morph(name, value) {
      if (!this.morphMeshes) return;
      for (const m of this.morphMeshes) {
        const i = m.morphTargetDictionary[name];
        if (i !== undefined) m.morphTargetInfluences[i] = value;
      }
    }

    // chest breathing — a gentle sinusoidal scale/rotation
    breathe(t) {
      if (this.bones.chest) this.bones.chest.rotation.x = Math.sin(t * 1.5) * 0.015;
    }

    // blink — driven by a timer in the controller; value 0..1 closes lids
    setBlink(v) {
      this._morph('eyeBlinkLeft', v);
      this._morph('eyeBlinkRight', v);
    }

    // head + eyes look toward a normalized target (-1..1)
    look(tx, ty, ease = 0.1) {
      this._lx = (this._lx ?? 0) + ((tx || 0) - (this._lx ?? 0)) * ease;
      this._ly = (this._ly ?? 0) + ((ty || 0) - (this._ly ?? 0)) * ease;
      if (this.bones.head) {
        this.bones.head.rotation.y = this._lx * 0.5;
        this.bones.head.rotation.x = this._ly * 0.3;
      }
      if (this.bones.neck) {
        this.bones.neck.rotation.y = this._lx * 0.25;
      }
      // eyes track a bit more than the head for a lively feel
      const eyeY = this._lx * 0.35, eyeX = this._ly * 0.25;
      if (this.bones.lEye) { this.bones.lEye.rotation.y = eyeY; this.bones.lEye.rotation.x = eyeX; }
      if (this.bones.rEye) { this.bones.rEye.rotation.y = eyeY; this.bones.rEye.rotation.x = eyeX; }
    }

    // wave — animates the right arm through a friendly wave; returns when done
    wave(onDone) {
      if (!this.bones.rArm) { onDone && onDone(); return; }
      this._waveT = 0; this._waving = true; this._waveDone = onDone;
    }

    _updateWave(dt) {
      if (!this._waving) return;
      this._waveT += dt;
      const T = this.THREE, p = Math.min(this._waveT / 2.2, 1); // 2.2s wave
      // raise arm, then oscillate the forearm like a hand-wave
      const raise = Math.sin(Math.min(p, 0.3) / 0.3 * Math.PI / 2); // ease-in raise
      const settle = p > 0.85 ? (p - 0.85) / 0.15 : 0;              // ease back down
      const lift = raise * (1 - settle);
      if (this.bones.rArm) {
        this.bones.rArm.rotation.z = this._rArmRest.z - lift * 1.9;
        this.bones.rArm.rotation.x = this._rArmRest.x - lift * 0.2;
      }
      if (this.bones.rForeArm) {
        const osc = Math.sin(this._waveT * 10) * 0.4 * lift;
        this.bones.rForeArm.rotation.z = this._rForeArmRest.z + osc;
      }
      if (p >= 1) {
        this._waving = false;
        // snap cleanly back to rest
        if (this.bones.rArm) this.bones.rArm.rotation.copy(this._rArmRest);
        if (this.bones.rForeArm) this.bones.rForeArm.rotation.copy(this._rForeArmRest);
        this._waveDone && this._waveDone();
      }
    }

    // talking — cycle a few visemes so the mouth moves while "speaking"
    setTalking(on) { this._talking = on; if (!on) this._resetVisemes(); }
    _resetVisemes() {
      ['viseme_aa', 'viseme_O', 'viseme_E', 'viseme_I', 'viseme_U', 'mouthOpen']
        .forEach((v) => this._morph(v, 0));
    }
    _updateTalk(t) {
      if (!this._talking) return;
      // pseudo lip-sync: blend between mouth-open visemes on a fast noisy curve
      const a = (Math.sin(t * 18) * 0.5 + 0.5);
      const b = (Math.sin(t * 11 + 1.7) * 0.5 + 0.5);
      this._morph('viseme_aa', a * 0.6);
      this._morph('viseme_O', b * 0.4);
      this._morph('mouthOpen', a * 0.35);
    }

    update(dt, t) {
      if (!this.ready) return;
      this.breathe(t);
      this._updateWave(dt);
      this._updateTalk(t);
    }
  }

  /* ---------------------------------------------------------------------------
   * AnimationController — one rAF loop; drives blink timing, look target,
   * and calls avatar.update(). Pauses when tab hidden or widget off-screen.
   * ------------------------------------------------------------------------ */
  class AnimationController {
    constructor(scene, avatar) {
      this.scene = scene; this.avatar = avatar;
      this.clock = new scene.THREE.Clock();
      this.running = false;
      this.look = { x: 0, y: 0 };
      this._nextBlink = 1 + Math.random() * 3;
      this._blinkT = 0; this._blinking = false;
      this._loop = this._loop.bind(this);
    }
    start() { if (!this.running) { this.running = true; this.clock.start(); requestAnimationFrame(this._loop); } }
    stop() { this.running = false; }

    _updateBlink(dt) {
      if (this._blinking) {
        this._blinkT += dt;
        const p = this._blinkT / 0.14;                 // 140ms blink
        const v = p < 0.5 ? p * 2 : Math.max(0, 2 - p * 2);
        this.avatar.setBlink(Math.min(1, v));
        if (p >= 1) { this._blinking = false; this._nextBlink = 2 + Math.random() * 4; }
      } else {
        this._nextBlink -= dt;
        if (this._nextBlink <= 0) { this._blinking = true; this._blinkT = 0; }
      }
    }

    _loop() {
      if (!this.running) return;
      const dt = Math.min(this.clock.getDelta(), 0.05);
      const t = this.clock.elapsedTime;
      if (!prefersReduced) {
        this._updateBlink(dt);
        // idle head sway added to the mouse-look target
        const swayX = Math.sin(t * 0.6) * 0.06;
        const swayY = Math.sin(t * 0.8 + 1) * 0.04;
        this.avatar.look(this.look.x + swayX, this.look.y + swayY);
        this.avatar.update(dt, t);
      }
      this.scene.render();
      requestAnimationFrame(this._loop);
    }
  }

  /* ---------------------------------------------------------------------------
   * ChatPanel — the click-to-open conversation UI.
   * sendMessage() is the ONLY backend touch-point. With no proxyUrl it returns
   * friendly canned replies; with a proxyUrl it POSTs there (key stays server-side).
   * ------------------------------------------------------------------------ */
  class ChatPanel {
    constructor(root, onSpeak) {
      this.onSpeak = onSpeak;            // callback so the avatar "talks"
      this.el = root.querySelector('.av-chat');
      this.log = root.querySelector('.av-log');
      this.form = root.querySelector('.av-form');
      this.input = root.querySelector('.av-input');
      this.form.addEventListener('submit', (e) => { e.preventDefault(); this._submit(); });
    }
    open() { this.el.classList.add('open'); setTimeout(() => this.input.focus(), 300); }
    close() { this.el.classList.remove('open'); }
    toggle() { this.el.classList.contains('open') ? this.close() : this.open(); }

    addMsg(text, who) {
      const m = document.createElement('div');
      m.className = 'av-msg av-' + who;
      m.textContent = text;
      this.log.appendChild(m);
      this.log.scrollTop = this.log.scrollHeight;
      return m;
    }

    async _submit() {
      const text = this.input.value.trim();
      if (!text) return;
      this.input.value = '';
      this.addMsg(text, 'user');
      const typing = this.addMsg('…', 'bot');
      const reply = await this.sendMessage(text);
      typing.remove();
      this.addMsg(reply, 'bot');
      this.onSpeak(reply);               // trigger talking + lip sync
    }

    // ---- SWAPPABLE BACKEND ----
    async sendMessage(text) {
      if (CONFIG.proxyUrl) {
        try {
          const r = await fetch(CONFIG.proxyUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: text }),
          });
          const data = await r.json();
          return data.reply || "Sorry, I didn't catch that.";
        } catch {
          return 'I had trouble reaching the server. You can email Mani at ' + CONFIG.ownerEmail + '.';
        }
      }
      // Safe offline fallback — scripted, no API key, deployable as-is.
      return this._cannedReply(text);
    }

    _cannedReply(text) {
      const q = text.toLowerCase();
      if (/\b(hi|hello|hey|welcome)\b/.test(q)) return "Hi there! I'm Mani's assistant. Ask me about his skills, ERP work, or how to get in touch.";
      if (/\b(erp|business central|dynamics|sap|navision|d365)\b/.test(q)) return 'Mani works across Business Central, Dynamics 365, SAP and Navision — customizing and integrating enterprise systems.';
      if (/\b(3d|cad|plm)\b/.test(q)) return 'Mani builds 3D / CAD & PLM engineering tools — automating geometry and product-data workflows.';
      if (/\b(net|c#|c\+\+|cpp|code|develop|program)\b/.test(q)) return 'Mani specializes in .NET and C++ — from high-performance native code to enterprise backends.';
      if (/\b(hire|available|work|project|contact|email|reach)\b/.test(q)) return "Mani is available for new projects! Email him at " + CONFIG.ownerEmail + ", or use the Contact section below.";
      if (/\b(who|about|you)\b/.test(q)) return "I'm the assistant on Mani's portfolio — a software engineer specializing in .NET, C++, ERP and 3D/CAD.";
      return "Great question! For details, reach Mani at " + CONFIG.ownerEmail + " or scroll to the Contact section.";
    }
  }

  /* ---------------------------------------------------------------------------
   * Widget — builds DOM + styles, boots Three.js, wires all modules together,
   * handles greeting, mouse tracking, resize, visibility, and graceful failure.
   * ------------------------------------------------------------------------ */
  const Widget = {
    async init() {
      this._injectStyles();
      const root = this._injectDOM();
      const canvas = root.querySelector('.av-canvas');
      const loading = root.querySelector('.av-loading');

      // Boot Three.js; if it fails (offline/blocked CDN), degrade to a chat-only bubble.
      let THREE, GLTFLoader;
      try {
        ({ THREE, GLTFLoader } = await loadThreeJS());
      } catch (e) {
        console.warn('[avatar] 3D disabled:', e.message);
        this._degradeToBubble(root);
        return;
      }

      const isMobile = window.matchMedia('(max-width: 640px)').matches;
      const size = isMobile ? CONFIG.size.mobile : CONFIG.size.desktop;

      const scene = new Scene(THREE, canvas, size);
      const avatar = new Avatar(THREE);
      const controller = new AnimationController(scene, avatar);

      // load the model with a progress bar
      try {
        await avatar.load(GLTFLoader, CONFIG.avatarUrl, (p) => {
          root.querySelector('.av-bar').style.width = Math.round(p * 100) + '%';
        });
      } catch (e) {
        console.warn('[avatar] model failed:', e.message);
        this._degradeToBubble(root);
        return;
      }
      scene.scene.add(avatar.root);
      loading.classList.add('hidden');

      controller.start();

      // Chat wiring — talking drives lip sync for a spoken duration
      const chat = new ChatPanel(root, (text) => this._speak(avatar, text));
      root.querySelector('.av-stage').addEventListener('click', () => {
        chat.toggle();
        // little acknowledging nod
        avatar.look(0, -0.2); setTimeout(() => avatar.look(0, 0), 200);
      });
      root.querySelector('.av-close').addEventListener('click', (e) => { e.stopPropagation(); chat.close(); });

      // Mouse tracking — head + eyes follow the cursor (subtle)
      if (!prefersReduced) {
        window.addEventListener('mousemove', (e) => {
          controller.look.x = (e.clientX / window.innerWidth - 0.5) * 1.4;
          controller.look.y = -(e.clientY / window.innerHeight - 0.5) * 1.0;
        }, { passive: true });
      }

      // Greeting: wave + speech bubble once the intro splash has cleared
      const greet = () => {
        avatar.wave(() => {});
        this._speak(avatar, CONFIG.greeting);
        this._bubble(root, CONFIG.greeting);
      };
      const intro = document.getElementById('intro');
      if (intro && !intro.classList.contains('done')) {
        const mo = new MutationObserver(() => {
          if (intro.classList.contains('done')) { mo.disconnect(); setTimeout(greet, 400); }
        });
        mo.observe(intro, { attributes: true, attributeFilter: ['class'] });
        setTimeout(() => { if (!this._greeted) greet(); }, CONFIG.greetingDelayMs + 1500);
      } else {
        setTimeout(greet, CONFIG.greetingDelayMs);
      }
      const _origGreet = greet;

      // Performance: pause the loop when tab hidden or widget scrolled off-screen
      document.addEventListener('visibilitychange', () =>
        document.hidden ? controller.stop() : controller.start());
      if ('IntersectionObserver' in window) {
        new IntersectionObserver(([e]) =>
          e.isIntersecting ? controller.start() : controller.stop(),
        { threshold: 0.01 }).observe(root);
      }

      // Responsive: re-size the renderer on viewport changes
      window.addEventListener('resize', () => {
        const m = window.matchMedia('(max-width: 640px)').matches;
        scene.resize(m ? CONFIG.size.mobile : CONFIG.size.desktop);
      });
    },

    // make the avatar "talk" for a duration proportional to the text length
    _speak(avatar, text) {
      avatar.setTalking(true);
      const ms = Math.min(6000, 900 + text.length * 45);
      clearTimeout(this._speakT);
      this._speakT = setTimeout(() => avatar.setTalking(false), ms);
    },

    // floating speech bubble above the avatar
    _bubble(root, text) {
      this._greeted = true;
      const b = root.querySelector('.av-bubble');
      b.textContent = text;
      b.classList.add('show');
      clearTimeout(this._bubbleT);
      this._bubbleT = setTimeout(() => b.classList.remove('show'), 5200);
    },

    // if 3D can't load, keep a friendly animated chat bubble so the feature still works
    _degradeToBubble(root) {
      root.classList.add('av-fallback');
      root.querySelector('.av-loading').classList.add('hidden');
      const chat = new ChatPanel(root, () => {});
      root.querySelector('.av-stage').addEventListener('click', () => chat.toggle());
      root.querySelector('.av-close').addEventListener('click', (e) => { e.stopPropagation(); chat.close(); });
      setTimeout(() => this._bubble(root, CONFIG.greeting), CONFIG.greetingDelayMs);
    },

    _injectDOM() {
      const root = document.createElement('div');
      root.className = 'av-root';
      root.setAttribute('aria-live', 'polite');
      root.innerHTML = `
        <div class="av-bubble" role="status"></div>
        <div class="av-chat" role="dialog" aria-label="Chat with Mani's assistant">
          <div class="av-chat-head">
            <span class="av-dot"></span> Mani's Assistant
            <button class="av-close" aria-label="Close chat">✕</button>
          </div>
          <div class="av-log"></div>
          <form class="av-form">
            <input class="av-input" type="text" placeholder="Ask me anything…" autocomplete="off" />
            <button class="av-send" aria-label="Send">➤</button>
          </form>
        </div>
        <div class="av-stage" role="button" tabindex="0" aria-label="Open chat assistant">
          <div class="av-loading"><div class="av-track"><div class="av-bar"></div></div><span>Loading assistant…</span></div>
          <canvas class="av-canvas"></canvas>
          <div class="av-hint">💬 Chat</div>
        </div>`;
      document.body.appendChild(root);
      // keyboard: Enter/Space on the stage opens chat
      const stage = root.querySelector('.av-stage');
      stage.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); stage.click(); }
      });
      return root;
    },

    _injectStyles() {
      const s = document.createElement('style');
      s.textContent = `
      .av-root{position:fixed;right:22px;bottom:22px;z-index:9000;
        --av-accent:${CONFIG.accent};
        --av-bg:rgba(255,255,255,.82);--av-fg:#1c1330;--av-border:rgba(20,12,40,.12);
        font-family:'Inter',system-ui,sans-serif;}
      @media (prefers-color-scheme: dark){
        .av-root{--av-bg:rgba(28,20,44,.9);--av-fg:#f2eefb;--av-border:rgba(255,255,255,.14);}}
      :root[data-theme="dark"] .av-root{--av-bg:rgba(28,20,44,.9);--av-fg:#f2eefb;--av-border:rgba(255,255,255,.14);}
      :root[data-theme="light"] .av-root{--av-bg:rgba(255,255,255,.82);--av-fg:#1c1330;--av-border:rgba(20,12,40,.12);}

      .av-stage{position:relative;width:${CONFIG.size.desktop}px;height:${CONFIG.size.desktop}px;
        cursor:pointer;filter:drop-shadow(0 20px 40px rgba(60,30,90,.28));
        transition:transform .3s cubic-bezier(.2,.8,.2,1);outline:none;}
      .av-stage:hover{transform:translateY(-4px) scale(1.02);}
      .av-stage:focus-visible{outline:2px solid var(--av-accent);border-radius:20px;}
      .av-canvas{width:100%;height:100%;display:block;}

      .av-hint{position:absolute;bottom:8px;left:50%;transform:translateX(-50%);
        background:var(--av-accent);color:#1a1024;font-weight:700;font-size:.74rem;
        padding:5px 12px;border-radius:999px;box-shadow:0 6px 16px -6px var(--av-accent);
        opacity:0;transition:opacity .3s ease;pointer-events:none;}
      .av-stage:hover .av-hint{opacity:1;}

      .av-loading{position:absolute;inset:0;display:flex;flex-direction:column;gap:10px;
        align-items:center;justify-content:center;color:var(--av-fg);font-size:.82rem;
        transition:opacity .4s ease;}
      .av-loading.hidden{opacity:0;pointer-events:none;}
      .av-track{width:120px;height:4px;border-radius:4px;background:var(--av-border);overflow:hidden;}
      .av-bar{width:0;height:100%;background:var(--av-accent);transition:width .2s ease;}

      .av-bubble{position:absolute;bottom:100%;right:10px;margin-bottom:6px;max-width:250px;
        background:var(--av-bg);color:var(--av-fg);border:1px solid var(--av-border);
        backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
        padding:12px 16px;border-radius:16px 16px 4px 16px;font-size:.9rem;line-height:1.45;
        box-shadow:0 16px 40px -18px rgba(60,30,90,.5);
        opacity:0;transform:translateY(10px) scale(.9);transform-origin:bottom right;
        transition:opacity .4s ease,transform .4s cubic-bezier(.2,.8,.2,1);pointer-events:none;}
      .av-bubble.show{opacity:1;transform:translateY(0) scale(1);}

      .av-chat{position:absolute;bottom:0;right:0;width:340px;max-width:calc(100vw - 44px);
        height:0;overflow:hidden;background:var(--av-bg);border:1px solid var(--av-border);
        backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-radius:20px;
        box-shadow:0 30px 70px -24px rgba(60,30,90,.55);opacity:0;
        transition:height .4s cubic-bezier(.2,.8,.2,1),opacity .3s ease;}
      .av-chat.open{height:440px;opacity:1;}
      .av-chat-head{display:flex;align-items:center;gap:8px;padding:16px 18px;font-weight:700;
        color:var(--av-fg);border-bottom:1px solid var(--av-border);font-size:.95rem;}
      .av-dot{width:9px;height:9px;border-radius:50%;background:#22c55e;box-shadow:0 0 8px #22c55e;}
      .av-close{margin-left:auto;background:none;border:none;color:var(--av-fg);opacity:.6;
        cursor:pointer;font-size:1rem;line-height:1;}
      .av-close:hover{opacity:1;}
      .av-log{height:300px;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:10px;}
      .av-msg{max-width:82%;padding:10px 14px;border-radius:14px;font-size:.88rem;line-height:1.45;
        animation:avPop .3s ease;}
      @keyframes avPop{from{opacity:0;transform:translateY(6px);}to{opacity:1;transform:none;}}
      .av-user{align-self:flex-end;background:var(--av-accent);color:#1a1024;border-bottom-right-radius:4px;}
      .av-bot{align-self:flex-start;background:rgba(128,128,128,.14);color:var(--av-fg);border-bottom-left-radius:4px;}
      .av-form{display:flex;gap:8px;padding:12px;border-top:1px solid var(--av-border);}
      .av-input{flex:1;padding:11px 14px;border-radius:12px;border:1px solid var(--av-border);
        background:rgba(128,128,128,.08);color:var(--av-fg);font-size:.9rem;outline:none;}
      .av-input:focus{border-color:var(--av-accent);}
      .av-send{width:44px;border:none;border-radius:12px;background:var(--av-accent);color:#1a1024;
        font-size:1rem;cursor:pointer;font-weight:700;}
      .av-send:hover{filter:brightness(1.05);}

      /* fallback (no 3D): show a friendly animated orb instead of the canvas */
      .av-fallback .av-canvas,.av-fallback .av-loading{display:none;}
      .av-fallback .av-stage{width:88px;height:88px;border-radius:50%;
        background:radial-gradient(circle at 35% 30%,#f5d47a,var(--av-accent));
        display:flex;align-items:center;justify-content:center;
        animation:avFloat 4s ease-in-out infinite;}
      .av-fallback .av-stage::before{content:'🤖';font-size:2.2rem;}
      .av-fallback .av-hint{bottom:-6px;}
      @keyframes avFloat{0%,100%{transform:translateY(0);}50%{transform:translateY(-8px);}}

      @media (max-width:640px){
        .av-root{right:14px;bottom:14px;}
        .av-stage{width:${CONFIG.size.mobile}px;height:${CONFIG.size.mobile}px;}
        .av-chat{width:calc(100vw - 28px);}
        .av-chat.open{height:60vh;}
        .av-log{height:calc(60vh - 130px);}
      }
      @media (prefers-reduced-motion: reduce){
        .av-fallback .av-stage{animation:none;}
        .av-stage{transition:none;}
      }`;
      document.head.appendChild(s);
    },
  };

  // Boot once the DOM is ready.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => Widget.init());
  } else {
    Widget.init();
  }
})();
