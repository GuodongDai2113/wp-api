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

## Upgrading from 1.x

Use Node.js 22.14 or later and npm 10 or later. Restart the MCP server and refresh the tool list. There are now 20 tools. Update saved prompts and integrations that call separate create and update tools, pass flat collection filters or select full records with `detail`. See [Tools](#tools) for the new inputs. The agent installer now manages user configuration. Remove obsolete project entries manually if they would start a second server.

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

Omit `section` for an overview or set `full` to `true` for the complete definition.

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

### Tool inputs for agents

Choose the target and operation first. Send only the parameters needed for that operation. Unknown keys are rejected, including keys inside `query`.

| Purpose         | Parameters                                                                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect         | `client` is a saved connection name. Use `wp_client_query` to discover names. A `siteUrl` override must be same-origin.                                     |
| Select a target | Keep `postType`, `taxonomy`, `packageType` or menu write `target` at the top level.                                                                         |
| List            | Set `operation` to `list`. Put filters, `page` (starts at 1) and `per_page` (1–100) inside `query` for posts, terms, media, menus and packages.             |
| Count           | Posts and terms accept `operation` set to `count` with the same filters. Omit `page`. Use `per_page` to calculate total pages.                              |
| Get             | Use `id` for posts, terms, media or menus. Registry and client lookups use `name`. Package lookups use `package`. Omit `query`.                             |
| Limit output    | Queries default to an overview. Use `fields` for specific post, term or media paths, or `full: true` for complete records. Explicit fields take precedence. |
| Find text       | `query.search` filters records at the site. `find.text` searches the current response. Omit `find`, `fields` and `full` for counts and export-only calls.   |
| Write           | Use `data` for changed fields, `id` for one target, `ids` for a shared action or `items` for distinct changes. File uploads use `filePath`.                 |

For example, ask `wp_post_query` for five recent drafts and return just the identifiers and titles.

```json
{
  "client": "Production",
  "postType": "post",
  "operation": "list",
  "query": { "status": "draft", "orderby": "modified", "order": "desc", "per_page": 5 },
  "fields": ["id", "title.rendered"]
}
```

Read the editable text of one result with the same tool.

```json
{
  "client": "Production",
  "postType": "post",
  "operation": "get",
  "id": 42,
  "context": "edit",
  "fields": ["content.raw"]
}
```

**Migration from the previous tool inputs.** Refresh the tool list before reusing saved calls. Replace `detail: "full"` with `full: true` and omit `detail: "overview"`. Move collection filters under `query` and use WordPress spellings such as `per_page`, `orderby`, `hide_empty`, `media_type` and `mime_type`. Change media `mediaId` and `mediaIds` to `id` and `ids`, including `items[].id` for updates. Keep write fields such as `featuredMedia` and `altText` in camelCase. Route discovery retains its own top-level `search`, `offset` and `limit`.

### Keeping responses small

Plugin and theme lists return identifiers, names, versions and activation status. Theme summaries also include the template. Use `full: true` for all metadata or `operation: "get"` for one package. Package pagination is local. WordPress still sends the full matching directory.

Media summaries include the ID, title, URL, alt text, MIME type, original dimensions and parent post. For a compact image picker, request `"fields": ["id", "source_url"]`. Use `query.per_page` to override the default page size. Exports still read every matching record.

JPEG and PNG uploads up to 32 MiB start a separate Node.js process to convert the image to WebP. The process exits after each image, releasing Sharp’s native libraries. Other files bypass conversion. If conversion fails or exceeds 60 seconds, the original file is uploaded.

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

| Operation   | Arguments                                                                   | Result                                                                         |
| ----------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `list`      | Optional `query.search`, `query.page`, `query.per_page`, `includeLocations` | Paged directory of menu IDs, names and locations. Use `get` to load a tree.    |
| `get`       | Menu `id`                                                                   | Complete ordered tree with published and draft items                           |
| `item`      | Menu item `id`                                                              | One link with native REST keys. Set `full` to `true` for all available fields. |
| `locations` | No ID                                                                       | Theme locations and assigned menu IDs                                          |

For `wp_menu_upsert` and `wp_menu_delete`, replace the old `item` flag with an explicit `target` of `menu` or `item`. Both targets are deleted permanently. Omit `force`. The nested `data.target` still controls how the link opens.

```json
{ "client": "demo", "operation": "update", "target": "item", "id": 7, "data": { "target": "_blank", "parent": 0 } }
```

Each location may be assigned to only one menu in a batch. Passing `locations: []` clears that menu's assignments. Parent changes and moves check the affected trees before writing. When moving a branch, include its children or reparent them first. A batch can still partially succeed. Reload the tree before retrying.

### Registries and content filters

Use `wp_registry_query` with a saved `client`, a `resource` (`postTypes`, `taxonomies` or `statuses`) and an `operation` (`list` or `get`). For `get`, supply the registry `name`, such as `post_tag`. Discovering a remote type does not enable local writes.

- Both `wp_post_query` and `wp_term_query` accept `query.slug` as a string or list for `list` and `count`. Filters also apply to exports.
- Post, term and media lists default to 10 records per page. Post and term counts use the same page size. Use non-empty ID arrays for `include` and `exclude`. Both accept `order` and resource-specific `orderby`. For terms, use `post` to filter by associated post, or `orderby: "count"` to sort by usage.
- Posts support `author`, `author_exclude`, `categories`, `tags`, one or more values for `status`, and ISO date-times for `after`, `before`, `modified_after` and `modified_before`. Hierarchical types accept `parent` (0 for roots). Pages also accept `parent_exclude`.
- Use `taxonomies` in a post filter or write body, for example `{"taxonomies":{"category":[2],"post_tag":[3]}}`. Keys are registered taxonomy names. Existing `categories` and `tags` aliases remain available. Specify each association once. Writes replace IDs and an empty array clears the association. Filters require non-empty arrays.
- Extension registrations can map additional names to REST fields with `taxonomies: { region: "regions" }`. Routes and mapped fields must be unique. Remote discovery grants no additional writes.
- Post writes accept either `date` (site time) or `dateGmt` (UTC). Pages support `parent` and `menuOrder`. Parent changes check the ancestor chain on the same resource route before writing. Creating a term requires a non-blank `name`.
- Exports fetch up to 100 records per request in edit context, ordered by ID by default. The export stops if totals change, IDs repeat, a page is missing, editable fields contain only rendered text, or the file exceeds 25 MiB. An existing destination is replaced only after the full export succeeds with `overwrite: true`.
- Use `taxonomy: "post_tag"` for tags and `taxonomy: "category"` for categories. Tags have no parent. Deleting a term by `id` or `ids` is permanent.

## Account storage

The server uses `@jellydai/wp-ts-sdk` 2.x for WordPress requests and batch operations. The MCP server manages local accounts directly and encrypts application passwords. Existing account files from wp-api 2.1.0 work without migration. The default directory depends on your operating system.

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
| `npm run test:inputs`   | Check tool schemas and calls through an in-memory MCP client with simulated site responses.          |
| `npm run test:public`   | Rebuild and inspect the public package and tool list.                                                |
| `npm run test:install`  | Install the current build in a temporary directory and test it over stdio. Requires registry access. |
| `npm run verify`        | Run static checks, service tests, package checks and the installation test.                          |

CI tests Node.js 22.14.0, 22 and 24 on Linux and Node.js 24 on Windows. Use npm to update dependencies and commit the resulting `package-lock.json`. Keep source comments in Chinese and all user-facing text in English.

## GitHub releases

Push a stable tag such as `v2.2.0` on the tested commit with the matching version in `package.json`. Optionally add English release notes in `.github/releases/v2.2.0.md` before tagging.

The release workflow runs the full verification suite and publishes a [GitHub Release](https://github.com/GuodongDai2113/wp-api/releases) with the `@jellydai/wp-api` tarball and its SHA-256 checksum. Publishing to [npm](https://www.npmjs.com/package/@jellydai/wp-api) remains a separate step.

## Support and license

Report issues on [GitHub](https://github.com/GuodongDai2113/wp-api/issues). Remove credentials, encryption keys and private site data before posting.

Copyright © 2026 JellyDai. Released under the [MIT License](https://github.com/GuodongDai2113/wp-api/blob/main/LICENSE).

## Extension API

Use the public package entry points to install trusted extensions before starting the server. The default CLI installs none.

Hosts can pass `signal`, `totalTimeoutMs` and `hooks` to `createWpApiMcpServer` or `executeWpApiTool`. The timeout covers one SDK request including retries and backoff. Cancelling an MCP call aborts its outstanding WordPress requests. A write may already have reached the site, so verify the result before retrying. Custom `resolveClientImpl` functions should forward these options to their SDK client.

```ts
import { registerWpApiExtension } from "@jellydai/wp-api/mcp";
import { registerPostType, registerTaxonomy } from "@jellydai/wp-api/services";

registerWpApiExtension({
  /** 扩展标识决定资源和工具的可见范围。 */
  name: "library",
  /** 宿主将以下原生类型注册到 SDK。 */
  setup() {
    registerPostType("book");
    registerTaxonomy("genre", "book");
  },
});
```

The optional `tools` array inherits the extension name. Resource options accept `metaHooks.validateMeta` for write validation and `metaHooks.exportMeta` for export filtering. Pass `extensions: []` to create a base-only server. Use `@jellydai/wp-api/cli` for CLI settings and server identity, `/files` for bounded file operations and `/agent` for agent configuration.
