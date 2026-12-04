---
name: filebrowser-upgrade
description: FileBrowser Quantum の新しい版（例: v2.2.0-stable）に本 MCP サーバーを対応させる。API の差分の調査、開発環境の版の差し替え、結合テスト、修正、互換表と filebrowserCompat の更新、PR の作成までを自走する。「FileBrowser の新しい版に対応して」「v2.x.y 対応」「FileBrowser のリリースを確かめて」と言われたとき、または FileBrowser Quantum の新しい版が出たことを知ったときに使う。beta の版では調査だけを行う。
---

# FileBrowser Quantum の新しい版への対応

本 MCP サーバー（filebrowser-quantum-mcp）を、FileBrowser Quantum（以下 FileBrowser）の新しい版に対応させる。人に聞かずに進め、**止まるのは「人が決めること」（最後の節）だけ**にする。

版の番号の付け方と公開の手順は `docs/release.md`（0 章と 2 章）が正しい。本スキルはそれに従う。

## 実行の環境

このスキルは、**Multica から**（issue を割り当てられたエージェントとして）動かすのが基本。**Claude Code の CLI から直接**頼まれても、同じ結果になるように動く。違うのは次の点だけで、以降の手順はどちらでも同じ。

最初に、どちらで動いているかを決める。環境変数 `MULTICA_AGENT_ID` があり、指示に Multica の issue の ID がある → **Multica**。それ以外 → **CLI**。

| 項目 | Multica | CLI |
|---|---|---|
| `multica` の呼び方 | `"$MULTICA_CLI_PATH"` | `multica`（PATH にあるもの）。以下、どちらも `$MC` と書く（`MC="${MULTICA_CLI_PATH:-multica}"`） |
| 進捗を置く Multica の issue | 割り当てられた issue | 探して使う。なければ作る（「進捗の管理」の 1） |
| 作業フォルダ（`<作業フォルダ>`。upstream の clone、説明文やコメントの下書きなどの一時ファイル） | リポジトリの 1 つ上のワークディレクトリ。`/tmp` は使わない | `mktemp -d` で作ったフォルダ |
| ブランチ | Multica が用意したブランチ（`multica repo checkout`）をそのまま使う | `main` を最新にして、`filebrowser-<new>`（例: `filebrowser-v2.2.0-stable`）を作る。作業中の変更があれば、先に聞く |
| 人の判断を待つとき | issue を `blocked` にし、決めてほしいことをコメントに書いて、その回を終える | 会話の中で聞き、答えを待つ。答えを得られないまま終えるときは、Multica の issue を `blocked` にしてコメントを書く |
| 終わったときの報告 | 結果を issue のコメントに書く（必須） | 結果を会話で伝え、同じ内容を Multica の issue にもコメントで書く |

どちらでも、始める前に次を確かめる。足りないものがあれば、そこで止まって伝える（Multica では `blocked`、CLI では会話で）。

```bash
gh auth status                      # GitHub（リリースの確認、issue、PR）
$MC auth status                     # Multica（進捗の管理）。CLI で失敗したら、`multica login` を頼む
docker compose version              # スクリプトの実行（P2）と実機の確認（P3）
git config user.name; git config user.email   # コミットの作成者
```

- **コミットの作成者が設定されていない**とき（Multica の作業用のチェックアウトでは空のことがある）: 設定は変えず、そのコミットだけ、リポジトリの履歴と同じ作成者を環境変数で渡す（`git log -1 --format='%an%n%ae'` の値を `GIT_AUTHOR_NAME`・`GIT_AUTHOR_EMAIL`・`GIT_COMMITTER_NAME`・`GIT_COMMITTER_EMAIL` に入れて `git commit`）。
- コマンドはリポジトリのルートで実行する（`cd "$(git rev-parse --show-toplevel)"`）。
- ホストの `node` は使わない。Node.js が要るスクリプト（`compare-api.mjs`）は、使い捨ての node のコンテナで動かす（P2）。開発環境と同じく、ホストには Docker だけがあればよい。

