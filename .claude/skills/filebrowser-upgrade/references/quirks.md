# 本 MCP サーバーが頼っているサーバーの挙動

FileBrowser の版が変わると壊れやすい挙動。設計書（`docs/design.md`）で【実機】と印を付けたもののうち、コードやテストが直接頼っているもの。「安全」に ● がある行は、データを失う・外に出ることに関わる。変わっても MCP 側の確認を外さない。

新しい版で確かめたら、「今の挙動」の列を新しい版に合わせて直し、列の見出しの版も変える。

| 安全 | 観点 | 今の挙動（v2.1.0-stable で確認） | 頼っている所 | 主に確かめるテスト |
|---|---|---|---|---|
|  | 0 バイトのファイルの読み取り | `content` が `empty-file-x6OlSil` になる | `src/client/api.ts`（`EMPTY_FILE_PLACEHOLDER`） | read-tools「empty file」 |
|  | `skipExtendedAttrs` と `content` | `skipExtendedAttrs` を付けると `content` が返らない | `src/client/api.ts`（`getText`） | read-tools「fb_read_file」 |
|  | 検索の `limit` | 省くと quick search（100 件）に切り替わる | `src/client/api.ts`（`search`） | read-tools「fb_search」 |
|  | 検索の結果のパス | スコープからの相対パス。`sources` か `scope` がないと 400 | `src/client/api.ts`（`search`） | read-tools「with a scope」 |
|  | 検索の語の最小文字数 | 短いと 400（`invalid_argument`） | テストだけ | read-tools「minimum query length」 |
|  | 重複の検索 | パスは `scope` からの相対パス。インデックス作成中は 503。名前が 50% 以上似ていないとまとめない | `src/client/api.ts`（`findDuplicates`）、`src/tools/find-duplicates.ts` の説明文 | read-tools「fb_find_duplicates」 |
| ● | copy / move / rename | 移動先を無条件で上書きする。応答は 200 / 207 / 500 のどれでも `{succeeded, failed}` | `src/core/writeflow.ts`、`src/client/api.ts`（`moveCopy`） | write-tools「fb_copy and fb_move」 |
| ● | `POST /api/resources` | 既にあると 409。フォルダの作成は親を作る | `src/client/api.ts`（`createFile`・`createFolder`） | write-tools「fb_create_folder」「fb_write_file」 |
| ● | archive / unarchive | 移動先を上書きする。失敗すると既存のアーカイブが 0 バイトになる | `src/core/writeflow.ts`、`src/tools/archive.ts` | write-tools「fb_archive and fb_unarchive」 |
| ● | 一括の削除 | 本文は配列そのもの。応答は 200 / 207 で `{succeeded, failed}` | `src/client/api.ts`（`bulkDelete`） | delete-share「fb_delete」 |
| ● | 共有リンク | `share/list` の `path` はソースのルートから。存在しない `hash` の削除は 400 `share not found` | `src/core/shares.ts`、`src/client/api.ts` | delete-share「share tools」 |
|  | ユーザーの情報 | `username`・`permissions`・`scopes` の形 | `src/client/types.ts`（`SelfUser`）、起動時の確認 | 全テスト（起動に失敗すると全部落ちる） |
| ● | 権限 | admin のトークン、`api`・`share` の権限、ソースごとの権限 | 起動時の確認（設計書 §3） | delete-share、手動の確認 |

ほかに、`docs/design.md` §6.2.1 の表（データを失う・外に出る原因になる挙動）は、新しい版ですべて確かめ直す。
