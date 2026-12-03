# TradingView Pine Export

アプリのメニューから **TradingView Pine Export** を開き、保存時の銘柄、開始日・終了日、保存日時のタイムゾーンを選びます。生成結果は「コピー」または「.pineをダウンロード」で取得できます。自動コピーに失敗した場合は選択されたテキストを手動コピーできます。

- 対象は暗号資産のTradeです。選んだ保存銘柄の完全一致を使います。例えば `BTC` と `BTCUSDT` は別々に選びます。TradingView側はベース資産とUSD系のクオートを照合し、取引所や現物・Perpの違いは許容します。価格換算はありません。
- 指定日の両端を含みます。期間中に約定した取引と、期間中に保有していた取引の全約定を出力します。初回Entryは明示的なEntry eventが優先です。存在しない場合は保存済みの初回Entry情報を使用します。Invalidは除外します。
- 保存日時にはタイムゾーン情報がありません。JST（固定UTC+09:00）またはUTCを明示選択します。秒を保ったUNIXミリ秒で出力し、チャート側のタイムゾーン設定で再解釈しません。
- 保存済みの価格を使用し、ローソク足の値域に合わせません。ラベルだけを価格から上下にずらし、約定時刻と元の価格は保持します。元の価格はラベルのツールチップで確認でき、**Marker Vertical Offset** を0にするとラベルも元の価格に戻ります。
- 背景は各バーの開始・終了時刻と保有区間の重複で選びます。途中でEntryとExitが完結するバーも対象です。異なる勝敗が同じバーに重なる場合はオレンジ色です。勝敗のない取引は勝敗色を付けません。終了時刻を取得できないバーには色を付けません。
- 接続線は保存済みの初回Entryと実際のFinal Exitを結びます。初期値はOFFです。日時や価格が欠ける旧記録に架空の約定は作りません。
- **Show Average Entry** は初期値OFFです。Add EntryがあるTradeに、Trade詳細と同じ残数量基準の平均建値を表示します。部分決済では価格を維持し、Add Entry時に「直前の平均建値 × 残数量」と追加の約定金額を合計して新しい残数量で割ります。Closedは全決済で線が終わり、Openは出力時点までです。
- 500個ずつのlabel・line上限を生成前に検査します。超過時は期間を縮めてください。期間を分割しても、選んだ取引の全履歴を含むため長大な1取引は分割で解消しない場合があります。
- 静的な履歴スナップショットです。日記の更新後は再生成が必要です。

[TradingViewの制限](https://www.tradingview.com/pine-script-docs/writing/limitations/) · [時間座標](https://www.tradingview.com/pine-script-docs/concepts/time/) · [Lines and boxes](https://www.tradingview.com/pine-script-docs/visuals/lines-and-boxes/)

## 表示設定

- **Marker Size** はSmall／Normal／Largeで、初期値はNormalです。Enは青、Adは水色、Tpは緑、Slは赤、Exは黄の背景付きラベルです。Tp／Exは上側、En／Ad／Slは下側に表示し、連続する約定は3段の距離を巡回します。**Marker Vertical Offset** の初期値は約定価格の0.24%です。時間足・ズーム・近接約定の件数によっては重なることがあります。
- **Show Marker Background** と **Show Marker Text** は初期値ONです。背景のみなら色付きの丸、文字のみならチャートの文字色で表示します。両方OFFにするとマーカーを隠します。
- 接続線は水色の幅1の破線です。**Connection Line Width** と **Connection Line Style** で変更できます。平均建値はオレンジの幅3の実線で、**Average Entry Line Width** と **Average Entry Line Color** で変更できます。
- **Background Transparency** の初期値は94です。Win／Loss／BEの色を確認しづらい場合は値を下げると濃くなります。

## TradingViewでの受入確認

1. [BTCUSDTサンプル](examples/tradingview-btc.pine) をPine Editorに貼り付けてチャートへ追加します。2026年12月1日〜2日（JST）の4 Trade・12約定です。期待値と参照したBinance現物1時間足は [約定一覧・Trade別集計](examples/tradingview-btc.md) を参照してください。
2. `BINANCE:BTCUSDT` の時間足を5m・15m・30m・1H・4Hに変更します。En、Ad、Tp、Sl、Exの時刻とツールチップの価格を約定一覧と照合します。1H／4Hではマーカーの色と上下の間隔を確認し、必要に応じてオフセットや文字サイズを調整してください。
3. チャートの表示タイムゾーンを変更します。Trade 1のEnはJSTで12月1日17:15:23、UTCで同日08:15:23です。
4. 背景色を確認します。Trade 1はWin、Trade 2はLoss、Trade 3はBE、Trade 4はOpenで勝敗色なしです。4Hなどでは、実際の保有期間が重複していなくても、同じローソク足に異なる勝敗が入ると混合色になります。**Show Trade Connection** をONにし、Closedの3件だけに初回EntryからFinal Exitへの接続線が出ることを確認します。
5. **Show Average Entry** をONにします。Trade 1は12月1日19:15:02の部分決済で60,700を維持し、21:15:41の追加で60,950に更新され、23:15:20に線が終わります。Trade 4は12月2日の追加で59,900から59,850に更新され、出力時点の12月3日00:00:00まで表示されます。時刻はJSTです。
6. `BINANCE:ETHUSDT` に変更し、BTCのマーカー・線・背景が消え、銘柄警告が出ることを確認します。

AndroidでGboardのクリップボード履歴から貼り付けると、インデントが崩れる場合があります。Pine Editorの入力欄を長押しし、Androidの編集メニューにある「貼り付け」で直接貼り付けてください。この方法でインデントが維持され、コンパイルできたことを確認しています。

## 既存アプリの平均建値と成績

Trade詳細、履歴サマリー、更新プレビューの平均建値は、累積全Entryの加重平均から、保有残数量の加重平均に変わります。全決済後は最終決済直前の値を表示します。初回100×2、部分決済1、追加130×1の例では110から115に変わります。さらに0.5を部分決済し145×0.5を追加した例では、115から122.5に変わります。Long／Shortで同じ式を使います。

レポートの約定価格帯と累積投資額は全Entryの約定価格と数量が基準です。計画SLリスク、計画R、決済日に配賦するリスク、リスクに対するP&L率も従来の全Entry約定ベースを使用します。保存されたSL・TP、実現損益、手数料、勝敗、日別・期間集計、CSV、バックアップの形式と履歴は保持されます。
