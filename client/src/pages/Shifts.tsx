import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Layout } from "@/components/Layout";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { formatInTimeZone } from "date-fns-tz";
import { Download, Search } from "lucide-react";

export default function ShiftsPage() {
  const [date, setDate] = useState("");
  const [search, setSearch] = useState("");
  const { data: shifts = [], isLoading } = useQuery<any[]>({
    queryKey: [date ? `/api/shifts?date=${date}` : "/api/shifts"],
  });
  const { data: users = [] } = useQuery<any[]>({ queryKey: ["/api/users"] });
  const userMap = useMemo(() => new Map(users.map((user) => [user.id, user])), [users]);
  const rows = shifts.filter((shift) => {
    const user = userMap.get(shift.userId);
    const haystack = `${user?.fullName || ""} ${user?.employeeCode || ""} ${user?.department || ""}`.toLowerCase();
    return haystack.includes(search.toLowerCase());
  });

  return (
    <Layout
      title="Shift Attendance"
      actions={<Button asChild><a href="/api/export/excel"><Download className="h-4 w-4 mr-2" />Export Excel</a></Button>}
    >
      <div className="bg-card rounded-2xl border border-border/50 shadow-sm overflow-hidden">
        <div className="p-4 border-b flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1"><Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" /><Input className="pl-9" placeholder="Search employee or department" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <Input type="date" className="sm:w-52" value={date} onChange={(event) => setDate(event.target.value)} />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/30 text-left"><tr><th className="p-4">Employee</th><th className="p-4">Date</th><th className="p-4">Start</th><th className="p-4">End</th><th className="p-4">Break</th><th className="p-4">Network</th><th className="p-4">Status</th></tr></thead>
            <tbody className="divide-y">
              {isLoading ? <tr><td colSpan={7} className="p-8 text-center text-muted-foreground">Loading shifts…</td></tr> : rows.map((shift) => {
                const user = userMap.get(shift.userId);
                return <tr key={shift.id} className="hover:bg-muted/20">
                  <td className="p-4"><p className="font-medium">{user?.fullName || `Employee ${shift.userId}`}</p><p className="text-xs text-muted-foreground">{user?.employeeCode || "No code"}{user?.department ? ` · ${user.department}` : ""}</p></td>
                  <td className="p-4">{shift.date}</td>
                  <td className="p-4">{formatInTimeZone(new Date(shift.startTime), "Asia/Colombo", "h:mm a")}</td>
                  <td className="p-4">{shift.endTime ? formatInTimeZone(new Date(shift.endTime), "Asia/Colombo", "h:mm a") : <span className="text-emerald-600 font-medium">Active</span>}</td>
                  <td className="p-4"><span className={shift.totalBreakMinutes > shift.breakAllowanceMinutes ? "text-destructive font-semibold" : ""}>{shift.totalBreakMinutes} / {shift.breakAllowanceMinutes} min</span></td>
                  <td className="p-4 text-xs">Start: {shift.startNetworkVerified ? "✓" : "—"}<br />End: {shift.endNetworkVerified ? "✓" : "—"}</td>
                  <td className="p-4"><span className={`px-2 py-1 rounded-full text-xs ${shift.endTime ? "bg-slate-100 text-slate-700" : "bg-emerald-100 text-emerald-700"}`}>{shift.endTime ? "Completed" : "Working"}</span></td>
                </tr>;
              })}
              {!isLoading && rows.length === 0 && <tr><td colSpan={7} className="p-10 text-center text-muted-foreground">No shifts found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
