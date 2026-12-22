# 開発環境

ホストには **Docker だけ**があれば開発できます。Node.js やテスト用の FileBrowser Quantum はすべてコンテナの中で動かします。

設計については [design.md](design.md) を参照してください。

---

## 構成

```
host (macOS)
 └─ docker compose（compose.yaml）
     ├─ dev               node:24-bookworm-slim … ビルド、テスト、MCP サーバーの実行
     │    ├─ /workspace ← プロジェクトをバインドマウント
     │    └─ node_modules と npm キャッシュは名前付きボリューム（ホストには作らない）
     ├─ filebrowser       gtstef/filebrowser:2.1.1-stable-slim … テスト用の FileBrowser Quantum
     │    ├─ ソース fixtures … dev/fixtures を読み取り専用でマウント
     │    └─ ソース scratch  … 書き込みテスト用（名前付きボリューム）
     └─ filebrowser-init  起動時に一度だけ動き、ボリュームの所有者を uid 1000 に合わせる
```

| ファイル | 用途 |
|---|---|
| `compose.yaml` | 開発用のコンテナ構成 |
| `dev/Dockerfile.dev` | `dev` コンテナのイメージ（配布用イメージとは別） |
| `dev/filebrowser/config.yaml` | テスト用 FileBrowser の設定。管理者のテスト用認証情報もここにある |
| `dev/fixtures/` | ソース `fixtures` の中身。テストが参照するので変更は慎重に |
| `dev/scripts/lib.sh` | 開発用スクリプトの共通処理。パスワードやトークンはコマンドライン引数ではなく一時ファイル経由で curl に渡し、失敗時は HTTP ステータスだけを出す |
| `dev/scripts/create-token.sh` | テスト用 FileBrowser で admin の API トークンを作り、`.env` の `FILEBROWSER_ADMIN_TOKEN` に保存する（テストの準備と後片付けだけに使う） |
| `dev/scripts/create-test-user.sh` | 管理者ではないテスト用ユーザー `mcp-tester` と `mcp-limited` を作り直し、それぞれのトークンを `.env` の `FILEBROWSER_TOKEN` と `FILEBROWSER_LIMITED_TOKEN` に保存する |
| `.devcontainer/devcontainer.json` | Dev Container 用の設定（任意） |
| `.env.example` | `.env` のひな形 |

### 公開するポート

すべて `127.0.0.1` だけで公開します。

| ポート | 用途 |
|---|---|
| `18080` | テスト用 FileBrowser の Web UI（`http://localhost:18080`）。`.env` の `FILEBROWSER_PORT` で変更可 |
| `6274` / `6277` | MCP Inspector の UI とプロキシ |

`8080` はほかのプロジェクトで使われていることが多いため、既定を `18080` にしています。

---

## 初回セットアップ

1. コンテナをビルドして起動します。

   ```bash
   docker compose up -d --build
   ```

2. テスト用 FileBrowser で、admin のトークン（テストの準備用）を作ります。

   ```bash
   docker compose exec dev ./dev/scripts/create-token.sh
   ```

   - 管理者の認証情報は `dev/filebrowser/config.yaml` から読み取ります。
   - トークンは `.env` の `FILEBROWSER_ADMIN_TOKEN` に書き込まれます（パーミッション `600`、git の管理外）。**MCP サーバーには渡しません**（MCP サーバーは admin のトークンでは起動を拒否します）。
   - 引数でトークン名、有効日数、権限を指定できます（例: `create-token.sh mcp-admin 30 api,share`）。
   - `minimal` トークンは、ユーザーの権限（admin 含む）をすべて持つので使いません。

3. 管理者ではないテスト用ユーザーを 2 人作り、それぞれのトークンを `.env` に保存します。

   ```bash
   docker compose exec dev ./dev/scripts/create-test-user.sh
   ```

   | ユーザー | 保存先 | 権限 | 用途 |
   |---|---|---|---|
   | `mcp-tester` | `FILEBROWSER_TOKEN` | `fixtures`: view・download / `scratch`: view・download・modify・create・delete / グローバル: `api`・`share` | MCP サーバーが使う |
   | `mcp-limited` | `FILEBROWSER_LIMITED_TOKEN` | `fixtures`: view・download / `scratch`: delete 以外 / グローバル: `api` だけ | 権限エラーの確認 |

   実行するたびにユーザーとトークンを作り直します。パスワードは毎回ランダムに作り、トークンを作ったら捨てます（保存しません）。

