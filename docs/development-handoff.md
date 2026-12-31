# 開発引き継ぎ

## 目的と構成

個人の取引・分析・画像を端末内で管理し、約定、損益、取引計画、BTC市場データを振り返る静的PWAです。日記の保存や集計にサーバーを必要としません。外部通信は機能ごとに分離し、市場データの公式API、利用者が有効化した非公開の欠損監視・通知など、各機能の仕様に従います。

| 領域 | 主な実装・入口 | 詳細仕様 |
| --- | --- | --- |
| アプリ起動・画面 | `index.html`、`js/app.js`、`css/`、`js/trade-detail.js` | [README](../README.md)、[画面ガイド](journal-ui-v1.21.1.md) |
| 取引登録・更新・復元 | `js/trade-import-format.js`、`js/update-import-ui.js`、`js/bulk-trade-import.js`、`js/bulk-trade-update.js`、`js/legacy-trade-history.js` | [正式Import Contract](chatgpt-format.md)、[一括登録](bulk-trade-import.md)、[貼り付け例](journal-import-samples.md) |
| 履歴・集計・出力 | `js/trade-events.js`、`js/trade-state.js`、`js/trade-mutations.js`、`js/trade-period.js`、`js/stats.js`、`js/calendar.js`、`js/reports.js`、`js/pine-export.js` | [Trade state](trade-state.md)、[損益集計](pnl-accounting.md)、[Pine Export](tradingview-pine-export.md) |
| 日記保存・画像 | `js/db.js`、`js/storage.js`、`js/screenshots.js` | [Data & Privacy](../README.md#data--privacy)、[一括登録と画像](bulk-trade-import.md) |
| BTC市場チャート（C-1 / C-2 / C-3） | `js/market-chart.js`、`js/market-orderflow.js`、`css/market-chart.css`、Trade詳細 | [BTC市場チャート](market-chart.md) |
| 保有中の損益分析（D-1 / D-2） | `js/trade-excursion.js`、`js/trade-excursion-ui.js`、Trade詳細 | [損益推移分析](trade-excursion.md) |
| 市場データ | `js/market-data.js`、`js/market-storage.js`、`js/market-sync.js`、`js/market-backup.js`、`js/market-ui.js` | [BTC市場データ](market-data.md) |
| GitHub監視・Web Push | `js/market-monitor.js`、`js/market-push.js`、`monitor-template/`、非公開監視リポジトリのmain | [外部監視](market-monitor.md)、[Web Push](market-web-push.md) |
| 更新・オフライン | `manifest.webmanifest`、`js/pwa.js`、`sw.js`、`version.json` | [PWA / GitHub Pages](pwa.md) |

## 維持する設計判断

- 約定履歴を既存のTrade stateで再計算し、画面や一括操作で別計算を作らない。Gross P&L、符号付きTotal Fees、Net P&Lを区別し、未確定をゼロにしない。集計の対象は[損益集計](pnl-accounting.md)に従う。表示の丸めを保存・判定へ戻さない。([PR #25](https://github.com/yo-shi99/local-trading-journal/pull/25))
- 一括新規登録と既存履歴の補正を分離する。プレビューは読み取り専用。保存時は既存の競合検知と原子的処理を使い、補正のExpected値はnullと0を区別する。Legacy復元は明示モードで、旧損益と約定損益を二重計上しない。変更対象外のID・原文・分析・画像を維持する。([PR #20](https://github.com/yo-shi99/local-trading-journal/pull/20)、[PR #23](https://github.com/yo-shi99/local-trading-journal/pull/23)、[PR #24](https://github.com/yo-shi99/local-trading-journal/pull/24))
- 日記はIndexedDB `trading-journal-db` v5、取引・画像バックアップはv10。市場データは別のIndexedDB `trading-journal-market-data` v1と専用バイナリバックアップ `.ltjmd` v2を使用し、v1も復元できる。市場データ容量や処理時間を日記の起動に持ち込まない。日別・系列別にコミットし、復元では保存済みの正常値を優先する。([PR #26](https://github.com/yo-shi99/local-trading-journal/pull/26)、[PR #27](https://github.com/yo-shi99/local-trading-journal/pull/27))
- GRVT約定・マーク、Binance現物・先物の1分足、Binance先物OIの5分値を別系列で扱う。端末保存はUTC。最古のBTC取引の24時間前を起点に、起動、通常試行から6時間以上経過した復帰、手動操作等で取得する。期間指定と通常同期は別管理。欠損の自動再取得は1・2・4・8・16日の待機で最大5回、通信障害は欠損回数に含めない。正常なゼロ、欠損、提供範囲外を区別する。
- 監視は端末から送る管理情報だけを扱い、非公開側で状態を更新する。実取引、画像、市場値、バックアップを送らない。OIの14・25・28・30日判定、再送時の最新状態照合、失効時の再登録を維持する。受付済みと端末受信を区別する。PATは監視専用の最小権限、秘密鍵はSecrets、購読情報は暗号化して取り扱う。([PR #28](https://github.com/yo-shi99/local-trading-journal/pull/28)、[PR #29](https://github.com/yo-shi99/local-trading-journal/pull/29))
- アプリ初期化で全スクリプト読込前に既存Trade一覧を描画すると依存関数未定義となる競合をC-2回帰で検出。DOMContentLoaded後にDB初期化・描画を開始し、保存済みTradeのある再読込を遅い依存スクリプトでも維持する。DB・データ形式は変更しない。
- Service Workerはアプリの静的ファイルだけを管理する。キャッシュ対象が変わったときに識別子を更新し、追加ファイルの一覧とリリース時のアプリ表示を確認する。オフライン更新で既存DBを消去しない。

## 現行リリースと確認範囲

| 項目 | 状況 |
| --- | --- |
| 日記 | v1.29.0。D-1 main `6e01e561263945213351d22cbd091e83802e9fb0`。利用者承認HEAD `6352a8750bef8b551027c1ec8a8fefbcf3a1cf86`。キャッシュ識別子 `1.29.0-trade-excursion`。D-2はv1.30.0候補。 |
| Pixel 7a | v1.29.0 D-1 全8項目正常（利用者報告、PR #34）、v1.28.0 C-3 全8項目正常（利用者報告、PR #33）、v1.27.0 C-2 全7項目正常（利用者報告）。v1.26.0 C-1および従来のWeb Push受入も済み。 |
| 非公開監視 | C-2開始時確認main `cbe46e61470d20183008228f10fce8bdf5b44122`（変更対象外）。受入後にメール併用を無効化。切替後の実通知テストは利用者判断で省略。変更時の監視回帰10件成功。 |
| 運用権限 | 利用者報告により一時GitHub CLI認証の解除とCodespaces削除は完了済み。既存PAT・Secrets・監視状態を保持する。 |

既知の制約として、OIの提供範囲は約30日で取得できなかった市場値は復元できない場合があります。GitHub Actionsには定期実行の遅延があり、Web Push受付だけでは到着を保証できません。過去のセッションではPagesの公開ファイル取得が環境制約で拒否されましたが、デプロイの成功と利用者受入はそれぞれ確認済みです。その他の既知事項は該当機能のガイドと最新Issues・PRで確認します。

## 今後の扱い

- **承認済み**。拡張B方式（統括・UI/UX・開発・独立レビューの分離）。ドラフトPRと利用者による対象HEADの最終承認、Pixel 7a実機受入。
- **C-3完了**：既存4パネルのコンパクト表示、タッチパンとピンチ、従来の代替操作を維持。v1.28.0公開・実機受入済み。PR #33、全46スイート643件成功。
- **D-1完了**：保有中の損益推移・MFE/MAE・利益確保率。v1.29.0公開・実機受入済み、PR #34、全48スイート659件成功。
- **D-2開発中**：経過時間別推定Grossと時刻判定のシミュレーション。v1.30.0候補。詳細は[損益推移分析](trade-excursion.md)。
- **非対象**：Funding・Bid/Askは利用者判断により追加しない。D-3は未着手。監視・データ形式変更なし。
