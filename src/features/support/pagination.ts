/** 动态分页读取所需的最小分页结构。 */
export interface DynamicPage<T> {
  /** 当前页包含的记录。 */
  items: T[];
  /** 当前请求观察到的分页信息。 */
  pagination: {
    /** 当前请求观察到的总页数。 */
    totalPages: number;
  };
}

/** 动态分页遍历选项。 */
export interface DynamicPageIterationOptions<T> {
  /** 已经获取的第一页，避免重复请求。 */
  firstPage: DynamicPage<T>;
  /** 按页码读取后续页面。 */
  loadPage: (page: number) => Promise<DynamicPage<T>>;
  /** 按顺序消费每个非空页面。 */
  consumePage: (items: T[], page: number) => Promise<void>;
  /** 判断异常是否表示数据缩减后请求页码已经超出范围。 */
  isTerminalPageError?: (error: unknown) => boolean;
}

/** 按动态总页数顺序遍历集合，并安全处理遍历期间集合缩减。 */
export async function forEachDynamicPage<T>({
  firstPage,
  loadPage,
  consumePage,
  isTerminalPageError,
}: DynamicPageIterationOptions<T>): Promise<number> {
  let page = 1;
  let currentPage = firstPage;
  let pagesRead = 0;

  while (currentPage.items.length > 0) {
    await consumePage(currentPage.items, page);
    pagesRead = page;
    if (page >= currentPage.pagination.totalPages) {
      break;
    }
    page += 1;
    try {
      currentPage = await loadPage(page);
    } catch (error) {
      if (isTerminalPageError?.(error)) {
        break;
      }
      throw error;
    }
  }
  return pagesRead;
}
/** 提供动态分页遍历能力。 */