4. `.env` を読み込ませるため、`dev` コンテナを作り直します。

   ```bash
   docker compose up -d dev
   ```

### Web UI にログインする

ブラウザで `http://localhost:18080` を開き、`dev/filebrowser/config.yaml` の `adminUsername` / `adminPassword` でログインします。

> この認証情報は開発用コンテナ専用の使い捨ての値です。ほかの場所では使わないでください。

---

## 日常の操作

| やりたいこと | コマンド |
|---|---|
| 起動 | `docker compose up -d` |
| 停止 | `docker compose stop` |
| `dev` コンテナでシェルを開く | `docker compose exec dev bash` |
| コマンドを実行する | `docker compose exec dev npm test` など |
| FileBrowser のログを見る | `docker compose logs -f filebrowser` |
| scratch とデータベースを初期化する | `docker compose down -v` のあと `docker compose up -d`（トークンも消えるので作り直す） |

`dev` コンテナには環境変数 `FILEBROWSER_URL`（`http://filebrowser`）、`FILEBROWSER_TOKEN`、`FILEBROWSER_LIMITED_TOKEN`、`FILEBROWSER_ADMIN_TOKEN`、`FILEBROWSER_DEFAULT_SOURCE`（既定 `fixtures`）が設定されています。

開発環境では `FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS=filebrowser` にしています（compose のネットワーク内で、平文の `http://filebrowser` に接続するため）。許可するのはこのホスト名だけなので、`FILEBROWSER_URL` を `http://` の本物のサーバーに差し替えても、平文の接続は拒否されます。

`dev` コンテナには admin のトークン（`FILEBROWSER_ADMIN_TOKEN`）も入っています。**MCP サーバーを起動するときは、admin と `mcp-limited` のトークンを渡さないでください**（下の例のように `env -u` で外します）。

admin を拒否する動作を試すときは、MCP サーバーの起動時だけ `FILEBROWSER_TOKEN=$FILEBROWSER_ADMIN_TOKEN` に差し替えます。

### API を直接試す

```bash
docker compose exec dev bash -c 'curl -s -H "Authorization: Bearer $FILEBROWSER_TOKEN" "$FILEBROWSER_URL/api/resources/items?source=fixtures&path=/" | jq'
```

---

## MCP サーバーを動かす（実装後）

### MCP Inspector で試す

```bash
docker compose exec -e HOST=0.0.0.0 dev env -u FILEBROWSER_ADMIN_TOKEN -u FILEBROWSER_LIMITED_TOKEN npx @modelcontextprotocol/inspector node dist/index.js
```

ブラウザで `http://localhost:6274` を開きます。

- `HOST=0.0.0.0` は、Inspector をコンテナ内のすべてのインターフェースで待ち受けさせるためのものです。ほかのツールに影響しないよう、このコマンドにだけ付けます。
- Inspector はプロキシ用の認証トークンを起動ログに出します。ブラウザで求められたら、そのトークンを入力します。
- 実装を始めたら、Inspector は `devDependencies` に入れてバージョンを固定し、`npx` が毎回最新版を取りに行かないようにします。

### Claude Desktop などのクライアントから試す

`docker compose exec -T` で `dev` コンテナ内のサーバーを stdio で起動します。`-T`（TTY を割り当てない）は必須です。

```json
{
  "mcpServers": {
    "filebrowser-dev": {
      "command": "docker",
      "args": [
        "compose", "-f", "/absolute/path/to/filebrowser-quantum-mcp/compose.yaml",
        "exec", "-T", "dev",
        "env", "-u", "FILEBROWSER_ADMIN_TOKEN", "-u", "FILEBROWSER_LIMITED_TOKEN",
        "node", "dist/index.js"
      ]
    }
  }
}
```

`/absolute/path/to/` は、このリポジトリを置いた場所の絶対パスに置き換えます。事前に `docker compose up -d` でコンテナを起動しておいてください。

> **注意**: 実装はまだないため、この節のコマンドは未検証です。

---

## Dev Container を使う（任意）

VS Code の Dev Containers 拡張など、Dev Container に対応したエディタで「コンテナで再度開く」を選ぶと、`dev` コンテナの中で開発できます。補完や型チェックもコンテナ内の Node.js で動きます。

- `compose.yaml` の `dev` と `filebrowser` が起動します。
- `package-lock.json` があれば、作成時に依存パッケージがインストールされます（`npm ci --ignore-scripts`）。
- エディタを閉じるとコンテナも停止します。

Dev Container を使わなくても、ほかの手順はそのまま使えます。

---

