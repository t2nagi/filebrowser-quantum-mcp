---
name: filebrowser-upgrade
description: FileBrowser Quantum の新しい版（例: v2.2.0-stable）に本 MCP サーバーを対応させる。API の差分の調査、開発環境の版の差し替え、結合テスト、修正、互換表と filebrowserCompat の更新、PR の作成までを自走する。「FileBrowser の新しい版に対応して」「v2.x.y 対応」「FileBrowser のリリースを確かめて」「FileBrowser の新しい版を監視して」と言われたとき、または FileBrowser Quantum の新しい版が出たことを知ったときに使う。API の追加・変更・削除を依頼者に知らせ、変更と削除は自動で対応し、追加は対応するかを確かめる。beta の版では調査と通知だけを行う。
---

# FileBrowser Quantum の新しい版への対応

本 MCP サーバー（filebrowser-quantum-mcp）を、FileBrowser Quantum（以下 FileBrowser）の新しい版に対応させる。人に聞かずに進め、**止まるのは「人が決めること」（最後の節）だけ**にする。

版の番号の付け方と公開の手順は `docs/release.md`（0 章と 2 章）が正しい。本スキルはそれに従う。

## 実行の環境

このスキルが動くのは、**Multica のタスクから起動されたとき**（issue を割り当てられたエージェントとして）と、**ユーザーが Claude Code の CLI で起動したとき**の 2 つ。どちらで起動されても、同じ結果（調査、findings.md、修正、PR、GitHub の issue）になるように動く。**CLI のときは Multica を一切読み書きしない**（issue の作成・更新、状態の変更、コメント、メンションをしない）。Multica への記録は、Multica から動くときだけ行う。違うのは次の点だけで、以降の手順はどちらでも同じ。

最初に、どちらで起動されたかを決める。環境変数 `MULTICA_AGENT_ID` があり、指示に Multica の issue の ID がある → **Multica**。それ以外 → **CLI**。

| 項目 | Multica | CLI |
|---|---|---|
| `multica` の呼び方 | `"$MULTICA_CLI_PATH"`（以下 `$MC` と書く） | 使わない |
| 進捗 | 割り当てられた issue の説明文のチェックリスト（「進捗の管理」） | Claude Code のタスクの一覧で、その場の進み具合を見せるだけ。残すものは findings.md、ブランチ、PR |
| 作業フォルダ（`<作業フォルダ>`。upstream の clone、説明文やコメントの下書きなどの一時ファイル） | リポジトリの 1 つ上のワークディレクトリ。`/tmp` は使わない | `mktemp -d` で作ったフォルダ |
| ブランチ | Multica が用意したブランチ（`multica repo checkout`）をそのまま使う | `main` を最新にして、`filebrowser-<new>`（例: `filebrowser-v2.2.0-stable`）を作る。作業中の変更があれば、先に聞く |
| 人の判断を待つとき | issue を `blocked` にし、決めてほしいことをコメントに書いて、その回を終える | 会話の中で聞き、答えを待つ |
| 変更の通知と、追加の確認（2.5） | issue のコメント（依頼者へのメンション付き）と、確認の issue | 会話で伝え、会話で聞く。答えは findings.md に残す |
| 終わったときの報告 | 結果を issue のコメントに書く（必須） | 結果を会話で伝える |

どちらでも、始める前に次を確かめる。足りないものがあれば、そこで止まって伝える（Multica では `blocked`、CLI では会話で）。

```bash
gh auth status                      # GitHub（リリースの確認、issue、PR）
$MC auth status                     # Multica（Multica から動くときだけ）
docker compose version              # スクリプトの実行（P2）と実機の確認（P3）
git config user.name; git config user.email   # コミットの作成者
```

- **コミットの作成者が設定されていない**とき（Multica の作業用のチェックアウトでは空のことがある）: 設定は変えず、そのコミットだけ、リポジトリの履歴と同じ作成者を環境変数で渡す（`git log -1 --format='%an%n%ae'` の値を `GIT_AUTHOR_NAME`・`GIT_AUTHOR_EMAIL`・`GIT_COMMITTER_NAME`・`GIT_COMMITTER_EMAIL` に入れて `git commit`）。
- コマンドはリポジトリのルートで実行する（`cd "$(git rev-parse --show-toplevel)"`）。
- ホストの `node` は使わない。Node.js が要るスクリプト（`compare-api.mjs`）は、使い捨ての node のコンテナで動かす（P2）。開発環境と同じく、ホストには Docker だけがあればよい。

