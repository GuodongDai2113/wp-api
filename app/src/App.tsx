import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CircleAlert, FlaskConical, KeyRound, Pencil, Save, Trash2 } from "lucide-react";
import { toast, Toaster } from "./components/ui/toast.js";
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
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "./components/ui/card.js";
import { Input } from "./components/ui/input.js";
import { Field, FieldGroup, FieldLabel, FieldDescription } from "./components/ui/field.js";
import { Empty, EmptyHeader, EmptyMedia, EmptyTitle, EmptyDescription } from "./components/ui/empty.js";
import { Spinner } from "./components/ui/spinner.js";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./components/ui/table.js";

/** 配置页面可安全展示的单个 WordPress 连接。 */
interface ConfigClient {
  /** 连接名称。 */
  name: string;
  /** WordPress 站点根地址。 */
  siteUrl: string;
  /** WordPress 用户名。 */
  username: string;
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
  const data = (await response.json().catch(() => {
    throw new Error("The server returned an invalid response.");
  })) as T & ErrorResponse;
  if (!response.ok) throw new Error(data.error || "The operation failed.");
  return data;
}

/** 渲染由 shadcn/ui Field、Input 和 Badge 组成的表单字段。 */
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
    <Field>
      <FieldLabel htmlFor={inputId}>
        {label}
        {optional && <Badge variant="secondary">Optional</Badge>}
      </FieldLabel>
      <Input
        id={inputId}
        aria-describedby={description ? inputId + "-description" : undefined}
        name={name}
        value={value}
        type={type}
        placeholder={placeholder}
        autoComplete={autoComplete}
        required={required}
        maxLength={maxLength}
        onChange={(event) => onChange(name, event.target.value)}
      />
      {description && <FieldDescription id={inputId + "-description"}>{description}</FieldDescription>}
    </Field>
  );
}