## トラブルシューティング

| 症状 | 対処 |
|---|---|
| `Bind for 127.0.0.1:18080 failed: port is already allocated` | `.env` に `FILEBROWSER_PORT=<空いているポート>` を書いて `docker compose up -d` |
| API が 401 を返す | トークンが未設定か期限切れ。`create-test-user.sh`（admin なら `create-token.sh`）を実行して `docker compose up -d dev` |
| `fixtures` への書き込みが 403（`source is read-only`） | 想定どおり。書き込みのテストは `scratch` ソースで行う |
| `node_modules` がおかしい | `docker compose down` のあと `docker volume rm filebrowser-quantum-mcp_node_modules` |
| プロジェクト直下に空の `node_modules/` がある | バインドマウントの都合で作られるもので、正常です。**ホストで `npm install` しないでください**（macOS 用のファイルが混ざります） |
| 共有系の API が 403 | トークンに `share` 権限がない。`FILEBROWSER_LIMITED_TOKEN` は意図的に `share` を持たない。`FILEBROWSER_TOKEN` なら `create-test-user.sh` を実行し直す |

---

## 検証済みの事実

この環境で実際に確かめた API の挙動です。設計書の未確定事項の解消に使いました。

- 2026-11-29 の節は v2.1.0-stable で確かめたものです。
- v2.1.1-stable で確かめたことと、v2.1.1-stable で変わったことは、最後の節（2026-12-22）に書きます。

### 2026-11-29 v2.1.0-stable での確認

- `GET /health` は認証不要で `{"message":"ok"}` を返す。**バージョンは含まれない**。
- `POST /api/resources` のボディは**生のバイト列**。multipart で送ると、境界文字列ごとファイルの中身として保存される。
- 既存のファイルに `POST` すると `409`。`PUT` で上書きできる。書き込み系の成功レスポンスはボディなしの `200`。
- フォルダの作成は `POST /api/resources?isDir=true` で `200`。
- 読み取り専用のソースに書き込むと `403` と `{"status":403,"message":"source is read-only"}`。
- トークンなしでのアクセスは `401`。
- `GET /api/users?username=self` で、ソースごとのスコープと権限（`scopes[].permissions`）が取れる。
- `size` はソース設定 `useLogicalSize` で意味が変わる。既定（`false`）はディスク使用量（10 バイトのファイルで `4096`）、`true` で実際のバイト数。開発環境では `fixtures` が既定、`scratch` が `true`。

### 2026-11-29 追加検証（実装前の設計確認）

**読み取り**
- `source` は必須。省略すると `403` と `source name not found: `。存在しないソースも `403`。
- `GET /api/resources/items` は**名前だけ**を返す（`{"files":["a.txt"],"folders":["b"]}`）。種類・サイズ・更新日時が要るなら `GET /api/resources`（ディレクトリを指定すると `files[]` と `folders[]` にメタデータ付きで返る）。
- 存在しないディレクトリを `items` で指定すると `500`（`lstat ...: no such file or directory`）。`GET /api/resources` では `404`。
- パスは `encodeURIComponent` で送れば日本語・空白とも正常。先頭の `/` は省略しても通る。`/../` はサーバー側でソースのルートに丸められる。
- `content=true`: テキストは全文が返る（3 MB でも全文）。バイナリは `type: "blob"`、`content: null`。
- `content=true` に `skipExtendedAttrs=true` を併せて付けると、`content` の項目そのものが返らない（`null` ではなく項目がない）。中身を取るときは `skipExtendedAttrs` を付けない。
- 0 バイトのファイルの `content=true` は、空文字列ではなく固定の文字列 `"empty-file-x6OlSil"` を返す（`size: 0`。呼ぶたびに同じ値）。
- 検索は `sources` か `scope` が必須（ないと `400`）。結果の `path` は**先頭の `/` なし**で、`scope` を指定するとその**スコープからの相対パス**になる（`scope=fixtures:/nested` → `deep/deeper/file.txt`）。フォルダの結果は末尾に `/` が付く（`deep/`、`deep/deeper/`）。書き込み直後のファイルも検索に出る。
- 重複検出の結果の `path` は先頭に `/` が付くが、**`scope` に指定したフォルダからの相対パス**（`scope=/dupprobe` → `/sub/photo-copy.bin`。実体は `/dupprobe/sub/photo-copy.bin`）。検索と同じく、`scope` を前に付けて絶対パスに直す。`modified` は秒まで。ファイル名が 50% 以上似ていないと重複とみなされない。インデックス作成中は `503`。大量に書き込んだあと `503` が続き、FileBrowser の再起動で解消したことがある。1.5 MB のファイルを 3 つ書いただけでも、そのソース（`scratch`）だけ 2 分以上 `503` が続いた（同じ時点で `fixtures` は `200`）。再起動で直った。

