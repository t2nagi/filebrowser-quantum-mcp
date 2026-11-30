// Fixed texts for confirmation screens and results (design §6.2.4, §6.2.11).
// Built only from these templates and escaped paths: never from text the LLM supplied.

export type Lang = "en" | "ja";
export type Verb = "write" | "create_folder" | "move" | "copy" | "rename" | "archive" | "unarchive";

const VERB: Record<Lang, Record<Verb, string>> = {
  en: {
    write: "Write file",
    create_folder: "Create folder",
    move: "Move",
    copy: "Copy",
    rename: "Rename",
    archive: "Create archive",
    unarchive: "Extract archive",
  },
  ja: {
    write: "ファイルの書き込み",
    create_folder: "フォルダの作成",
    move: "移動",
    copy: "コピー",
    rename: "名前の変更",
    archive: "アーカイブの作成",
    unarchive: "アーカイブの展開",
  },
};

const T = {
  en: {
    conflictHead: (n: number, files: number, folders: number) =>
      `Something with the same name already exists at the destination. ${n} item(s) (files ${files}, folders ${folders})`,
    externalHead: "This operation needs your approval.",
    sources: (from: string | undefined, to: string) =>
      from ? `From source: ${from} / To source: ${to}` : `Source: ${to}`,
    from: "From",
    to: "To",
    existing: "existing",
    unknownExisting: "exists but cannot be inspected",
    newItem: "new",
    newContent: (size: string) => `New content: ${size}`,
    shrink:
      "Warning: the new content is less than half the size of the existing one; most of the existing content will be lost. (On sources that report disk usage as size, this warning may not appear.)",
    notFullyRead: "Warning: this file has not been read in full by the assistant.",
    tempMayRemain:
      "If replacing fails, a temporary file may be left behind (no delete permission to clean it up).",
    crossSource: "Writes to a different source.",
    shared:
      "Writes into a folder or file that has a share link: the new content may become public.",
    choices: (overwrite: boolean, example: string) =>
      `cancel = do nothing / rename = save under a new name (e.g. ${example})${overwrite ? " / overwrite = replace the existing item" : ""}`,
    choiceDescription: (overwrite: boolean) =>
      `cancel: do nothing. rename: save under a new name.${overwrite ? " overwrite: replace the existing item." : ""}`,
    confirmDescription: (what: string) => `Approve: ${what}`,
    approveExternal: "write to another source / a shared location",
    noOverwrite: "Overwriting is not offered for this operation.",
  },
  ja: {
    conflictHead: (n: number, files: number, folders: number) =>
      `移動先・作成先に同じ名前のものがあります。${n} 件（ファイル ${files}、フォルダ ${folders}）`,
    externalHead: "この操作には承認が必要です。",
    sources: (from: string | undefined, to: string) =>
      from ? `移動元のソース: ${from} / 移動先のソース: ${to}` : `ソース: ${to}`,
    from: "移動元",
    to: "移動先",
    existing: "既存",
    unknownExisting: "存在するが中身を確かめられない",
    newItem: "新しいもの",
    newContent: (size: string) => `新しい内容: ${size}`,
    shrink:
      "警告: 新しい内容が既存の半分未満の大きさです。既存の内容の大部分が失われます（サイズがディスク使用量のソースでは、この警告が出ないことがあります）。",
    notFullyRead: "警告: このファイルは全体が読まれていません。",
    tempMayRemain:
      "置き換えに失敗したとき、一時ファイルが残ることがあります（削除の権限がないため）。",
    crossSource: "別のソースへ書き込みます。",
    shared:
      "共有リンクのあるフォルダ・ファイルへ書き込みます。新しい内容が公開される可能性があります。",
    choices: (overwrite: boolean, example: string) =>
      `cancel = 何もしない / rename = 名前を変えて保存する（例: ${example}）${overwrite ? " / overwrite = 既存のものを置き換える" : ""}`,
    choiceDescription: (overwrite: boolean) =>
      `cancel: 何もしない。rename: 名前を変えて保存する。${overwrite ? "overwrite: 既存のものを置き換える。" : ""}`,
    confirmDescription: (what: string) => `承認する: ${what}`,
    approveExternal: "別のソース・共有中の場所への書き込み",
    noOverwrite: "この操作では上書きを選べません。",
  },
} as const;

const DELETE = {
  en: {
    head: (n: number, files: number, folders: number) =>
      `[Delete] Permanently delete ${n} item(s) (files ${files}, folders ${folders})`,
    file: "file",
    folder: (children: number) => `folder, ${children} item(s) directly inside`,
    warning:
      "Everything inside is deleted too, including files not shown in listings (hidden files and others). FileBrowser has no trash: this cannot be undone.",
    tempNote:
      "This is a temporary file made by the MCP server. It may hold new content: check it before deleting.",
    confirm: (n: number) => `Approve: permanently delete ${n} item(s)`,
  },
  ja: {
    head: (n: number, files: number, folders: number) =>
      `[削除] 次の ${n} 件を完全に削除します（ファイル ${files}、フォルダ ${folders}）`,
    file: "ファイル",
    folder: (children: number) => `フォルダ、直下 ${children} 件`,
    warning:
      "一覧に出ないファイル（隠しファイルなど）も含めて中身ごと消えます。FileBrowser にゴミ箱はなく、元に戻せません。",
    tempNote:
      "MCP が作った一時ファイルです。新しい内容が入っていることがあるので、中身を確かめてから消してください。",
    confirm: (n: number) => `承認する: ${n} 件を完全に削除する`,
  },
} as const;

export function deleteTexts(lang: Lang) {
  return DELETE[lang];
}

const SHARE = {
  en: {
    head: "[Share link] This makes the following item viewable from outside FileBrowser by anyone with the link.",
    file: "file",
    folder: "folder",
    expires: (when: string) => `Expires: ${when}`,
    password: (yes: boolean) => `Password: ${yes ? "yes" : "none"}`,
    downloads: (limit: number | undefined) => `Download limit: ${limit ?? "none"}`,
    folderWarning:
      "Hidden files inside the folder can also be fetched by anyone who knows their path.",
    confirm: "Approve: create a public share link",
  },
  ja: {
    head: "[共有リンク] この操作は、次の項目をリンクを知っている誰でも FileBrowser の外から見られるようにします。",
    file: "ファイル",
    folder: "フォルダ",
    expires: (when: string) => `有効期限: ${when}`,
    password: (yes: boolean) => `パスワード: ${yes ? "あり" : "なし"}`,
    downloads: (limit: number | undefined) => `ダウンロード回数の上限: ${limit ?? "なし"}`,
    folderWarning: "フォルダの中の隠しファイルも、パスを知っていれば誰でも取得できます。",
    confirm: "承認する: 公開の共有リンクを作る",
  },
} as const;

export function shareTexts(lang: Lang) {
  return SHARE[lang];
}

export function texts(lang: Lang) {
  return T[lang];
}

export function verbLabel(lang: Lang, verb: Verb): string {
  return VERB[lang][verb];
}

export type CancelReason =
  | "declined"
  | "dismissed"
  | "unconfirmed"
  | "timeout"
  | "invalid_response"
  | "client_error";

/** Result text for a cancellation. English only: it is read by the LLM. */
export function cancelMessage(reason: CancelReason): string {
  switch (reason) {
    case "declined":
    case "dismissed":
    case "unconfirmed":
      return "The user cancelled. Nothing was changed. Do not retry with different arguments on your own.";
    case "timeout":
      return "The confirmation timed out. Nothing was changed. Ask the user whether to show the confirmation again.";
    default:
      return "The confirmation screen did not work. Nothing was changed.";
  }
}
