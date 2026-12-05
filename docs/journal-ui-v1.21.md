# v1.21の画面操作

トップの新規Trade・一括登録・Pine Exportは各画面を直接起動します。成績下のTrade一覧・カレンダー・Reportsは表示先の切替です。検索・フィルターは見出しで開き、適用中の条件は見出しの下に表示されます。Trade一覧では標準とコンパクトを切り替えられます。

銘柄ボタンからTrade詳細を開きます。概要ではポジションと残数量の履歴、約定では履歴と編集、画像では保存済み画像、分析ではEntryとExitの記録を確認できます。約定に保存済み画像の参照がある場合は、画像件数を押すと対象画像を表示します。

個別Importでは原文を貼り付け、画像を選択し、解析結果を確認して保存します。解析後の原文はタップして再展開できます。既存Tradeへ追加する場合は残数量、平均建値、累積Gross・Fees・Netの変化を確認してください。Exit Reviewは約定を追加しません。

## Android実機受入

1. Pixel 7aでホームとTrade一覧を表示し、操作ボタン、成績、表示形式、フィルターが横にスクロールせず使えることを確認します。
2. 新規Tradeを個別・一括の両方で登録し、同じ初回約定が候補になることと、同一の一括原文は解析時に保存できなくなることを確認します。
3. [一括Importの新旧サンプル](bulk-trade-import.md)を使い、画像名、表示切替、照合、種別編集、カーソル部分拡大を確認します。
4. Trade詳細の各タブ、戻る操作、画像・原文の保存後表示を確認します。ソフトウェアキーボード表示中も入力欄と保存操作にアクセスできるか確認します。
5. 更新後は同じオリジンのアプリ画面を全部閉じて開き直し、旧Trade・Event・画像とオフライン起動を確認します。

## Chromiumの画面キャプチャ

合成Tradeと画像で撮影しました。トップ、フィルター、標準・コンパクト表示、一括登録の3表示、カーソル部分拡大、Trade詳細4タブ、個別登録の重複候補を含みます。主に320px幅で、重複候補は1024px幅です。

![v1.21のChromium画面キャプチャ](images/journal-v1.21-chromium.webp)

### 個別キャプチャ

- [トップ・操作と成績](images/journal-v1.21/01-top.webp) · [フィルター展開](images/journal-v1.21/02-filters.webp) · [標準カード](images/journal-v1.21/06-standard.webp) · [コンパクト](images/journal-v1.21/07-compact.webp)
- [Open](images/journal-v1.21/15-status-open.webp) · [Win](images/journal-v1.21/15-status-win.webp) · [Loss](images/journal-v1.21/15-status-loss.webp) · [BE](images/journal-v1.21/15-status-be.webp) · [Invalid](images/journal-v1.21/15-status-invalid.webp) · [判定保留](images/journal-v1.21/15-status-pending.webp)
- [概要](images/journal-v1.21/08-overview.webp) · [約定](images/journal-v1.21/08-events.webp) · [画像](images/journal-v1.21/08-images.webp) · [分析](images/journal-v1.21/08-analysis.webp)
- [個別Import](images/journal-v1.21/12-individual-import.webp) · [手動入力](images/journal-v1.21/13-manual.webp) · [更新前後](images/journal-v1.21/14-before-after.webp) · [入力エラー](images/journal-v1.21/16-import-error.webp) · [重複候補](images/journal-v1.21/09-entry-duplicate.webp)
- [ギャラリー](images/journal-v1.21/03-gallery.webp) · [個別確認と部分拡大](images/journal-v1.21/04-cursor.webp) · [Trade別](images/journal-v1.21/05-review-trades.webp) · [共通編集](images/journal-v1.21/10-link-sheet.webp) · [手動範囲指定](images/journal-v1.21/11-manual-region.webp) · [複数選択](images/journal-v1.21/17-image-batch.webp) · [共有と要確認](images/journal-v1.21/18-shared-warning.webp)

[貼り付け用の全16例](journal-import-samples.md)と[要件別の照合表](journal-v1.21-audit.md)も参照できます。
