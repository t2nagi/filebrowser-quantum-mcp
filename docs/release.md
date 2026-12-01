# リリースの手順

npm と ghcr.io への公開は、GitHub Actions の [release.yml](../.github/workflows/release.yml) だけが行う（設計書 §11）。手元から `npm publish` や `docker push` はしない。

ワークフローは `v0.1.0` のようなタグの push で動き、次を順に行う。

1. タグと `package.json` の `version` が一致するかを確かめ、lint・型検査・単体テスト・ビルドを実行する。
2. npm: `npm shrinkwrap` で依存を固定し、provenance 付きで公開する。版に `-`（`0.2.0-rc.1` など）があれば dist-tag は `next`、なければ `latest`。
3. ghcr.io: `linux/amd64` と `linux/arm64` のイメージを SBOM と provenance 付きで push し、digest に cosign（キーレス）で署名する。タグは `0.1.0`・`0.1`・`latest`（プレリリースは自身の版のタグだけ）。
4. GitHub Release を作る（変更点は自動生成。あとで手で整える）。

---

## 1. 最初に 1 回だけ行う設定

### 1.1 GitHub

1. リポジトリを public にする（npm の provenance は public リポジトリが必要）。
2. Settings → Environments で `release` という environment を作る。
   - **Deployment branches and tags** を「Selected」にし、タグ `v*` だけを許可する。
   - 必要なら **Required reviewers** に自分を入れる（公開の直前に承認を求められる）。
3. Settings → Actions → General → Workflow permissions は「Read repository contents」のままでよい（必要な権限はジョブごとに書いてある）。

### 1.2 npm

1. npmjs.com のアカウントで 2 要素認証を有効にする。
2. 初回の公開: パッケージがまだないので、Trusted Publishing はまだ設定できない。どちらかで公開する。
   - **(推奨)** Granular Access Token を作る（対象は `@t2nagi` スコープ、Read and write、期限は短く）。GitHub の environment `release` の secret `NPM_TOKEN` に入れる。初回の公開が済んだら、トークンを npm で取り消し、secret も消す。
3. 初回の公開のあと、npmjs.com のパッケージの Settings → **Trusted Publisher** で GitHub Actions を追加する。
   - Organization or user: `t2nagi`、Repository: `filebrowser-quantum-mcp`、Workflow filename: `release.yml`、Environment: `release`
   - あわせて **Publishing access** を「Require two-factor authentication and disallow tokens」にする。
   - 以後は `NPM_TOKEN` なしで公開される（OIDC）。

### 1.3 ghcr.io

初回の push のあと、GitHub の Packages → `filebrowser-quantum-mcp` → Package settings で、公開範囲を **Public** にする（既定は private）。

---

## 2. 毎回の手順

1. `main` の CI が通っていることを確かめる。
2. 実環境での確認（[manual-test.md](manual-test.md)）で、前回から変わった部分を確かめる。
3. `package.json` の `version` を上げる（例: `0.1.0-dev` → `0.1.0`）。README の起動例の版（`@0.1.0`、`:0.1.0`）と互換表も合わせる。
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

5. Actions の Release が通ったら、次を確かめる。
   - `npm view @t2nagi/filebrowser-quantum-mcp@0.1.0` で公開されている。npmjs.com のページに provenance の表示がある。
   - README の `cosign verify` のコマンドが通る。
   - `npx -y @t2nagi/filebrowser-quantum-mcp@0.1.0` と `docker run -i --rm ghcr.io/t2nagi/filebrowser-quantum-mcp:0.1.0` が、設定なしで「`FILEBROWSER_URL is required`」と出して終わる。
6. GitHub Release の変更点を整える。
7. 次の開発用に `version` を `0.1.1-dev` などに上げてコミットする。

## 3. 失敗したとき

- テストの段階で失敗したら、何も公開されていない。直して、タグを付け直す（`git tag -d v0.1.0`、`git push origin :refs/tags/v0.1.0` のあと、もう一度付ける）。
- npm だけ、またはイメージだけ公開された場合: npm の同じ版は二度と公開できない。版を上げて出し直す。公開済みの版は `npm deprecate` で印を付ける（72 時間以内なら `npm unpublish` もできるが、使っている人がいれば壊れるので避ける）。
