# 新项目迁移记录

## 当前结构

旧版根目录 `mcp/`、`wordpress/`、`shared/` 的实现已经全部迁移到 `src/`，CLI、配置服务和 TypeScript 构建也已经切换到新入口。

```text
src/
├── index.ts
├── server.ts
├── config/                         # 环境变量与稳定常量
├── core/                           # wp-api 核心运行层
│   ├── errors/
│   ├── files/                      # 原子文件发布与有界 JSON 读写
│   ├── transport/                  # HTTP、认证、重试与超时
│   ├── utils/                      # 日志、对象、分页与查询参数
│   └── wordpress/
│       ├── client.ts               # 已验证的高层 WordPress API 客户端
│       └── rest/                   # 新的底层 REST 通信组件
├── features/                       # 按业务能力纵向组织
│   ├── connections/                # 连接存储与客户端解析
│   ├── content/                    # Gutenberg、正文链接与文本替换
│   ├── elementor/                  # 文档模型与 pull/edit/push 工作流
│   ├── inquiries/                  # Jelly Inquiry 查询
│   ├── media/                      # 媒体、图片转换与媒体分类
│   ├── menus/                      # 菜单与菜单项
│   ├── packages/                   # 插件、主题与本地归档
│   ├── resources/                  # 文章、页面、产品与分类资源
│   ├── rest-api/                   # REST 路由发现与元数据缓存
│   ├── results/                    # 大型工具结果存储和读取
│   ├── seo/                        # SEO 元数据
│   └── structure-catalog/          # 本地业务结构目录
├── mcp/                            # 工具注册、路由、结果呈现与公共支持
└── tests/
    └── wordpress-rest/
```

## 迁移映射

| 旧位置 | 新位置 |
| --- | --- |
| `shared/store.ts` | `src/features/connections/store.ts` |
| `shared/files/*` | `src/core/files/*` |
| `shared/diagnostics.ts` | `src/mcp/diagnostics.ts` |
| `shared/objects.ts`、`shared/pagination.ts` | `src/core/utils/*` |
| `wordpress/client.ts` | `src/core/wordpress/client.ts` |
| `wordpress/content/*` | `src/features/content/*` |
| `wordpress/elementor/document.ts` | `src/features/elementor/document.ts` |
| `wordpress/media/image.ts` | `src/features/media/image.ts` |
| `wordpress/packages/archive.ts` | `src/features/packages/archive.ts` |
| `wordpress/resources.ts` | `src/features/resources/definitions.ts` |
| `mcp/tools/*.ts` | 对应 `src/features/*/service.ts` |
| `mcp/shared/*` | `src/mcp/support/*` |
| `mcp/server.ts`、工具路由与结果处理 | `src/mcp/*` |
| `mcp/result-*.ts` | `src/features/results/storage/*` |
| `mcp/metadata-cache.ts` | `src/features/rest-api/cache/metadata-cache.ts` |

## 业务边界

- Jelly Catalog 继续通过统一资源服务处理 `product` 和 `product_cat`，不复制产品专用 CRUD。
- Jelly SEO 只负责 REST meta；正文链接查询和替换属于 `content`。
- Jelly Editor 的 `media_category` 属于媒体子域。
- 询盘接口按本机现有 `jelly-inquiry` 插件实现处理。
- Elementor 保留完整 JSON 文件拉取、检查、编辑和带版本基线推送的工作流。
- 公开 MCP 工具名称保持不变，避免破坏现有调用方。

## 已完成

- [x] 迁移全部业务服务、工具执行逻辑与公共辅助代码。
- [x] 迁移 MCP 服务注册、工具路由、结果存储和诊断逻辑。
- [x] 将 CLI 与配置服务入口切换到 `src`。
- [x] 修改 `tsconfig.json`，仅编译 `bin`、`app/server.ts` 和 `src`。
- [x] 删除旧源码目录内容和无实现的占位文件。
- [x] 通过服务端、配置前端全量构建和 WordPress REST 测试。

## 后续优化

1. 在行为测试覆盖后，让高层 `WordPressClient` 逐步复用 `core/wordpress/rest/`。
2. 将 `src/mcp/server.ts` 中的 Zod Schema 按功能迁入对应 feature，但保持工具注册集中装配。
3. 为资源、菜单、媒体、SEO、Elementor 和结果存储补充独立业务测试。