## 進捗の管理

作業は P0〜P6（Claude が進める）と H1〜H5（人が決める・行う）に分け、チェックリストで進捗を見えるようにする。ひな形は [references/checklist.md](references/checklist.md)。下の各節の見出しの P の番号が、チェックリストの項目に対応する。

**進捗は Multica の issue だけで管理する。** GitHub の issue、PR の説明、Claude Code のタスクの一覧には、チェックリストを置かない。

1. **始めるとき**: 進捗を置く Multica の issue を決める。
   - **Multica**: 割り当てられた issue を使う。
   - **CLI**: 同じ版の issue を探す（`$MC issue search "<new>"`）。プロジェクト filebrowser-quantum-mcp の issue で、対象の版が同じものがあれば使う（v2.2.0-stable なら、既に用意してある「FileBrowser Quantum v2.2.0-stable 対応とリリース（0.2.0）」）。エージェントに割り当てられて `in_progress` のものは、別の作業と重なるので、使う前に聞く。なければ、プロジェクト（`$MC project list --output json` で ID を調べる）に作る（`$MC issue create --project <id> --title "FileBrowser Quantum <new> 対応" --description-file <作業フォルダ>/issue.md`）。CLI から使った issue の ID は、会話で伝える。

   ひな形の `<new>` などを埋めて、issue の説明文の末尾にチェックリストを足す（`$MC issue update` で説明文全体を書き換えず、`$MC issue edit-description` で足す）。説明文にチェックリストがもうあれば、それを使う。issue の状態は `in_progress` にする。
2. **項目が終わるたび**: すぐに `[x]` にし、終わったと言える条件の結果（件数、URL など）を「→」のあとに書き足す。`$MC issue edit-description <id> --old "- [ ] P2 …（行の全体）" --new "- [x] P2 … → 結果"` で 1 行ずつ直す。進捗のためだけのコメントは書かない。
3. **人の判断がないと先へ進めないとき**（互換性のない変更が要る、実機で確かめられないなど）: チェックリストの今の項目に、何を決めてほしいかを書き足し、「実行の環境」の表のとおりに聞く。既定の値がある判断（H1 など）では止まらず、既定で進めて PR で確かめる。
4. **途中から再開するとき**: チェックリストを読み、最初の `[ ]` の項目から始める。`[x]` の項目は、結果が findings.md などに残っていればやり直さない。Multica で始めた作業を CLI で続ける（またはその逆の）ときも同じ。
5. **P6 が終わったら**: issue を `in_review` にし、「実行の環境」の表のとおりに報告する。H の項目は人が `[x]` にする（頼まれれば Claude が直す）。

## GitHub の issue

**新しい版への対応を行うとき（stable の版とパッチ版）だけ**、GitHub に issue を 1 件作る。利用者に、対応を進めていることを知らせるため。beta の版の調査では作らない。

- 作るのは P0 の最後。先に `gh issue list -R t2nagi/filebrowser-quantum-mcp --state all --search "<new> in:title"` で同じ版の issue がないか確かめ、あればそれを使う。
- 中身は英語で、[references/checklist.md](references/checklist.md) の「GitHub の issue（ひな形）」に従う。**進捗のチェックリストは書かない**（進捗は Multica だけ）。Multica の URL や issue の番号も書かない（リポジトリは public で、Multica は外から見えない）。
- 作った issue の URL は、Multica の issue のチェックリストの P0 の「→」のあとに書く。
- P6 の PR の説明に `Closes #<番号>` を書き、マージで閉じるようにする。
- 途中で対応をやめたときは、理由を 1 行書いて閉じる（`gh issue close <番号> --reason "not planned" --comment "<理由>"`）。

## 0. 調べる対象を決める（P0）

1. 最新の版を確かめる。

   ```bash
   gh release list -R gtsteffaniak/filebrowser -L 10
   ```

