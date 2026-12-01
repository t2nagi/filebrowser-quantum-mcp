# 実際の環境での確認手順

実際の FileBrowser と MCP クライアント（Claude Code など）で、書き込み・削除・共有を確かめる手順。開発環境の自動テストでは確かめられないこと（確認画面の表示、実サーバーの挙動）を見る。

**データを失わないための前提**: 確認はすべて、消えて困るものがない**テスト用のフォルダ**の中で行う。MCP 用ユーザーのスコープをそのフォルダに限り、ほかのファイルには触れられないようにしてから始める。

---

## 1. 準備

### 1.1 FileBrowser 側（管理者で行う）

1. テスト用のフォルダを作る（例: ソース `<ソース名>` の `/mcp-test`）。中は空でよい。
2. MCP 用ユーザー（admin ではないもの）を編集する。
   - 全体の権限: **API** と **Share** を有効にする。**Admin** は無効のまま。
   - ソースのスコープ: `/mcp-test` にする（テスト用のフォルダの外は見えなくなる）。
   - ソースの権限: `view`・`download`・`create`・`modify`・`delete` を有効にする。
3. そのユーザーでログインし直し、API Management で `api` と `share` の権限を持つトークンを作る（`minimal` は使わない）。

### 1.2 MCP サーバーの更新（確認するマシンで）

```bash
git pull
```

```bash
docker build -t filebrowser-quantum-mcp:dev .
```

### 1.3 クライアントへの登録（Claude Code の例）

既存の登録があれば消してから、書き込み・削除・共有を有効にして登録し直す。`<ソース名>` と `<トークン>` は置き換える。

```bash
claude mcp remove filebrowser2
```

```bash
claude mcp add filebrowser2 -e FILEBROWSER_URL=https://<FileBrowser のホスト名> -e FILEBROWSER_TOKEN=<トークン> -e FILEBROWSER_WRITABLE_SOURCES=<ソース名> -e FILEBROWSER_ALLOW_DELETE=true -e FILEBROWSER_ALLOW_SHARE=true -e FILEBROWSER_LANG=ja -- docker run -i --rm -e FILEBROWSER_URL -e FILEBROWSER_TOKEN -e FILEBROWSER_WRITABLE_SOURCES -e FILEBROWSER_ALLOW_DELETE -e FILEBROWSER_ALLOW_SHARE -e FILEBROWSER_LANG filebrowser-quantum-mcp:dev
```

- `FILEBROWSER_LANG=ja` で、確認画面の定型文が日本語になる。
- コンテナから FileBrowser のホスト名が引けない（`ENOTFOUND`）ときは、`docker run` に `--add-host <ホスト名>:<IP アドレス>` を足す。
- 試し終わったら、`FILEBROWSER_ALLOW_DELETE` と `FILEBROWSER_ALLOW_SHARE` を外し、必要なら `FILEBROWSER_READ_ONLY=true` に戻す。

---

## 2. 確認する項目

Claude Code を起動し直してから、順に行う。各項目の「頼み方」は、Claude への指示の例。結果は「記録すること」を控えておく。

### A. 起動とツールの一覧

- 頼み方: 「filebrowser2 のツールを一覧して」、または `/mcp` で確かめる。
- 期待: 17 ツールが見える。
- **記録すること**: `fb_delete` と `fb_create_share` が見えるか。
  - **見える** → クライアントが確認画面（Elicitation）に対応している。
  - **見えない** → 対応していない。このとき、上書き・削除・共有・別のソースへの書き込みはできない（安全のため）。B 以降のうち、確認画面を使う項目（C の 2〜4、F、G）は確かめられない。

### B. 作成と読み取り

1. 「`/test1` フォルダを作って、その中に `hello.txt` を『こんにちは』という内容で作って」
   - 期待: 作成される。FileBrowser の画面でも見える。
2. 「`/test1/hello.txt` を読んで」
   - 期待: 内容が読める。
3. 「`/test1/bad:name.txt` を作って」
   - 期待: `invalid_name`（Windows で使えない文字）で拒否され、何も作られない。

