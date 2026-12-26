import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { VRMLoaderPlugin, VRMUtils } from "@pixiv/three-vrm";

const EMOTION_COLORS = {
  neutral: 0x5ee7ff,
  happy: 0x6dff9e,
  excited: 0xffb347,
  thinking: 0xb28cff,
  concerned: 0xff7a7a,
};

const VRM_EXPRESSIONS = {
  happy: "happy",
  excited: "happy",
  concerned: "sad",
  thinking: "relaxed",
  neutral: null,
};

function mat(color, opts = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.45, metalness: 0.1, ...opts });
}

function glow(color) {
  return new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.6, roughness: 0.3 });
}

/** The built-in "Sahayak bot": a procedural 3D character, so no model download is needed. */
function buildBot() {
  const root = new THREE.Group();
  const head = new THREE.Group();
  root.add(head);

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.6, 48, 32), mat(0xf5f3ff));
  shell.scale.set(1.15, 1, 1);
  head.add(shell);

  const face = new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 32), mat(0x121633, { roughness: 0.2, metalness: 0.4 }));
  face.scale.set(1.1, 0.85, 0.35);
  face.position.z = 0.47;
  head.add(face);

  const eyeMat = glow(EMOTION_COLORS.neutral);
  const eyeGeo = new THREE.CapsuleGeometry(0.06, 0.08, 8, 16);
  const eyes = [-0.18, 0.18].map((x) => {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(x, 0.06, 0.62);
    head.add(eye);
    return eye;
  });

  const mouth = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.12, 8, 16), eyeMat);
  mouth.rotation.z = Math.PI / 2;
  mouth.position.set(0, -0.16, 0.63);
  head.add(mouth);

  const cheekMat = glow(0xff6fa8);
  cheekMat.transparent = true;
  cheekMat.opacity = 0;
  const cheeks = [-0.34, 0.34].map((x) => {
    const cheek = new THREE.Mesh(new THREE.CircleGeometry(0.05, 24), cheekMat);
    cheek.position.set(x, -0.08, 0.6);
    cheek.rotation.y = x > 0 ? 0.5 : -0.5;
    head.add(cheek);
    return cheek;
  });

  const saffron = mat(0xff9933, { metalness: 0.3 });
  for (const x of [-0.7, 0.7]) {
    const ear = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.12, 32), saffron);
    ear.rotation.z = Math.PI / 2;
    ear.position.x = x;
    head.add(ear);
  }

  const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25, 12), mat(0xcfcfe6));
  stalk.position.y = 0.7;
  head.add(stalk);
  const antennaMat = glow(EMOTION_COLORS.neutral);
  const antenna = new THREE.Mesh(new THREE.SphereGeometry(0.07, 24, 16), antennaMat);
  antenna.position.y = 0.85;
  head.add(antenna);

  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.012, 8, 48), glow(0xb28cff));
  ring.position.y = 0.85;
  ring.visible = false;
  head.add(ring);

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.5, 40, 24), mat(0xf5f3ff));
  body.scale.set(1, 0.8, 0.8);
  body.position.y = -0.95;
  root.add(body);

  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.035, 12, 64), mat(0x138808));
  belt.rotation.x = Math.PI / 2;
  belt.position.y = -0.9;
  root.add(belt);

  const badge = new THREE.Mesh(new THREE.CircleGeometry(0.09, 32), glow(EMOTION_COLORS.neutral));
  badge.position.set(0, -0.82, 0.4);
  root.add(badge);

  const hands = [-0.65, 0.65].map((x) => {
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 16), saffron);
    hand.position.set(x, -0.9, 0.1);
    root.add(hand);
    return hand;
  });

  return { root, head, eyes, mouth, cheeks, cheekMat, eyeMat, antenna, antennaMat, ring, hands, badge };
}

