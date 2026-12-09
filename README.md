# wp-api

## 安装

准备 Node.js 20.19 或更高版本，以及 WordPress 用户的 Application Password。

```bash
npm install -g ./wp-api-<版本>.tgz
```

## 配置账号

```bash
wp-api-config
```

命令直接打开账号管理页面。添加站点地址、用户名、Application Password 和 Chufan Password，保存后测试连接。编辑时两项密码留空会保留原值；新增时 Chufan Password 留空使用默认值。

账号存储为本机 JSON，两项密码加密保存，使用时解密。无需数据库或 `.env`，不迁移、不读取旧配置。默认文件目录：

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

默认配置当前项目。完成后重新加载 Agent，并按提示信任项目或启用 MCP。OpenCode 已有旧版配置会自动识别；新建旧版配置使用 `wp-api-agent opencode-v1`。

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
