import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Layout } from "@/components/Layout";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import { queryClient } from "@/lib/queryClient";
import {
  Building2,
  Check,
  Coffee,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Department = {
  id: number;
  name: string;
  description?: string | null;
  isActive: boolean;
  employeeCount: number;
};

type BreakPolicy = {
  policyId: number | null;
  departmentId: number;
  categoryId: number;
  name: string;
  icon?: string | null;
  startCommand: string;
  endCommand: string;
  countsTowardAllowance: boolean;
  globalIsActive: boolean;
  defaultDuration: number;
  defaultMaxOccurrences: number | null;
  duration: number;
  maxOccurrences: number | null;
  isActive: boolean;
};

type DepartmentForm = {
  name: string;
  description: string;
  isActive: boolean;
};

const EMPTY_FORM: DepartmentForm = {
  name: "",
  description: "",
  isActive: true,
};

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

export default function DepartmentsPage() {
  const { toast } = useToast();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<DepartmentForm>(EMPTY_FORM);
  const [policyDraft, setPolicyDraft] = useState<BreakPolicy[]>([]);

  const { data: departments = [], isLoading } = useQuery<Department[]>({
    queryKey: ["/api/departments"],
  });

  useEffect(() => {
    if (selectedId && departments.some((department) => department.id === selectedId)) return;
    setSelectedId(departments[0]?.id ?? null);
  }, [departments, selectedId]);

  const selectedDepartment = useMemo(
    () => departments.find((department) => department.id === selectedId) || null,
    [departments, selectedId],
  );

  const { data: policies = [], isFetching: policiesLoading } = useQuery<BreakPolicy[]>({
    queryKey: ["/api/departments", selectedId, "policies"],
    queryFn: () => request(`/api/departments/${selectedId}/policies`),
    enabled: Boolean(selectedId),
  });

  useEffect(() => {
    setPolicyDraft(policies.map((policy) => ({ ...policy })));
  }, [policies]);

  const departmentMutation = useMutation({
    mutationFn: ({ id, body }: { id: number | null; body: DepartmentForm }) =>
      request(id ? `/api/departments/${id}` : "/api/departments", id ? "PATCH" : "POST", body),
    onSuccess: (department: Department) => {
      queryClient.invalidateQueries({ queryKey: ["/api/departments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setSelectedId(department.id);
      setEditingId(null);
      setForm(EMPTY_FORM);
      toast({
        title: "Department saved",
        description: "Employees and break rules can now use this department.",
      });
    },
    onError: (error: Error) =>
      toast({ title: "Unable to save department", description: error.message, variant: "destructive" }),
  });

  const policyMutation = useMutation({
    mutationFn: () =>
      request(`/api/departments/${selectedId}/policies`, "PUT", {
        policies: policyDraft.map((policy) => ({
          categoryId: policy.categoryId,
          duration: policy.duration,
          maxOccurrences: policy.maxOccurrences,
          isActive: policy.isActive,
        })),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["/api/departments", selectedId, "policies"],
      });
      toast({
        title: "Break policy saved",
        description: `${selectedDepartment?.name || "Department"} employees will receive this Telegram break menu.`,
      });
    },
    onError: (error: Error) =>
      toast({ title: "Unable to save break policy", description: error.message, variant: "destructive" }),
  });

  const editDepartment = (department: Department) => {
    setSelectedId(department.id);
    setEditingId(department.id);
    setForm({
      name: department.name,
      description: department.description || "",
      isActive: department.isActive,
    });
  };

  const updatePolicy = (categoryId: number, updates: Partial<BreakPolicy>) => {
    setPolicyDraft((current) =>
      current.map((policy) =>
        policy.categoryId === categoryId ? { ...policy, ...updates } : policy,
      ),
    );
  };

  const restoreDefault = (policy: BreakPolicy) => {
    updatePolicy(policy.categoryId, {
      duration: policy.defaultDuration,
      maxOccurrences: policy.defaultMaxOccurrences,
      isActive: true,
    });
  };

  return (
    <Layout title="Departments">
      <div className="grid grid-cols-1 xl:grid-cols-[360px_1fr] gap-6">
        <Card className="h-fit xl:sticky xl:top-6">
          <CardHeader>
            <div className="h-11 w-11 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-1">
              <Building2 className="h-5 w-5" />
            </div>
            <CardTitle>{editingId ? "Edit department" : "Add department"}</CardTitle>
            <CardDescription>
              Create the department first, then assign employees and customize its break menu.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                departmentMutation.mutate({ id: editingId, body: form });
              }}
            >
              <div className="space-y-2">
                <Label>Department name</Label>
                <Input
                  placeholder="Sales"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Description</Label>
                <Textarea
                  placeholder="Optional notes about this team"
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  rows={3}
                />
              </div>
              <div className="rounded-xl border p-3 flex items-center justify-between gap-3">
                <div>
                  <Label>Active department</Label>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Inactive departments remain on existing employee records.
                  </p>
                </div>
                <Switch
                  checked={form.isActive}
                  onCheckedChange={(checked) => setForm({ ...form, isActive: checked })}
                />
              </div>
              <div className="flex gap-2">
                <Button className="flex-1" disabled={departmentMutation.isPending}>
                  {editingId ? <Save className="h-4 w-4 mr-2" /> : <Plus className="h-4 w-4 mr-2" />}
                  {editingId ? "Save Department" : "Add Department"}
                </Button>
                {editingId && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setEditingId(null);
                      setForm(EMPTY_FORM);
                    }}
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        <div className="space-y-6 min-w-0">
          <Card>
            <CardHeader className="border-b">
              <CardTitle>Department directory</CardTitle>
              <CardDescription>
                Select a department to configure which break buttons its employees see.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4">
              {isLoading ? (
                <p className="py-8 text-center text-muted-foreground">Loading departments…</p>
              ) : departments.length === 0 ? (
                <div className="py-10 text-center">
                  <Building2 className="h-10 w-10 mx-auto text-muted-foreground/50 mb-3" />
                  <p className="font-medium">No departments yet</p>
                  <p className="text-sm text-muted-foreground">Add your first department using the form.</p>
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 2xl:grid-cols-3 gap-3">
                  {departments.map((department) => {
                    const selected = department.id === selectedId;
                    return (
                      <div
                        key={department.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(department.id)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            setSelectedId(department.id);
                          }
                        }}
                        className={cn(
                          "text-left rounded-xl border p-4 transition-all hover:border-primary/50 hover:bg-primary/[0.03]",
                          selected && "border-primary bg-primary/[0.05] ring-1 ring-primary/20",
                        )}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <p className="font-semibold truncate">{department.name}</p>
                              {!department.isActive && <Badge variant="secondary">Inactive</Badge>}
                            </div>
                            <p className="text-xs text-muted-foreground mt-1 line-clamp-2 min-h-8">
                              {department.description || "No description"}
                            </p>
                          </div>
                          {selected && (
                            <span className="h-6 w-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                              <Check className="h-3.5 w-3.5" />
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between mt-4 pt-3 border-t">
                          <span className="text-xs text-muted-foreground flex items-center gap-1.5">
                            <Users className="h-3.5 w-3.5" />
                            {department.employeeCount} employee{department.employeeCount === 1 ? "" : "s"}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            onClick={(event) => {
                              event.stopPropagation();
                              editDepartment(department);
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5 mr-1" />Edit
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="border-b">
              <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <Coffee className="h-5 w-5 text-primary" />
                    <CardTitle>
                      {selectedDepartment
                        ? `${selectedDepartment.name} break policy`
                        : "Department break policy"}
                    </CardTitle>
                  </div>
                  <CardDescription className="mt-1.5 max-w-2xl">
                    Company break settings provide the initial defaults. Turn a break off here to remove it from this department&apos;s Telegram bot and Mini App menu.
                  </CardDescription>
                </div>
                <Button
                  onClick={() => policyMutation.mutate()}
                  disabled={!selectedDepartment || policiesLoading || policyMutation.isPending}
                  className="shrink-0"
                >
                  <Save className="h-4 w-4 mr-2" />Save Break Policy
                </Button>
              </div>
            </CardHeader>
            <CardContent className="p-0 overflow-x-auto">
              {!selectedDepartment ? (
                <p className="p-10 text-center text-muted-foreground">
                  Create or select a department to configure its break types.
                </p>
              ) : policiesLoading ? (
                <p className="p-10 text-center text-muted-foreground">Loading break rules…</p>
              ) : policyDraft.length === 0 ? (
                <p className="p-10 text-center text-muted-foreground">
                  No company break types are configured. Add them under Settings → Breaks.
                </p>
              ) : (
                <table className="w-full text-sm min-w-[760px]">
                  <thead className="bg-muted/30 text-left">
                    <tr>
                      <th className="p-4">Break type</th>
                      <th className="p-4 w-48">Recommended max</th>
                      <th className="p-4 w-48">Max uses per shift</th>
                      <th className="p-4 w-36">Available</th>
                      <th className="p-4 w-28 text-right">Reset</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {policyDraft.map((policy) => (
                      <tr
                        key={policy.categoryId}
                        className={cn(!policy.globalIsActive && "opacity-50 bg-muted/20")}
                      >
                        <td className="p-4">
                          <div className="flex items-start gap-3">
                            <div className="h-10 w-10 rounded-xl bg-primary/10 flex items-center justify-center text-lg shrink-0">
                              {policy.icon || "☕"}
                            </div>
                            <div>
                              <p className="font-medium">{policy.name}</p>
                              <p className="text-xs text-muted-foreground mt-0.5">
                                /{policy.startCommand} · /{policy.endCommand}
                              </p>
                              <p className="text-[11px] text-muted-foreground mt-1">
                                Company default: {policy.defaultDuration} min · {policy.defaultMaxOccurrences ? `${policy.defaultMaxOccurrences} use(s)` : "Unlimited"}
                              </p>
                              {!policy.globalIsActive && (
                                <p className="text-[11px] text-destructive mt-1">
                                  Disabled in company Settings
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-2">
                            <Input
                              type="number"
                              min={1}
                              max={480}
                              value={policy.duration}
                              disabled={!policy.globalIsActive}
                              onChange={(event) =>
                                updatePolicy(policy.categoryId, {
                                  duration: Math.max(1, Number(event.target.value) || 1),
                                })
                              }
                            />
                            <span className="text-xs text-muted-foreground">min</span>
                          </div>
                        </td>
                        <td className="p-4">
                          <Input
                            type="number"
                            min={1}
                            max={50}
                            placeholder="Unlimited"
                            value={policy.maxOccurrences ?? ""}
                            disabled={!policy.globalIsActive}
                            onChange={(event) =>
                              updatePolicy(policy.categoryId, {
                                maxOccurrences: event.target.value
                                  ? Math.max(1, Number(event.target.value))
                                  : null,
                              })
                            }
                          />
                        </td>
                        <td className="p-4">
                          <div className="flex items-center gap-2">
                            <Switch
                              checked={policy.globalIsActive && policy.isActive}
                              disabled={!policy.globalIsActive}
                              onCheckedChange={(checked) =>
                                updatePolicy(policy.categoryId, { isActive: checked })
                              }
                            />
                            <span className="text-xs font-medium">
                              {policy.globalIsActive && policy.isActive ? "Shown" : "Hidden"}
                            </span>
                          </div>
                        </td>
                        <td className="p-4 text-right">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Restore company defaults"
                            disabled={!policy.globalIsActive}
                            onClick={() => restoreDefault(policy)}
                          >
                            <RotateCcw className="h-4 w-4" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </Layout>
  );
}
