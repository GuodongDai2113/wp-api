import type { WordPressClient } from "../../wordpress/client.js";
import { projectResource, resolveProjection } from "../shared/projection.js";

/** Inquiry 询价列表工具的输入参数。 */
export interface InquiryListInput {
  /** 默认 full 保持兼容；summary 省略提交正文，批量分析正文时使用 full。 */
  detail?: "summary" | "full";
  /** 模糊搜索提交内容、页面标题或国家。 */
  search?: string;
  /** 从 1 开始的页码。 */
  page?: number;
  /** 每页记录数。 */
  perPage?: number;
  /** 起始日期，格式为 YYYY-MM-DD。 */
  startDate?: string;
  /** 结束日期，格式为 YYYY-MM-DD。 */
  endDate?: string;
  /** 排序字段。 */
  orderBy?: "id" | "created_at" | "page_title" | "country";
  /** 排序方向。 */
  order?: "ASC" | "DESC";
}

/** Inquiry 单条询价工具的输入参数。 */
export interface InquiryGetInput {
  /** 询价记录 ID。 */
  id: number;
}

/** Inquiry SMTP 更新对象。 */
export interface InquirySmtpInput {
  /** SMTP 主机名。 */
  host?: string;
  /** SMTP 端口。 */
  port?: number;
  /** SMTP 加密方式。 */
  encryption?: "none" | "ssl" | "tls";
  /** SMTP 登录用户名。 */
  username?: string;
  /** 新 SMTP 密码；省略或留空时保留旧密码。 */
  password?: string;
  /** 是否明确清除已保存的 SMTP 密码。 */
  clearPassword?: boolean;
  /** 发件邮箱。 */
  fromEmail?: string;
  /** 发件人名称。 */
  fromName?: string;
}

/** Inquiry 设置更新工具的输入参数。 */
export interface InquirySettingsUpdateInput {
  /** 默认 full 返回脱敏设置；summary 只返回所修改字段的上游实际值。 */
  detail?: "summary" | "full";
  /** 接收询价通知的邮箱。 */
  recipientEmail?: string;
  /** 是否发送询价通知邮件。 */
  emailEnabled?: boolean;
  /** 是否启用前端弹窗。 */
  popupEnabled?: boolean;
  /** IPInfo 服务令牌。 */
  ipinfoToken?: string;
  /** 提交成功后的跳转路径；空字符串表示禁用跳转。 */
  redirectSlug?: string;
  /** 是否启用自定义 SMTP。 */
  smtpEnabled?: boolean;
  /** 要更新的 SMTP 字段。 */
  smtp?: InquirySmtpInput;
}

/** 读取 Inquiry 邮件和 SMTP 设置，密码仅返回是否已设置。 */
export async function getInquirySettings(client: WordPressClient): Promise<unknown> {
  const result = await client.requestApiPath("jelly-form/v1/settings");
  return sanitizeInquirySettings(result.data);
}

/** 更新 Inquiry 邮件和 SMTP 设置，并返回更新后的脱敏设置。 */
export async function updateInquirySettings(
  client: WordPressClient,
  input: InquirySettingsUpdateInput
): Promise<unknown> {
  resolveProjection({ detail: input.detail }, [], "full");
  const smtp = input.smtp === undefined ? undefined : {
    host: input.smtp.host,
    port: input.smtp.port,
    encryption: input.smtp.encryption,
    username: input.smtp.username,
    password: input.smtp.password,
    clear_password: input.smtp.clearPassword,
    from_email: input.smtp.fromEmail,
    from_name: input.smtp.fromName
  };
  const body = Object.fromEntries(Object.entries({
    recipient_email: input.recipientEmail,
    email_enabled: input.emailEnabled,
    popup_enabled: input.popupEnabled,
    ipinfo_token: input.ipinfoToken,
    redirect_slug: input.redirectSlug,
    smtp_enabled: input.smtpEnabled,
    smtp: smtp === undefined ? undefined : Object.fromEntries(Object.entries(smtp).filter(([, value]) => value !== undefined))
  }).filter(([, value]) => value !== undefined));

  const result = await client.requestApiPath("jelly-form/v1/settings", { method: "POST", body });
  const data = sanitizeInquirySettings(result.data);
  if (input.detail !== "summary" || typeof data !== "object" || data === null) return data;
  const fields = Object.keys(body).filter((key) => key !== "ipinfo_token" && key !== "smtp");
  if (input.ipinfoToken !== undefined) fields.push("ipinfo_token_set");
  if (smtp !== undefined) fields.push(...Object.keys(smtp).filter((key) => smtp[key as keyof typeof smtp] !== undefined)
    .map((key) => `smtp.${key === "password" || key === "clear_password" ? "password_set" : key}`));
  return projectResource(data as Record<string, unknown>, fields);
}

/** 从上游设置移除秘密值；token 仅转换为设置标记，绝不回显输入中的秘密。 */
function sanitizeInquirySettings(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Invalid inquiry settings response.");
  const data = { ...value } as Record<string, unknown>;
  if (Object.hasOwn(data, "ipinfo_token")) {
    data.ipinfo_token_set = typeof data.ipinfo_token === "string" && data.ipinfo_token.length > 0;
    delete data.ipinfo_token;
  }
  if (typeof data.smtp === "object" && data.smtp !== null && !Array.isArray(data.smtp)) {
    const smtp = { ...data.smtp } as Record<string, unknown>;
    delete smtp.password;
    data.smtp = smtp;
  }
  return data;
}

/** 分页读取 Inquiry 非垃圾询价记录。 */
export async function listInquiries(
  client: WordPressClient,
  input: InquiryListInput
): Promise<unknown> {
  const fields = resolveProjection({ detail: input.detail }, ["id", "is_read", "tags", "country", "page_title", "page_url", "created_at"], "full");
  const result = await client.requestApiPath("jelly-form/v1/inquiries", {
    query: {
      search: input.search,
      page: input.page,
      per_page: input.perPage,
      start_date: input.startDate,
      end_date: input.endDate,
      orderby: input.orderBy,
      order: input.order
    }
  });
  if (!fields) return result.data;
  const data = result.data as Record<string, unknown>;
  if (!data || !Array.isArray(data.data)) throw new Error("Invalid inquiry list response.");
  return { ...data, data: data.data.map((item) => projectResource(item, fields)) };
}

/** 按 ID 读取一条 Inquiry 非垃圾询价记录。 */
export async function getInquiry(
  client: WordPressClient,
  input: InquiryGetInput
): Promise<unknown> {
  const result = await client.requestApiPath(`jelly-form/v1/inquiries/${input.id}`);
  return result.data;
}
