import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  CircleAlert,
  CircleCheck,
  FlaskConical,
  KeyRound,
  LoaderCircle,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { Alert, AlertDescription } from "./components/ui/alert.js";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./components/ui/alert-dialog.js";
import { Badge } from "./components/ui/badge.js";
import { Button } from "./components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card.js";
import { Input } from "./components/ui/input.js";
import { Label } from "./components/ui/label.js";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.js";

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
  /** 编辑前的连接名称。 */
  originalName?: string;
}

/** 表单内部维护的字段值。 */
interface ClientFormState extends ClientPayload {
  /** 编辑前的连接名称，新增时为空字符串。 */
  originalName: string;
}

/** 页面通知的展示内容。 */
interface NoticeState {
  /** 通知正文。 */
  message: string;
  /** 通知是否表示错误。 */
  isError: boolean;
}

/** 表单字段组件的属性。 */
interface FormFieldProps {
  /** 字段标题。 */
  label: string;
  /** 字段说明。 */
  description?: string;
  /** 编辑时是否展示可选标记。 */
  optional?: boolean;
  /** 输入框名称。 */
  name: keyof ClientFormState;
  /** 输入框当前值。 */
  value: string;
  /** 输入框类型。 */
  type?: "text" | "url" | "password";
  /** 输入框占位内容。 */
  placeholder?: string;
  /** 浏览器自动填充策略。 */
  autoComplete?: string;
  /** 输入是否必填。 */
  required?: boolean;
  /** 输入允许的最大长度。 */
  maxLength?: number;
  /** 字段变化回调。 */
  onChange: (name: keyof ClientFormState, value: string) => void;
}

/** 带图标卡片标题区域的属性。 */
interface SectionHeaderProps {
  /** 标题左侧展示的图标。 */
  icon: ReactNode;
  /** 卡片标题。 */
  title: string;
  /** 卡片用途说明。 */
  description: string;
}

/** 空白连接表单。 */
const EMPTY_FORM: ClientFormState = { name: "", siteUrl: "", username: "", appPassword: "", originalName: "" };

/** 从 URL fragment 读取一次性配置令牌，并立即从地址栏移除。 */
function takeToken(): string {
  const value = location.hash.startsWith("#token=") ? decodeURIComponent(location.hash.slice("#token=".length)) : "";
  history.replaceState(null, "", `${location.pathname}${location.search}`);
  return value;
}

/** 当前页面使用的一次性配置令牌。 */
const token = takeToken();

/** 把未知异常转换为适合通知区域展示的消息。 */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The operation failed.";
}

/** 携带一次性令牌调用同源配置 API，并统一解析安全错误。 */
async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set("Authorization", `Bearer ${token}`);
  if (options.body !== undefined) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers });
  const data = (await response.json().catch(() => ({ error: "The server returned an invalid response." }))) as T &
    ErrorResponse;
  if (!response.ok) throw new Error(data.error || "The operation failed.");
  return data;
}

