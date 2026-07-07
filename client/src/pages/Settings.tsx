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
import { Bot, Building2, Coffee, Network, Plus, RefreshCw, Save, Trash2, Users } from "lucide-react";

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

  const [policy, setPolicy] = useState({
    officeTimezone: "Asia/Colombo",
    defaultBreakAllowanceMinutes: 60,
    requireNetworkVerification: false,
    allowBreakOverage: true,
    miniAppUrl: "",
  });
  const [botForm, setBotForm] = useState({ botToken: "", webhookSecret: "", reportEmails: "", reportTelegramIds: "", reportSchedule: "", testEmail: "" });
  const [categoryForm, setCategoryForm] = useState({ name: "Smoke Break", startCommand: "smoke", endCommand: "endsmoke", duration: 10, maxOccurrences: 3, countsTowardAllowance: true });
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
    onSuccess: (_data, variables) => {
      const root = variables.path.startsWith("/api/settings/categories") ? "/api/settings/categories" : variables.path.startsWith("/api/settings/networks") ? "/api/settings/networks" : variables.path.startsWith("/api/settings/workstations") ? "/api/settings/workstations" : variables.path.startsWith("/api/settings/groups") ? "/api/settings/groups" : "/api/settings/bot";
      queryClient.invalidateQueries({ queryKey: [root] });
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
            <Card><CardHeader><CardTitle>Add break type</CardTitle><CardDescription>Smoke breaks and every other break use the same configurable policy engine.</CardDescription></CardHeader><CardContent><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate({ path: "/api/settings/categories", method: "POST", body: categoryForm }); }}>
              <div className="space-y-2"><Label>Name</Label><Input value={categoryForm.name} onChange={(event) => setCategoryForm({ ...categoryForm, name: event.target.value })} required /></div>
              <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label>Start command</Label><Input value={categoryForm.startCommand} onChange={(event) => setCategoryForm({ ...categoryForm, startCommand: event.target.value.replace(/[^a-z0-9_]/gi, "") })} required /></div><div className="space-y-2"><Label>End command</Label><Input value={categoryForm.endCommand} onChange={(event) => setCategoryForm({ ...categoryForm, endCommand: event.target.value.replace(/[^a-z0-9_]/gi, "") })} required /></div></div>
              <div className="grid grid-cols-2 gap-3"><div className="space-y-2"><Label>Recommended max (min)</Label><Input type="number" min={1} value={categoryForm.duration} onChange={(event) => setCategoryForm({ ...categoryForm, duration: Number(event.target.value) })} /></div><div className="space-y-2"><Label>Max uses per shift</Label><Input type="number" min={1} value={categoryForm.maxOccurrences} onChange={(event) => setCategoryForm({ ...categoryForm, maxOccurrences: Number(event.target.value) })} /></div></div>
              <div className="rounded-xl border p-3 flex items-center justify-between"><Label>Counts toward allowance</Label><Switch checked={categoryForm.countsTowardAllowance} onCheckedChange={(checked) => setCategoryForm({ ...categoryForm, countsTowardAllowance: checked })} /></div>
              <Button className="w-full" disabled={mutation.isPending}><Plus className="h-4 w-4 mr-2" />Add Break Type</Button>
            </form></CardContent></Card>
            <Card><CardHeader><CardTitle>Configured break types</CardTitle></CardHeader><CardContent className="p-0"><div className="divide-y">{categories.map((category) => <div key={category.id} className="p-4 flex items-center justify-between gap-4"><div><p className="font-medium">{category.name}</p><p className="text-xs text-muted-foreground">{category.duration}m recommended · {category.maxOccurrences ? `${category.maxOccurrences} per shift` : "Unlimited uses"} · {category.countsTowardAllowance ? "Counts toward allowance" : "Excluded from allowance"}</p><p className="text-xs font-mono mt-1">/{category.startCommand} · /{category.endCommand}</p></div><Button variant="ghost" size="icon" onClick={() => mutation.mutate({ path: `/api/settings/categories/${category.id}`, method: "DELETE" })}><Trash2 className="h-4 w-4 text-destructive" /></Button></div>)}{categories.length === 0 && <p className="p-8 text-center text-muted-foreground">No break types configured.</p>}</div></CardContent></Card>
          </div>
        </TabsContent>

        <TabsContent value="networks">
          <div className="grid lg:grid-cols-[360px_1fr] gap-6"><Card><CardHeader><CardTitle>Add office network</CardTitle><CardDescription>Use the office public IP with /32, or a trusted IPv4/IPv6 CIDR range.</CardDescription></CardHeader><CardContent><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate({ path: "/api/settings/networks", method: "POST", body: networkForm }); }}><div className="space-y-2"><Label>Name</Label><Input value={networkForm.name} onChange={(event) => setNetworkForm({ ...networkForm, name: event.target.value })} /></div><div className="space-y-2"><Label>CIDR</Label><Input placeholder="203.0.113.25/32" value={networkForm.cidr} onChange={(event) => setNetworkForm({ ...networkForm, cidr: event.target.value })} /></div><Button className="w-full"><Plus className="h-4 w-4 mr-2" />Add Network</Button></form></CardContent></Card><Card><CardHeader><CardTitle>Approved office networks</CardTitle></CardHeader><CardContent className="p-0"><div className="divide-y">{networks.map((network) => <div key={network.id} className="p-4 flex items-center justify-between"><div><p className="font-medium">{network.name}</p><p className="font-mono text-xs text-muted-foreground">{network.cidr}</p></div><div className="flex items-center gap-3"><Switch checked={network.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/networks/${network.id}`, method: "PATCH", body: { isActive: checked } })} /><Button variant="ghost" size="icon" onClick={() => mutation.mutate({ path: `/api/settings/networks/${network.id}`, method: "DELETE" })}><Trash2 className="h-4 w-4 text-destructive" /></Button></div></div>)}{networks.length === 0 && <p className="p-8 text-center text-muted-foreground">No office networks configured. Do not enable network enforcement until at least one CIDR is saved.</p>}</div></CardContent></Card></div>
        </TabsContent>

        <TabsContent value="workstations">
          <div className="grid lg:grid-cols-[360px_1fr] gap-6"><Card><CardHeader><CardTitle>Add shared workstation</CardTitle><CardDescription>Register the Telegram account used on a shared computer. The real employee then verifies with code and PIN.</CardDescription></CardHeader><CardContent><form className="space-y-4" onSubmit={(event) => { event.preventDefault(); mutation.mutate({ path: "/api/settings/workstations", method: "POST", body: workstationForm }); }}><div className="space-y-2"><Label>Workstation name</Label><Input value={workstationForm.name} onChange={(event) => setWorkstationForm({ ...workstationForm, name: event.target.value })} /></div><div className="space-y-2"><Label>Shared Telegram user ID</Label><Input value={workstationForm.telegramId} onChange={(event) => setWorkstationForm({ ...workstationForm, telegramId: event.target.value })} /></div><Button className="w-full"><Plus className="h-4 w-4 mr-2" />Add Workstation</Button></form></CardContent></Card><Card><CardHeader><CardTitle>Shared Telegram workstations</CardTitle></CardHeader><CardContent className="p-0"><div className="divide-y">{workstations.map((station) => <div key={station.id} className="p-4 flex items-center justify-between"><div><p className="font-medium">{station.name}</p><p className="font-mono text-xs text-muted-foreground">Telegram ID: {station.telegramId}</p></div><Switch checked={station.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/workstations/${station.id}`, method: "PATCH", body: { isActive: checked } })} /></div>)}{workstations.length === 0 && <p className="p-8 text-center text-muted-foreground">No shared workstations configured.</p>}</div></CardContent></Card></div>
        </TabsContent>

        <TabsContent value="bot">
          <Card><CardHeader><CardTitle>Telegram bot and reports</CardTitle><CardDescription>Stored secrets are never returned to the browser. Leave secret fields blank to keep the current values.</CardDescription></CardHeader><CardContent className="space-y-5 max-w-3xl">
            <div className="grid sm:grid-cols-2 gap-4"><div className="space-y-2"><Label>New bot token</Label><Input type="password" placeholder={settings.botToken ? "Token already stored" : "Paste BotFather token"} value={botForm.botToken} onChange={(event) => setBotForm({ ...botForm, botToken: event.target.value })} /></div><div className="space-y-2"><Label>New webhook secret (16+ chars)</Label><Input type="password" placeholder={settings.webhookSecret ? "Secret already stored" : "Use a long random value"} value={botForm.webhookSecret} onChange={(event) => setBotForm({ ...botForm, webhookSecret: event.target.value })} /></div></div>
            <div className="grid sm:grid-cols-2 gap-4"><div className="space-y-2"><Label>Report emails</Label><Input value={botForm.reportEmails} onChange={(event) => setBotForm({ ...botForm, reportEmails: event.target.value })} placeholder="hr@example.com, manager@example.com" /></div><div className="space-y-2"><Label>Report Telegram IDs</Label><Input value={botForm.reportTelegramIds} onChange={(event) => setBotForm({ ...botForm, reportTelegramIds: event.target.value })} /></div></div>
            <div className="space-y-2"><Label>Report cron schedule</Label><Input value={botForm.reportSchedule} onChange={(event) => setBotForm({ ...botForm, reportSchedule: event.target.value })} placeholder="0 9 * * 1" /></div>
            <div className="flex flex-wrap gap-3"><Button onClick={saveSettings}><Save className="h-4 w-4 mr-2" />Save Bot Settings</Button><Input className="max-w-xs" type="email" placeholder="Send test report to…" value={botForm.testEmail} onChange={(event) => setBotForm({ ...botForm, testEmail: event.target.value })} /><Button variant="outline" disabled={!botForm.testEmail} onClick={() => mutation.mutate({ path: "/api/settings/bot", method: "POST", body: { testEmail: botForm.testEmail } })}>Send Test</Button></div>
          </CardContent></Card>
        </TabsContent>

        <TabsContent value="groups">
          <Card><CardHeader><div className="flex items-center justify-between"><div><CardTitle>Telegram groups</CardTitle><CardDescription>Only active groups are allowed to use the bot.</CardDescription></div><Button variant="outline" onClick={() => mutation.mutate({ path: "/api/settings/groups/sync", method: "POST" })}><RefreshCw className="h-4 w-4 mr-2" />Sync</Button></div></CardHeader><CardContent className="p-0"><div className="divide-y">{groups.map((group) => <div key={group.chatId} className="p-4 flex items-center justify-between"><div><p className="font-medium">{group.title || "Unnamed group"}</p><p className="font-mono text-xs text-muted-foreground">{group.chatId}</p></div><Switch checked={group.isActive} onCheckedChange={(checked) => mutation.mutate({ path: `/api/settings/groups/${group.chatId}`, method: "PATCH", body: { isActive: checked } })} /></div>)}{groups.length === 0 && <p className="p-8 text-center text-muted-foreground">No Telegram groups detected.</p>}</div></CardContent></Card>
        </TabsContent>
      </Tabs>
    </Layout>
  );
}
