import "./styles.css";

/** 配置页面可安全展示的单个 WordPress 连接。 */
interface ConfigClient {
  /** 连接名称。 */
  name: string;
  /** WordPress 站点根地址。 */
  siteUrl: string;
  /** WordPress 用户名。 */
  username: string;
  /** 是否已保存应用密码。 */
  passwordSet: boolean;
  /** 是否已保存自定义 Core Password。 */
  corePasswordSet: boolean;
}

/** 配置服务返回的连接列表响应。 */
interface ClientListResponse {
  /** 已保存的连接列表。 */
  clients: ConfigClient[];
}

/** 配置服务失败响应的安全结构。 */
interface ErrorResponse {
  /** 可展示给用户的错误消息。 */
  error?: string;
}

/** 保存连接时提交给配置服务的字段。 */
interface ClientPayload {
  /** 当前连接名称。 */
  name: string;
  /** WordPress 站点根地址。 */
  siteUrl: string;
  /** WordPress 用户名。 */
  username: string;
  /** 新应用密码，编辑时允许为空。 */
  appPassword: string;
  /** 新 Core Password，编辑时允许为空。 */
  corePassword: string;
  /** 编辑前的连接名称。 */
  originalName?: string;
}

/** 从 URL fragment 中读取一次性配置令牌。 */
const token = location.hash.startsWith("#token=")
  ? decodeURIComponent(location.hash.slice("#token=".length))
  : "";
history.replaceState(null, "", location.pathname);

/** 当前通知自动隐藏计时器。 */
let noticeTimer: number | undefined;

/** 按元素 ID 返回指定类型的页面节点，缺失时立即终止初始化。 */
function element<T extends HTMLElement>(id: string): T {
  const target = document.getElementById(id);
  if (!target) throw new Error(`页面缺少必要节点：${id}`);
  return target as T;
}

/** 把未知异常转换为适合通知区域展示的消息。 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "操作失败。";
}

/** 在页面顶部显示成功或错误通知，并在延迟后自动隐藏。 */
function notice(message: string, isError = false): void {
  const target = element<HTMLDivElement>("notice");
  target.textContent = message;
  target.className = `alert fixed left-1/2 top-20 z-50 w-auto max-w-[calc(100%-2rem)] -translate-x-1/2 shadow-lg ${isError ? "alert-error" : "alert-success"}`;
  if (noticeTimer !== undefined) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => target.classList.add("hidden"), 4_500);
}

/** 携带一次性令牌调用同源配置 API，并统一解析安全错误。 */
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers });
  const data = await response.json().catch(() => ({ error: "服务返回了无效响应。" })) as T & ErrorResponse;
  if (!response.ok) throw new Error(data.error || "操作失败。");
  return data;
}

/** 读取表单并生成保存或连接测试使用的请求对象。 */
function readClientPayload(): ClientPayload {
  const originalName = element<HTMLInputElement>("original").value;
  return {
    name: element<HTMLInputElement>("name").value,
    siteUrl: element<HTMLInputElement>("siteUrl").value,
    username: element<HTMLInputElement>("username").value,
    appPassword: element<HTMLInputElement>("password").value,
    corePassword: element<HTMLInputElement>("corePassword").value,
    ...(originalName ? { originalName } : {})
  };
}

/** 清空连接表单并恢复新增连接状态。 */
function resetForm(): void {
  element<HTMLFormElement>("form").reset();
  element<HTMLInputElement>("original").value = "";
  element("form-title").textContent = "添加连接";
  element("password-help").textContent = "新增时必填";
  element("core-password-help").textContent = "留空使用默认密码";
  element("password-optional").classList.add("hidden");
  element("core-password-optional").classList.add("hidden");
  element("cancel-row").classList.add("hidden");
}

/** 把安全的连接资料填入编辑表单，两个密码字段始终保持为空。 */
function editClient(client: ConfigClient): void {
  element<HTMLInputElement>("original").value = client.name;
  element<HTMLInputElement>("name").value = client.name;
  element<HTMLInputElement>("siteUrl").value = client.siteUrl;
  element<HTMLInputElement>("username").value = client.username;
  element<HTMLInputElement>("password").value = "";
  element<HTMLInputElement>("corePassword").value = "";
  element("form-title").textContent = "编辑连接";
  element("password-help").textContent = "留空保留原密码";
  element("core-password-help").textContent = "留空保留原密码";
  element("password-optional").classList.remove("hidden");
  element("core-password-optional").classList.remove("hidden");
  element("cancel-row").classList.remove("hidden");
  element("form-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  element<HTMLInputElement>("name").focus();
}

/** 创建统一样式的连接操作按钮并集中处理异步错误。 */
function actionButton(label: string, className: string, handler: () => void | Promise<void>): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `btn btn-sm ${className}`;
  button.textContent = label;
  button.addEventListener("click", () => {
    Promise.resolve(handler()).catch((error: unknown) => notice(errorMessage(error), true));
  });
  return button;
}

