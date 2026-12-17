# wp-api

Manage WordPress from an MCP client. The server runs locally, communicates with your client over standard input and output (stdio), and connects to your site through the WordPress REST API.

## Quick start

Install Node.js 22.14 or later. For site access, create a WordPress application password for a dedicated user with only the permissions you need.

```bash
npm install -g @jellydai/wp-api
wp-api --version
wp-api-config
```

In the browser, enter a connection name such as `Production`, the site URL, your WordPress username and the application password. Test the connection and save it. Leave the password blank to rename a connection. Changing the site URL or username requires a new application password.

## Connect an MCP client

Run the command for your client.

| Client      | Command                  |
| ----------- | ------------------------ |
| WorkBuddy   | `wp-api-agent workbuddy` |
| OpenCode    | `wp-api-agent opencode`  |
| Codex       | `wp-api-agent codex`     |
| Cursor      | `wp-api-agent cursor`    |
| Claude Code | `wp-api-agent claude`    |

To remove the shared `wp-api` entry from a client’s user configuration, add `--remove`, for example `wp-api-agent opencode --remove`. This works with either edition and leaves other servers and project files unchanged.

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

The server provides 20 tools. Plugin and theme access is read-only. Other operations depend on the REST endpoints your site exposes and the permissions of your WordPress account.

| Task                                         | Tools                                                                     |
| -------------------------------------------- | ------------------------------------------------------------------------- |
| Discover accounts, schemas and REST routes   | `wp_client_query`, `wp_schema_query`, `wp_route_query`                    |
| Discover post types, taxonomies and statuses | `wp_registry_query`                                                       |
| Manage posts and pages                       | `wp_post_query`, `wp_post_upsert`, `wp_post_delete`                       |
| Manage taxonomy terms                        | `wp_term_query`, `wp_term_upsert`, `wp_term_delete`                       |
| Manage media                                 | `wp_media_query`, `wp_media_upload`, `wp_media_update`, `wp_media_delete` |
| Manage menus                                 | `wp_menu_query`, `wp_menu_upsert`, `wp_menu_delete`                       |
| Read and update site settings                | `wp_settings_query`, `wp_settings_update`                                 |
| Inspect plugins and themes                   | `wp_packages_query`                                                       |

Only query tools accept `detail` and `find`. Queries default to `overview`. Single writes return the service response without overview filtering. Batch operations retain their per-item results. Remove `detail` from write calls.

### Creating and updating records

Replace the former `_create` and `_update` tools for posts, terms and menus with the matching `_upsert` tool. Set `operation` explicitly for each call.

- Use `"operation": "create"` with `data` and omit the top-level `id`.
- Use `"operation": "update"` with `id` and `data`. A missing target never triggers creation.

### Batch operations for posts, terms and menus

Choose one input mode per call. Use one post type, taxonomy or menu object type per batch.

| Operation               | Input                                           | Example arguments                                                                              |
| ----------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Delete                  | `ids` instead of `id`                           | `{"ids":[7,8]}`                                                                                |
| Apply the same changes  | `ids` and `data`                                | `{"operation":"update","ids":[7,8],"data":{"status":"draft"}}`                                 |
| Create distinct records | `items`                                         | `{"operation":"create","items":[{"data":{"title":"A"}},{"data":{"title":"B"}}]}`               |
| Apply different changes | `items`                                         | `{"operation":"update","items":[{"id":7,"data":{"title":"A"}},{"id":8,"data":{"title":"B"}}]}` |
| Import a larger batch   | `jsonFile` containing the same array as `items` | `{"operation":"update","jsonFile":"D:/exports/posts.json"}`                                    |

Supply the usual `client` and target arguments alongside these examples. Inline arrays accept 1–100 entries. Update and delete require unique target IDs. On creation, an optional ID inside each entry only identifies the source record. Batch data cannot reference `contentFile` or `metaFile`.

For deletion, replace the old JSON file with `ids`. Terms, menus and menu items are deleted permanently without a `force` argument. Posts and pages use the trash by default and accept `force: true` for permanent deletion. Check each result before retrying a partially completed batch.

### Classic navigation menus

`wp_menu_query` supports four operations.

| Operation   | Arguments                                                | Result                                                                           |
| ----------- | -------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `list`      | Optional `search`, `page`, `perPage`, `includeLocations` | Paged directory of menu IDs, names and locations. Use `get` to load a tree.      |
| `get`       | Menu `id`                                                | Complete ordered tree with published and draft items                             |
| `item`      | Menu item `id`                                           | One link with native REST keys. Set `detail` to `full` for all available fields. |
| `locations` | No ID                                                    | Theme locations and assigned menu IDs                                            |

For `wp_menu_upsert` and `wp_menu_delete`, replace the old `item` flag with an explicit `target` of `menu` or `item`. Both targets are deleted permanently. Omit `force`. The nested `data.target` still controls how the link opens.

```json
{ "client": "demo", "operation": "update", "target": "item", "id": 7, "data": { "target": "_blank", "parent": 0 } }
```

Each location may be assigned to only one menu in a batch. Passing `locations: []` clears that menu's assignments. Parent changes and moves check the affected trees before writing. When moving a branch, include its children or reparent them first. A batch can still partially succeed. Reload the tree before retrying.

