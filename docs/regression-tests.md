# 回帰テストの再現と記録

[GitHub Actions](../.github/workflows/trade-import-contract.yml)の成功は、ワークフローに列挙された試験の成功を示す。全回帰の成功は、対象HEADにある全スイートを実行して確認する。v1.25.1の42スイート・608件、v1.26.0の44スイート・621件と当時のCI結果は実績であり、件数は合格条件にしない。

## 環境

- Linux、Bash、Git、Python 3、Node.js（CIと合わせる場合は22）、npm、Node.jsから読み込めるPlaywright、`/usr/bin/chromium` にあるChromiumを準備する。一部の試験がこのパスを直接使用する。Playwrightが未導入なら、作業ツリー外の一時ディレクトリへ `npm install --prefix "$deps" --ignore-scripts playwright@<使用する版>` で導入し、`NODE_PATH="$deps/node_modules"` を指定する。
- リポジトリルートで別端末の実データを使わず、対象HEADをチェックアウトする。PWA更新試験で旧版を取得できるよう、浅いクローンでは基準コミットも取得する。基準SHAと対象バージョンは `tests/pwa-release-upgrade.cjs` の既定値・環境変数を確認する。
- 別ターミナルで対象チェックアウトから `python3 -m http.server 8088 --bind 127.0.0.1` を実行する。以下のURLとポートを合わせる。PWA試験の一部は独自サーバーを起動する。

## 対象の確認と実行

リポジトリルートで次のBashを実行する。`tests/` の追跡済み `.cjs` を候補とし、現行の `*-fixtures.cjs` は補助モジュールとして除外する。出力された一覧を確認し、新しい配置や拡張子が追加されていれば、diff・CI定義を照合して実行対象に含める。

```bash
set -euo pipefail
results=$(mktemp -d)
export JOURNAL_TEST_URL=http://127.0.0.1:8088
curl -fsS "$JOURNAL_TEST_URL/" >/dev/null
git ls-files 'tests/*.cjs' | sed '/-fixtures\.cjs$/d' | sort > "$results/suites.txt"
test -s "$results/suites.txt"
cat "$results/suites.txt"
{
  git rev-parse HEAD
  node --version
  node -p "require('playwright/package.json').version"
  /usr/bin/chromium --version
  date -u +%FT%TZ
} > "$results/environment.txt"
failed=0
while IFS= read -r suite; do
  code=0
  node "$suite" > "$results/${suite#tests/}.log" 2>&1 || code=$?
  printf '%s\t%s\n' "$code" "$suite" | tee -a "$results/status.tsv"
  if (( code != 0 )); then failed=1; fi
done < "$results/suites.txt"
printf 'Results at %s\n' "$results"
exit "$failed"
```

PRには対象SHA、日時、実行環境、対象スイート一覧、終了コード、ログに基づく成功・失敗・スキップ件数、未実行と理由を記録する。途中で止まった試験や終了コード0でもスキップした項目は別記する。差分に応じて正式Import Contractの同期チェック、360px幅、PWA更新・データ保持を確認する。Pixel 7a実機受入や本番通知の結果はブラウザ自動試験と分ける。ログ共有前に認証情報・個人データがないことを確認する。

非公開監視リポジトリの回帰は、承認された対象HEADで `npm ci --ignore-scripts`、`node test.cjs` を実行し、日記側とは別に記録する。