/** 渲染由 shadcn/ui Label、Input 和 Badge 组成的表单字段。 */
function FormField({
  label,
  description,
  optional,
  name,
  value,
  type = "text",
  placeholder,
  autoComplete,
  required,
  maxLength,
  onChange,
}: FormFieldProps) {
  const inputId = `field-${name}`;
  return (
    <div className="grid gap-2">
      <Label htmlFor={inputId} className="justify-between">
        {label}
        {optional && <Badge variant="secondary">Optional</Badge>}
      </Label>
      <Input
        id={inputId}
        name={name}
        value={value}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        maxLength={maxLength}
        onChange={(event) => onChange(name, event.target.value)}
      />
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}

/** 渲染带图标的 shadcn/ui 卡片标题区域。 */
function SectionHeader({ icon, title, description }: SectionHeaderProps) {
  return (
    <CardHeader className="grid-cols-[2.25rem_1fr] grid-rows-2 gap-x-3 border-b py-4">
      <div className="row-span-2 grid size-9 place-items-center rounded-lg bg-primary/10 text-primary">{icon}</div>
      <CardTitle className="text-sm">{title}</CardTitle>
      <CardDescription className="text-xs">{description}</CardDescription>
    </CardHeader>
  );
}

/** 渲染完整的 WordPress 连接配置页面。 */
export function App() {
  const [clients, setClients] = useState<ConfigClient[]>([]);
  const [form, setForm] = useState<ClientFormState>(EMPTY_FORM);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [loading, setLoading] = useState(Boolean(token));
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const formPanelRef = useRef<HTMLElement>(null);

  /** 显示通知，并在延迟后自动关闭。 */
  const showNotice = useCallback((message: string, isError = false): void => setNotice({ message, isError }), []);

  /** 从服务端刷新连接列表。 */
  const loadClients = useCallback(async (): Promise<void> => {
    setLoading(true);
    try {
      const data = await api<ClientListResponse>("/api/clients");
      setClients(data.clients);
    } finally {
      setLoading(false);
    }
  }, []);

  /** 初次打开页面时校验令牌并加载连接。 */
  useEffect(() => {
    if (!token) return;
    void loadClients().catch((error: unknown) => showNotice(errorMessage(error), true));
  }, [loadClients, showNotice]);

  /** 通知出现后创建自动隐藏计时器。 */
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 4_500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  /** 更新指定表单字段。 */
  function updateField(name: keyof ClientFormState, value: string): void {
    setForm((current) => ({ ...current, [name]: value }));
  }

  /** 清空连接表单并恢复新增状态。 */
  function resetForm(): void {
    setForm(EMPTY_FORM);
  }

  /** 把安全连接资料写入编辑表单，密码字段保持为空。 */
  function editClient(client: ConfigClient): void {
    setForm({
      name: client.name,
      siteUrl: client.siteUrl,
      username: client.username,
      appPassword: "",
      originalName: client.name,
    });
    formPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /** 生成 API 接受的连接请求对象。 */
  function createPayload(): ClientPayload {
    const { originalName, ...fields } = form;
    return originalName ? { ...fields, originalName } : fields;
  }

  /** 保存新增或正在编辑的连接。 */
  async function saveClient(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPendingAction("save");
    try {
      const payload = createPayload();
      await api("/api/clients", { method: payload.originalName ? "PUT" : "POST", body: JSON.stringify(payload) });
      showNotice("Connection saved.");
      resetForm();
      await loadClients();
    } catch (error) {
      showNotice(errorMessage(error), true);
    } finally {
      setPendingAction(null);
    }
  }

  /** 测试当前表单中的连接资料。 */
  async function testFormConnection(): Promise<void> {
    setPendingAction("test-form");
    try {
      await api("/api/test", { method: "POST", body: JSON.stringify(createPayload()) });
      showNotice("Connection test passed.");
    } catch (error) {
      showNotice(errorMessage(error), true);
    } finally {
      setPendingAction(null);
    }
  }

  /** 测试指定的已保存连接。 */
  async function testSavedClient(client: ConfigClient): Promise<void> {
    setPendingAction(`test-${client.name}`);
    try {
      await api(`/api/clients/${encodeURIComponent(client.name)}/test`, { method: "POST" });
      showNotice("Connection test passed.");
    } catch (error) {
      showNotice(errorMessage(error), true);
    } finally {
      setPendingAction(null);
    }
  }

  /** 删除已经在 shadcn/ui 对话框中确认的连接。 */
  async function deleteClient(client: ConfigClient): Promise<void> {
    setPendingAction(`delete-${client.name}`);
    try {
      await api(`/api/clients/${encodeURIComponent(client.name)}`, { method: "DELETE" });
      showNotice("Connection deleted.");
      resetForm();
      await loadClients();
    } catch (error) {
      showNotice(errorMessage(error), true);
    } finally {
      setPendingAction(null);
    }
  }

  /** 判断页面当前是否正在执行会修改状态的操作。 */
  const isBusy = pendingAction !== null;
  /** 判断当前表单是否处于编辑模式。 */
  const isEditing = Boolean(form.originalName);

  return (
    <div className="min-h-screen bg-muted/40">
      {notice && (
        <Alert
          variant={notice.isError ? "destructive" : "success"}
          className="fixed top-20 left-1/2 z-50 w-auto max-w-[calc(100%-2rem)] -translate-x-1/2 bg-background shadow-lg"
          role={notice.isError ? "alert" : "status"}
          aria-live="polite"
        >
          {notice.isError ? <CircleAlert /> : <CircleCheck />}
          <AlertDescription>{notice.message}</AlertDescription>
        </Alert>
      )}

      <main className="mx-auto max-w-[1480px] px-4 py-8 sm:px-7">
        {!token && (
          <Alert variant="destructive" className="mb-6 bg-background">
            <CircleAlert />
            <AlertDescription>
              <p>
                Missing configuration token. Run{" "}
                <code className="rounded bg-muted px-1 py-0.5 text-foreground">wp-api-config</code> to reopen this page.
              </p>
            </AlertDescription>
          </Alert>
        )}
        <div className="mb-6 flex items-end justify-between gap-6">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">WordPress connections</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              Manage site credentials and test connections for the MCP server.
            </p>
          </div>
          <Badge variant="secondary">
            {clients.length} {clients.length === 1 ? "connection" : "connections"}
          </Badge>
        </div>

        <div className="grid items-stretch gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <Card ref={formPanelRef} className="h-full scroll-mt-20 gap-5 py-0 pb-6">
            <SectionHeader
              icon={<Plus className="size-4" />}
              title={isEditing ? "Edit connection" : "Add connection"}
              description={
                isEditing ? `Editing ${form.originalName}` : "Enter your site URL and WordPress credentials."
              }
            />
            <CardContent>
              <form className="grid gap-4" onSubmit={saveClient}>
                <FormField
                  label="Connection name"
                  name="name"
                  value={form.name}
                  required
                  maxLength={100}
                  placeholder="Production"
                  autoComplete="off"
                  onChange={updateField}
                />
                <FormField
                  label="Site URL"
                  name="siteUrl"
                  value={form.siteUrl}
                  type="url"
                  required
                  placeholder="https://example.com"
                  onChange={updateField}
                />
                <FormField
                  label="WordPress username"
                  name="username"
                  value={form.username}
                  required
                  placeholder="editor"
                  autoComplete="username"
                  onChange={updateField}
                />
                <FormField
                  label="Application Password"
                  name="appPassword"
                  value={form.appPassword}
                  type="password"
                  optional={isEditing}
                  description={
                    isEditing ? "Leave blank to keep the current password." : "Required for new connections."
                  }
                  placeholder="xxxx xxxx xxxx xxxx"
                  autoComplete="new-password"
                  onChange={updateField}
                />
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <Button type="submit" disabled={isBusy || !token}>
                    {pendingAction === "save" ? <LoaderCircle className="animate-spin" /> : <Save />}Save
                  </Button>
                  <Button variant="outline" disabled={isBusy || !token} onClick={() => void testFormConnection()}>
                    {pendingAction === "test-form" ? <LoaderCircle className="animate-spin" /> : <FlaskConical />}Test
                  </Button>
                </div>
                {isEditing && (
                  <Button className="w-full" variant="ghost" disabled={isBusy} onClick={resetForm}>
                    <RotateCcw />
                    Cancel editing
                  </Button>
                )}
              </form>
            </CardContent>
          </Card>

          <Card className="h-full min-h-[35rem] gap-0 overflow-hidden py-0">
            <SectionHeader
              icon={<ShieldCheck className="size-4" />}
              title="Saved connections"
              description="Only the password status is shown. Saved passwords stay hidden."
            />
            <Table className="min-w-[760px] table-fixed">
              <TableHeader>
                <TableRow className="bg-muted/50 hover:bg-muted/50">
                  <TableHead className="w-[20%] pl-6">Name</TableHead>
                  <TableHead className="w-[25%]">Site</TableHead>
                  <TableHead className="w-[17%]">Username</TableHead>
                  <TableHead className="w-[25%]">Password</TableHead>
                  <TableHead className="w-28 text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <div className="flex min-h-[28rem] flex-col items-center justify-center gap-2 text-muted-foreground">
                        <LoaderCircle className="size-5 animate-spin" />
                        Loading connections…
                      </div>
                    </TableCell>
                  </TableRow>
                ) : clients.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5}>
                      <div className="flex min-h-[28rem] flex-col items-center justify-center gap-2 text-center text-muted-foreground">
                        <KeyRound className="size-6" />
                        <strong className="text-sm text-foreground">No connections yet</strong>
                        <span className="text-xs">Use the form to add your first WordPress site.</span>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : (
                  clients.map((client) => (
                    <TableRow key={client.name}>
                      <TableCell className="pl-6">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-[10px] font-bold uppercase text-primary">
                            {client.name.slice(0, 2) || "WP"}
                          </span>
                          <strong className="truncate text-foreground" title={client.name}>
                            {client.name}
                          </strong>
                        </div>
                      </TableCell>
                      <TableCell>
                        <span className="block truncate text-muted-foreground" title={client.siteUrl}>
                          {client.siteUrl}
                        </span>
                      </TableCell>
                      <TableCell>
                        <span className="block truncate" title={client.username}>
                          {client.username}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Badge variant={client.passwordSet ? "success" : "warning"}>
                            {client.passwordSet ? "Set" : "Missing"}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Edit ${client.name}`}
                            title="Edit"
                            disabled={isBusy}
                            onClick={() => editClient(client)}
                          >
                            <Pencil />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Test ${client.name}`}
                            title="Test"
                            disabled={isBusy}
                            onClick={() => void testSavedClient(client)}
                          >
                            {pendingAction === `test-${client.name}` ? (
                              <LoaderCircle className="animate-spin" />
                            ) : (
                              <FlaskConical />
                            )}
                          </Button>
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon"
                                className="text-destructive hover:text-destructive"
                                aria-label={`Delete ${client.name}`}
                                title="Delete"
                                disabled={isBusy}
                              >
                                <Trash2 />
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>Delete “{client.name}”?</AlertDialogTitle>
                                <AlertDialogDescription>
                                  This permanently removes the site URL, username and application password from this
                                  device.
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => void deleteClient(client)}>
                                  Delete connection
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </Card>
        </div>
      </main>
    </div>
  );
}
