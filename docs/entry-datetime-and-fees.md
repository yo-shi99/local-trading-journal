# Entry日時・約定手数料・損益集計

## Entry datetimeの正本

- Entry / legacy Entry / Updateともローカル日時の分または秒を受理し、タイムゾーンを推測・変換しない。
- 有効な貼り付けEntry日時は解析で明示的にフォームへ反映し、previewと保存で同じ値を使用する。default・解析時刻・保存時刻で上書きしない。
- 解析後にユーザーが日時入力を変更した場合はその操作を優先。同じ原文の再previewでも手動変更を維持する。新しい原文を解析した場合はその明示日時を反映する。
- 新規の正式Importでは原文の日時が必須です。旧原文を取引読み込み時に再解析して既存日時を書き換えることはない。
- datetime-localが秒00を分へ正規化しても、意図的な変更がなければ元の秒00表現を保持する。保存した日時は初期leg・dateにも従来どおり利用する。
- 実際にExitがEntryより前なら従来の時系列・数量チェックでInvalid／インポート保存拒否。チェックは緩和しない。

## 手数料の登録と編集

- New Entryは `cryptoJournal.entryFee` に保存します。通常の新規登録でEntry eventは生成されません。
- 既存のEntry eventとAdd Entry、Partial TP、Partial SL、Final Exitは `events[].fee` に保存します。同じevent IDのまま編集できます。
- 既存Tradeの初回Entry手数料はEntry / Trade編集で変更できます。明示的Entry eventがあれば、そのeventのfeeが集計の正本です。eventのfeeが未登録の場合もTrade本体の値は集計に含めません。
- 空欄・欠落・nullは未登録です。0は登録済みです。負数・NaN・Infinityは無効です。旧データに対する補完、配賦、逆算は行いません。
- 貼り付け用の[正式テンプレート](chatgpt-format.md)では全新規約定の手数料と、決済約定の実現損益が必須です。USD・USDC・USDTは成績分析上同一価値です。単位なしとドル記号も利用でき、その他の通貨は拒否します。

## 集計とResult

- Gross Realized P&Lは決済eventの実現損益の合計です。EntryとAdd EntryからGross realized P&Lは発生しません。
- Total Feesは初回Entryと全eventの登録済みfeeの合計です。登録が一件もなければ未登録と表示します。
- feeCoverageは、全約定が登録済みなら `complete`、一部だけなら `partial`、すべて未登録なら `none` です。全約定のfeeと決済実現損益が揃うと、Net P&L（Gross Realized P&L − Total Fees）が確定し、主成績とClosedのWin/Loss/BE判定に使用されます。決済損益がすべて登録済みで手数料が不足するときは、Grossを勝敗判定に使用します。
- 初回Entryは `cryptoJournal.entryAt`、各eventは `datetime` の日付に手数料を計上します。Net基準では同日のGrossから同日の手数料を控除します。決済を伴わない日の手数料も日別・期間集計に含まれます。期間合計の確定Netには、その期間に約定または損益がある全取引のNet確定が必要です。
- Final Summaryと旧形式の確定損益は従来どおり決済日に計上します。独立した最終決済手数料がないため、登録済みfeeは小計に含め、Netは未確定です。
- `pnlCoverage` は決済の記録状況から導出します。決済なしは対象外です。旧形式で決済日時だけが保存されている場合も損益は未確定です。一部未登録なら登録済み分を表示し、全件未登録なら損益を未確定と表示します。数量上Closedでも、勝敗・勝率・平均勝敗額・Profit Factorは確定損益が揃うまで集計対象外です。Closed件数には含めます。

## 保存・バックアップ

手数料率は決済eventのFee ÷ abs(Gross) × 100です。Grossが0か未登録、または手数料が未登録の場合は率を表示しません。手数料率やNetは都度計算します。

手数料の編集も取引のリビジョンを照合し、同じIndexedDBトランザクションで保存します。PWA 1.15.0では新しい書式定義を静的キャッシュに含めます。

DB5とバックアップv10を維持します。 `cryptoJournal.entryFee` と `events[].fee` はバックアップ・復元で保持されます。
