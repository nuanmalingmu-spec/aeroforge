import { buildBodyModel, DEFAULT_PARAMS } from '../src/core/body';
import { solveThermal } from '../src/core/solvers/thermal';
import { defaultPartStates } from '../src/core/parts';

const model = buildBodyModel(DEFAULT_PARAMS);
const parts = defaultPartStates();
const th = solveThermal(model, parts, { engineLoad: 1, coolantFlow: 1, fanOn: true, ambientC: 25 });
const m = th.metrics;
console.log('Tmax', m.tMaxC.toFixed(1), 'in', m.tMaxRegion, '| engine', m.tEngineC.toFixed(1), 'exh', m.tExhaustC.toFixed(1), 'rad', m.tRadiatorC.toFixed(1), 'bat', m.tBatteryC.toFixed(1), 'airAvg', th.regions[0].tAvgC.toFixed(1), 'coolant', m.tCoolantC, '| iters', m.iterations, 'conv', m.converged, 'res', m.residual.toExponential(2));
console.log('energy: sources+bat', (m.qEngineW + m.qExhaustW + m.qBatteryW).toFixed(0), 'coolantAbsorbed', m.qRadiatorW.toFixed(0), 'advectiveOut', m.advectiveOutW.toFixed(0), 'convectiveOut', m.heatOutW.toFixed(0), 'balance', (m.qEngineW + m.qExhaustW + m.qBatteryW - m.qRadiatorW - m.advectiveOutW - m.heatOutW).toFixed(0));
for (const load of [0.3, 1, 1.6]) {
  for (const fan of [false, true]) {
    const r = solveThermal(model, parts, { engineLoad: load, coolantFlow: 1, fanOn: fan, ambientC: 25 });
    console.log(`load ${load} fan ${fan}: Tmax ${r.metrics.tMaxC.toFixed(0)} engine ${r.metrics.tEngineC.toFixed(0)} exh ${r.metrics.tExhaustC.toFixed(0)} rad ${r.metrics.tRadiatorC.toFixed(0)} bat ${r.metrics.tBatteryC.toFixed(0)} coolQ ${r.metrics.qRadiatorW.toFixed(0)} advOut ${r.metrics.advectiveOutW.toFixed(0)} ok ${r.metrics.healthOk}`);
  }
}
const noRad = { ...parts, radiator: { ...parts.radiator, enabled: false } };
const r2 = solveThermal(model, noRad, { engineLoad: 1, coolantFlow: 1, fanOn: true, ambientC: 25 });
console.log('no radiator: Tmax', r2.metrics.tMaxC.toFixed(0), 'engine', r2.metrics.tEngineC.toFixed(0), 'ok', r2.metrics.healthOk, 'coolQ', r2.metrics.qRadiatorW.toFixed(0), 'advOut', r2.metrics.advectiveOutW.toFixed(0), 'res', r2.metrics.residual);
const noBat = { ...parts, battery: { ...parts.battery, enabled: false } };
const r3 = solveThermal(model, noBat, { engineLoad: 1, coolantFlow: 1, fanOn: true, ambientC: 25 });
console.log('no battery: Tmax', r3.metrics.tMaxC.toFixed(0), 'bat', r3.metrics.tBatteryC, 'qBat', r3.metrics.qBatteryW);
