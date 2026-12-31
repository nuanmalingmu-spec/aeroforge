import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useStore } from '../store';
import { STATIONS, type BodyModel } from '../core/body';
import { buildParts } from '../core/parts';
import { createThreeMaterial, getMaterialDef } from '../core/materials';
import {
  applyCpColors,
  cpDisplayRange,
  buildControlHandles,
  buildSectionOutline,
  buildStreamlines,
  buildStructuralFrame,
  buildThermalSlices,
  buildVelocitySlice,
  cssTurbo,
  type ControlHandles,
} from './visuals';

type ViewMode = 'surface' | 'cp' | 'stream' | 'slice' | 'thermal' | 'structure' | 'mesh';

const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: 'surface', label: '車体' },
  { id: 'cp', label: 'Cp分布' },
  { id: 'stream', label: '気流' },
  { id: 'slice', label: '速度断面' },
  { id: 'thermal', label: '温度' },
  { id: 'structure', label: '応力・変形' },
  { id: 'mesh', label: '解析メッシュ' },
];

function bodyGeometry(model: BodyModel): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(model.positions.slice(), 3));
  geo.setIndex(new THREE.BufferAttribute(model.indices.slice(), 1));
  geo.setAttribute('uv', new THREE.BufferAttribute(model.uvs.slice(), 2));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function disposeTree(obj: THREE.Object3D): void {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.geometry) m.geometry.dispose();
    const mat = m.material as THREE.Material | THREE.Material[] | undefined;
    if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
    else if (mat) mat.dispose();
  });
  obj.clear();
}

