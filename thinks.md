1. 每次在操作某个类型实体的时候，需要先学习这个实体是什么样的。例如产品、页面、文章等包含了那些字段和元数据
2. 批量更新则由agent传入一个json文件来完成。
3. 需要减少 agent 自己去思考实现路径的可能性，agent主要的任务是处理数据、生成内容，再使用 mcp 与 站点交互。
4. elementor部分，则采取全量拉取，全量更新的方式，elementor的页面本质是一个json，agent从站点来去json，然后编辑json，最后上传

常见工作：更新文章、上传文章、设定 SEO 字段、修改elementor页面内容、更新产品详情、上传产品、修改更新菜单。

本 MCP 的最终目标是让 agent 理解并可以读写站点。


## Resource

wp_resource_query
查询资源，支持列表、单条查询、数量统计。

wp_resource_create
支持单条和批量创建。

wp_resource_update
支持单条和批量更新。

wp_resource_delete
支持单条和批量删除。


## SEO

wp_seo_query
查询 seo 设置，支持列表、单条查询。

wp_seo_update
支持单条和批量更新。

wp_seo_link_query
支持查询资源正文中的链接。

wp_seo_link_replace
支持替换正文中的链接，常用于 404 链接的改造。


## Menus

传入item则为编辑子项。

wp_menu_query
查询资源，支持列表、单条查询。

wp_menu_create
支持单条和批量创建。

wp_menu_update
支持单条和批量更新。

wp_menu_delete
支持单条和批量删除。