## サブエージェントと出力の大きさ

トークンを多く使うのは、考える部分ではなく、**大きな出力を読む部分**（リリースノート、FileBrowser のソースの差分、テストのログ）。メインがそれを読むと、以後の手順のたびに読み直す分がかかる。次の 3 つの作業はサブエージェント（Agent ツール）に任せ、**要約だけを返させる**。

| 手順 | 任せる作業 | 返させるもの | モデル |
|---|---|---|---|
| P1 | `<base>` から `<new>` までのリリースノートをすべて読む | 本 MCP が使う機能（1 の一覧）に関わる項目だけ。版と、元の文の引用を付ける | `haiku` |
| P2（2.2） | FileBrowser のソースの差分を読む | quirks.md の行ごとの判定（変わった／変わっていない／分からない）と、根拠のファイル名・行・コードの抜粋。一覧にないファイルで、ファイル操作・認証・トークンに関わる大きな変更があれば、それも | `sonnet` |
| P3（3 の 2〜3） | 開発環境の作り直しとテストの実行 | 各コマンドの成否、テストの通過・失敗の件数、失敗したテストの名前とメッセージだけ。FileBrowser の起動のログの警告 | `haiku` |

- **任せないもの**: 2.4 の分類（破壊的か、安全に関わるか）、P4 の修正、P5・P6、人とのやり取り（Multica や会話）。判断を誤ると、確認なしの上書き・削除につながるため。grep や compare-api.mjs のような小さな作業も、任せると指示と要約の分だけ高くつくので、メインで行う。
- **指示に書くこと**: サブエージェントは何も知らない状態で始まるので、リポジトリのパス、`<base>`・`<new>`・`<作業フォルダ>`、読むファイル、返す形式（上の表）を書く。「ファイルを変更しない」「コミット・push・Multica への書き込みをしない」も書く。P2 では quirks.md の表を渡す。
- **確かめ直す**: サブエージェントの結果は要約なので、細部が落ちることがある。P2 で「変わった」「分からない」となった行と、P3 で落ちたテストは、メインが該当の差分やログを自分で読んで確かめてから、2.4 の分類と P4 に進む。
- **待つ**: 互いに関係しない作業（P1 と P2 のソースの差分など）は、サブエージェントを同時に動かしてよい。その間、メインは重ならない作業（2.1 の Swagger の比較など）を進める。ただし、すべての結果を受け取るまで終えない。Multica のタスクは、メインが終わった時点で終わるので、サブエージェントを動かしたまま終えない。
- Agent ツールが使えない環境では、メインで行い、下の方法で出力を小さくする。

**出力を小さくする**（サブエージェントの中でも、メインでも）:

- 差分は、先に `git diff --stat` で全体を見て、必要なファイルだけを `git diff <base> <new> -- <ファイル>` で読む。
- リリースノートは、1 つの版ずつ `gh release view <tag> -R gtsteffaniak/filebrowser` で読む。
- テストは、失敗だけが目立つ形で実行する（`npm run test:integration -- --reporter=dot`）。落ちたテストだけを、あとで `-t "<テストの名前>"` で詳しく実行する。
- ログは、`$P logs --tail 200 filebrowser`（P3 の `$P`）のように行数を絞り、警告とエラーを探す（`| grep -i -E 'warn|error'`）。

## 監視（新しい版が出たかを確かめる）

「FileBrowser の新しい版を監視して」「新しい版が出ていないか確かめて」と頼まれたときは、次だけを行い、新しい版の対応は、作った issue の中で行う。**CLI で頼まれたときは、1 と 2 だけを行い、新しい版があれば会話で伝える**（issue は作らない。続けて対応するかを聞く）。

