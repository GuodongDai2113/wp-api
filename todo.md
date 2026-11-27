# 新项目结构规划

## 结构结论

新版采用“基础设施 + WordPress 协议适配 + 业务功能纵向切片 + MCP 装配”的结构：

- `core/` 只保留不依赖 WordPress 业务的 HTTP 传输、通用错误和工具函数。
- `wordpress/rest/` 承担 WordPress REST 请求、响应、批量接口和端点解析，不再使用含义过宽的 `communication/`。
- `features/` 将某项业务的服务、Schema、端点和 MCP 工具放在同一目录，避免在 `services/`、`schemas/`、`tools/` 之间来回跳转。
- `mcp/` 只保留跨业务的 MCP 注册、路由、分组、公共 Schema 和结果呈现。
- 公开 MCP 工具名暂时保持不变，确保兼容现有调用方；内部目录和文件名按真实职责调整。

```text
src/
├── index.ts
├── server.ts                         # 仅负责服务装配
│
├── config/                           # 运行配置与稳定常量
│   ├── index.ts
│   ├── constants.ts
│   └── environment.ts
│
├── core/                             # 与 WordPress 业务无关的基础设施
│   ├── index.ts
│   ├── transport/
│   │   ├── index.ts
│   │   ├── contracts.ts
│   │   ├── http.ts
│   │   ├── authentication.ts
│   │   ├── timeout.ts
│   │   └── retry.ts
│   ├── errors/
│   │   ├── index.ts
│   │   ├── base-error.ts
│   │   ├── network-error.ts
│   │   ├── http-error.ts
│   │   └── timeout-error.ts
│   └── utils/
│       ├── index.ts
│       ├── headers.ts
│       ├── query.ts
│       └── logger.ts
│
├── wordpress/                        # WordPress 协议适配层
│   ├── index.ts
│   └── rest/
│       ├── index.ts
│       ├── client.ts                 # WordPressRestClient
│       ├── request-builder.ts
│       ├── dispatcher.ts
│       ├── response-parser.ts
│       ├── body-serializer.ts
│       ├── batch.ts                  # WordPress batch/v1
│       ├── endpoint.ts
│       ├── url.ts
│       ├── wordpress-error.ts
│       └── contracts/
│           ├── index.ts
│           ├── request.ts
│           ├── response.ts
│           ├── batch.ts
│           └── endpoint.ts
│
├── features/                         # 按业务能力纵向组织
│   ├── index.ts
│   ├── connections/                  # 已保存站点连接，不与 REST client 混称
│   │   ├── index.ts
│   │   ├── registry.ts
│   │   ├── service.ts
│   │   ├── schema.ts
│   │   └── tools/{index,query}.ts
│   ├── rest-api/                     # REST 路由和 Schema 元数据发现
│   │   ├── index.ts
│   │   ├── service.ts
│   │   ├── endpoints.ts
│   │   ├── schema.ts
│   │   ├── cache/{index,metadata-cache}.ts
│   │   └── tools/{index,inspect}.ts
│   ├── structure-catalog/            # 本地维护的业务结构知识目录
│   │   ├── index.ts
│   │   ├── service.ts
│   │   ├── schema.ts
│   │   └── tools/{index,get}.ts
│   ├── resources/                    # 文章、页面、产品与分类的统一 CRUD
│   │   ├── index.ts
│   │   ├── service.ts
│   │   ├── endpoints.ts
│   │   ├── schema.ts
│   │   └── tools/{index,query,create,update,delete}.ts
│   ├── content/                      # Gutenberg、正文链接与文本替换
│   │   ├── index.ts
│   │   ├── service.ts
│   │   ├── gutenberg.ts
│   │   ├── links.ts
│   │   ├── text-replacement.ts
│   │   └── tools/{query-links,replace-links}.ts
│   ├── seo/                          # Jelly SEO / Rank Math 元数据
│   │   ├── index.ts
│   │   ├── service.ts
│   │   ├── endpoints.ts
│   │   ├── schema.ts
│   │   └── tools/{index,query,update}.ts
│   ├── menus/                        # 导航菜单与菜单项
│   ├── media/                        # 媒体、图片转换与 media_category
│   ├── elementor/                    # pull / inspect / edit / push 工作流
│   ├── packages/                     # 插件、主题及本地归档
│   ├── inquiries/                    # Jelly Inquiry 只读查询
│   └── results/                      # 大型结果存储与分页读取
│
├── mcp/                              # 跨业务 MCP 装配
│   ├── instructions.ts
│   ├── groups.ts
│   ├── router.ts
│   ├── tools.ts
│   ├── schemas.ts
│   ├── common-schema.ts
│   └── result-presenter.ts
│
└── tests/
    └── wordpress-rest/               # 与 wordpress/rest 路径对应
```

