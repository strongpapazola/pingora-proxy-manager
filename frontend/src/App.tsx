import { lazy, Suspense, useState, useEffect } from "react";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import {
  Activity, Award, FileClock, Globe2, LayoutDashboard, ArrowRight, Loader2, Menu, X, Server,
  Radio, Settings2, Shield, UsersRound,
} from "lucide-react";
import * as Dialog from "@radix-ui/react-dialog";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Brand, RoutingArt } from "@/components/layout/Brand";
import { LanguageSwitcher } from "@/components/layout/LanguageSwitcher";
import { ModeToggle } from "@/components/mode-toggle";
import { UserNav } from "@/components/layout/UserNav";
import { AuthContext } from "@/hooks/useAuth";
import { useCurrentUser } from "@/hooks/useUsers";
import { api } from "@/lib/api";

const DashboardTab = lazy(() => import("@/components/dashboard/DashboardTab").then(m => ({ default: m.DashboardTab })));
const HostsTab = lazy(() => import("@/components/hosts/HostsTab").then(m => ({ default: m.HostsTab })));
const StreamsTab = lazy(() => import("@/components/streams/StreamsTab").then(m => ({ default: m.StreamsTab })));
const LogsTab = lazy(() => import("@/components/dashboard/LogsTab").then(m => ({ default: m.LogsTab })));
const SettingsTab = lazy(() => import("@/components/dashboard/SettingsTab").then(m => ({ default: m.SettingsTab })));
const AccessListsTab = lazy(() => import("@/components/access/AccessListsTab").then(m => ({ default: m.AccessListsTab })));
const UsersTab = lazy(() => import("@/components/users/UsersTab").then(m => ({ default: m.UsersTab })));
const AuditLogsTab = lazy(() => import("@/components/audit/AuditLogsTab").then(m => ({ default: m.AuditLogsTab })));
const CertificatesTab = lazy(() => import("@/components/dns/CertificatesTab").then(m => ({ default: m.CertificatesTab })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function App() {
  const { t } = useTranslation();
  const [token, setToken] = useState<string | null>(api.getToken());
  
  // Login State
  const [loginId, setLoginId] = useState("");
  const [loginPw, setLoginPw] = useState("");
  const [loginLoading, setLoginLoading] = useState(false);

  useEffect(() => {
    const syncSession = (event: StorageEvent) => {
      if ((event.key === "token" || event.key === null) && api.getToken() !== token) {
        queryClient.clear();
        window.location.reload();
      }
    };
    window.addEventListener("storage", syncSession);
    return () => window.removeEventListener("storage", syncSession);
  }, [token]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginLoading(true);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: loginId, password: loginPw }),
      });
      
      if (res.ok) {
        const data = await res.json();
        queryClient.clear();
        setLoginPw("");
        api.setToken(data.token);
        setToken(data.token);
        toast.success(t('login.welcomeBack', { username: loginId }));
      } else {
        toast.error(t('login.invalidCredentials'));
      }
    } catch {
      toast.error(t('login.serverError'));
    } finally {
      setLoginLoading(false);
    }
  };

  const handleLogout = () => {
    api.removeToken();
    queryClient.clear();
    setLoginId("");
    setLoginPw("");
    setToken(null);
    toast.info(t('login.loggedOut'));
  };

  if (!token) {
    return (
      <main className="sign-in">
        <div className="sign-in-brand">
          <Brand />
          <RoutingArt />
        </div>
        <div className="sign-in-controls">
          <ModeToggle />
          <LanguageSwitcher />
        </div>
        <div className="sign-in-body">
          <h1 className="page-title">{t('login.signIn')}</h1>
          <p className="mt-2 mb-8 text-sm text-muted-foreground">{t('app.subtitle')}</p>
          <form onSubmit={handleLogin} className="grid gap-5">
            <div className="grid gap-2">
              <Label htmlFor="username">{t('login.username')}</Label>
              <Input id="username" className="h-11" autoComplete="username" autoCapitalize="none" required
                value={loginId} onChange={(e) => setLoginId(e.target.value)} disabled={loginLoading} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="password">{t('login.password')}</Label>
              <Input id="password" className="h-11" type="password" autoComplete="current-password" required
                value={loginPw} onChange={(e) => setLoginPw(e.target.value)} disabled={loginLoading} />
            </div>
            <Button type="submit" className="mt-2 h-11" disabled={loginLoading}>
              {loginLoading ? <><Loader2 className="motion-safe:animate-spin" />{t("common.loading")}</> :
                <>{t('login.signIn')}<ArrowRight className="rtl:rotate-180" /></>}
            </Button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <QueryClientProvider client={queryClient}>
      <MainLayout onLogout={handleLogout} />
      <ReactQueryDevtools initialIsOpen={false} />
    </QueryClientProvider>
  );
}

