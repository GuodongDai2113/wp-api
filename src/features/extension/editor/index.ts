import { registerSchemaHook } from "../../base/schema/service.js";

/** 本地结构说明的注入范围；实际可用字段始终以目标站点 OPTIONS 为准。 */
export interface EditorSchemaOptions {
  /** 需要展示 Custom Code 字段的本地模式名称，默认对应插件默认对象类型。 */
  schemas?: readonly string[];
  /** 已知站点关闭 JavaScript 时设为 false，省略时标记为条件可用。 */
  javascriptEnabled?: boolean;
}

/** 创建新版 Jelly Editor Custom Code 字段说明。 */
export function createEditorMeta(javascriptEnabled = true): Record<string, string> {
  return {
    /** 开关为字符串枚举，默认关闭。 */
    custom_code_enabled: 'string enum "0" or "1"; default "0"',
    /** HTML 支持安全文章标签与静态 SVG，禁止外部 SVG 引用。 */
    custom_code_html: "string; default empty; max 524288 UTF-8 bytes by default; safe post HTML and static SVG; SVG references restricted to local #id; empty string clears",
    /** CSS 不包含 style 标签，服务端会规范换行。 */
    custom_code_css: "string; default empty; max 262144 UTF-8 bytes by default; CSS without style tags; empty string clears",
    ...(javascriptEnabled ? {
      /** JavaScript 只有在站点开启对应功能时才注册到 REST。 */
      custom_code_js: "string; conditional on custom_code_settings.custom_code_js_enabled; max 262144 UTF-8 bytes by default; JavaScript without script tags; empty string clears"
    } : {})
  };
}

/** 通过 Hook 注入代码字段和设置说明，不在 base 中定义插件规则。 */
export function registerEditorSchema(options: EditorSchemaOptions = {}): void {
  const names = new Set(options.schemas ?? ["post", "page", "product", "product-category"]);
  const fields = createEditorMeta(options.javascriptEnabled !== false);
  registerSchemaHook("jelly-editor:custom-code", definition => {
    if (definition.name === "settings") {
      definition.writeShape.custom_code_settings = {
        /** 实际提交位置，仍使用基础设置工具。 */
        input: "data.custom_code_settings; inspect wp/v2/settings OPTIONS before writing",
        /** 对象类型使用 WordPress 注册名称，而非 MCP 别名。 */
        post_types: "string[]; defaults to existing post, page, product; selected site configuration controls registration",
        /** 分类默认只包含已存在的产品分类，可通过设置选用其他分类。 */
        taxonomies: "string[]; defaults to existing product_cat; selected site configuration controls registration",
        /** 只控制后台面板，不影响 REST 或前台。 */
        custom_code_meta_box_enabled: "switch 0/1; default 1; hiding the meta box does not disable REST",
        /** 关闭后不注册 JavaScript Meta。 */
        custom_code_js_enabled: "switch 0/1; default 1; disabling removes JavaScript REST read/write and frontend loading",
        /** 全局 CSS 渲染开关。 */
        custom_code_global_css_enabled: "switch 0/1; default 0",
        /** 全局样式代码。 */
        custom_code_global_css: "string; max 262144 bytes; CSS without style tags",
        /** 全局 JavaScript 渲染开关。 */
        custom_code_global_js_enabled: "switch 0/1; default 0",
        /** 全局脚本代码。 */
        custom_code_global_js: "string; max 262144 bytes; JavaScript without script tags"
      };
      definition.notes.push("Jelly Editor custom_code_settings is exposed through native settings with jelly-core. Global code changes require manage_options and unfiltered_html. Read current settings before updating nested values.");
    }
    if (!names.has(definition.name)) return definition;
    const data = definition.writeShape.data;
    if (!data || typeof data !== "object" || Array.isArray(data)) return definition;
    const body = data as Record<string, unknown>;
    const meta = body.meta && typeof body.meta === "object" && !Array.isArray(body.meta) ? body.meta : {};
    body.meta = { ...meta, ...fields };
    const responseMeta = definition.responseShape.meta;
    definition.responseShape.meta = {
      ...(responseMeta && typeof responseMeta === "object" && !Array.isArray(responseMeta) ? responseMeta : {}),
      /** 保留原有元数据说明，其他插件字段不因注入而被限制。 */
      "[registered field]": typeof responseMeta === "string" ? responseMeta : "Other registered REST meta fields",
      ...fields
    };
    definition.notes.push("Jelly Editor Custom Code fields are available only for site-enabled post types/taxonomies. Verify live OPTIONS and custom_code_settings; local schema injection does not enable remote fields. Writing any Custom Code meta requires edit_post/edit_term (or creation capability), unfiltered_html, and manage_options by default; custom_code_capability may change the additional capability.");
    definition.notes.push("Code size limits are UTF-8 bytes and may be changed by custom_code_max_bytes. Oversized meta may sanitize to an empty string; verify limits before writing and read back saved values. JavaScript is absent from REST when disabled. CSS/JS assets synchronize via plugin hooks; a REST write is not proof that asset generation succeeded.");
    return definition;
  });
}
