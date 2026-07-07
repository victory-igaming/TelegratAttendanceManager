import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { AlertCircle, Building2, CheckCircle2, Clock3, Coffee, LogIn, LogOut, ShieldCheck, Wifi, WifiOff } from "lucide-react";

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData: string;
        ready: () => void;
        expand: () => void;
        close: () => void;
        colorScheme?: "light" | "dark";
      };
    };
  }
}

type AttendancePayload = {
  status: {
    user: { id: number; employeeCode?: string | null; fullName?: string | null; department?: string | null };
    state: "OFF_SHIFT" | "WORKING" | "ON_BREAK";
    shift?: { startTime: string; breakAllowanceMinutes: number } | null;
    activeBreak?: { type: string; startTime: string } | null;
    categories: Array<{ id: number; name: string; duration: number; maxOccurrences?: number | null }>;
    breakAllowanceMinutes: number;
    usedBreakMinutes: number;
    remainingBreakMinutes: number;
    exceededBreakMinutes: number;
  };
  network: {
    ipAddress: string;
    rawNetworkMatch: boolean;
    requireNetworkVerification: boolean;
    matchedNetwork?: { name: string } | null;
  };
  sharedWorkstation?: boolean;
};

async function apiCall(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "include",
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.message || "Request failed") as Error & { status?: number; data?: any };
    error.status = response.status;
    error.data = data;
    throw error;
  }
  return data;
}

function minutesLabel(minutes: number) {
  const value = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(value / 60);
  const remainder = value % 60;
  return hours ? `${hours}h ${remainder}m` : `${remainder}m`;
}