// --- Main Layout Component ---

function MainLayout({ onLogout }: { onLogout: () => void }) {
  const { t } = useTranslation();
  const { data: user, isLoading: userLoading } = useCurrentUser();
  const [activeTab, setActiveTab] = useState("dashboard");
  const isAdmin = user?.role === "admin";
  const canManageHosts = user?.role === "admin" || user?.role === "operator";
  const [drawer, setDrawer] = useState(false);
  const sections = [
    { id: "dashboard", label: t("tabs.dashboard"), group: t("app.traffic"), icon: LayoutDashboard },
    { id: "hosts", label: t("hosts.title"), group: t("app.traffic"), icon: Globe2, Panel: HostsTab },
    { id: "streams", label: t("tabs.streams"), group: t("app.traffic"), icon: Radio, Panel: StreamsTab },
    { id: "access", label: t("tabs.accessLists"), group: t("app.security"), icon: Shield, Panel: AccessListsTab },
    { id: "certs", label: t("tabs.certificates"), group: t("app.security"), icon: Award, Panel: CertificatesTab, visible: canManageHosts },
    { id: "users", label: t("tabs.users"), group: t("app.security"), icon: UsersRound, Panel: UsersTab, visible: isAdmin },
    { id: "audit", label: t("tabs.auditLogs"), group: t("app.system"), icon: FileClock, Panel: AuditLogsTab },
    { id: "logs", label: t("tabs.logs"), group: t("app.system"), icon: Activity, Panel: LogsTab, visible: canManageHosts },
    { id: "settings", label: t("tabs.settings"), group: t("app.system"), icon: Settings2, Panel: SettingsTab, visible: isAdmin },
  ].filter(section => section.visible !== false);
  const active = sections.find(item => item.id === activeTab) ?? sections[0];
  const ActivePanel = active.Panel;
  const navigate = (id: string) => {
    setDrawer(false);
    setActiveTab(id);
    if (id !== active.id) window.scrollTo(0, 0);
  };

  const sidebar = (
    <>
      <Brand />
      <nav aria-label={t("app.navigation")} className="sidebar-nav">
        {[...new Set(sections.map(item => item.group))].map(group => (
          <section key={group}>
            <h2 className="section-label">{group}</h2>
            {sections.filter(item => item.group === group).map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" className="sidebar-link"
                aria-current={active.id === id ? "page" : undefined} onClick={() => navigate(id)}>
                <Icon aria-hidden="true" />{label}
              </button>
            ))}
          </section>
        ))}
      </nav>
      <UserNav user={user} onLogout={onLogout} />
    </>
  );

  return (
    <AuthContext.Provider value={{ user, isAdmin, canManageHosts, isLoading: userLoading }}>
      <div className="app-shell">
        <aside className="app-sidebar hidden lg:flex">{sidebar}</aside>
        <div className="min-w-0">
          <header className="app-topbar">
            <Dialog.Root open={drawer} onOpenChange={setDrawer}>
              <Dialog.Trigger asChild>
                <Button variant="ghost" size="icon" className="lg:hidden" aria-label={t("app.navigation")}>
                  <Menu />
                </Button>
              </Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="overlay fixed inset-0 z-40 bg-black/45" />
                <Dialog.Content className="app-sidebar drawer" aria-describedby={undefined}>
                  <Dialog.Title className="sr-only">{t("app.navigation")}</Dialog.Title>
                  <Dialog.Close asChild>
                    <Button variant="ghost" size="icon" className="absolute end-3 top-4" aria-label={t("common.close")}><X /></Button>
                  </Dialog.Close>
                  {sidebar}
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            <div className="lg:hidden"><Brand compact /></div>
            <div className="hidden min-w-0 items-center gap-2.5 text-muted-foreground lg:flex">
              <Server className="size-4 shrink-0" />
              <span className="truncate font-mono text-xs" title={window.location.host}>{window.location.host}</span>
            </div>
            <div className="ms-auto flex items-center gap-1">
              <LanguageSwitcher />
              <ModeToggle />
            </div>
          </header>
          <main className="app-content" aria-label={active.label}>
            <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">{t("common.loading")}</p>}>
              {ActivePanel ? <ActivePanel /> : <DashboardTab onOpenHosts={() => navigate("hosts")} />}
            </Suspense>
          </main>
        </div>
      </div>
    </AuthContext.Provider>
  );
}

export default App;
