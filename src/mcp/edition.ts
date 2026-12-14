/** 公开构建没有可加载的拓展或额外工具。 */
export const EXTENSION_NAMES = [] as const;
/** 保持基础工具名称的字面量类型。 */
export const extensionTools = [] as const;
/** 基础命令行不接受额外的文件大小参数。 */
export const documentLimitOption: string | undefined = undefined;
