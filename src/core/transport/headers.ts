/** 将 Headers 转换为不可变的普通对象，便于上层记录与检查。 */
export function headersToRecord(
  headers: Headers,
): Readonly<Record<string, string>> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key] = value;
  });
  return Object.freeze(result);
}

/** 合并多个请求头集合，并以后出现的集合覆盖同名请求头。 */
export function mergeHeaders(
  ...sources: Array<Readonly<Record<string, string>> | undefined>
): Readonly<Record<string, string>> {
  const headers = new Headers();
  for (const source of sources) {
    if (!source) continue;
    for (const [name, value] of Object.entries(source))
      headers.set(name, value);
  }
  return headersToRecord(headers);
}

/** 判断请求头集合中是否已经存在指定名称的请求头。 */
export function hasHeader(
  headers: Readonly<Record<string, string>>,
  name: string,
): boolean {
  const expected = name.toLowerCase();
  return Object.keys(headers).some((key) => key.toLowerCase() === expected);
}