export class Avatar {
  constructor(container) {
    this.container = container;
    this.state = "idle";
    this.emotion = "neutral";
    this.mouthLevel = 0;
    this.levelSource = () => 0;
    this.pointer = new THREE.Vector2();
    this.look = new THREE.Vector2();
    this.nextBlink = 2;
    this.blinkT = -1;
    this.vrm = null;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445577, 1.6));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1.5, 2, 3);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x88aaff, 1.2);
    rim.position.set(-2, 1, -2);
    this.scene.add(rim);

    this.bot = buildBot();
    this.scene.add(this.bot.root);
    this._frameBot();

    this.lookTarget = new THREE.Object3D();
    this.scene.add(this.lookTarget);

    window.addEventListener("pointermove", (e) => {
      const r = container.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -(((e.clientY - r.top) / r.height) * 2 - 1));
    });
    new ResizeObserver(() => this._resize()).observe(container);
    this._resize();

    this.clock = new THREE.Clock();
    this.renderer.setAnimationLoop(() => this._tick());
  }

  _frameBot() {
    this.camera.position.set(0, -0.1, 4.6);
    this.camera.lookAt(0, -0.25, 0);
  }

  _resize() {
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setState(state) {
    this.state = state;
  }

  setEmotion(emotion) {
    this.emotion = EMOTION_COLORS[emotion] ? emotion : "neutral";
  }

  /** fn() returns the current speech loudness in 0..1, used for lip-sync. */
  setLevelSource(fn) {
    this.levelSource = fn || (() => 0);
  }

  async loadVRM(url) {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(url);
    const vrm = gltf.userData.vrm;
    if (!vrm) throw new Error("File is not a VRM model");
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons(gltf.scene);
    VRMUtils.rotateVRM0(vrm);

    this.unloadVRM();
    this.vrm = vrm;
    this.scene.add(vrm.scene);
    this.bot.root.visible = false;

    const h = vrm.humanoid;
    h.getNormalizedBoneNode("leftUpperArm")?.rotation.set(0, 0, -1.2);
    h.getNormalizedBoneNode("rightUpperArm")?.rotation.set(0, 0, 1.2);
    if (vrm.lookAt) vrm.lookAt.target = this.lookTarget;

    vrm.update(0);
    const headPos = new THREE.Vector3();
    h.getNormalizedBoneNode("head").getWorldPosition(headPos);
    this.vrmHeadY = headPos.y;
    this.camera.position.set(0, headPos.y - 0.05, 1.3);
    this.camera.lookAt(0, headPos.y - 0.15, 0);
  }

  unloadVRM() {
    if (!this.vrm) return;
    this.scene.remove(this.vrm.scene);
    VRMUtils.deepDispose(this.vrm.scene);
    this.vrm = null;
    this.bot.root.visible = true;
    this._frameBot();
  }

  _blink(dt) {
    this.nextBlink -= dt;
    if (this.nextBlink <= 0 && this.blinkT < 0) {
      this.blinkT = 0;
      this.nextBlink = 2 + Math.random() * 3;
    }
    if (this.blinkT < 0) return 0;
    this.blinkT += dt;
    if (this.blinkT > 0.16) {
      this.blinkT = -1;
      return 0;
    }
    return Math.sin((this.blinkT / 0.16) * Math.PI);
  }

  _tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    const target = this.state === "speaking" ? Math.min(1, this.levelSource() * 1.4) : 0;
    this.mouthLevel += (target - this.mouthLevel) * Math.min(1, dt * 18);

    let lx = this.pointer.x;
    let ly = this.pointer.y;
    if (this.state === "thinking") {
      lx = Math.sin(t * 0.8) * 0.4;
      ly = 0.7;
    }
    this.look.x += (lx - this.look.x) * Math.min(1, dt * 4);
    this.look.y += (ly - this.look.y) * Math.min(1, dt * 4);
    const blink = this._blink(dt);

    if (this.vrm) this._tickVRM(dt, t, blink);
    else this._tickBot(dt, t, blink);

    this.renderer.render(this.scene, this.camera);
  }

  _tickBot(dt, t, blink) {
    const b = this.bot;
    const color = new THREE.Color(EMOTION_COLORS[this.emotion]);
    if (this.state === "listening") color.set(0x6dff9e);
    b.eyeMat.color.lerp(color, dt * 6);
    b.eyeMat.emissive.copy(b.eyeMat.color);
    b.antennaMat.color.copy(b.eyeMat.color);
    b.antennaMat.emissive.copy(b.eyeMat.color);
    b.badge.material.emissive.copy(b.eyeMat.color);

    const bounce = this.emotion === "excited" ? 0.06 : 0.03;
    b.root.position.y = Math.sin(t * 1.6) * bounce;
    b.head.rotation.y = this.look.x * 0.45;
    b.head.rotation.x = -this.look.y * 0.25;
    b.head.rotation.z = this.state === "thinking" ? 0.15 : Math.sin(t * 0.7) * 0.03;

    const happy = this.emotion === "happy" || this.emotion === "excited";
    const wide = this.state === "listening" ? 1.25 : 1;
    const squint = happy ? 0.65 : this.emotion === "concerned" ? 0.8 : 1;
    for (const eye of b.eyes) eye.scale.set(wide, Math.max(0.08, squint * wide * (1 - blink)), 1);
    b.cheekMat.opacity += ((happy ? 0.8 : 0) - b.cheekMat.opacity) * dt * 4;

    const m = this.mouthLevel;
    b.mouth.scale.set(1 + m * 2.2, 1 - m * 0.3, 1);
    if (this.state !== "speaking") b.mouth.scale.set(happy ? 1.3 : 1, happy ? 0.8 : 1, 1);

    const pulse = this.state === "listening" ? 1 + Math.sin(t * 10) * 0.25 : 1;
    b.antenna.scale.setScalar(pulse);
    b.ring.visible = this.state === "thinking";
    b.ring.rotation.x = t * 3;
    b.ring.rotation.y = t * 2;

    const wave = this.state === "speaking" ? Math.sin(t * 6) * 0.08 * (0.5 + m) : 0;
    b.hands[0].position.y = -0.9 + Math.sin(t * 1.6 + 1) * 0.04 + wave;
    b.hands[1].position.y = -0.9 + Math.sin(t * 1.6 + 2) * 0.04 - wave;
  }

  _tickVRM(dt, t, blink) {
    const vrm = this.vrm;
    const em = vrm.expressionManager;
    if (em) {
      em.setValue("aa", this.mouthLevel);
      em.setValue("blink", blink);
      for (const name of ["happy", "sad", "relaxed"]) {
        const want = VRM_EXPRESSIONS[this.emotion] === name ? 0.6 : 0;
        em.setValue(name, (em.getValue(name) ?? 0) + (want - (em.getValue(name) ?? 0)) * dt * 4);
      }
    }
    const spine = vrm.humanoid.getNormalizedBoneNode("spine");
    if (spine) spine.rotation.z = Math.sin(t * 0.9) * 0.02;
    const neck = vrm.humanoid.getNormalizedBoneNode("neck");
    if (neck) {
      neck.rotation.y = this.look.x * 0.3;
      neck.rotation.x = -this.look.y * 0.15;
      neck.rotation.z = this.state === "thinking" ? 0.1 : 0;
    }
    this.lookTarget.position.set(this.look.x * 0.6, this.vrmHeadY + this.look.y * 0.4, 1.3);
    vrm.update(dt);
  }
}
