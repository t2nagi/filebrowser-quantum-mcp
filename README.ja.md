# filebrowser-quantum-mcp

[English](README.md) | **日本語**

[![FileBrowser Quantum MCP server](https://glama.ai/mcp/servers/t2nagi/filebrowser-quantum-mcp/badges/score.svg)](https://glama.ai/mcp/servers/t2nagi/filebrowser-quantum-mcp)

> **非公式**のプロジェクトです。FileBrowser Quantum プロジェクトとは関係がなく、公認も受けていません。

> 正式版は英語の [README.md](README.md) です。内容に差がある場合は英語版を優先してください。

[FileBrowser Quantum](https://filebrowserquantum.com/) のサーバー上のファイルを、AI エージェント（Claude など）から閲覧・検索・操作できるようにする **MCP (Model Context Protocol) サーバー** です。

> **ご利用は自己責任でお願いします。** このサーバーは、AI アシスタントにファイルの変更や削除をさせることができます。本ソフトウェアは「現状のまま」無保証で提供され、データの損失や損害について作者は責任を負いません。使う前にデータをバックアップし、[免責事項](#免責事項)を読んでください。

---

## 機能

- ソース（FileBrowser に登録されたストレージ）とディレクトリの一覧表示
- ファイル・フォルダの情報取得とテキストファイルの読み取り
- インデックスを利用したファイル検索
- ファイル・フォルダの作成、書き込み、移動、コピー、名前変更、削除
- サーバー側での圧縮・展開（zip / tar.gz）
- 共有リンクの一覧・作成・削除
- 重複ファイルの検出
- 安全側の既定値: 確認画面で同意しない限り上書きも削除もしません。削除と共有のツールは有効にしない限り使えません。読み取り専用モードもあります

---

## 対応バージョン

filebrowser-quantum-mcp は FileBrowser Quantum のバージョン番号とは独立した、独自の[セマンティックバージョニング](https://semver.org/lang/ja/)を採用します。破壊的変更（ツール・引数・出力の項目の名前の変更や削除、環境変数の変更、安全に関わる既定値の変更）はメジャーバージョンで示します。`0.x` の間は、マイナーリリースに破壊的変更が含まれることがあります。詳しい決まりは [docs/release.md](docs/release.md) にあります。

| filebrowser-quantum-mcp | FileBrowser Quantum | 確認済みの版 |
|---|---|---|
| 0.2.x | 2.1.x | v2.1.1-stable |
| 0.1.x | 2.1.x | v2.1.0-stable, v2.1.1-stable |

対応するのは FileBrowser Quantum の最新の stable の系列だけです。対応範囲は `package.json` の `filebrowserCompat` でも宣言します。FileBrowser は API で版を返さないため、実行時には版を確かめません。

---

## セットアップ

### 1. API トークンを作る

1. 管理者として FileBrowser のユーザー管理を開き、必要な権限だけを持つ MCP 用の**管理者ではない**ユーザーを作ります。ユーザーの全体の権限で **API** を有効にし（共有系ツールを使う場合は **Share** も）、**Admin** は無効のままにします。API の権限がないと、そのユーザーは *API Management* を使えず、トークンを作れません。スコープは、アシスタントに触らせてよいディレクトリに限り、Web で配信されるフォルダや、ほかの機器と同期するフォルダは含めないでください。管理者ユーザーのトークンでは起動を拒否します（管理者のトークンでは、全ユーザーの共有リンクと、そのユーザーのほかのトークンがすべて見えてしまうため）。
2. いったんログアウトしてそのユーザーでログインし、**Settings → API Management** でトークンを作ります。トークンには `api` 権限（共有系ツールを使うなら `api` と `share`）を付けてください。*minimal* トークンは、ユーザーの権限をすべて持つので作らないでください。

MCP サーバーでできる操作は、このユーザーのソースごとの権限（`view` / `download` / `modify` / `create` / `delete`）と、トークンの権限の範囲に限られます。

### 2. MCP クライアントを設定する

filebrowser-quantum-mcp は stdio でローカル実行します。`npx`（Node.js 24 以上が必要）か Docker で起動できます。

**npx**

```json
{
  "mcpServers": {
    "filebrowser": {
      "command": "npx",
      "args": ["-y", "@t2nagi/filebrowser-quantum-mcp@0.2.0"],
      "env": {
        "npm_config_ignore_scripts": "true",
        "FILEBROWSER_URL": "https://files.example.com",
        "FILEBROWSER_TOKEN": "<your-api-token>",
        "FILEBROWSER_READ_ONLY": "true"
      }
    }
  }
}
```

**Docker**

```json
{
  "mcpServers": {
    "filebrowser": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "FILEBROWSER_URL",
        "-e", "FILEBROWSER_TOKEN",
        "-e", "FILEBROWSER_READ_ONLY",
        "ghcr.io/t2nagi/filebrowser-quantum-mcp:0.2.0"
      ],
      "env": {
        "FILEBROWSER_URL": "https://files.example.com",
        "FILEBROWSER_TOKEN": "<your-api-token>",
        "FILEBROWSER_READ_ONLY": "true"
      }
    }
  }
}
```

使う環境変数は、それぞれ `-e 名前` の形（値を書かず名前だけ）で渡し、値は `env` に書いてください。こうするとトークンがコマンドラインに出ず、ほかのプロセスから見えません。`-i` は必須です。`-t` は付けないでください（TTY が入ると stdio の通信が壊れます）。

上の例は読み取り専用です。書き込みや削除をさせるには、`FILEBROWSER_READ_ONLY` を外し、必要な機能を有効にします。Docker では、どの変数も `args` の `-e 名前` と、`env` の値の **2 か所** に書く必要があります。片方だけだと、サーバーに値が届きません。

```json
"args": [
  "run", "-i", "--rm",
  "-e", "FILEBROWSER_URL",
  "-e", "FILEBROWSER_TOKEN",
  "-e", "FILEBROWSER_WRITABLE_SOURCES",
  "-e", "FILEBROWSER_ALLOW_DELETE",
  "ghcr.io/t2nagi/filebrowser-quantum-mcp:0.2.0"
],
"env": {
  "FILEBROWSER_URL": "https://files.example.com",
  "FILEBROWSER_TOKEN": "<your-api-token>",
  "FILEBROWSER_WRITABLE_SOURCES": "<ソース名>",
  "FILEBROWSER_ALLOW_DELETE": "true"
}
```

上の例のように、必ずバージョンを固定してください（`@0.2.0`、`:0.2.0`、またはイメージの digest）。最新版を自動で取得する指定は避けてください。イメージのタグ `latest` と `stable` は、FileBrowser Quantum のイメージと同じく、どちらも最新の正式版を指しますが、リリースのたびに指す先が変わるため、クライアントの設定には使わないでください。リリースは GitHub Actions の[リリース用ワークフロー](.github/workflows/release.yml)だけが作ります。npm の各版は、管理者が中身を確かめて 2 要素認証で承認したときに初めて公開されます（npm の staged publishing）。npm パッケージには `npm-shrinkwrap.json` を含めて依存パッケージの版も固定し、npm の provenance 付きで公開します。イメージは `linux/amd64` と `linux/arm64` に対応し、cosign で署名して SBOM を付けます。`npm_config_ignore_scripts` は、トークンが環境変数にある間にインストールスクリプトを動かさないための設定です。

イメージがこのリポジトリのリリース用ワークフローで作られたものかは、[cosign](https://docs.sigstore.dev/) のバージョン 3 以降で署名を検証して確かめられます（イメージは新しい形式で署名しているため、バージョン 2 では「no signatures found」になります）。

```bash
cosign verify ghcr.io/t2nagi/filebrowser-quantum-mcp:0.2.0 --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-identity-regexp '^https://github\.com/t2nagi/filebrowser-quantum-mcp/\.github/workflows/release\.yml@refs/tags/v'
```

### ソースから動かす

まだ公開していない変更を試す場合や、自分でビルドする場合は、このリポジトリからビルドして使います。

**Docker**（ホストに Node.js は不要）:

```bash
git clone https://github.com/t2nagi/filebrowser-quantum-mcp.git
cd filebrowser-quantum-mcp
docker build -t filebrowser-quantum-mcp:dev .
```

上の Docker の設定で、イメージを `ghcr.io/t2nagi/filebrowser-quantum-mcp:0.2.0` の代わりに `filebrowser-quantum-mcp:dev` にします。新しいコミットを取り込んだら、イメージをビルドし直してください。

**Node.js 24 以上**:

```bash
git clone https://github.com/t2nagi/filebrowser-quantum-mcp.git
cd filebrowser-quantum-mcp
npm ci --ignore-scripts
npm run build
```

設定は `"command": "node"`、`"args": ["/絶対パス/filebrowser-quantum-mcp/dist/index.js"]` とし、`env` は上と同じにします。クライアントが `node` や `docker` を見つけられない場合は、絶対パス（`which node`、`which docker` の結果）を書いてください。

### 環境変数

| 変数 | 必須 | 既定値 | 説明 |
|---|---|---|---|
| `FILEBROWSER_URL` | ✓ | — | FileBrowser のベース URL（例: `https://files.example.com`。サブパス付きの `https://example.com/files` も可）。`localhost`・`127.0.0.1`・`[::1]` と `FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS` に書いたホスト以外への平文の `http://` は拒否する。リダイレクトは追わないので、最終的な API のアドレスを指定する |
| `FILEBROWSER_TOKEN` | ✓ | — | 管理者ではないユーザーの API トークン |
| `FILEBROWSER_DEFAULT_SOURCE` | | — | ツールで `source` を省略したときに使うソース。未設定で、アクセスできるソースが 1 つだけならそれを使う |
| `FILEBROWSER_READ_ONLY` | | `false` | `true` のとき、読み取り系ツールだけを使えるようにする。下の 2 つより優先される |
| `FILEBROWSER_ALLOW_DELETE` | | `false` | `true` のときだけ削除系ツールを使えるようにする |
| `FILEBROWSER_ALLOW_SHARE` | | `false` | `true` のときだけ共有系ツール（共有リンクの一覧・作成・削除）を使えるようにする |
| `FILEBROWSER_ALLOW_FOLDER_SHARE` | | `false` | フォルダの共有リンクを許可する。共有したフォルダの中の隠しファイル（`.env` など）は、パスを知っていれば誰でも取得できるため、既定では無効 |
| `FILEBROWSER_MAX_READ_BYTES` | | `65536`（64 KiB） | `fb_read_file` が 1 回で返す最大バイト数。続きは `offset` で読む |
| `FILEBROWSER_MAX_WRITE_BYTES` | | `1048576`（1 MiB） | `fb_write_file` で書き込める最大バイト数 |
| `FILEBROWSER_TIMEOUT_MS` | | `30000` | リクエストのタイムアウト（ミリ秒） |
| `FILEBROWSER_LONG_TIMEOUT_MS` | | `300000` | 移動・コピー・名前変更・圧縮・展開・重複検出のタイムアウト（ミリ秒） |
| `FILEBROWSER_LOG_LEVEL` | | `warn` | `error` / `warn` / `info` / `debug`。ログは stderr に出す |
| `FILEBROWSER_LANG` | | `en` | 確認画面の言語。`en` / `ja` |
| `FILEBROWSER_CONFIRM_POLICY` | | `strict` | `strict` か `trust-client` のどちらか。データを失う操作（上書き・削除）と外部に出る操作の確認方針。`strict`: 利用者が確認画面で同意したときだけ実行する（確認に対応していないクライアントでは上書き・削除できない）。`trust-client`: 確認に対応していないクライアントでは、確認画面の代わりに 2 段階の承認（下記）を経て実行し、クライアント側のツール実行の承認に任せる（**データを失うおそれあり**）。確認に対応しているクライアントでは効果がない。共有リンクの作成は、どちらでも確認画面が必要 |
| `FILEBROWSER_ELICITATION` | | `auto` | `auto` か `off` のどちらか。`auto`: クライアントが対応していると申告すれば確認画面を使う。`off`: クライアントが対応していないものとして扱い、確認画面を使わない。確認画面に対応していると申告しながら表示しないクライアントのための設定。**`off` にする前に、下の注意を必ず読むこと** |
| `FILEBROWSER_CONFIRM_TIMEOUT_MS` | | `300000` | 確認に答えるまでの待ち時間。過ぎたらキャンセル扱い |
| `FILEBROWSER_MAX_SHARE_DAYS` | | `7` | 共有リンクの有効期限の上限（日） |
| `FILEBROWSER_ALLOWED_SOURCES` | | — | MCP で使ってよいソースの一覧（カンマ区切り）。未設定なら、ユーザーが使えるすべてのソース |
| `FILEBROWSER_WRITABLE_SOURCES` | | — | MCP で書き込んでよいソースの一覧（カンマ区切り）。未設定なら `FILEBROWSER_ALLOWED_SOURCES` と同じ |
| `FILEBROWSER_ALLOW_ADMIN_USER` | | `false` | 管理者ユーザーのトークンでも起動する（推奨しない） |
| `FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS` | | — | 平文の `http://` で接続してよいホスト名の一覧（カンマ区切り）。トークンとファイルの中身が暗号化されずに流れる |

真偽値には `true` / `false` / `1` / `0` / `yes` / `no` が使えます。正しくない値（たとえば `FILEBROWSER_CONFIRM_POLICY=client`）を指定すると、サーバーは起動時に終了します。理由は MCP クライアントのサーバーログに出ます。

> [!CAUTION]
> **`FILEBROWSER_ELICITATION=off` と `FILEBROWSER_CONFIRM_POLICY=trust-client` を組み合わせると、確認画面がすべてなくなります。**
>
> - 上書き・削除・別のソースや共有中のフォルダへの書き込みは、確認画面の代わりに **2 段階の承認**になります。1 回目の呼び出しでは何も変えずに、変更の一覧と使い捨ての `approvalCode` を返し、そのコードを付けた 2 回目の呼び出しだけが実行されます。アシスタントには「一覧を見せて、チャットで承認を得てから呼び直す」よう伝えますが、**利用者が承認したかどうかはサーバーには確かめられません**。実際の検証では、アシスタントが聞かずに削除しました。FileBrowser にゴミ箱はないので、削除したファイルは戻せません。
> - アシスタントとデータの間に残るのは、MCP クライアント側のツール実行の承認だけです。**書き込み系と削除のツールを、自動で承認する設定にしないでください**（「常に許可」、自動承認のモード、エージェントのフックなど）。
> - アシスタントが読んだファイルに、ほかの人が書いた指示が含まれていることがあります。確認画面がない分、ツール実行の承認を求められたら、毎回中身を読んでから許可してください。
> - 使うのはテスト用のデータか、バックアップのあるデータだけにし、不要になったらすぐに 2 つの設定を外してください。
>
> できるだけ、確認画面を表示するクライアント（ターミナルの Claude Code など）を使ってください。`off` と既定の `strict` の組み合わせなら、データは失われません（上書き・削除・共有リンクの作成が拒否されるだけです）。

自己署名の証明書を使うサーバーでは、`NODE_EXTRA_CA_CERTS` で CA を追加してください。`NODE_TLS_REJECT_UNAUTHORIZED=0` で証明書の検証を無効にしないでください。

起動時には、有効な書き込み系の機能と、無保証であることの注意を 1 行 stderr に出します。また、`FILEBROWSER_ALLOW_DELETE`・`FILEBROWSER_ALLOW_SHARE`・`FILEBROWSER_ALLOW_FOLDER_SHARE`・`FILEBROWSER_CONFIRM_POLICY=trust-client` など危険を伴う設定を使っているときは、設定ごとに警告を出します。設定を変えたら、MCP クライアントのサーバーログを確認してください。これらが出なくなるのは `FILEBROWSER_LOG_LEVEL=error` のときだけです。`FILEBROWSER_ELICITATION=off` と `trust-client` の組み合わせは、`!!! DANGER` で始まる error レベルの行で知らせるので、常に表示されます。

### うまく動かないとき

- **サーバーが起動しない、クライアントから接続できない。** クライアントで MCP サーバーのログを見てください。`FILEBROWSER_CONFIRM_POLICY must be one of strict, trust-client` のように、直すべき設定が出ています。
- **「The startup checks against FileBrowser have not passed yet」と出る。** FileBrowser に接続できていません。`FILEBROWSER_URL` と、FileBrowser が動いているかを確かめてください。Docker では、社内の DNS でしか引けないホスト名をコンテナの中で引けないことがあります（`details.cause` に `ENOTFOUND`）。その場合は `args` に `"--add-host", "<ホスト名>:<IP アドレス>"` を足してください。
- **「The API token belongs to an admin user」と出る。** 管理者ではないユーザーのトークンを作ってください（[API トークンを作る](#1-api-トークンを作る)）。
- **確認画面が出ないまま、上書きや削除がすべてキャンセルされる。** クライアントが確認画面に対応していると申告しながら、表示していません。確認画面を表示するクライアントを使ってください（[制限事項](#制限事項)のクライアントについての項目）。`FILEBROWSER_ELICITATION=off` は最後の手段です。使う前に[環境変数](#環境変数)の注意を読んでください。

---

## ツール

ツールは `source`（`FILEBROWSER_DEFAULT_SOURCE` を参照）と `path`（ソース内の絶対パス。例: `/docs/readme.md`）で対象を指定します。新しい場所に書き込むツールは、行き先を `toSource` と `toPath` で指定します。アクセスできるソースと書き込めるソースは `fb_list_sources` で確認できます。

**名前の規則**: 新しく作るファイル・フォルダの名前は、Windows / macOS / Linux のどれでも使えるものに限ります。次の名前は拒否します。

- `< > : " / \ | ? *`、制御文字、名前を偽装できる見えない文字（双方向制御文字、ゼロ幅文字など。全角空白 U+3000 は使えます）を含む名前
- `CON` や `nul.txt` などの Windows のデバイス名
- 空白か `.` で終わる名前、255 バイトを超える名前
- 既存の名前と大文字小文字だけが違う名前

新しい名前は Unicode の NFC に正規化します。規則に合わない名前の既存ファイルも、読み取り・移動・削除はできます。

**データを失う前の確認**: 確認画面で同意しない限り、上書きも削除もしません。

- 移動先・作成先に同じ名前があり、MCP クライアントが *Elicitation* に対応していれば、**cancel**（キャンセルする）・**rename**（`report(1).txt` のように名前を変えて保存する）・**overwrite**（上書きする）から選ぶ確認が表示されます。cancel が先頭にあり、既定値にしてあるので、最初から選択肢を選んだ状態で表示するクライアントでは cancel が選ばれます。確認画面には、既存の項目のサイズと更新日時、置き換える側のサイズと更新日時（新しく書くテキストではサイズだけ）が出て、新しい内容が大幅に小さいときや、アシスタントがファイルを最後まで読んでいないときは警告が出ます。
- アシスタントが `onConflict: "rename"` を指定した場合は、何も失わないので確認なしで別名で保存します。
- 削除（`fb_delete`）では確認が表示されます（既定の `strict` の場合。`trust-client` は下記）。削除するフォルダの中の隠しファイルも一緒に消えます。FileBrowser にゴミ箱はないので、削除は元に戻せません。
- 上書きで、書きかけのファイルが残ることはありません。書き込み・コピー・圧縮は、対象の隣の一時的な名前（`report.mcp-tmp-….txt` など）に作ってから、成功したときだけ置き換えます。同じソースの中の移動と名前変更は、一度に置き換わります。*別の*ソースへの移動による上書きは選べません。タイムアウトなどで一時ファイルが残った場合は、結果でその名前と、新しい内容が入っているかを伝えます。確かめる前に消さないでください。
- 確認画面を閉じる・拒否する・時間内に答えないと、操作全体がキャンセルされます。確認画面を開いている間にアシスタントの依頼が中断された場合は、あとから承認しても何も実行しません。
- フォルダの上書き、ファイルとフォルダの置き換え、既存のフォルダへの展開、別のソースへの移動による上書きは選べません（名前を変えて保存するか、キャンセルのみ）。FileBrowser はフォルダをコピーすると既存のフォルダに統合し、中の同じ名前のファイルを（隠しファイルも含めて）黙って置き換えるためです。
- 圧縮・展開で元のファイルを消すことはありません。消したい場合は、結果を確かめてから `fb_delete` を使ってください。
- クライアントが Elicitation に対応していなければ、既定（`FILEBROWSER_CONFIRM_POLICY=strict`）では、アシスタントが求めても上書きと削除を拒否します。名前を変えて保存することはできます。この組み合わせでは、既存のファイルをその場で編集することはできず、`fb_delete` は一覧に出ません。`trust-client` にすると、確認画面の代わりに 2 段階の承認を経て実行します。1 回目の呼び出しは変更の一覧と使い捨ての `approvalCode` を返し（有効期間は `FILEBROWSER_CONFIRM_TIMEOUT_MS`。同じ引数で、対象が変わっていないときだけ有効）、そのコードを付けた 2 回目の呼び出しだけが実行されます。その間にアシスタントが利用者に確認するはずですが、確認したかどうかはサーバーには確かめられません。

**外部に出る前の確認**

- 共有リンクの作成は、`FILEBROWSER_CONFIRM_POLICY` にかかわらず必ず確認します。確認に対応していないクライアントでは共有リンクを作れません（`fb_create_share` は一覧に出ません）。
- 別のソースへの書き込みと、共有されているフォルダやファイルへの書き込みでも確認します。`strict` では、確認に対応していないクライアントではできません。
- 検出できるのは、MCP 用ユーザー自身が作った共有だけで、トークンに `share` 権限があるときに限ります。普段のアカウントで作った共有は見えないので、共有しているフォルダは MCP 用ユーザーのスコープに含めないでください。
- フォルダの共有が無効（既定）のときは、アーカイブ（`.zip`、`.tar.gz` など）も共有できません。フォルダを圧縮すると中の隠しファイルも入るためです。フォルダを指すリンクもフォルダとして扱います。

### 読み取り系

| ツール | 説明 |
|---|---|
| `fb_list_sources` | アクセスできるソース、そこでの自分の権限、書き込めるか、トークンで共有できるかを返す |
| `fb_list_dir` | ディレクトリ直下のファイル・フォルダを返す（`limit` と `offset` で続きを取れる）。隠しファイルや除外されたファイルは出ないことがある |
| `fb_get_info` | ファイル・フォルダのメタデータ（サイズ、種類、更新日時など）を返す |
| `fb_read_file` | UTF-8 のテキストファイルを読む。1 回に `FILEBROWSER_MAX_READ_BYTES` まで。続きは `offset` で読む。更新日時も返す |
| `fb_search` | ファイル名で検索する（ワイルドカード、期間、件数上限に対応） |
| `fb_find_duplicates` | 重複ファイルを検出する |

### 書き込み系（`FILEBROWSER_READ_ONLY=true` のときは使えません）

| ツール | 説明 |
|---|---|
| `fb_create_folder` | フォルダを作成する |
| `fb_write_file` | テキストファイルを新規作成する。上書きには確認が必要。`fb_read_file` の `modified` を `expectedModified` に渡すと、読んだあとで変更されたファイルを上書きしない。アシスタントが最後まで読んでいないファイルには警告が出る |
| `fb_move` | 1 つ以上の項目を移動する |
| `fb_copy` | 1 つ以上の項目をコピーする（元は残る） |
| `fb_rename` | 1 つの項目の名前を変える（新しい名前だけを指定する） |
| `fb_archive` | ファイル・フォルダをサーバー上で zip / tar.gz に圧縮する |
| `fb_unarchive` | アーカイブをサーバー上の新しいフォルダに展開する |

### 削除系（`FILEBROWSER_ALLOW_DELETE=true` のときだけ使えます）

| ツール | 説明 |
|---|---|
| `fb_delete` | 確認のあとで、最大 20 件のファイル・フォルダを削除する |

### 共有系（`FILEBROWSER_ALLOW_SHARE=true` のときだけ使えます）

共有リンクはファイルを FileBrowser の外から見られるようにするため、既定では無効です。共有 URL のホストは FileBrowser の設定 `http.externalUrl` で決まります。外部から使うアドレスを設定しておいてください。

| ツール | 説明 |
|---|---|
| `fb_list_shares` | MCP 用ユーザーが作った共有リンクを一覧表示する。リンクそのものではなく、それぞれの ID を返す。開けなくなった共有リンクには印を付ける |
| `fb_create_share` | 利用者の確認のあとで共有リンクを作成し、その URL を返す。有効期限（最大 `FILEBROWSER_MAX_SHARE_DAYS` 日）は必須で、パスワードとダウンロード上限は任意。ソース全体の共有は拒否する。フォルダとアーカイブの共有には `FILEBROWSER_ALLOW_FOLDER_SHARE=true` が必要 |
| `fb_delete_share` | 自分の共有リンクを ID で削除する |

---

## 制限事項

- ユーザー・グループ・アクセスルールの管理には対応していません。
- **確認画面への対応はクライアントによって違います。** ターミナルの Claude Code（CLI）では確認画面が出ます。VS Code 版の Claude Code（拡張機能）では、確認画面を表示しないままキャンセルが返ることがわかっています。そのため、上書き・削除・共有リンクの作成はすべてキャンセルで終わります（何も変更されません）。これらの操作は CLI で行ってください（VS Code の統合ターミナルでも動きます）。拡張機能は確認画面に対応していると申告しているので、`trust-client` だけでは解決しません。`FILEBROWSER_ELICITATION=off` を足すと、確認画面なしで拡張機能からも実行できるようになりますが、**危険**です（[環境変数](#環境変数)の注意を参照）。
- バイナリファイルの読み取り、アップロード、ダウンロードにはまだ対応していません。
- 公開共有リンク（`/public/...`）をソースとして使うことはできません。
- ファイルサイズはサーバーが返した値をそのまま返します。FileBrowser の設定でソースに `useLogicalSize: true` を指定していない場合、サイズはディスク使用量です（小さいファイルでも `4096` など）。
- 書き込み前の確認は書き込みの直前に行うため、その間に他の人が加えた変更は上書きされることがあります。サイズと更新日時（秒単位）が変わらない変更も見逃します。
- コピーするフォルダの中身や、展開するアーカイブの中のファイル名は、名前の規則で検証しません。また FileBrowser は展開時に名前の末尾の空白を取り除くため、アーカイブの中で名前が重なることがあります。
- `fb_read_file` が読めるのは 10 MiB までの UTF-8 のテキストだけです。バイナリと、ほかの文字コード（Shift_JIS など）のテキストは拒否します。
- リクエストがタイムアウト・中断しても、FileBrowser はサーバー上で処理を続けます。状態を確かめてから次の操作をしてください。
- 書き込み系（移動・コピー・圧縮・展開を含む）は、実行中と確認待ちの間に進捗を通知します。削除と共有リンクの確認待ち、重複検出では、まだ通知しません。クライアントによっては、独自のタイムアウト（60 秒が多い）でツールの呼び出しを打ち切ります。
- **このサーバーでは防げないこと**:
  - アシスタントがファイルを読んで、その内容を別の場所に書いたり、MCP クライアントのほかのツールで外に送ったりすること。ユーザーのスコープ、`FILEBROWSER_WRITABLE_SOURCES`、クライアントの設定で範囲を狭めてください。
  - 新しいファイルの作成は確認なしで行われます。MCP 用ユーザーのスコープに、Web で配信されるフォルダや同期されるフォルダを含めないでください。
  - コピーの繰り返しや大きな展開で、ディスクがいっぱいになることがあります。サーバー側のクォータを使ってください。
  - クライアントが確認画面に自動で答える場合（エージェントの SDK のフックや、自動承認のモードなど）、確認による保護は働きません。人が答えたかどうかは、サーバーからは見分けられません。
  - 確認が多いと、中身を読まずに承認しがちになります。確認を出すのは、何かを失うか外に出るおそれがあるときだけにしていますが、毎回中身を確かめてください。
  - ほかのユーザーが作った共有は検出できません。ディスク上で重なる場所を指すソースは見分けられず、`FILEBROWSER_ALLOWED_SOURCES` はソースの名前だけで判定します。

---

## 開発者向け

実装の設計: [docs/design.md](docs/design.md)

開発環境（Docker）: [docs/development.md](docs/development.md)

リリースの手順: [docs/release.md](docs/release.md)

---

## セキュリティ

脆弱性は、[SECURITY.md](SECURITY.md) の手順で非公開で報告してください。公開の issue には書かないでください。

---

## 免責事項

本ソフトウェアは「現状のまま」提供され、いかなる保証もありません。正式な条件は [Apache License, Version 2.0](LICENSE) の第 7 条・第 8 条を参照してください。

- 本ソフトウェアの使用によって生じた損失や損害について、作者と貢献者は責任を負いません。データの損失・破損・上書き・削除、（共有リンクなどによる）意図しない公開、サービスの停止なども含みます。
- AI アシスタントは指示を読み違え、意図しない操作をすることがあります。確認画面、読み取り専用モード、削除・共有ツールの無効化などの安全機能は危険を減らしますが、なくすことはできません。また、このサーバーでは防げない危険もあります（[制限事項](#制限事項)を参照）。
- どの操作を許可するか、どの確認を承認するか、MCP 用ユーザーにどの設定や権限を与えるかは、利用者の責任で判断してください。
- このサーバーから触れられるデータは、別にバックアップを取っておいてください。大切なファイルに使う前に、テスト用のデータで試してください。
- 非公式のプロジェクトです。このサーバーが原因の問題を FileBrowser Quantum プロジェクトに報告しないでください。

---

## ライセンス

[Apache License, Version 2.0](LICENSE) で提供します。同梱している FileBrowser Quantum の API 仕様など、第三者の著作物の出典は [NOTICE](NOTICE) を参照してください。

---

## 参考

- [FileBrowser Quantum ドキュメント](https://filebrowserquantum.com/en/docs/)
- [FileBrowser Quantum（GitHub）](https://github.com/gtsteffaniak/filebrowser)
- [Model Context Protocol](https://modelcontextprotocol.io/)