/** 渲染完整的 WordPress 连接配置页面。 */
export function App() {
  const [clients, setClients] = useState<ConfigClient[]>([]);
  const [form, setForm] = useState<ClientFormState>(EMPTY_FORM);
  const [loading, setLoading] = useState(Boolean(token));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const formPanelRef = useRef<HTMLDivElement>(null);

  /** 单独处理列表加载失败，避免把保存成功后的刷新失败误报为保存失败。 */
  const loadClients = useCallback(async (signal?: AbortSignal): Promise<void> => {
    setLoading(true);
    try {
      const data = await api<ClientListResponse>("/api/clients", { signal });
      if (signal?.aborted) return;
      if (!Array.isArray(data?.clients)) throw new Error("The server returned an invalid connection list.");
      setClients(data.clients);
      setLoadError(null);
    } catch (error) {
      if (!signal?.aborted) setLoadError(errorMessage(error));
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  /** 初次打开页面时校验令牌并加载连接。 */
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void loadClients(controller.signal);
    return () => controller.abort();
  }, [loadClients]);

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
    formPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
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
      toast.add({ type: "success", title: "Connection saved." });
      resetForm();
      await loadClients();
    } catch (error) {
      toast.add({ type: "error", title: errorMessage(error), priority: "high" });
    } finally {
      setPendingAction(null);
    }
  }

  /** 测试当前表单中的连接资料。 */
  async function testFormConnection(): Promise<void> {
    setPendingAction("test-form");
    try {
      await api("/api/test", { method: "POST", body: JSON.stringify(createPayload()) });
      toast.add({ type: "success", title: "Connection test passed." });
    } catch (error) {
      toast.add({ type: "error", title: errorMessage(error), priority: "high" });
    } finally {
      setPendingAction(null);
    }
  }

  /** 测试指定的已保存连接。 */
  async function testSavedClient(client: ConfigClient): Promise<void> {
    setPendingAction(`test-${client.name}`);
    try {
      await api(`/api/clients/${encodeURIComponent(client.name)}/test`, { method: "POST" });
      toast.add({ type: "success", title: "Connection test passed." });
    } catch (error) {
      toast.add({ type: "error", title: errorMessage(error), priority: "high" });
    } finally {
      setPendingAction(null);
    }
  }

  /** 删除已经在 shadcn/ui 对话框中确认的连接。 */
  async function deleteClient(client: ConfigClient): Promise<void> {
    setPendingAction(`delete-${client.name}`);
    try {
      await api(`/api/clients/${encodeURIComponent(client.name)}`, { method: "DELETE" });
      toast.add({ type: "success", title: "Connection deleted." });
      resetForm();
      await loadClients();
    } catch (error) {
      toast.add({ type: "error", title: errorMessage(error), priority: "high" });
    } finally {
      setPendingAction(null);
    }
  }

  /** 判断页面当前是否正在执行会修改状态的操作。 */
  const isBusy = loading || pendingAction !== null;
  /** 判断当前表单是否处于编辑模式。 */
  const isEditing = Boolean(form.originalName);

  return (
    <main className="mx-auto grid grid-cols-1 max-w-7xl gap-6 p-4 sm:p-8">
      {!token && (
        <Alert variant="destructive">
          <CircleAlert />
          <AlertDescription>
            <p>
              Missing configuration token. Run <code>wp-api-config</code> to reopen this page.
            </p>
          </AlertDescription>
        </Alert>
      )}
      <Toaster />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-3">
        <Card ref={formPanelRef} className="lg:sticky lg:top-8 lg:max-h-[calc(100dvh-4rem)] lg:overflow-y-auto">
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              {isEditing ? "Edit connection" : "Add connection"}
            </CardTitle>
            <CardDescription>
              {isEditing ? "Editing " + form.originalName : "Enter your site URL and WordPress credentials."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={saveClient}>
              <FieldGroup>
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
                  required={!isEditing}
                  optional={isEditing}
                  description={
                    isEditing ? "Required if the site URL or username changes." : "Required for new connections."
                  }
                  placeholder="xxxx xxxx xxxx xxxx"
                  autoComplete="new-password"
                  onChange={updateField}
                />

                <Field orientation="responsive">
                  <Button type="submit" disabled={isBusy || !token}>
                    {pendingAction === "save" ? <Spinner /> : <Save />}Save
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={isBusy || !token}
                    onClick={() => void testFormConnection()}
                  >
                    {pendingAction === "test-form" ? <Spinner /> : <FlaskConical />}Test
                  </Button>
                  {isEditing && (
                    <Button type="button" variant="ghost" disabled={isBusy} onClick={resetForm}>
                      Cancel
                    </Button>
                  )}
                </Field>
              </FieldGroup>
            </form>
          </CardContent>
        </Card>
        <section className="min-w-0 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle role="heading" aria-level={1}>
                WordPress connections
              </CardTitle>
              <CardDescription>Manage saved sites and test connections for the MCP server.</CardDescription>
              <CardAction>
                <Badge variant="secondary">{clients.length}</Badge>
              </CardAction>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Empty>
                  <Spinner />
                  <EmptyDescription>Loading connections…</EmptyDescription>
                </Empty>
              ) : loadError ? (
                <Alert variant="destructive">
                  <CircleAlert />
                  <AlertDescription>
                    <p>Could not load connections. {loadError}</p>
                    <Button variant="outline" size="sm" disabled={isBusy} onClick={() => void loadClients()}>
                      Retry
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : clients.length === 0 ? (
                <Empty>
                  <EmptyHeader>
                    <EmptyMedia variant="icon">
                      <KeyRound />
                    </EmptyMedia>
                    <EmptyTitle>No connections yet</EmptyTitle>
                    <EmptyDescription>Use the form to add your first WordPress site.</EmptyDescription>
                  </EmptyHeader>
                </Empty>
              ) : (
                <Table aria-label="Saved connections" className="min-w-160 table-fixed">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-1/4">Name</TableHead>
                      <TableHead className="w-3/8">Site</TableHead>
                      <TableHead>Username</TableHead>
                      <TableHead className="sticky right-0 z-10 w-28 bg-card text-center">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {clients.map((client) => (
                      <TableRow key={client.name}>
                        <TableCell className="truncate" title={client.name}>
                          {client.name}
                        </TableCell>
                        <TableCell className="truncate" title={client.siteUrl}>
                          {client.siteUrl}
                        </TableCell>
                        <TableCell className="truncate" title={client.username}>
                          {client.username}
                        </TableCell>
                        <TableCell className="sticky right-0 z-10 bg-card">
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
                            {pendingAction === `test-${client.name}` ? <Spinner /> : <FlaskConical />}
                          </Button>
                          <AlertDialog>
                            <AlertDialogTrigger
                              render={
                                <Button
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Delete ${client.name}`}
                                  title="Delete"
                                  disabled={isBusy}
                                >
                                  <Trash2 />
                                </Button>
                              }
                            />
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
                                <AlertDialogAction
                                  render={<AlertDialogPrimitive.Close />}
                                  variant="destructive"
                                  onClick={() => void deleteClient(client)}
                                >
                                  Delete connection
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  );
}
