# Security Policy

## Supported versions

Only the latest release receives security fixes. While the project is in `0.x`, fixes are released as a new version; older versions are not patched.

## Reporting a vulnerability

Please report vulnerabilities **privately** through GitHub: open this repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue or discussion.

Please include:

- the versions of filebrowser-quantum-mcp and FileBrowser Quantum;
- the settings involved (variable names and values, **never your API token**) and the MCP client you used;
- steps to reproduce, and what an attacker or a misbehaving assistant could do.

Remove tokens, passwords, internal host names, and file contents you do not want to share before sending.

This is a free project maintained in spare time. There is no paid support and no guaranteed response time. Confirmed reports are fixed in a new release and announced with a GitHub security advisory.

## Scope

In scope: this MCP server, as published in the npm package and the Docker image. For example:

- overwriting, deleting, or creating a share link without the confirmation that the README promises;
- getting around `FILEBROWSER_READ_ONLY`, `FILEBROWSER_ALLOWED_SOURCES`, `FILEBROWSER_WRITABLE_SOURCES`, or the FileBrowser user's scope;
- the API token appearing in logs, tool results, or error messages;
- a package or image that was not built from this repository by its release workflow.

Out of scope:

- vulnerabilities in FileBrowser Quantum itself: report them to [that project](https://github.com/gtsteffaniak/filebrowser/security);
- vulnerabilities in MCP clients or AI models;
- risks the README already describes (in *Limitations* and in the caution under *Environment variables*), such as an assistant sending the two-step `approvalCode` without asking you when `FILEBROWSER_ELICITATION=off` and `FILEBROWSER_CONFIRM_POLICY=trust-client` are used.
