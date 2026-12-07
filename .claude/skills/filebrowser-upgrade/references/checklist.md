# 進捗のチェックリスト（ひな形）

SKILL.md の「進捗の管理」で使う（Multica から動くときだけ）。チェックリストは Multica の issue の説明文にだけ置く。CLI のときは、P0〜P6 を Claude Code のタスクの一覧に入れるだけにする。`<new>` などは埋めてから使う。各項目の右の「→」は、終わったと言える条件。終わったら `[x]` にし、条件の結果（件数、URL など）を「→」のあとに書き足す。

```markdown
## 進捗（filebrowser-upgrade）

対象: <new>（<stable / beta / パッチ>）、差分の起点: <base>、今の対応: <old>

### Claude が進める
- [ ] P0 対象を決める → 対象の版・種類・起点が上に書かれ、GitHub の issue の URL がここにある（beta の版では作らない）
- [ ] P1 リリースノートを読む → 本 MCP に関わる項目を findings.md に書いた
- [ ] P2 API の差分を調べる → 変更の分類（追加・変更・削除・影響なし、破壊的か）を findings.md に書き、依頼者に知らせた（追加があれば確認の issue の URL）
- [ ] P3 実機で確かめる → 開発環境が <new> で動き、テストの結果（通過・失敗の件数）を findings.md に書いた
- [ ] P4 直す → lint・typecheck・単体テスト・結合テストがすべて通る
- [ ] P5 版と互換表を直す → SKILL.md 5 の項目をすべて直し、漏れを探す grep に残りがない
- [ ] P6 PR を出す → PR の URL（説明に `Closes #<GitHub の issue の番号>` がある）

### 人が決める・行う
- [ ] H0 破壊的な変更の扱い（2.4。なければ「なし」で [x]） → 決めたこと
- [ ] H1 古い系列（例: 2.1.x）への対応を残すか → 決めたこと
- [ ] H2 PR のレビューとマージ
- [ ] H3 タグ（v0.x.y）の push と、release.yml の成功
- [ ] H4 npm の公開の承認（2 要素認証）と、公開の確認（release.md 2 章の 6）
- [ ] H5 GitHub Release の公開
```

beta の版では、P0〜P2 だけを使う（P2 の通知と、追加の確認の issue まで）。H の項目は使わない。

パッチ版で、テストが通り、直すものがない場合は、P4 を「直すものなし」として `[x]` にし、P5 は README の互換表の「確認済み」に足すだけにする。

## GitHub の issue（ひな形）

SKILL.md の「GitHub の issue」で使う。リポジトリは public なので英語で書き、Multica の URL や issue の番号、進捗のチェックリストは書かない。ラベルは `enhancement`。

タイトル: `Support FileBrowser Quantum <new>`

```markdown
FileBrowser Quantum [<new>](https://github.com/gtsteffaniak/filebrowser/releases/tag/<new>) has been released. This issue tracks support for it in filebrowser-quantum-mcp.

- Currently supported: <old> (`filebrowserCompat`: `<今の範囲>`)
- Planned: test against <new>, fix what changed, and update the compatibility table

Known changes that affect this server (from the pre-release investigation):

- <findings.md から、利用者に関わるものを 1 行ずつ。なければ「None so far」>

The pull request that adds support will close this issue.
```
