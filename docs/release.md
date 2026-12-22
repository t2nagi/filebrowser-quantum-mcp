# リリースの手順

npm と ghcr.io への公開は、GitHub Actions の [release.yml](../.github/workflows/release.yml) だけが行う（設計書 §11）。公式の MCP Registry への登録は [mcp-registry.yml](../.github/workflows/mcp-registry.yml) が行う（4）。手元から `npm publish` や `docker push` はしない。npm は **staged publishing** を使う。ワークフローは公開の候補を置くだけで、管理者が npmjs.com で中身を確かめ、2 要素認証で承認したときに初めて公開される。

ワークフローは `v0.1.0` のようなタグの push で動き、次を順に行う。

1. タグと `package.json` の `version` が一致するかを確かめ、lint・型検査・単体テスト・ビルドを実行する。
2. npm: `npm shrinkwrap` で依存を固定し、`.github/scripts/prod-shrinkwrap.mjs` で開発用の依存を取り除いてから、`npm stage publish` で provenance 付きの**公開の候補**を置く（開発用の依存が残ると、利用者のところに Biome・Vitest などまで入る）。認証は Trusted Publishing（OIDC）で、トークンは使わない。版に `-`（`0.2.0-rc.1` など）があれば dist-tag は `next`、なければ `latest`（dist-tag は候補を置くときに決まり、あとから変えられない）。
3. ghcr.io: `linux/amd64` と `linux/arm64` のイメージを SBOM と provenance 付きで push し、digest に cosign（キーレス）で署名する。タグは `0.1.0`・`0.1`・`latest`・`stable`（プレリリースは自身の版のタグだけ）。`latest` と `stable` は、FileBrowser Quantum のイメージと同じく、どちらも最新の正式版を指す。
4. GitHub Release を**下書き**で作る（変更点は自動生成）。npm の承認のあとに、手で整えて公開する。

GitHub Release を公開すると、[mcp-registry.yml](../.github/workflows/mcp-registry.yml) が `server.json` を公式の MCP Registry に登録する（4）。

---

## 0. 版の付け方

### 0.1 番号

