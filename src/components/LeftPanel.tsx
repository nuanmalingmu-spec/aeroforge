import { useStore } from '../store';
import { PARAM_META, STATIONS, type ParamKey } from '../core/body';
import { BODY_PRESETS } from '../core/presets';
import { PART_METAS, type PartGroup } from '../core/parts';
import type { PartId } from '../core/types';

const GROUPS: ('主要寸法' | '曲面・断面' | '足回り')[] = ['主要寸法', '曲面・断面', '足回り'];
const PART_GROUPS: PartGroup[] = ['ホイール', 'ガラス', 'ライト', '外装', '内装', '冷却・電装'];

function fmt(v: number, scale: number): string {
  const d = scale === 1000 ? (Math.abs(v * scale) < 200 ? 1 : 0) : 2;
  return (v * scale).toFixed(d);
}

export function LeftPanel() {
  const tab = useStore((s) => s.leftTab);
  const setTab = useStore((s) => s.setLeftTab);
  return (
    <aside className="panel left-panel">
      <div className="panel-tabs">
        <button className={tab === 'body' ? 'tab active' : 'tab'} onClick={() => setTab('body')}>車体</button>
        <button className={tab === 'parts' ? 'tab active' : 'tab'} onClick={() => setTab('parts')}>部品</button>
        <button className={tab === 'materials' ? 'tab active' : 'tab'} onClick={() => setTab('materials')}>素材</button>
      </div>
      <div className="panel-body">
        {tab === 'body' && <BodyTab />}
        {tab === 'parts' && <PartsTab />}
        {tab === 'materials' && <MaterialsTab />}
      </div>
    </aside>
  );
}

function BodyTab() {
  const params = useStore((s) => s.params);
  const overrides = useStore((s) => s.overrides);
  const activeStation = useStore((s) => s.visits.stations[0] ?? null);
  const cpEditMode = useStore((s) => s.cpEditMode);
  const setParam = useStore((s) => s.setParam);
  const applyPreset = useStore((s) => s.applyPreset);
  const resetBody = useStore((s) => s.resetBody);
  const setCpEditMode = useStore((s) => s.setCpEditMode);
  const setActiveStation = useStore((s) => s.setActiveStation);
  const clearStationOverrides = useStore((s) => s.clearStationOverrides);
  const clearAllOverrides = useStore((s) => s.clearAllOverrides);
  const beginInteraction = useStore((s) => s.beginInteraction);
  const setOverride = useStore((s) => s.setOverride);

  const overrideCount = Object.values(overrides).reduce((n, arr) => n + (arr?.filter(Boolean).length ?? 0), 0);
  const stName = activeStation !== null ? `ステーション ${activeStation + 1}/${STATIONS}` : '未選択';

  return (
    <div>
      <section className="section">
        <h3>プリセット</h3>
        <div className="preset-row">
          {BODY_PRESETS.map((p) => (
            <button key={p.id} onClick={() => applyPreset(p.id)} title={p.name}>{p.name.split('（')[0]}</button>
          ))}
        </div>
      </section>

      {GROUPS.map((g) => (
        <section className="section" key={g}>
          <h3>{g}</h3>
          {PARAM_META.filter((m) => m.group === g).map((m) => (
            <ParamRow key={m.key} k={m.key} label={m.label} unit={m.unit} scale={m.scale} min={m.min} max={m.max} step={m.step} value={params[m.key]} onChange={setParam} onBegin={beginInteraction} />
          ))}
        </section>
      ))}

      <section className="section">
        <h3>Hybrid 直接編集</h3>
        <label className="check-line">
          <input type="checkbox" checked={cpEditMode} onChange={(e) => setCpEditMode(e.target.checked)} />
          3D制御点ハンドルを表示（直接編集）
        </label>
        <div className="station-nav">
          <button onClick={() => setActiveStation(activeStation === null ? 0 : Math.max(0, activeStation - 1))} title="前のステーション (←)">◀</button>
          <select
            value={activeStation ?? ''}
            onChange={(e) => setActiveStation(e.target.value === '' ? null : Number(e.target.value))}
          >
            <option value="">ステーション未選択（車体をクリック）</option>
            {Array.from({ length: STATIONS }, (_, i) => (
              <option key={i} value={i}>ステーション {i + 1} / {STATIONS}</option>
            ))}
          </select>
          <button onClick={() => setActiveStation(activeStation === null ? 0 : Math.min(STATIONS - 1, activeStation + 1))} title="次のステーション (→)">▶</button>
        </div>
        {activeStation !== null && (
          <StationCtrlEditor
            station={activeStation}
            onBegin={beginInteraction}
            onChange={(k, y, z) => {
              setOverride(activeStation, k, { y, z }, true);
            }}
          />
        )}
        <div className="hint-line">
          {activeStation !== null ? `${stName} を選択中` : '車体をクリックするか上のリストでステーションを選択'} / 上書き制御点数: {overrideCount}
        </div>
        {activeStation !== null && (
          <button className="wide" onClick={() => clearStationOverrides(activeStation)}>このステーションの上書きを解除</button>
        )}
        {overrideCount > 0 && (
          <button className="wide danger" onClick={clearAllOverrides}>すべての上書きを解除</button>
        )}
      </section>

      <section className="section">
        <button className="wide" onClick={resetBody}>車体寸法を基準値にリセット</button>
      </section>
    </div>
  );
}

