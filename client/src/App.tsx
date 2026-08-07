import { Switch, Route } from "wouter";
import { queryClient } from "./lib/queryClient";
import { QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { lazy, Suspense } from "react";

const NotFound = lazy(() => import("@/pages/not-found"));
const Dashboard = lazy(() => import("@/pages/Dashboard"));
const DepartmentsPage = lazy(() => import("@/pages/Departments"));
const UsersPage = lazy(() => import("@/pages/Users"));
const ReportsPage = lazy(() => import("@/pages/Reports"));
const ReportsMonthPage = lazy(() => import("@/pages/ReportsMonth"));
const SettingsPage = lazy(() => import("@/pages/Settings"));
const LoginPage = lazy(() => import("@/pages/Login"));
const ShiftsPage = lazy(() => import("@/pages/Shifts"));
const AttendancePage = lazy(() => import("@/pages/Attendance"));
import { useQuery } from "@tanstack/react-query";
import { api } from "@shared/routes";
import { useLocation } from "wouter";
import { useEffect } from "react";

function Router() {
  const [location, setLocation] = useLocation();
  const { data: user, isLoading } = useQuery<any>({
    queryKey: [api.users.me.path],
    retry: false,
  });

  useEffect(() => {
    const isPublicAttendance = location === "/attendance";
    if (!isLoading && !user && location !== "/login" && !isPublicAttendance) {
      setLocation("/login");
    }
    // If logged in and on login page, redirect to home
    if (!isLoading && user && location === "/login") {
      setLocation("/");
    }
  }, [user, isLoading, location, setLocation]);

  // Only show loading if we are still fetching auth AND not on the login page
  // If we are on the login page, we can show the login form even while checking auth (it will redirect if found)
  if (isLoading && location !== "/login" && location !== "/attendance") return <div className="flex items-center justify-center h-screen">Loading...</div>;

  return (
    <Suspense fallback={<div className="flex min-h-screen items-center justify-center">Loading…</div>}>
      <Switch>
        <Route path="/attendance" component={AttendancePage} />
        <Route path="/login" component={LoginPage} />
        <Route path="/" component={Dashboard} />
        <Route path="/departments" component={DepartmentsPage} />
        <Route path="/users" component={UsersPage} />
        <Route path="/shifts" component={ShiftsPage} />
        <Route path="/reports" component={ReportsPage} />
        <Route path="/monthreports" component={ReportsMonthPage} />
        <Route path="/settings" component={SettingsPage} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Router />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