### C. 上書きの確認画面（いちばん大事）

1. 「`/test1/hello.txt` に『別の内容』と書いて」
   - 期待: **確認画面が出る**。
   - **記録すること**:
     - 確認画面がどう表示されたか（スクリーンショットがあると助かる）。
     - 選択肢の並び（`cancel` / `rename` / `overwrite` の順か）。
     - **最初に選ばれている値**（`cancel` が選ばれているか）。
     - ファイル名とサイズ・更新日時が正しく出ているか。
2. 確認画面で **cancel** を選ぶ。
   - 期待: 何も変わらない（FileBrowser の画面で内容が「こんにちは」のまま）。
3. もう一度同じ指示をして、**rename** を選ぶ。
   - 期待: `hello(1).txt` が作られ、`hello.txt` はそのまま。
4. もう一度同じ指示をして、**overwrite** を選ぶ。
   - 期待: `hello.txt` の内容が置き換わる。`.mcp-tmp-` を含む名前のファイルが残っていない。

### D. 移動・コピー・名前変更

1. 「`/test1/hello.txt` を `/test2/hello.txt` にコピーして」
   - 期待: `/test2` が作られ、コピーされる。元も残る。
2. 「`/test2/hello.txt` を `greeting.txt` に名前を変えて」
   - 期待: 名前が変わる。
3. 「`/test2/greeting.txt` を `/test1/moved.txt` に移動して」
   - 期待: 移動する。`/test2` からは消える。

### E. 圧縮と展開

1. 「`/test1` を `/archive/test1.zip` に圧縮して」
   - 期待: zip が作られる。元のフォルダは残る。
2. 「`/archive/test1.zip` を `/extracted` に展開して」
   - 期待: `/extracted` が作られ、中にファイルがある。
3. もう一度同じ展開を頼む。
   - 期待: 既存のフォルダには展開せず、確認画面（cancel / rename だけ。overwrite はない）が出る。rename を選ぶと `/extracted(1)` に展開される。

### F. 削除の確認画面

1. 「`/test2` を削除して」
   - 期待: **確認画面（はい / いいえ）が出る**。
   - **記録すること**: 「元に戻せない」「隠しファイルも含めて消える」という文が出ているか。チェックボックス（またははい / いいえ）の初期状態がどうなっているか。
2. **いいえ**（チェックを外したまま、または拒否）を選ぶ。
   - 期待: 何も消えない。
3. もう一度頼み、今度は承認する。
   - 期待: 削除される。

### G. 共有リンク

1. 「`/test1/hello.txt` の共有リンクを 1 時間の期限で作って」
   - 期待: 確認画面（はい / いいえ）が出る。承認すると URL が返る。
   - **記録すること**: 返った URL のホスト名（利用者が開く FileBrowser のホスト名になっているか。違う場合は FileBrowser の `http.externalUrl` の設定が必要）。ログインしていないブラウザでその URL を開けるか。
2. 「`/test1` フォルダの共有リンクを作って」
   - 期待: フォルダの共有は無効なので拒否される。
3. 「共有リンクを一覧して」→「さっきの共有リンクを削除して」
   - 期待: 一覧に URL は出ない（`id` だけ）。削除すると、さっきの URL は開けなくなる。

### H. 後片付け

- FileBrowser の画面で `/mcp-test` の中身を消す（または「テスト用のフォルダの中身をすべて削除して」と頼み、確認画面で承認する）。
- 設定を元に戻す（1.3 の最後を参照）。

---

## 3. 報告してほしいこと

| 項目 | 内容 |
|---|---|
| A | `fb_delete` / `fb_create_share` が見えたか |
| C-1 | 確認画面の表示、選択肢の並び、最初に選ばれていた値 |
| C-2〜4 | 期待どおりだったか |
| F-1 | 削除の確認画面の文と、初期状態 |
| G-1 | 共有 URL のホスト名、ログインなしで開けたか |
| そのほか | 期待と違った項目と、そのときのエラーの JSON（`{"error":{"kind":...}}`。トークンは含めない） |
