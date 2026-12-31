import { buildBodyModel, DEFAULT_PARAMS } from '../src/core/body.ts';
import { buildCfdDomain, runLbm } from '../src/core/solvers/cfd.ts';
import { defaultPartStates, getAeroBoxes } from '../src/core/parts.ts';
const m = buildBodyModel(DEFAULT_PARAMS);
const parts = defaultPartStates();
const d = buildCfdDomain(m, parts, { preset: 'coarse', speedKmh: 100 }, getAeroBoxes(m, parts));
const r = runLbm(d, m.positions);
const cp = r.cp;
const P = m.positions;
let nose = 0, nN = 0, rear = 0, rN = 0, roof = 0, oN = 0;
for (let i = 0; i < cp.length; i++) {
  const x = P[i * 3], y = P[i * 3 + 1];
  if (x > 2.0 && y < 0.75) { nose += cp[i]; nN++; }
  else if (x < -2.0 && y > 0.3) { rear += cp[i]; rN++; }
  else if (x > -0.4 && x < 0.4 && y > 1.15) { roof += cp[i]; oN++; }
}
const f = (n: number) => n.toFixed(2);
console.log('Cd', f(r.metrics.cd), 'Cl', f(r.metrics.cl), 'dragN', f(r.metrics.dragN), 'liftN', f(r.metrics.liftN), 'conv', r.metrics.converged, 'var%', f(r.metrics.dragVariationPct));
console.log('mean Cp nose', f(nose / nN), 'roof', f(roof / oN), 'rear', f(rear / rN));
