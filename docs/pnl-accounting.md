# v1.23.0 損益名称と成績集計

| 以前の表示・入力 | v1.23.0 |
| --- | --- |
| 実現損益（Gross）、累積Gross、Gross | Gross P&L |
| Event Net P&L、累積Net、Net | Net P&L |
| Fees、累積Fees、集計欄の手数料 | Total Fees |
| Realized P&L、累計実現損益 | 重複表示を整理 |
| 旧閉鎖取引・Final Summaryの損益 | 登録損益（Gross・Net不明） |
| 決済Eventの「実現損益」入力 | 正式名は Gross P&L。旧ラベルも読み込み可能 |

| 集計 | 対象と基準 |
| --- | --- |
| Gross P&L | 対象期間の決済約定に保存された手数料控除前損益。未登録を含む場合は登録済み分のみ。 |
| Total Fees | 対象期間の全約定で登録済みの符号付き手数料。Entry手数料を含み、負数のリベートは合計から差し引かれる。 |
| Net P&L | Gross P&Lと手数料が揃ったTradeについて、約定日別にGrossから対象手数料を1回だけ控除。保有中のTradeも、その時点までの全約定が確定していれば実現分を含む。 |
| 取引成績 | Net確定済みClosedのTradeを対象とし、BEもWin Rateの分母に含む。Profit Factorは正のNetの合計÷負のNetの絶対合計。Avg Win/Lossは各符号のNetの平均。期間画面は最終決済日でClosedの対象を判定。 |
| 期間・Reports | ダッシュボード・カレンダー・日週詳細・Reportsの約定日集計は同じ日付基準。Reportsの取引成績比較はClosed Trade全体をグループ化した結果で、日・月の約定日集計は別欄に掲載。 |
| 未確定と旧形式 | 不明値は空欄または未確定。部分集計の金額と確定・未確定件数を項目別に表示。Net未確定のTradeは理由を確認できる。旧形式の登録損益は独立欄に表示し、Gross・Netへ合算しない。 |
| CSV | データ管理の「損益CSV」は同じ集計ロジックを使い、現在のフィルターのTradeについて約定日別に金額・確定状況・未確定理由を出力。既存のTradeByFire向け約定CSVは互換用として別に提供。 |

[正式Import Contractと入力サンプル](chatgpt-format.md)

[393px幅の部分集計表示](images/pnl-accounting/mobile-coverage.webp)