1. FileBrowser のリリースを確かめる: `gh release list -R gtsteffaniak/filebrowser -L 20 --json tagName,isPrerelease,isDraft,publishedAt`
2. 対象を決める: draft でなく、版の番号が、findings.md の版の節（見出しが `## v` で始まる節）のうち、いちばん上の節の新しいほうの版（調べ済みの最新の版）より新しいもの。番号が同じなら、`-stable` は `-beta` より新しいとみなす。stable か beta かは tag の名前（`-stable` / `-beta`）で決める。GitHub の `isPrerelease` は beta でも `false` なので使わない。
3. 対象ごとに（古い順に）、Multica の issue があるかを確かめる（`$MC issue search "<tag>" --include-closed`。プロジェクト filebrowser-quantum-mcp で、タイトルにその tag があるもの）。
   - ある: 担当がいなくて `backlog` なら、担当を自分にして `todo` にする（それで対応が始まる）。それ以外は何もしない。
   - ない: issue を作る。タイトルは stable とパッチ版なら「FileBrowser Quantum <tag> 対応」、beta なら「FileBrowser Quantum <tag> の調査」。プロジェクト filebrowser-quantum-mcp、担当は自分（`--assignee-id "$MULTICA_AGENT_ID"`）、状態 `todo`、説明はリリースノートへのリンクと、チェックリスト（references/checklist.md）。作ると、その issue で本スキルが P0 から動く。
4. 新しい版がなければ、何も作らず、何も書かずに終える。

## 進捗の管理

作業は P0〜P6（Claude が進める）と H1〜H5（人が決める・行う）に分け、チェックリストで進捗を見えるようにする。ひな形は [references/checklist.md](references/checklist.md)。下の各節の見出しの P の番号が、チェックリストの項目に対応する。

**進捗は Multica の issue だけで管理する。** この節は Multica から動くときだけ行う。CLI のときは、P0〜P6 を Claude Code のタスクの一覧に入れて、その場で見せるだけにする（Multica には書かない）。GitHub の issue と PR の説明には、チェックリストを置かない。

1. **始めるとき**: 割り当てられた issue を使う。

   ひな形の `<new>` などを埋めて、issue の説明文の末尾にチェックリストを足す（`$MC issue update` で説明文全体を書き換えず、`$MC issue edit-description` で足す）。説明文にチェックリストがもうあれば、それを使う。issue の状態は `in_progress` にする。
2. **項目が終わるたび**: すぐに `[x]` にし、終わったと言える条件の結果（件数、URL など）を「→」のあとに書き足す。`$MC issue edit-description <id> --old "- [ ] P2 …（行の全体）" --new "- [x] P2 … → 結果"` で 1 行ずつ直す。進捗のためだけのコメントは書かない。
3. **人の判断がないと先へ進めないとき**（互換性のない変更が要る、実機で確かめられないなど）: チェックリストの今の項目に、何を決めてほしいかを書き足し、「実行の環境」の表のとおりに聞く。既定の値がある判断（H1 など）では止まらず、既定で進めて PR で確かめる。
4. **途中から再開するとき**: チェックリストを読み、最初の `[ ]` の項目から始める。`[x]` の項目は、結果が findings.md などに残っていればやり直さない。CLI では、findings.md とブランチの状態を見て、どこまで済んでいるかを判断する。
5. **P6 が終わったら**: issue を `in_review` にし、「実行の環境」の表のとおりに報告する。H の項目は人が `[x]` にする（頼まれれば Claude が直す）。

## GitHub の issue

**新しい版への対応を行うとき（stable の版とパッチ版）だけ**、GitHub に issue を 1 件作る。利用者に、対応を進めていることを知らせるため。beta の版の調査では作らない。

- 作るのは P0 の最後。先に `gh issue list -R t2nagi/filebrowser-quantum-mcp --state all --search "<new> in:title"` で同じ版の issue がないか確かめ、あればそれを使う。
- 中身は英語で、[references/checklist.md](references/checklist.md) の「GitHub の issue（ひな形）」に従う。**進捗のチェックリストは書かない**（進捗は Multica だけ）。Multica の URL や issue の番号も書かない（リポジトリは public で、Multica は外から見えない）。
- 作った issue の URL は、Multica から動くときは issue のチェックリストの P0 の「→」のあとに書き、CLI のときは会話で伝える。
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
   - **beta の版**（`-beta`）: 1〜2（2.5 の通知と確認まで）を行い、結果を findings.md に残して終える。実装とリリースはしない（release.md 0.3: 対応は stable だけ）。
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

[references/findings.md](references/findings.md) に、版ごとの節を足す。書き方は既存の節に合わせ、2.4 の分類の表を入れる。

### 2.4 変更を分類する

FileBrowser の API の変更（2.1 の Swagger、2.2 のソース、1 のリリースノート）を、1 件ずつ次の 4 つに分ける。findings.md の版の節に、表（API、種類、本 MCP への影響、対応）で書く。