2. 今対応している版を確かめる: `package.json` の `filebrowserCompat`、README の互換表、`compose.yaml` の `FILEBROWSER_IMAGE` の既定値。
3. [references/findings.md](references/findings.md) を読む。前に調べた版（beta など）の結果があれば、**そこから始める**（その版から新しい版への差分だけを調べる）。
4. 種類を決める。
   - **stable の版**（`-stable`）: 1〜6 をすべて行う。
   - **beta の版**（`-beta`）: 1〜3 だけを行い、結果を findings.md に残して終える。実装とリリースはしない（release.md 0.3: 対応は stable だけ）。
   - **パッチ版**（例: v2.2.1-stable）: release.md 0.4 の表に従う。確認で問題がなければ、README の互換表の「確認済み」に足すだけ。

5. stable の版とパッチ版では、GitHub の issue を作る（「GitHub の issue」の節）。

以下、`<old>` は今対応している版のタグ（例: `v2.1.0-stable`）、`<base>` は差分の起点（findings.md に前の調査があればその版、なければ `<old>`）、`<new>` は新しい版のタグ。

## 1. リリースノートを読む（P1）

```bash
gh release view <new> -R gtsteffaniak/filebrowser
```

`<base>` と `<new>` の間に出た版（beta を含む）のリリースノートも読む。本 MCP が使う機能（ファイルの一覧・読み取り・作成・上書き・移動・コピー・名前変更・削除・圧縮・展開、検索、重複の検索、共有リンク、ユーザーの情報、API トークン、`/health`）に関わる項目を拾う。

## 2. API の差分を調べる（P2）

### 2.1 Swagger

```bash
curl -fsSL -o docs/api/swagger-<new>.json \
  https://raw.githubusercontent.com/gtsteffaniak/filebrowser/<new>/backend/swagger/docs/swagger.json
docker run --rm --network none --read-only -v "$PWD":/work:ro -w /work node:24-bookworm-slim \
  node .claude/skills/filebrowser-upgrade/scripts/compare-api.mjs docs/api/swagger-<old>.json docs/api/swagger-<new>.json
```

- 使い捨ての node のコンテナで動かす（`--rm`）。イメージは開発環境（`dev/Dockerfile.dev`）と同じ `node:24-bookworm-slim`。スクリプトはファイルを読むだけなので、リポジトリを読み取り専用でマウントし、ネットワークも切る（`--network none`）。`docker compose` の開発環境を起動していなくても動く。
- スクリプトは `src/client/api.ts` が呼ぶ操作を自動で拾い、引数・応答・応答の型の差分を出す。終了コード: `0` 差分なし、`1` 変わった操作あり、`2` 使っている操作が消えた。
- `-`（消えた）と `~`（変わった）は、2.2 でソースを読んで影響を判断する。`!`（使っている操作が deprecated になった）は 2.4 の 5。
- `+`（増えた引数・項目）と「New operations」（増えた操作）は、互換性には影響しない。2.4 で分類する。
- stable の版の Swagger だけを `docs/api/` に残す。beta の版のファイルは、比べたら消す。
- 残した Swagger の出典を `NOTICE` に、今ある項目と同じ書き方で足す。

### 2.2 ハンドラのソース

Swagger には挙動の変更が出ない。本 MCP は【実機】で確かめたサーバーの癖に頼っているので、ソースの差分を読む。clone はリポジトリの外の `<作業フォルダ>`（「実行の環境」）に置く。

```bash
git clone --filter=blob:none --no-checkout https://github.com/gtsteffaniak/filebrowser.git <作業フォルダ>/fb-upstream
git -C <作業フォルダ>/fb-upstream diff <base> <new> --stat -- backend
git -C <作業フォルダ>/fb-upstream diff <base> <new> -- \
  backend/internal/web/resource.go backend/internal/web/search.go \
  backend/internal/web/duplicates*.go backend/internal/web/share.go \
  backend/internal/web/users.go backend/internal/web/middleware.go \
  backend/internal/web/httpRouter.go backend/pkg/indexing/search.go \
  backend/internal/state/shares.go backend/internal/database/share/ \
  backend/internal/adapters/fs/files/files.go
```

