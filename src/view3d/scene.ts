/** 3D の舞台：カメラ・光・床。必要なときだけ描き直す。 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Box } from '../core/geometry';

export type Side = 'iso' | 'front' | 'top' | 'right';
const DIRS: Record<Side, [number, number, number]> = {
  iso: [0.75, 0.62, 1], front: [0, 0.0001, 1], top: [0, 1, 0.0001], right: [1, 0.0001, 0],
};

/** 右の設定パネルが重なる幅。開閉で絵が動かないよう、いつも空けておく。 */
const SIDE_PX = 320;

export class Stage {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(28, 1, 1, 100000);
  readonly renderer: THREE.WebGLRenderer;
  readonly controls: OrbitControls;
  private readonly sun = new THREE.DirectionalLight(0xffffff, 1.9);
  private readonly floor: THREE.Mesh;
  private grid: THREE.GridHelper | null = null;
  private gridKey = '';
  private queued = false;
  private afterRender: (() => void)[] = [];
  private flight = 0;

  constructor(readonly host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    host.append(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0xb9c6d3, 2));
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.scene.add(this.sun, this.sun.target);
    this.floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.16 }));
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.position.y = -0.5;
    this.floor.receiveShadow = true;
    this.scene.add(this.floor);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.maxPolarAngle = Math.PI / 2 - 0.0005;
    this.controls.zoomToCursor = true;
    this.controls.addEventListener('change', () => this.render());
    this.controls.addEventListener('start', () => cancelAnimationFrame(this.flight));
    new ResizeObserver(() => this.resize()).observe(host);
    this.fitRange(null);
    this.look('iso', null, false);
  }

  private get side(): number { return Math.min(SIDE_PX, this.host.clientWidth * 0.35); }

  onRender(fn: () => void): void { this.afterRender.push(fn); }

  render(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => {
      this.queued = false;
      this.renderer.render(this.scene, this.camera);
      this.afterRender.forEach((f) => f());
    });
  }

  /**
   * 今見えている範囲を、指定の大きさの画像にする。縦横比が違っても、見えているものは切れない。
   * `labels` は 3D の上に重ねる文字札。`fit` があれば、向きはそのままで、その範囲がちょうど入る大きさにする。
   */
  capture(w: number, ht: number, labels: { at: THREE.Vector3; text: string; color: string }[], fit: { box: Box; floor: number } | null = null): string {
    const cam = this.camera.clone();
    const old = this.renderer.getSize(new THREE.Vector2()), ratio = this.renderer.getPixelRatio();
    const seen = (old.x - Math.min(SIDE_PX, old.x * 0.35)) / Math.max(old.y, 1);
    cam.clearViewOffset();
    cam.aspect = w / ht;
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)) * Math.max(1, seen / cam.aspect)));
    cam.updateProjectionMatrix();
    if (fit) this.frame(cam, fit.box);
    cam.updateMatrixWorld();
    const out = document.createElement('canvas');
    [out.width, out.height] = [w, ht];
    const g = out.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, w, ht);
    const grid = this.grid?.visible;
    if (this.grid) this.grid.visible = false;
    const floor = this.floor.position.y;
    // まだ下に何も敷いていない段階では、床を持ち上げて、置いてあるように見せる
    if (fit) this.floor.position.y += fit.floor;
    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(w, ht, false);
      this.renderer.render(this.scene, cam);
      g.drawImage(this.renderer.domElement, 0, 0);
    } finally {
      this.floor.position.y = floor;
      if (this.grid) this.grid.visible = grid ?? true;
      this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(old.x, old.y);
      this.render();
    }
    const size = w * 0.017;
    g.font = `700 ${size}px "Yu Gothic UI","Meiryo","Noto Sans CJK JP",sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const { at, text, color } of labels) {
      const p = at.clone().project(cam);
      if (Math.abs(p.z) > 1) continue;
      const half = g.measureText(text).width / 2 + size * 0.6;
      const x = Math.min(Math.max(((p.x + 1) / 2) * w, half + 4), w - half - 4), y = ((1 - p.y) / 2) * ht;
      g.beginPath();
      g.roundRect(x - half, y - size * 0.85, half * 2, size * 1.7, size);
      g.fillStyle = '#fff';
      g.fill();
      g.strokeStyle = g.fillStyle = color;
      g.lineWidth = size * 0.07;
      g.stroke();
      g.fillText(text, x, y);
    }
    return out.toDataURL('image/jpeg', 0.92);
  }

  /** カメラの向きを保ったまま、範囲の 8 すみがちょうど入る位置と拡大率にする */
  private frame(cam: THREE.PerspectiveCamera, b: Box): void {
    const [lo, hi] = [new THREE.Vector3(...b.min), new THREE.Vector3(...b.max)];
    const center = lo.clone().add(hi).multiplyScalar(0.5);
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    cam.position.copy(center).addScaledVector(dir, (hi.distanceTo(lo) / 2 / Math.sin(THREE.MathUtils.degToRad(cam.fov / 2))) * 1.1);
    cam.lookAt(center);
    cam.updateMatrixWorld();
    const pts = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => new THREE.Vector3(i & 1 ? hi.x : lo.x, i & 2 ? hi.y : lo.y, i & 4 ? hi.z : lo.z).project(cam));
    const range = (k: 'x' | 'y'): [number, number] => [Math.min(...pts.map((p) => p[k])), Math.max(...pts.map((p) => p[k]))];
    const [x, y] = [range('x'), range('y')];
    const zoom = 1.88 / Math.max(x[1] - x[0], y[1] - y[0]);
    cam.zoom *= zoom;
    // 見た目の中心を、画像の中心に合わせる
    // （setViewOffset は渡した大きさで縦横比を決め直すので、元の比のまま渡す）
    const [fw, fh] = [cam.aspect * 1000, 1000];
    cam.setViewOffset(fw, fh, ((x[0] + x[1]) / 4) * zoom * fw, (-(y[0] + y[1]) / 4) * zoom * fh, fw, fh);
    cam.updateProjectionMatrix();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: ht } = this.host;
    if (!w || !ht) return;
    this.camera.aspect = w / ht;
    this.camera.setViewOffset(w, ht, this.side / 2, 0, w, ht);
    this.renderer.setSize(w, ht);
    this.render();
  }

  /** 床の方眼と影の範囲を、部品の広がりに合わせる */
  fitRange(b: Box | null): void {
    const span = b ? Math.max(b.max[0] - b.min[0], b.max[1], b.max[2] - b.min[2], 100) : 1000;
    const step = 10 ** Math.floor(Math.log10(span / 3));
    const c = b ? [(b.min[0] + b.max[0]) / 2, (b.min[2] + b.max[2]) / 2] : [0, 0];
    const cell = step * 10;
    const at = c.map((v) => Math.round(v / cell) * cell);
    const cells = Math.ceil((span * 3) / cell) * 2;
    const key = `${step}|${at}|${cells}`;
    if (key !== this.gridKey) {
      this.gridKey = key;
      if (this.grid) { this.scene.remove(this.grid); this.grid.geometry.dispose(); }
      // 太い線 10 マスごと（中央の線と同じ色）は付けず、薄い方眼だけにして部品を目立たせる
      this.grid = new THREE.GridHelper(cells * cell, cells * 2, 0xc3d0dc, 0xdbe4ec);
      this.grid.position.set(at[0], -span * 0.001, at[1]);
      this.scene.add(this.grid);
      this.floor.scale.set(cells * cell, cells * cell, 1);
      this.floor.position.set(at[0], -span * 0.0015, at[1]);
    }
    const r = span * 1.6;
    const y = b ? b.max[1] / 2 : 0;
    this.sun.target.position.set(c[0], y, c[1]);
    this.sun.position.set(c[0] + r * 0.6, y + r * 1.4, c[1] + r * 0.8);
    const cam = this.sun.shadow.camera;
    Object.assign(cam, { left: -r, right: r, top: r, bottom: -r, near: r * 0.1, far: r * 4 });
    cam.updateProjectionMatrix();
    this.sun.shadow.normalBias = span * 0.002;
    this.controls.minDistance = span * 0.05;
    this.controls.maxDistance = span * 30;
    this.camera.near = span * 0.03;
    this.camera.far = span * 80;
    this.camera.updateProjectionMatrix();
    this.render();
  }

  /** 見る向きを変えて、全体が入る距離まで動く。動きを付けて、どちらへ回ったかを分かるようにする。 */
  look(side: Side | 'keep', b: Box | null, animate = true): void {
    const box = b ?? { min: [-500, 0, -500], max: [500, 500, 500] };
    const target = new THREE.Vector3().addVectors(new THREE.Vector3(...box.min), new THREE.Vector3(...box.max)).multiplyScalar(0.5);
    const radius = Math.max(new THREE.Vector3(...box.max).distanceTo(new THREE.Vector3(...box.min)) / 2, 10);
    const half = THREE.MathUtils.degToRad(this.camera.fov / 2);
    const fit = Math.min(half, Math.atan((Math.tan(half) * (this.host.clientWidth - this.side)) / Math.max(this.host.clientHeight, 1)) || half);
    const dir = side === 'keep' ? this.camera.position.clone().sub(this.controls.target) : new THREE.Vector3(...DIRS[side]);
    const from = this.camera.position.clone().sub(this.controls.target);
    const to = dir.normalize().multiplyScalar((radius / Math.sin(fit)) * 1.12);
    const t0 = this.controls.target.clone();
    const a = new THREE.Spherical().setFromVector3(from), z = new THREE.Spherical().setFromVector3(to);
    z.theta = a.theta + THREE.MathUtils.euclideanModulo(z.theta - a.theta + Math.PI, Math.PI * 2) - Math.PI;
    cancelAnimationFrame(this.flight);
    const put = (k: number): void => {
      const mix = (p: number, q: number): number => p + (q - p) * k;
      this.controls.target.lerpVectors(t0, target, k);
      const sp = new THREE.Spherical(mix(a.radius, z.radius), mix(a.phi, z.phi), mix(a.theta, z.theta)).makeSafe();
      this.camera.position.setFromSpherical(sp).add(this.controls.target);
      this.controls.update();
      this.render();
    };
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { put(1); return; }
    const start = performance.now();
    const tick = (now: number): void => {
      const t = Math.min(1, (now - start) / 350);
      put(1 - (1 - t) ** 3);
      if (t < 1) this.flight = requestAnimationFrame(tick);
    };
    this.flight = requestAnimationFrame(tick);
  }

  /** その点が、パネルに隠れない範囲に入っているか */
  inView(v: THREE.Vector3): boolean {
    const p = this.project(v), pad = 24;
    return p.x > pad && p.y > pad && p.x < this.host.clientWidth - this.side - pad && p.y < this.host.clientHeight - pad;
  }

  /** 画面の 1px が、その場所で何 mm にあたるか */
  mmPerPixel(at: THREE.Vector3): number {
    const d = this.camera.position.distanceTo(at);
    return (2 * d * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))) / this.host.clientHeight;
  }

  project(v: THREE.Vector3): { x: number; y: number; visible: boolean } {
    const p = v.clone().project(this.camera);
    return { x: ((p.x + 1) / 2) * this.host.clientWidth, y: ((1 - p.y) / 2) * this.host.clientHeight, visible: p.z < 1 };
  }

  ray(e: { clientX: number; clientY: number }): THREE.Raycaster {
    const r = this.renderer.domElement.getBoundingClientRect();
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
    return rc;
  }
}