| 種類 | 何か | 対応 |
|---|---|---|
| **追加** | 増えた操作（compare-api.mjs の「New operations」）、使っている操作に増えた引数・応答の項目（`+` の行）、リリースノートの新機能 | **対応するかを確かめる**（2.5）。対応の PR では使わない |
| **変更** | 使っている操作の引数・応答（`~` の行）や挙動（quirks.md の行）の変更 | **自動で対応する**（P4）。破壊的なものは人が決める |
| **削除** | 使っている操作の削除（`MISSING`）、deprecated（`!` の行）、リリースノートでの廃止の予告 | **自動で対応する**（P4 で代わりの操作へ移る）。代わりがないもの、破壊的なものは人が決める |
| **影響なし** | 使っていない操作の変更・削除（「Changed operations」「Removed operations」） | 知らせるだけ |

**破壊的**とみなすもの（自動では対応せず、人が決める）:

- 対応すると、本 MCP に互換性のない変更（release.md 0.2: ツールの名前・引数・出力の項目・環境変数・安全に関わる既定値の変更や削除）が要るもの。
- quirks.md の「安全」（●）の行の挙動が変わったもの。サーバーが安全な側に変わった場合も、MCP 側の確認を減らすかは人が決める。
- 代わりの操作がない削除。

### 2.5 知らせる・確かめる

P2 の終わりに、次を行う。beta の版では、ここまで行って終える（自動の対応は stable が出てから行う）。**CLI のときは**、1 の中身を会話で伝え、2 の追加ごとの確認も会話で聞く（Multica の issue は作らない）。答えは findings.md の「新しく増えた API」の表に書き、対応すると決まったものは、対応の PR のあとに別のブランチと PR で実装する。

1. **依頼者に知らせる**: Multica の issue にコメントを書き、issue の依頼者にメンションで知らせる。依頼者は `$MC issue get <id> --output json` の `requester_id`（`requester_type` が `member` のとき）。エージェントが作った issue（監視で作ったものなど）は `requester_id` が空なので、親の issue を `parent_issue_id` でたどり、最初に見つかった member の依頼者にする。見つからなければ、メンションは付けない。名前は `$MC workspace member list --output json` で引き、`[@名前](mention://member/<requester_id>)` と書く。依頼者が member でなければ、メンションは付けない。名前と ID は、このリポジトリ（public）のファイルには書かない。コメントの中身:
   - 2.4 の表の要約（追加・変更・削除・影響なしの件数と、主なもの）と、findings.md の該当の節の場所
   - 自動で対応するもの（stable なら、このあと P3 以降で進める。beta なら、stable が出てから進める）
   - 破壊的なもの: 決めてほしいこと。あれば、issue を `blocked` にする（自動で対応するものは、先に進めてよい）
   - 追加があれば、2 の確認の issue
2. **追加の確認**: 追加が 1 件以上あれば、確認の Multica の issue を 1 件作る。同じ版の系列（例: v2.2.0-beta と v2.2.0-stable）で既にあれば、それに足す（同じことを 2 回聞かない）。
   - タイトル「FileBrowser Quantum <new> で増えた API の対応確認」、プロジェクト filebrowser-quantum-mcp、親は対応の issue（`--parent`）、担当は自分（`--assignee-id "$MULTICA_AGENT_ID"`）、状態 `blocked`。
   - 説明: 追加ごとに、使い道、Claude の推奨（対応する／しない）とその理由、安全の注意（外に出る・消える・上書きする）、版の上げ方（ツールや任意の引数を足すならマイナー版）。最後に「対応するものを、このissueのコメントで教えてください」と書く。
   - 返事が来たら（その issue のコメントで、このスキルが再び呼ばれる）: 対応すると決まったものは、その issue で実装する。対応の PR とは別のブランチと PR にし、版はマイナー版を上げる。しないと決まったものは、`docs/design.md` §6.7 の表に理由付きで足す。
   - 対応の PR（P6）は、確認の返事を待たない。

## 3. 実機で確かめる（P3）

開発環境は docker compose（`docs/development.md`）。FileBrowser のイメージは `.env` の `FILEBROWSER_IMAGE` で差し替える。

