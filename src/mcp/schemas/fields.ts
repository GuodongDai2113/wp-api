import { z } from "zod";
import { validateFields } from "../../features/support/fields.js";

/** 资源和媒体共用字段选择规则，确保工具输入和领域投影接受相同的路径。 */
export const fieldsSchema = z
  .array(z.string())
  .min(1)
  .refine((fields) => {
    try {
      validateFields({ fields });
      return true;
    } catch {
      return false;
    }
  }, "Use safe dot-separated field paths.")
  .optional()
  .describe("Get/list dot paths override detail, not exports.");
