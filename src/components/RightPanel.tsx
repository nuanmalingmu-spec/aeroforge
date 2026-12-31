import { useStore } from '../store';
import { STATIONS, PARAM_META } from '../core/body';
import { PART_META_MAP } from '../core/parts';
import type { MaterialDef } from '../core/types';

function N({ label, value, unit, digits = 0 }: { label: string; value: number; unit: string; digits?: number }) {
  return (
    <div className="readout">
      <span className="ro-label">{label}</span>
      <span className="ro-val">{Number.isFinite(value) ? value.toFixed(digits) : '—'}</span>
      <span className="ro-unit">{unit}</span>
    </div>
  );
}

export function RightPanel() {
  const selection = useStore((s) => s.selection);
  const model = useStore((s) => s.model);
  const params = useStore((s) => s.params);
  const cfdResult = useStore((s) => s.cfdResult);
  const thermalResult = useStore((s) => s.thermalResult);
  const structResult = useStore((s) => s.structResult);
  const activeStation = useStore((s) => s.visits.stations[0] ?? null);
  const materials = useStore((s) => s.materials);
  const bodyMaterialId = useStore((s) => s.bodyMaterialId);

  const d = model.dims;
  const overhangF = d.L2 - d.axleF;
  const overhangR = d.L2 + d.axleR;

  return (
    <aside className="panel right-panel">
      <div className="panel-tabs">
        <span className="tab active static">数値・詳細</span>
      </div>
      <div className="panel-body">
        {selection.type === 'part' && selection.partId && <PartDetail partId={selection.partId} />}
        {selection.type === 'material' && selection.materialId && (
          <MaterialDetail material={materials.find((m) => m.id === selection.materialId)} />
        )}
        {selection.type === 'cp' && activeStation !== null && <StationDetail station={activeStation} />}

        <section className="section">
          <h3>車体サマリー</h3>
          <N label="全長" value={params.length * 1000} unit="mm" />
          <N label="全幅" value={params.width * 1000} unit="mm" />
          <N label="全高" value={model.bounds.max[1] * 1000} unit="mm" />
          <N label="ホイールベース" value={d.wb * 1000} unit="mm" />
          <N label="フロントオーバーハング" value={overhangF * 1000} unit="mm" />
          <N label="リヤオーバーハング" value={overhangR * 1000} unit="mm" />
          <N label="前面投影面積" value={model.frontalArea} unit="m²" digits={3} />
          <N label="表面積" value={model.surfaceArea} unit="m²" digits={2} />
          <N label="車内容積（目安）" value={model.volume * 1000} unit="L" digits={0} />
        </section>

        {(cfdResult || thermalResult || structResult) && (
          <section className="section">
            <h3>解析サマリー</h3>
            {cfdResult && (<>
              <N label="Cd" value={cfdResult.metrics.cd} unit="" digits={3} />
              <N label="Cl" value={cfdResult.metrics.cl} unit="" digits={3} />
              <N label="抗力 (100km/h換算は下部参照)" value={cfdResult.metrics.dragN} unit="N" digits={0} />
              <N label="CdA" value={cfdResult.metrics.cdA} unit="m²" digits={3} />
            </>)}
            {thermalResult && (<>
              <N label="最高温度" value={thermalResult.metrics.tMaxC} unit="℃" digits={1} />
              <N label="エンジン平均" value={thermalResult.metrics.tEngineC} unit="℃" digits={1} />
              <N label="ラジエター放熱" value={thermalResult.metrics.qRadiatorW} unit="W" digits={0} />
            </>)}
            {structResult && (<>
              <N label="最大応力" value={structResult.metrics.maxStressMPa} unit="MPa" digits={1} />
              <N label="最小安全率" value={structResult.metrics.minSafetyFactor} unit="" digits={2} />
              <N label={structResult.metrics.stiffnessLabel} value={structResult.metrics.stiffnessValue} unit={structResult.metrics.stiffnessUnit} digits={0} />
              <N label="フレーム質量" value={structResult.metrics.frameMassKg} unit="kg" digits={1} />
            </>)}
          </section>
        )}

        <section className="section">
          <div className="hint-line">外板素材: {materials.find((m) => m.id === bodyMaterialId)?.name ?? '—'}</div>
        </section>
      </div>
    </aside>
  );
}

function PartDetail({ partId }: { partId: string }) {
  const meta = PART_META_MAP[partId];
  const parts = useStore((s) => s.parts);
  const materials = useStore((s) => s.materials);
  const selection = useStore((s) => s.selection);
  const togglePart = useStore((s) => s.togglePart);
  const setPartMaterial = useStore((s) => s.setPartMaterial);
  const select = useStore((s) => s.select);
  if (!meta) return null;
  const st = parts[partId];
  const on = !!st?.enabled;
  return (
    <section className="section detail-card">
      <h3>{meta.name}</h3>
      <div className="hint-line">グループ: {meta.group}{meta.aero ? ' / 空力影響あり' : ''}</div>
      <label className="check-line">
        <input type="checkbox" checked={on} onChange={() => togglePart(meta.id)} />
        表示・解析対象にする
      </label>
      <div className="field-row">
        <span>素材</span>
        <select
          value={st?.materialId ?? ''}
          onChange={(e) => setPartMaterial(meta.id, e.target.value || undefined)}
        >
          <option value="">デフォルト（{materials.find((m) => m.id === meta.defaultMaterial)?.name ?? meta.defaultMaterial}）</option>
          {materials.map((m) => (
            <option key={m.id} value={m.id}>{m.name}</option>
          ))}
        </select>
      </div>
      {selection.type === 'part' && selection.partId === 'battery' && (
        <div className="hint-line">バッテリーを有効にすると熱解析の発熱源 (+260W×負荷) が追加されます。</div>
      )}
      {selection.type === 'part' && selection.partId === 'spoiler' && (
        <div className="hint-line">リヤウイングを有効にすると CFD の空力抵抗・ダウンフォース対象に追加されます。</div>
      )}
      {selection.type === 'part' && selection.partId === 'radiator' && (
        <div className="hint-line">ラジエターを無効にすると熱解析の冷却能力が失われます。</div>
      )}
      <button className="wide" onClick={() => select({ type: 'none' })}>選択解除</button>
    </section>
  );
}

