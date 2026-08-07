import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Layout } from "@/components/Layout";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { Activity, Bot, Building2, Coffee, Database, Network, Pencil, Plus, RefreshCw, Save, Trash2, Users } from "lucide-react";

async function request(path: string, method = "GET", body?: unknown) {
  const response = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Request failed");
  return data;
}

export default function SettingsPage() {
  const { toast } = useToast();
  const { data: settings = {} } = useQuery<any>({ queryKey: ["/api/settings/bot"] });
  const { data: categories = [] } = useQuery<any[]>({ queryKey: ["/api/settings/categories"] });
  const { data: networks = [] } = useQuery<any[]>({ queryKey: ["/api/settings/networks"] });
  const { data: workstations = [] } = useQuery<any[]>({ queryKey: ["/api/settings/workstations"] });
  const { data: groups = [] } = useQuery<any[]>({ queryKey: ["/api/settings/groups"] });
  const {
    data: diagnostics,
    error: diagnosticsError,
    isFetching: diagnosticsFetching,
    refetch: refetchDiagnostics,
  } = useQuery<any>({
    queryKey: ["/api/settings/diagnostics"],
    staleTime: 10_000,
  });

  const [policy, setPolicy] = useState({
    officeTimezone: "Asia/Colombo",
    defaultBreakAllowanceMinutes: 60,
    requireNetworkVerification: false,
    allowBreakOverage: true,
    miniAppUrl: "",
  });
  const [botForm, setBotForm] = useState({ botToken: "", webhookSecret: "", reportEmails: "", reportTelegramIds: "", reportSchedule: "", testEmail: "" });
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null);
  const [categoryForm, setCategoryForm] = useState<{ icon: string; name: string; startCommand: string; endCommand: string; duration: number; maxOccurrences: number | null; includeInTotalAllowance: boolean; countsTowardAllowance: boolean }>({ icon: "🚬", name: "Smoke Break", startCommand: "smoke", endCommand: "endsmoke", duration: 10, maxOccurrences: 3, includeInTotalAllowance: true, countsTowardAllowance: true });
  const [networkForm, setNetworkForm] = useState({ name: "Main Office", cidr: "" });
  const [workstationForm, setWorkstationForm] = useState({ name: "Sales PC 01", telegramId: "" });

  useEffect(() => {
    if (!settings?.id) return;
    setPolicy({
      officeTimezone: settings.officeTimezone || "Asia/Colombo",
      defaultBreakAllowanceMinutes: settings.defaultBreakAllowanceMinutes ?? 60,
      requireNetworkVerification: Boolean(settings.requireNetworkVerification),
      allowBreakOverage: settings.allowBreakOverage !== false,
      miniAppUrl: settings.miniAppUrl || "",
    });
    setBotForm((current) => ({
      ...current,
      reportEmails: settings.reportEmails?.join(", ") || "",
      reportTelegramIds: settings.reportTelegramIds?.join(", ") || "",
      reportSchedule: settings.reportSchedule || "",
    }));
  }, [settings]);

  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method?: string; body?: unknown }) => request(path, method, body),
    onSuccess: (data, variables) => {
      const root = variables.path.startsWith("/api/settings/categories") ? "/api/settings/categories" : variables.path.startsWith("/api/settings/networks") ? "/api/settings/networks" : variables.path.startsWith("/api/settings/workstations") ? "/api/settings/workstations" : variables.path.startsWith("/api/settings/groups") ? "/api/settings/groups" : "/api/settings/bot";

      if (
        variables.path.startsWith("/api/settings/categories") &&
        variables.method !== "DELETE" &&
        data?.id
      ) {
        queryClient.setQueryData<any[]>(
          ["/api/settings/categories"],
          (current = []) => {
            const exists = current.some((category) => category.id === data.id);
            return exists
              ? current.map((category) =>
                  category.id === data.id ? data : category,
                )
              : [...current, data];
          },
        );
      }

      queryClient.invalidateQueries({ queryKey: [root] });
      if (variables.path.startsWith("/api/settings/categories") && variables.body && typeof variables.body === "object" && "name" in variables.body) {
        setEditingCategoryId(null);
        setCategoryForm({ icon: "🚬", name: "Smoke Break", startCommand: "smoke", endCommand: "endsmoke", duration: 10, maxOccurrences: 3, includeInTotalAllowance: true, countsTowardAllowance: true });
        queryClient.invalidateQueries({ queryKey: ["/api/departments"] });
      }
      toast({ title: "Saved", description: "The attendance configuration has been updated." });
    },
    onError: (error: Error) => toast({ title: "Unable to save", description: error.message, variant: "destructive" }),
  });

  const saveSettings = () => mutation.mutate({
    path: "/api/settings/bot",
    method: "POST",
    body: {
      ...policy,
      botToken: botForm.botToken || undefined,
      webhookSecret: botForm.webhookSecret || undefined,
      reportEmails: botForm.reportEmails.split(",").map((value) => value.trim()).filter(Boolean),
      reportTelegramIds: botForm.reportTelegramIds.split(",").map((value) => value.trim()).filter(Boolean),
      reportSchedule: botForm.reportSchedule,
    },
  });

  return (
    <Layout title="Settings">
      <Tabs defaultValue="policy" className="space-y-6">
        <TabsList className="grid grid-cols-3 lg:grid-cols-6 h-auto">
          <TabsTrigger value="policy"><Building2 className="h-4 w-4 mr-2" />Policy</TabsTrigger>
          <TabsTrigger value="breaks"><Coffee className="h-4 w-4 mr-2" />Breaks</TabsTrigger>
          <TabsTrigger value="networks"><Network className="h-4 w-4 mr-2" />Networks</TabsTrigger>
          <TabsTrigger value="workstations"><Users className="h-4 w-4 mr-2" />Workstations</TabsTrigger>
          <TabsTrigger value="bot"><Bot className="h-4 w-4 mr-2" />Bot</TabsTrigger>
          <TabsTrigger value="groups"><Users className="h-4 w-4 mr-2" />Groups</TabsTrigger>
        </TabsList>

        <TabsContent value="policy">
          <Card><CardHeader><CardTitle>Attendance policy</CardTitle><CardDescription>These rules apply to shift and break actions across the company.</CardDescription></CardHeader><CardContent className="space-y-5 max-w-2xl">
            <div className="grid sm:grid-cols-2 gap-4"><div className="space-y-2"><Label>Office timezone</Label><Input value={policy.officeTimezone} onChange={(event) => setPolicy({ ...policy, officeTimezone: event.target.value })} /></div><div className="space-y-2"><Label>Total break allowance per shift (minutes)</Label><Input type="number" min={0} max={480} value={policy.defaultBreakAllowanceMinutes} onChange={(event) => setPolicy({ ...policy, defaultBreakAllowanceMinutes: Number(event.target.value) })} /></div></div>
            <div className="space-y-2"><Label>Telegram Mini App URL</Label><Input type="url" placeholder="https://attendance.example.com/attendance" value={policy.miniAppUrl} onChange={(event) => setPolicy({ ...policy, miniAppUrl: event.target.value })} /><p className="text-xs text-muted-foreground">Use the public HTTPS URL ending in /attendance. The bot opens this page to verify Telegram identity and office IP.</p></div>
            <div className="rounded-xl border p-4 flex items-center justify-between gap-4"><div><Label>Require approved office network</Label><p className="text-xs text-muted-foreground">Start/end shift and break actions are rejected outside configured CIDR ranges.</p></div><Switch checked={policy.requireNetworkVerification} onCheckedChange={(checked) => setPolicy({ ...policy, requireNetworkVerification: checked })} /></div>
            <div className="rounded-xl border p-4 flex items-center justify-between gap-4"><div><Label>Allow break overage</Label><p className="text-xs text-muted-foreground">When enabled, extra time is recorded and flagged instead of blocking the employee.</p></div><Switch checked={policy.allowBreakOverage} onCheckedChange={(checked) => setPolicy({ ...policy, allowBreakOverage: checked })} /></div>
            <Button onClick={saveSettings} disabled={mutation.isPending}><Save className="h-4 w-4 mr-2" />Save Policy</Button>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="breaks">
          <div className="grid lg:grid-cols-[360px_1fr] gap-6">
            <Card><CardHeader><CardTitle>{editingCategoryId ? "Edit break type" : "Add break type"}</CardTitle><CardDescription>These values are company defaults. Each department can override the time, usage limit, or hide the break completely.</CardDescription></CardHeader><CardContent><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate({ path: editingCategoryId ? `/api/settings/categories/${editingCategoryId}` : "/api/settings/categories", method: editingCategoryId ? "PATCH" : "POST", body: categoryForm }); }}>
              <div className="space-y-2"><Label>Name</Label><Input value={categoryForm.name} onChange={(event) => setCategoryForm({ ...categoryForm, name: event.target.value })} required /></div>
              <div className="space-y-2">
                <Label>Button icon</Label>
                <div className="flex items-center gap-3">
                  <Input
                    className="flex-1"
                    maxLength={10}
                    placeholder="☕"
                    value={categoryForm.icon}
                    onChange={(event) => setCategoryForm({ ...categoryForm, icon: event.target.value })}
                  />
                  <div className="flex h-10 w-12 shrink-0 items-center justify-center rounded-md border bg-muted/30 text-xl" aria-label="Break icon preview">
                    {categoryForm.icon || "☕"}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">Use an emoji such as 🍽️, 🚬, ☕, 🫖, or 🧘. This icon appears on Telegram break buttons and in the break-type list.</p>
              </div>
              <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label>Start command</Label><Input value={categoryForm.startCommand} onChange={(event) => setCategoryForm({ ...categoryForm, startCommand: event.target.value.replace(/[^a-z0-9_]/gi, "") })} required /></div><div className="space-y-2"><Label>End command</Label><Input value={categoryForm.endCommand} onChange={(event) => setCategoryForm({ ...categoryForm, endCommand: event.target.value.replace(/[^a-z0-9_]/gi, "") })} required /></div></div>
              <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label>Recommended max (min)</Label><Input type="number" min={1} value={categoryForm.duration} onChange={(event) => setCategoryForm({ ...categoryForm, duration: Number(event.target.value) })} /></div><div className="space-y-2"><Label>Max uses per shift</Label><Input type="number" min={1} placeholder="Unlimited" value={categoryForm.maxOccurrences ?? ""} onChange={(event) => setCategoryForm({ ...categoryForm, maxOccurrences: event.target.value ? Number(event.target.value) : null })} /></div></div>
              <div className="space-y-3">
                <div className="rounded-xl border p-3 flex items-center justify-between gap-4">
                  <div>
                    <Label>Add configured time to total allowance</Label>
                    <p className="mt-1 text-xs text-muted-foreground">When ON, recommended max × max uses is added to the employee's Break allowance. Turn this OFF for Wash Room when its configured time must not increase the allowance.</p>
                  </div>
                  <Switch checked={categoryForm.includeInTotalAllowance} onCheckedChange={(checked) => setCategoryForm({ ...categoryForm, includeInTotalAllowance: checked })} />
                </div>
                <div className="rounded-xl border p-3 flex items-center justify-between gap-4">
                  <div>
                    <Label>Count actual time in Used / Remaining</Label>
                    <p className="mt-1 text-xs text-muted-foreground">When ON, time actually spent on this break increases Used and reduces Remaining. When OFF, the break is still shown separately in status as tracked only.</p>
                  </div>
                  <Switch checked={categoryForm.countsTowardAllowance} onCheckedChange={(checked) => setCategoryForm({ ...categoryForm, countsTowardAllowance: checked })} />
                </div>
              </div>
              <div className="flex gap-2"><Button className="flex-1" disabled={mutation.isPending}>{editingCategoryId ? <Save className="h-4 w-4 mr-2" /> : <Plus className="h-4 w-4 mr-2" />}{editingCategoryId ? "Save Break Type" : "Add Break Type"}</Button>{editingCategoryId && <Button type="button" variant="outline" onClick={() => { setEditingCategoryId(null); setCategoryForm({ icon: "🚬", name: "Smoke Break", startCommand: "smoke", endCommand: "endsmoke", duration: 10, maxOccurrences: 3, includeInTotalAllowance: true, countsTowardAllowance: true }); }}>Cancel</Button>}</div>
            </form></CardContent></Card>
            <Card><CardHeader><CardTitle>Configured break types</CardTitle><CardDescription>Departments receive these values when they are created. Department-specific changes are managed on the Departments page.</CardDescription></CardHeader><CardContent className="p-0"><div className="divide-y">{categories.map((category) => <div key={category.id} className={`p-4 flex items-center justify-between gap-4 ${category.isActive ? "" : "opacity-60 bg-muted/20"}`}><div className="flex min-w-0 items-center gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border bg-muted/30 text-xl" aria-label={`${category.name} icon`}>{category.icon || "☕"}</div><div className="min-w-0"><div className="flex items-center gap-2"><p className="font-medium">{category.name}</p>{!category.isActive && <span className="text-[10px] rounded-full bg-muted px-2 py-0.5">Disabled</span>}</div><p className="text-xs text-muted-foreground">{category.duration}m recommended · {category.maxOccurrences ? `${category.maxOccurrences} per shift` : "Unlimited uses"} · {category.includeInTotalAllowance !== false ? `Adds ${category.duration * (category.maxOccurrences ?? 1)}m to total allowance` : "Not added to total allowance"} · {category.countsTowardAllowance !== false ? "Actual time counts in Used" : "Actual time is tracked only"}</p><p className="text-xs font-mono mt-1">/{category.startCommand} · /{category.endCommand}</p></div></div><div className="flex items-center gap-2"><Switch checked={category.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/categories/${category.id}`, method: "PATCH", body: { isActive: checked } })} /><Button variant="ghost" size="icon" onClick={() => { setEditingCategoryId(category.id); setCategoryForm({ icon: category.icon || "", name: category.name, startCommand: category.startCommand, endCommand: category.endCommand, duration: category.duration, maxOccurrences: category.maxOccurrences, includeInTotalAllowance: category.includeInTotalAllowance !== false, countsTowardAllowance: category.countsTowardAllowance !== false }); }}><Pencil className="h-4 w-4" /></Button><Button variant="ghost" size="icon" onClick={() => mutation.mutate({ path: `/api/settings/categories/${category.id}`, method: "DELETE" })}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></div>)}{categories.length === 0 && <p className="p-8 text-center text-muted-foreground">No break types configured.</p>}</div></CardContent></Card>
          </div>
        </TabsContent>

        <TabsContent value="networks">
          <div className="grid lg:grid-cols-[360px_1fr] gap-6"><Card><CardHeader><CardTitle>Add office network</CardTitle><CardDescription>Use the office public IP with /32, or a trusted IPv4/IPv6 CIDR range.</CardDescription></CardHeader><CardContent><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate({ path: "/api/settings/networks", method: "POST", body: networkForm }); }}><div className="space-y-2"><Label>Name</Label><Input value={networkForm.name} onChange={(event) => setNetworkForm({ ...networkForm, name: event.target.value })} /></div><div className="space-y-2"><Label>CIDR</Label><Input placeholder="203.0.113.25/32" value={networkForm.cidr} onChange={(event) => setNetworkForm({ ...networkForm, cidr: event.target.value })} /></div><Button className="w-full"><Plus className="h-4 w-4 mr-2" />Add Network</Button></form></CardContent></Card><Card><CardHeader><CardTitle>Approved office networks</CardTitle></CardHeader><CardContent className="p-0"><div className="divide-y">{networks.map((network) => <div key={network.id} className="p-4 flex items-center justify-between"><div><p className="font-medium">{network.name}</p><p className="font-mono text-xs text-muted-foreground">{network.cidr}</p></div><div className="flex items-center gap-3"><Switch checked={network.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/networks/${network.id}`, method: "PATCH", body: { isActive: checked } })} /><Button variant="ghost" size="icon" onClick={() => mutation.mutate({ path: `/api/settings/networks/${network.id}`, method: "DELETE" })}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></div>)}{networks.length === 0 && <p className="p-8 text-center text-muted-foreground">No office networks configured. Do not enable network enforcement until at least one CIDR is saved.</p>}</div></CardContent></Card></div>
        </TabsContent>

        <TabsContent value="workstations">
          <div className="grid lg:grid-cols-[360px_1fr] gap-6"><Card><CardHeader><CardTitle>Add shared workstation</CardTitle><CardDescription>Register the Telegram account used on a shared computer. The real employee then verifies with code and PIN.</CardDescription></CardHeader><CardContent><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate({ path: "/api/settings/workstations", method: "POST", body: workstationForm }); }}><div className="space-y-2"><Label>Workstation name</Label><Input value={workstationForm.name} onChange={(event) => setWorkstationForm({ ...workstationForm, name: event.target.value })} /></div><div className="space-y-2"><Label>Shared Telegram user ID</Label><Input value={workstationForm.telegramId} onChange={(event) => setWorkstationForm({ ...workstationForm, telegramId: event.target.value })} /></div><Button className="w-full"><Plus className="h-4 w-4 mr-2" />Add Workstation</Button></form></CardContent></Card><Card><CardHeader><CardTitle>Shared Telegram workstations</CardTitle></CardHeader><CardContent className="p-0"><div className="divide-y">{workstations.map((station) => <div key={station.id} className="p-4 flex items-center justify-between"><div><p className="font-medium">{station.name}</p><p className="font-mono text-xs text-muted-foreground">Telegram ID: {station.telegramId}</p></div><Switch checked={station.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/workstations/${station.id}`, method: "PATCH", body: { isActive: checked } })} /></div>)}{workstations.length === 0 && <p className="p-8 text-center text-muted-foreground">No shared workstations configured.</p>}</div></CardContent></Card></div>
        </TabsContent>

        <TabsContent value="bot">
          <div className="space-y-6">
            <Card><CardHeader><CardTitle>Telegram bot and reports</CardTitle><CardDescription>Stored secrets are never returned to the browser. Leave secret fields blank to keep the current values.</CardDescription></CardHeader><CardContent className="space-y-5 max-w-3xl">
              <div className="grid sm:grid-cols-2 gap-4"><div className="space-y-2"><Label>New bot token</Label><Input type="password" placeholder={settings.botToken ? "Token already stored" : "Paste BotFather token"} value={botForm.botToken} onChange={(event) => setBotForm({ ...botForm, botToken: event.target.value })} /></div><div className="space-y-2"><Label>New webhook secret (16+ chars)</Label><Input type="password" placeholder={settings.webhookSecret ? "Secret already stored" : "Use a long random value"} value={botForm.webhookSecret} onChange={(event) => setBotForm({ ...botForm, webhookSecret: event.target.value })} /></div></div>
              <div className="grid sm:grid-cols-2 gap-4"><div className="space-y-2"><Label>Report emails</Label><Input value={botForm.reportEmails} onChange={(event) => setBotForm({ ...botForm, reportEmails: event.target.value })} placeholder="hr@example.com, manager@example.com" /></div><div className="space-y-2"><Label>Report Telegram IDs</Label><Input value={botForm.reportTelegramIds} onChange={(event) => setBotForm({ ...botForm, reportTelegramIds: event.target.value })} /></div></div>
              <div className="space-y-2"><Label>Report cron schedule</Label><Input value={botForm.reportSchedule} onChange={(event) => setBotForm({ ...botForm, reportSchedule: event.target.value })} placeholder="0 9 * * 1" /></div>
              <div className="flex flex-wrap gap-3"><Button onClick={saveSettings}><Save className="h-4 w-4 mr-2" />Save Bot Settings</Button><Input className="max-w-xs" type="email" placeholder="Send test report to…" value={botForm.testEmail} onChange={(event) => setBotForm({ ...botForm, testEmail: event.target.value })} /><Button variant="outline" disabled={!botForm.testEmail} onClick={() => mutation.mutate({ path: "/api/settings/bot", method: "POST", body: { testEmail: botForm.testEmail } })}>Send Test</Button></div>
            </CardContent></Card>

            <Card>
              <CardHeader>
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <CardTitle className="flex items-center gap-2"><Activity className="h-5 w-5" />Connection diagnostics</CardTitle>
                    <CardDescription>Use this to separate Telegram delivery lag from database/server processing delay.</CardDescription>
                  </div>
                  <Button variant="outline" size="sm" disabled={diagnosticsFetching} onClick={() => refetchDiagnostics()}>
                    <RefreshCw className={`h-4 w-4 mr-2 ${diagnosticsFetching ? "animate-spin" : ""}`} />Refresh
                  </Button>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {diagnosticsError ? (
                  <p className="text-sm text-destructive">Diagnostics are unavailable. Check the server log for a database or session-store error.</p>
                ) : (
                  <>
                    <div className="grid md:grid-cols-3 gap-3">
                      <div className="rounded-xl border p-4">
                        <div className="flex items-center gap-2 text-sm font-semibold"><Database className="h-4 w-4" />Database</div>
                        <p className={`mt-2 text-lg font-bold ${diagnostics?.database?.ok ? "text-emerald-600" : "text-destructive"}`}>{diagnostics?.database?.ok ? "Connected" : "Problem"}</p>
                        <p className="text-xs text-muted-foreground">Ping: {diagnostics?.database?.latencyMs ?? "—"} ms</p>
                        <p className="text-xs text-muted-foreground">Query timeout: {diagnostics?.database?.queryTimeoutMs ?? "—"} ms</p>
                      </div>
                      <div className="rounded-xl border p-4">
                        <div className="flex items-center gap-2 text-sm font-semibold"><Bot className="h-4 w-4" />Telegram</div>
                        <p className="mt-2 text-lg font-bold capitalize">{diagnostics?.telegram?.mode || "Unknown"}</p>
                        <p className="text-xs text-muted-foreground">Polling active: {diagnostics?.telegram?.isPolling ? "Yes" : "No"}</p>
                        <p className="text-xs text-muted-foreground">Last delivery lag: {diagnostics?.telegram?.lastMessageLagMs ?? "—"} ms</p>
                        <p className="text-xs text-muted-foreground">Last processing: {diagnostics?.telegram?.lastProcessingMs ?? "—"} ms</p>
                        <p className="text-xs text-muted-foreground">Last queue wait: {diagnostics?.telegram?.lastQueueWaitMs ?? "—"} ms</p>
                      </div>
                      <div className="rounded-xl border p-4">
                        <div className="flex items-center gap-2 text-sm font-semibold"><Activity className="h-4 w-4" />Server</div>
                        <p className="mt-2 text-lg font-bold">{diagnostics?.uptimeSeconds != null ? `${Math.floor(diagnostics.uptimeSeconds / 60)} min` : "—"}</p>
                        <p className="text-xs text-muted-foreground">Slow deliveries: {diagnostics?.telegram?.slowMessageCount ?? 0}</p>
                        <p className="text-xs text-muted-foreground">Slow processing: {diagnostics?.telegram?.slowProcessingCount ?? 0}</p>
                        <p className="text-xs text-muted-foreground">Max delivery lag: {diagnostics?.telegram?.maxMessageLagMs ?? "—"} ms</p>
                        <p className="text-xs text-muted-foreground">Max queue wait: {diagnostics?.telegram?.maxQueueWaitMs ?? "—"} ms</p>
                      </div>
                    </div>
                    {diagnostics?.telegram?.lastPollingError && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                        Last Telegram polling error: {diagnostics.telegram.lastPollingError}
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground">If Telegram delivery lag is high while database ping is low, check polling conflicts or switch production to webhook mode. If database ping/processing is high, check PostgreSQL/network load.</p>
                  </>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="groups">
          <Card><CardHeader><div className="flex items-center justify-between"><div><CardTitle>Telegram groups</CardTitle><CardDescription>Only active groups are allowed to use the bot.</CardDescription></div><Button variant="outline" onClick={() => mutation.mutate({ path: "/api/settings/groups/sync", method: "POST" })}><RefreshCw className="h-4 w-4 mr-2" />Sync</Button></div></CardHeader><CardContent className="p-0"><div className="divide-y">{groups.map((group) => <div key={group.chatId} className="p-4 flex items-center justify-between"><div><p className="font-medium">{group.title || "Unnamed group"}</p><p className="font-mono text-xs text-muted-foreground">{group.chatId}</p></div><Switch checked={group.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/groups/${group.chatId}`, method: "PATCH", body: { isActive: checked } })} /></div>)}{groups.length === 0 && <p className="p-8 text-center text-muted-foreground">No Telegram groups detected.</p>}</div></CardContent></Card>
        </TabsContent>
      </Tabs>
    </Layout>
  );
}