/** 创建没有连接时展示的表格空状态行。 */
function createEmptyState(): HTMLTableRowElement {
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 5;
  cell.className = "h-48 text-center text-sm text-base-content/45";
  cell.textContent = "暂无连接";
  row.append(cell);
  return row;
}

/** 创建单个已保存连接的表格行。 */
function createClientRow(client: ConfigClient): HTMLTableRowElement {
  const row = document.createElement("tr");
  const nameCell = document.createElement("td");
  const nameWrap = document.createElement("div");
  nameWrap.className = "flex min-w-36 items-center gap-3";
  const avatar = document.createElement("div");
  avatar.className = "grid size-9 shrink-0 place-items-center rounded-box bg-primary/10 text-xs font-bold uppercase text-primary";
  avatar.textContent = client.name.slice(0, 2) || "WP";
  const name = document.createElement("span");
  name.className = "max-w-40 truncate font-semibold";
  name.textContent = client.name;
  name.title = client.name;
  nameWrap.append(avatar, name);
  nameCell.append(nameWrap);

  const siteCell = document.createElement("td");
  siteCell.className = "max-w-64 truncate text-sm text-base-content/70";
  siteCell.textContent = client.siteUrl;
  siteCell.title = client.siteUrl;
  const userCell = document.createElement("td");
  userCell.className = "max-w-44 truncate text-sm";
  userCell.textContent = client.username;
  userCell.title = client.username;

  const credentialCell = document.createElement("td");
  const credentialWrap = document.createElement("div");
  credentialWrap.className = "flex min-w-36 flex-wrap gap-1";
  const appBadge = document.createElement("span");
  appBadge.className = `badge badge-sm ${client.passwordSet ? "badge-success badge-soft" : "badge-error badge-soft"}`;
  appBadge.textContent = client.passwordSet ? "App 已设置" : "App 缺失";
  const coreBadge = document.createElement("span");
  coreBadge.className = `badge badge-sm ${client.corePasswordSet ? "badge-info badge-soft" : "badge-ghost"}`;
  coreBadge.textContent = client.corePasswordSet ? "Core 已设置" : "Core 默认";
  credentialWrap.append(appBadge, coreBadge);
  credentialCell.append(credentialWrap);

  const actionCell = document.createElement("td");
  actionCell.className = "text-right";
  const actions = document.createElement("div");
  actions.className = "flex min-w-max justify-end gap-1";
  actions.append(
    actionButton("编辑", "btn-ghost", () => editClient(client)),
    actionButton("测试", "btn-ghost text-primary", async () => {
      await api(`/api/clients/${encodeURIComponent(client.name)}/test`, { method: "POST" });
      notice("连接测试成功。");
    }),
    actionButton("删除", "btn-ghost text-error", async () => {
      if (!window.confirm(`确定删除连接 “${client.name}” 吗？`)) return;
      await api(`/api/clients/${encodeURIComponent(client.name)}`, { method: "DELETE" });
      notice("连接已删除。");
      resetForm();
      await loadClients();
    })
  );
  actionCell.append(actions);
  row.append(nameCell, siteCell, userCell, credentialCell, actionCell);
  return row;
}

/** 加载连接列表并刷新概览数字和管理卡片。 */
async function loadClients(): Promise<void> {
  const data = await api<ClientListResponse>("/api/clients");
  element("client-count").textContent = String(data.clients.length);
  const root = element<HTMLTableSectionElement>("clients");
  root.replaceChildren(...(data.clients.length > 0 ? data.clients.map(createClientRow) : [createEmptyState()]));
}

/** 绑定配置页面全部交互事件并加载初始数据。 */
function initialize(): void {
  element<HTMLFormElement>("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const payload = readClientPayload();
      await api("/api/clients", {
        method: payload.originalName ? "PUT" : "POST",
        body: JSON.stringify(payload)
      });
      notice("连接已安全保存。");
      resetForm();
      await loadClients();
    } catch (error) {
      notice(errorMessage(error), true);
    }
  });
  element<HTMLButtonElement>("test").addEventListener("click", async () => {
    try {
      await api("/api/test", { method: "POST", body: JSON.stringify(readClientPayload()) });
      notice("连接测试成功。");
    } catch (error) {
      notice(errorMessage(error), true);
    }
  });
  element<HTMLButtonElement>("cancel").addEventListener("click", resetForm);
  if (!token) notice("配置令牌缺失，请从 wp-api-config 命令重新打开页面。", true);
  else void loadClients().catch((error: unknown) => notice(errorMessage(error), true));
}

initialize();
