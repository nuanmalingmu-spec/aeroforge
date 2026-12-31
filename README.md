# AeroForge

自動車の車体曲面設計から空力（CFD）・熱・構造解析までを 1 つのアプリで完結させる、研究・設計向けのオープンソースデスクトップ/Web アプリケーションです。

**設計サイクル:** 形状を作る → 部品を組み込む → 物理解析する → 問題を修正する → 再解析する

- **3D エンジン:** Three.js / TypeScript / React / Vite
- **デスクトップ:** Electron（Web と同じコアエンジン）
- **保存形式:** 独自プロジェクト形式 `.aeroforge`（JSON）
- **出力:** STL / OBJ
- **単位系:** 内部 SI、画面は mm・℃ 等

## 機能（予定を含む）

| 領域 | 内容 |
| --- | --- |
| 車体曲面エンジン | 寸法・断面・制御点から車体を生成（60 断面ロフト曲面） |
| Hybrid 曲面編集 | スライダー/数値入力と 3D 制御点の直接編集を双方向連動 |
| 部品・素材 | タイヤ、ガラス、ライト、エアロ、内装、冷却、電装、マテリアル |
| メッシュ生成 | 解析用メッシュ生成と品質検査（アスペクト比・歪み・非多様体） |
| CFD | 格子ボルツマン法（D3Q19 LBM）による空力解析・圧力分布・流線 |
| 熱解析 | 有限体積法によるエンジンルーム温度場解析 |
| 構造解析 | 3D フレーム FEM によるねじり/曲げ/前面荷重の応力・変形 |
| 結果比較 | 解析ラン間の性能差とグラフ比較 |

> 解析ソルバーはブラウザ内で動作する研究向けプロトタイプです。精度はメッシュ・条件に依存します。

## ダウンロード（Windows）

ビルド済みアプリは **Releases** からダウンロードできます。

- リリース一覧: https://github.com/nuanmalingmu-spec/aeroforge/releases
- 最新版 (v0.1.0): https://github.com/nuanmalingmu-spec/aeroforge/releases/tag/v0.1.0

- **AeroForge-Setup-x.y.z.exe** — インストーラ（インストール先を選択可能）
- **AeroForge-Portable-x.y.z.exe** — インストール不要のポータブル版

未署名のため、初回起動時に Windows の SmartScreen 警告が出ることがあります（「詳細情報」→「実行」で起動できます）。デスクトップ版は Web 版と同じコアエンジンを Electron 上で動かしています。

## 開発

```bash
npm install
npm run dev         # http://localhost:5178
npm run build       # 型チェック + 本番ビルド
npm run electron:dev  # Electron で dist を表示
npm run dist:win    # Windows インストーラ/ポータブル版
```

## ライセンス

MIT