- `--stat` で、上の一覧にないファイルで大きく変わったもの（ファイル操作、認証、トークン）があれば、それも読む。
- blobless の clone で `git grep` や `git log -S` を使うと、すべての blob を取りにいって止まったように見える。ファイルを絞った `git diff` か `git show <tag>:<path>` を使う。
- 読む観点は [references/quirks.md](references/quirks.md)。表の行ごとに「変わった／変わっていない／分からない（実機で確かめる）」を決める。

### 2.3 結果を残す

[references/findings.md](references/findings.md) に、版ごとの節を足す。書き方は既存の節に合わせる（影響があるもの、影響がないと判断したものとその理由、実機で確かめること）。beta の版でも 2.4 を行い、そのあとで終える。

### 2.4 新しく増えた API

新しいエンドポイント、使っている操作に増えた引数・応答の項目、リリースノートの新機能は、**対応の PR では使わない**。対応の PR は、新しい版で今までどおり動かすためのもので、機能の追加を混ぜると、確かめる範囲と版の上げ方（release.md 0.2）が変わるため。ここでは分類して残し、使うかは人が決める。

1. 拾う: compare-api.mjs の「New operations」、使っている操作の `+` の行、リリースノートの新機能。
2. 1 件ずつ分類し、findings.md の版の節の「新しく増えた API」の表に書く。
   - **対象外**: `docs/design.md` §6.7 の理由に当たるもの（管理者向け、公開共有の API、メディア・外部エディタ向け、長時間接続など）。理由を書く。
   - **候補**: 本 MCP の用途（ファイルの閲覧・検索・管理、共有リンク）に役立つもの。何に使えるか、安全の注意（外に出る・消える・上書きする）、版の上げ方（ツールや任意の引数を足すならマイナー版）を書く。
3. 対象外にしたエンドポイントは、P4 で design.md §6.7 の表に足す（次の版で同じ判断をしないため）。
4. 候補が 1 件以上あれば、P6 で、候補をまとめた Multica の issue を 1 件作る（プロジェクト filebrowser-quantum-mcp、`backlog`、担当なし、タイトル「FileBrowser <new> で増えた API の活用の検討」、説明に findings.md の表と同じ内容）。PR の説明と報告に、その issue を書く。
5. **使っている操作が deprecated になった**（`!` の行）、またはリリースノートで廃止の予告があるとき: 代わりの操作を探し、移るのは互換のための修正として P4 で行う。古い系列も対応に残すなら、両方の版で動く形にする。代わりがなければ「人が決めること」。

## 3. 実機で確かめる（P3）

開発環境は docker compose（`docs/development.md`）。FileBrowser のイメージは `.env` の `FILEBROWSER_IMAGE` で差し替える。

1. Docker Hub でタグを確かめる（`-slim` は版によって出ていない）。

   ```bash
   curl -s 'https://hub.docker.com/v2/repositories/gtstef/filebrowser/tags?page_size=50&name=<new から v を除いたもの>' | grep -o '"name":"[^"]*"'
   ```

2. `.env` に `FILEBROWSER_IMAGE=gtstef/filebrowser:<タグ>` を書き、作り直す。`down -v` でデータベースを消すのは、新しい版が移行をかけると古い版に戻せなくなるため。

   ```bash
   docker compose down -v
   docker compose up -d
   docker compose exec dev ./dev/scripts/create-token.sh
   docker compose exec dev ./dev/scripts/create-test-user.sh
   docker compose logs filebrowser   # 設定の名前の変更・廃止の警告がないか
   ```

3. テストを通す。

   ```bash
   docker compose exec dev npm run lint
   docker compose exec dev npm run typecheck
   docker compose exec dev npm test
   docker compose exec dev npm run test:integration
   ```

   - 落ちたテストは、サーバーの挙動が変わったのか、環境の問題（インデックス作成中の 503 など。時間をおいてやり直す）かに分ける。
   - 挙動が変わったなら、quirks.md の行で影響を判断し、4 で直す。
   - findings.md の「実機で確かめること」も、ここで curl やテストで確かめる。

