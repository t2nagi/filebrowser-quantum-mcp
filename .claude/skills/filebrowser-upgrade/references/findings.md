# 版ごとの調査の結果

## FileBrowser のリリースの作り方（2026-12-05 に確認）

- リリース専用のブランチはない。開発は `dev/vX.Y.Z` のブランチで行い、`main` へ「Beta/vX.Y.Z」の PR でマージして、`main` のコミットに `vX.Y.Z-beta` の tag を付ける。
- stable は、それまでの beta のコミットに `-stable` の tag を付け直したもの。例: `v2.1.0-stable` は `v2.1.6-beta` と同じコミット（487e52ab）。そのため、beta → stable のソースの差分は空のことがある。古い系列のパッチ（例: `v2.0.2-stable`）は、別のブランチ（`staging/v2.0.2`）から出たことがある。
- GitHub の「Latest」は、管理者が stable に付けている（今は `v2.1.0-stable`）。beta も `isPrerelease` は `false`。
- Docker のタグ: `latest` と `stable` は最新の stable と同じイメージ、`beta` は最新の beta と同じイメージ。どれも動くタグなので、開発環境とテストでは版の番号の付いたタグを使う。

FileBrowser の版ごとに、本 MCP サーバーへの影響を調べた結果。新しい調査は**上に**足す。次に対応するときは、いちばん上の節から始める。

各節に書くこと:

- 本 MCP に影響する変更と、その対応の案
- 影響がないと判断した変更と、その理由
- 新しく増えた API と、その分類（候補・対象外。SKILL.md 2.4）
- 実機で確かめること（確かめたら、結果を書き足す）

## v2.1.0-stable → v2.2.0-beta（2026-12-04、机上の調査のみ）

v2.1.0-stable → v2.2.0-beta を、Swagger とソースの差分で調べた（SKILL.md の 1〜2）。**実機ではまだ確かめていない。** v2.2.0-stable が出たら、v2.2.0-beta → v2.2.0-stable の差分を同じ方法で調べ、SKILL.md の 3 で実機の確認を行う。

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

### 新しく増えた API

| API | 分類 | 理由・使い道 |
|---|---|---|
| `GET /api/resources/preview/text` | 候補（優先度は低い） | テキスト・Markdown・HTML・コード・RTF の先頭 16KB を返す。`fb_read_file` は `content=true` で全体を読めるので、使い道は「RTF など、今は読めない形式の中身を見る」くらい。読み取りだけで、外に出る・消えることはない。使うならツールか任意の引数の追加で、マイナー版 |
| `POST /api/share` の `customHash` | 候補（注意が要る） | 共有リンクの URL を自分で決められる。推測しやすい URL を AI が作ると、意図しない人に見られるおそれがある。使うなら、確認画面で URL を見せることと、最小の長さ（サーバーは 16 文字以上）を前提にする。ユーザーに `allowCustomShareURL` が要る |
| 検索の種類・日付の条件だけの検索（新しい引数ではなく挙動） | 候補 | `fb_search` で `query` も `terms` もなしに、`modifiedAfter` などだけで探せる。今は `query` か `terms` を必須にしている。外すなら任意の引数の扱いの変更で、マイナー版 |
| `GET/PATCH /api/settings/media` | 対象外 | 管理者向けのメディア設定（design.md §6.7「管理者向け」） |
| `GET /api/wopi/session` | 対象外 | Office の外部エディタ向け（§6.7「メディアや外部エディタ向け」） |
| `GET /public/api/resources/preview/text` | 対象外 | 公開共有の API（§6.7「`/public/api/*`」） |
| `/api/media/transcode/*`、`/api/settings/shadow-regressions*` など（Swagger にないもの） | 対象外 | メディア向けと、beta の間だけの管理者向けの機能 |

### 実機で確かめること（v2.2.0-stable で）

- quirks.md の全項目（結合テストと manual-test.md）
- 上の「検索の語の最小文字数」のテストの扱い
- 検索のタイムアウトのときの応答（大きなソースで試せれば）
- Web UI で別名を付けた共有リンクの一覧と削除
- Docker のイメージのタグ: v2.2.0-beta の時点では `gtstef/filebrowser:2.2.0-beta` は出ていたが、`-slim` は Docker Hub で見つからなかった。minimal のイメージは配布が終わった
