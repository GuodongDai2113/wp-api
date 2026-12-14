# wp-api

公开发行的基础版提供 20 个工具，支持账号查询、REST 路由与字段查询、文章、页面、分类、菜单、媒体、链接和站点设置管理。插件与主题仅支持查询。基础版无需额外安装配套插件，具体操作仍受站点 REST 接口和账号权限限制。

基础版包含写入、删除和批量替换操作。建议为 MCP 单独配置仅具备所需权限的 WordPress 账号。

## 安装

准备 Node.js 20.19 或更高版本，以及 WordPress 用户的 Application Password。

```bash
npm install -g ./wp-api-<版本>.tgz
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

Claude Code 仅支持项目级自动配置。可用 `--cwd "D:/wordpress"` 指定工作目录，或用 `--config "D:/custom/mcp.json"` 指定配置文件。修改已有配置前自动备份；Codex 配置会重新排版并移除注释。

## 使用

在 Agent 对话中直接说明站点连接名称和任务，例如：

- “列出已配置的 WordPress 站点。”
- “查看生产站点最近的 10 篇文章。”
- “在生产站点创建一篇草稿，标题为‘公司介绍’。”

`wp-api` 服务由 Agent 自动调用，无需单独运行。

## 升级与卸载

```bash
# 安装新版本
npm install -g ./wp-api-<新版本>.tgz

# Node 或程序安装位置变化后更新客户端配置
wp-api-agent codex --replace

# 先移除已配置客户端的 MCP 条目，再卸载程序
wp-api-agent remove codex
npm uninstall -g wp-api
```

用户级配置需加 `--scope user` 移除。卸载程序不会删除本机账号文件和密钥。

## 从源码构建

使用 Node.js 20.19 或更高版本，在仓库根目录执行以下命令。

```bash
npm ci
npm test
npm run build
npm pack
```

打包前会自动重新构建，校验发布文件和 MCP 工具清单。