- [セマンティック バージョニング](https://semver.org/lang/ja/)（`メジャー.マイナー.パッチ`）に従う。FileBrowser Quantum の版とは連動させない（理由は 0.3）。
- `0.x` の間は、互換性のない変更をマイナー版で出してよい。`1.0.0` 以降はメジャー版で出す。

| 種類 | 例 | 使う場面 | 公開先のタグ |
|---|---|---|---|
| 開発中 | `0.1.1-dev` | `main` の普段の状態。公開しない | なし |
| プレリリース | `0.1.0-rc.1` | 公開前の試し | npm: `next` / Docker: その版のタグだけ |
| 正式版 | `0.1.0` | 通常のリリース | npm: `latest` / Docker: `0.1.0`・`0.1`・`latest`・`stable` |

順序は `0.1.0-dev` < `0.1.0-rc.1` < `0.1.0-rc.2` < `0.1.0`（semver の規則）。

### 0.2 どの番号を上げるか

| 変更 | 上げる番号 |
|---|---|
| バグの修正、文言の改善、依存の更新 | パッチ |
| ツール・任意の引数・出力の項目を足す（今までの使い方は変わらない） | マイナー |
| 互換性のない変更 | マイナー（`1.0.0` 以降はメジャー） |
| 対応する FileBrowser の版を広げる | マイナー |

互換性のない変更として扱うもの:

- ツールの名前・引数を変える、または削る。
- 出力の項目を変える、または削る。
- 環境変数の名前・意味を変える。
- 安全に関わる既定値を変える。確認を省く方向の変更は、パッチ版では出さない。
- 古い FileBrowser の版への対応をやめる。

### 0.3 FileBrowser Quantum の版との対応

- 番号に FileBrowser の版を入れない。入れると、こちらの互換性のない変更を番号で示せないため。`0.1.0+fb2.1` のようなビルドメタデータも使わない（npm は `+` 以降を無視し、Docker のタグに `+` は使えない）。
- 対応関係は次の 2 か所に書き、いつも一致させる。
  - README（英語版と日本語版）の互換表: こちらの版の系列、対応する FileBrowser の範囲、**実際に確かめた FileBrowser の版**。
  - `package.json` の `filebrowserCompat`: FileBrowser の**マイナー版の単位の範囲**（例: `>=2.1.0 <2.2.0`）。確かめていないパッチ版も範囲に含むが、互換表の「確認済み」には含めない。
- 実行時には版を確かめない（設計書 §7。v2.1.0 と v2.1.1 には版を返す API がない）。
- 対応するのは、FileBrowser の**最新の stable の系列だけ**。古い系列の利用者には、互換表で対応するこちらの版を案内する。
- FileBrowser の `main` ブランチにしかない API は使わない。stable で出たものだけを使う。

### 0.4 FileBrowser が新しい版を出したとき

| FileBrowser の変化 | 行うこと | こちらの版 |
|---|---|---|
| パッチ版（例: v2.1.1） | 結合テストと [manual-test.md](manual-test.md) の確認をする。問題がなければ互換表の「確認済み」に足す | 変えない（README の更新だけ）。直す必要があればパッチ版 |
| マイナー版（例: v2.2.0）で API の互換性がある | Swagger を `docs/api/` に足して NOTICE に出典を書き、差分を見てテストする。`filebrowserCompat` を広げる（例: `>=2.1.0 <2.3.0`） | マイナー版 |
| API が変わった、または古い版への対応をやめる | 対応を直し、`filebrowserCompat` と互換表を改める | 互換性のない変更として扱う（0.2） |

---

## 1. 最初に 1 回だけ行う設定

### 1.1 GitHub

1. public にする前に、公開されるものを確かめる。
   - リポジトリの全履歴が見えるようになる。**コミットの作成者のメールアドレス**も見える。隠したい場合は、public にする前に履歴の作成者を書き換え、以後のコミットには GitHub の noreply のアドレスを使う。
2. リポジトリを public にする。npm の [provenance は private のリポジトリからは付けられない](https://docs.npmjs.com/trusted-publishers/)ため、public にするまでリリースは失敗する。
3. Settings → Environments で `release` という environment を作る。
   - **Deployment branches and tags** を「Selected」にし、タグ `v*` だけを許可する。
   - 必要なら **Required reviewers** に自分を入れる（公開の直前に承認を求められる）。
4. Settings → Actions → General → Workflow permissions は「Read repository contents」のままでよい（必要な権限はジョブごとに書いてある）。
5. Settings → Code security → **Private vulnerability reporting** を有効にする。[SECURITY.md](../SECURITY.md) の報告の窓口になる。
6. public にしたら、Actions の CI（`ci.yml`）が `main` で通っていることを確かめる。

### 1.2 npm

1. **スコープを確かめる。** パッケージ名は `@t2nagi/filebrowser-quantum-mcp`。npm のユーザー名が `t2nagi` であるか、`t2nagi` という組織を持っている必要がある。どちらでもない場合は、組織を作るか、スコープを変える（`package.json`、README の英語版と日本語版、`docs/` の `@t2nagi/...` をすべて直す）。
2. npmjs.com のアカウントで 2 要素認証を有効にする。
3. **公開されるメールアドレスを確かめる。** npm のパッケージ情報には、管理者（maintainers）の npm アカウントのメールアドレスが公開される。公開してよいアドレスをアカウントに設定しておく。
4. 初回の公開: パッケージがまだないので、Trusted Publishing はまだ設定できない。トークンで公開する。
   - Granular Access Token を作る（対象は `@t2nagi` スコープ、Read and write、期限は短く）。GitHub の environment `release` の secret `NPM_TOKEN` に入れる。
   - 2 要素認証を有効にしたアカウントで、CI からトークンで公開するための条件（トークン側の設定）は、作るときに npm の画面とドキュメントで確かめる（このリポジトリでは未確認）。
   - 【実機】2 要素認証を有効にしたアカウントでは、トークンに **bypass 2FA**（2 要素認証を省く設定）がないと `E403`（`Two-factor authentication or granular access token with bypass 2fa enabled is required`）で拒否される。作成画面でこの設定を有効にする（npm は警告を出すが、初回の 1 回だけに使い、すぐ取り消す）。権限は「Read and write (publish and stage)」、Organizations は「No access」。
   - npm は、2 要素認証を省くトークンでの直接の公開を **2027 年 1 月をめどにできなくする**予定（[GitHub Changelog](https://github.blog/changelog/2026-07-31-restricting-npm-bypass-2fa-granular-access-tokens/)）。それ以降に新しいパッケージを出す場合は、staged publishing を使う。
   - 初回の公開が済んだら、トークンを npm で取り消し、secret も消す。
   - 【実機】初回の公開では、プレリリースでも npm が dist-tag の `latest` を自動で付ける。正式版を出すまで、版を指定しない `npx` ではプレリリースが入る。
5. 次のリリースの直前に、npmjs.com のパッケージの Settings → **Trusted Publisher** で GitHub Actions を追加する。
   - Organization or user: `t2nagi`、Repository: `filebrowser-quantum-mcp`、Workflow filename: `release.yml`、Environment: `release`
   - **Allowed actions の「allow npm publish」にはチェックを付けない。** `npm stage publish`（[staged publishing](https://docs.npmjs.com/staged-publishing)）だけを許す。`release.yml` は `npm stage publish` を使う。npm のドキュメント（`npm help stage`）も、Trusted Publishing では `npm publish` を許可しないよう勧めている。
   - 設定は、作ってから **2 日以内**にその設定での公開を 1 回成功させないと無効になる（[npm のドキュメント](https://docs.npmjs.com/trusted-publishers/)）。無効になったら、消して作り直す。
   - GitHub の environment `release` から secret `NPM_TOKEN` を消す。
   - 設定での公開（承認まで）が成功したら、**Publishing access** を「Require two-factor authentication and disallow tokens」にする。
6. `npm stage` は npm 11.21 で使えることを確かめた。`release.yml` は、`npm stage` がない古い npm では公開の手前で止まる。

### 1.3 ghcr.io

初回の push のあと、GitHub の Packages → `filebrowser-quantum-mcp` → Package settings で、公開範囲が **Public** になっているか確かめる（【実機】public のリポジトリから push した `0.1.0-rc.1` は、最初からログインなしで取得できた）。

---

## 2. 毎回の手順

1. `main` の CI が通っていることを確かめる。
2. 実環境での確認（[manual-test.md](manual-test.md)）で、前回から変わった部分を確かめる。
3. `package.json` の `version` を上げる（例: `0.1.0-dev` → `0.1.0`。どの番号を上げるかは 0.2）。README の起動例の版（`@0.1.0`、`:0.1.0`）と互換表（0.3）も合わせる。
   - `server.json` の `version` と `packages[0].version` も同じ版にする。ずれていると CI とリリースのワークフローが止まる（`.github/scripts/check-server-json.mjs`）。
   - 最初の公開（プレリリースを含む）では、README（英語版と日本語版）の冒頭の「Status: pre-release」の注記と、「Running from source (before a release is published)」の節の書き方を、公開した版に合わせて直す。
4. コミットしてタグを付け、push する。

   ```bash
   git commit -am "Release 0.1.0"
   ```

   ```bash
   git tag v0.1.0
   ```

   ```bash
   git push origin main v0.1.0
   ```

5. Actions の Release が通ったら、**npm の公開の候補を確かめて承認する**。
   - npmjs.com にログインし、アカウントの **Staged Packages** のタブで、候補の版、dist-tag、SHASUM を確かめる。必要なら中身をダウンロードして確かめる（`npm stage list`、`npm stage view <stage-id>`、`npm stage download <stage-id>` でもできる）。
   - 問題がなければ **Approve** を押し、2 要素認証で承認する（`npm stage approve <stage-id>` でもよい）。ここで初めて npm に公開される。問題があれば **Reject** する（同じ版は、拒否するまで置き直せない）。
6. 公開されたら、次を確かめる。
   - `npm view @t2nagi/filebrowser-quantum-mcp@0.1.0` で公開されている。npmjs.com のページに provenance の表示があり、README の表示とリンクが崩れていない。
   - **npm からインストールしたときの大きさ**: まっさらな環境で `npm install --ignore-scripts @t2nagi/filebrowser-quantum-mcp@0.1.0` を実行し、数十 MB に収まり、`typescript`・`vitest`・`@biomejs/biome` が入っていないこと（手元のファイルからのインストールでは確かめられない）。
   - `npm audit signatures` で、署名と provenance を検証できる。
   - README の `cosign verify` のコマンドが通る。
   - `npx -y @t2nagi/filebrowser-quantum-mcp@0.1.0` と `docker run -i --rm ghcr.io/t2nagi/filebrowser-quantum-mcp:0.1.0` が、設定なしで「`FILEBROWSER_URL is required`」と出して終わる。
7. 下書きの GitHub Release の変更点を整えて、公開する。公開すると MCP Registry への登録が動く（4）。
8. 次の開発用に `version` を `0.1.1-dev` などに上げてコミットする。

## 3. 失敗したとき

- テストの段階で失敗したら、何も公開されていない。直して、タグを付け直す（`git tag -d v0.1.0`、`git push origin :refs/tags/v0.1.0` のあと、もう一度付ける）。
- npm だけ、またはイメージだけ公開された場合: npm の同じ版は二度と公開できない。版を上げて出し直す。公開済みの版は `npm deprecate` で印を付ける（72 時間以内なら `npm unpublish` もできるが、使っている人がいれば壊れるので避ける）。
- npm のジョブだけが失敗した場合（イメージは公開済み）: 原因を直して、Actions の実行のページで「Re-run failed jobs」を押す。新しいタグは要らない。
- 問題のある版を出してしまった場合: 版を上げて出し直したあと、古い版を `npm deprecate @t2nagi/filebrowser-quantum-mcp@<版> "<理由と、代わりに使う版>"` で非推奨にする。`latest` がその版を指していたら、`npm dist-tag add @t2nagi/filebrowser-quantum-mcp@<新しい版> latest` で移す（どちらも 2 要素認証が必要なので、手元で行う）。
- MCP Registry への登録（`mcp-registry.yml`）だけが失敗した場合: npm の承認が済んでいるかを確かめ、原因を直してから、Actions の「MCP Registry」を **Run workflow** で、ブランチの代わりにその版のタグ（`v0.1.1` など）を選んで動かす。Registry の同じ版は二度と登録できない。登録した内容を直すときは、版を上げて出し直す。

## 4. MCP Registry

公式の [MCP Registry](https://registry.modelcontextprotocol.io/) に `io.github.t2nagi/filebrowser-quantum-mcp` として載せる。Registry はメタデータ（[server.json](../server.json)）だけを持ち、パッケージ本体は npm から取得される。

- **名前の確認**: Registry は、`server.json` の `name` と、npm の該当の版の `package.json` の `mcpName` が一致するかを確かめる。そのため `mcpName` を含む版（`0.1.1` 以降）が npm で公開されたあとにしか登録できない。
- **認証**: GitHub Actions の OIDC（`mcp-publisher login github-oidc`）。`io.github.t2nagi/` の名前は、`t2nagi` のリポジトリのワークフローから登録できる。トークンや secret は要らない。
- **いつ動くか**: GitHub Release を公開したとき（プレリリースは登録しない）。ワークフローは、タグ・`package.json`・`server.json` の版が一致すること、npm にその版が公開されて `mcpName` が一致することを確かめてから登録する。environment `release` で動くので、タグ以外からは動かせない。
- **版**: Registry の版は一度登録すると変えられない。npm と同じ版を使う。
- **`description`**: Registry の上限は 100 文字。
- **環境変数**: `server.json` の `environmentVariables` には、必須の 2 つ（`FILEBROWSER_URL`、`FILEBROWSER_TOKEN`）と、よく使う設定だけを載せる。全体は README の表。環境変数の名前や意味を変えたら、ここも直す。
- **`mcp-publisher`**: 版を固定し（`MCP_PUBLISHER_VERSION`）、cosign で署名を確かめてから使う。更新するときは、[Registry のリリース](https://github.com/modelcontextprotocol/registry/releases)を見て版を上げる。
- 登録の確認: `curl -s "https://registry.modelcontextprotocol.io/v0.1/servers/io.github.t2nagi%2Ffilebrowser-quantum-mcp/versions/latest"` で、`version` が公開した版になっている。名前の `/` は `%2F` にする。【実機】`?search=` に名前をそのまま（`/` を含めて）渡すと、登録済みでも 0 件になる。
