import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { OBJExporter } from 'three/addons/exporters/OBJExporter.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { unzipSync } from 'three/addons/libs/fflate.module.js';

export class Viewer {
  constructor(host) {
    this.host = host;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.canvas = this.renderer.domElement;
    host.prepend(this.canvas);
    this.scene = new THREE.Scene();
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.01, 1e5);
    this.controls = new OrbitControls(this.camera, this.canvas);
    this.controls.enableDamping = true;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.6;
    const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(3, 5, 4);
    this.scene.add(key, new THREE.HemisphereLight(0xffffff, 0x445066, 0.5));
    this.grid = new THREE.GridHelper(10, 20, 0x5b6482, 0x2a3048);
    this.grid.material.transparent = true; this.grid.material.opacity = 0.5;
    this.scene.add(this.grid);
    this.model = null; this.wire = false;
    this.draco = new DRACOLoader().setDecoderPath('/vendor/addons/libs/draco/gltf/');
    new ResizeObserver(() => this.resize()).observe(host);
    this.renderer.setAnimationLoop(() => { if (this.canvas.isConnected && host.offsetParent) { this.controls.update(); this.renderer.render(this.scene, this.camera); } });
  }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
  }
  clear() {
    if (!this.model) return;
    this.scene.remove(this.model);
    this.model.traverse(o => { o.geometry?.dispose(); [].concat(o.material || []).forEach(m => m.dispose()); });
    this.model = null;
  }
  async load(buffer, format, name = '') {
    let ext = format;
    if (ext === 'zip') {
      const files = unzipSync(new Uint8Array(buffer));
      const key = Object.keys(files).find(k => /\.(glb|obj|stl)$/i.test(k) && !k.startsWith('__MACOSX'));
      if (!key) throw new Error('No STL/OBJ/GLB found inside the zip archive');
      const data = files[key];
      buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
      ext = key.split('.').pop().toLowerCase();
    }
    return this.loadParts([{ buffer, ext }]);
  }
  // Load one or more meshes into a single scene (multi-part assemblies).
  async loadParts(parts) {
    const mat = () => new THREE.MeshStandardMaterial({ color: 0x9db4ff, metalness: 0.15, roughness: 0.45, side: THREE.DoubleSide });
    const objs = [];
    for (const p of parts) {
      const ext = p.ext;
      let obj;
      if (ext === 'glb' || ext === 'gltf') {
        const l = new GLTFLoader().setDRACOLoader(this.draco);
        const g = await l.parseAsync(p.buffer, '');
        obj = g.scene;
      } else if (ext === 'stl') {
        const geo = new STLLoader().parse(p.buffer);
        geo.computeVertexNormals();
        obj = new THREE.Mesh(geo, mat());
      } else if (ext === 'obj') {
        obj = new OBJLoader().parse(new TextDecoder().decode(p.buffer));
        obj.traverse(o => { if (o.isMesh) { if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals(); o.material = mat(); } });
      } else throw new Error('Unsupported format: ' + ext);
      // Z-up STLs (CAD/printing) -> Y-up
      if (ext === 'stl') obj.rotation.x = -Math.PI / 2;
      objs.push(obj);
    }
    this.clear();
    const wrap = new THREE.Group();
    objs.forEach(o => wrap.add(o));
    const box = new THREE.Box3().setFromObject(wrap);
    const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
    const s = 4 / Math.max(size.x, size.y, size.z || 1, 1e-9);
    wrap.children.forEach(o => o.position.sub(c));
    wrap.scale.setScalar(s);
    wrap.position.y = (size.y * s) / 2;
    this.model = wrap; this.scene.add(wrap);
    this.rawSize = size; this.scale = s;
    this.grid.position.y = 0;
    let tris = 0, verts = 0, meshes = 0, mats = new Set();
    wrap.traverse(o => {
      if (!o.isMesh) return;
      meshes++;
      const g = o.geometry; verts += g.attributes.position.count;
      tris += g.index ? g.index.count / 3 : g.attributes.position.count / 3;
      [].concat(o.material).forEach(m => mats.add(m));
    });
    this.setWire(this.wire);
    this.resetCamera();
    return { tris: Math.round(tris), verts, meshes, materials: mats.size, size, ext: parts[0]?.ext };
  }
  resetCamera() {
    const h = this.model ? new THREE.Box3().setFromObject(this.model).getSize(new THREE.Vector3()).y / 2 : 1;
    this.camera.position.set(5, h + 3, 6.5);
    this.controls.target.set(0, h, 0);
    this.controls.update();
  }
  setWire(on) {
    this.wire = on;
    this.model?.traverse(o => { if (o.isMesh) [].concat(o.material).forEach(m => (m.wireframe = on)); });
  }
  async export(fmt) {
    const m = this.model;
    if (!m) throw new Error("No model loaded");
    const sv = { s: m.scale.clone(), p: m.position.clone(), r: m.rotation.clone() };
    m.scale.setScalar(1); m.position.set(0, 0, 0);
    if (fmt === "stl") m.rotation.x = Math.PI / 2; // Y-up -> Z-up for slicers
    m.updateMatrixWorld(true);
    try {
      if (fmt === "stl") return new Blob([new STLExporter().parse(m, { binary: true })], { type: "model/stl" });
      if (fmt === "obj") return new Blob([new OBJExporter().parse(m)], { type: "text/plain" });
      return await new Promise((res, rej) => new GLTFExporter().parse(m, b => res(new Blob([b], { type: "model/gltf-binary" })), rej, { binary: true }));
    } finally {
      m.scale.copy(sv.s); m.position.copy(sv.p); m.rotation.copy(sv.r); m.updateMatrixWorld(true);
    }
  }
}
