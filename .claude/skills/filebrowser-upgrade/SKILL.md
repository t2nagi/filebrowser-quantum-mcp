---
name: filebrowser-upgrade
description: FileBrowser Quantum の新しい版（例: v2.2.0-stable）に本 MCP サーバーを対応させる。API の差分の調査、開発環境の版の差し替え、結合テスト、修正、互換表と filebrowserCompat の更新、PR の作成までを自走する。「FileBrowser の新しい版に対応して」「v2.x.y 対応」「FileBrowser のリリースを確かめて」と言われたとき、または FileBrowser Quantum の新しい版が出たことを知ったときに使う。beta の版では調査だけを行う。
---

# FileBrowser Quantum の新しい版への対応

本 MCP サーバー（filebrowser-quantum-mcp）を、FileBrowser Quantum（以下 FileBrowser）の新しい版に対応させる。人に聞かずに進め、**止まるのは「人が決めること」（最後の節）だけ**にする。

版の番号の付け方と公開の手順は `docs/release.md`（0 章と 2 章）が正しい。本スキルはそれに従う。

## 進捗の管理

作業は P0〜P6（Claude が進める）と H1〜H5（人が決める・行う）に分け、チェックリストで進捗を見えるようにする。ひな形は [references/checklist.md](references/checklist.md)。下の各節の見出しの P の番号が、チェックリストの項目に対応する。

**進捗は Multica の issue だけで管理する。** GitHub の issue、PR の説明、Claude Code のタスクの一覧には、チェックリストを置かない。

1. **始めるとき**: Multica の issue を決める。
   - **Multica の issue から動いているとき**: その issue を使う。
   - **それ以外**（手元の Claude Code で頼まれたなど）: プロジェクト filebrowser-quantum-mcp に Multica の issue を作り（`multica issue create --project <id> --description-file <file>`）、それを使う。`multica` の CLI が使えないときは、ここで止めて、そう伝える。

   ひな形の `<new>` などを埋めて、issue の説明文の末尾にチェックリストを足す（`multica issue update` で説明文全体を書き換えず、`multica issue edit-description` で足す）。説明文にチェックリストがもうあれば、それを使う。issue の状態は `in_progress` にする。
2. **項目が終わるたび**: すぐに `[x]` にし、終わったと言える条件の結果（件数、URL など）を「→」のあとに書き足す。`multica issue edit-description <id> --old "- [ ] P2 …（行の全体）" --new "- [x] P2 … → 結果"` で 1 行ずつ直す。進捗のためだけのコメントは書かない。
3. **人の判断がないと先へ進めないとき**（互換性のない変更が要る、実機で確かめられないなど）: チェックリストの今の項目に、何を決めてほしいかを書き足す。既定の値がある判断（H1 など）では止まらず、既定で進めて PR で確かめる。issue は `blocked` にし、決めてほしいことをコメントに書く。
4. **途中から再開するとき**: チェックリストを読み、最初の `[ ]` の項目から始める。`[x]` の項目は、結果が findings.md などに残っていればやり直さない。
5. **P6 が終わったら**: issue を `in_review` にする。H の項目は人が `[x]` にする（頼まれれば Claude が直す）。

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
node .claude/skills/filebrowser-upgrade/scripts/compare-api.mjs docs/api/swagger-<old>.json docs/api/swagger-<new>.json
```

- スクリプトは `src/client/api.ts` が呼ぶ操作を自動で拾い、引数・応答・応答の型の差分を出す。終了コード: `0` 差分なし、`1` 変わった操作あり、`2` 使っている操作が消えた。
- `-`（消えた）と `~`（変わった）は、2.2 でソースを読んで影響を判断する。`+` は互換性に影響しない。
- stable の版の Swagger だけを `docs/api/` に残す。beta の版のファイルは、比べたら消す。
- 残した Swagger の出典を `NOTICE` に、今ある項目と同じ書き方で足す。

### 2.2 ハンドラのソース

Swagger には挙動の変更が出ない。本 MCP は【実機】で確かめたサーバーの癖に頼っているので、ソースの差分を読む。clone はリポジトリの外（作業フォルダ）に置く。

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

[references/findings.md](references/findings.md) に、版ごとの節を足す。書き方は既存の節に合わせる（影響があるもの、影響がないと判断したものとその理由、実機で確かめること）。beta の版ならここで終える。

## 3. 実機で確かめる（P3）

開発環境は docker compose（`docs/development.md`）。FileBrowser のイメージは `.env` の `FILEBROWSER_IMAGE` で差し替える。

1. Docker Hub でタグを確かめる（`-slim` は版によって出ていない）。

   ```bash
   curl -s 'https://hub.docker.com/v2/repositories/gtstef/filebrowser/tags?page_size=50&name=<new から v を除いたもの>' | jq -r '.results[].name'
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

4. docker が使えない環境では、3 を飛ばさない。**ここで止めて**、そう報告する（実機の確認なしに対応版を出さない）。

## 4. 直す（P4）

- **安全に関わる挙動**（quirks.md の「安全」の行。上書き・削除・共有）が変わったときは、確認を省く方向には直さない。サーバーが安全になっても、MCP 側の確認は残す。
- サーバーの挙動が変わってテストの期待値を直すときは、何がどの版で変わったかをテストのコメントに書く。古い系列（例: 2.1.x）も対応に残す場合、両方の版で通る形にする。
- ツールの名前・引数・出力の項目を変えるときは、release.md 0.2 の「互換性のない変更」に当たるか確かめる。
- 新しい版で増えた機能（新しいエンドポイント、新しい引数）は、**今回は使わない**。使いたいものがあれば、報告に提案として書く。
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
2. ブランチを作ってコミットし、PR を作る。PR の説明には次を書く。
   - 調べた差分の要約と、findings.md の該当の節へのリンク
   - 直したこと、直さなかったこととその理由
   - 実機で確かめた版とテストの結果
   - 人が決めること（下の節）のうち、今回当てはまるもの
   - `Closes #<GitHub の issue の番号>`
3. ここで止める。マージ、タグの push、npm の公開の承認は、人の指示を待つ。

## 人が決めること（ここでは止まって聞く）

チェックリストの H1〜H5 に当たるものと、作業の途中で出てくるもの（互換性のない変更、新しい機能を使うか）がある。

- 古い系列（例: 2.1.x）への対応をやめるか。既定は「残す」で進め、PR で確かめる。
- 互換性のない変更（ツールの名前・引数・出力・環境変数・安全に関わる既定値）が要るとき。
- 新しい版で増えた機能を使うか。
- PR のマージと、タグ（`v0.x.y`）の push。
- npm の staged publish の承認（npmjs.com で 2 要素認証が要る。release.md 2 章の 5）と、GitHub Release の公開。