**書き込み**
- `POST` は親ディレクトリがなくても作る。`PUT` は存在しないファイルでも作成する。`POST ?override=true` で上書きできる。既存のフォルダに `isDir=true` で `POST` すると `409`。
- **`PATCH /api/resources`（copy / move / rename）は、移動先が存在すると無条件で上書きする**。`overwrite:false` を付けても上書きする。`rename:true`（リクエスト直下）を付けると `dst(1).txt` のように別名で作る。`overwrite` / `rename` は item ではなくリクエスト直下に置く。
- `PATCH` の結果: 全件成功 `200`、一部失敗 `207`、全件失敗 `500`。どれも `{succeeded[], failed[{..., message}]}` を返す。
- **archive は既存のアーカイブを無条件で上書きする。unarchive は既存ファイルを無条件で上書きする**。unarchive の展開先ディレクトリは事前に存在している必要がある（ないと `400`）。`preview:true` で文字コードの候補（utf-8, cp932 など）が返る。`deleteAfter` を省略しても元ファイルは消えなかった（ユーザー設定 `deleteAfterArchive: true` の admin でも）。
- 一括削除のボディは裸の配列 `[{"source","path"}]`。一部失敗は `207`。存在しないパスの単体削除は `404`。
- 読み取り専用ソースへの書き込み・そこからの move は `403` / `500`（`failed[].message` に理由）。

**権限とトークン**
- トークンのグローバル権限は作成時の `permissions` で決まる。`api` だけのトークンでは共有 API が `403`。共有には `api,share` が必要。`minimal=true` のトークンは、ユーザーの権限（admin 含む）をすべて持つ。
- ソース権限のないユーザーの書き込みは `403`（`user is not allowed to create`）。
- `POST /api/users` と `DELETE /api/users` は、管理者自身のパスワードを `X-Password` ヘッダーで送る必要がある。
- `defaultEnabled: true` のソースは、新しく作ったユーザーにも自動で付く。

**特殊文字**
- `+` `%` `#` `&` `?` `=` `'` `;` を含むファイル名は、`encodeURIComponent` でエンコードすれば正しく往復する。検索でも見つかる。
- `\` はパスの区切りとして扱われる（`back\slash.txt` → `back/slash.txt`）。

**名前の検証（FileBrowser は弾かない）**
- `< > : " | ? *`、制御文字（改行・タブを含む）、Windows の予約名（`CON`、`con.txt`、`COM¹` など）、末尾の空白・`.` を含む名前は、ファイル作成・フォルダ作成・名前変更のどれでも `200` で作成される。
- 大文字小文字だけが違う名前（`Report.txt` と `report.txt`）は、両方とも作成される。NFD と NFC の「が」も別のファイルになる。
- 255 バイトちょうどの名前は作成できる。256 バイトは失敗するが、エラーは `404 destination directory does not exist`（名前変更は `500`）で原因が分からない。
- `.` と `..` はパスとして解釈され、`409` になる。

**名前の加工（FileBrowser はほぼ加工しない）**
- ディスク上の名前・API が返す名前・一括ダウンロード（zip / tar.gz）の中の名前・サーバー側で作ったアーカイブの中の名前は、すべて**指定した名前のまま**。`:` などの置き換えや、Unicode の正規化はしない（NFD はディスク上も NFD）。
- 単体ダウンロードの `Content-Disposition` は、`filename="..."`（ASCII 版）で ASCII 以外の文字を `_` に置き換えるだけ（`日本語.txt` → `___.txt`）。`: ? * " |` や改行は置き換えない。`filename*`（UTF-8 版）は元の名前をパーセントエンコードしたもの。
- **例外 1**: 展開（unarchive）では、末尾の空白が**黙って取り除かれる**（`sp ` → `sp`）。
- **例外 2**: サーバー側の圧縮（`POST /api/resources/archive`）に、改行を含む名前を**ほかのパスと一緒に**渡すと `500`（`could not resolve symlinks for /srv/scratch/n3/nl`）。改行の位置でパスが分割されているとみられる。1 件だけなら成功する。

**アーカイブの文字コード**
- cp932 のファイル名の ZIP は、`filenameEncoding` なしでも推定されて正しく展開される（`preview` の `suggested` も `cp932`）。