**compose のプロジェクト名を必ず指定する**（`-p fbmcp-upgrade`。下のコマンドの `$P` は `docker compose -p fbmcp-upgrade`）。同じマシンに、利用者の開発環境やほかの作業の環境があることがある。名前を指定しないと、`down -v` がそのデータベースとトークンを消してしまう。

1. Docker Hub でタグを確かめる（`-slim` は版によって出ていない）。`latest`・`stable`・`beta` のタグは、新しい版が出ると指す先が変わるので使わず、版の番号の付いたタグ（例: `2.2.0-stable`）を使う。

   ```bash
   curl -s 'https://hub.docker.com/v2/repositories/gtstef/filebrowser/tags?page_size=50&name=<new から v を除いたもの>' | grep -o '"name":"[^"]*"'
   ```

2. `.env` に `FILEBROWSER_IMAGE=gtstef/filebrowser:<タグ>` を書き、作り直す。`down -v` でデータベースを消すのは、新しい版が移行をかけると古い版に戻せなくなるため。

   ```bash
   $P down -v
   $P up -d --build
   $P exec -T dev ./dev/scripts/create-token.sh
   $P exec -T dev ./dev/scripts/create-test-user.sh
   $P up -d dev                        # トークンを .env に書いたあと、dev を作り直して読み込ませる
   $P exec -T dev npm ci               # down -v で node_modules のボリュームも消えるため
   $P logs --tail 200 filebrowser | grep -i -E 'warn|error|deprecat'   # 設定の名前の変更・廃止の警告がないか
   ```

   - `up -d --wait` は使わない（一度だけ動く `filebrowser-init` が終わるので、失敗として返る）。`$P ps` で `filebrowser` が `healthy` になるのを待つ。

3. テストを通す。

   ```bash
   $P exec -T dev npm run lint
   $P exec -T dev npm run typecheck
   $P exec -T dev npm test -- --reporter=dot
   $P exec -T dev npm run test:integration -- --reporter=dot
   ```

   - 落ちたテストは、サーバーの挙動が変わったのか、環境の問題（インデックス作成中の 503 など。時間をおいてやり直す）かに分ける。
   - 挙動が変わったなら、quirks.md の行で影響を判断し、4 で直す。
   - findings.md の「実機で確かめること」も、ここで curl やテストで確かめる。

4. **古い系列も対応に残す場合**（H1 の既定）: P4 で直したあと、`.env` の `FILEBROWSER_IMAGE` を今対応している版（`<old>` のイメージ）に戻し、2〜3 をもう一度行って、結合テストが古い版でも通ることを確かめる。終わったら新しい版に戻す。
5. 終わったら、`$P down -v` で環境を消し、`.env` の `FILEBROWSER_IMAGE` を空に戻す（トークンも開発用なので消してよい）。
6. docker が使えない環境では、3 を飛ばさない。**ここで止めて**、「実行の環境」の表のとおりに伝える（実機の確認なしに対応版を出さない）。

## 4. 直す（P4）

- **安全に関わる挙動**（quirks.md の「安全」の行。上書き・削除・共有）が変わったときは、確認を省く方向には直さない。サーバーが安全になっても、MCP 側の確認は残す。
- サーバーの挙動が変わってテストの期待値を直すときは、何がどの版で変わったかをテストのコメントに書く。古い系列（例: 2.1.x）も対応に残す場合、両方の版で通る形にする。
- ツールの名前・引数・出力の項目を変えるときは、release.md 0.2 の「互換性のない変更」に当たるか確かめる。
- 2.4 で「変更」「削除」に分けたもののうち、破壊的でないものを直す。削除は、代わりの操作へ移る。破壊的なものは直さず、人の判断を待つ（自動で直せるものは先に進める）。
- 「追加」は、ここでは使わない（2.5 の確認の issue で、別に行う）。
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

見つかった行のうち、日付や版を付けた検証の記録（`docs/development.md` の「検証済みの事実」など）と、古い版のことを書いた説明は直さない。版の範囲や「対象の版」を書いた所だけを直す。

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
- 増えた API に対応するか（2.5 の確認の issue で決める。対応の PR では待たない）。
- 2.4 で破壊的とみなしたもの（本 MCP の互換性のない変更が要る、安全に関わる挙動が変わった、代わりのない削除）。
- PR のマージと、タグ（`v0.x.y`）の push。
- npm の staged publish の承認（npmjs.com で 2 要素認証が要る。release.md 2 章の 5）と、GitHub Release の公開。
