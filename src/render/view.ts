/** 渲染层：把 World 的状态同步成 Three.js 场景，并处理镜头、拾取与特效。 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { PATHS, SLOTS, WORLD, groundHeight, type LaneId } from '../config/map';
import { TOWERS, type TowerId } from '../config/towers';
import type { World } from '../game/World';
import type { EnemyInst, Proj, TowerInst } from '../game/types';
import { Beams, FloatTexts, Particles, Rings, Zones } from './fx';
import { BaseModel, BuildPad, QUALITY, RouteRibbon, Water, buildProps, buildTerrain, mergeWorld, type Quality } from './scene';
import { animateEnemy, buildEnemyModel, buildTowerModel, type EnemyModel, type TowerModel } from './models';
import { PALETTE } from './palette';

const LANE_ROUTES: { key: string; lane: LaneId; flank?: boolean; color: number; flying?: boolean }[] = [
  { key: 'N', lane: 'N', color: 0xff7a45 },
  { key: 'S', lane: 'S', color: 0xffb347 },
  { key: 'Wlow', lane: 'W', color: 0x4de3ff },
  { key: 'Whigh', lane: 'W', color: 0x4de3ff },
  { key: 'flankHigh', lane: 'W', flank: true, color: 0x4de3ff },
  { key: 'airN', lane: 'airN', color: 0xb38bff, flying: true },
  { key: 'airS', lane: 'airS', color: 0x7c9cff, flying: true }
];

export interface ViewSettings {
  shake: boolean;
  damageNumbers: boolean;
  fxLevel: number; // 0.5 / 1 / 1.4
}

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloom: UnrealBloomPass | null = null;
  quality: Quality = QUALITY.medium;
  settings: ViewSettings = { shake: true, damageNumbers: true, fxLevel: 1 };

  private water: Water;
  private ribbons: RouteRibbon[] = [];
  private pads: BuildPad[] = [];
  private base: BaseModel;
  private props: { group: THREE.Group; update: (t: number) => void };
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;

  private particles = new Particles(3200);
  private beams = new Beams();
  private rings = new Rings();
  private zones = new Zones();
  private floatTexts: FloatTexts;

  private towerModels = new Map<number, TowerModel>();
  private enemyModels = new Map<number, EnemyModel>();
  private enemyPool = new Map<string, EnemyModel[]>();
  private projMeshes = new Map<number, THREE.Mesh>();
  private projPool: Record<string, THREE.Mesh[]> = { bullet: [], frost: [], mortar: [], volley: [] };

  private hpBg: THREE.InstancedMesh;
  private hpFill: THREE.InstancedMesh;
  private shFill: THREE.InstancedMesh;
  private rangeRing: THREE.Mesh;
  private rangeFill: THREE.Mesh;
  private targetLine: THREE.Line;

  private time = 0;
  private shake = 0;
  private camTarget = new THREE.Vector3(0, 0, 2);
  private camDist = 60;
  private camZoom = 1;
  private camPitch = 0.92;
  private camYaw = 0;
  private baseDist = 60;
  private dummy = new THREE.Object3D();
  private v3 = new THREE.Vector3();
  private raycaster = new THREE.Raycaster();
  private pickables: THREE.Object3D[] = [];
  private previewRange: number | null = null;
  private previewSlot: number | null = null;
  private previewTowerId: number | null = null;
  private boundWorld: World | null = null;

  onPick: (slotId: number | null) => void = () => {};

  constructor(private container: HTMLElement, floatLayer: HTMLElement) {
    // ?capture=1：逐帧录制演示视频时保留绘制缓冲，保证截图能拿到最新一帧
    const capture = typeof location !== 'undefined' && new URLSearchParams(location.search).has('capture');
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: capture });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add('game-canvas');

    this.scene.background = new THREE.Color(0x0b3a55);
    this.scene.fog = new THREE.Fog(0x0e4a68, 120, 260);

    this.camera = new THREE.PerspectiveCamera(38, 16 / 9, 1, 400);
    this.hemi = new THREE.HemisphereLight(0xdff6ff, 0x6a5a3c, 0.95);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d6, 2.1);
    this.sun.position.set(-30, 55, 25);
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -60; sc.right = 60; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 160;
    this.sun.shadow.bias = -0.0005;
    this.scene.add(this.sun, this.sun.target);

    const terrain = buildTerrain();
    this.scene.add(terrain);
    this.water = new Water(this.quality);
    this.scene.add(this.water.mesh);

    for (const r of LANE_ROUTES) {
      const rib = new RouteRibbon(r.key, r.color, r.flying ? 0.7 : 1.15, !!r.flying);
      this.ribbons.push(rib);
      this.scene.add(rib.mesh);
    }

    for (const s of SLOTS) {
      const pad = new BuildPad(s.id, s.x, s.z, !!s.elevated);
      this.pads.push(pad);
      this.scene.add(pad.group);
      this.pickables.push(pad.pick);
    }
    // 所有平台的静态基座合并成少量网格
    mergeWorld(this.pads.flatMap((p) => p.statics), this.scene);

    this.base = new BaseModel();
    this.scene.add(this.base.group);
    this.props = buildProps(this.quality);
    this.scene.add(this.props.group);

    // 射程预览
    this.rangeRing = new THREE.Mesh(new THREE.RingGeometry(0.972, 1, 72), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    this.rangeRing.rotation.x = -Math.PI / 2;
    this.rangeRing.renderOrder = 6;
    this.rangeFill = new THREE.Mesh(new THREE.CircleGeometry(1, 72), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.14, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    this.rangeFill.rotation.x = -Math.PI / 2;
    this.rangeFill.renderOrder = 5;
    this.rangeRing.visible = this.rangeFill.visible = false;
    this.scene.add(this.rangeRing, this.rangeFill);

    this.targetLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthTest: false }));
    this.targetLine.visible = false;
    this.targetLine.renderOrder = 7;
    this.scene.add(this.targetLine);

    // 血条（实例化）
    const barGeo = new THREE.PlaneGeometry(1, 1);
    this.hpBg = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: 0x10161d, transparent: true, opacity: 0.75, depthTest: false, toneMapped: false }), 220);
    this.hpFill = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, toneMapped: false }), 220);
    this.shFill = new THREE.InstancedMesh(barGeo, new THREE.MeshBasicMaterial({ color: 0x6fe0ff, depthTest: false, toneMapped: false }), 220);
    for (const m of [this.hpBg, this.hpFill, this.shFill]) {
      m.frustumCulled = false;
      m.renderOrder = 20;
      m.count = 0;
      this.scene.add(m);
    }
    this.hpFill.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(220 * 3), 3);

    this.scene.add(this.particles.points, this.beams.group, this.rings.group, this.zones.group);
    this.floatTexts = new FloatTexts(floatLayer);

    this.applyQuality(this.quality.level);
    this.resize();
    this.resetCamera(true);
  }

  /** 屏幕旋转 / 尺寸变化后重新摆正默认视角。 */
  refitDefault() {
    this.fitCamera();
    this.resetCamera(true);
  }

  /* ------------------------------ 画质 / 尺寸 ------------------------------ */

  applyQuality(level: Quality['level']) {
    this.quality = QUALITY[level];
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio));
    this.renderer.shadowMap.enabled = this.quality.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = this.quality.shadows;
    this.particles.density = this.quality.particles * this.settings.fxLevel;
    const u = (this.water.mesh.material as THREE.ShaderMaterial).uniforms;
    u.uDetail.value = this.quality.waterDetail;
    if (this.composer) { this.composer.dispose(); this.composer = null; this.bloom = null; }
    if (this.quality.bloom) {
      const size = this.renderer.getSize(new THREE.Vector2());
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.42, 0.55, 0.85);
      this.composer.addPass(this.bloom);
      this.composer.addPass(new OutputPass());
    }
    this.resize();
  }

  setSettings(s: Partial<ViewSettings>) {
    Object.assign(this.settings, s);
    this.particles.density = this.quality.particles * this.settings.fxLevel;
    this.floatTexts.enabled = this.settings.damageNumbers;
  }

  resize() {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.viewW = w;
    this.viewH = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.composer) this.composer.setSize(w, h);
    this.particles.setScale((h * this.renderer.getPixelRatio()) / (2 * Math.tan((this.camera.fov * Math.PI) / 360)));
    const wasPortrait = this.portrait;
    this.fitCamera();
    // 竖屏：底部面板与顶部 HUD 各占一块，把画面整体上移；横屏：右侧面板打开时把画面向左让出
    const ox = this.portrait ? 0 : Math.round(this.panelInset * 0.5);
    const oy = this.portrait ? Math.round(h * 0.1) : 0;
    if (ox || oy) this.camera.setViewOffset(w, h, ox, oy, w, h);
    else this.camera.clearViewOffset();
    // 横竖屏切换时自动摆正默认视角
    if (wasPortrait !== this.portrait) this.resetCamera(true);
  }

  /** 右侧面板占用的宽度（像素）。横屏时用来把地图中心让到可视区中央。 */
  private panelInset = 0;
  setPanelInset(px: number) {
    if (px === this.panelInset) return;
    this.panelInset = px;
    this.resize();
  }

  /** 根据屏幕比例决定默认镜头距离；竖屏时把地图长轴转成纵向。 */
  private fitCamera() {
    const aspect = this.camera.aspect;
    const portrait = aspect < 0.9;
    this.portrait = portrait;
    const spanX = portrait ? 54 : 88;
    const spanZ = portrait ? 88 : 46;
    const vfov = (this.camera.fov * Math.PI) / 180;
    // 横屏时右侧面板会占掉一部分宽度：按剩余可视区计算，保证整座岛仍然完整可见
    const freeAspect = portrait ? aspect : Math.max(0.6, (this.viewW - this.panelInset) / this.viewH);
    const needW = spanX / (2 * Math.tan(vfov / 2) * freeAspect);
    const needH = spanZ / (2 * Math.tan(vfov / 2) * Math.sin(this.camPitch));
    this.baseDist = Math.max(needW, needH) * 1.05;
    this.camDist = this.baseDist * this.camZoom;
  }

  private viewW = 1280;
  private viewH = 720;

  private portrait = false;

  /* ------------------------------ 镜头 ------------------------------ */

  resetCamera(instant = false) {
    this.camZoom = 1;
    this.camYaw = this.portrait ? Math.PI / 2 : 0;
    this.camTarget.set(this.portrait ? -3 : -3, 0, this.portrait ? 0 : 0);
    this.camDist = this.baseDist;
    if (instant) this.updateCamera(0);
  }

  pan(dx: number, dy: number) {
    const k = this.camDist * 0.0016;
    const cos = Math.cos(this.camYaw), sin = Math.sin(this.camYaw);
    this.camTarget.x -= (dx * cos + dy * sin) * k;
    this.camTarget.z -= (-dx * sin + dy * cos) * k;
    this.camTarget.x = THREE.MathUtils.clamp(this.camTarget.x, -44, 42);
    this.camTarget.z = THREE.MathUtils.clamp(this.camTarget.z, -28, 28);
  }

  zoomBy(f: number) {
    this.camZoom = THREE.MathUtils.clamp(this.camZoom * f, 0.45, 1.35);
    this.camDist = this.baseDist * this.camZoom;
  }

  rotateBy(a: number) {
    this.camYaw = THREE.MathUtils.clamp(this.camYaw + a, -Math.PI, Math.PI);
  }

  private updateCamera(dt: number) {
    const d = this.camDist;
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    const x = this.camTarget.x + Math.sin(this.camYaw) * cp * d;
    const z = this.camTarget.z + Math.cos(this.camYaw) * cp * d;
    const y = this.camTarget.y + sp * d;
    let sx = 0, sy = 0, sz = 0;
    if (this.shake > 0.001) {
      const s = this.shake * 0.5;
      sx = (Math.random() - 0.5) * s; sy = (Math.random() - 0.5) * s; sz = (Math.random() - 0.5) * s;
      this.shake = Math.max(0, this.shake - dt * 2.6);
    }
    this.camera.position.set(x + sx, y + sy, z + sz);
    this.camera.lookAt(this.camTarget.x + sx, this.camTarget.y, this.camTarget.z + sz);
  }

  addShake(v: number) {
    if (!this.settings.shake) return;
    this.shake = Math.min(1.4, this.shake + v);
  }

  /** 屏幕坐标 → 建造位。 */
  pick(clientX: number, clientY: number): number | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.raycaster.intersectObjects(this.pickables, false);
    if (hits.length) return hits[0].object.userData.slotId as number;
    // 兜底：与地面求交，取最近的建造位
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.8);
    const pt = this.raycaster.ray.intersectPlane(plane, this.v3);
    if (pt) {
      let best: number | null = null, bd = 3.2;
      for (const s of SLOTS) {
        const d = Math.hypot(pt.x - s.x, pt.z - s.z);
        if (d < bd) { bd = d; best = s.id; }
      }
      return best;
    }
    return null;
  }

  /** 世界坐标 → 屏幕坐标（UI 定位用）。 */
  project(x: number, y: number, z: number): { x: number; y: number; visible: boolean } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.v3.set(x, y, z).project(this.camera);
    return {
      x: (this.v3.x * 0.5 + 0.5) * rect.width + rect.left,
      y: (-this.v3.y * 0.5 + 0.5) * rect.height + rect.top,
      visible: this.v3.z < 1
    };
  }

  /** 屏幕坐标 → 地面坐标（技能落点）。 */
  pickGround(clientX: number, clientY: number): { x: number; z: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.3);
    const pt = this.raycaster.ray.intersectPlane(plane, this.v3);
    if (!pt) return null;
    return { x: THREE.MathUtils.clamp(pt.x, WORLD.minX + 4, WORLD.maxX - 4), z: THREE.MathUtils.clamp(pt.z, WORLD.minZ + 4, WORLD.maxZ - 4) };
  }

  /** 技能范围预览（任意位置）。 */
  setRangePreviewAt(x: number, z: number, r: number, color: number) {
    const y = Math.max(groundHeight(x, z), 0) + 0.25;
    this.rangeRing.position.set(x, y, z);
    this.rangeFill.position.set(x, y - 0.02, z);
    this.rangeRing.scale.set(r, r, 1);
    this.rangeFill.scale.set(r, r, 1);
    (this.rangeRing.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.rangeFill.material as THREE.MeshBasicMaterial).color.setHex(color);
    this.rangeRing.visible = this.rangeFill.visible = true;
  }

  /** 菜单背景：没有世界时也渲染场景。 */
  idle(realDt: number) {
    this.time += realDt;
    this.updateCamera(realDt);
    this.water.update(this.time, WORLD.waterHigh);
    this.base.update(this.time, 1);
    this.props.update(this.time);
    for (const pad of this.pads) pad.update(this.time, false, false, true);
    for (const r of this.ribbons) r.update(this.time, WORLD.waterHigh, 0);
    this.particles.update(realDt);
    this.beams.update(realDt);
    this.rings.update(realDt);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }

  /* ------------------------------ 预览 ------------------------------ */

  setRangePreview(slotId: number | null, range: number | null, color = 0xffffff) {
    this.previewSlot = slotId;
    this.previewRange = range;
    if (slotId == null || range == null) {
      this.rangeRing.visible = this.rangeFill.visible = false;
      return;
    }
    const s = SLOTS.find((x) => x.id === slotId)!;
    const y = groundHeight(s.x, s.z) + 0.2;
    this.rangeRing.position.set(s.x, y, s.z);
    this.rangeFill.position.set(s.x, y - 0.02, s.z);
    this.rangeRing.scale.set(range, range, 1);
    this.rangeFill.scale.set(range, range, 1);
    (this.rangeRing.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.rangeFill.material as THREE.MeshBasicMaterial).color.setHex(color);
    this.rangeRing.visible = this.rangeFill.visible = true;
  }

  /* ------------------------------ 同步 ------------------------------ */

  syncTowers(w: World, dt: number) {
    const seen = new Set<number>();
    for (const t of w.towers) {
      seen.add(t.id);
      let m = this.towerModels.get(t.id);
      if (!m || m.level !== t.level || m.branch !== t.branch) {
        if (m) this.scene.remove(m.group);
        m = buildTowerModel(t.type, t.level, t.branch);
        m.group.position.set(t.x, t.y, t.z);
        this.scene.add(m.group);
        this.towerModels.set(t.id, m);
      }
      // 建造/升级动画
      const k = t.buildAnim;
      const pop = k < 1 ? 0.55 + 0.6 * Math.sin(k * Math.PI * 0.5) + 0.12 * Math.sin(k * Math.PI * 3) * (1 - k) : 1;
      m.group.scale.setScalar(pop);
      m.turret.rotation.y = t.type === 'radar' ? 0 : t.aim;
      const rec = t.recoil;
      for (const p of m.recoilParts) {
        if (p.userData.z0 === undefined) p.userData.z0 = p.position.z;
        p.position.z = p.userData.z0 - rec * 0.28;
      }
      for (const s of m.spinners) {
        if (s === m.turret) continue;
        s.rotation.y += dt * (t.jam > 0 ? 0.2 : 2.2);
      }
      const jammed = t.jam > 0;
      for (const g of m.glowParts) {
        const mat = g.material as THREE.MeshBasicMaterial;
        const base = g.userData.baseColor ?? (g.userData.baseColor = mat.color.getHex());
        if (jammed) mat.color.setHex(0x333a44);
        else {
          const pulse = t.type === 'rail' && t.cd < 0.5 ? 1.6 + Math.sin(this.time * 40) * 0.4 : 1;
          mat.color.setHex(base).multiplyScalar(pulse);
        }
      }
      // 干扰标记
      if (t.jamWarn > 0 || jammed) {
        if (!m.group.userData.jamRing) {
          const ring = new THREE.Mesh(new THREE.TorusGeometry(1.6, 0.08, 6, 28), new THREE.MeshBasicMaterial({ color: 0xff4d4d, toneMapped: false }));
          ring.rotation.x = Math.PI / 2;
          ring.position.y = 2.6;
          m.group.add(ring);
          m.group.userData.jamRing = ring;
        }
        const ring = m.group.userData.jamRing as THREE.Mesh;
        ring.visible = true;
        (ring.material as THREE.MeshBasicMaterial).color.setHex(jammed ? 0x8a8f98 : 0xff4d4d);
        ring.rotation.z += dt * (jammed ? 1 : 8);
      } else if (m.group.userData.jamRing) {
        (m.group.userData.jamRing as THREE.Mesh).visible = false;
      }
    }
    for (const [id, m] of this.towerModels) {
      if (!seen.has(id)) {
        this.scene.remove(m.group);
        this.towerModels.delete(id);
      }
    }
    for (const pad of this.pads) {
      const t = w.towerAtSlot(pad.slotId);
      pad.update(this.time, !!t, this.previewSlot === pad.slotId, w.supply >= 100);
    }
    this.previewTowerId = null;
  }

  syncEnemies(w: World, dt: number) {
    const seen = new Set<number>();
    let bi = 0, si = 0;
    const cam = this.camera.quaternion;
    /** 视觉放大：模型比碰撞半径略大，保证默认缩放下轮廓可辨（不影响逻辑） */
    const vis = (e: { boss?: boolean }) => (e.boss ? 1.12 : 1.25);
    for (const e of w.enemies) {
      if (e.dead || e.reached) continue;
      seen.add(e.id);
      const vs = vis(e);
      let m = this.enemyModels.get(e.id);
      if (!m) {
        const key = e.type + (e.elite && !e.boss ? ':e' : '');
        const pool = this.enemyPool.get(key);
        m = pool && pool.length ? pool.pop()! : buildEnemyModel(e.type, e.elite && !e.boss);
        m.group.visible = true;
        m.group.scale.setScalar(e.scale * vs);
        this.scene.add(m.group);
        this.enemyModels.set(e.id, m);
      }
      m.group.position.set(e.x, e.y, e.z);
      m.body.rotation.y = Math.atan2(e.dirX, e.dirZ);
      const frozen = w.time < e.frozenUntil;
      const stunned = frozen || w.time < e.stunUntil;
      const slowed = w.time < e.slowUntil;
      animateEnemy(m, { wobble: e.wobble, hitFlash: e.hitFlash, slowAmt: e.slowAmt, frozen, stunned, moving: !stunned, speed: e.speed * (slowed ? 1 - e.slowAmt : 1) }, this.time, dt);
      // 状态指示
      m.ice.visible = frozen;
      m.shield.visible = e.shield > 0;
      if (m.shield.visible) {
        const s = (m.shield.userData.r ?? (m.shield.userData.r = m.shield.scale.x)) * (0.95 + 0.05 * Math.sin(this.time * 8 + e.id));
        m.shield.scale.setScalar(s);
        (m.shield.material as THREE.MeshBasicMaterial).opacity = 0.12 + 0.3 * (e.shield / Math.max(1, e.shieldMax));
      }
      const marked = w.time < e.markUntil;
      const vuln = w.time < e.vulnUntil;
      m.ring.visible = marked || slowed || vuln || e.elite;
      if (m.ring.visible) {
        m.ringMat.color.setHex(vuln ? 0xff3d3d : marked ? 0xffd24a : slowed ? 0x7fe9ff : 0xff8a4d);
        m.ring.rotation.z += dt * 2;
      }
      if (m.core && e.boss) {
        const mat = m.core.material as THREE.MeshBasicMaterial;
        mat.color.setHex(e.type === 'bossCrab' ? (e.bossState === 'exposed' ? 0xffe08a : 0x555a60) : e.type === 'bossManta' ? 0xe8d8ff : 0xff8a4d).multiplyScalar(e.invulnUntil > w.time ? 0.3 : 2.2);
      }
      // 血条
      if (bi < 220) {
        const bw = (e.boss ? 4.2 : e.elite ? 2.0 : 1.3) * vs;
        const bh = (e.boss ? 0.34 : 0.2) * vs;
        const by = e.y + m.barY * e.scale * vs;
        const ratio = Math.max(0, e.hp / e.hpMax);
        this.dummy.position.set(e.x, by, e.z);
        this.dummy.quaternion.copy(cam);
        this.dummy.scale.set(bw + 0.1, bh + 0.08, 1);
        this.dummy.updateMatrix();
        this.hpBg.setMatrixAt(bi, this.dummy.matrix);
        this.dummy.scale.set(bw * ratio, bh, 1);
        this.dummy.translateX(-(bw * (1 - ratio)) / 2);
        this.dummy.updateMatrix();
        this.hpFill.setMatrixAt(bi, this.dummy.matrix);
        const col = e.boss ? 0xff5a5a : ratio > 0.6 ? 0x6bff8f : ratio > 0.3 ? 0xffd24a : 0xff5a5a;
        const c = new THREE.Color(col);
        this.hpFill.instanceColor!.setXYZ(bi, c.r, c.g, c.b);
        bi++;
        if (e.shieldMax > 0 && e.shield > 0 && si < 220) {
          this.dummy.position.set(e.x, by + bh + 0.08, e.z);
          this.dummy.quaternion.copy(cam);
          this.dummy.scale.set(bw * (e.shield / e.shieldMax), bh * 0.7, 1);
          this.dummy.translateX(-(bw * (1 - e.shield / e.shieldMax)) / 2);
          this.dummy.updateMatrix();
          this.shFill.setMatrixAt(si++, this.dummy.matrix);
        }
      }
    }
    this.hpBg.count = bi;
    this.hpFill.count = bi;
    this.shFill.count = si;
    this.hpBg.instanceMatrix.needsUpdate = true;
    this.hpFill.instanceMatrix.needsUpdate = true;
    if (this.hpFill.instanceColor) this.hpFill.instanceColor.needsUpdate = true;
    this.shFill.instanceMatrix.needsUpdate = true;

    for (const [id, m] of this.enemyModels) {
      if (!seen.has(id)) {
        this.scene.remove(m.group);
        m.group.visible = false;
        const key = m.type + (m.group.userData.elite ? ':e' : '');
        m.group.userData.elite = undefined;
        const pool = this.enemyPool.get(key) || [];
        if (pool.length < 40) { pool.push(m); this.enemyPool.set(key, pool); }
        this.enemyModels.delete(id);
      }
    }
  }

  syncProjs(w: World) {
    const seen = new Set<number>();
    for (const p of w.projs) {
      if (p.dead) continue;
      seen.add(p.id);
      let m = this.projMeshes.get(p.id);
      if (!m) {
        const pool = this.projPool[p.kind];
        m = pool.pop() ?? this.makeProjMesh(p);
        m.visible = true;
        this.scene.add(m);
        this.projMeshes.set(p.id, m);
      }
      m.position.set(p.x, p.y, p.z);
      if (p.kind !== 'mortar') {
        m.lookAt(p.tx, p.ty, p.tz);
        if (p.kind === 'bullet' || p.kind === 'volley') {
          m.position.x += (Math.random() - 0.5) * 0.06;
          m.position.y += (Math.random() - 0.5) * 0.06;
        }
      } else {
        m.rotation.x += 0.2; m.rotation.z += 0.15;
        if (Math.random() < 0.6) this.particles.spawn({ x: p.x, y: p.y, z: p.z, vy: 0.2, max: 0.35, size0: 0.35, size1: 0, r0: 1, g0: 0.6, b0: 0.3, a0: 0.6 });
      }
    }
    for (const [id, m] of this.projMeshes) {
      if (!seen.has(id)) {
        this.scene.remove(m);
        m.visible = false;
        this.projPool[m.userData.kind].push(m);
        this.projMeshes.delete(id);
      }
    }
  }

  private makeProjMesh(p: Proj): THREE.Mesh {
    let geo: THREE.BufferGeometry;
    let color: number;
    if (p.kind === 'bullet' || p.kind === 'volley') { geo = new THREE.BoxGeometry(0.09, 0.09, 0.75); color = 0xffd66b; }
    else if (p.kind === 'frost') { geo = new THREE.SphereGeometry(0.16, 8, 6); color = 0x9be8ff; }
    else { geo = new THREE.SphereGeometry(0.24, 10, 8); color = 0xff8a4d; }
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.8), toneMapped: false }));
    m.userData.kind = p.kind;
    return m;
  }

  /* ------------------------------ 事件 → 特效 ------------------------------ */

  bind(w: World) {
    // 重开时解绑上一局的事件，避免重复触发与内存泄漏
    if (this.boundWorld) this.boundWorld.ev.clear();
    this.boundWorld = w;
    const P = this.particles;
    w.ev.on('towerBuilt', ({ tower }) => {
      this.rings.add(tower.x, tower.y, tower.z, 0.5, 3.2, PALETTE.coral, 0.5);
      P.burst(26, tower.x, tower.y + 0.6, tower.z, { color: 0xffb07a, color2: 0xff7a45, speed: 5, up: 4, size: 0.5, life: 0.6 });
      this.addShake(0.15);
    });
    w.ev.on('towerUpgraded', ({ tower }) => {
      const c = TOWERS[tower.type].color;
      this.rings.add(tower.x, tower.y, tower.z, 0.5, 4.2, c, 0.6);
      this.rings.add(tower.x, tower.y + 0.6, tower.z, 0.3, 3.0, 0xffffff, 0.45);
      P.burst(40, tower.x, tower.y + 1.2, tower.z, { color: c, color2: 0xffffff, speed: 6, up: 6, size: 0.55, life: 0.8 });
      this.addShake(0.2);
    });
    w.ev.on('towerSold', ({ tower }) => {
      P.burst(20, tower.x, tower.y + 0.6, tower.z, { color: 0xd9d2c0, color2: 0x8a8f98, speed: 4, up: 3, size: 0.5, life: 0.5 });
    });
    w.ev.on('shot', ({ tower, kind, x, y, z }) => {
      const c = TOWERS[tower.type].color;
      if (kind === 'rapid') {
        P.burst(3, x, y, z, { color: 0xfff0b0, color2: 0xff9a3d, speed: 2, up: 1, size: 0.5, life: 0.12, spread: 0.1 });
      } else if (kind === 'mortar') {
        P.burst(14, x, y, z, { color: 0xffb36b, color2: 0xff5a2d, speed: 4, up: 5, size: 0.7, life: 0.3, spread: 0.2 });
        P.burst(10, x, y - 0.6, z, { color: 0x9a9a9a, speed: 2, up: 1, size: 0.8, life: 0.6, grav: -1 });
      } else if (kind === 'tesla') {
        P.burst(8, x, y, z, { color: 0xe8d8ff, color2: 0x9a6bff, speed: 3, up: 2, size: 0.5, life: 0.2 });
      } else if (kind === 'rail') {
        P.burst(18, x, y, z, { color: 0xd8fbff, color2: 0x4de3ff, speed: 5, up: 2, size: 0.6, life: 0.25 });
        this.addShake(0.12);
      }
      void c;
    });
    w.ev.on('railCharge', ({ tower }) => {
      for (let i = 0; i < 6; i++) {
        const a = Math.random() * 6.28;
        P.spawn({ x: tower.x + Math.cos(a) * 1.2, y: tower.y + 1.6, z: tower.z + Math.sin(a) * 1.2, vx: -Math.cos(a) * 4, vz: -Math.sin(a) * 4, max: 0.25, size0: 0.35, size1: 0.1, r0: 0.5, g0: 0.95, b0: 1, a0: 0.9 });
      }
    });
    w.ev.on('projHit', ({ proj, x, y, z }) => {
      if (proj.kind === 'bullet' || proj.kind === 'volley') {
        P.burst(4, x, y, z, { color: 0xffe08a, color2: 0xff8a3d, speed: 3, up: 2, size: 0.35, life: 0.18 });
      } else if (proj.kind === 'frost') {
        P.burst(8, x, y, z, { color: 0xd8f8ff, color2: 0x4fb8e8, speed: 3, up: 1.5, size: 0.45, life: 0.35 });
      }
    });
    w.ev.on('explosion', ({ x, y, z, r, kind }) => {
      if (kind === 'mortar') {
        P.burst(30, x, y + 0.3, z, { color: 0xffe08a, color2: 0xff5a2d, speed: r * 2.4, up: 5, size: 0.9, life: 0.5, spread: 0.6 });
        P.burst(18, x, y + 0.2, z, { color: 0xc9b48a, color2: 0x8a7a5a, speed: r * 1.6, up: 3, size: 1.1, life: 0.9, grav: 2, spread: 1.2 });
        this.rings.add(x, y, z, 0.4, r, 0xffb36b, 0.4);
        this.addShake(0.18);
      } else if (kind === 'airstrike') {
        P.burst(70, x, y + 0.4, z, { color: 0xfff0b0, color2: 0xff3d1d, speed: r * 3, up: 9, size: 1.3, life: 0.7, spread: 1.5 });
        P.burst(40, x, y + 0.2, z, { color: 0xd9c9a0, color2: 0x6a5a3c, speed: r * 2, up: 4, size: 1.6, life: 1.2, grav: 2, spread: 2 });
        this.rings.add(x, y, z, 0.5, r * 1.15, 0xff8a4d, 0.55);
        this.rings.add(x, y, z, 0.3, r * 0.7, 0xffffff, 0.35);
        this.addShake(0.75);
      } else if (kind === 'discharge') {
        P.burst(24, x, y + 0.4, z, { color: 0xe8d8ff, color2: 0x9a6bff, speed: 7, up: 3, size: 0.6, life: 0.3 });
        this.rings.add(x, y, z, 0.3, r, 0xb07bff, 0.35);
      } else if (kind === 'shatter') {
        P.burst(22, x, y + 0.5, z, { color: 0xe8fbff, color2: 0x7fe9ff, speed: 7, up: 5, size: 0.6, life: 0.5, grav: 9 });
        this.rings.add(x, y, z, 0.3, r, 0xbff3ff, 0.3);
        this.addShake(0.14);
      }
    });
    w.ev.on('beam', (b) => {
      this.beams.add(b.x1, b.y1, b.z1, b.x2, b.y2, b.z2, b.color, b.width, 0.22);
      this.beams.add(b.x1, b.y1, b.z1, b.x2, b.y2, b.z2, 0xffffff, b.width * 0.4, 0.16);
      P.burst(10, b.x2, b.y2, b.z2, { color: 0xd8fbff, color2: 0x4de3ff, speed: 5, up: 2, size: 0.6, life: 0.3 });
    });
    w.ev.on('arcChain', ({ points, color }) => {
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i], b = points[i + 1];
        this.beams.lightning(a.x, a.y, a.z, b.x, b.y, b.z, color, 0.13, 0.16);
        this.beams.lightning(a.x, a.y, a.z, b.x, b.y, b.z, 0xffffff, 0.05, 0.1);
        P.burst(3, b.x, b.y, b.z, { color: 0xe8d8ff, speed: 2, up: 1, size: 0.4, life: 0.15 });
      }
    });
    w.ev.on('pulse', ({ x, y, z, r, kind }) => {
      const color = kind === 'frost' ? 0x9be8ff : kind === 'freeze' ? 0xd8f8ff : 0x7dffb0;
      this.rings.add(x, y, z, 0.4, r, color, kind === 'freeze' ? 0.6 : 0.45);
      if (kind !== 'frost') this.rings.add(x, y, z, 0.2, r * 0.7, 0xffffff, 0.4);
      P.burst(kind === 'freeze' ? 60 : 16, x, y + 0.4, z, { color, color2: 0xffffff, speed: r * 1.8, up: 3, size: kind === 'freeze' ? 1.0 : 0.5, life: 0.6, spread: 0.5 });
      if (kind === 'freeze') this.addShake(0.35);
    });
    w.ev.on('hit', ({ dmg, kind, crit, x, y, z, enemy }) => {
      if (!this.settings.damageNumbers) return;
      if (dmg < 1) return;
      if (kind === 'burn') return;
      const big = crit || dmg > 150;
      this.floatTexts.add(x, y + 1.2, z, (crit ? '暴击 ' : '') + Math.round(dmg), crit ? '#ffe08a' : kind === 'shield' ? '#8fe6ff' : '#ffffff', big ? 1.25 : 0.95);
      void enemy;
    });
    w.ev.on('kill', ({ enemy }) => {
      const big = enemy.boss || enemy.elite;
      P.burst(big ? 60 : 14, enemy.x, enemy.y + 0.5, enemy.z, { color: enemy.def.color, color2: 0xffffff, speed: big ? 9 : 5, up: big ? 8 : 4, size: big ? 1.1 : 0.55, life: big ? 0.9 : 0.45 });
      if (big) {
        this.rings.add(enemy.x, enemy.y, enemy.z, 0.5, enemy.boss ? 9 : 4, 0xffffff, 0.6);
        this.addShake(enemy.boss ? 1.0 : 0.3);
      }
      if (enemy.flying) P.burst(8, enemy.x, enemy.y, enemy.z, { color: 0x9a9a9a, speed: 3, up: 1, size: 0.8, life: 0.7, grav: -1 });
    });
    w.ev.on('freeze', ({ enemy, dur }) => {
      if (dur <= 0) return;
      P.burst(10, enemy.x, enemy.y + 0.5, enemy.z, { color: 0xd8f8ff, color2: 0x7fe9ff, speed: 3, up: 2, size: 0.5, life: 0.4 });
    });
    w.ev.on('shatter', ({ dmg, x, y, z }) => {
      this.floatTexts.add(x, y + 2.0, z, `碎裂 ${Math.round(dmg)}`, '#bff3ff', 1.2);
    });
    w.ev.on('shieldBreak', ({ enemy }) => {
      P.burst(30, enemy.x, enemy.y + 0.6, enemy.z, { color: 0x9be8ff, color2: 0xffffff, speed: 7, up: 4, size: 0.6, life: 0.45 });
      this.rings.add(enemy.x, enemy.y, enemy.z, 0.3, 2.6, 0x6fe0ff, 0.35);
      this.floatTexts.add(enemy.x, enemy.y + 2.2, enemy.z, '破盾', '#8fe6ff', 1.15);
    });
    w.ev.on('vuln', ({ enemy }) => {
      this.floatTexts.add(enemy.x, enemy.y + 1.7, enemy.z, '易伤', '#ff8a8a', 1.0);
    });
    w.ev.on('statusText', ({ enemy, text }) => {
      if (Math.random() < 0.5) this.floatTexts.add(enemy.x, enemy.y + 1.6, enemy.z, text, '#7dffb0', 0.9);
    });
    w.ev.on('baseDamaged', ({ x, z }) => {
      this.addShake(0.5);
      P.burst(20, x, 2.6, z, { color: 0xff5a5a, color2: 0xffb36b, speed: 6, up: 5, size: 0.8, life: 0.5 });
    });
    w.ev.on('supply', ({ amount, reason, x, y, z }) => {
      if (reason === 'kill' && x !== undefined && y !== undefined && z !== undefined) {
        this.floatTexts.add(x, y + 0.6, z, `+${amount}`, '#ffd24a', 0.9);
      }
    });
    w.ev.on('floatingText', ({ x, y, z, text, color, size }) => {
      this.floatTexts.add(x, y, z, text, color, size ?? 1);
    });
    w.ev.on('bossSpawn', ({ enemy }) => {
      this.addShake(0.9);
      this.rings.add(enemy.x, enemy.y, enemy.z, 1, 12, 0xff5a5a, 0.9);
      P.burst(60, enemy.x, enemy.y + 1, enemy.z, { color: 0xff8a4d, color2: 0xffffff, speed: 10, up: 8, size: 1.1, life: 0.9, spread: 2 });
    });
    w.ev.on('bossDead', ({ enemy }) => {
      this.addShake(1.3);
      for (let i = 0; i < 4; i++) {
        this.rings.add(enemy.x, enemy.y, enemy.z, 0.5, 6 + i * 4, i % 2 ? 0xffffff : 0xffb36b, 0.7 + i * 0.15);
      }
      P.burst(140, enemy.x, enemy.y + 1, enemy.z, { color: 0xfff0b0, color2: 0xff3d1d, speed: 16, up: 12, size: 1.5, life: 1.3, spread: 3 });
    });
    w.ev.on('bossTelegraph', ({ enemy, kind, targets }) => {
      if (kind === 'jam' && targets) {
        for (const t of targets) this.rings.add(t.x, t.y, t.z, 2.6, 0.6, 0xff4d4d, 1.2, 0.9);
      }
      if (kind === 'charge') {
        this.rings.add(enemy.x, enemy.y, enemy.z, 3, 9, 0xff4d4d, 1.2, 0.9);
      }
    });
    w.ev.on('tideChange', ({ tide }) => {
      this.floatTexts.add(-10, 3, 0, tide === 'low' ? '退潮：浅滩露出' : '涨潮：浅滩淹没', tide === 'low' ? '#7fe9ff' : '#ffffff', 1.6);
    });
  }

  /* ------------------------------ 帧更新 ------------------------------ */

  frame(w: World, dt: number, realDt: number, routes: { lanes: LaneId[]; tide: 'high' | 'low'; flank: boolean; dim: boolean }) {
    this.time += realDt;
    this.updateCamera(realDt);
    this.water.update(this.time, w.waterY);
    this.base.update(this.time, w.baseHp / w.baseHpMax);
    this.props.update(this.time);
    this.syncTowers(w, dt);
    this.syncEnemies(w, dt);
    this.syncProjs(w);
    this.zones.sync(w.zones, this.time, groundHeight);

    // 路线显示
    const want = new Set<string>();
    for (const lane of routes.lanes) {
      for (const r of LANE_ROUTES) {
        if (r.lane !== lane) continue;
        if (r.flank && !routes.flank) continue;
        if (lane === 'W') {
          const key = routes.flank ? (routes.tide === 'low' ? 'Wlow' : 'flankHigh') : (routes.tide === 'low' ? 'Wlow' : 'Whigh');
          if (r.key !== key) continue;
        }
        want.add(r.key);
      }
    }
    for (const r of this.ribbons) {
      const on = want.has(r.key);
      const target = on ? (routes.dim ? 0.35 : 0.9) : 0;
      const u = (r.mesh.material as THREE.ShaderMaterial).uniforms.uAlpha;
      u.value += (target - u.value) * Math.min(1, realDt * 6);
      r.update(this.time, w.waterY, u.value);
    }

    // 选中塔的目标连线
    if (this.previewTowerId != null) {
      const t = w.towers.find((x) => x.id === this.previewTowerId);
      const e = t ? w.enemyById(t.targetId) : undefined;
      if (t && e) {
        const p = this.targetLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        p.setXYZ(0, t.x, t.y + 1.6, t.z);
        p.setXYZ(1, e.x, e.y + 0.4, e.z);
        p.needsUpdate = true;
        this.targetLine.visible = true;
      } else this.targetLine.visible = false;
    } else this.targetLine.visible = false;

    this.particles.update(dt);
    this.beams.update(dt);
    this.rings.update(dt);
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.floatTexts.update(realDt, this.camera, rect.width, rect.height);

    // 统计一整帧（含后期处理各 pass）的绘制调用与三角形数
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.lastCalls = this.renderer.info.render.calls;
    this.lastTris = this.renderer.info.render.triangles;
  }

  private lastCalls = 0;
  private lastTris = 0;

  setSelectedTower(id: number | null) { this.previewTowerId = id; }

  /** 清空上一局的所有实体与特效。 */
  reset() {
    for (const [, m] of this.towerModels) this.scene.remove(m.group);
    this.towerModels.clear();
    for (const [, m] of this.enemyModels) { this.scene.remove(m.group); m.group.visible = false; }
    this.enemyModels.clear();
    this.enemyPool.clear();
    for (const [, m] of this.projMeshes) this.scene.remove(m);
    this.projMeshes.clear();
    for (const k of Object.keys(this.projPool)) this.projPool[k].length = 0;
    this.particles.clear();
    this.beams.clear();
    this.rings.clear();
    this.zones.clear();
    this.floatTexts.clear();
    this.hpBg.count = this.hpFill.count = this.shFill.count = 0;
    this.setRangePreview(null, null);
    this.shake = 0;
  }

  /** 场景内的塔模型（截图 / 测试用）。 */
  stats() {
    return {
      towers: this.towerModels.size,
      enemies: this.enemyModels.size,
      projs: this.projMeshes.size,
      drawCalls: this.lastCalls,
      triangles: this.lastTris,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
      quality: this.quality.level
    };
  }
}

export type { TowerInst, EnemyInst, TowerId };