**サーバー側の保護**
- ディレクトリを自分の配下へ move / copy すると `500`（`circular reference` など）。同じパスへの move も `500`（`cannot move a file to itself`）。
- ソースのルートの削除は `403`（`cannot delete your user's root directory`）。

**トークン**
- `api` 権限のトークンで `GET /api/auth/token/list` を呼べる。自分のトークンの一覧が `token` の値と `Permissions` 付きで返る（値を含むので扱いに注意）。

**共有**
- `POST /api/share` は `{"source","path","expires":"1","unit":"hours","password"}` で作成できる。`expires` は**文字列**（数値は `400`）。返り値の `expire` は Unix 秒。
- `unit` は `seconds` / `minutes` / `hours` / `days`。それ以外（`weeks`、不正な値、空文字）は**エラーにならず `hours` として扱われる**。
- `expires` を省略すると `expire: 0`（**期限なし**）。
- `shareURL` のホストは `http.externalUrl` で決まる（Swagger の説明）。
- 存在しない共有の削除は `400`（`share not found`）。404 ではない。
- `shareURL` は FileBrowser 側の設定（`http.externalUrl` など）に依存する。開発環境では `http://filebrowser/...` になる。

### 2026-11-29 追加検証（設計レビュー後の実機確認）

**フォルダとファイルの衝突**
- フォルダを既存のフォルダへ copy すると**統合**される。移動先の同じ名前のファイルは黙って上書きされ、移動先にしかないファイルは残る（同じソース・別のソースとも）。
- フォルダを既存のフォルダへ move すると `500`（`rename ...: file exists`）。何も変わらない（同じソース・別のソースとも）。
- ファイルを既存のフォルダの位置へ copy すると `500`（`is a directory`）。フォルダを既存のファイルの位置へ copy すると `500`（`not a directory`）。どちらも何も変わらない。
- 別のソースへファイルを move すると、移動先の既存ファイルは上書きされる。移動先が読み取り専用なら `500`（`destination source is read-only`）で、移動元は残る。
- 既存のフォルダに `POST ?override=true` で書くと `405`（`file is directory`）。何も変わらない。

**アーカイブ**
- `unarchive` の `preview:true` は、中のファイル名を一部しか返さない（300 件のアーカイブで 5 件）。
- `../` を含むエントリ、絶対パスのエントリ、シンボリックリンクのエントリを含む ZIP は、展開全体が `500`（`archive extraction failed`）で失敗する。展開先にも、その外にも何も書かれない。

**共有**
- `allowCreate` などのアップロード系の許可を省略しても、匿名のアップロードは `403`（`uploading is disabled for this share`）で拒否される。応答ではこれらの項目が `null` で返る（明示的に `false` を送っても `null`）。
- `isShared` は、`skipExtendedAttrs=true` でも一覧の各項目に付く。ただし共有した本人のトークンでしか `true` にならない（ほかのユーザーには `null`）。共有したフォルダの中のファイルには付かない。

**中断**
- 240 MB のフォルダの copy をクライアント側で 0.3 秒で中断しても、サーバーは処理を続けて完全にコピーした。

**範囲が重なるソースとシンボリックリンク**
- 範囲が重なるソース（`scratch:/sub` と `overlap:/`）で同じ実体へ copy / move すると、`500`（`cannot copy a file to itself` / `cannot move a file to itself`）。名前が違えば、重なった範囲の中で普通に move できる。
- シンボリックリンクは一覧で `type: "blob"` として出る。
- ソースの範囲の外を指すリンクは `403`（`resolved path escapes scope`）。読み取り専用のソースを指すリンクへの書き込みも `403`。
- リンクを経由した自分自身への move / copy はサーバーが拒否する。リンクを削除すると、リンクだけが消える。

**一覧に出ないファイル（ソースの除外ルール）**
- `rules` の `fileName` に当たるファイルは、一覧にも検索にも出ない。直接の `GET` と `DELETE` は `500`（`directory or item is not viewable`）。`POST`（`override` なし）は `409`。**copy では黙って上書きされる**。
- `ignoreHidden` で隠れたファイルは、一覧には出ないが、直接の `GET` では読める。`POST`（`override` なし）は `409`。

**文字コード**
- Shift_JIS のテキストは `type: "text/plain"`、`content: null` になる。
- BOM 付きの UTF-8 と CRLF のテキストは、`content` にそのまま入り、書き戻しても元のバイト列と一致する。

### 2026-11-29 追加検証（再レビュー後の実機確認）

