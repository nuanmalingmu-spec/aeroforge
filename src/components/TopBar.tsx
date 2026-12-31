import { useRef } from 'react';
import { useStore } from '../store';
import { buildAnalysisMesh, exportBinarySTL, exportOBJ } from '../core/mesh';
import type { Project } from '../core/types';

function download(filename: string, data: BlobPart, mime: string) {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function TopBar() {
  const fileRef = useRef<HTMLInputElement>(null);
  const name = useStore((s) => s.name);
  const pastLen = useStore((s) => s.past.length);
  const futureLen = useStore((s) => s.future.length);
  const meshLevel = useStore((s) => s.meshLevel);
  const cfdBusy = useStore((s) => s.cfdBusy);
  const log = useStore((s) => s.log);

  const onSave = () => {
    const p = useStore.getState().exportProject();
    const safe = (p.name || 'project').replace(/[\\/:*?"<>|]/g, '_');
    download(`${safe}.aeroforge.json`, JSON.stringify(p, null, 2), 'application/json');
    log('ok', `プロジェクトを保存: ${safe}.aeroforge.json`);
  };
  const onOpen = async (file: File) => {
    try {
      const text = await file.text();
      const p = JSON.parse(text) as Project;
      if (p.format !== 'aeroforge-project') throw new Error('AeroForge プロジェクトファイルではありません');
      useStore.getState().loadProject(p);
    } catch (e) {
      log('error', `読み込み失敗: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  const onExportStl = () => {
    const mesh = useStore.getState().analysisMesh ?? buildAnalysisMesh(useStore.getState().model, meshLevel);
    const stl = exportBinarySTL(mesh);
    download(`${name || 'body'}_${meshLevel}.stl`, stl as unknown as BlobPart, 'model/stl');
    log('ok', `STL を書き出しました（${(stl.byteLength / 1024).toFixed(0)} KB）`);
  };
  const onExportObj = () => {
    const mesh = useStore.getState().analysisMesh ?? buildAnalysisMesh(useStore.getState().model, meshLevel);
    const obj = exportOBJ(mesh);
    download(`${name || 'body'}_${meshLevel}.obj`, obj, 'text/plain');
    log('ok', 'OBJ を書き出しました');
  };

  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark">▲</span> AeroForge
        <span className="brand-sub">設計・空力・熱・構造解析</span>
      </div>
      <input
        className="project-name"
        value={name}
        onChange={(e) => useStore.setState({ name: e.target.value })}
        title="プロジェクト名"
      />
      <div className="topbar-group">
        <button onClick={() => useStore.getState().newProject()} title="新規プロジェクト">新規</button>
        <button onClick={onSave} title="プロジェクトをJSONで保存">保存</button>
        <button onClick={() => fileRef.current?.click()} title="プロジェクトを読み込む">読み込む</button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,.aeroforge.json"
          style={{ display: 'none' }}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onOpen(f);
            e.target.value = '';
          }}
        />
      </div>
      <div className="topbar-group">
        <button disabled={pastLen === 0} onClick={() => useStore.getState().undo()} title="元に戻す (Ctrl+Z)">↶ Undo</button>
        <button disabled={futureLen === 0} onClick={() => useStore.getState().redo()} title="やり直す (Ctrl+Y)">↷ Redo</button>
      </div>
      <div className="topbar-group">
        <button onClick={onExportStl} title="解析メッシュをSTLで書き出す">STL出力</button>
        <button onClick={onExportObj} title="解析メッシュをOBJで書き出す">OBJ出力</button>
      </div>
      <div className="topbar-status">
        {cfdBusy ? <span className="status running">CFD 計算中…</span> : <span className="status">準備完了</span>}
      </div>
    </header>
  );
}

// Global keyboard shortcuts for undo/redo.
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) useStore.getState().redo();
      else useStore.getState().undo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      useStore.getState().redo();
    }
  });
}
