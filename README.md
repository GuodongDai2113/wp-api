# wp-api

通过 MCP 客户端管理 WordPress。服务在本机运行，通过标准输入输出（stdio）与客户端通信，通过 WordPress REST API 访问站点。

建议为 MCP 单独配置仅具备所需权限的 WordPress 账号。

## 快速开始

准备 Node.js 20.19 或更高版本，以及 WordPress 用户的 Application Password。

```bash
npm install -g @jellydai/wp-api
wp-api --help
```

## 配置账号

```bash
wp-api-config
```

命令直接打开账号管理页面。添加站点地址、用户名、Application Password，保存后测试连接。编辑时应用密码留空会保留原值。

账号存储为本机 JSON，应用密码加密保存，使用时解密。默认文件目录：

- Windows：`%APPDATA%/wp-api`
- macOS / Linux：`~/.config/wp-api`（遵循 `XDG_CONFIG_HOME`）

备份时同时保存 `accounts.json` 与 `accounts.key`；密钥丢失后无法恢复密码。两份文件应一起妥善保护，不能公开分享。

如需独立账号目录，配置页面与 Agent 安装命令使用同一个绝对路径：

```bash
wp-api-config --account-directory "D:/wp-accounts"
wp-api-agent codex --account-directory "D:/wp-accounts"
```

## 接入 Agent

进入工作项目目录，选择对应命令：

```bash
wp-api-agent workbuddy
wp-api-agent opencode
wp-api-agent codex
wp-api-agent cursor
wp-api-agent claude
```

默认配置当前项目。完成后重新加载 Agent，并按提示信任项目或启用 MCP。

常用操作（将 `codex` 替换为对应客户端）：

```bash
# 查看配置
wp-api-agent list codex

# 预览安装
wp-api-agent codex --dry-run

# 安装到用户级配置
wp-api-agent codex --scope user

# 替换已有同名配置
wp-api-agent codex --replace

# 移除当前项目配置
wp-api-agent remove codex

# 移除用户级配置
wp-api-agent remove codex --scope user
```

## 使用

服务提供 20 个工具。插件与主题仅支持查询，其他操作取决于站点开放的 REST 接口和账号权限。

| 用途 | 工具 |
| --- | --- |
| 账号、模式与 REST 路由查询 | `wp_client_query`、`wp_schema_query`、`wp_route_query` |
| 文章、页面与分类 | `wp_resource_query`、`wp_resource_create`、`wp_resource_update`、`wp_resource_delete` |
| 媒体 | `wp_media_query`、`wp_media_upload`、`wp_media_update`、`wp_media_delete` |
| 菜单 | `wp_menu_query`、`wp_menu_create`、`wp_menu_update`、`wp_menu_delete` |
| 链接 | `wp_link_query`、`wp_link_replace` |
| 站点设置 | `wp_settings_query`、`wp_settings_update` |
| 插件与主题 | `wp_packages_query` |

首次接入后，可以请 Agent 调用 `wp_schema_query` 查看文章的写入字段。这个查询在本地执行，无需站点账号。

```json
{ "schema": "post", "section": "write" }
```

省略 `section` 时，`detail` 默认为 `overview`，设为 `full` 可查看完整定义。

在 Agent 对话中直接说明站点连接名称和任务，例如：

- “列出已配置的 WordPress 站点。”
- “查看生产站点最近的 10 篇文章。”
- “在生产站点创建一篇草稿，标题为‘公司介绍’。”

`wp-api` 服务由 Agent 自动调用，无需单独运行。

## 升级与卸载

```bash
# 安装新版本
npm install -g @jellydai/wp-api@latest

# Node 或程序安装位置变化后更新客户端配置
wp-api-agent codex --replace

# 先移除已配置客户端的 MCP 条目，再卸载程序
wp-api-agent remove codex
npm uninstall -g @jellydai/wp-api
```

用户级配置需加 `--scope user` 移除。卸载程序不会删除本机账号文件和密钥。

## 从源码构建

使用 Node.js 20.19 或更高版本，在仓库根目录执行以下命令。

```bash
npm ci
npm test
npm pack
```

打包前会自动重新构建，校验发布文件和 MCP 工具清单。

## 反馈与许可

请通过 [GitHub Issues](https://github.com/GuodongDai2113/wp-api/issues) 报告问题，提交前请移除密码、密钥和站点私有数据。

本项目采用 [MIT 许可证](https://github.com/GuodongDai2113/wp-api/blob/main/LICENSE)，版权归 JellyDai 所有。