**移動先の親フォルダ**
- copy で移動先の親フォルダがないと `500`（`destination directory does not exist`）。何も作られない。
- move / rename で親フォルダがないと `500`。ただしメッセージは `invalid move operation, circular reference` で、実際の原因と合っていない。移動元は残る。
- archive は、移動先の親フォルダがなければ作る（`POST` と同じ）。

**共有と移動・名前変更**
- 共有した項目を rename / move すると、**共有のパスも追従する**（`share/list` の `path` が新しい場所になり、公開 URL は同じ中身を指し続ける）。
- 共有していたパスに、別のフォルダを rename で持ってきても、共有は乗っ取られない（公開 URL は元の中身のまま）。
- ただし **`isShared` は追従しない**。上の操作のあと、共有の付いていない新しいフォルダに `isShared: true` が付き、実際に共有されている移動後のフォルダは `null` になった。`isShared` はパスで判定しているとみられ、信頼できない。共有の判定には `share/list` の `path` を使う必要がある。

**途中で失敗した上書き（データを失う）**
- 読めないファイル（権限なし）を既存のファイルの上へ copy すると `500`（`permission denied`）。既存のファイルは**残る**。
- `POST ?override=true` の送信をクライアントが途中で切ると、既存のファイルが**途中までの内容で置き換わる**（5 MB のファイルが 256 KiB に切り詰められた）。サーバーは一時ファイルを使わず、その場で書いている。
- archive で既存のアーカイブを上書きする途中で失敗すると（読めないファイルを含めたため `500`）、既存のアーカイブが **0 バイトになる**。
- rename で既存のファイルの上に名前を変えると、上書きされる（move と同じ）。

**不正な UTF-8**
- 不正なバイトや、文字の途中で切れた UTF-8 を含むテキストは、`type: "text/plain"`、`content: null` になる（置換文字には変わらない）。

**名前変更とフォルダ**
- フォルダを既存のフォルダの位置へ rename すると `500`（`file exists`）。既存のファイルの位置へは `500`（`not a directory`）。ファイルを既存のフォルダの位置へは `500`（`file exists`）。どれも何も変わらない。

**別のソースへのフォルダの move の途中失敗**
- 読めないファイルを含むフォルダを別のソースへ move すると `500`（`permission denied`）。**移動元はすべて残る**が、移動先には途中までコピーされたもの（読めたファイルと隠しファイル）が残る。除外ルールに当たるファイルはコピーされない。

**一覧に出ないファイルと archive / delete / unarchive**（`rules` の `fileName` と `ignoreHidden` を設定して確認）
- 読めないファイルを含むフォルダの archive は `500`（`permission denied`）で失敗する。黙って飛ばされることはなかった（FileBrowser のアクセスルールによる拒否は未確認）。
- 一覧では空に見える（中身が隠しファイルと除外ルールのファイルだけの）フォルダを削除すると、**中身ごと消える**。
- 一覧では空に見えるフォルダへ unarchive すると、同じ名前の隠しファイルと除外ルールのファイルが**黙って上書きされる**。

**共有の既定設定（`shareDefaults`）と隠しファイル**
- `shareDefaults` で `showHidden` / `allowCreate` などを `true` にしても、応答ではそれらが `null` で返り、匿名のアップロードは拒否されたまま。
- **共有したフォルダの中の隠しファイル（`.env` など）は、公開の一覧には出ないが、パスを指定すれば匿名で読める**（`showHidden: false` を明示しても同じ）。フォルダを共有すると、中の隠しファイルも公開される。

### 2026-11-29 追加検証（3 回目のレビュー後の実機確認）

**スコープがソースのルート以外のユーザー（スコープ `/f1scope`）**
- そのユーザーから見えるパスはスコープからの相対パス（`/docs`）。検索結果もスコープからの相対（`docs/a.txt`）。
- 【利用者の環境（v2.1.0-stable、nginx の裏）で MCP を通して確認】スコープをルート以外にしたユーザーで、`fb_search` が返したパスをそのまま `fb_get_info` に渡すと、同じファイルが返る。
- **`share/list` の `path` はソースのルートからのパス（`/f1scope/docs`）**で、ユーザーから見えるパスと違う。共有中かどうかを判定するには、`scopes[].scope` の分を取り除いて比べる必要がある。

**トークンの `admin` 権限**
- admin ユーザーのトークンでも、作成時の `permissions` に `admin` を含めなければ（`api,share` だけなら）、`GET /api/users` は自分だけを返し、`share/list` も自分の共有だけを返す。ただし `GET /api/users?username=self` の `permissions.admin` はユーザーの権限なので `true` のまま。

