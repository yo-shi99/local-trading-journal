# v1.21 H〜M 要件照合

実装済みは、記載した操作と保存・表示経路があるものです。端末固有の操作はAndroid受入で別途検証します。以下のテスト名は `tests/` 配下です。

| ID | 要件 | 状態 | 実装ファイル・関数 | 対応テスト | 残課題 |
|---|---|---|---|---|---|
| H-1 | 個別Entryの重複判定 | 実装済み | `bulk-trade-import.js` の `addJournalTradeWithDuplicateCheck` | journal-v121、bulk-trade-import-unit | 実機で警告の可読性を確認 |
| H-2 | 個別・一括の判定共通化と候補確認 | 実装済み | `bulkTradeEntryKey`、`bulkTradeDuplicateCandidates`、`showJournalCandidate` | bulk-trade-import-unit、journal-v121 | なし |
| H-3 | 同一原文の解析時・保存時拒否 | 実装済み | `bulkImportReceiptForText`、`analyseBulkTradeImport`、`saveBulkTradeImport` | bulk-trade-import | なし |
| I-1 | 3モードの共通状態 | 実装済み | `bulk-trade-import-ui.js` の `renderBulkTradeImport` | journal-v121 | なし |
| I-2 | 枚数・件数・要確認のサマリー | 実装済み | `renderBulkTradeImport` | journal-v121、bulk-trade-import | なし |
| I-3 | ギャラリー・列数・画像情報 | 実装済み | `bulkTradeImageHtml` | journal-v121 | なし |
| I-4 | 絞り込み・並び順 | 実装済み | `renderBulkTradeImport` | journal-v121、bulk-trade-import | 複合フィルターの実機操作を確認 |
| I-5 | 個別確認・ズーム・前後移動 | 実装済み | `bulkTradeImageHtml`、`bindJournalImageViewport` | journal-v121 | Androidのピンチ操作 |
| I-6 | Trade別レビュー | 実装済み | `bulkTradeDraftHtml` | journal-v121 | 実データの視認性を確認 |
| I-7 | 共通紐付け編集 | 実装済み | `renderBulkTradeImport` の `bulk-link-sheet` | journal-v121 | Androidでシートのフォーカス・戻るを確認 |
| I-8 | 共有画像の紐付け単位編集 | 実装済み | `getBulkTradeImagePlan`、`bulkTradeImageRecords` | bulk-trade-import、bulk-trade-import-unit | なし |
| I-9 | 要確認理由・未選択の区別 | 実装済み | `getBulkTradeImagePlan` | bulk-trade-import-unit、journal-v121 | なし |
| I-10 | レビュー状態と再検証 | 実装済み | `getBulkTradeImagePlan`、`renderBulkTradeImport` | journal-v121 | なし |
| I-11 | 一括操作と影響件数 | 実装済み | `renderBulkTradeImport` の一括操作 | journal-v121 | 実機の複数選択を確認 |
| I-12 | カーソルメタデータ・照合・手動切り出し | 実装済み | `parseBulkImageMetadata`、`cursorMatch`、`openBulkCrop`、`drawJournalCursorCrop` | bulk-trade-import-unit、journal-v121 | 実画像のEXIF方向とドラッグ操作は実機で確認 |
| J-1 | 表示の丸めと小額保持 | 実装済み | `trade-state.js` の `formatJournalDisplayNumber` | bulk-trade-import-unit、entry-time-fees | なし |
| J-2 | 継続行エラー調査・診断 | 部分実装 | `parseBulkTradeEnvelope` | bulk-trade-import-unit | Androidのコピー・貼付で空白が変わるか未確定 |
| J-3 | 共通UI・処理状態 | 部分実装 | `journal-mobile.css`、`renderBulkTradeImport` | journal-mobile、journal-v121 | 全画面の通知・コントロールの完全な統一は未対応 |
| K-1 | 機能実行と表示切替の分離 | 実装済み | `index.html` の `journal-actions` | journal-v121 | なし |
| K-2 | トップ配置と旧機能経路 | 実装済み | `index.html`、`switchView` | journal-mobile、journal-v121 | なし |
| K-3 | 成績カードと既存集計 | 実装済み | `renderStats` | resolved-workflow、entry-time-fees | なし |
| K-4 | 期間を同じ行で選択 | 実装済み | `journal-stats-title`、`applyDrPreset` | journal-mobile | なし |
| K-5 | 折りたたみ・適用中条件 | 実装済み | `journal-search`、`gf-active-bar` | journal-mobile、journal-v121 | なし |
| K-6 | Tradeカードと補足展開 | 実装済み | `renderTrades`、`journal-card-supplement` | journal-v121、trade-management | 実データの長いメモを実機で確認 |
| K-7 | ステータス色と正しい損益表記 | 実装済み | `journalTradeStatus`、`renderTrades` | journal-v121、entry-time-fees | なし |
| K-8 | 表示密度と保持 | 実装済み | `setJournalDensity` | journal-v121 | なし |
| K-9 | カレンダーと集計の維持 | 実装済み | `switchView`、既存カレンダー | trade-management、resolved-workflow | なし |
| L-1 | 4タブと戻る | 実装済み | `selectJournalDetailTab`、`openTradeDetail` | journal-v121、trade-management | Android戻るの実機確認 |
| L-2 | 状態・損益・日時の共通ヘッダー | 実装済み | `renderTradeDetail` | journal-v121 | 実機でヘッダー密度を確認 |
| L-3 | ポジション・レビュー・画像導線 | 実装済み | `renderTradeDetail` | journal-v121 | なし |
| L-4 | 実約定に基づく数量推移とイベント色 | 実装済み | `journalPositionChart`、`getResolvedTradeState` | trade-state-unit、journal-v121 | なし |
| L-5 | 約定タイムライン・詳細・編集・画像 | 実装済み | `tradeStateAndEventsHtml`、`renderTradeDetail` | trade-management、trade-events、update-import | なし |
| L-6 | 保存済み画像の整列・管理・拡大 | 実装済み | `sortedScreenshotGroups`、`mutateSavedScreenshots`、`initScreenshotUI` | screenshots、saved-trade-images、journal-v121 | ピンチとスワイプはAndroid実機で確認 |
| L-7 | Entry/Exit各分析項目と原文 | 実装済み | `cryptoTradeDetails`、`exitUpdateDetailsHtml` | chatgpt-format、crypto-journal | なし |
| L-8 | 更新・編集操作の維持 | 実装済み | `editTradeEntry`、`openEventEditor` | trade-management、update-import | なし |
| M-1 | 個別画面の共通構成・モード | 実装済み | `setJournalEntryMode`、`showForm` | journal-v121、analysis-import | Androidキーボードを確認 |
| M-2 | 新規TradeはImport初期表示 | 実装済み | `resetUpdateImport` | journal-v121、resolved-workflow | なし |
| M-3 | 原文の折りたたみと失効 | 実装済み | `analyseUpdateImport`、`invalidateUpdateImport` | analysis-import、update-import | なし |
| M-4 | 新規Entryの解析カード | 実装済み | `renderImportPreview` | journal-v121、chatgpt-format | なし |
| M-5 | 重複候補とエラーの区別 | 実装済み | `renderImportPreview`、`addJournalTradeWithDuplicateCheck` | journal-v121 | なし |
| M-6 | 個別画像のギャラリー・分類 | 実装済み | `renderUpdateImportImages`、`screenshotTiles` | update-import、entry-exit | なし |
| M-7 | 既存Trade情報とEvent解析 | 実装済み | `renderUpdateImportTarget`、`renderImportPreview` | update-import、journal-v121 | なし |
| M-8 | 更新前後比較 | 実装済み | `renderImportPreview` | update-import、entry-time-fees | なし |
| M-9 | 必須値と任意5グループ・保持 | 実装済み | `initCryptoFields`、`journal-manual-review` | analysis-import、journal-v121 | なし |
| M-10 | エラー表示・検証状態 | 部分実装 | `invalidateReviewedManualFields`、`analyseUpdateImport` | update-import、resolved-workflow | Importは件数・一覧と原文へのフォーカスあり。暗号資産の手動保存エラーに項目別リンクを追加。約定編集にも項目別リンクを追加。旧フォームの全種エラーは未対応 |
| M-11 | 保存フッター・二重操作防止 | 部分実装 | `confirmUpdateImport`、`journal-manual-actions` | trade-management、journal-v121 | 個別・約定編集・一括で破棄確認。キーボード・Safe Area・Android戻るは実機受入 |

## PR #21 追加確認

個別Importでは約定のUTCオフセットを明示入力します。JSTは `+09:00`、不明なら空欄です。画像側のオフセットは画像情報の値を使用し、空欄を推定しません。同名画像が複数ある場合は画像情報を付与しません。既存画像はそのままです。

履歴の実Eventには保存時のIDで画像を関連付けます。New Entry・Final Summary・Exit Reviewは用途を示す型のみで、架空のIDは保存しません。画像種別は参照から独立しています。

Androidでは個別Importと一括レビューでテキストや画像を変更し、システムの戻る操作を押してください。破棄確認を拒否し、画像・種別・プレビューが残ることを確認します。再度戻って破棄を承認し、別の登録にドラフトが持ち越されないことを確認します。JST約定とUTCカーソルの画像を登録・復元し、約定タブから画像を開いて照合結果を確認してください。
