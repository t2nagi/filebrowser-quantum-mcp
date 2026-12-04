# 版ごとの調査の結果

FileBrowser の版ごとに、本 MCP サーバーへの影響を調べた結果。新しい調査は**上に**足す。次に対応するときは、いちばん上の節から始める。

各節に書くこと:

- 本 MCP に影響する変更と、その対応の案
- 影響がないと判断した変更と、その理由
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

### 実機で確かめること（v2.2.0-stable で）

- quirks.md の全項目（結合テストと manual-test.md）
- 上の「検索の語の最小文字数」のテストの扱い
- 検索のタイムアウトのときの応答（大きなソースで試せれば）
- Web UI で別名を付けた共有リンクの一覧と削除
- Docker のイメージのタグ: v2.2.0-beta の時点では `gtstef/filebrowser:2.2.0-beta` は出ていたが、`-slim` は Docker Hub で見つからなかった。minimal のイメージは配布が終わった
