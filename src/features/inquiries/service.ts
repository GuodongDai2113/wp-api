import type { WordPressClient } from "../../core/index.js";
import { projectResource, resolveProjection } from "../../mcp/support/projection.js";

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

/** 分页读取 Inquiry 非垃圾询价记录。 */
export async function listInquiries(
  client: WordPressClient,
  input: InquiryListInput
): Promise<unknown> {
  const fields = resolveProjection({ detail: input.detail }, ["id", "is_read", "tags", "country", "page_title", "page_url", "created_at"], "full");
  const result = await client.request<unknown>({
    method: "GET",
    path: "jelly-inquiry/v1/inquiries",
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
  const result = await client.request<unknown>({
    method: "GET",
    path: `jelly-inquiry/v1/inquiries/${input.id}`
  });
  return result.data;
}
