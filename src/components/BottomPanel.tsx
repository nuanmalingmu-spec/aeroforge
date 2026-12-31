import { useMemo, useState } from 'react';
import { useStore, type BottomTab } from '../store';
import { CFD_PRESETS, type CfdPreset } from '../core/solvers/cfd';
import { LOAD_CASE_INFO, FRAME_MATERIALS, type FrameMaterialId, type LoadCase } from '../core/solvers/structural';
import { MESH_LEVELS, type MeshLevel } from '../core/mesh';
import type { RunRecord } from '../core/types';

const TABS: { id: BottomTab; label: string }[] = [
  { id: 'cfd', label: 'CFD 空力' },
  { id: 'thermal', label: '熱解析' },
  { id: 'structural', label: '構造解析' },
  { id: 'mesh', label: '解析メッシュ' },
  { id: 'compare', label: '比較・ログ' },
];

function Card({ label, value, unit, tone }: { label: string; value: string; unit?: string; tone?: 'ok' | 'warn' | 'bad' }) {
  return (
    <div className={`metric-card ${tone ?? ''}`}>
      <div className="mc-label">{label}</div>
      <div className="mc-value">{value}<span className="mc-unit">{unit}</span></div>
    </div>
  );
}

function Sparkline({ data, color = '#5cc8ff' }: { data: number[]; color?: string }) {
  if (!data.length) return null;
  const w = 180, h = 40;
  const min = Math.min(...data), max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1 || 1)) * w},${h - ((v - min) / span) * (h - 4) - 2}`).join(' ');
  return (
    <svg className="sparkline" viewBox={`0 0 ${w} ${h}`} width={w} height={h}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

export function BottomPanel() {
  const tab = useStore((s) => s.bottomTab);
  const open = useStore((s) => s.bottomOpen);
  const setTab = useStore((s) => s.setBottomTab);
  const setOpen = useStore((s) => s.setBottomOpen);
  return (
    <section className={open ? 'bottom-panel' : 'bottom-panel collapsed'}>
      <div className="bottom-head">
        <div className="bottom-tabs">
          {TABS.map((t) => (
            <button key={t.id} className={tab === t.id ? 'tab active' : 'tab'} onClick={() => setTab(t.id)}>{t.label}</button>
          ))}
        </div>
        <button className="collapse-btn" onClick={() => setOpen(!open)} title={open ? '折りたたむ' : '開く'}>
          {open ? '▼ 最小化' : '▲ 解析パネル'}
        </button>
      </div>
      {open && (
        <div className="bottom-body">
          {tab === 'cfd' && <CfdTab />}
          {tab === 'thermal' && <ThermalTab />}
          {tab === 'structural' && <StructuralTab />}
          {tab === 'mesh' && <MeshTab />}
          {tab === 'compare' && <CompareTab />}
        </div>
      )}
    </section>
  );
}

// ------------------------------------------------------------------- CFD
function CfdTab() {
  const settings = useStore((s) => s.cfdSettings);
  const setSettings = useStore((s) => s.setCfdSettings);
  const busy = useStore((s) => s.cfdBusy);
  const progress = useStore((s) => s.cfdProgress);
  const dragNow = useStore((s) => s.cfdDragNow);
  const res = useStore((s) => s.cfdResult);
  const runCfd = useStore((s) => s.runCfd);
  const cancelCfd = useStore((s) => s.cancelCfd);
  const preset = CFD_PRESETS[settings.preset];
  const m = res?.metrics;
  return (
    <div className="analysis-tab">
      <div className="controls-row">
        <label>メッシュ
          <select value={settings.preset} onChange={(e) => setSettings({ preset: e.target.value as CfdPreset })} disabled={busy}>
            {(Object.keys(CFD_PRESETS) as CfdPreset[]).map((k) => (
              <option key={k} value={k}>{CFD_PRESETS[k].label} — {CFD_PRESETS[k].desc}</option>
            ))}
          </select>
        </label>
        <label>風速
          <input type="number" min={20} max={320} step={5} value={settings.speedKmh} disabled={busy}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setSettings({ speedKmh: Math.min(320, Math.max(20, n)) }); }} />
          km/h
        </label>
        <button className="primary" onClick={() => void runCfd()} disabled={busy}>
          {busy ? '計算中…' : res ? '再計算' : 'CFD 実行'}
        </button>
        {busy && <button className="danger" onClick={() => cancelCfd()}>中断</button>}
        {busy && (
          <div className="progress-wrap">
            <div className="progress"><div className="progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} /></div>
            <span>{Math.round(progress * 100)}%{dragNow > 0 ? ` / 抗力 ${dragNow.toFixed(0)} N` : ''}</span>
          </div>
        )}
      </div>
      {!res && !busy && (
        <div className="empty-note">
          「CFD 実行」で D3Q19 格子上の流れを計算します（{preset.label} / ボクセル {(preset.h * 1000).toFixed(0)} mm / {preset.steps} ステップ）。
          計算中も UI は操作可能です（Web Worker）。形状を変えると結果は自動で無効になります。
        </div>
      )}
      {res && m && (
        <>
          <div className="metrics-row">
            <Card label="抗力係数 Cd" value={m.cd.toFixed(3)} />
            <Card label="揚力係数 Cl" value={m.cl.toFixed(3)} />
            <Card label={`抗力 (${settings.speedKmh} km/h)`} value={m.dragN.toFixed(0)} unit="N" />
            <Card label="揚力 (正=上向き)" value={m.liftN.toFixed(0)} unit="N" />
            <Card label="CdA" value={m.cdA.toFixed(3)} unit="m²" />
            <Card label="所要パワー (空力)" value={m.powerKw.toFixed(2)} unit="kW" />
            <Card label="前面投影面積" value={m.frontalArea.toFixed(3)} unit="m²" />
            <Card label="格子" value={`${m.nx}×${m.ny}×${m.nz}`} unit={` (${m.voxelSizeMm.toFixed(0)}mm)`} />
            <Card label="流体セル / 全セル" value={`${m.fluidCells}`} unit={` / ${m.cells}`} />
            <Card label="格子レイノルズ数" value={m.latticeRe.toFixed(0)} />
            <Card label="実機レイノルズ数" value={m.physicalRe.toExponential(1)} />
            <Card label="収束判定" value={m.converged ? '収束' : '要確認'} unit={` 変動 ${m.dragVariationPct.toFixed(1)}%`} tone={m.converged ? 'ok' : 'warn'} />
          </div>
          <div className="chart-row">
            <div>
              <div className="chart-title">抗力の時間変化（直近の平均からの変動収束）</div>
              <Sparkline data={res.dragHistory} color="#5cc8ff" />
            </div>
            <div className="chart-title small">
              計算条件: MG-BGK D3Q19 / 格子粘度 τ={m.tau.toFixed(2)} / 格子速度 u₀ / 無次元化 Cd = F/(q·A)・格子基準。
              層流モデル（乱流モデルなし）・粗ボクセル（{(m.voxelSizeMm).toFixed(0)} mm）の設計初期比較用プロトタイプです。絶対値の精度より形状差の比較に使ってください。
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- Thermal
function ThermalTab() {
  const s = useStore((st) => st.thermalSettings);
  const setS = useStore((st) => st.setThermalSettings);
  const res = useStore((st) => st.thermalResult);
  const run = useStore((st) => st.runThermal);
  const m = res?.metrics;
  const sumSources = m ? m.qEngineW + m.qExhaustW + m.qBatteryW + m.qRadiatorW : 0;
  const sumSinks = m ? m.heatOutW + m.advectiveOutW : 0;
  const imbalance = m ? ((sumSources - sumSinks) / Math.max(1, sumSources)) * 100 : 0;
  return (
    <div className="analysis-tab">
      <div className="controls-row">
        <label>エンジン負荷
          <input type="range" min={0.2} max={1.6} step={0.05} value={s.engineLoad} onChange={(e) => setS({ engineLoad: Number(e.target.value) })} />
          <span className="val">{s.engineLoad.toFixed(2)}</span>
        </label>
        <label>冷却流量/ラジエター効率
          <input type="range" min={0.3} max={1.5} step={0.05} value={s.coolantFlow} onChange={(e) => setS({ coolantFlow: Number(e.target.value) })} />
          <span className="val">{s.coolantFlow.toFixed(2)}</span>
        </label>
        <label>外気温
          <input type="number" min={-10} max={45} step={1} value={s.ambientC} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setS({ ambientC: Math.min(45, Math.max(-10, n)) }); }} /> ℃
        </label>
        <label className="check-line inline">
          <input type="checkbox" checked={s.fanOn} onChange={(e) => setS({ fanOn: e.target.checked })} /> 冷却ファン
        </label>
        <button className="primary" onClick={() => run()}>熱解析 実行</button>
      </div>
      {!res && <div className="empty-note">エンジンベイの 3D 定常熱解析（固体伝導 + 表面熱伝達 + 気流移流 + ラジエター冷却）。「熱解析 実行」で計算します（1秒未満）。</div>}
      {res && m && (
        <>
          <div className="metrics-row">
            <Card label="最高温度" value={m.tMaxC.toFixed(1)} unit="℃" tone={m.healthOk ? 'ok' : 'bad'} />
            <Card label="最高温度の領域" value={m.tMaxRegion} />
            <Card label="エンジンブロック平均" value={m.tEngineC.toFixed(1)} unit="℃" tone={m.tEngineC < 115 ? 'ok' : 'bad'} />
            <Card label="排気系平均" value={m.tExhaustC.toFixed(1)} unit="℃" />
            <Card label="ラジエター平均" value={m.tRadiatorC.toFixed(1)} unit="℃" />
            <Card label="バッテリー平均" value={m.tBatteryC.toFixed(1)} unit="℃" tone={m.tBatteryC < 55 ? 'ok' : 'warn'} />
            <Card label="冷却水温" value={m.tCoolantC.toFixed(1)} unit="℃" />
            <Card label="エンジン発熱" value={m.qEngineW.toFixed(0)} unit="W" />
            <Card label="排気発熱" value={m.qExhaustW.toFixed(0)} unit="W" />
            <Card label="バッテリー発熱" value={m.qBatteryW.toFixed(0)} unit="W" />
            <Card label="ラジエター放熱 (冷却水→空気)" value={m.qRadiatorW.toFixed(0)} unit="W" />
            <Card label="対流放熱（境界面）" value={m.heatOutW.toFixed(0)} unit="W" />
            <Card label="気流が持ち去る熱" value={m.advectiveOutW.toFixed(0)} unit="W" />
            <Card label="エネルギー収支" value={`${imbalance.toFixed(1)}`} unit="%" tone={Math.abs(imbalance) < 3 ? 'ok' : 'warn'} />
            <Card label="反復 / 収束" value={`${m.iterations}`} unit={m.converged ? ' / 収束' : ' / 未収束'} tone={m.converged ? 'ok' : 'warn'} />
          </div>
          <div className="table-row">
            <table className="data-table">
              <thead><tr><th>領域</th><th>発熱/吸熱 [W]</th><th>平均 [℃]</th><th>最高 [℃]</th><th>セル数</th></tr></thead>
              <tbody>
                {res.regions.map((r) => (
                  <tr key={r.key}>
                    <td>{r.label}</td>
                    <td>{r.qW.toFixed(0)}</td>
                    <td>{r.tAvgC.toFixed(1)}</td>
                    <td>{r.tMaxC.toFixed(1)}</td>
                    <td>{r.cells}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div>
              <div className="chart-title">残差（最大温度変化 / 反復）</div>
              <Sparkline data={res.convergence.slice(0, 200)} color="#ffb454" />
              <div className="chart-title small">
                {m.healthOk ? '健康状態: 良好（最高温 < 160℃・バッテリー < 70℃）' : '健康状態: 要確認（冷却強化または発熱低減を検討）'}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- Structural
function StructuralTab() {
  const s = useStore((st) => st.structSettings);
  const setS = useStore((st) => st.setStructSettings);
  const res = useStore((st) => st.structResult);
  const run = useStore((st) => st.runStructural);
  const m = res?.metrics;
  const topMembers = useMemo(() => {
    if (!res) return [];
    return [...res.members].sort((a, b) => b.utilization - a.utilization).slice(0, 8);
  }, [res]);
  const info = LOAD_CASE_INFO[s.loadCase];
  return (
    <div className="analysis-tab">
      <div className="controls-row">
        <label>荷重ケース
          <select value={s.loadCase} onChange={(e) => setS({ loadCase: e.target.value as LoadCase })}>
            {(Object.keys(LOAD_CASE_INFO) as LoadCase[]).map((k) => (<option key={k} value={k}>{LOAD_CASE_INFO[k].label}</option>))}
          </select>
        </label>
        <label>フレーム材
          <select value={s.material} onChange={(e) => setS({ material: e.target.value as FrameMaterialId })}>
            {(Object.keys(FRAME_MATERIALS) as FrameMaterialId[]).map((k) => (<option key={k} value={k}>{FRAME_MATERIALS[k].name} (σy {FRAME_MATERIALS[k].yieldStress}MPa)</option>))}
          </select>
        </label>
        <button className="primary" onClick={() => run()}>構造解析 実行</button>
        <span className="chart-title small">{info.desc}</span>
      </div>
      {!res && <div className="empty-note">ボディフレーム（ロッカー・クロスメンバー・A/B/Cピラー・ルーフ・フロア・サブフレーム）を 3D 梁要素でモデル化し、剛性・応力・変形を計算します。</div>}
      {res && m && (
        <>
          <div className="metrics-row">
            <Card label="最大応力 (von Mises)" value={m.maxStressMPa.toFixed(1)} unit="MPa" tone={m.minSafetyFactor >= 1.5 ? 'ok' : m.minSafetyFactor >= 1 ? 'warn' : 'bad'} />
            <Card label="最小安全率" value={m.minSafetyFactor.toFixed(2)} tone={m.minSafetyFactor >= 1.5 ? 'ok' : m.minSafetyFactor >= 1 ? 'warn' : 'bad'} />
            <Card label="最大変位" value={m.maxDispMm.toFixed(2)} unit="mm" />
            <Card label={m.stiffnessLabel} value={m.stiffnessValue.toFixed(0)} unit={` ${m.stiffnessUnit}`} />
            <Card label="ねじり剛性" value={m.torsionalStiffnessNmPerDeg.toFixed(0)} unit="Nm/deg" />
            <Card label="曲げ剛性" value={m.bendingStiffnessNPerMm.toFixed(0)} unit="N/mm" />
            <Card label="フレーム質量" value={m.frameMassKg.toFixed(1)} unit="kg" />
            <Card label="節点数 / 梁要素数" value={`${m.nodes}`} unit={` / ${res.members.length}`} />
          </div>
          <div className="table-row">
            <table className="data-table">
              <thead><tr><th>断面</th><th>応力 [MPa]</th><th>利用率 (σ/σy)</th></tr></thead>
              <tbody>
                {topMembers.map((mem, i) => (
                  <tr key={i}>
                    <td>{mem.section}</td>
                    <td>{mem.stressMPa.toFixed(1)}</td>
                    <td>{(mem.utilization * 100).toFixed(0)} %</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="chart-title small">
              線形静解析（直接剛性法、6自由度梁要素、せん断変形考慮）。変形図は最大変位が車長の 4% になるよう誇張表示。
              荷重ケース「{info.label}」 — {info.desc}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- Mesh
function MeshTab() {
  const level = useStore((s) => s.meshLevel);
  const report = useStore((s) => s.meshReport);
  const run = useStore((s) => s.runMesh);
  const r = report;
  const verdict = r ? (r.watertight && r.degenerate === 0 && r.minAngle > 25 ? '良好' : r.watertight && r.degenerate === 0 ? '許容（品質要確認）' : '要修正') : '';
  return (
    <div className="analysis-tab">
      <div className="controls-row">
        <label>メッシュ密度
          <select value={level} onChange={(e) => useStore.setState({ meshLevel: e.target.value as MeshLevel, meshReport: null, analysisMesh: null })}>
            {(Object.keys(MESH_LEVELS) as MeshLevel[]).map((k) => (<option key={k} value={k}>{MESH_LEVELS[k].label}</option>))}
          </select>
        </label>
        <button className="primary" onClick={() => run(level)}>メッシュ生成・検査</button>
        <span className="chart-title small">編集用形状とは別に、解析用メッシュを密度を変えて再サンプル生成します。STL/OBJ 出力は上部ボタンから。</span>
      </div>
      {!r && <div className="empty-note">「メッシュ生成・検査」で解析用メッシュ（三角形サーフェス）を作成し、水密性・要素品質・体積・表面積を検査します。</div>}
      {r && (
        <>
          <div className="metrics-row">
            <Card label="密度" value={r.levelLabel} />
            <Card label="節点数" value={`${r.vertices}`} />
            <Card label="三角形数" value={`${r.triangles}`} />
            <Card label="最小内角" value={r.minAngle.toFixed(1)} unit="°" tone={r.minAngle > 25 ? 'ok' : r.minAngle > 12 ? 'warn' : 'bad'} />
            <Card label="最大内角" value={r.maxAngle.toFixed(1)} unit="°" />
            <Card label="平均アスペクト比" value={r.avgAspect.toFixed(2)} />
            <Card label="最大アスペクト比" value={r.maxAspect.toFixed(1)} tone={r.maxAspect < 6 ? 'ok' : 'warn'} />
            <Card label="最大スキュー" value={r.maxSkew.toFixed(2)} />
            <Card label="縮退要素" value={`${r.degenerate}`} tone={r.degenerate === 0 ? 'ok' : 'bad'} />
            <Card label="非多様体エッジ" value={`${r.nonManifoldEdges}`} tone={r.nonManifoldEdges === 0 ? 'ok' : 'bad'} />
            <Card label="境界エッジ（開いた穴）" value={`${r.boundaryEdges}`} tone={r.boundaryEdges === 0 ? 'ok' : 'bad'} />
            <Card label="水密性" value={r.watertight ? '水密 (closed)' : '非水密'} tone={r.watertight ? 'ok' : 'bad'} />
            <Card label="オイラー数 V−E+F" value={`${r.euler}`} />
            <Card label="体積" value={r.volume.toFixed(3)} unit="m³" />
            <Card label="表面積" value={r.surfaceArea.toFixed(3)} unit="m²" />
            <Card label="前面投影面積" value={r.frontalArea.toFixed(3)} unit="m²" />
            <Card label="総合判定" value={verdict} tone={verdict === '良好' ? 'ok' : verdict === '要修正' ? 'bad' : 'warn'} />
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------- Compare
function CompareTab() {
  const runs = useStore((s) => s.runs);
  const logs = useStore((s) => s.logs);
  const clearLogs = useStore((s) => s.clearLogs);
  const [sel, setSel] = useState<string[]>([]);
  const toggle = (id: string, kind: string) => {
    setSel((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      const sameKind = cur.filter((x) => runs.find((r) => r.id === x)?.kind === kind);
      if (sameKind.length >= 2) return [...sameKind.slice(1), id];
      return [...cur, id];
    });
  };
  const chosen = runs.filter((r) => sel.includes(r.id));
  const a = chosen[0], b = chosen[1];
  const metricKeys = a && b ? Array.from(new Set([...Object.keys(a.metrics), ...Object.keys(b.metrics)])) : [];
  const kindLabel: Record<string, string> = { cfd: 'CFD', thermal: '熱', structural: '構造', mesh: 'メッシュ' };
  return (
    <div className="analysis-tab compare-tab">
      <div className="compare-grid">
        <div>
          <div className="chart-title">解析履歴（同じ種類の2件をチェックして比較）</div>
          {runs.length === 0 && <div className="empty-note">まだ解析を実行していません。CFD・熱・構造・メッシュを実行するとここに履歴が残ります。</div>}
          <div className="run-list">
            {[...runs].reverse().map((r: RunRecord) => (
              <label key={r.id} className={sel.includes(r.id) ? 'run-row selected' : 'run-row'}>
                <input type="checkbox" checked={sel.includes(r.id)} onChange={() => toggle(r.id, r.kind)} />
                <span className="run-kind">{kindLabel[r.kind]}</span>
                <span className="run-label">{r.label}</span>
                <span className="run-meta">{new Date(r.timestamp).toLocaleTimeString()}</span>
                <span className="run-digest" title="車体パラメータのダイジェスト">{r.paramsDigest.slice(0, 8)}</span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <div className="chart-title">比較</div>
          {(!a || !b) && <div className="empty-note">同じ種類の履歴を2件選ぶと、指標ごとの差分を表示します。</div>}
          {a && b && a.kind !== b.kind && <div className="empty-note warn">異なる種類の解析です。同じ種類を2件選んでください。</div>}
          {a && b && a.kind === b.kind && (
            <table className="data-table compare-table">
              <thead><tr><th>指標</th><th>{a.label}</th><th>{b.label}</th><th>差 (B−A)</th><th>変化率</th></tr></thead>
              <tbody>
                {metricKeys.map((k) => {
                  const va = a.metrics[k], vb = b.metrics[k];
                  const both = typeof va === 'number' && typeof vb === 'number';
                  const diff = both ? vb - va : NaN;
                  const pct = both && va !== 0 ? (diff / Math.abs(va)) * 100 : NaN;
                  const betterDown = /cd|drag|power|tMax|maxStress|maxDisp|degenerate|nonManifold|boundary/i.test(k);
                  const tone = both && Math.abs(pct) > 1 ? (betterDown ? (diff < 0 ? 'good' : 'bad') : (diff > 0 ? 'good' : 'bad')) : '';
                  return (
                    <tr key={k}>
                      <td>{k}</td>
                      <td>{typeof va === 'number' ? va.toFixed(3) : String(va ?? '—')}</td>
                      <td>{typeof vb === 'number' ? vb.toFixed(3) : String(vb ?? '—')}</td>
                      <td className={tone}>{both ? (diff >= 0 ? '+' : '') + diff.toFixed(3) : '—'}</td>
                      <td className={tone}>{Number.isFinite(pct) ? (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%' : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <div className="log-panel">
        <div className="chart-title">ログ <button className="mini" onClick={clearLogs}>クリア</button></div>
        <div className="log-list">
          {logs.length === 0 && <div className="hint-line">ログはまだありません</div>}
          {[...logs].reverse().map((l, i) => (
            <div key={i} className={`log-line ${l.kind}`}>
              <span className="log-time">{new Date(l.time).toLocaleTimeString()}</span>
              <span>{l.kind === 'error' ? '✕' : l.kind === 'warn' ? '!' : l.kind === 'ok' ? '✓' : '·'} {l.text}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
