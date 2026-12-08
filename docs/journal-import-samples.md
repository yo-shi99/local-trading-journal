# 取引テキストの貼り付け用サンプル

コードブロックの中身だけを貼り付けます。画像名は選択した元ファイル名と一致させ、画像と約定のUTCオフセットは分かっているものを使ってください。個別の更新例は対応する既存Tradeを開いて使用します。

## 1. 旧v1.20.0形式

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
End Event
End Trade
```

## 2. カーソル日時付き単一Trade

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"TradingView","kind":"chart","raw":"12/03 12:00","datetime":"2026-12-03T12:00","offset":"+09:00","timeframe":"15m","meaning":"bar-start","readable":true}
```

## 3. 複数Trade・複数Event

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: sl
更新種別: Partial SL
決済日時: 2026-12-03 09:30:02
決済価格: 95
決済数量: 1
Gross P&L: -5
手数料: 0
End Event
Event: ad
更新種別: Add Entry
日時: 2026-12-03 09:30:02
価格: 130
数量: 1
手数料: -0.02 USDT
End Event
Event: tp
更新種別: Partial TP
決済日時: 2026-12-03 10:00:03
決済価格: 120
決済数量: 0.5
Gross P&L: 2.5
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 125
決済数量: 1.5
Gross P&L: 15
手数料: 0
End Event
End Trade
Trade: 2
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 12:00:05
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
```

## 4. 共有画像・複数照合結果

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
Trade: 2
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 12:32:05
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"TradingView","kind":"chart","raw":"12/03 12:00","datetime":"2026-12-03T12:00","offset":"+09:00","timeframe":"15m","meaning":"bar-start","readable":true}
```

## 5. カーソル日時不一致

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"TradingView","kind":"chart","raw":"12/03 08:00","datetime":"2026-12-03T08:00","offset":"+09:00","timeframe":"15m","meaning":"bar-start","readable":true}
```

## 6. カーソル判読不可

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"TradingView","kind":"chart","offset":"+09:00","timeframe":"15m","meaning":"bar-start","readable":false}
```

## 7. 時間足・タイムゾーン不明

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"TradingView","kind":"chart","raw":"12/03 12:00","datetime":"2026-12-03T12:00","meaning":"bar-start","readable":true}
```

## 8. カーソルのない約定履歴画像

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"取引履歴","kind":"execution"}
```

## 9. 元画像部分拡大情報付き

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
End Event
End Trade
画像情報: {"name":"1000005550.png","source":"TradingView","kind":"chart","raw":"12/03 12:00","datetime":"2026-12-03T12:00","offset":"+09:00","timeframe":"15m","meaning":"bar-start","readable":true,"crop":[0.32,0.9,0.28,0.08]}
```

## 10. 画像なしTrade・Event

```text
Bulk Trade Import: 1
Trade: 1
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
End Event
End Trade
```

## 11. 個別 New Entry

```text
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 09:00:01
エントリー価格: 100
ポジションサイズ: 2
手数料: 0
```

## 12. 個別 Add Entry

```text
更新種別: Add Entry
日時: 2026-12-03 09:30:02
価格: 130
数量: 1
手数料: -0.02 USDT
```

## 13. 個別 Partial TP

```text
更新種別: Partial TP
決済日時: 2026-12-03 10:00:03
決済価格: 120
決済数量: 0.5
Gross P&L: 2.5
手数料: 0
```

## 14. 個別 Partial SL

```text
更新種別: Partial SL
決済日時: 2026-12-03 09:30:02
決済価格: 95
決済数量: 1
Gross P&L: -5
手数料: 0
```

## 15. 個別 Final Exit

```text
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
Gross P&L: 10
手数料: 0
```

## 16. 個別 Exit Review

```text
更新種別: Exit Review
Exit理由: 予定した価格帯に到達
振り返り: ルール通りに決済
```
