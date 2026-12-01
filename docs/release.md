# リリースの手順

npm と ghcr.io への公開は、GitHub Actions の [release.yml](../.github/workflows/release.yml) だけが行う（設計書 §11）。手元から `npm publish` や `docker push` はしない。

ワークフローは `v0.1.0` のようなタグの push で動き、次を順に行う。

1. タグと `package.json` の `version` が一致するかを確かめ、lint・型検査・単体テスト・ビルドを実行する。
2. npm: `npm shrinkwrap` で依存を固定し、provenance 付きで公開する。版に `-`（`0.2.0-rc.1` など）があれば dist-tag は `next`、なければ `latest`。
3. ghcr.io: `linux/amd64` と `linux/arm64` のイメージを SBOM と provenance 付きで push し、digest に cosign（キーレス）で署名する。タグは `0.1.0`・`0.1`・`latest`（プレリリースは自身の版のタグだけ）。
4. GitHub Release を作る（変更点は自動生成。あとで手で整える）。

---

## 0. 版の付け方

### 0.1 番号

- [セマンティック バージョニング](https://semver.org/lang/ja/)（`メジャー.マイナー.パッチ`）に従う。FileBrowser Quantum の版とは連動させない（理由は 0.3）。
- `0.x` の間は、互換性のない変更をマイナー版で出してよい。`1.0.0` 以降はメジャー版で出す。

| 種類 | 例 | 使う場面 | 公開先のタグ |
|---|---|---|---|
| 開発中 | `0.1.1-dev` | `main` の普段の状態。公開しない | なし |
| プレリリース | `0.1.0-rc.1` | 公開前の試し | npm: `next` / Docker: その版のタグだけ |
| 正式版 | `0.1.0` | 通常のリリース | npm: `latest` / Docker: `0.1.0`・`0.1`・`latest` |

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
- 実行時には版を確かめない（設計書 §7。v2.1.0 には版を返す API がない）。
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
   - 初回の公開が済んだら、トークンを npm で取り消し、secret も消す。
5. 次のリリースの直前に、npmjs.com のパッケージの Settings → **Trusted Publisher** で GitHub Actions を追加する。
   - Organization or user: `t2nagi`、Repository: `filebrowser-quantum-mcp`、Workflow filename: `release.yml`、Environment: `release`
   - **Allowed actions で、`npm publish` での直接の公開を許可する。** 既定で許されるのは `npm stage publish`（段階的な公開）だけで、`release.yml` は `npm publish` を使うため、許可しないと公開に失敗する。
   - 設定は、作ってから **2 日以内**にその設定での公開を 1 回成功させないと無効になる（[npm のドキュメント](https://docs.npmjs.com/trusted-publishers/)）。無効になったら、消して作り直す。
   - 設定での公開が成功したら、**Publishing access** を「Require two-factor authentication and disallow tokens」にする。
   - 以後は `NPM_TOKEN` なしで公開される（OIDC）。
6. （検討）[staged publishing](https://docs.npmjs.com/staged-publishing) に切り替えると、CI は `npm stage publish` で公開の候補を置くだけになり、npmjs.com で 2 要素認証で承認したときに初めて公開される。人の確認が挟まるので、このプロジェクトの方針に合う。切り替えるには `release.yml` の変更が必要で、必要な npm CLI の版などを確かめてから行う（未検証）。

### 1.3 ghcr.io

初回の push のあと、GitHub の Packages → `filebrowser-quantum-mcp` → Package settings で、公開範囲を **Public** にする（既定は private）。

---

## 2. 毎回の手順

1. `main` の CI が通っていることを確かめる。
2. 実環境での確認（[manual-test.md](manual-test.md)）で、前回から変わった部分を確かめる。
3. `package.json` の `version` を上げる（例: `0.1.0-dev` → `0.1.0`。どの番号を上げるかは 0.2）。README の起動例の版（`@0.1.0`、`:0.1.0`）と互換表（0.3）も合わせる。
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

5. Actions の Release が通ったら、次を確かめる。
   - `npm view @t2nagi/filebrowser-quantum-mcp@0.1.0` で公開されている。npmjs.com のページに provenance の表示があり、README の表示とリンクが崩れていない。
   - README の `cosign verify` のコマンドが通る。
   - `npx -y @t2nagi/filebrowser-quantum-mcp@0.1.0` と `docker run -i --rm ghcr.io/t2nagi/filebrowser-quantum-mcp:0.1.0` が、設定なしで「`FILEBROWSER_URL is required`」と出して終わる。
6. GitHub Release の変更点を整える。
7. 次の開発用に `version` を `0.1.1-dev` などに上げてコミットする。

## 3. 失敗したとき

- テストの段階で失敗したら、何も公開されていない。直して、タグを付け直す（`git tag -d v0.1.0`、`git push origin :refs/tags/v0.1.0` のあと、もう一度付ける）。
- npm だけ、またはイメージだけ公開された場合: npm の同じ版は二度と公開できない。版を上げて出し直す。公開済みの版は `npm deprecate` で印を付ける（72 時間以内なら `npm unpublish` もできるが、使っている人がいれば壊れるので避ける）。