**`modified` の精度**
- `GET /api/resources`（`skipExtendedAttrs` の有無、`content=true`、親フォルダの一覧のどれでも）は、ナノ秒までの UTC（例: `2026-11-29T12:24:31.964869794Z`）を返す。
- 検索の結果は秒までの UTC（`2026-11-29T12:24:31Z`）。

**同じソース内の move**
- 既存のファイルの上へ move すると、移動先の inode が移動元の inode になる（ディスク上の rename で、一度に置き換わる）。

**共有したファイルの上への rename**
- 共有したファイルの位置へ別のファイルを rename で置き換えると、共有はそのパスに残り、公開 URL は**新しい中身**を返す。

**権限がないときのエラー**
- `modify` がないと、rename と move は `500`（`failed[].message` が `user is not allowed to modify`）。copy は `create` だけでできる。
- `modify` がないと、`POST ?override=true` は `403`（`user is not allowed to modify`）。`override` なしの新規作成は `create` だけでできる。
- `delete` がないと、`DELETE` は `403`、一括削除は `207`（`failed[].message` が `user is not allowed to delete`）。

**アーカイブと隠しファイル**
- フォルダを archive すると、zip でも tar.gz でも、隠しファイル（`.env`）と隠しフォルダ（`.git/`）も含まれる。

**フォルダを指すシンボリックリンクの共有**
- 一覧では `type: "blob"`（ファイル扱い）だが、そのパスを直接 `GET` すると `type: "directory"` で中身が返る。
- そのリンクの共有を作れて、中のファイルが公開される（隠しファイルもパスを指定すれば読める）。

**`.tgz` の圧縮**
- `destination` を `.tgz` にして `format` を省略すると、`200` で作られるが、**中身は zip**（先頭が `PK`）で、`type` は `application/gnutar` と表示される。`format: "tar.gz"` を明示すれば gzip になる。

**一時名と除外ルール**（`ignoreHidden` のソースと、`fileStartsWith: ".mcp"` の除外ルールのソースで確認）
- `ignoreHidden` のソースでは、`.mcp-tmp-...` の一時名は一覧に出ないが、直接の `GET`・rename・`DELETE` はできる。一時名で作って rename で置き換える方式はそのまま使える。
- **除外ルールに当たる一時名は、作ることはできるが、そのあと `GET`・rename・`DELETE` がすべて `500`（`not viewable`）になる**。MCP からも UI からも触れなくなり、ディスク上にだけ残る。
- **別のソースへの move で一時名が除外ルールに当たると、移動元は消え、データは触れない一時名の中にだけ残る**（データを失うのと同じ）。
- 除外ルールに当たらない名前（例: `mcp-tmp-...`）なら、同じソースでも別のソースでも、一時名への move・copy・`POST` と、そのあとの rename による置き換えができた。

**別のソースへの move（上書き）の中断**
- 240 MB のファイルを別のソースの既存ファイルの上へ move し、クライアント側で 0.5 秒で中断した。サーバーは処理を続け、移動先は新しい中身に置き換わり、移動元は消えた。

### 2026-12-22 v2.1.1-stable での確認

v2.1.1-stable（`gtstef/filebrowser:2.1.1-stable-slim`）に上げて確かめました。単体テスト・MCP のテスト（135 件）と結合テスト（54 件）は、どれも直さずに通りました。

**変わっていないこと**
- `GET /health` は今も `{"message":"ok"}` だけを返す。版を返す API はない。
- 0 バイトのファイルの `content=true` は、今も `"empty-file-x6OlSil"` を返す。
- Swagger（`/swagger/doc.json`）の v2.1.0-stable との差は 1 か所だけ。`GET /public/api/resources/items` に `501` が加わった。

**スコープがソースのルート以外のユーザーの検索**（スコープ `scratch:/f1scope`）
- 検索結果の `path` は、今もスコープからの相対パス（`docs/probe-target.txt`）。`scope=scratch:/docs` を付けると、そのフォルダからの相対パス（`probe-target.txt`）。
- MCP を通すと、`fb_search` は `/docs/probe-target.txt` を返す。そのパスを `fb_get_info` に渡すと、同じファイルが返る。`fb_search` の `path` 引数で範囲を絞る使い方も、これまでどおり動く。
- アクセス規則でそのユーザーに拒否したフォルダ（`/f1scope/secret`）の中のファイルは、検索結果に出ない（GHSA-gmpm-w684-9jp8 の修正）。そのファイルの直接の `GET` は `403`（`access denied`）。