## 旧业务映射

| 旧项目实现 | 新位置 | 说明 |
| --- | --- | --- |
| `wordpress/client.ts` | `wordpress/rest/` | 拆分请求构建、传输、解析、批量请求与错误 |
| `mcp/client-registry.ts` | `features/connections/registry.ts` | 它是站点连接业务，不是静态配置 |
| `mcp/tools/api-route.ts` | `features/rest-api/` | 实际职责是 REST 元数据发现 |
| `mcp/tools/structures.ts` | `features/structure-catalog/` | 表示本地业务知识目录，避免与数据结构混淆 |
| `mcp/tools/link.ts` | `features/content/` | 正文链接读写不属于 SEO 元数据 |
| `mcp/tools/resources.ts` + `wordpress/resources.ts` | `features/resources/` | 继续统一文章型与分类型资源 |
| `mcp/tools/media.ts` + `wordpress/media/image.ts` | `features/media/` | 媒体分类是媒体子域 |
| `mcp/tools/elementor.ts` + `wordpress/elementor/document.ts` | `features/elementor/` | 保留完整文件工作流和文档模型 |
| `mcp/result-store.ts` + `mcp/result-lock.ts` | `features/results/storage/` | 只服务于 MCP 大型结果，不属于通用 core |

## 命名约定

1. 功能目录使用业务名：集合型业务使用复数，如 `resources`、`menus`、`packages`、`inquiries`。
2. 功能目录内部使用稳定角色名：`service.ts`、`endpoints.ts`、`schema.ts`，不重复 `resource.service.ts` 一类目录名。
3. 工具文件使用动作名；复合动作采用动词在前，如 `update-alt.ts`、`query-links.ts`。
4. `endpoints.ts` 表示一组远端路由；单数 `endpoint.ts` 仅用于协议层的端点模型。
5. `index.ts` 只做公共导出，不放业务实现。
6. 新增或修改函数、属性、类时必须写完整中文注释。

## 插件侧业务依据

- Jelly Catalog 通过原生 WordPress REST 暴露 `product`、`product_cat` 及其 meta，因此继续归入统一 `resources`，不单独复制一套产品 CRUD。
- Jelly SEO 通过 REST meta 暴露 SEO 字段，因此 `seo` 只负责元数据；正文链接操作归入 `content`。
- Jelly Editor 注册 `media_category`，因此媒体分类位于 `media/categories`。
- 询盘路由来自本机现有的 `jelly-inquiry` 插件；规划中的 `inquiries` 对应 `/inquiries` 与 `/inquiries/{id}` 只读接口。
- Elementor 仍采用完整 JSON 文档拉取、局部检查/编辑、带版本基线推送的工作流。

## 后续迁移顺序

1. 迁移 `connections` 与 `mcp` 装配，使新版服务能够启动。
2. 迁移 `resources`、`menus`、`seo` 和 `content`，覆盖最常用的站点读写。
3. 迁移 `media`、`elementor`、`packages` 与 `inquiries`。
4. 迁移 `rest-api`、`structure-catalog` 和 `results` 的辅助能力。
5. 新版行为测试通过后，再移除旧 `mcp/`、`wordpress/`、`shared/` 目录。