function MaterialDetail({ material }: { material?: MaterialDef }) {
  const updateMaterial = useStore((s) => s.updateMaterial);
  const deleteMaterial = useStore((s) => s.deleteMaterial);
  const setBodyMaterial = useStore((s) => s.setBodyMaterial);
  const bodyMaterialId = useStore((s) => s.bodyMaterialId);
  const select = useStore((s) => s.select);
  if (!material) return <section className="section"><div className="hint-line">素材が選択されていません</div></section>;
  const upd = (patch: Partial<MaterialDef>) => updateMaterial(material.id, patch);
  return (
    <section className="section detail-card">
      <h3>素材: {material.name}</h3>
      <label className="field-row">
        <span>名称</span>
        <input type="text" value={material.name} onChange={(e) => upd({ name: e.target.value })} />
      </label>
      <label className="field-row">
        <span>色</span>
        <span className="color-wrap"><input type="color" value={material.baseColor} onChange={(e) => upd({ baseColor: e.target.value })} /><code>{material.baseColor}</code></span>
      </label>
      <SliderRow label="金属度" value={material.metalness} min={0} max={1} step={0.01} onChange={(v) => upd({ metalness: v })} />
      <SliderRow label="粗さ" value={material.roughness} min={0} max={1} step={0.01} onChange={(v) => upd({ roughness: v })} />
      <SliderRow label="クリアコート" value={material.clearcoat ?? 0} min={0} max={1} step={0.01} onChange={(v) => upd({ clearcoat: v })} />
      <SliderRow label="不透明度" value={material.opacity} min={0.05} max={1} step={0.01} onChange={(v) => upd({ opacity: v, transparent: v < 1 })} />
      <label className="check-line">
        <input type="checkbox" checked={material.transparent} onChange={(e) => upd({ transparent: e.target.checked })} />
        半透明（ガラス等）
      </label>
      <SliderRow label="密度 (kg/m³)" value={material.density} min={100} max={12000} step={10} onChange={(v) => upd({ density: v })} />
      <SliderRow label="熱伝導率 (W/mK)" value={material.conductivity} min={0.05} max={450} step={0.5} onChange={(v) => upd({ conductivity: v })} />
      <div className="btn-row">
        <button onClick={() => setBodyMaterial(material.id)} disabled={bodyMaterialId === material.id}>
          {bodyMaterialId === material.id ? '外板に使用中' : '外板に適用'}
        </button>
        <button className="danger" onClick={() => { deleteMaterial(material.id); select({ type: 'none' }); }}>削除</button>
      </div>
      <div className="hint-line">外板に使えるのは不透明な塗装系素材が推奨です。</div>
    </section>
  );
}

function StationDetail({ station }: { station: number }) {
  const model = useStore((s) => s.model);
  const overrides = useStore((s) => s.overrides);
  const setOverride = useStore((s) => s.setOverride);
  const clearStationOverrides = useStore((s) => s.clearStationOverrides);
  const beginInteraction = useStore((s) => s.beginInteraction);
  const fr = model.frames[station];
  const hasOverride = !!overrides[station]?.some(Boolean);
  const labels = ['底面中心', '底面フランジ', 'ロッカー下端', 'ロッカー上端', 'ベルト', 'ルーフ肩', 'ルーフ中心'];
  return (
    <section className="section detail-card">
      <h3>ステーション {station + 1} / {STATIONS}</h3>
      <N label="X 位置" value={fr.x * 1000} unit="mm" />
      <N label="車体幅（全幅）" value={fr.hw * 2000} unit="mm" />
      <N label="ベルトライン高" value={fr.ys * 1000} unit="mm" />
      <N label="上面（ルーフ/フード）高" value={fr.yt * 1000} unit="mm" />
      <N label="最小地上高" value={fr.yb * 1000} unit="mm" />
      <N label="キャビン度" value={fr.cabinT * 100} unit="%" />
      <div className="hint-line">制御点（上書きすると寸法パラメータより優先）{hasOverride ? ' — 上書きあり' : ''}</div>
      {fr.ctrl.map((c, k) => (
        <div className="ctrl-row" key={k}>
          <span className="ctrl-name"><i style={{ background: `hsl(${(k * 360) / 7}, 85%, 55%)` }} />P{k} {labels[k]}</span>
          <input
            className="num" type="number" step={1} value={Math.round(c.y * 1000)}
            onFocus={beginInteraction}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setOverride(station, k, { y: n / 1000, z: c.z }, true);
            }}
          />
          <input
            className="num" type="number" step={1} value={Math.round(c.z * 1000)}
            onFocus={beginInteraction}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) setOverride(station, k, { y: c.y, z: Math.max(0, n / 1000) }, true);
            }}
          />
        </div>
      ))}
      <div className="hint-line">右の数値は Y[mm] / Z[mm]。ドラッグと双方向に連動します。</div>
      {hasOverride && <button className="wide danger" onClick={() => clearStationOverrides(station)}>上書き解除</button>}
    </section>
  );
}

function SliderRow({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <div className="param-row slim">
      <div className="param-label">{label}</div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      <input className="num" type="number" min={min} max={max} step={step} value={Number(value.toFixed(step < 1 ? 2 : 0))} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); }} />
    </div>
  );
}

void PARAM_META;
