import { createContentResponseShape, createContentDataShape, createTaxonomyResponseShape, createTaxonomyWriteShape, type SchemaDefinition } from "../../base/schema/service.js";

/** 返回本拓展维护的模式定义，由宿主统一注入基础模式查询。 */
export function createExtensionSchemas(): Record<string, SchemaDefinition> {
  const contentResponse = createContentResponseShape();
  const contentData = createContentDataShape();
  const taxonomyResponse = createTaxonomyResponseShape();
  return {
"elementor-library": {
      name: "elementor-library",
      title: "Elementor template library",
      description: "Elementor templates and Kits; element content is stored in meta._elementor_data.",
      remoteSchemaPath: "wp-json/wp/v2/elementor_library",
      mcpTools: ["wp_route_query", "wp_resource_query", "wp_resource_create", "wp_resource_update", "wp_resource_delete", "wp_elementor_pull", "wp_elementor_push", "wp_elementor_kit_query"],
      writeShape: {
        target: '{type:"post",resource:"elementor_library"}',
        id: "required positive integer for get/update/delete; omit for create",
        jsonFile: "batch create: [{data,id?}]; batch update: [{id,data}]; batch delete: [{id}]",
        /** 模板库只列出本机文章类型支持且资源工具可提交的通用字段。 */
        data: {
          /** WordPress 模板标题，不是模板 JSON 中的元素内容。 */
          title: "string; 模板标题",
          /** 模板的 WordPress 别名。 */
          slug: "string; WordPress slug",
          /** 草稿或发布状态仍受 WordPress 权限约束。 */
          status: "string; 通常为 draft 或 publish；发布并不自动配置显示条件",
          /** 模板预览特色图的附件 ID。 */
          featuredMedia: "non-negative integer; 特色图附件 ID，0 清空",
          /** 与内联 meta 互斥的本地文件，内容是 meta 对象而不是完整 Elementor 模板文件。 */
          metaFile: "string; 本地 JSON meta 对象文件，与 meta 互斥；不是 {title,type,version,page_settings,content} 模板文件",
          /** 本机 wp-rest 模块注册的核心字段；内部辅助字段见 notes，不承诺通用 REST 可写。 */
          meta: {
            /** Elementor 编辑器启用标记。 */
            _elementor_edit_mode: 'string enum "" | "builder"; 使用 Elementor 编辑时设为 builder',
            /** 模板类型枚举来自当前站点已注册的文档类。 */
            _elementor_template_type: "string; site-registered type or empty string, e.g. page, section, kit, header, footer, popup",
            /** REST 接口接收字符串，字符串内才是元素对象数组。 */
            _elementor_data: "string; element array JSON-encoded once, e.g. \"[]\"; elements contain id/elType/settings/elements and widgetType for widgets; not a template object",
            /** 文档级设置保留对象结构，与元素自身 settings 不同。 */
            _elementor_page_settings: "object; document settings, replaced as a whole; keys depend on site/document type; Kits contain global colors and typography",
            /** Pro 条件使用斜线分隔的字符串数组，实际 REST 注册仍需现场确认。 */
            _elementor_conditions: "string[]; Pro conditions, e.g. [\"include/general\"] or [\"exclude/singular/post/42\"]; [] clears, not site-wide; REST availability varies"
          }
        }
      },
      responseShape: {
        ...contentResponse,
        /** WordPress 类型与 Elementor 模板类型是不同字段。 */
        type: "elementor_library; 具体模板类型读取 meta._elementor_template_type",
        /** 核心 meta 仅在编辑上下文暴露；未请求编辑上下文不能推断字段不存在。 */
        meta: "object; core Elementor meta requires context=edit; list overview omits meta; detail=full does not change context"
      },
      example: {
        target: { type: "post", resource: "elementor_library" },
        data: {
          title: "Reusable section", status: "draft",
          meta: { _elementor_edit_mode: "builder", _elementor_template_type: "section", _elementor_data: "[]", _elementor_page_settings: {} }
        }
      },
      notes: [
        "REST availability and document types depend on site configuration. The inspected endpoint requires manage_options and document edit permission; HTML sanitization depends on unfiltered_html.",
        "categories is unsupported. content/excerpt do not carry the element tree. force=true permanently deletes; otherwise deletion uses trash.",
        "Generic resource writes do not validate elements, synchronize type taxonomies or refresh Elementor/Pro caches. Elementor push verifies writes and refreshes Elementor caches; Pro display-cache behavior is unverified.",
        "Omitted meta keys remain unchanged; page_settings and conditions replace whole values. Media, template and global-style references are site-specific.",
        "Popup trigger/timing and theme subtype/location meta are not guaranteed REST-writable. Version and cache fields are Elementor-managed.",
        "Changing a kit does not activate it."
      ]
    },
"elementor-page": {
      name: "elementor-page",
      title: "Elementor content",
      description: "Transfer Elementor pages and library templates through local JSON files.",
      remoteSchemaPath: "wp-json/wp/v2/pages or wp-json/wp/v2/elementor_library",
      mcpTools: ["wp_elementor_create", "wp_elementor_kit_query", "wp_elementor_pull", "wp_elementor_push"],
      writeShape: {
        /** 创建空的已启用 Elementor 的页面或库文档，库文档必须指定用途。 */
        create: "title, optional postType, templateType (required for library), status (default draft), conditions",
        /** 导出参数。 */
        pull: "postId, optional postType, format:template|data, filename",
        /** 上传时必须明确指定站点目标。 */
        push: "file, postId, optional postType, templateType, conditions; JSON type is not used to configure the target"
      },
      responseShape: {
        /** 已创建文档及其初始化验证状态，失败时保留已知 ID。 */
        create: "post_id, post_type, template_type, created, ready, stage, log_file",
        /** 活动 Kit 的完整设置。 */
        kitQuery: "kit_id and settings",
        /** 导出文件摘要。 */
        pull: "pulled, file, bytes, sha256, format, template_type, conditions, log_file and target details",
        /** 已验证保存结果及输入文件摘要。 */
        push: "pushed, file, bytes, sha256, match, cache_refreshed, stage, recovery, log_file"
      },
      example: {
        /** 导出完整模板。 */
        pull: { postId: 20, format: "template", filename: "page-20.json" },
        /** 上传模板或元素数组。 */
        push: { postId: 20, file: "page-20.json" }
      },
      notes: [
        "Template: {title,type,version:0.4,page_settings,content}; version is the string 0.4. Data: decoded element array.",
        "JSON files reside directly in .agents/elementor-page when .agents exists, otherwise elementor-page, under WP_API_PROJECT_DIR. Receipts reside in elementor-log. Pull never overwrites files.",
        "Push requires an Elementor-enabled target and REST-exposed meta. It replaces content without a revision precondition; templates also replace title/page settings. Input files remain unchanged.",
        "templateType and conditions control the target independently of JSON type. Empty conditions clear them; omission preserves them. Pro display-cache behavior is unverified.",
        "Push verifies writes and refreshes caches after changes; unchanged data skips both. stage/recovery describe partial or unknown outcomes. Pull preserves unknown types; push accepts classic/e-* Atomic shapes without widget-registry validation.",
        "Default file limit: 10 MiB (WP_API_MAX_ELEMENTOR_DATA_BYTES)."
      ]
    }
  };
}
