# wp-api

`wp-api` 是一个通过 STDIO 运行的 WordPress MCP 服务，基于 WordPress 原生 REST API，并支持 Chufan、Jelly Core、Jelly Catalog、Jelly Editor、Jelly SEO 与 Jelly Inquiry。

项目提供内容与分类、经典菜单、SEO、链接、媒体、Elementor、插件/主题包和询盘管理能力。商品功能面向 Jelly Catalog，不支持 WooCommerce。

`wp_media_upload` 支持单文件或批量上传常见图片、PDF、视频（如 MP4、MOV、WebM）、音频、Office/OpenDocument 文档、文本和压缩包。支持中文路径与中文文件名，使用 multipart 传输。仅不超过 32 MiB 的 JPEG/PNG 图片尝试按既有尺寸规则压缩为 WebP，超出本地压缩预算或压缩失败则上传原文件；其他格式保持原始字节与扩展名。媒体工具仅使用 WordPress 原生媒体字段，不提供媒体分类参数。上传没有本地扩展名白名单或文件大小上限，未知扩展名也会发送给 WordPress；允许的格式、大小和权限由 WordPress 及服务器配置决定。

## 站点设置

站点设置调用示例：

```json
{"tool":"wp_settings_query","arguments":{"client":"example"}}
{"tool":"wp_settings_update","arguments":{"client":"example","data":{"title":"新站点标题","posts_per_page":10}}}
```

