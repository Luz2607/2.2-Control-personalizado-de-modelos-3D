// ==================== main.js ====================
import * as THREE from "three";
import Stats from "three/addons/libs/stats.module.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GUI } from "three/addons/libs/lil-gui.module.min.js";

const manager = new THREE.LoadingManager();

let camera, scene, renderer, stats, loader;
let object;                 // personaje base
let mixer;                  // mixer del personaje base
let currentAction = null;   // acción actual (para crossfade)
let baseClip = null;        // animación base del FBX Dodging (si existe)
const clipCache = {};       // caché de AnimationClips por nombre

// UI mínimas
let wrapEl, bodyEl;

const clock = new THREE.Clock();

// estados / atajos
let orbitControls;
let gridRef;
let wireframeOn = false;
let slowMoOn = false;
let paused = false;
let bgDark = false;
const BG_LIGHT = 0xa0a0a0;
const BG_DARK  = 0x070707;

// Rutas
const FBX_BASE = "models/fbx/";
const BASE_MODEL = "Dodging"; // 👈 base única

// Archivos de animación (sólo clips, mismo esqueleto)
const ANIM_FILES = {
  "Look Over Shoulder": "Look Over Shoulder",
  "Receive Uppercut To The Face": "Receive Uppercut To The Face",
  "Hurricane Kick": "Hurricane Kick",
  "Walk With Rifle": "Walk With Rifle",
  "Breakdance Freeze Var 3": "Breakdance Freeze Var 3",
  "Baseball Hit": "Baseball Hit",
};

// Teclas -> animaciones (fila superior y numpad)
const KEY_TO_ANIM = {
  Digit0: "__BASE__",   Numpad0: "__BASE__", // volver a la base
  Digit1: "Look Over Shoulder",            Numpad1: "Look Over Shoulder",
  Digit2: "Receive Uppercut To The Face",  Numpad2: "Receive Uppercut To The Face",
  Digit3: "Hurricane Kick",                Numpad3: "Hurricane Kick",
  Digit4: "Walk With Rifle",               Numpad4: "Walk With Rifle",
  Digit5: "Breakdance Freeze Var 3",       Numpad5: "Breakdance Freeze Var 3",
  Digit6: "Baseball Hit",                  Numpad6: "Baseball Hit",
};

/* -------------------- Init -------------------- */
init();

function init() {
  const container = document.createElement("div");
  document.body.appendChild(container);

  camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 1, 2000);
  camera.position.set(100, 200, 300);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(BG_LIGHT);
  scene.fog = new THREE.Fog(BG_LIGHT, 200, 1000);

  const hemiLight = new THREE.HemisphereLight(0xffffff, 0x444444, 5);
  hemiLight.position.set(0, 200, 0);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xffffff, 5);
  dirLight.position.set(0, 200, 100);
  dirLight.castShadow = true;
  scene.add(dirLight);

  // ground
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(2000, 2000),
    new THREE.MeshPhongMaterial({ color: 0x999999, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  scene.add(mesh);

  // grid
  gridRef = new THREE.GridHelper(2000, 20, 0x000000, 0x000000);
  gridRef.material.opacity = 0.2;
  gridRef.material.transparent = true;
  scene.add(gridRef);

  loader = new FBXLoader(manager);

  // Cargar SOLO el modelo base
  loadBaseModel(BASE_MODEL);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setAnimationLoop(animate);
  renderer.shadowMap.enabled = true;
  document.body.appendChild(renderer.domElement);

  orbitControls = new OrbitControls(camera, renderer.domElement);
  orbitControls.target.set(0, 100, 0);
  orbitControls.update();
  orbitControls.autoRotate = false;
  orbitControls.autoRotateSpeed = 1.6;

  window.addEventListener("resize", onWindowResize);

  // stats
  stats = new Stats();
  container.appendChild(stats.dom);

  // lil-gui (solo si hay morphs)
  const gui = new GUI({ autoPlace: false });
  document.body.appendChild(gui.domElement);

  // panel UI
  createFixedHowtoPanel();

  // teclado
  window.addEventListener("keydown", (e) => {
    // visual
    switch (e.code) {
      case "KeyV": toggleWireframe(); flash("Wireframe"); return;
      case "KeyL": toggleSlowMo();    flash("Cámara lenta"); return;
      case "KeyG": if (gridRef) gridRef.visible = !gridRef.visible; flash("Grid ON/OFF"); return;
      case "KeyO": if (orbitControls) orbitControls.autoRotate = !orbitControls.autoRotate; flash("Auto-rotar"); return;
      case "KeyP": togglePause();     flash(paused ? "Pausa" : "Reanudar"); return;
      case "KeyB": toggleBackground(); flash("Fondo"); return;
    }
    // animaciones
    const key = KEY_TO_ANIM[e.code] || KEY_TO_ANIM[e.key];
    if (!key) return;
    if (key === "__BASE__") { flash("Animación base"); playBase(); }
    else { flash(`Animación: ${key}`); playAnimation(key); }
  });
}

/* -------------------- Modelo base -------------------- */
function loadBaseModel(baseName) {
  const url = encodeURI(FBX_BASE + baseName + ".fbx");
  console.log("Cargando modelo base:", url);

  loader.load(
    url,
    (group) => {
      if (object) {
        disposeObject(object);
        scene.remove(object);
      }

      object = group;
      scene.add(object);

      mixer = new THREE.AnimationMixer(object);

      // si trae clip base, guardarlo
      if (object.animations && object.animations.length) {
        baseClip = object.animations[0];
        const a = mixer.clipAction(baseClip);
        a.play();
        currentAction = a;
      }

      // sombras
      object.traverse((child) => {
        if (child.isMesh) {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      });
    },
    undefined,
    (err) => {
      console.error("❌ Error cargando modelo base:", url, err);
      alert(`No se pudo cargar el modelo base:\n${url}`);
    }
  );
}

/* -------------------- Animaciones (clips externos) -------------------- */
function playBase() {
  if (!mixer || !baseClip) return;
  crossfadeToClip(baseClip);
}

function playAnimation(animName) {
  if (!mixer || !object) return;

  // en caché
  if (clipCache[animName]) {
    crossfadeToClip(clipCache[animName]);
    return;
  }

  const file = ANIM_FILES[animName];
  if (!file) { console.warn("Animación no mapeada:", animName); return; }

  const url = encodeURI(FBX_BASE + file + ".fbx");
  console.log("Cargando animación:", url);

  loader.load(
    url,
    (animFbx) => {
      const clips = animFbx.animations || [];
      if (!clips.length) {
        alert(`El archivo no contiene animaciones: ${file}.fbx`);
        return;
      }
      const clip = clips[0];
      clipCache[animName] = clip;
      crossfadeToClip(clip);
    },
    undefined,
    (err) => {
      console.error("❌ Error cargando animación:", url, err);
      alert(`No se pudo cargar la animación:\n${url}`);
    }
  );
}

function crossfadeToClip(clip) {
  const nextAction = mixer.clipAction(clip);
  nextAction.reset().setLoop(THREE.LoopRepeat, Infinity);
  const fade = 0.25;

  if (currentAction && currentAction !== nextAction) currentAction.fadeOut(fade);
  nextAction.fadeIn(fade).play();
  currentAction = nextAction;

  mixer.timeScale = paused ? 0.0 : (slowMoOn ? 0.35 : 1.0);
}

/* -------------------- Utilidades -------------------- */
function disposeObject(root) {
  root.traverse((child) => {
    if (child.isSkinnedMesh) child.skeleton?.dispose?.();
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => { if (m?.map) m.map.dispose(); m?.dispose?.(); });
    }
    if (child.geometry) child.geometry.dispose();
  });
}

