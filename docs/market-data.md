# BTC市場データ

「データ管理」→「BTC市場データ管理」で取得状況を確認できます。アプリはブラウザから公式公開APIに接続します。APIキーやアカウント権限は不要です。APIに送るのは銘柄、足種別、件数、取得範囲のみです。

## 取得と照合

- 最古のBTC取引から24時間さかのぼり、1分境界に切り下げます。既存の取引日時は初期値JST（UTC+09:00）の壁時計として解釈します。異なる固定UTCオフセットは管理画面で設定できます。夏時間の自動補正が必要な時刻は、取引日時を入力した基準を確認してください。
- 初回はBinance先物OIを先に取得します。OIのAPI提供範囲は直近30日です。最古の未取得データが提供期限に近づくと管理画面に注意・警告が出ます。Push通知はありません。
- 起動、前回正常同期から6時間以上経過した復帰、手動操作で同期します。最初のBTC取引や最古時刻が繰り上がる登録も同期の契機になります。通信・レート・アクセス制限の状態と待機時刻を系列別に保持します。APIの欠損足は長めの間隔で再確認できます。特定期間を選ぶと確定足を再照合できます。
- UTC日別・系列別に、「未取得」「正常」「取引ゼロ」「応答になし」「提供範囲外」「検証失敗」を区別します。取引ゼロはAPIが明示した場合のみ記録します。異なる取引所の値を混ぜず、OIを補間しません。公開APIの拒否やCORS制限がある環境では取得結果に失敗理由を表示します。実行中のアプリを閉じた場合は確定保存済みの日・時間帯を使い、次の同期で残りを取得します。中断ボタンで明示的に停止した場合は「今すぐ同期」で再開します。
- 将来の参照用インターフェースは非同期イテレーター `marketReadRange(seriesId, fromMs, toMs)` です。値は `start + i * interval` のUTC時刻で索引し、`status` で有効性を判定します。価格足は開始時刻を保存します。OIは公式レスポンスの `timestamp` をサンプル時刻として保持し、期間中の平均値や足の始値とはみなしません。公開SDKは観測の厳密な公開時刻を規定していないため、価格・OIの時点照合では保守的に `start + i * interval + availableAfterMs <= 比較時刻` の値を利用してください。成行売り出来高は、Binanceの総出来高から成行買い出来高を引いて求められます。累積CVDの保存はありません。

## 保存とバックアップ

専用IndexedDB `trading-journal-market-data` のv1に保存します。日次配列の値はFloat64、約定件数はUint32、状態はUint8です。既存のトレード・画像バックアップ（v10）は従来の操作で出力できます。市場データは別ファイル `.ltjmd` です。

形式は `LTJMD001` の8バイト、リトルエンディアン32ビットの目録バイト数、UTF-8 JSONの目録、日次フレームの順です。目録には形式版、UTC、系列・単位・間隔、保存範囲、UTC日付・系列を収録します。日次フレームは状態列と同じ系列の数値列を保存します。大きなファイルの復元は1フレームずつ検証後、再度1フレームずつ読み込んで統合します。既存の有効な値は優先されます。復元が容量不足で止まった場合はコミット済みの日が残り、同じファイルで再開できます。出力は利用可能なら端末内のOPFSに書き出し、対応しないブラウザではバイナリBlobを使います。

## スマホでの確認

1. 更新後にデータ管理を開き、保存済みトレード・画像が表示されることを確認します。初回同期が進行していても、管理画面を閉じて従来の操作を行えます。
2. 初回同期が完了するのを待つか、中断してから、日本時間の過去の確定済み30分を指定して取得します。5系列の件数、欠損と失敗理由、OIが5分間隔であることを確認します。
3. 同期中に中断し、「今すぐ同期」で再開します。ブラウザを閉じて開き直した後も、取得済み件数が残ることを確認します。
4. 市場データを `.ltjmd` にバックアップし、同じファイルを復元して件数が増えないことを確認します。既存の取引・画像用バックアップは従来どおり別メニューで操作します。

公式仕様の参照先

- [GRVT Candlestick](https://api-docs.grvt.io/market_data_api/#candlestick_1) · [公式Python SDK](https://github.com/gravity-technologies/grvt-pysdk)
- [Binance現物Kline](https://github.com/binance/binance-spot-api-docs/blob/master/rest-api.md#klinecandlestick-data)
- [Binance USD-M Kline](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Kline-Candlestick-Data) · [OI統計](https://developers.binance.com/docs/derivatives/usds-margined-futures/market-data/rest-api/Open-Interest-Statistics) · [公式Futuresコネクター](https://github.com/binance/binance-futures-connector-python)
