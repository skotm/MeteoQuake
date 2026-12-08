# MeteoQuake Windows版 (Tauri)

既存のWebフロントエンド (`src/`) をそのまま使う Windows デスクトップ版。
要件は `../../meteoquake-windows` ではなくリポジトリ外の要件書が正本 (開発者用)。

## アイコンについて

`src-tauri/icons/` は生成物のため Git 管理外。ビルド前に一度だけ生成する:

```sh
npx tauri icon public/icon-512.png
```

CI (windows.yml) でもビルド前に同じコマンドを実行している。

## 開発

```sh
npm run desktop:dev    # 開発モード (Vite + Tauri)
npm run desktop:build  # NSIS インストーラーをビルド
```

前提: Rust ツールチェーンと WebView2 ランタイム (Windows 10/11 には通常同梱)。