function ParamRow(props: {
  k: ParamKey; label: string; unit: string; scale: number; min: number; max: number; step: number; value: number;
  onChange: (k: ParamKey, v: number, commit?: boolean) => void;
  onBegin: () => void;
}) {
  const { k, label, unit, scale, min, max, step, value, onChange, onBegin } = props;
  const shown = value * scale;
  return (
    <div className="param-row">
      <div className="param-label">{label}</div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onPointerDown={onBegin}
        onKeyDown={onBegin}
        onChange={(e) => onChange(k, Number(e.target.value), false)}
      />
      <input
        className="num"
        type="number"
        step={scale === 1000 ? 1 : step}
        value={Number(shown.toFixed(scale === 1000 ? 0 : 2))}
        onChange={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n)) onChange(k, n / scale, true);
        }}
      />
      <span className="unit">{unit}</span>
    </div>
  );
}

function StationCtrlEditor({ station, onChange, onBegin }: {
  station: number;
  onBegin: () => void;
  onChange: (ctrl: number, y: number, z: number) => void;
}) {
  const model = useStore((s) => s.model);
  const fr = model.frames[station];
  const labels = ['底面中心', '底面フランジ', 'ロッカー下端', 'ロッカー上端', 'ベルト', 'ルーフ肩', 'ルーフ中心'];
  return (
    <div className="ctrl-table">
      <div className="ctrl-table-head">
        <span>制御点</span><span>Y [mm]</span><span>Z [mm]</span>
      </div>
      {fr.ctrl.map((c, k) => (
        <div className="ctrl-row" key={k}>
          <span className="ctrl-name"><i style={{ background: `hsl(${(k * 360) / 7}, 85%, 55%)` }} />P{k} {labels[k]}</span>
          <input
            className="num" type="number" step={1} value={Math.round(c.y * 1000)}
            onFocus={onBegin}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onChange(k, n / 1000, c.z);
            }}
          />
          <input
            className="num" type="number" step={1} value={Math.round(c.z * 1000)}
            onFocus={onBegin}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onChange(k, c.y, Math.max(0, n / 1000));
            }}
          />
        </div>
      ))}
    </div>
  );
}

function PartsTab() {
  const parts = useStore((s) => s.parts);
  const selection = useStore((s) => s.selection);
  const togglePart = useStore((s) => s.togglePart);
  const select = useStore((s) => s.select);
  return (
    <div>
      <div className="hint-line">チェックで表示/解析対象。行をクリックで詳細（素材変更）を右パネルに表示。</div>
      {PART_GROUPS.map((g) => (
        <section className="section" key={g}>
          <h3>{g}</h3>
          {PART_METAS.filter((m) => m.group === g).map((m) => {
            const st = parts[m.id];
            const on = !!st?.enabled;
            const selected = selection.type === 'part' && selection.partId === m.id;
            return (
              <div
                key={m.id}
                className={selected ? 'part-row selected' : 'part-row'}
                onClick={() => select({ type: 'part', partId: m.id as PartId })}
              >
                <input
                  type="checkbox"
                  checked={on}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => togglePart(m.id)}
                />
                <span className="part-name">{m.name}</span>
                {m.aero && <span className="badge" title="空力に影響">空力</span>}
                {st?.materialId && <span className="badge alt" title="素材上書き">素材変更</span>}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}

function MaterialsTab() {
  const materials = useStore((s) => s.materials);
  const bodyMaterialId = useStore((s) => s.bodyMaterialId);
  const selection = useStore((s) => s.selection);
  const select = useStore((s) => s.select);
  const setBodyMaterial = useStore((s) => s.setBodyMaterial);
  const addMaterial = useStore((s) => s.addMaterial);
  return (
    <div>
      <section className="section">
        <h3>車体塗装（外板）</h3>
        <div className="mat-grid">
          {materials.filter((m) => m.id.startsWith('paint_') || m.id.startsWith('custom_')).map((m) => (
            <button
              key={m.id}
              className={m.id === bodyMaterialId ? 'swatch active' : 'swatch'}
              title={m.name}
              onClick={() => setBodyMaterial(m.id)}
            >
              <i style={{ background: m.baseColor }} />
            </button>
          ))}
        </div>
        <div className="hint-line">現在: {materials.find((m) => m.id === bodyMaterialId)?.name}</div>
      </section>
      <section className="section">
        <h3>素材ライブラリ</h3>
        {materials.map((m) => (
          <div
            key={m.id}
            className={selection.type === 'material' && selection.partId === undefined && selection.materialId === m.id ? 'mat-row selected' : 'mat-row'}
            onClick={() => useStore.setState({ selection: { type: 'material', materialId: m.id } })}
          >
            <i style={{ background: m.baseColor, opacity: m.transparent ? 0.6 : 1 }} />
            <span>{m.name}</span>
          </div>
        ))}
        <button className="wide" onClick={addMaterial}>＋ カスタム素材を追加</button>
      </section>
    </div>
  );
}
