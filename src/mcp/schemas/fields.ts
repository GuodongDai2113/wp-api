import { z } from "zod";
import { resolveProjection } from "../../features/support/projection.js";

/** 资源和媒体共用字段选择规则，确保工具输入和领域投影接受相同的路径。 */
export const fieldsSchema = z
  .array(z.string())
  .min(1)
  .refine((fields) => {
    try {
      resolveProjection({ fields }, [], "full");
      return true;
    } catch {
      return false;
    }
  }, "Use safe dot-separated field paths.")
  .optional()
  .describe(
    "Exact entity fields for get/list, e.g. id, title, meta.custom_field. Overrides detail; does not filter exports.",
  );
