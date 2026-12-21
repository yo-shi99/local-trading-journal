# Binance先物OIの未取得監視

アプリを閉じている間、**非公開のGitHubリポジトリ**のActionsが、日本時間19:15（UTC 10:15）に判定します。市場データの取得は従来どおりアプリ側で行います。

## 初期設定

1. GitHubで空の **Private** リポジトリ `yo-shi99/local-trading-journal-monitor` を作り、既定ブランチを `main` にします。公開の日記リポジトリとは別のリポジトリです。
2. 日記リポジトリの `monitor-template/` **の中身**を非公開リポジトリの直下へコピーします。`.github/workflows/market-monitor.yml`、`monitor.cjs`、`policy.js`、`test.cjs` が対象です。通知を受け取る本人のアカウントで、ワークフローを `main` にコミットします。Actionsを有効にし、ログ保持期間は必要最小限に設定します。
3. GitHubの **Settings → Developer settings → Personal access tokens → Fine-grained tokens** で、期限つきPATを作ります。Resource ownerは `yo-shi99`、Repository accessは **Only select repositories** で上記の非公開リポジトリだけ、Repository permissionsは **Actions: Read and write** です。GitHubが必須にするMetadataはRead-onlyのままにし、Contentsやその他の権限は付与しません。
4. アプリで **データ管理 → BTC市場データ管理 → 未取得監視・通知設定** を開きます。PATを登録し、「自動通知を有効にする」を選択して保存します。「接続テスト」で非公開リポジトリとワークフローを確認できます。初回送信後は、「最終反映確認」が表示されるまで待つか「反映を確認」を選択します。
5. GitHubの **Settings → Notifications → Actions** でWebまたはメールを有効にし、失敗したワークフローの通知を受信する設定にします。「テスト通知」を実行します。GitHub Actionsの「意図的な監視通知」が失敗し、実行サマリーに日本語のテスト通知が表示されることと、選択した通知先で受信できることを確認します。テスト通知は保存済みの判定状態を変更しません。

定期実行の通知は、GitHubの仕様上、最後にcronを変更したアカウントへ送られます。初期設定・後日のcron変更を意図した受信者のアカウントで行い、ローカルGitのコミット作者も本人のGitHubアカウントに結び付くメールに設定します。手動テストはPATの所有者が受信を確認します。スケジュールは遅延や未実行の可能性があります。この通知を取得期限の保証としては扱えません。

## 判定・送信・保存

- アプリが送るのは、UTCの更新日時、固定順の5系列の最終取得日時、提供期間内の最古のOI欠損・未取得日時、提供期間外の欠損の有無、同期の分類、監視の有効状態だけです。取引・スクリーンショット・バックアップ・市場データの実数値は送信対象に含みません。未取得が初回の取得計画と一致する場合、その市場データ時刻から取引時期の目安が推測される可能性があります。
- OIは14日で注意、25日で警告、28日で最終警告、30日で提供期間超過です。28日以降の解消前は日本時間で原則1日1回通知します。同じ段階や既知の超過に対する重複通知を抑えます。通常同期の対象が設定済みなら、アプリが閉じている間は最終取得の次の5分枠から未取得を推定します。期間指定だけを行った状態では、指定期間外へ推定を広げません。報告が7日以上更新されない場合は、最新報告ごとに一度通知します。未設定の端末について外部だけで状況を把握することはできません。
- 同期の部分成功や失敗でも、端末の実保存状態を読み直します。通常は24時間に1回、警告段階の変化や有効・無効の変更などは随時送信します。GitHubの受付と監視側の反映確認を別表示します。失敗時は次の操作・同期で再試行できます。古い更新により新しい状態が失われることはありません。
- 通常時はActionsが成功し、通知条件に該当する場合は判定状態の保存後に「意図的な監視通知」ステップが失敗します。対象と理由、開始時刻、提供期限は実行サマリーに表示します。受信済みの超過や、端末から日時を送らない過去の超過は、分かる範囲で表示します。「監視状態の処理」の失敗はシステム障害です。
- 非公開リポジトリには、専用 `monitor-state` ブランチのルートコミット1件として最新のスナップショットと通知記録を保持します。ワークフローの `GITHUB_TOKEN` にはこの保存に必要な `contents: write` を指定し、端末PATにはContentsを付けません。専用ブランチでは照合付きの置き換えを許可し、`main` は通常どおり保護できます。GitHub側の実行記録や到達不能になったGitオブジェクトの即時消去は保証されません。実行ログに送信データを出力せず、Actions成果物やキャッシュを保存しません。同時要求の待機枠が置き換わるなどで実行が中断された場合、端末は成功として表示しません。

## 停止・期限切れ・漏洩時

- 自動通知を無効にして保存し、停止状態の反映を確認します。その後PATを削除できます。PATが失効済み、または停止を確認できない場合は、非公開リポジトリの **Actions → BTC市場データ未取得監視 → … → Disable workflow** で停止できます。
- 期限切れ時は同じ最小権限で新しいPATを作成し、端末で再登録します。漏洩が疑われる場合はGitHubで直ちに旧PATを失効させ、端末の登録も削除してください。
- PATは対象端末のブラウザの市場データ用IndexedDBに保存します。入力はマスクされ、バックアップには含まれません。同一オリジンの悪意あるスクリプト、端末を操作できる人、ブラウザプロファイルにアクセスできる人には読み出される可能性があります。PATの共有は不要です。

## 利用枠の目安

30日あたり定期30回と通常更新最大約30回、合計約60回が基本です。標準Linuxランナーで1回数秒〜数十秒、1分単位の課金枠では目安約60分です。各ジョブの2分タイムアウトを使い切った場合の目安は約120分です。テスト通知・重要変化・再試行は追加になります。GitHub Freeでは非公開リポジトリの枠がアカウント内で共有されるため、他の利用分を含めて確認してください。

更新1回のPOSTは通常1 KB未満です。反映照会やレスポンスを含め、端末の定常通信は月に数百KB〜約2 MBを見込みます。GitHub上の状態ファイルは約1 KBで、成果物の保存はありません。ランナーの実測、メールの受信は設定後の確認項目です。

## 公式仕様

- [workflow_dispatchとFine-grained token権限](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
- [GitHub REST APIのCORS](https://docs.github.com/en/rest/using-the-rest-api/using-cors-and-jsonp-to-make-cross-origin-requests)
- [スケジュールの遅延とactor](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
- [ワークフロー実行の通知](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)
- [GitHub Actionsの無料枠](https://docs.github.com/en/billing/concepts/product-billing/github-actions)
