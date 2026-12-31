import * as THREE from 'three';
import { buildBodyModel, DEFAULT_PARAMS } from '../src/core/body.ts';
const m = buildBodyModel(DEFAULT_PARAMS);
const g = new THREE.BufferGeometry();
g.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
g.setIndex(new THREE.BufferAttribute(m.indices, 1));
const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
const rc = new THREE.Raycaster();
function top(x: number, z: number): number | null { rc.set(new THREE.Vector3(x, 5, z), new THREE.Vector3(0, -1, 0)); const h = rc.intersectObject(mesh); return h.length ? h[0].point.y : null; }
function bot(x: number, z: number): number | null { rc.set(new THREE.Vector3(x, -1, z), new THREE.Vector3(0, 1, 0)); const h = rc.intersectObject(mesh); return h.length ? h[0].point.y : null; }
function report(label: string, x: number, z: number, yTop: number, yBot: number) {
  console.log(`${label.padEnd(14)} x=${x.toFixed(2)} z=${z.toFixed(2)}  partY[${yBot.toFixed(2)}..${yTop.toFixed(2)}]  bodyTop=${top(x, z)?.toFixed(2) ?? 'none'}  bodyBot=${bot(x, z)?.toFixed(2) ?? 'none'}`);
}
// front seats
for (const z of [-0.62, -0.37, -0.12, 0.12, 0.37, 0.62]) report('front-back@', -0.30, z, 1.22, 0.72);
for (const x of [0.23, 0.0]) report('front-cush@', x, -0.37, 0.74, 0.62);
// rear bench
for (const z of [-0.6, -0.3, 0, 0.3, 0.6]) report('rear-back@', -1.26, z, 1.22, 0.70);
for (const x of [-0.73, -1.0]) report('rear-cush@', x, 0, 0.74, 0.62);
// steering
for (const z of [-0.535, -0.37, -0.205]) report('steer@', -0.44, z, 0.84, 0.62);
// dashboard
report('dash@', -0.2, 0, 0.88, 0.76);
console.log('cabinFront', m.dims.cabinFront);

