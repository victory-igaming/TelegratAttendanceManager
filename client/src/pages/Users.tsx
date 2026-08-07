import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Layout } from "@/components/Layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import { Pencil, Plus, Search, ShieldCheck, UserRoundCheck } from "lucide-react";

type EmployeeForm = {
  employeeCode: string;
  fullName: string;
  departmentId: string;
  email: string;
  telegramId: string;
  pin: string;
  isActive: boolean;
};

const EMPTY_FORM: EmployeeForm = {
  employeeCode: "",
  fullName: "",
  departmentId: "",
  email: "",
  telegramId: "",
  pin: "",
  isActive: true,
};

async function saveEmployee(id: number | null, form: EmployeeForm) {
  const response = await fetch(id ? `/api/users/${id}` : "/api/users", {
    method: id ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...form, departmentId: form.departmentId ? Number(form.departmentId) : null }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Unable to save employee");
  return data;
}

export default function UsersPage() {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<EmployeeForm>(EMPTY_FORM);
  const { data: users = [], isLoading } = useQuery<any[]>({ queryKey: ["/api/users"] });
  const { data: departments = [] } = useQuery<any[]>({ queryKey: ["/api/departments"] });

  const saveMutation = useMutation({
    mutationFn: () => saveEmployee(editingId, form),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setEditingId(null);
      setForm(EMPTY_FORM);
      toast({ title: "Employee saved", description: "Identity and attendance access have been updated." });
    },
    onError: (error: Error) => toast({ title: "Unable to save", description: error.message, variant: "destructive" }),
  });

  const filtered = useMemo(() => {
    const query = search.toLowerCase();
    return users.filter((user) => `${user.fullName || ""} ${user.employeeCode || ""} ${user.department || ""} ${user.username || ""}`.toLowerCase().includes(query));
  }, [users, search]);

  const editEmployee = (user: any) => {
    setEditingId(user.id);
    setForm({
      employeeCode: user.employeeCode || "",
      fullName: user.fullName || "",
      departmentId: user.departmentId ? String(user.departmentId) : "",
      email: user.email || "",
      telegramId: user.telegramId || "",
      pin: "",
      isActive: Boolean(user.isActive),
    });
  };

  return (
    <Layout title="Employees">
      <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-6">
        <Card className="h-fit">
          <CardHeader>
            <CardTitle>{editingId ? "Edit employee" : "Create employee"}</CardTitle>
            <CardDescription>Each real employee needs a unique code. A PIN is required when they use a shared Telegram workstation.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); saveMutation.mutate(); }}>
              <div className="space-y-2"><Label>Employee code</Label><Input placeholder="EMP-0042" value={form.employeeCode} onChange={(event) => setForm({ ...form, employeeCode: event.target.value.toUpperCase() })} required /></div>
              <div className="space-y-2"><Label>Full name</Label><Input value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} required /></div>
              <div className="space-y-2">
                <Label>Department</Label>
                <Select value={form.departmentId || "unassigned"} onValueChange={(value) => setForm({ ...form, departmentId: value === "unassigned" ? "" : value })}>
                  <SelectTrigger><SelectValue placeholder="Select department" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="unassigned">Unassigned — uses company defaults</SelectItem>
                    {departments.filter((department) => department.isActive || String(department.id) === form.departmentId).map((department) => (
                      <SelectItem key={department.id} value={String(department.id)}>{department.name}{department.isActive ? "" : " (Inactive)"}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">The employee receives the break types and limits configured for this department.</p>
              </div>
              <div className="space-y-2"><Label>Email</Label><Input type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></div>
              <div className="space-y-2"><Label>Personal Telegram ID</Label><Input placeholder="Optional for shared workstations" value={form.telegramId} onChange={(event) => setForm({ ...form, telegramId: event.target.value })} /></div>
              <div className="space-y-2"><Label>{editingId ? "New PIN (leave blank to keep current)" : "Shared-workstation PIN"}</Label><Input type="password" inputMode="numeric" placeholder="4–12 digits" value={form.pin} onChange={(event) => setForm({ ...form, pin: event.target.value })} /></div>
              <div className="flex items-center justify-between rounded-xl border p-3"><div><Label>Active employee</Label><p className="text-xs text-muted-foreground">Only active employees can record attendance.</p></div><Switch checked={form.isActive} onCheckedChange={(checked) => setForm({ ...form, isActive: checked })} /></div>
              <div className="flex gap-2">
                <Button className="flex-1" disabled={saveMutation.isPending}><ShieldCheck className="h-4 w-4 mr-2" />{editingId ? "Save Changes" : "Create Employee"}</Button>
                {editingId && <Button type="button" variant="outline" onClick={() => { setEditingId(null); setForm(EMPTY_FORM); }}>Cancel</Button>}
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div><CardTitle>Employee directory</CardTitle><CardDescription>{users.length} registered employee identities</CardDescription></div>
              <div className="relative sm:w-72"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" /><Input className="pl-9" placeholder="Search employees" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
            </div>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left bg-muted/30"><tr><th className="p-4">Employee</th><th className="p-4">Identity</th><th className="p-4">Department</th><th className="p-4">Status</th><th className="p-4 text-right">Action</th></tr></thead>
              <tbody className="divide-y">
                {isLoading ? <tr><td colSpan={5} className="p-10 text-center text-muted-foreground">Loading employees…</td></tr> : filtered.map((user) => (
                  <tr key={user.id} className="hover:bg-muted/20">
                    <td className="p-4"><div className="flex items-center gap-3"><div className="h-10 w-10 rounded-full bg-primary/10 text-primary flex items-center justify-center font-bold">{user.fullName?.[0] || "?"}</div><div><p className="font-medium">{user.fullName || "Unverified Telegram user"}</p><p className="text-xs text-muted-foreground">{user.employeeCode || "Employee code not assigned"}</p></div></div></td>
                    <td className="p-4"><p>{user.telegramId ? `Telegram ${user.telegramId}` : "Shared workstation login"}</p><p className="text-xs text-muted-foreground">{user.username ? `@${user.username}` : user.email || "No secondary identity"}</p></td>
                    <td className="p-4">{user.department || "—"}</td>
                    <td className="p-4"><span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${user.isActive ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>{user.isActive ? <UserRoundCheck className="h-3.5 w-3.5" /> : null}{user.isActive ? "Active" : "Awaiting approval"}</span></td>
                    <td className="p-4 text-right"><Button variant="outline" size="sm" onClick={() => editEmployee(user)}><Pencil className="h-4 w-4 mr-1" />Edit</Button></td>
                  </tr>
                ))}
                {!isLoading && filtered.length === 0 && <tr><td colSpan={5} className="p-10 text-center text-muted-foreground">No employees match this search.</td></tr>}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </Layout>
  );
}
