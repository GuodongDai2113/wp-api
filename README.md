# wp-api

Manage WordPress from an MCP client. The server runs locally, communicates with your client over standard input and output (stdio), and connects to your site through the WordPress REST API.

## Quick start

Install Node.js 20.19 or later. For site access, create a WordPress application password for a dedicated user with only the permissions you need.

```bash
npm install -g @jellydai/wp-api
wp-api --version
wp-api-config
```

In the browser, enter a connection name such as `Production`, the site URL, your WordPress username and the application password. Test the connection and save it. When editing a connection, leave the password blank to keep the current one.

## Connect an MCP client

Open your project directory and run the command for your client.

| Client      | Command                  |
| ----------- | ------------------------ |
| WorkBuddy   | `wp-api-agent workbuddy` |
| OpenCode    | `wp-api-agent opencode`  |
| Codex       | `wp-api-agent codex`     |
| Cursor      | `wp-api-agent cursor`    |
| Claude Code | `wp-api-agent claude`    |

The installer configures the current project by default. Reload your client and enable MCP or trust the project if prompted. The client starts `wp-api` automatically.

### Manage the installation

These examples use Codex. Replace `codex` with the name of your client.

| Action                       | Command                                  |
| ---------------------------- | ---------------------------------------- |
| List configured servers      | `wp-api-agent list codex`                |
| Preview changes              | `wp-api-agent codex --dry-run`           |
| Install for the current user | `wp-api-agent codex --scope user`        |
| Replace an existing entry    | `wp-api-agent codex --replace`           |
| Remove the project entry     | `wp-api-agent remove codex`              |
| Remove the user entry        | `wp-api-agent remove codex --scope user` |

## Try it

Ask your client to call `wp_schema_query` with the following arguments to see which fields you can write to a post. This local query works without a WordPress account.

```json
{ "schema": "post", "section": "write" }
```

Omit `section` for an overview or set `detail` to `full` for the complete definition.

Once you have saved a connection, try these prompts with your own connection name.

- “List my saved WordPress sites.”
- “Show the 10 most recent posts on Production.”
- “Create a draft titled ‘About us’ on Production.”

## Tools

The server provides 23 tools. Plugin and theme access is read-only. Other operations depend on the REST endpoints your site exposes and the permissions of your WordPress account.

| Task                                         | Tools                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| Discover accounts, schemas and REST routes   | `wp_client_query`, `wp_schema_query`, `wp_route_query`                    |
| Discover post types, taxonomies and statuses | `wp_registry_query`                                                       |
| Manage posts and pages                       | `wp_post_query`, `wp_post_create`, `wp_post_update`, `wp_post_delete`     |
| Manage taxonomy terms                        | `wp_term_query`, `wp_term_create`, `wp_term_update`, `wp_term_delete`     |
| Manage media                                 | `wp_media_query`, `wp_media_upload`, `wp_media_update`, `wp_media_delete` |
| Manage menus                                 | `wp_menu_query`, `wp_menu_create`, `wp_menu_update`, `wp_menu_delete`     |
| Read and update site settings                | `wp_settings_query`, `wp_settings_update`                                 |
| Inspect plugins and themes                   | `wp_packages_query`                                                       |

### Registries and content filters

Use `wp_registry_query` with a saved `client`, a `resource` (`postTypes`, `taxonomies` or `statuses`) and an `operation` (`list` or `get`). For `get`, supply the registry `name`, such as `post_tag`. Discovering a remote type does not enable local writes.

- Both `wp_post_query` and `wp_term_query` accept `slug` as a string or list for `list` and `count`. Filters also apply to exports.
- Post queries support `author` (one ID or a list), `categories`, `tags` and `exclude` (ID lists), `order`, `orderBy`, `after` and `before`. Use ISO date-times such as `2026-12-15T09:00:00Z`.
- Post writes accept either `date` (site time) or `dateGmt` (UTC). Set `tags: []` to clear tags. Pages support `parent` and `menuOrder`.
- Use `taxonomy: "post_tag"` for tags and `taxonomy: "category"` for categories. Tags have no parent. Term deletion requires `force: true`.

## Account storage

The server stores accounts in a local JSON file and encrypts application passwords. The default directory depends on your operating system.

- Windows — `%APPDATA%/wp-api`
- macOS and Linux — `$XDG_CONFIG_HOME/wp-api` or `~/.config/wp-api` if unset

Back up both `accounts.json` and `accounts.key`. Losing the key makes saved passwords unrecoverable. Keep both files private.

To use a custom directory, pass the same absolute path to the configuration UI and the client installer.

```bash
wp-api-config --account-directory "D:/wp-accounts"
wp-api-agent codex --account-directory "D:/wp-accounts"
```

## Update or uninstall

Install the latest version with `npm install -g @jellydai/wp-api@latest`. If Node.js or the package moves to a different location, refresh the client entry with `wp-api-agent codex --replace`.

Before uninstalling, remove the entry from each client. Add `--scope user` for user-level entries.

```bash
wp-api-agent remove codex
npm uninstall -g @jellydai/wp-api
```

Uninstalling leaves your account file and encryption key in place.

## Build from source

Use Node.js 24 for development (see `.nvmrc`) and npm 11. The server supports Node.js 20.19 or later. Run these commands from the repository root.

```bash
npm ci
npm run verify
npm pack
```

Packaging rebuilds the server and configuration UI and checks the release files and MCP tool list.

## Development checks

| Command                | Purpose                                                                                              |
| ---------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run format`       | Apply Prettier to source, documentation and configuration files.                                     |
| `npm run format:check` | Check formatting without writing files.                                                              |
| `npm run lint`         | Run ESLint and fail on warnings.                                                                     |
| `npm run lint:fix`     | Apply automatic lint fixes.                                                                          |
| `npm run typecheck`    | Check TypeScript without emitting files.                                                             |
| `npm run check`        | Check formatting, lint and types.                                                                    |
| `npm test`             | Compile and run all tests.                                                                           |
| `npm run test:public`  | Rebuild and inspect the public package and tool list.                                                |
| `npm run test:install` | Install the current build in a temporary directory and test it over stdio. Requires registry access. |
| `npm run verify`       | Run all checks, tests, the release build and the installation test in order.                         |

CI tests Node.js 20.19.0, 22 and 24 on Linux and Node.js 24 on Windows. Use npm to update dependencies and commit the resulting `package-lock.json`. Keep source comments in Chinese and all user-facing text in English.

## GitHub releases

Push a stable tag such as `v1.0.3` on the tested commit with the matching version in `package.json`. Optionally add English release notes in `.github/releases/v1.0.3.md` before tagging.

The release workflow runs the full verification suite and publishes a [GitHub Release](https://github.com/GuodongDai2113/wp-api/releases) with the `@jellydai/wp-api` tarball and its SHA-256 checksum. Publishing to [npm](https://www.npmjs.com/package/@jellydai/wp-api) remains a separate step.

## Support and license

Report issues on [GitHub](https://github.com/GuodongDai2113/wp-api/issues). Remove credentials, encryption keys and private site data before posting.

Copyright © 2026 JellyDai. Released under the [MIT License](https://github.com/GuodongDai2113/wp-api/blob/main/LICENSE).