**閲覧権限（view）のないソースの検索と重複検出**（`scratch` の view を外したユーザー）
- そのソースだけを検索すると `403`（`user is not allowed to view files in this source`）。`sources` で指定しても `scope` で指定しても同じ。
- 閲覧できるソースと一緒に検索すると、`200` で、閲覧できないソースは黙って外される。
- 重複検出も `403` で、メッセージは同じ。
- MCP では、`fb_search` も `fb_find_duplicates` も、`permission_denied`（`status: 403`）になる。メッセージは `The user or the API token does not have permission for this operation. (server: user is not allowed to view files in this source)`。`fb_find_duplicates` のエラーには `source` と `path` も付く。
- 読み取り専用で `defaultEnabled: true` のソース（`fixtures`）は、ユーザーを作るときに view を外しても、view が付いたままになった（`permissions.configured: true`）。そのため確認には `scratch` を使った。

**共有リンクの `disabled`**（`GET /api/share/list`）
- `disabled` は、真のときだけ `true` で出る。偽のときは項目がない。
- 次の 3 つのとき `disabled: true` になった。どれも公開の API（`/public/api/share/info` と `/public/api/resources`）が `404`（`share not found`）を返し、開けない。
  - 期限後も残す設定（`keepAfterExpiration: true`）の共有リンクが、期限を過ぎたとき。
  - 持ち主から共有の権限（`share`）を外したとき。持ち主のすべての共有リンクが `disabled: true` になる。権限を戻すと、期限内のものは `disabled` がなくなる。
  - 持ち主のスコープを狭め、共有リンクのパスがスコープの外になったとき（`/f1scope` から `/f1scope/docs` にしたら、`/f1scope/other` の共有リンクが `disabled: true` になった）。
- 期限後も残さない共有リンク（`keepAfterExpiration: false`。MCP が作るもの）は、期限を過ぎると一覧から消える。これまでと同じ。
- 期限後も残す設定の共有リンクは、FileBrowser を再起動しても一覧に残る（`disabled: true` のまま）。
- 持ち主から共有の権限を外すと、持ち主のトークンでは `share/list` が `403` になる。一覧を見るには、`admin` の権限を付けた管理者のトークンを使う。
- 持ち主にアクセス規則で拒否したフォルダを共有したときは、`disabled` は付かなかった。ただし公開の API でそのフォルダを開くと `403`（`error fetching share from server`）になる。`/public/api/share/info` は `200`。
- `disabled: true` の共有リンクも、`DELETE /api/share` で削除できる。MCP の `fb_list_shares` で `disabled: true` と出て、`fb_delete_share` で消せることを確かめた（INV-98）。
- MCP は、`disabled: true` の共有リンクのフォルダへの書き込みを、共有中として扱わない（確認を出さない）。期限内の共有リンクのフォルダでは、これまでどおり `shared_destination` の確認になる（INV-98）。

**アーカイブ作成が失敗したときの親フォルダ**（`POST /api/resources/archive`。保存先の親フォルダがない状態で試した）
- 要求の確認で失敗したときは、親フォルダは作られない。
  - 含める項目がない: `500`（`failed to compute archive size: ... no such file or directory`）
  - 保存先が読み取り専用のソース: `403`（`source is read-only`）
  - `format` が不正: `400`（`format must be zip or tar.gz`）
  - `deleteAfter: true` で、保存先が削除される項目の中にある: `400`（`destination ... is inside ..., which would be deleted after archiving`）
  - 含める項目のソースに閲覧権限がない: `403`（`user is not allowed to download source files`）
- 確認を通ったあと、書き込みの途中で失敗したときは、**親フォルダが作られ、0 バイトのアーカイブが残る**（読めないファイルを含めて `500`、`open ...: permission denied`）。
- MCP を通して上の 2 つ目のときを試すと、`fb_archive` のエラーには、残ったアーカイブが `leftovers` に入る。この確認の時点では、作られた親フォルダは `createdFolders` に入らなかった（MCP は成功したときだけ入れていた）。その後、失敗したときは親フォルダがあるかを確かめ、あるものだけを入れるように直した（`src/tools/archive.ts`、`test/mcp/archive-folders.test.ts`）。
- 保存先が、含めるフォルダの中にあっても、`deleteAfter: false` なら `200` で作られる。MCP は、この組み合わせを送る前に `invalid_argument` で止める。