设置工具需要当前连接具备管理站点设置的权限。更新的 `data` 必须是非空对象，使用 REST 原生字段名，仅提交要修改的字段；支持插件通过 REST 暴露的自定义设置，不提供任意 `wp_options` 读写。返回 WordPress 实际响应，值可能经过站点校验和规范化。通过 `wp_schema_query` 的 `schema: "settings"` 查看使用说明。接口方法遵循 [WordPress Settings 文档](https://developer.wordpress.org/rest-api/reference/settings/)。

## 环境要求

- Node.js 20.19 或更高版本
- 已开启 REST API 的 WordPress 站点
- WordPress 用户及其 Application Password
- 与操作相匹配的 WordPress 权限
- 按需安装对应的 Jelly 插件；软件包管理功能依赖 Chufan

## 安装

```bash
npm install
npm run build
```

启动服务：

```bash
npm start
```

服务等待 MCP host 通过标准输入连接，不提供交互式终端。也可以执行 `npm link`，全局使用 `wp-api-mcp` 和 `wp-api-config`。

## 配置 MCP host

以 Codex 为例，在 `~/.codex/config.toml` 或受信任项目的 `.codex/config.toml` 中添加：

```toml
[mcp_servers.wp_api]
command = "node"
args = ["C:/absolute/path/to/wp-api/build/bin/wp-api-mcp.js"]
cwd = "C:/absolute/path/to/wp-api"

[mcp_servers.wp_api.env]
WP_API_ALLOWED_LOCAL_ROOTS = "C:/wordpress-content;D:/wordpress-packages"
```

使用其他 MCP host 时，配置同一个命令、参数、工作目录和环境变量即可。

## 配置 WordPress 连接

运行：

```bash
wp-api-config
```

命令会在 `127.0.0.1` 的随机端口打开临时配置页，用于添加、测试和删除连接。站点凭据仅保存在 MySQL 数据库中，首次访问时会自动创建 `users` 表。复制项目根目录 `.env.example` 为 `.env`，填写数据库及运行参数；`.env` 已被 Git 忽略。

项目统一读取根目录 `.env`，部署进程中的同名环境变量优先；配置定位不依赖启动工作目录。数据库不可用时直接报错，不会切换到文件存储，也不会读取或迁移旧凭据文件。

不要通过对话传递用户名或 Application Password，也不要提交旧版明文配置、密钥或凭据备份。

## 主要能力

- Client：读取已保存的连接信息，不返回凭据。
- 结构查询：查看本地使用说明及站点实时 REST schema。
- 资源：管理文章、页面、Elementor 模板库、Jelly Catalog 商品及其分类，使用统一 JSON 对象数组完成批量导入、导出和更新。模板库使用 `target: { type: "post", resource: "elementor_library" }`，支持查询、创建、更新、删除和批量操作；默认删除到回收站。站点须暴露 `/wp/v2/elementor_library`，私有字段须注册为 REST 可读写 meta；通过 `data.meta` 或 `metaFile` 提交，不支持 `categories`。资源工具执行通用 REST 操作；完整 Elementor 模板文件传输、元素验证和缓存清理由 Elementor 专用工具处理。
- 菜单：管理经典导航菜单、菜单项及主题位置。
- 站点设置：`wp_settings_query` 读取 `/wp/v2/settings`，`wp_settings_update` 更新原生及插件通过 REST 暴露的设置。
- SEO 与链接：管理 Rank Math REST meta 和正文链接。
- 媒体：上传、压缩、查询、更新和删除附件。
- Elementor：使用 JSON 文件拉取和上传页面或模板库内容。
  - `wp_elementor_pull({ client: "站点连接名", postId: 20, format: "template", filename: "page-20.json" })` 返回 `file`、`bytes` 和 `sha256`。`format` 默认 `template`，完整模板包含 `title/type/version/page_settings/content`，版本为 `"0.4"`；`data` 格式直接输出元素数组，不进行二次 JSON 编码。
  - `wp_elementor_push({ client: "站点连接名", postId: 20, file: "page-20.json" })` 上传模板或元素数组。模板同时更新标题、页面设置及模板类型；数组只更新元素树和编辑器模式。操作覆盖指定目标，不再依赖文件内的来源或修订号；保存后核验结果并清理缓存，输入文件不会被修改。
  - 模板库内容使用 `postType: "elementor_library"`，默认 `page`。完整模板传输要求 REST 暴露 `_elementor_data`、`_elementor_page_settings` 和模板类型。
  - 上传读取和拉取导出统一使用项目目录（进程启动工作目录）下的 `.agents/elementor-page`（已有 `.agents` 文件夹时），否则使用 `elementor-page`；每次文件操作重新检查目录规则，不自动创建 `.agents` 或搬迁已有文件。`file` 可传该目录内的文件名或绝对路径，`filename` 只接受简单 JSON 文件名；不接受目录外文件。`WP_API_RESULT_DIR` 不影响 Elementor 文件目录。导出不覆盖已有文件。文件默认上限为 10 MiB，可通过 `WP_API_MAX_ELEMENTOR_DATA_BYTES` 调整。
  使用 `wp_elementor_kit_query({ client: "站点连接名" })` 读取活动 Kit：先请求 `elementor/v1/settings/elementor_active_kit`，再读取 `wp/v2/elementor_library/{kitId}` 的 `meta._elementor_page_settings`，返回 `{ kit_id, settings }`。该工具只读，返回完整存储设置（不含计算后的默认值）；站点需通过 REST 暴露此私有 meta。
- 软件包：查询、安装、更新和启用插件或主题，并在本地打包。
- Inquiry：通过 Jelly Inquiry 查询询盘列表与详情。
- 工具输出：agent 自主选择概览或完整模式，结果直接返回，不设输出大小或条数上限。

具体工具参数及实时字段约束以 MCP 工具 schema、`wp_schema_query` 和 `wp_api_route` 的返回为准。

`wp_schema_query` 查询本地业务模式目录：省略 `schema` 返回 `{ schemas: [...] }`；指定 `schema`（如 `product`）及 `section`（`overview`、`write`、`response`、`example`、`full`）获取所需片段，默认 `overview`。例如：`{ "schema": "product", "section": "write" }`。`src/features` 导出入口为 `schemaCatalog.queryWpSchema`，输入类型为 `SchemaQueryInput`。

MCP 工具统一通过 `structuredContent.result` 返回结构化结果。所有工具支持 `detail: "overview" | "full"`，由 agent 根据任务自主选择，默认概览。概览只精简字段，不按条数截断；完整模式直接返回请求范围内的全部结果，不再因超过 8 KiB 自动落盘。正文链接、REST 目录省略 `limit` 时返回全部。Elementor inspect 默认每页 50 条、最多 200 条，通过 `offset` 和 `next_offset` 分页；完整业务回执最多 64 KiB，字节预算可能提前结束当前页。单项、JSON Pointer 或子树超限会明确报错，请缩小路径或直接读取本地文件；翻页时应核对 `file_sha256` 未变化。WordPress 上游分页、显式字段筛选及输入文件安全限制仍然有效。菜单位置与全部菜单项只在显式请求时读取。Elementor 工作文件必须包含 `source.post_type`。

资源与媒体的 `get/list` 查询支持 `fields` 精确选择实体字段，例如 `fields: ["id", "title", "meta._product_sku"]`。显式字段优先于 `detail`，下推为 WordPress REST 的 `_fields` 参数，嵌套路径先请求顶层父字段，再在本地精确投影（兼容站点不识别嵌套 `_fields` 或忽略筛选），不改变导出文件；`count` 和 `exportOnly` 不接受 `fields`。默认概览按领域省略实体正文，不递归删除错误详情或嵌套业务对象中的同名字段。

资源与媒体的默认列表概览使用固定字段预设，并通过 `_fields` 减少上游数据：文章保留定位、状态与分类，分类保留名称、层级与数量，媒体保留附件地址、类型、原图尺寸和关联信息。默认列表不包含其他自定义字段或媒体派生图片集合；需要时使用 `fields` 或 `detail: "full"`。详情查询不套用列表预设。

资源与媒体列表的 `pagination` 额外包含 `page`、`returned`、`hasMore`、`nextPage` 和 `complete`。`complete` 表示本次响应包含全部匹配记录；最后一页的 `hasMore: false` 不代表已取得前面的记录。`omittedFields` 只描述概览省略的实体字段，与分页是否完整无关。

## 常用环境变量

| 变量 | 用途 |
| --- | --- |
| `WP_API_DB_HOST` | MySQL 主机地址，必填 |
| `WP_API_DB_PORT` | MySQL 端口，默认 3306 |
| `WP_API_DB_NAME` | 数据库名称，必填 |
| `WP_API_DB_USER` | 数据库用户名，必填 |
| `WP_API_DB_PASSWORD` | 数据库密码，必须配置，可显式留空 |
| `WP_API_ALLOWED_LOCAL_ROOTS` | 允许读写的本地根目录；Windows 使用分号分隔 |
| `WP_API_TOOL_GROUPS` | 按需启用工具组：`resources,menus,settings,seo,media,elementor,packages,inquiry`；SEO 正文链接工具归入 `seo` |
| `WP_API_DIAGNOSTICS` | 设为 `1` 时向 stderr 输出每次工具调用的请求次数、上游响应字节数及工具结果字节数，不记录正文或凭据；字节数不等于模型 token 数 |
| `WP_API_METADATA_TTL_MS` | 公共 REST 元数据缓存时间 |
| `WP_API_RESULT_DIR` | Elementor 工作文件目录 |

不设置 `WP_API_TOOL_GROUPS` 时启用全部工具；空字符串只启用基础工具。

## 安全边界

- 生产环境应使用 HTTPS；认证请求不会跟随重定向。
- `siteUrl` 只能覆盖已保存站点同源的路径。
- 本地文件只能位于 MCP 工作目录或 `WP_API_ALLOWED_LOCAL_ROOTS` 中。
- 删除资源、附件、菜单和分类等操作需要显式确认对应的强制参数。
- 工具组只控制能力暴露范围，不能替代 WordPress 权限校验。
- MySQL 用户应限制为仅能访问 `wp_api.users`，并妥善保护数据库和 `.env` 中的密码。
- 受管结果会按有效期和容量清理；用户导出文件及 Elementor 工作文件不参与清理。

## 开发

```bash
npm run typecheck
npm run test:core
npm run test:features
npm run build
npm pack --dry-run
```

项目只保留根目录 `tsconfig.json`，统一覆盖服务端、配置前端和测试。构建产物统一位于 `build`，测试运行器使用 `build/src/tests`。

`src/core` 仅提供 `WordPressClient.request` 与 `batch` 通信接口。业务模块从 `src/core/index.ts` 导入公共契约，显式指定相对于 `wp-json/` 的路径；文件处理、分页遍历、上传准备和 Chufan 签名由 features 负责。

分页资源缺少 `X-WP-Total` 或 `X-WP-TotalPages` 时会返回明确错误，避免错误的零总数；原生插件和主题接口返回完整集合，可从数组计算总数。写入和批量操作默认不重试。媒体元数据设置失败时会尝试清理附件，并在错误中说明附件 ID 与清理状态。

程序内调用使用 `resolveWordPressConnection` 获得 `{ client, siteUrl, chufanPassword }`；MCP 测试注入点为 `resolveConnectionImpl`。直接调用 Elementor 远端工作流时通过 options 传入实际 `siteUrl`，调用 Chufan 软件包操作时显式传入共享密码。外部 MCP 工具参数保持不变。

询盘仅使用当前 Jelly Inquiry 的 `jelly-inquiry/v1/inquiries` 接口，要求插件已激活且应用密码用户具有 `manage_options` 权限；不回退到 Jelly Form。

Chufan 软件包操作使用当前插件实际提供的 `chufan/v1` 接口及 HMAC 签名。激活检测只接受 WordPress 原生 REST 返回的 `plugin: "chufan/chufan"`，不接受目录别名、`.php` 路径或 `slug` 替代字段。

Jelly Catalog 产品 SKU 仅写入 `_product_sku`，分类 CTA 标题仅写入 `category_cta_title`。单条写入、metaFile 和批量导入均拒绝旧字段 `product_sku`、`category_cta_button_text` 及已移除的 `category_inherit_parent_content`；分类内容仅取当前分类。资源 JSON 导出会排除对应旧字段，不把旧值转换为新字段，其余规范字段及动态字段保留。

配置页面前后端直接位于 `app`，前端使用 Vite、TypeScript、Tailwind CSS 和 daisyUI。运行开发服务器：

```bash
npm run dev:app
```

该命令会同步启动配置后端和 Vite 前端，自动配置 `/api` 开发代理，并打开携带一次性配置令牌的页面。

启动构建后的配置应用：

```bash
npm run start:app
```

已配置连接的站点可执行只读实测（先构建服务端）：`node scripts/test-live-context.mjs <hostname>`。脚本只允许目标站点的 GET 请求，对比完整、概览和精确字段结果，统计上游及结构化结果字节数；报告写入 `.wp-api-results`，不保存正文或凭据。空集合不代表验证了有数据时的行为；动态渲染 HTML 不适合作为跨请求逐字一致性的依据，编辑内容以 `context: "edit"` 下的 `content.raw` 校验。

新增或修改函数、属性和类时，需要提供完整的中文注释。

源码主要位于：

- `app`：配置页面前端与本地配置服务
- `bin`：命令行入口
- `src/mcp`：MCP 服务、工具路由与结果呈现
- `src/connections`：项目级数据库存储、WordPress 连接装配及通信诊断
- `src/config`：统一 .env 加载与运行参数校验
- `src/core`：通用 WordPress 通信、认证、响应解析和错误
- `src/features`：资源、菜单、SEO、媒体、插件及 Elementor 等业务能力
- `src/features/support`：共享文件、分页、响应映射支持
- `src/tests`：core 与业务回归测试

## License

[MIT](./LICENSE)

Elementor 目前支持经典 section、column、container、widget 元素，检查 widgetType 必填及常见内置叶子组件的子元素约束，不限制 ID 为固定 7 位。pull、push 回执包含 `validation.status: partial`：组件是否在目标站点注册、自定义嵌套能力、settings 控件名/类型/响应式键及实际渲染尚未验证；写入成功不代表这些检查通过。不支持的元素类型会明确拒绝。
