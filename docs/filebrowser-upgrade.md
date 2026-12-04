# FileBrowser Quantum の新しい版への対応手順

FileBrowser Quantum（以下 FileBrowser）が新しい版を出したときに、本 MCP サーバーを対応させる手順。版の付け方と、何をしたらどの番号を上げるかは [release.md](release.md) の 0 章に従う。公開の作業は release.md の 2 章。

本書は、調べる順序と、調べた結果の書き残し方を決める。前もって調べた結果は付録に残し、次に対応する人がそこから始められるようにする。

---

## 1. いつ始めるか

- 対象は **stable の版だけ**（release.md 0.3）。beta の版が出たときは、2 章と 3 章の調査だけを先に行い、結果を付録に残す（実装とリリースはしない）。stable が出たら、beta からの差分だけを調べればよい。
- 新しい版に気づく方法: GitHub の [gtsteffaniak/filebrowser](https://github.com/gtsteffaniak/filebrowser) で **Watch → Custom → Releases** を有効にする。または `gh release list -R gtsteffaniak/filebrowser -L 5` で確かめる。
- 版の名前は `v2.2.0-beta`、`v2.2.0-stable` の形。Docker のイメージのタグは先頭の `v` がない形（`gtstef/filebrowser:2.2.0-stable`）。`-slim` が付いたタグは、版によって出ていないことがある（Docker Hub で確かめる）。

## 2. 机上の調査（API の差分）

### 2.1 リリースノートを読む

```bash
gh release view <tag> -R gtsteffaniak/filebrowser
```

本 MCP サーバーが使う機能（ファイルの一覧・読み取り・書き込み・移動・削除・圧縮・展開、検索、重複の検索、共有リンク、ユーザーの情報、API トークン）に関わる項目に印を付ける。

### 2.2 Swagger を比べる

新しい版の Swagger を `docs/api/` に置き、今の版と比べる。

```bash
curl -fsSL -o docs/api/swagger-<tag>.json \
  https://raw.githubusercontent.com/gtsteffaniak/filebrowser/<tag>/backend/swagger/docs/swagger.json
```

```bash
docker compose exec dev node dev/scripts/compare-api.mjs docs/api/swagger-v2.1.0-stable.json docs/api/swagger-<tag>.json
```

`compare-api.mjs` は、`src/client/api.ts` が呼んでいる操作（メソッドとパス）を自動で拾い、それぞれの引数・応答・応答の型の項目の増減を出す。終了コードは、差がなければ `0`、変わった操作があれば `1`、使っている操作が消えていれば `2`。

- `-`（消えた）と `~`（変わった）は、必ず 2.3 でソースを読んで影響を判断する。
- `+`（増えた）は、互換性には影響しない。新しい機能として使うかどうかは、今回の対応とは別に決める。
- Swagger を `docs/api/` に足したら、`NOTICE` に出典を書く（今の版の書き方に合わせる）。

### 2.3 ハンドラのソースを比べる

Swagger には挙動（ステータスコード、既定値、上限、パスの形）の変更が出ない。本 MCP サーバーは、設計書で【実機】と印を付けたサーバーの癖に頼っているので、次のファイルの差分を読む。

```bash
git clone --filter=blob:none --no-checkout https://github.com/gtsteffaniak/filebrowser.git fb-upstream
cd fb-upstream
git diff <今の版> <新しい版> -- \
  backend/internal/web/resource.go backend/internal/web/search.go \
  backend/internal/web/duplicates*.go backend/internal/web/share.go \
  backend/internal/web/users.go backend/internal/web/middleware.go \
  backend/internal/web/httpRouter.go backend/pkg/indexing/search.go \
  backend/internal/state/shares.go backend/internal/database/share/ \
  backend/internal/adapters/fs/files/files.go
```

- `fb-upstream` は作業用のフォルダに置き、このリポジトリの中には置かない。
- `git grep` や `git log -S` は blobless の clone ですべての blob を取りにいくので、とても遅い。上のように、ファイルを絞った `git diff` を使う。
- 読むときの観点は 4 章の表。

### 2.4 調査の結果を残す

結果は付録（本書の末尾）に、版ごとの節として書き足す。内容は次の 3 つ。

- 本 MCP サーバーに影響する変更と、その対応（コードの修正、説明文の修正、テストの修正、対応しない）
- 影響しないと判断した変更と、その理由
- 実機で確かめないと分からないこと（3 章で確かめる）

## 3. 実機での確認

### 3.1 開発環境を新しい版にする

`compose.yaml` のイメージのタグは `.env` の `FILEBROWSER_IMAGE` で差し替えられる。まず `.env` だけを変えて試し、問題がなければ 5 章で `compose.yaml` の既定値を変える。

```bash
# .env
FILEBROWSER_IMAGE=gtstef/filebrowser:2.2.0-stable-slim
```

```bash
docker compose down -v
docker compose up -d
docker compose exec dev ./dev/scripts/create-token.sh
docker compose exec dev ./dev/scripts/create-test-user.sh
```

- `down -v` でデータベースを消す。古い版のデータベースを新しい版で開くと移行が走り、古い版に戻せなくなるため。トークンも消えるので作り直す。
- `dev/filebrowser/config.yaml` に、新しい版で名前が変わった・なくなった設定がないか、起動のログ（`docker compose logs filebrowser`）で確かめる。

### 3.2 テストを通す

```bash
docker compose exec dev npm run lint
docker compose exec dev npm run typecheck
docker compose exec dev npm test
docker compose exec dev npm run test:integration
```

結合テスト（`test/integration`）は、4 章の癖の多くを実際のサーバーで確かめている。落ちたテストは、次のどちらかに分ける。

- **サーバーの挙動が変わった**: 4 章の表で影響を判断し、MCP サーバーのコードか、テストの期待値を直す。テストの期待値を直すときは、何が変わったかをテストのコメントに書く。
- **環境の問題**（インデックス作成中の 503 など）: 時間をおいてやり直す。

### 3.3 手動の確認

[manual-test.md](manual-test.md) の項目を、新しい版のサーバーで行う。特に、確認画面（C・F）と共有リンク（G）は必ず行う。上書きと削除の安全に関わるため。

### 3.4 結果を残す

- 新しく分かった挙動は、[development.md](development.md) の「検証済みの事実」に日付と版を付けて書き足す。
- 設計書（[design.md](design.md)）の【実機】の記述が変わったら直す。1 章の対象の版も直す。

## 4. 確かめる観点（本 MCP サーバーが頼っている癖）

設計書で【実機】と印を付けた挙動のうち、版が変わると壊れやすいもの。左の列のファイルが、その挙動に頼っている。

| 観点 | 今の挙動（v2.1.0-stable） | 頼っている所 | 主に確かめるテスト |
|---|---|---|---|
| 0 バイトのファイルの読み取り | `content` が `empty-file-x6OlSil` になる | `src/client/api.ts`（`EMPTY_FILE_PLACEHOLDER`） | read-tools「empty file」 |
| `skipExtendedAttrs` と `content` | `skipExtendedAttrs` を付けると `content` が返らない | `src/client/api.ts`（`getText`） | read-tools「fb_read_file」 |
| 検索の `limit` | 省くと quick search（100 件）に切り替わる | `src/client/api.ts`（`search`） | read-tools「fb_search」 |
| 検索の結果のパス | スコープからの相対パス。`sources` か `scope` がないと 400 | `src/client/api.ts`（`search`） | read-tools「with a scope」 |
| 検索の語の最小文字数 | 短いと 400（`invalid_argument`） | テストだけ | read-tools「minimum query length」 |
| 重複の検索 | パスは `scope` からの相対パス。インデックス作成中は 503。名前が 50% 以上似ていないとまとめない | `src/client/api.ts`（`findDuplicates`）、`src/tools/find-duplicates.ts` の説明文 | read-tools「fb_find_duplicates」 |
| copy / move / rename | 移動先を無条件で上書きする。応答は 200 / 207 / 500 のどれでも `{succeeded, failed}` | `src/core/writeflow.ts`、`src/client/api.ts`（`moveCopy`） | write-tools「fb_copy and fb_move」 |
| `POST /api/resources` | 既にあると 409。フォルダの作成は親を作る | `src/client/api.ts`（`createFile`・`createFolder`） | write-tools「fb_create_folder」「fb_write_file」 |
| archive / unarchive | 移動先を上書きする。失敗すると既存のアーカイブが 0 バイトになる | `src/core/writeflow.ts`、`src/tools/archive.ts` | write-tools「fb_archive and fb_unarchive」 |
| 一括の削除 | 本文は配列そのもの。応答は 200 / 207 で `{succeeded, failed}` | `src/client/api.ts`（`bulkDelete`） | delete-share「fb_delete」 |
| 共有リンク | `share/list` の `path` はソースのルートから。存在しない `hash` の削除は 400 `share not found` | `src/core/shares.ts`、`src/client/api.ts` | delete-share「share tools」 |
| ユーザーの情報 | `username`・`permissions`・`scopes` の形 | `src/client/types.ts`（`SelfUser`）、起動時の確認 | 全テスト（起動に失敗すると全部落ちる） |
| 権限 | admin のトークン、`api`・`share` の権限、ソースごとの権限 | 起動時の確認（設計書 §3） | delete-share、手動の確認 |

設計書の §6.2.1（データを失う・外に出る原因になる挙動）は、すべて確かめ直す。サーバーが上書きしなくなった場合でも、MCP 側の確認は外さない（安全側の変更は、別の版で検討する）。

## 5. 対応してリリースする

1. 2〜4 章の結果に従って、コード・テスト・説明文を直す。
2. 次を合わせて直す（release.md 0.3）。
   - `package.json` の `filebrowserCompat`（例: `>=2.1.0 <2.3.0`）
   - README（英語版と日本語版）の互換表。「確かめた版」の列に、3 章で確かめた版を書く
   - `compose.yaml` の `FILEBROWSER_IMAGE` の既定値と、development.md の構成の図
   - design.md の 1 章（対象の版、API 仕様のファイル）
   - `src/client/types.ts`・`src/client/api.ts` のコメントで、版の名前を書いている所
3. 古い系列への対応をやめるか決める。やめる場合は互換性のない変更として扱う（release.md 0.2）。
4. 版を上げる。番号は release.md 0.4 の表で決める。
5. PR を作り、レビューのあとマージする。以降は release.md の 2 章。

---

## 付録 A. v2.2.0-beta の事前調査（2026-12-04）

v2.1.0-stable → v2.2.0-beta を、2 章の方法（Swagger とソースの差分）で調べた。**実機ではまだ確かめていない。** v2.2.0-stable が出たら、v2.2.0-beta → v2.2.0-stable の差分を同じ方法で調べ、3 章の実機の確認を行う。

`compare-api.mjs` の結果（`docs/api/` に v2.2.0-beta の Swagger は置いていない。stable で置く）:

```
CHANGED  GET /api/users            + users.FrontendUser.allowCustomShareURL ほか、~ darkMode（bool → 文字列）
CHANGED  GET /api/share/list       + share.ShareFrontend.customHash、- extractEmbeddedSubtitles
CHANGED  GET /api/tools/search     ~ param query、~ param limit（説明文だけ）
CHANGED  POST /api/share           + share.SharePostBody.customHash、- extractEmbeddedSubtitles
same     ほかの 12 の操作
追加のパス: /api/resources/preview/text、/api/settings/media、/api/wopi/session ほか。削除はなし
```

### 影響があるもの

| 変更 | 影響 | 対応の案 |
|---|---|---|
| 検索の語の最小文字数の検査がなくなった（`search.go` の `minSearchLength` の検査を削除） | 結合テスト「fb_search reports the server's minimum query length as invalid_argument」が**落ちる見込み**（`md` で検索しても 400 にならない） | テストを、短い語でも成功し、`invalid_argument` にならないことを確かめる形に変える。2.1.x のサーバーでは今のテストが通るので、`filebrowserCompat` に 2.1.x を残すなら、版によって分けるか、テストを外す |
| 検索に 15 秒のタイムアウトが入った（`searchTimeout`） | タイムアウトしても**エラーにならず、空か途中までの結果が 200 で返る**。MCP からは「0 件」と区別できない | `fb_search` の説明文と design.md §6.3 に注意書きを足す |
| 検索の `limit` に 5000 の上限が入った | MCP の `limit` は最大 1000 なので影響なし | なし |
| 種類・日付の条件だけで検索できるようになった | 互換性には影響しない | 新しい機能として使うかは別に決める（今回は対象外） |

### 影響がないと判断したもの

| 変更 | 理由 |
|---|---|
| 共有リンクの `customHash`（任意の URL） | 設定されたリンクは、`share/list` の `hash` に別名が入る。`DELETE /api/share?hash=` は別名でも内部の hash でも受け付ける（`state.resolveShareLocked`）。MCP は `customHash` を送らない。**実機で、Web UI で別名を付けたリンクを `fb_list_shares` と `fb_delete_share` で扱えることを確かめる** |
| ユーザーの情報の `darkMode` の型の変更、項目の追加 | MCP は `username`・`permissions`・`scopes` だけを読む。どれも変わっていない |
| 重複の検索のまとめ方（MIME と拡張子で分ける。大きな候補群を飛ばす処理をやめた。クライアントの切断で 408） | 応答の形は同じ。名前の類似の基準（50%）とインデックス作成中の 503 は変わっていない。結果の内容は変わり得るので、結合テストで確かめる |
| `GET /api/resources` の字幕の処理（`extractEmbeddedSubtitles` の削除） | MCP は `skipExtendedAttrs` 付き、または `content=true` でしか呼ばない。0 バイトのファイルのプレースホルダの処理も変わっていない |
| メディア、Office、WOPI、プレビューの追加・変更 | MCP は使わない |

### 実機で確かめること（v2.2.0-stable で）

- 4 章の表の全項目（結合テストと manual-test.md）
- 上の「検索の語の最小文字数」のテストの扱い
- 検索のタイムアウトのときの応答（大きなソースで試せれば）
- Web UI で別名を付けた共有リンクの一覧と削除
- Docker のイメージのタグ: v2.2.0-beta の時点では `gtstef/filebrowser:2.2.0-beta` は出ていたが、`-slim` は Docker Hub で見つからなかった。minimal のイメージは配布が終わった
