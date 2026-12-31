import { useEffect, useState } from 'react';
import { TopBar } from './components/TopBar';
import { LeftPanel } from './components/LeftPanel';
import { RightPanel } from './components/RightPanel';
import { BottomPanel } from './components/BottomPanel';
import { Viewport } from './viewport/Viewport';
import { loadSavedProject, useStore } from './store';

function DiagnosticsBar() {
  const diagnostics = useStore((s) => s.diagnostics);
  const errors = diagnostics.filter((d) => d.level === 'error').length;
  const warns = diagnostics.filter((d) => d.level === 'warn').length;
  const [open, setOpen] = useState(false);
  if (diagnostics.length === 0) {
    return (
      <div className="diag-bar ok">
        <span className="diag-badge ok">✓ 干渉・形状チェック: 問題なし</span>
      </div>
    );
  }
  return (
    <div className={`diag-bar ${errors ? 'has-error' : 'has-warn'}`}>
      <button className="diag-toggle" onClick={() => setOpen(!open)}>
        {errors > 0 && <span className="diag-badge error">✕ エラー {errors}</span>}
        {warns > 0 && <span className="diag-badge warn">! 警告 {warns}</span>}
        <span className="diag-more">{open ? '閉じる ▲' : '詳細 ▼'}</span>
      </button>
      {open && (
        <div className="diag-list">
          {diagnostics.map((d, i) => (
            <div key={i} className={`diag-item ${d.level}`}>
              <span className="diag-level">{d.level === 'error' ? 'エラー' : '警告'}</span>
              <span>{d.message}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Toast() {
  const logs = useStore((s) => s.logs);
  const last = logs[logs.length - 1];
  const [shown, setShown] = useState<{ text: string; kind: string; key: number } | null>(null);
  useEffect(() => {
    if (!last) return;
    if (last.kind === 'info') return;
    setShown({ text: last.text, kind: last.kind, key: last.time });
    const t = setTimeout(() => setShown(null), 3500);
    return () => clearTimeout(t);
  }, [last]);
  if (!shown) return null;
  return <div key={shown.key} className={`toast ${shown.kind}`}>{shown.text}</div>;
}

function StationKeyNav() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      const s = useStore.getState();
      const cur = s.visits.stations[0] ?? -1;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        s.setActiveStation(Math.max(0, cur <= 0 ? 0 : cur - 1));
        s.select({ type: 'cp', cp: { station: Math.max(0, cur <= 0 ? 0 : cur - 1), ctrl: -1 } });
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = Math.min(59, cur + 1);
        s.setActiveStation(next);
        s.select({ type: 'cp', cp: { station: next, ctrl: -1 } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return null;
}

export default function App() {
  useEffect(() => {
    const saved = loadSavedProject();
    if (saved) {
      const s = useStore.getState();
      s.loadProject(saved);
      s.log('info', `前回のプロジェクト「${saved.name}」を復元しました`);
    } else {
      useStore.getState().log('info', 'AeroForge へようこそ。車体寸法を変えるか、部品を追加して設計を始めてください');
    }
  }, []);

  return (
    <div className="app">
      <TopBar />
      <div className="main">
        <LeftPanel />
        <div className="center">
          <div className="viewport-wrap">
            <Viewport />
          </div>
          <DiagnosticsBar />
          <BottomPanel />
        </div>
        <RightPanel />
      </div>
      <Toast />
      <StationKeyNav />
    </div>
  );
}
