# トレード一括登録

データ管理 → トレード一括登録で、[正式仕様](chatgpt-format.md#トレード一括登録)に沿った新規Tradeを登録できます。既存Tradeへの更新には個別のUpdate Importを使います。

1. 一括Importテキストを貼り付け、画像があれば複数選択します。どちらを先に操作しても構いません。
2. 「解析・プレビュー」で数量・時系列、損益、重複候補、画像の照合結果を確認します。約定のエラーを修正したら再解析します。
3. 各画像を展開して、紐付け先の追加・解除、分類変更、除外を行えます。画像の共有先は複数選べます。再解析では紐付け先ごとに手動追加・解除・種別変更を保持し、自動指定のみ最新テキストから再計算します。指定先がなくなった場合は再指定してください。
4. 「一括保存」を押します。画像不足は確認のうえ省略できます。「画像を保存せず、Trade・約定のみ登録」で、紐付け済み画像も含めて全画像を省略できます。約定エラーがある場合は保存できません。同一テキストの再保存は拒否されます。重複候補は、正規化した銘柄と方向・初回約定日時・価格・数量を照合して表示します。約定構成も比較し、確認後は別Tradeとして登録できます。

画像は圧縮前の `File.name` を、大文字・小文字と拡張子を含めて完全一致させます。同名と同一内容の重複選択は1枚にまとめます。同名で内容が異なる画像は手動指定が必要です。共有画像は圧縮を1回だけ行い、同じTrade・同じカテゴリの共有は1枚にまとめます。Tradeやカテゴリが異なる場合は、既存の画像保存方式で別の画像レコードとして管理します。ブラウザが物理的なBlob領域を共有する保証はなく、Backup v10ではレコードごとに画像データが含まれます。

保存後はTrade詳細のEntryまたは各約定の「編集」で原文を修正できます。一括Importの原文では、編集時も半角空白2個で継続行を指定できます。旧プレビュー版で登録した約定に形式情報がない場合は、編集画面の「一括Import形式の継続行を解析」を選択して再解析してください。約定を削除すると、画像はTradeに残り、削除した約定への参照だけが取り除かれます。

## Androidの名前照合と受入

1. 元の名前を確認できるスクリーンショット2枚をChatGPTに添付し、画像から読み取った情報とは別に、添付のファイル名を拡張子まで返すよう依頼します。名前が取得できない場合は、Androidのファイル詳細から調べてChatGPTに明示します。
2. 同じ画像をAndroidの画像選択機能から逆順で複数選択し、アプリのプレビューに表示される元ファイル名と比較します。ファイル提供元が名前を変える場合は、元ファイルを選び直すか手動で紐付けます。
3. 「共有画像」の例で同じファイルを1回選択し、ExitとEntryの両方へ分類されることを確認します。1件の分類をOtherへ変更し、テキストを再解析して手動指定が維持されることを確認します。
4. 「ファイル名不一致」の例で、自動紐付けされず、画像を省略して保存できることを確認します。保存後にアプリを開き直し、Trade・約定・画像を確認します。
5. 同じテキストを再度貼り付けて、重複候補が表示され、同一テキストの2回目の保存が拒否されることを確認します。

## 貼り付け用サンプル

各コードブロックは単独で使用できます。画像ファイル名は実際に選択する画像に合わせてください。

### 単一Closed Trade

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
実現損益: 10
手数料: 0
End Event
End Trade
```

### Add Entry・Partial SL・Partial TP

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
実現損益: -5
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
実現損益: 2.5
手数料: 0
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 125
決済数量: 1.5
実現損益: 15
手数料: 0
End Event
End Trade
```

### 複数Trade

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
実現損益: 10
手数料: 0
End Event
End Trade
Trade: 2
Event: en
更新種別: New Entry
銘柄: BTCUSDT
方向: Long
エントリー日時: 2026-12-03 12:20:08
エントリー価格: 104
ポジションサイズ: 2
手数料: 0
End Event
End Trade
```

### Open Trade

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

### 負数手数料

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
手数料: -0.000531 USDT
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
実現損益: 10
手数料: 0
End Event
End Trade
```

### 画像がないEvent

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
画像ファイル名: ["1000005550.png"]
End Event
Event: ex
更新種別: Final Exit
決済日時: 2026-12-03 12:00:05
Exit価格: 105
決済数量: 2
実現損益: 10
手数料: 0
End Event
End Trade
```

### 共有画像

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
実現損益: 10
手数料: 0
画像ファイル名: ["1000005550.png"]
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

### ファイル名不一致

別名の画像を選び、未選択・未紐付けを確認します。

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
画像ファイル名: ["1000005550.png"]
End Event
End Trade
```

### 重複登録候補

このブロックを一度保存した後、同じ内容を貼り付けます。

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
実現損益: 10
手数料: 0
End Event
End Trade
```

### Exit Review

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
実現損益: 10
手数料: 0
End Event
Event: review
更新種別: Exit Review
振り返り: 決済後の記録。
  Event: ここは文章の一部です。
Exit時Price Structure: 高値更新
画像ファイル名: ["1000005550.png"]
End Event
End Trade
```