### Registries and content filters

Use `wp_registry_query` with a saved `client`, a `resource` (`postTypes`, `taxonomies` or `statuses`) and an `operation` (`list` or `get`). For `get`, supply the registry `name`, such as `post_tag`. Discovering a remote type does not enable local writes.

- Both `wp_post_query` and `wp_term_query` accept `slug` as a string or list for `list` and `count`. Filters also apply to exports.
- Post and term queries default to 20 records per page for both `list` and `count`. Use non-empty ID arrays for `include` and `exclude`. Both accept `order` and resource-specific `orderBy`. For terms, use `post` to filter by associated post, or `orderBy: "count"` to sort by usage.
- Posts support `author`, `authorExclude`, `categories`, `tags`, one or more values for `status`, and ISO date-times for `after`, `before`, `modifiedAfter` and `modifiedBefore`. Hierarchical types accept `parent` (0 for roots). Pages also accept `parentExclude`.
- Use `taxonomies` in a post filter or write body, for example `{"taxonomies":{"category":[2],"post_tag":[3]}}`. Keys are registered taxonomy names. Existing `categories` and `tags` aliases remain available. Specify each association once. Writes replace IDs and an empty array clears the association. Filters require non-empty arrays.
- Extension registrations can map additional names to REST fields with `taxonomies: { region: "regions" }`. Routes and mapped fields must be unique. Remote discovery grants no additional writes.
- Post writes accept either `date` (site time) or `dateGmt` (UTC). Pages support `parent` and `menuOrder`. Parent changes check the ancestor chain on the same resource route before writing. Creating a term requires a non-blank `name`.
- Exports fetch up to 100 records per request in edit context, ordered by ID by default. The export stops if totals change, IDs repeat, a page is missing, editable fields contain only rendered text, or the file exceeds 25 MiB. An existing destination is replaced only after the full export succeeds with `overwrite: true`.
- Use `taxonomy: "post_tag"` for tags and `taxonomy: "category"` for categories. Tags have no parent. Deleting a term by `id` or `ids` is permanent.

## Account storage

The server uses `@jellydai/wp-ts-sdk` for WordPress requests, batch operations and account management. It stores accounts in a local JSON file and encrypts application passwords. The default directory depends on your operating system.

- Windows — `%APPDATA%/wp-api`
- macOS and Linux — `$XDG_CONFIG_HOME/wp-api` or `~/.config/wp-api` if unset

Back up both `accounts.json` and `accounts.key`. Losing the key makes saved passwords unrecoverable. Keep both files private.

## Update or uninstall

Install the latest version with `npm install -g @jellydai/wp-api@latest`. To uninstall, run `wp-api-agent <client> --remove` for each configured client, then run `npm uninstall -g @jellydai/wp-api`.

Uninstalling leaves your account file and encryption key in place.

## Build from source

The MCP tools call `src/services`, and `src/accounts` handles saved connections.

Use Node.js 24 for development (see `.nvmrc`) and npm 11. The server supports Node.js 22.14 or later. Run these commands from the repository root.

```bash
npm ci
npm run verify
npm pack
```

Packaging rebuilds the server and configuration UI and checks the release files and MCP tool list.

## Development checks

| Command                 | Purpose                                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `npm run format`        | Apply Prettier to source, documentation and configuration files.                                     |
| `npm run format:check`  | Check formatting without writing files.                                                              |
| `npm run lint`          | Run ESLint and fail on warnings.                                                                     |
| `npm run lint:fix`      | Apply automatic lint fixes.                                                                          |
| `npm run typecheck`     | Check TypeScript without emitting files.                                                             |
| `npm run check`         | Check formatting, lint and types.                                                                    |
| `npm test`              | Run the service tests and public package checks.                                                     |
| `npm run test:services` | Compile and run isolated service tests with the WordPress SDK and simulated HTTP responses.          |
| `npm run test:public`   | Rebuild and inspect the public package and tool list.                                                |
| `npm run test:install`  | Install the current build in a temporary directory and test it over stdio. Requires registry access. |
| `npm run verify`        | Run static checks, service tests, package checks and the installation test.                          |

CI tests Node.js 22.14.0, 22 and 24 on Linux and Node.js 24 on Windows. Use npm to update dependencies and commit the resulting `package-lock.json`. Keep source comments in Chinese and all user-facing text in English.

## GitHub releases

Push a stable tag such as `v1.0.3` on the tested commit with the matching version in `package.json`. Optionally add English release notes in `.github/releases/v1.0.3.md` before tagging.

The release workflow runs the full verification suite and publishes a [GitHub Release](https://github.com/GuodongDai2113/wp-api/releases) with the `@jellydai/wp-api` tarball and its SHA-256 checksum. Publishing to [npm](https://www.npmjs.com/package/@jellydai/wp-api) remains a separate step.

## Support and license

Report issues on [GitHub](https://github.com/GuodongDai2113/wp-api/issues). Remove credentials, encryption keys and private site data before posting.

Copyright © 2026 JellyDai. Released under the [MIT License](https://github.com/GuodongDai2113/wp-api/blob/main/LICENSE).