export default function AttendancePage() {
  const [payload, setPayload] = useState<AttendancePayload | null>(null);
  const [employeeCode, setEmployeeCode] = useState("");
  const [pin, setPin] = useState("");
  const [needsSharedLogin, setNeedsSharedLogin] = useState(false);
  const [workstationName, setWorkstationName] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const initData = window.Telegram?.WebApp?.initData || "";

  const authenticate = async (credentials?: { employeeCode: string; pin: string }) => {
    setLoading(true);
    setError("");
    try {
      const data = await apiCall("/api/attendance/session", { initData, ...credentials });
      setPayload(data);
      setNeedsSharedLogin(false);
    } catch (caught: any) {
      if (caught.status === 428) {
        setNeedsSharedLogin(true);
        setWorkstationName(caught.data?.workstation?.name || "Shared workstation");
      } else {
        setError(caught.message || "Authentication failed");
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    window.Telegram?.WebApp?.ready();
    window.Telegram?.WebApp?.expand();
    if (initData) authenticate();
    else {
      setLoading(false);
      setError("Open this attendance panel from the company's Telegram bot. Telegram authentication data is not available in a normal browser tab.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runAction = async (path: string, body: unknown = {}) => {
    setLoading(true);
    setError("");
    try {
      const data = await apiCall(path, body);
      if (data.status) setPayload((previous) => ({ ...(previous || data), ...data }));
      else if (data.success) {
        setPayload(null);
        setError("Shift completed successfully. You may close this window.");
      }
    } catch (caught: any) {
      setError(caught.message || "Action failed");
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    try {
      setPayload(await apiCall("/api/attendance/status"));
    } catch (caught: any) {
      setError(caught.message);
    }
  };

  if (needsSharedLogin) {
    return (
      <main className="min-h-screen bg-muted/30 p-4 flex items-center justify-center">
        <Card className="w-full max-w-md shadow-xl">
          <CardHeader>
            <div className="h-12 w-12 rounded-2xl bg-primary/10 flex items-center justify-center mb-3"><Building2 className="h-6 w-6 text-primary" /></div>
            <CardTitle>Verify the real employee</CardTitle>
            <CardDescription>{workstationName} is a shared Telegram workstation. Enter the employee who is actually beginning this shift.</CardDescription>
          </CardHeader>
          <CardContent>
            <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); authenticate({ employeeCode, pin }); }}>
              <div className="space-y-2"><Label>Employee code</Label><Input value={employeeCode} onChange={(event) => setEmployeeCode(event.target.value.toUpperCase())} autoComplete="username" required /></div>
              <div className="space-y-2"><Label>Private PIN</Label><Input type="password" inputMode="numeric" value={pin} onChange={(event) => setPin(event.target.value)} autoComplete="current-password" required /></div>
              {error && <p className="text-sm text-destructive">{error}</p>}
              <Button className="w-full" disabled={loading}><ShieldCheck className="h-4 w-4 mr-2" />Verify Employee</Button>
            </form>
          </CardContent>
        </Card>
      </main>
    );
  }

  if (!payload) {
    return (
      <main className="min-h-screen bg-muted/30 p-4 flex items-center justify-center">
        <Card className="w-full max-w-md"><CardHeader><CardTitle>Attendance Manager</CardTitle><CardDescription>{loading ? "Checking your Telegram identity…" : error}</CardDescription></CardHeader>{!loading && initData && <CardContent><Button onClick={() => authenticate()} className="w-full">Try Again</Button></CardContent>}</Card>
      </main>
    );
  }

  const { status, network } = payload;
  const networkAllowed = !network.requireNetworkVerification || network.rawNetworkMatch;
  const employeeName = status.user.fullName || status.user.employeeCode || `Employee ${status.user.id}`;

  return (
    <main className="min-h-screen bg-gradient-to-b from-primary/10 via-background to-background p-4 pb-10">
      <div className="max-w-lg mx-auto space-y-4">
        <Card className="shadow-lg border-primary/20">
          <CardHeader>
            <div className="flex items-start justify-between gap-3">
              <div><CardTitle>{employeeName}</CardTitle><CardDescription>{status.user.employeeCode}{status.user.department ? ` · ${status.user.department}` : ""}</CardDescription></div>
              <div className={`flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full ${networkAllowed ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
                {networkAllowed ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
                {networkAllowed ? (network.matchedNetwork?.name || "Network allowed") : "Outside office network"}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="rounded-2xl bg-muted/50 p-4 flex items-center gap-3">
              {status.state === "OFF_SHIFT" ? <LogOut className="h-7 w-7 text-muted-foreground" /> : status.state === "ON_BREAK" ? <Coffee className="h-7 w-7 text-orange-500" /> : <CheckCircle2 className="h-7 w-7 text-emerald-500" />}
              <div><p className="text-xs uppercase tracking-wide text-muted-foreground">Current status</p><p className="font-bold text-lg">{status.state === "OFF_SHIFT" ? "Off Shift" : status.state === "ON_BREAK" ? `On ${status.activeBreak?.type || "Break"}` : "Working"}</p></div>
            </div>

            {status.shift && (
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Allowance</p><p className="font-bold">{minutesLabel(status.breakAllowanceMinutes)}</p></div>
                <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Used</p><p className="font-bold">{minutesLabel(status.usedBreakMinutes)}</p></div>
                <div className="rounded-xl border p-3"><p className="text-xs text-muted-foreground">Remaining</p><p className={`font-bold ${status.exceededBreakMinutes > 0 ? "text-destructive" : "text-emerald-600"}`}>{status.exceededBreakMinutes > 0 ? `+${minutesLabel(status.exceededBreakMinutes)}` : minutesLabel(status.remainingBreakMinutes)}</p></div>
              </div>
            )}

            {!networkAllowed && <div className="rounded-xl border border-red-200 bg-red-50 text-red-700 p-3 flex gap-2 text-sm"><AlertCircle className="h-5 w-5 shrink-0" />Connect to an approved company Wi-Fi network before recording attendance.</div>}
            {error && <div className="rounded-xl border border-amber-200 bg-amber-50 text-amber-800 p-3 text-sm">{error}</div>}

            {status.state === "OFF_SHIFT" && <Button size="lg" className="w-full h-14" disabled={loading || !networkAllowed} onClick={() => runAction("/api/attendance/start-shift")}><LogIn className="h-5 w-5 mr-2" />Start Shift</Button>}
            {status.state === "ON_BREAK" && <Button size="lg" className="w-full h-14" disabled={loading || !networkAllowed} onClick={() => runAction("/api/attendance/end-break")}><Clock3 className="h-5 w-5 mr-2" />End {status.activeBreak?.type || "Break"}</Button>}
            {status.state === "WORKING" && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  {status.categories.map((category) => <Button key={category.id} variant="outline" className="h-16 flex-col gap-1" disabled={loading || !networkAllowed} onClick={() => runAction("/api/attendance/start-break", { categoryId: category.id })}><Coffee className="h-5 w-5" /><span>{category.name}</span><span className="text-[10px] text-muted-foreground">up to {category.duration}m</span></Button>)}
                </div>
                <Button variant="destructive" size="lg" className="w-full" disabled={loading || !networkAllowed} onClick={() => runAction("/api/attendance/end-shift")}><LogOut className="h-5 w-5 mr-2" />End Shift</Button>
              </div>
            )}
            <Button variant="ghost" className="w-full" onClick={refresh} disabled={loading}>Refresh status</Button>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