function toggleWireframe() {
  wireframeOn = !wireframeOn;
  if (!object) return;
  object.traverse((ch) => {
    if (ch.isMesh) {
      const mats = Array.isArray(ch.material) ? ch.material : [ch.material];
      mats.forEach((m) => { if (m) m.wireframe = wireframeOn; });
    }
  });
}
function toggleSlowMo() {
  slowMoOn = !slowMoOn;
  if (mixer && !paused) mixer.timeScale = slowMoOn ? 0.35 : 1.0;
}
function togglePause() {
  paused = !paused;
  if (mixer) mixer.timeScale = paused ? 0.0 : (slowMoOn ? 0.35 : 1.0);
}
function toggleBackground() {
  bgDark = !bgDark;
  const col = bgDark ? BG_DARK : BG_LIGHT;
  scene.background.setHex(col);
  if (scene.fog) scene.fog.color.setHex(col);
}

/* -------------------- Panel fijo de instrucciones -------------------- */
function createFixedHowtoPanel() {
  const panel = document.createElement("div");
  panel.id = "fixed-howto";
  panel.style.cssText = `
    position:fixed; top:80px; right:18px; width:320px;
    background:rgba(15,17,22,0.92);
    color:#fff; padding:16px 18px; border-radius:12px;
    box-shadow:0 10px 30px rgba(0,0,0,.45), inset 0 0 0 1px rgba(255,255,255,.06);
    font:14px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    z-index:30; pointer-events:none; backdrop-filter: blur(4px);
  `;
  panel.innerHTML = `
    <div style="font-weight:700;letter-spacing:.3px;margin-bottom:12px;">🎮 Instrucciones</div>
    <div style="margin-bottom:12px;"><b>Base</b> — Dodging (0 para volver)</div>
    <div style="height:1px;background:linear-gradient(90deg,transparent,#8aa0ff,transparent);margin:10px 0;"></div>
    <div style="margin-bottom:12px;">
      <div><b>1</b> — Look Over Shoulder</div>
      <div><b>2</b> — Receive Uppercut To The Face</div>
      <div><b>3</b> — Hurricane Kick</div>
      <div><b>4</b> — Walk With Rifle</div>
      <div><b>5</b> — Breakdance Freeze Var 3</div>
      <div><b>6</b> — Baseball Hit</div>
    </div>
    <div style="height:1px;background:linear-gradient(90deg,transparent,#8aa0ff,transparent);margin:10px 0;"></div>
    <div style="opacity:.95;">
      <div><b>V</b> — Wireframe</div>
      <div><b>L</b> — Cámara lenta</div>
      <div><b>G</b> — Grid</div>
      <div><b>O</b> — Auto-rotar cámara</div>
      <div><b>P</b> — Pausa</div>
      <div><b>B</b> — Fondo claro/oscuro</div>
    </div>
  `;
  document.body.appendChild(panel);
}

/* -------------------- Aviso visual al pulsar tecla -------------------- */
function flash(msg) {
  let el = document.getElementById("flash-key");
  if (!el) {
    el = document.createElement("div");
    el.id = "flash-key";
    el.style.cssText = `
      position:fixed;top:14px;right:14px;z-index:50;
      background:rgba(0,0,0,.75);color:#fff;border-radius:10px;
      padding:8px 12px;font:12px/1.2 system-ui;pointer-events:none;
      transition:opacity .25s ease;
    `;
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.opacity = "1";
  clearTimeout(el._t);
  el._t = setTimeout(() => (el.style.opacity = "0"), 900);
}

/* -------------------- Render loop -------------------- */
function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
}

function animate() {
  const delta = clock.getDelta();
  if (mixer) mixer.update(delta);
  if (orbitControls) orbitControls.update();
  renderer.render(scene, camera);
  stats.update();
}
