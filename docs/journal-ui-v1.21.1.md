# v1.21.1 画面レビューと受入手順

## 要件照合

| ID | 対応 | 確認範囲 |
|---|---|---|
| N-1 | ヘッダーと3つの起動ボタン、成績カードを再配置 | 5幅のレイアウト検証 |
| N-2 | 一覧を1つのカード構造に置換。補足内に履歴、分類、編集・削除を配置 | 標準・簡易、状態、詳細展開のキャプチャ |
| N-3 | 詳細タイトル・状態・損益を整理。概要以外のヘッダーを縮小 | 4タブのキャプチャ |
| N-4 | 概要をポジション・数量推移・振り返り・画像カードに分割 | Open・Closedのキャプチャ |
| N-5 | 共通の表示用フォーマッターを追加。主要画面で使用 | 既存の補足・旧表示には従来精度の経路も残る |
| N-6 | 主要日時の区切り・日付境界、保有時間を整形 | 秒、日・年またぎの表示テスト |
| N-7 | 保存値から生成する階段グラフに軸とイベント表示を追加 | グラフと時刻・数量のリスト |
| N-8 | 指示本文に独立した記述なし | N-7、N-9で関連する数量グラフと約定表示を確認 |
| N-9 | 約定を先頭に表示し、旧状態サマリーを補足へ移動 | 状態を読む既存テストとタイムライン |
| N-10 | 単一グリッド、1〜3列、contain、共通画像編集シート | カテゴリ混在・画像比率・保存済み画像 |
| N-11 | EntryとExitを切り替え、分析項目をカードに分割 | 長文・原文の保持 |
| N-12〜N-16 | 初期一覧、選択色、フィルター、表示件数、Reportsの選択と幅制約 | Reports全6カテゴリと13サブカテゴリの幅検証 |
| N-17・N-18 | 詳細4タブを等幅、紫背景と選択属性で同期 | 320・360・393・768・1024px |
| N-19〜N-23 | 編集対象選択、既存イベント識別、入力モード、変更前後、保存トランザクション | 関連画像の確認は編集内で可能。画像の編集・追加は編集を閉じて関連画像タブで実施 |

## 編集経路

登録済みのEntry / Add Entry / Partial TP / Partial SL / Final Exit、Final Summary、Exit Reviewは、保存済みのIDまたは既存の識別方式で統合エディターに渡します。画像は保存済みの参照から表示します。銘柄・方向・分析を持つ旧暗号資産Entryは同じエディターの手動欄から編集できます。暗号資産のTrade共通情報ではタグ・ルール・ミス・メモを編集します。旧株式のTrade共通情報は従来フォームを使用します。イベント追加は共通の「＋ 更新を追加」から従来Importへ進みます。

比較は既存Trade stateから生成し、表示精度で差が見えない項目は「変更の保存精度」で確認できます。保存時は原文と手動欄を再検証し、IndexedDBのリビジョン照合後に既存レコードを更新します。

## Android実機受入

1. 旧アプリでBackupを保存し、同一オリジンの旧画面をすべて閉じて起動し直す。v1.21.1を確認し、既存データとオフライン起動を試す。サイトデータは保持する。
2. トップから標準・簡易一覧、フィルター、カレンダー、Reportsの全カテゴリを開く。左右への移動、長文、選択タブの色、キーボード表示中の保存操作を確認する。
3. 約定・画像を持つTradeで全タブを確認する。縦長・横長の画像を2列・3列で表示して時間軸が残ることを確認し、ピンチ・スワイプと画像編集を試す。
4. 同じ秒・種別の別Eventを編集対象から選ぶ。Import・手動を切り替え、変更前後の比較、更新種別違い、Androidの戻る操作で破棄を拒否したときの保持を確認する。
5. 保存後に約定ID・画像参照・原文が保持されることを確認する。個別・一括の登録、カーソル日時照合、独立した検証環境でのBackup復元、Pine Exportを試す。

## 画面キャプチャ

Chromiumで合成Tradeを表示しました。BTCUSDT ShortのサンプルはEntry 53,027.5、Exit 52,984.4、Gross 0.43、Fees 0.477052、Net -0.047052、保有13分55秒です。

旧「Entry / Analysisを編集」は、明示EntryのEvent編集と、旧Entryの手動フォームに分岐していました。旧「Entryをテキストで編集」は原文を解析し、選択中のEntryを履歴更新トランザクションへ渡していました。旧「Entry分析・画像を手動編集」は分析・基本情報・画像ドラフトを含む既存フォームを開いていました。新しい編集対象一覧で、このうち暗号資産の約定・分析の編集を統合エディターに集約し、画像管理は既存の画像参照を使うギャラリーへまとめています。

### 393pxの個別キャプチャ

1. [トップ上段](images/journal-v1.21.1/01-home-upper.webp)
2. [トップから一覧](images/journal-v1.21.1/02-home-full.webp)
3. [標準カード](images/journal-v1.21.1/03-standard-card.webp)
4. [簡易カード](images/journal-v1.21.1/04-compact-card.webp)
5. [補足詳細](images/journal-v1.21.1/05-card-extra.webp)
6. [全ステータス](images/journal-v1.21.1/06-status-cards.webp)
7. [概要](images/journal-v1.21.1/07-detail-overview.webp)
8. [旧Entry基準の約定](images/journal-v1.21.1/08-detail-events.webp) · [明示Entryのカード](images/journal-v1.21.1/08b-explicit-entry.webp) · [全5種の約定](images/journal-v1.21.1/08c-all-executions.webp)
9. [画像](images/journal-v1.21.1/09-detail-images.webp)
10. [Entry分析](images/journal-v1.21.1/10-analysis-entry.webp)
11. [Exit分析](images/journal-v1.21.1/11-analysis-exit.webp)
12. [Open Trade](images/journal-v1.21.1/12-open-detail.webp)
13. [数量推移](images/journal-v1.21.1/13-position-chart.webp)
14. [画像2列](images/journal-v1.21.1/14-gallery-2.webp)
15. [画像3列](images/journal-v1.21.1/15-gallery-3.webp)
16. [画像編集シート](images/journal-v1.21.1/16-image-sheet.webp)
17. [Reports Trade duration](images/journal-v1.21.1/17-reports-duration.webp)
18. [daytime](images/journal-v1.21.1/18-reports-daytime.webp) · [dte](images/journal-v1.21.1/18-reports-dte.webp) · [perf](images/journal-v1.21.1/18-reports-perf.webp) · [risk](images/journal-v1.21.1/18-reports-risk.webp) · [tags](images/journal-v1.21.1/18-reports-tags.webp) · [ticker](images/journal-v1.21.1/18-reports-ticker.webp)
19. [編集対象](images/journal-v1.21.1/19-edit-picker.webp)
20. [New Entryテキスト編集](images/journal-v1.21.1/20-entry-import.webp)
21. [Partial TP手動編集](images/journal-v1.21.1/21-partial-manual.webp)
22. [編集前後比較](images/journal-v1.21.1/22-comparison.webp)
23. [編集エラー](images/journal-v1.21.1/23-edit-error.webp)
24. [破棄確認](images/journal-v1.21.1/24-discard-confirmation.webp)

約定タブは保存済みEventと旧Entry基準に共通カードを使います。旧Entryには新しいEvent IDを保存しません。編集時に数量・時系列等の問題が新しく発生する場合や、既存の数量不足が悪化する場合は保存を拒否します。既存の不整合を修復する編集は実行できます。