4. docker が使えない環境では、3 を飛ばさない。**ここで止めて**、「実行の環境」の表のとおりに伝える（実機の確認なしに対応版を出さない）。

## 4. 直す（P4）

- **安全に関わる挙動**（quirks.md の「安全」の行。上書き・削除・共有）が変わったときは、確認を省く方向には直さない。サーバーが安全になっても、MCP 側の確認は残す。
- サーバーの挙動が変わってテストの期待値を直すときは、何がどの版で変わったかをテストのコメントに書く。古い系列（例: 2.1.x）も対応に残す場合、両方の版で通る形にする。
- ツールの名前・引数・出力の項目を変えるときは、release.md 0.2 の「互換性のない変更」に当たるか確かめる。
- 新しい版で増えた機能（新しいエンドポイント、新しい引数）は、**今回は使わない**（2.4）。2.4 の 3（design.md §6.7 への追記）と 5（deprecated からの移行）だけをここで行う。
- 直したら、新しく確かめた挙動を `docs/development.md` の「検証済みの事実」に日付と版を付けて足し、`docs/design.md` の【実機】の記述と 1 章（対象の版、API 仕様のファイル）を直す。quirks.md の「今の挙動」も新しい版に合わせる。

## 5. 版と互換表を直す（P5）

release.md 0.3 と 0.4 に従い、次を**すべて**合わせる。

- `package.json` の `filebrowserCompat`（マイナー版の単位。例: `>=2.1.0 <2.3.0`）
- README.md と README.ja.md の互換表（「Tested with」に 3 で確かめた版）
- `compose.yaml` の `FILEBROWSER_IMAGE` の既定値と、`docs/development.md` の構成の図
- `src/client/types.ts`・`src/client/api.ts` のコメントで、版の名前を書いている所
- `package.json` の `version`（どの番号を上げるかは release.md 0.4 の表）。README の起動例の版（`@0.x.y`、`:0.x.y`）も合わせる
- 古い系列を対応から外す場合は、互換性のない変更として扱う（人が決める）

漏れを探す:

```bash
grep -rn -E '2\.1\.0|2\.1\.x|v2\.1' --include='*.md' --include='*.json' --include='*.ts' --include='*.yaml' . | grep -v -E 'node_modules|docs/api/|package-lock'
```

## 6. PR を出す（P6）

1. 3 のテストをもう一度すべて通す。
2. 「実行の環境」の表のブランチでコミットし、push して PR を作る（`gh pr create --base main`）。PR の説明には次を書く。
   - 調べた差分の要約と、findings.md の該当の節へのリンク
   - 直したこと、直さなかったこととその理由
   - 実機で確かめた版とテストの結果
   - 人が決めること（下の節）のうち、今回当てはまるもの
   - `Closes #<GitHub の issue の番号>`
3. ここで止める。マージ、タグの push、npm の公開の承認は、人の指示を待つ。
4. 報告する（「実行の環境」の表）。報告には、PR の URL、GitHub の issue の URL、人が決めることを書く。

## 人が決めること（ここでは止まって聞く）

聞き方は「実行の環境」の表のとおり（Multica では `blocked` とコメント、CLI では会話）。

チェックリストの H1〜H5 に当たるものと、作業の途中で出てくるもの（互換性のない変更、新しい機能を使うか）がある。

- 古い系列（例: 2.1.x）への対応をやめるか。既定は「残す」で進め、PR で確かめる。
- 互換性のない変更（ツールの名前・引数・出力・環境変数・安全に関わる既定値）が要るとき。
- 新しい版で増えた機能を使うか（2.4 の 4 の issue で決める。対応の PR では待たない）。
- 使っている操作が deprecated になり、代わりの操作がないとき。
- PR のマージと、タグ（`v0.x.y`）の push。
- npm の staged publish の承認（npmjs.com で 2 要素認証が要る。release.md 2 章の 5）と、GitHub Release の公開。
