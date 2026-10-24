# wp-api

`wp-api` 是一个通过 STDIO 运行的 WordPress MCP 服务，基于 WordPress 原生 REST API，并支持 Jelly Core、Jelly Catalog、Jelly Editor、Jelly SEO 与 Jelly Form Inquiry。

项目提供内容与分类、经典菜单、SEO、链接、媒体、Elementor、插件/主题包和询盘管理能力。商品功能面向 Jelly Catalog，不支持 WooCommerce。

## 环境要求

- Node.js 20.9 或更高版本
- 已开启 REST API 的 WordPress 站点
- WordPress 用户及其 Application Password
- 与操作相匹配的 WordPress 权限
- 按需安装对应的 Jelly 插件；软件包管理功能依赖 Jelly Core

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
WP_API_CONFIG_DIR = "C:/Users/your-name/.wp-api"
```

使用其他 MCP host 时，配置同一个命令、参数、工作目录和环境变量即可。

## 配置 WordPress 连接

运行：

```bash
wp-api-config
```

命令会在 `127.0.0.1` 的随机端口打开临时配置页，用于添加、测试和删除连接。凭据默认加密保存在 `~/.wp-api/`；配置程序和 MCP 服务必须使用相同的 `WP_API_CONFIG_DIR`。

不要通过对话传递用户名或 Application Password，也不要提交旧版明文配置、密钥或凭据备份。

## 主要能力

- Client：读取已保存的连接信息，不返回凭据。
- 结构查询：查看本地使用说明及站点实时 REST schema。
- 资源：管理文章、页面、Jelly Catalog 商品及其分类，支持 CSV 批处理。
- 菜单：管理经典导航菜单、菜单项及主题位置。
- SEO 与链接：管理 Rank Math REST meta 和正文链接。
- 媒体：上传、压缩、查询和更新附件，并管理 Jelly Editor 媒体分类。
- Elementor：按 `pull → inspect → edit → push` 流程安全编辑本地页面文件。
- 软件包：查询、安装、更新和启用插件或主题，并在本地打包。
- Inquiry：查询询盘和更新 Jelly Form 相关设置。
- 大结果读取：超出内联限制的结果通过会话级引用按需读取。

具体工具参数及实时字段约束以 MCP 工具 schema、`wp_structure_get` 和 `wp_api_route` 的返回为准。

## 常用环境变量

| 变量 | 用途 |
| --- | --- |
| `WP_API_CONFIG_DIR` | 凭据目录 |
| `WP_API_ALLOWED_LOCAL_ROOTS` | 允许读写的本地根目录；Windows 使用分号分隔 |
| `WP_API_TOOL_GROUPS` | 按需启用工具组：`resources,menus,seo,links,media,elementor,packages,inquiry` |
| `WP_API_OUTPUT_MODE` | 工具输出模式 |
| `WP_API_METADATA_TTL_MS` | 公共 REST 元数据缓存时间 |
| `WP_API_RESULT_DIR` | 大结果文件目录 |
| `WP_API_RESULT_TTL_MS` | 大结果有效期 |
| `WP_API_RESULT_MAX_BYTES` | 大结果目录容量上限 |

不设置 `WP_API_TOOL_GROUPS` 时启用全部工具；空字符串只启用基础工具。

## 安全边界

- 生产环境应使用 HTTPS；认证请求不会跟随重定向。
- `siteUrl` 只能覆盖已保存站点同源的路径。
- 本地文件只能位于 MCP 工作目录或 `WP_API_ALLOWED_LOCAL_ROOTS` 中。
- 删除资源、附件、菜单和分类等操作需要显式确认对应的强制参数。
- 工具组只控制能力暴露范围，不能替代 WordPress 权限校验。
- 受管结果会按有效期和容量清理；用户导出文件及 Elementor 工作文件不参与清理。

## 开发

```bash
npm run build
npm test
npm pack --dry-run
```

新增或修改函数、属性和类时，需要提供完整的中文注释。安全相关改动应同时添加回归测试。

源码主要位于：

- `src/bin`：命令行入口
- `src/config`：连接配置与本地配置服务
- `src/mcp`：MCP 服务、工具路由与工具实现
- `src/wordpress`：WordPress 领域能力
- `src/shared`：通用文件和对象处理能力

## License

[MIT](./LICENSE)