export function Viewport() {
  const mountRef = useRef<HTMLDivElement>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('surface');
  const [hoverText, setHoverText] = useState('');

  // store slices
  const version = useStore((s) => s.version);
  const model = useStore((s) => s.model);
  const materials = useStore((s) => s.materials);
  const parts = useStore((s) => s.parts);
  const bodyMaterialId = useStore((s) => s.bodyMaterialId);
  const showControls = useStore((s) => s.showControls);
  const cpEditMode = useStore((s) => s.cpEditMode);
  const showParts = useStore((s) => s.showParts);
  const xray = useStore((s) => s.xray);
  const setXray = useStore((s) => s.setXray);
  const activeStation = useStore((s) => s.visits.stations[0] ?? null);
  const selection = useStore((s) => s.selection);
  const cfdResult = useStore((s) => s.cfdResult);
  const thermalResult = useStore((s) => s.thermalResult);
  const structResult = useStore((s) => s.structResult);
  const analysisMesh = useStore((s) => s.analysisMesh);
  const bottomTab = useStore((s) => s.bottomTab);
  const bottomOpen = useStore((s) => s.bottomOpen);
  const select = useStore((s) => s.select);
  const setActiveStation = useStore((s) => s.setActiveStation);
  // Display range of the surface Cp map (robust percentile range, not the fixed legend range).
  const cpDisp = useMemo(() => cpDisplayRange(cfdResult?.cp ?? new Float32Array(0)), [cfdResult]);

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    bodyGroup: THREE.Group;
    partsGroup: THREE.Group;
    controlsGroup: THREE.Group;
    sectionGroup: THREE.Group;
    resultGroup: THREE.Group;
    meshGroup: THREE.Group;
    bodyMesh: THREE.Mesh;
    bodyMat: THREE.MeshPhysicalMaterial;
    cpMat: THREE.MeshBasicMaterial;
    ghostMat: THREE.MeshPhysicalMaterial;
    handles: ControlHandles | null;
    activeStationRef: { current: number | null };
    viewModeRef: { current: ViewMode };
    cleanup: () => void;
  } | null>(null);

  // ---------------------------------------------------------------- init once
  useEffect(() => {
    const mount = mountRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(mount.clientWidth, mount.clientHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.touchAction = 'none';
    mount.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0d1117');
    scene.fog = new THREE.Fog('#0d1117', 16, 42);

    const camera = new THREE.PerspectiveCamera(38, mount.clientWidth / mount.clientHeight, 0.05, 200);
    camera.position.set(4.9, 1.9, 3.9);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0.62, 0);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 1.4;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI * 0.497;
    controls.update();

    // Environment for metallic paint / glass reflections.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envScene = new RoomEnvironment();
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.85;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xcfd8ff, 0x1a1f2a, 0.55));
    const sun = new THREE.DirectionalLight(0xffffff, 2.4);
    sun.position.set(3.5, 7, 4.5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -5;
    sun.shadow.camera.right = 5;
    sun.shadow.camera.top = 5;
    sun.shadow.camera.bottom = -5;
    sun.shadow.camera.far = 25;
    sun.shadow.bias = -0.0004;
    scene.add(sun);
    const rim = new THREE.DirectionalLight(0x88aaff, 1.1);
    rim.position.set(-4, 3, -5);
    scene.add(rim);

    // Studio floor + grid.
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(26, 64),
      new THREE.MeshStandardMaterial({ color: '#151a22', roughness: 0.9, metalness: 0.05 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    floor.receiveShadow = true;
    scene.add(floor);
    const grid = new THREE.GridHelper(24, 48, 0x2c3645, 0x1c2531);
    grid.position.y = 0.001;
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.55;
    scene.add(grid);

    const bodyGroup = new THREE.Group();
    const partsGroup = new THREE.Group();
    const controlsGroup = new THREE.Group();
    const sectionGroup = new THREE.Group();
    const resultGroup = new THREE.Group();
    const meshGroup = new THREE.Group();
    scene.add(bodyGroup, partsGroup, controlsGroup, sectionGroup, resultGroup, meshGroup);

    const bodyMat = new THREE.MeshPhysicalMaterial({ color: '#1e5bb8', metalness: 0.7, roughness: 0.26, clearcoat: 1, clearcoatRoughness: 0.08 });
    const bodyMesh = new THREE.Mesh(new THREE.BufferGeometry(), bodyMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    bodyMesh.name = 'Body';
    bodyGroup.add(bodyMesh);

    const ghostMat = new THREE.MeshPhysicalMaterial({ color: '#8aa0b8', transparent: true, opacity: 0.16, roughness: 0.4, depthWrite: false, metalness: 0.1 });
    // Unlit material for the pressure-coefficient map: shows the colormap exactly as the legend.
    const cpMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });

    const state = {
      renderer, scene, camera, controls, bodyGroup, partsGroup, controlsGroup, sectionGroup, resultGroup, meshGroup, bodyMesh, bodyMat, cpMat, ghostMat,
      handles: null as ControlHandles | null,
      activeStationRef: { current: null as number | null },
      viewModeRef: { current: 'surface' as ViewMode },
      cleanup: () => {},
    };
    sceneRef.current = state;
    (window as unknown as { __af?: unknown }).__af = state;

    // ------------------------------------------------------------ picking/drag
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const dragPlane = new THREE.Plane();
    const hitPoint = new THREE.Vector3();
    let drag: { station: number; ctrl: number; mirror: boolean } | null = null;
    let moved = false;
    let downPos = { x: 0, y: 0 };

    const setNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      ndc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      ndc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickHandle = (ev: PointerEvent): { station: number; ctrl: number; mirror: boolean } | null => {
      const h = sceneRef.current?.handles;
      if (!h) return null;
      setNdc(ev);
      raycaster.setFromCamera(ndc, camera);
      const meshes = h.points.map((p) => p.mesh);
      const hits = raycaster.intersectObjects(meshes, false);
      if (!hits.length) return null;
      const ud = hits[0].object.userData as { station: number; ctrl: number; mirror: boolean };
      return { station: ud.station, ctrl: ud.ctrl, mirror: ud.mirror };
    };

    const onPointerDown = (ev: PointerEvent) => {
      moved = false;
      downPos = { x: ev.clientX, y: ev.clientY };
      if (ev.button !== 0) return;
      const st = useStore.getState();
      // 1) control point handles
      const h = pickHandle(ev);
      if (h) {
        drag = h;
        controls.enabled = false;
        const fr = st.model.frames[h.station];
        dragPlane.setFromNormalAndCoplanarPoint(new THREE.Vector3(1, 0, 0), new THREE.Vector3(fr.x, 0, 0));
        st.beginInteraction();
        renderer.domElement.setPointerCapture(ev.pointerId);
        ev.preventDefault();
        return;
      }
      // 2) part selection / station selection on body
      const world = bodyGroup;
      setNdc(ev);
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects([...bodyGroup.children, ...partsGroup.children], true);
      if (hits.length) {
        const hitPartId = (h: THREE.Intersection) => (h.object.userData.partId ?? h.object.parent?.userData.partId) as string | undefined;
        // With X-ray on, a part seen through the ghosted shell wins over the shell itself.
        const partHit = useStore.getState().xray ? hits.find((h) => !!hitPartId(h)) : undefined;
        const obj = (partHit ?? hits[0]).object;
        const partId = hitPartId(partHit ?? hits[0]);
        if (partId) {
          select({ type: 'part', partId: partId as never });
        } else if (obj === bodyMesh) {
          const x = hits[0].point.x;
          let best = 0, bd = Infinity;
          for (let i = 0; i < STATIONS; i++) {
            const d = Math.abs(st.model.xs[i] - x);
            if (d < bd) { bd = d; best = i; }
          }
          setActiveStation(best);
          select({ type: 'cp', cp: { station: best, ctrl: -1 } });
        }
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (drag) {
        const st = useStore.getState();
        setNdc(ev);
        raycaster.setFromCamera(ndc, camera);
        const p = raycaster.ray.intersectPlane(dragPlane, hitPoint);
        if (!p) return;
        const fr0 = st.model.frames[drag.station];
        const rawZ = drag.mirror ? -p.z : p.z;
        const z = Math.max(0, Math.min(fr0.hw * 1.12, rawZ));
        const y = Math.max(0.04, Math.min(2.6, p.y));
        st.setOverride(drag.station, drag.ctrl, { z: Math.round(z * 1000) / 1000, y: Math.round(y * 1000) / 1000 }, false);
        setHoverText(`制御点 ステーション ${drag.station + 1}/${STATIONS} / P${drag.ctrl}  y=${(y * 1000).toFixed(0)} mm  z=${(z * 1000).toFixed(0)} mm`);
        return;
      }
      // hover highlight if over handle
      const h = pickHandle(ev);
      renderer.domElement.style.cursor = h ? 'grab' : 'default';
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (drag) {
        // One history entry per drag: beginInteraction() pushed the snapshot at pointerdown.
        useStore.getState()._commit({}, false);
        drag = null;
        controls.enabled = true;
        try { renderer.domElement.releasePointerCapture(ev.pointerId); } catch { /* ignore */ }
      }
      if (!moved && Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y) > 4) moved = true;
    };
    const onPointerMoveWrap = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - downPos.x, ev.clientY - downPos.y) > 4) moved = true; onPointerMove(ev); };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMoveWrap);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointercancel', onPointerUp);

    const ro = new ResizeObserver(() => {
      const w = mount.clientWidth, h = mount.clientHeight;
      if (w < 2 || h < 2) return;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(mount);

    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      controls.update();
      renderer.render(scene, camera);
    };
    tick();

    state.cleanup = () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMoveWrap);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    };
    return () => state.cleanup();
  }, []);

  // ------------------------------------------------- body + parts + handles
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    // body
    const old = s.bodyMesh.geometry;
    const geo = bodyGeometry(model);
    s.bodyMesh.geometry = geo;
    old.dispose();
    // material
    const mdef = getMaterialDef(materials, bodyMaterialId);
    const nextMat = createThreeMaterial(mdef);
    s.bodyMat.color.copy(nextMat.color);
    s.bodyMat.metalness = nextMat.metalness;
    s.bodyMat.roughness = nextMat.roughness;
    s.bodyMat.clearcoat = nextMat.clearcoat;
    s.bodyMat.transparent = nextMat.transparent;
    s.bodyMat.opacity = nextMat.opacity;
    s.bodyMat.depthWrite = !nextMat.transparent;
    s.bodyMat.needsUpdate = true;
    nextMat.dispose();

    // parts
    disposeTree(s.partsGroup);
    const built = buildParts(model, materials, parts as never);
    s.partsGroup.add(built.root);
    s.partsGroup.visible = showParts;

    // selected-part outline: a faint emissive pulse on the part's own material
    // is avoided (materials are shared); instead the part is lifted via a box helper.
    s.partsGroup.traverse((o) => {
      if (selection.type === 'part' && selection.partId && o.userData?.partId === selection.partId) {
        o.traverse((c) => {
          const mm = c as THREE.Mesh;
          if (mm.isMesh) mm.renderOrder = 4;
        });
      }
    });
  }, [version, model, materials, parts, bodyMaterialId, showParts, selection]);

  // ---------------------------------------------- handles for active station
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    disposeTree(s.controlsGroup);
    s.handles = null;
    if (showControls && cpEditMode && activeStation !== null && activeStation >= 0 && activeStation < STATIONS) {
      const h = buildControlHandles(model, true);
      s.handles = h;
      s.controlsGroup.add(h.group);
      // Keep only the active station's handles (less clutter, unambiguous picking).
      for (const p of h.points) if (p.station !== activeStation) p.mesh.visible = false;
    }
    disposeTree(s.sectionGroup);
    if (activeStation !== null && activeStation >= 0 && activeStation < STATIONS) {
      const outline = buildSectionOutline(model, activeStation);
      if (outline) s.sectionGroup.add(outline);
    }
    s.activeStationRef.current = activeStation;
  }, [model, activeStation, showControls, cpEditMode, version]);

  // ----------------------------------------------- analysis result visuals
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    disposeTree(s.resultGroup);
    disposeTree(s.meshGroup);

    const hasCp = !!cfdResult && cfdResult.cp.length === model.positions.length / 3;
    const mode: ViewMode =
      viewMode === 'cp' && !hasCp ? 'surface' :
      viewMode === 'stream' && !cfdResult ? 'surface' :
      viewMode === 'slice' && !cfdResult ? 'surface' :
      viewMode === 'thermal' && !thermalResult ? 'surface' :
      viewMode === 'structure' && !structResult ? 'surface' :
      viewMode === 'mesh' && !analysisMesh ? 'surface' :
      viewMode;
    s.viewModeRef.current = mode;

    // Reset body material visuals to the chosen exterior material.
    const stNow = useStore.getState();
    const bodyDef = stNow.materials.find((m) => m.id === stNow.bodyMaterialId) ?? stNow.materials[0];
    s.bodyMat.vertexColors = false;
    s.bodyMat.transparent = false;
    s.bodyMat.opacity = 1;
    s.bodyMat.depthWrite = true;
    if (bodyDef) {
      s.bodyMat.color.set(bodyDef.baseColor);
      s.bodyMat.metalness = bodyDef.metalness;
      s.bodyMat.roughness = bodyDef.roughness;
    }
    let useCpMaterial = false;
    if (mode === 'cp' && hasCp && cfdResult) {
      // Vertex colours must match the body geometry vertex count. An unlit material
      // shows the pressure map exactly like the legend (paint reflections would wash it out).
      const cp = cfdResult.cp;
      if (s.bodyMesh.geometry.getAttribute('position').count === cp.length) {
        applyCpColors(s.bodyMesh.geometry, cp, cpDisp.lo, cpDisp.hi);
        useCpMaterial = true;
      }
    }
    s.bodyMesh.material = useCpMaterial ? s.cpMat : s.bodyMat;
    if (mode === 'stream' || mode === 'slice' || mode === 'thermal' || mode === 'structure') {
      s.bodyMat.transparent = true;
      s.bodyMat.opacity = 0.22;
      s.bodyMat.depthWrite = false;
    } else if (xray && mode === 'surface') {
      // X-ray: ghost the outer shell so interior parts (seats, steering, dashboard…) show through.
      s.bodyMat.transparent = true;
      s.bodyMat.opacity = 0.14;
      s.bodyMat.depthWrite = false;
    }
    s.bodyMat.needsUpdate = true;
    s.partsGroup.visible = showParts && (mode === 'surface' || mode === 'cp' || mode === 'stream');

    if (mode === 'stream' && cfdResult) {
      s.resultGroup.add(buildStreamlines(cfdResult));
    } else if (mode === 'slice' && cfdResult) {
      s.resultGroup.add(buildVelocitySlice(cfdResult, model, 'speed'));
    } else if (mode === 'thermal' && thermalResult) {
      s.resultGroup.add(buildThermalSlices(thermalResult));
    } else if (mode === 'structure' && structResult) {
      s.resultGroup.add(buildStructuralFrame(structResult, true));
    } else if (mode === 'mesh' && analysisMesh) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(analysisMesh.positions.slice(), 3));
      g.setIndex(new THREE.BufferAttribute(analysisMesh.indices.slice(), 1));
      g.computeVertexNormals();
      const m = new THREE.MeshStandardMaterial({ color: '#7fd3ff', wireframe: true, transparent: true, opacity: 0.85 });
      s.meshGroup.add(new THREE.Mesh(g, m));
      s.bodyMesh.visible = false;
      s.partsGroup.visible = false;
    }
    if (mode !== 'mesh') s.bodyMesh.visible = true;
  }, [viewMode, cfdResult, cpDisp, thermalResult, structResult, analysisMesh, model, showParts, version, xray]);

  // Auto-switch the viewscreen to the result that just arrived.
  useEffect(() => {
    if (bottomOpen) {
      const s = useStore.getState();
      if (bottomTab === 'cfd' && s.cfdResult) setViewMode('cp');
      else if (bottomTab === 'thermal' && s.thermalResult) setViewMode('thermal');
      else if (bottomTab === 'structural' && s.structResult) setViewMode('structure');
      else if (bottomTab === 'mesh' && s.analysisMesh) setViewMode('mesh');
    }
  }, [bottomTab, bottomOpen, cfdResult, thermalResult, structResult, analysisMesh]);

  // keyboard: escape leaves cp drag mode / clears selection
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') select({ type: 'none' });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [select]);

  // --------------------------------------------------------------- legends
  const showCpLegend = viewMode === 'cp' && !!cfdResult;
  const showTempLegend = viewMode === 'thermal' && !!thermalResult;
  const cfdM = cfdResult?.metrics;
  const thM = thermalResult?.metrics;

  return (
    <div className="viewport">
      <div className="viewport-canvas" ref={mountRef} />
      <div className="viewport-toolbar">
        {VIEW_MODES.map((m) => (
          <button key={m.id} className={viewMode === m.id ? 'vp-btn active' : 'vp-btn'} onClick={() => setViewMode(m.id)}>
            {m.label}
          </button>
        ))}
        <span className="vp-sep" />
        <button
          className={xray ? 'vp-btn xray active' : 'vp-btn xray'}
          title="車体を透かして内装（シート・ステアリング・ダッシュボード）を見る"
          onClick={() => setXray(!xray)}
        >
          透視
        </button>
      </div>
      <div className="viewport-hint">
        {selection.type === 'cp' && activeStation !== null
          ? `ステーション ${activeStation + 1}/${STATIONS} 選択中 — 点をドラッグで断面編集 / 車体クリックでステーション変更`
          : cpEditMode
            ? '車体をクリックでステーション選択・点をドラッグで直接編集 / ドラッグ回転・ホイール拡大'
            : 'ドラッグ回転・ホイール拡大・右ドラッグでパン'}
      </div>
      {hoverText && <div className="viewport-readout">{hoverText}</div>}
      {showCpLegend && (
        <div className="viewport-legend">
          <div className="legend-title">表面圧力係数 Cp</div>
          <div className="legend-bar" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((t) => cssTurbo(t)).join(',')})` }} />
          <div className="legend-ticks"><span>{cpDisp.lo.toFixed(2)}</span><span>{((cpDisp.lo + cpDisp.hi) / 2).toFixed(2)}</span><span>+{cpDisp.hi.toFixed(2)}</span></div>
          <div className="legend-note">負圧域で青（揚力/吸い出し）、よどみ点で赤<br />表示レンジは表面値の2–98パーセンタイル</div>
          {cfdM && (
            <div className="legend-values">
              <div>Cd <b>{cfdM.cd.toFixed(3)}</b></div>
              <div>Cl <b>{cfdM.cl.toFixed(3)}</b></div>
              <div>抗力 <b>{cfdM.dragN.toFixed(0)} N</b></div>
            </div>
          )}
        </div>
      )}
      {showTempLegend && (
        <div className="viewport-legend">
          <div className="legend-title">温度 [℃]</div>
          <div className="legend-bar" style={{ background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map((v) => cssTurbo(v)).join(',')})` }} />
          <div className="legend-ticks"><span>20</span><span>{thM ? ((20 + Math.max(60, thM.tMaxC + 5)) / 2).toFixed(0) : ''}</span><span>{thM ? Math.max(60, thM.tMaxC + 5).toFixed(0) : ''}</span></div>
          <div className="legend-note">エンジンベイ中央高さ・水平断面 / 縦断面</div>
        </div>
      )}
      {viewMode === 'stream' && <div className="viewport-legend"><div className="legend-title">気流ストリームライン</div><div className="legend-note">色 = 流速（青: 低速 → 赤: 高速）</div></div>}
      {viewMode === 'slice' && <div className="viewport-legend"><div className="legend-title">中央縦断面 z=0 の流速</div><div className="legend-note">青: 低速 → 赤: 高速（最大比）</div></div>}
      {viewMode === 'structure' && <div className="viewport-legend"><div className="legend-title">フレーム応力（変形誇張）</div><div className="legend-note">青: 低応力 → 赤: 高応力</div></div>}
    </div>
  );
}

