// Node self-test of the AeroForge core (no browser required):
//   npx tsx scripts/selftest.ts
import { buildBodyModel, DEFAULT_PARAMS, PARAM_META } from '../src/core/body';
import { buildAnalysisMesh, inspectMesh } from '../src/core/mesh';
import { buildCfdDomain, runLbm } from '../src/core/solvers/cfd';
import { solveThermal } from '../src/core/solvers/thermal';
import { solveStructural, type LoadCase } from '../src/core/solvers/structural';
import { defaultPartStates, diagnoseParts, getAeroBoxes } from '../src/core/parts';
import { DEFAULT_MATERIALS } from '../src/core/materials';
import { BODY_PRESETS } from '../src/core/presets';

const t0 = Date.now();
const model = buildBodyModel(DEFAULT_PARAMS);
console.log('[body] volume', model.volume.toFixed(3), 'm3  frontal', model.frontalArea.toFixed(3), 'm2  surface', model.surfaceArea.toFixed(2), 'm2  tris', model.triangleCount);
console.log('[body] bounds', model.bounds.min.map((v) => v.toFixed(3)), model.bounds.max.map((v) => v.toFixed(3)), 'ms', Date.now() - t0);

for (const preset of BODY_PRESETS) {
  const m = buildBodyModel(preset.params);
  const diag = diagnoseParts(m, DEFAULT_MATERIALS, defaultPartStates());
  console.log(`[preset ${preset.id}] vol ${m.volume.toFixed(2)} frontal ${m.frontalArea.toFixed(2)} width ${(m.bounds.max[2] - m.bounds.min[2]).toFixed(2)} height ${m.bounds.max[1].toFixed(2)} diag(${diag.length})`, diag.slice(0, 4).map((d) => d.level + ':' + d.message).join(' | '));
}

for (const level of ['coarse', 'standard', 'fine'] as const) {
  const t = Date.now();
  const mesh = buildAnalysisMesh(model, level);
  const rep = inspectMesh(mesh);
  console.log(`[mesh ${level}] V ${rep.vertices} T ${rep.triangles} minAng ${rep.minAngle.toFixed(1)} maxAng ${rep.maxAngle.toFixed(1)} avgAspect ${rep.avgAspect.toFixed(2)} maxAspect ${rep.maxAspect.toFixed(2)} skew ${rep.maxSkew.toFixed(2)} degen ${rep.degenerate} nonManifold ${rep.nonManifoldEdges} boundary ${rep.boundaryEdges} watertight ${rep.watertight} euler ${rep.euler} ms ${Date.now() - t}`);
}

const parts = defaultPartStates();
parts['spoiler'].enabled = true;
const cfdT = Date.now();
const domain = buildCfdDomain(model, parts, { preset: 'coarse', speedKmh: 100 }, getAeroBoxes(model, parts));
console.log('[cfd] grid', domain.nx, domain.ny, domain.nz, 'cells', domain.nx * domain.ny * domain.nz, 'voxelize ms', Date.now() - cfdT);
let lastReport = 0;
const res = runLbm(domain, model.positions, (frac) => {
  if (frac - lastReport >= 0.24) {
    lastReport = frac;
    console.log(`  cfd progress ${(frac * 100).toFixed(0)}%`);
  }
});
const m = res.metrics;
console.log('[cfd] Cd', m.cd.toFixed(3), 'Cl', m.cl.toFixed(3), 'dragN', m.dragN.toFixed(1), 'downforceN', m.downforceN.toFixed(1), 'powerKw', m.powerKw.toFixed(2), 'latticeRe', m.latticeRe.toFixed(1), 'avgRho', m.avgRho.toFixed(4), 'converged', m.converged, 'var%', m.dragVariationPct.toFixed(1), 'streamPts', res.streamPositions.length / 3, 'cp[min,max]', Math.min(...res.cp).toFixed(2), Math.max(...res.cp).toFixed(2), 'ms', Date.now() - cfdT);

const thT = Date.now();
const th = solveThermal(model, parts, { engineLoad: 1, coolantFlow: 1, fanOn: true, ambientC: 25 });
console.log('[thermal]', JSON.stringify(th.metrics), 'ms', Date.now() - thT);
console.log('[thermal] regions', th.regions.map((r) => `${r.label}:${r.tAvgC.toFixed(1)}C`).join(' '));

for (const lc of ['torsion', 'bending', 'frontal'] as LoadCase[]) {
  const sT = Date.now();
  const s = solveStructural(model, parts, { loadCase: lc, material: 'steel' });
  const sm = s.metrics;
  console.log(`[struct ${lc}] maxStressMPa ${sm.maxStressMPa.toFixed(1)} SF ${sm.minSafetyFactor.toFixed(2)} maxDispMm ${sm.maxDispMm.toFixed(2)} stiffness ${sm.stiffnessValue.toFixed(1)} ${sm.stiffnessUnit} torsion ${sm.torsionalStiffnessNmPerDeg.toFixed(0)} Nm/deg bending ${sm.bendingStiffnessNPerMm.toFixed(0)} N/mm mass ${sm.frameMassKg.toFixed(0)} kg ms ${Date.now() - sT}`);
}
const sAl = solveStructural(model, parts, { loadCase: 'torsion', material: 'aluminum' });
const sCf = solveStructural(model, parts, { loadCase: 'torsion', material: 'carbon' });
console.log('[struct material] aluminum torsional', sAl.metrics.stiffnessValue.toFixed(0), 'Nm/deg  carbon', sCf.metrics.stiffnessValue.toFixed(0), 'Nm/deg');

// Slider robustness: extreme parameter combos must not crash.
const extremes = [
  { ...DEFAULT_PARAMS, length: 3.4, width: 1.55, height: 1.12, wheelbase: 2.0, wheelRadius: 0.48 },
  { ...DEFAULT_PARAMS, length: 5.6, width: 2.25, height: 2.0, wheelbase: 3.6, roofFront: 0.95, roofRear: -1.6, tumblehome: 0.95 },
  { ...DEFAULT_PARAMS, roofFront: -0.6, roofRear: 0.3, hoodHeight: 1.25, height: 1.12 },
  { ...DEFAULT_PARAMS, wheelRadius: 0.48, archGap: 0.15, groundClearance: 0.3 },
];
for (const [i, p] of extremes.entries()) {
  const mm = buildBodyModel(p);
  const dg = diagnoseParts(mm, DEFAULT_MATERIALS, defaultPartStates());
  const an = buildAnalysisMesh(mm, 'coarse');
  const rep = inspectMesh(an);
  console.log(`[extreme ${i}] vol ${mm.volume.toFixed(2)} frontal ${mm.frontalArea.toFixed(2)} watertight ${rep.watertight} degen ${rep.degenerate} diag ${dg.length}`);
}
console.log('done total ms', Date.now() - t0);
void PARAM_META;
