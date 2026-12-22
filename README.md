# filebrowser-quantum-mcp

**English** | [日本語](README.ja.md)

[![FileBrowser Quantum MCP server](https://glama.ai/mcp/servers/t2nagi/filebrowser-quantum-mcp/badges/score.svg)](https://glama.ai/mcp/servers/t2nagi/filebrowser-quantum-mcp)

> **Unofficial.** This project is not affiliated with or endorsed by the FileBrowser Quantum project.

An **MCP (Model Context Protocol) server** that lets AI agents such as Claude browse, search, and manage files on a [FileBrowser Quantum](https://filebrowserquantum.com/) server.

> **Use at your own risk.** This server lets an AI assistant change and delete files. It is provided "as is", without warranty, and the authors are not liable for any data loss or damage. Back up your data and read the [Disclaimer](#disclaimer) before use.

---

## Features

- List sources (storage backends registered in FileBrowser) and directories
- Get file and folder metadata, and read text files
- Search files using the server index
- Create, write, move, copy, rename, and delete files and folders
- Create and extract archives on the server (zip / tar.gz)
- List, create, and delete share links
- Find duplicate files
- Safe by default: nothing is overwritten or deleted without your confirmation in a prompt, delete and share tools are off unless you enable them, and a read-only mode is available

---

## Compatibility

filebrowser-quantum-mcp follows its own [Semantic Versioning](https://semver.org/), independent of FileBrowser Quantum's version numbers. Breaking changes are signaled by the major version: renaming or removing tools, arguments, or output fields, changing environment variables, and changing safety-related defaults. While in `0.x`, minor releases may contain breaking changes. The full rules are in [docs/release.md](docs/release.md) (in Japanese).

| filebrowser-quantum-mcp | FileBrowser Quantum | Tested with |
|---|---|---|
| 0.2.x | 2.1.x | v2.1.1-stable |
| 0.1.x | 2.1.x | v2.1.0-stable, v2.1.1-stable |

Only the latest stable line of FileBrowser Quantum is supported. The supported range is also declared in `package.json` as `filebrowserCompat`. The server does not check the FileBrowser version at runtime, because FileBrowser does not report it through the API.

---

## Setup

### 1. Create an API token

1. As an admin, create a **non-admin** user for MCP in FileBrowser's user management, with only the permissions it needs. In the user's global permissions, turn on **API** (and **Share** if you want the share tools) and leave **Admin** off. Without the API permission the user cannot create tokens: *API Management* is not available to them. Limit its scope to a directory you are happy to let the assistant touch, and keep that directory out of anything served on the web or synced elsewhere. The server refuses to start with an admin user's token, because an admin token can see every user's share links and all of that user's other tokens.
2. Sign out, sign in as that user, and create a token in **Settings → API Management**. Give the token the `api` permission (`api` and `share` for the share tools). Do not create a *minimal* token: it carries every permission the user has.

What the MCP server can do is limited by that user's per-source permissions (`view` / `download` / `modify` / `create` / `delete`) and by the token's permissions.

### 2. Configure your MCP client

filebrowser-quantum-mcp runs locally over stdio. You can start it with `npx` (requires Node.js 24+) or with Docker.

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

Pass each environment variable you use with `-e NAME` (the name only) and put the values in `env`. This keeps the token out of the command line, where other processes could see it. Use `-i` and do not add `-t`; a TTY breaks the stdio protocol.

The examples above are read-only. To let the assistant write and delete, drop `FILEBROWSER_READ_ONLY` and turn on what you need. With Docker, every variable must appear twice: as `-e NAME` in `args` and with its value in `env`; a variable listed in only one place does not reach the server.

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
  "FILEBROWSER_WRITABLE_SOURCES": "<source-name>",
  "FILEBROWSER_ALLOW_DELETE": "true"
}
```

Always pin a version as in the examples above (`@0.2.0`, `:0.2.0`, or an image digest) instead of running the latest release automatically. Like FileBrowser Quantum's images, the image tags `latest` and `stable` both point to the newest release, but they move with every release, so do not use them in a client configuration. Releases are built only by the [release workflow](.github/workflows/release.yml) on GitHub Actions, and each npm version goes live only after the maintainer reviews it and approves it with two-factor authentication (npm staged publishing): the npm package includes an `npm-shrinkwrap.json` so that its dependencies are pinned too, and is published with npm provenance; the image is multi-architecture (`linux/amd64`, `linux/arm64`), signed with cosign, and carries an SBOM. `npm_config_ignore_scripts` keeps install scripts from running while your token is in the environment.

To check that an image was built by this repository's release workflow, verify its signature with [cosign](https://docs.sigstore.dev/) version 3 or later (version 2 reports "no signatures found", because the images use the newer signature format):

```bash
cosign verify ghcr.io/t2nagi/filebrowser-quantum-mcp:0.2.0 --certificate-oidc-issuer https://token.actions.githubusercontent.com --certificate-identity-regexp '^https://github\.com/t2nagi/filebrowser-quantum-mcp/\.github/workflows/release\.yml@refs/tags/v'
```

### Running from source

To try changes that are not released yet, or to build it yourself, build it from this repository.

**Docker** (no Node.js needed on the host):

```bash
git clone https://github.com/t2nagi/filebrowser-quantum-mcp.git
cd filebrowser-quantum-mcp
docker build -t filebrowser-quantum-mcp:dev .
```

Then use the Docker configuration above with the image `filebrowser-quantum-mcp:dev` instead of `ghcr.io/t2nagi/filebrowser-quantum-mcp:0.2.0`. Rebuild the image after pulling new commits.

**Node.js 24+**:

```bash
git clone https://github.com/t2nagi/filebrowser-quantum-mcp.git
cd filebrowser-quantum-mcp
npm ci --ignore-scripts
npm run build
```

Then set `"command": "node"` and `"args": ["/absolute/path/to/filebrowser-quantum-mcp/dist/index.js"]`, with the same `env` as above. If your client cannot find `node` or `docker`, use the absolute path (`which node`, `which docker`).

### Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `FILEBROWSER_URL` | ✓ | — | Base URL of FileBrowser (e.g. `https://files.example.com`, or with a subpath such as `https://example.com/files`). Plain `http://` is refused unless the host is `localhost`, `127.0.0.1`, `[::1]`, or listed in `FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS`. Redirects are not followed, so use the final API address |
| `FILEBROWSER_TOKEN` | ✓ | — | API token of a non-admin user |
| `FILEBROWSER_DEFAULT_SOURCE` | | — | Source used when a tool call omits `source`. If unset and you can access exactly one source, that source is used |
| `FILEBROWSER_READ_ONLY` | | `false` | When `true`, only read tools are available. Takes precedence over the two settings below |
| `FILEBROWSER_ALLOW_DELETE` | | `false` | Delete tools are available only when `true` |
| `FILEBROWSER_ALLOW_SHARE` | | `false` | Share tools (listing, creating, and deleting share links) are available only when `true` |
| `FILEBROWSER_ALLOW_FOLDER_SHARE` | | `false` | Allow share links for folders. Off by default because hidden files inside a shared folder (such as `.env`) can be fetched by anyone who knows their path |
| `FILEBROWSER_MAX_READ_BYTES` | | `65536` (64 KiB) | Maximum bytes `fb_read_file` returns per call. Read the rest with `offset` |
| `FILEBROWSER_MAX_WRITE_BYTES` | | `1048576` (1 MiB) | Maximum bytes accepted by `fb_write_file` |
| `FILEBROWSER_TIMEOUT_MS` | | `30000` | Request timeout in milliseconds |
| `FILEBROWSER_LONG_TIMEOUT_MS` | | `300000` | Timeout for move, copy, rename, archive, extract, and duplicate search |
| `FILEBROWSER_LOG_LEVEL` | | `warn` | `error`, `warn`, `info`, or `debug`. Logs go to stderr |
| `FILEBROWSER_LANG` | | `en` | Language of confirmation prompts: `en` or `ja` |
| `FILEBROWSER_CONFIRM_POLICY` | | `strict` | Either `strict` or `trust-client`. How operations that can lose data (overwrite, delete) or send files elsewhere are confirmed. `strict`: only after you confirm in a prompt; clients without prompt support can never overwrite or delete. `trust-client`: on clients that do not support prompts, run after a two-step approval instead (see below) and rely on your client's own tool approval (**risk of data loss**). It has no effect on clients that support prompts. Share links always need a prompt either way |
| `FILEBROWSER_ELICITATION` | | `auto` | Either `auto` or `off`. `auto`: use confirmation prompts when the client says it supports them. `off`: never use prompts, as if the client did not support them. Only for clients that claim prompt support but never show the prompt. **Read the caution below before setting `off`** |
| `FILEBROWSER_CONFIRM_TIMEOUT_MS` | | `300000` | How long to wait for your answer to a confirmation prompt before cancelling |
| `FILEBROWSER_MAX_SHARE_DAYS` | | `7` | Longest allowed share link expiry, in days |
| `FILEBROWSER_ALLOWED_SOURCES` | | — | Comma-separated list of sources the server may use. Unset means every source the user can access |
| `FILEBROWSER_WRITABLE_SOURCES` | | — | Comma-separated list of sources the server may write to. Unset means the same as `FILEBROWSER_ALLOWED_SOURCES` |
| `FILEBROWSER_ALLOW_ADMIN_USER` | | `false` | Start even with an admin user's token (not recommended) |
| `FILEBROWSER_ALLOW_INSECURE_HTTP_HOSTS` | | — | Comma-separated host names that may be reached over plain `http://`. The token and file contents are sent unencrypted |

Boolean values accept `true` / `false` / `1` / `0` / `yes` / `no`. An invalid value (for example `FILEBROWSER_CONFIRM_POLICY=client`) stops the server at startup; the reason is in your MCP client's server log.

> [!CAUTION]
> **`FILEBROWSER_ELICITATION=off` together with `FILEBROWSER_CONFIRM_POLICY=trust-client` removes every confirmation prompt.**
>
> - Overwrites, deletions, and writes to other sources or shared folders use a **two-step approval** instead: the first call changes nothing and returns the list of changes with a one-time `approvalCode`; only a second call with that code runs. The assistant is told to show you the list and wait for your "yes" in the chat, but **the server cannot check that you approved**: in testing, an assistant deleted without asking. Deleted files cannot be recovered: FileBrowser has no trash.
> - The only thing left between the assistant and your data is your MCP client's own tool approval. **Never set the write and delete tools to be approved automatically** ("always allow", auto-approve modes, agent hooks).
> - A file the assistant reads can contain instructions written by someone else. With the prompts gone, read every tool approval request before you accept it.
> - Use it only on test data or data you have backed up, and remove both settings as soon as you no longer need them.
>
> Prefer a client that shows the prompts (for example Claude Code in the terminal). With `off` and the default `strict`, nothing is lost: overwriting, deleting, and share links are simply refused.

For a server with a self-signed certificate, add the CA with `NODE_EXTRA_CA_CERTS`. Do not disable certificate checks with `NODE_TLS_REJECT_UNAUTHORIZED=0`.

At startup, the server writes one line to stderr with the enabled write features and a reminder that it comes without warranty. It also writes a warning for each risky setting in use, such as `FILEBROWSER_ALLOW_DELETE`, `FILEBROWSER_ALLOW_SHARE`, `FILEBROWSER_ALLOW_FOLDER_SHARE`, or `FILEBROWSER_CONFIRM_POLICY=trust-client`. Check your MCP client's server log after changing settings. These lines are hidden only when `FILEBROWSER_LOG_LEVEL=error`. The combination of `FILEBROWSER_ELICITATION=off` and `trust-client` is reported as an error-level line starting with `!!! DANGER`, which is never hidden.

### Troubleshooting

- **The server does not start, or the client cannot connect to it.** Look at the MCP server log in your client. A message such as `FILEBROWSER_CONFIRM_POLICY must be one of strict, trust-client` names the setting to fix.
- **"The startup checks against FileBrowser have not passed yet".** The server cannot reach FileBrowser. Check `FILEBROWSER_URL` and that FileBrowser is running. With Docker, a host name that only your local DNS knows may not resolve inside the container (`ENOTFOUND` in `details.cause`); add `"--add-host", "<host>:<ip-address>"` to `args`.
- **"The API token belongs to an admin user".** Create a token for a non-admin user (see [Setup](#1-create-an-api-token)).
- **Every overwrite or delete is cancelled although you saw no prompt.** Your client claims to support prompts but does not show them. Use a client that shows them; see the client notes in [Limitations](#limitations). `FILEBROWSER_ELICITATION=off` is a last resort: read the caution under [Environment variables](#environment-variables) first.

---

## Tools

Tools take a `source` (see `FILEBROWSER_DEFAULT_SOURCE`) and a `path`, an absolute path within the source such as `/docs/readme.md`. Tools that write somewhere new take `toSource` and `toPath` for the destination. Use `fb_list_sources` to see which sources you can access and write to.

**Name rules.** New file and folder names must be valid on Windows, macOS, and Linux alike. These are rejected:

- names containing `< > : " / \ | ? *`, control characters, or invisible characters that can disguise a name (bidirectional controls, zero-width characters, and similar; the full-width space U+3000 is allowed)
- Windows device names such as `CON` or `nul.txt`
- names ending with a space or a dot, and names longer than 255 bytes
- names that differ from an existing one only by letter case

New names are normalized to Unicode NFC. Existing files with other names can still be read, moved, and deleted.

**Confirmation before data loss.** Nothing is overwritten or deleted unless you confirm it in a prompt.

- When a destination already exists and your MCP client supports *elicitation*, the server asks you to choose **cancel**, **rename** (save with a new name such as `report(1).txt`), or **overwrite**. Cancel is listed first and marked as the default, so clients that preselect an option land on it. The prompt shows the size and modified time of the existing item and of what replaces it (for new text, its size), and warns you if the new content is much smaller or if the assistant has not read the whole file.
- If the assistant asks for `onConflict: "rename"`, the file is saved under a new name without a prompt, since nothing is lost.
- Deleting (`fb_delete`) shows a prompt (with the default `strict` policy; see below for `trust-client`). Hidden files inside a deleted folder are removed too, and FileBrowser has no trash, so deletion cannot be undone.
- Overwrites never leave a half-written file in place. Writing, copying, and archiving go to a temporary name next to the target (such as `report.mcp-tmp-….txt`) and replace the target only after succeeding; moving and renaming within one source replace the target in a single step. Overwriting by moving to a *different* source is not offered. If a temporary file is left behind (for example after a timeout), the result names it and tells you whether it holds the new content; do not delete it before checking.
- Closing the prompt, declining, or not answering in time cancels the whole operation. If the assistant's request is interrupted while the prompt is open, nothing is done even if you confirm later.
- Overwriting a folder, replacing a file with a folder (or the reverse), extracting into an existing folder, and overwriting by a move to another source are never offered; only saving under a new name or cancelling is. FileBrowser merges a copied folder into an existing one and silently replaces same-named files inside it, including hidden ones.
- Archiving and extracting never delete the originals. To remove them, check the result first, then use `fb_delete`.
- If your client does not support elicitation, overwriting and deleting are refused by default (`FILEBROWSER_CONFIRM_POLICY=strict`), even if the assistant asks for them. You can still save under a new name. With this combination you cannot edit an existing file in place, and `fb_delete` is hidden. With `trust-client`, they run after a two-step approval instead: the first call returns the list of changes and a one-time `approvalCode` (valid for `FILEBROWSER_CONFIRM_TIMEOUT_MS`, bound to the same arguments and an unchanged state), and only a second call with that code runs. The assistant should ask you in between, but the server cannot verify that it did.

**Confirmation before files leave.**

- Creating a share link always asks for your confirmation, whatever `FILEBROWSER_CONFIRM_POLICY` says. Clients without prompt support cannot create share links (`fb_create_share` is hidden).
- Writing to a different source, or into a folder or onto a file that is shared, also asks for confirmation. Under `strict`, clients without prompt support cannot do it.
- Only shares created by the MCP user itself are detected, and only when the token has the `share` permission. Shares you made with your usual account are not visible to it, so keep shared folders out of the MCP user's scope.
- When folder sharing is off (the default), archives (`.zip`, `.tar.gz`, …) cannot be shared either, because an archive of a folder contains its hidden files, and links that point to folders are treated as folders.

### Read

| Tool | Description |
|---|---|
| `fb_list_sources` | List the sources you can access, your permissions on them, whether each is writable, and whether the token can share |
| `fb_list_dir` | List the files and folders in a directory, with paging (`limit`, `offset`). Hidden and excluded files may not be listed |
| `fb_get_info` | Get file or folder metadata (size, type, modified time, etc.) |
| `fb_read_file` | Read a UTF-8 text file, up to `FILEBROWSER_MAX_READ_BYTES` per call. Use `offset` to read the rest. Also returns the modified time |
| `fb_search` | Search by file name, with wildcards, date ranges, and result limits |
| `fb_find_duplicates` | Find duplicate files |

### Write (unavailable when `FILEBROWSER_READ_ONLY=true`)

| Tool | Description |
|---|---|
| `fb_create_folder` | Create a folder |
| `fb_write_file` | Create a text file. Overwriting needs your confirmation; pass the `modified` time from `fb_read_file` as `expectedModified` so that a file changed in the meantime is not overwritten. A file the assistant has not read in full gets a warning |
| `fb_move` | Move one or more items |
| `fb_copy` | Copy one or more items (the originals stay) |
| `fb_rename` | Rename one item in place (takes only the new name) |
| `fb_archive` | Compress files and folders into a zip / tar.gz on the server |
| `fb_unarchive` | Extract an archive into a new folder on the server |

### Delete (available only when `FILEBROWSER_ALLOW_DELETE=true`)

| Tool | Description |
|---|---|
| `fb_delete` | Delete up to 20 files or folders after you confirm |

### Share (available only when `FILEBROWSER_ALLOW_SHARE=true`)

Share links make files reachable from outside FileBrowser, so these tools are off by default. Share URLs use the host set in FileBrowser's `http.externalUrl`; set it so that links point to your public address.

| Tool | Description |
|---|---|
| `fb_list_shares` | List the share links the MCP user created. Returns an id for each, not the link itself, and flags links that no longer open |
| `fb_create_share` | Create a share link after you confirm and return its URL. An expiry (up to `FILEBROWSER_MAX_SHARE_DAYS`) is required; a password and download limit are optional. Sharing a whole source is refused, and sharing a folder or an archive needs `FILEBROWSER_ALLOW_FOLDER_SHARE=true` |
| `fb_delete_share` | Delete one of your share links by its id |

---

## Limitations

- User, group, and access-rule management is not supported.
- **Client support for prompts varies.** Claude Code in the terminal (CLI) shows the prompts. The Claude Code extension for VS Code was found to cancel them without showing anything, so overwriting, deleting, and creating share links all end as cancelled there; nothing is changed. Use the CLI for these operations (it also runs in VS Code's integrated terminal). `trust-client` alone does not help, because the extension reports that it supports prompts. Adding `FILEBROWSER_ELICITATION=off` makes the extension work without any prompt, which is **dangerous** (see the caution under [Environment variables](#environment-variables)).
- Binary files cannot be read, uploaded, or downloaded yet.
- Public share links (`/public/...`) cannot be used as a source.
- File sizes are reported as the server returns them. Unless the source has `useLogicalSize: true` in the FileBrowser config, sizes are disk usage (for example, `4096` for a tiny file).
- The checks before a write run just before it, so a change made by someone else in between can still be overwritten. A change that keeps the same size and modified time (to the second) is not noticed.
- Names inside a copied folder or an extracted archive are not checked against the name rules. FileBrowser also strips trailing spaces when extracting, so two entries can collide.
- `fb_read_file` reads UTF-8 text up to 10 MiB. Binary files and text in other encodings (such as Shift_JIS) are refused.
- If a request times out or is interrupted, FileBrowser keeps running it on the server. Check the state before trying again.
- Writes (including move, copy, archive, and extract) send progress notifications while they run and while their confirmation prompt is open. Delete and share-link prompts and the duplicate search do not yet. Some clients give up on a tool call after their own timeout (often 60 seconds).
- **What the server cannot prevent:**
  - The assistant can read a file and write its content somewhere else, or send it out with another tool in your MCP client. Narrow what it can reach with the user's scope, `FILEBROWSER_WRITABLE_SOURCES`, and your client's settings.
  - New files are created without a prompt. Do not give the MCP user a scope that is served on the web or synced to other machines.
  - Repeated copies or large extractions can fill the disk. Use quotas on the server.
  - If your client answers prompts automatically (for example an agent SDK hook or an auto-approve mode), the confirmations no longer protect you. The server cannot tell whether a person answered.
  - Too many prompts make it easy to approve without reading. The server only asks when something can be lost or leave FileBrowser, but please read each prompt.
  - Shares made by other users are not detected. Sources that point to overlapping locations on disk cannot be told apart, and `FILEBROWSER_ALLOWED_SOURCES` matches source names only.

---

## Development

Design notes and the Docker-based development environment (in Japanese): [docs/design.md](docs/design.md), [docs/development.md](docs/development.md). The release procedure is in [docs/release.md](docs/release.md) (in Japanese).

---

## Security

To report a vulnerability, follow [SECURITY.md](SECURITY.md). Please do not open a public issue for it.

---

## Disclaimer

This software is provided "as is", without warranty of any kind. See sections 7 and 8 of the [Apache License, Version 2.0](LICENSE) for the full terms.

- The authors and contributors are not liable for any loss or damage arising from the use of this software, including data loss, corruption, overwriting, deletion, unintended disclosure (such as through share links), or service interruption.
- AI assistants can misread instructions and take actions you did not intend. The safety features (confirmation prompts, read-only mode, disabled delete and share tools) reduce risk but do not eliminate it, and some risks cannot be prevented by this server at all (see [Limitations](#limitations)).
- You are responsible for which operations you allow, which confirmations you approve, and the settings and permissions you give the MCP user.
- Keep independent backups of any data the server can reach, and try it on test data before using it on important files.
- This project is unofficial. Do not report problems caused by this server to the FileBrowser Quantum project.

---

## License

Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for attribution of third-party material, including the bundled FileBrowser Quantum API spec.

---

## References

- [FileBrowser Quantum documentation](https://filebrowserquantum.com/en/docs/)
- [FileBrowser Quantum on GitHub](https://github.com/gtsteffaniak/filebrowser)
- [Model Context Protocol](https://modelcontextprotocol.io/)
