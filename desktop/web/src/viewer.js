// 3D 화면 담당: 장면, 카메라, GLB 불러오기, 애니메이션, 기즈모.
// 안드로이드판 web/src/viewer.js 에서 가져와 기즈모(방향 축, 이동·회전·크기)를 더했다.
import {
  AnimationMixer, Box3, CanvasTexture, Color, Euler, DirectionalLight, GridHelper, Group,
  LoopRepeat, NeutralToneMapping, PerspectiveCamera, PMREMGenerator, Scene,
  SkeletonHelper, SpriteMaterial, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { ViewHelper } from 'three/examples/jsm/helpers/ViewHelper.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

export const BACKGROUNDS = { dark: 0x1d2024, gray: 0x6f747b, light: 0xe9ebee };
const TEXTURE_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
  'alphaMap', 'bumpMap', 'lightMap', 'clearcoatMap', 'clearcoatNormalMap',
  'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularMap',
  'specularColorMap', 'specularIntensityMap', 'transmissionMap', 'thicknessMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap',
];

export class ModelError extends Error {}

export class Viewer {
  constructor(canvas, { context, libsPath = 'libs/', onFrame, onTransform, pixelRatio } = {}) {
    this.canvas = canvas;
    this.onFrame = onFrame || (() => {});
    this.onTransform = onTransform || (() => {});
    this.libsPath = libsPath;
    this.fixedPixelRatio = pixelRatio;

    this.renderer = new WebGLRenderer({
      canvas, context, antialias: true, powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(pixelRatio ?? Math.min(globalThis.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;

    this.scene = new Scene();
    this.scene.background = new Color(BACKGROUNDS.dark);
    this.camera = new PerspectiveCamera(40, 1, 0.01, 100);
    this.camera.position.set(1, 0.6, 2);

    this._buildEnvironment();
    this.key = new DirectionalLight(0xffffff, 1.2);
    this.scene.add(this.key, this.key.target);

    // 방향 축: 화면을 돌리는 OrbitControls 보다 먼저 눌림을 받아야 해서 앞에 만든다.
    this.compass = new ViewHelper(this.camera, canvas);
    this.compass.setLabels('X', 'Y', 'Z');
    this.compass.setLabelStyle('bold 26px "Segoe UI", system-ui, sans-serif', '#10131a', 15);
    for (const [axis, color] of [['X', '#ff4466'], ['Y', '#88ff44'], ['Z', '#4488ff']]) {
      const dot = this.compass[`_neg${axis}AxisHelper`];
      dot.material = new SpriteMaterial({ map: ring(color), toneMapped: false });
    }
    canvas.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.settings.compass || !this.root) return;
      this._settle();
      this.compass.center.copy(this.controls.target);
      if (!this.compass.handleClick(e)) return;
      e.stopImmediatePropagation();
      this.dirty = true;
    }, true);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.zoomToCursor = true;
    this.controls.autoRotateSpeed = 1.6;
    this.controls.addEventListener('change', () => { this.dirty = true; });

    // 기즈모가 움직이는 것은 pivot, 모델은 holder 안에 원래 자리 그대로 둔다.
    this.pivot = new Group();
    this.holder = new Group();
    this.pivot.add(this.holder);
    this.scene.add(this.pivot);
    this.home = new Vector3();
    this.gizmo = new TransformControls(this.camera, canvas);
    this.gizmo.enabled = false;
    this.gizmo.addEventListener('change', () => { this.dirty = true; });
    this.gizmo.addEventListener('objectChange', () => {
      // 크기를 0 아래로 끌면 모델이 뒤집히므로 막는다.
      const s = this.pivot.scale;
      s.set(Math.max(s.x, 0.01), Math.max(s.y, 0.01), Math.max(s.z, 0.01));
      this.onTransform(this.transform);
    });
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.controls.enabled = !e.value;
      if (!e.value && this.root) this._measure();
    });
    this.gizmoMode = null;
    this.scene.add(this.gizmo.getHelper());
    this.last = 0;
    this.settings = { grid: true, wireframe: false, skeleton: false, autoRotate: false, compass: true, background: 'dark', exposure: 1 };
    this.insets = { top: 0, bottom: 0 };
    this.size = new Vector2(1, 1);
    this.radius = 1;
    this.center = new Vector3();
    this.playing = false;
    this.speed = 1;
    this.dirty = true;
    this._serial = 0;
  }

  _buildEnvironment() {
    this.env?.dispose();
    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.env = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.8;
    room.dispose();
    pmrem.dispose();
  }

  // WebGL 컨텍스트가 되살아나면 환경광 렌더 타깃만 다시 만들면 된다.
  contextRestored() {
    this._buildEnvironment();
    this.dirty = true;
  }

  _loader() {
    if (!this.gltfLoader) {
      this.draco = new DRACOLoader().setDecoderPath(this.libsPath + 'draco/gltf/');
      this.ktx2 = new KTX2Loader().setTranscoderPath(this.libsPath + 'basis/').detectSupport(this.renderer);
      this.gltfLoader = new GLTFLoader()
        .setDRACOLoader(this.draco).setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
    }
    return this.gltfLoader;
  }

  // buffer: ArrayBuffer. 새 파일을 다 읽은 뒤에야 이전 모델을 치운다.
  async load(buffer) {
    const serial = ++this._serial;
    checkHeader(buffer);
    const gltf = await this._loader().parseAsync(buffer, '');
    const root = gltf.scene || gltf.scenes[0];
    if (!root) throw new ModelError('파일 안에 장면이 없어요.');
    if (serial !== this._serial) { disposeTree(root); return null; }

    this.clear();
    this.root = root;
    this.clips = gltf.animations || [];
    this.holder.add(root);
    root.traverse((o) => {
      // 움직이는 캐릭터가 처음 자세 기준으로 잘려 나가지 않게 한다.
      if (o.isSkinnedMesh) o.frustumCulled = false;
    });
    this._placePivot(new Vector3());
    this.applySettings({});
    if (this.clips.length) this.selectClip(this._defaultClip());
    this._measure();
    this._placePivot(this._pivotPoint());
    this.setGizmo(this.gizmoMode);
    this._buildGrid();
    this.resetView();
    this.info = this._collectInfo(gltf);
    return this.info;
  }

  clear() {
    this.mixer?.stopAllAction();
    if (this.mixer && this.root) this.mixer.uncacheRoot(this.root);
    this.mixer = this.action = null;
    this.playing = false;
    this._setSkeleton(false);
    if (this.root) { this.holder.remove(this.root); disposeTree(this.root); }
    this.root = null;
    this.clips = [];
    this.renderer.renderLists.dispose();
    this.dirty = true;
  }

  // 기즈모 자리: 파일의 원점. 원점이 모델에서 멀리 떨어져 있으면 모델 한가운데.
  _pivotPoint() {
    const near = this.box.clone().expandByScalar(this.radius * 0.5);
    return near.containsPoint(new Vector3()) ? new Vector3() : this.center.clone();
  }

  _placePivot(point) {
    this.home.copy(point);
    this.pivot.position.copy(point);
    this.pivot.rotation.set(0, 0, 0);
    this.pivot.scale.set(1, 1, 1);
    this.holder.position.copy(point).negate();
    this.pivot.updateMatrixWorld(true);
  }

  // mode: null(끔), 'translate', 'rotate', 'scale'
  setGizmo(mode) {
    this.gizmoMode = mode;
    if (mode && this.root) {
      this.gizmo.setMode(mode);
      this.gizmo.attach(this.pivot);
      this.gizmo.enabled = true;
    } else {
      this.gizmo.detach();
      this.gizmo.enabled = false;
    }
    this.dirty = true;
  }

  setSnap(on) {
    this.gizmo.setTranslationSnap(on ? (this.gridCell || 1) / 2 : null);
    this.gizmo.setRotationSnap(on ? Math.PI / 12 : null);
    this.gizmo.setScaleSnap(on ? 0.1 : null);
  }

  get transform() {
    const e = new Euler().setFromQuaternion(this.pivot.quaternion);
    return {
      move: this.pivot.position.clone().sub(this.home).toArray(),
      rotate: [e.x, e.y, e.z].map((v) => (v * 180) / Math.PI),
      scale: this.pivot.scale.toArray(),
    };
  }

  resetTransform() {
    this._placePivot(this.home.clone());
    if (this.root) this._measure();
    this.onTransform(this.transform);
    this.dirty = true;
  }

  _defaultClip() {
    const i = this.clips.findIndex((c) => /idle|wait|stand/i.test(c.name));
    return i < 0 ? 0 : i;
  }

  selectClip(index) {
    const clip = this.clips[index];
    if (!clip) return;
    this.mixer ??= new AnimationMixer(this.root);
    this.mixer.stopAllAction();
    this.clipIndex = index;
    this.action = this.mixer.clipAction(clip).setLoop(LoopRepeat, Infinity);
    this.action.play();
    this.mixer.setTime(0);
    this.playing = true;
    this.dirty = true;
  }

  get duration() { return this.action ? this.action.getClip().duration : 0; }
  get time() { return this.action ? this.action.time : 0; }

  seek(t) {
    if (!this.action) return;
    this.action.time = Math.min(Math.max(t, 0), Math.max(this.duration - 1e-4, 0));
    this.mixer.update(0);
    this.dirty = true;
  }

  _measure() {
    this.root.updateWorldMatrix(true, true);
    const box = new Box3();
    this.root.traverse((o) => {
      if (!o.isMesh && !o.isPoints && !o.isLine) return;
      if (o.isSkinnedMesh) o.computeBoundingBox();
      box.expandByObject(o);
    });
    if (box.isEmpty() || !isFinite(box.min.x) || !isFinite(box.max.x)) box.set(new Vector3(-0.5, 0, -0.5), new Vector3(0.5, 1, 0.5));
    this.box = box;
    box.getCenter(this.center);
    this.radius = Math.max(box.getSize(new Vector3()).length() / 2, 1e-5);
    const r = this.radius;
    this.key.position.copy(this.center).add(new Vector3(r * 2, r * 3, r * 2.5));
    this.key.target.position.copy(this.center);
  }

  _buildGrid() {
    if (this.grid) { this.scene.remove(this.grid); this.grid.dispose(); }
    // 한 칸을 1·2·5 × 10^n 단위로 맞춘다.
    const raw = this.radius / 4;
    const p = 10 ** Math.floor(Math.log10(raw));
    this.gridCell = [1, 2, 5, 10].map((m) => m * p).find((c) => c >= raw) || p * 10;
    const half = Math.ceil((this.radius * 2.2) / this.gridCell);
    this.grid = new GridHelper(half * 2 * this.gridCell, half * 2);
    this.grid.material.transparent = true;
    this.grid.material.depthWrite = false;
    this.grid.position.set(this.center.x, this.box.min.y, this.center.z);
    this.scene.add(this.grid);
    this._styleGrid();
  }

  _styleGrid() {
    if (!this.grid) return;
    this.grid.visible = this.settings.grid;
    const light = this.settings.background === 'light';
    this.grid.material.vertexColors = false;
    this.grid.material.color.set(light ? 0x4a5058 : 0xc4cad2);
    this.grid.material.opacity = light ? 0.3 : 0.2;
    this.grid.material.needsUpdate = true;
  }

  applySettings(patch) {
    Object.assign(this.settings, patch);
    const s = this.settings;
    this.scene.background.set(BACKGROUNDS[s.background]);
    this.renderer.toneMappingExposure = s.exposure;
    this.controls.autoRotate = s.autoRotate;
    this._styleGrid();
    this.root?.traverse((o) => {
      if (!o.isMesh) return;
      for (const m of [].concat(o.material)) m.wireframe = s.wireframe;
    });
    this._setSkeleton(s.skeleton);
    this.dirty = true;
  }

  _setSkeleton(on) {
    if (this.skeleton) { this.scene.remove(this.skeleton); this.skeleton.dispose(); this.skeleton = null; }
    if (!on || !this.root) return;
    const helper = new SkeletonHelper(this.root);
    if (!helper.bones.length) { helper.dispose(); return; }
    helper.setColors(new Color(0xffe14a), new Color(0x35e0ff));
    helper.material.depthTest = false;
    helper.frustumCulled = false;
    this.skeleton = helper;
    this.scene.add(helper);
  }

  setSize(width, height, insets = this.insets) {
    if (width < 1 || height < 1) return;
    this.insets = insets;
    this.size.set(width, height);
    this.renderer.setPixelRatio(this.fixedPixelRatio ?? Math.min(globalThis.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    // 위아래 막대에 가리지 않는 부분의 한가운데에 모델이 오도록 화면을 민다.
    const shift = Math.round((insets.bottom - insets.top) / 2);
    this.camera.setViewOffset(width, height, 0, shift, width, height);
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  // 끌다 놓은 뒤 남은 관성을 비운다. 안 그러면 축을 눌러 맞춘 시점이 조금 틀어진다.
  _settle() {
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
  }

  resetView() {
    this.compass.animating = false;
    const freeH = Math.max(this.size.y - this.insets.top - this.insets.bottom, this.size.y * 0.3);
    const tan = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanV = tan * (freeH / this.size.y);
    const tanH = tan * this.camera.aspect;
    // 살짝 옆, 살짝 위에서 본 모습. 상자의 여덟 꼭짓점이 모두 들어오는 거리를 구한다.
    const dir = new Vector3(0.45, 0.28, 1).normalize();
    const right = new Vector3(0, 1, 0).cross(dir).normalize();
    const up = dir.clone().cross(right);
    const half = this.box ? this.box.getSize(new Vector3()).multiplyScalar(0.5) : new Vector3(1, 1, 1);
    let dist = 0;
    for (let i = 0; i < 8; i++) {
      const c = new Vector3(i & 1 ? half.x : -half.x, i & 2 ? half.y : -half.y, i & 4 ? half.z : -half.z);
      const z = c.dot(dir);
      dist = Math.max(dist, z + Math.abs(c.dot(right)) / tanH, z + Math.abs(c.dot(up)) / tanV);
    }
    dist = Math.max(dist * 1.02, this.radius * 0.2);
    // 남아 있는 관성을 비운 뒤 새 위치를 잡는다.
    this._settle();
    this.controls.enableDamping = false;
    this.controls.target.copy(this.center);
    this.camera.position.copy(this.center).addScaledVector(dir, dist);
    this.controls.minDistance = this.radius * 0.02;
    this.controls.maxDistance = this.radius * 40;
    this.controls.update();
    this.controls.enableDamping = true;
    this.dirty = true;
  }

  start() {
    this.renderer.setAnimationLoop(() => this.frame());
  }

  frame(delta) {
    if (delta === undefined) {
      const now = performance.now();
      delta = Math.min((now - this.last) / 1000, 0.1);
      this.last = now;
    }
    if (this.mixer && this.playing) {
      this.mixer.update(delta * this.speed);
      this.dirty = true;
    }
    if (this.compass.animating) {
      this.compass.update(delta);
      this.dirty = true;
    } else {
      this.controls.update(delta);
    }
    if (!this.dirty) return false;
    this.dirty = false;
    // 바짝 다가가도 앞면이 잘리지 않고, 멀리서도 겹침이 튀지 않게 앞뒤 한계를 거리에 맞춘다.
    const d = this.camera.position.distanceTo(this.center);
    this.camera.near = Math.max((d - this.radius * 4) * 0.5, this.radius * 0.002, d * 0.002);
    this.camera.far = d + this.radius * 12;
    this.camera.updateProjectionMatrix();
    this.renderer.render(this.scene, this.camera);
    if (this.settings.compass && this.root) {
      this.compass.location.right = 6;
      this.compass.location.bottom = this.insets.bottom + 6;
      this.renderer.autoClear = false;
      this.compass.render(this.renderer);
      this.renderer.autoClear = true;
    }
    this.onFrame();
    return true;
  }

  _collectInfo(gltf) {
    const mats = new Set(), texs = new Set(), geos = new Set(), bones = new Set();
    let meshes = 0, triangles = 0, vertices = 0, morphs = 0;
    this.root.traverse((o) => {
      if (o.isSkinnedMesh) o.skeleton.bones.forEach((b) => bones.add(b));
      if (!o.isMesh && !o.isPoints && !o.isLine) return;
      meshes++;
      const g = o.geometry;
      const n = o.isInstancedMesh ? o.count : 1;
      const pos = g.attributes.position;
      if (pos && !geos.has(g)) { vertices += pos.count; geos.add(g); }
      if (o.isMesh && pos) triangles += ((g.index ? g.index.count : pos.count) / 3) * n;
      morphs = Math.max(morphs, g.morphAttributes.position?.length || 0);
      for (const m of [].concat(o.material)) {
        mats.add(m);
        for (const k of TEXTURE_KEYS) if (m[k]) texs.add(m[k].source);
      }
    });
    let maxTex = 0;
    for (const s of texs) maxTex = Math.max(maxTex, s.data?.width || 0, s.data?.height || 0);
    const size = this.box.getSize(new Vector3());
    const json = gltf.parser?.json || {};
    return {
      meshes, morphs, vertices, triangles: Math.round(triangles), materials: mats.size,
      textures: texs.size, maxTexture: maxTex, bones: bones.size,
      size: [size.x, size.y, size.z], gridCell: this.gridCell,
      clips: this.clips.map((c, i) => ({ name: c.name || `애니메이션 ${i + 1}`, duration: c.duration })),
      clipIndex: this.clipIndex, generator: json.asset?.generator || '',
      extensions: json.extensionsUsed || [],
    };
  }
}

// 방향 축의 반대쪽(-X, -Y, -Z) 표시. 기본 그림은 어두운 배경에서 안 보인다.
function ring(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.beginPath();
  g.arc(32, 32, 12, 0, Math.PI * 2);
  g.globalAlpha = 0.35;
  g.fillStyle = color;
  g.fill();
  g.globalAlpha = 1;
  g.lineWidth = 3;
  g.strokeStyle = color;
  g.stroke();
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function checkHeader(buffer) {
  if (!buffer || buffer.byteLength < 12) throw new ModelError('파일이 비어 있거나 너무 작아요.');
  const v = new DataView(buffer);
  if (v.getUint32(0, true) === 0x46546c67) {
    if (v.getUint32(4, true) < 2) throw new ModelError('오래된 glTF 1.0 파일이라 열 수 없어요. 2.0으로 다시 내보내 주세요.');
    if (v.getUint32(8, true) > buffer.byteLength) throw new ModelError('파일이 끝까지 저장되지 않았어요. 다시 내려받아 주세요.');
    return;
  }
  const head = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength))).replace(/^\uFEFF/, '').trimStart();
  if (!head.startsWith('{')) throw new ModelError('GLB 파일이 아니에요.');
  let json;
  try { json = JSON.parse(new TextDecoder().decode(buffer).replace(/^\uFEFF/, '')); } catch { throw new ModelError('GLB 파일이 아니에요.'); }
  const outside = [...(json.buffers || []), ...(json.images || [])].some((x) => x.uri && !x.uri.startsWith('data:'));
  if (outside) throw new ModelError('이 glTF는 옆에 있는 다른 파일이 필요해요. GLB 하나로 내보내서 열어 주세요.');
}

function disposeTree(root) {
  root.traverse((o) => {
    o.geometry?.dispose();
    o.skeleton?.dispose();
    if (!o.material) return;
    for (const m of [].concat(o.material)) {
      for (const k of TEXTURE_KEYS) {
        const t = m[k];
        if (!t) continue;
        t.dispose();
        t.source?.data?.close?.();
      }
      m.dispose();
    }
  });
}
