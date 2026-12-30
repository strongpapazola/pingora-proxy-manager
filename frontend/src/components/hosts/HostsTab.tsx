import { useState, useMemo } from "react";
import { Globe2, RefreshCw, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useHosts, useDeleteHost, useSetHostEnabled } from "@/hooks/useHosts";
import { useCertificates } from "@/hooks/useCertificates";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HostsTable } from "./HostsTable";
import { AddHostDialog } from "./AddHostDialog";

export function HostsTab() {
  const { t } = useTranslation();
  const { canManageHosts } = useAuth();
  const { data: hosts, isLoading, isFetching, isError, refetch } = useHosts();
  const certificates = useCertificates();
  const refreshing = isFetching || certificates.isFetching;
  const deleteHostMutation = useDeleteHost();
  const setHostEnabled = useSetHostEnabled();

  const [status, setStatus] = useState<"all" | "enabled" | "disabled">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [isAddOpen, setIsAddOpen] = useState(false);

  const handleDeleteHost = (domain: string) => {
    if (!confirm(t('hosts.deleteConfirm', { domain }))) return;
    deleteHostMutation.mutate(domain);
  };

  const search = searchQuery.trim().toLowerCase();
  const matches = useMemo(() => (hosts ?? []).filter(host =>
    [host.domain, ...(host.aliases ?? [])].some(domain => domain.toLowerCase().includes(search))
  ), [hosts, search]);
  const enabled = matches.filter(host => host.enabled !== false).length;
  const counts = { all: matches.length, enabled, disabled: matches.length - enabled };
  const filtered = status === "all" ? matches : matches.filter(host => (host.enabled !== false) === (status === "enabled"));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="page-title">{t("hosts.title")}</h1>
        {canManageHosts && <AddHostDialog open={isAddOpen} onOpenChange={setIsAddOpen} />}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div className="host-filters" role="group" aria-label={t("hosts.status")}>
          {(["all", "enabled", "disabled"] as const).map(key => (
            <button type="button" key={key} aria-pressed={status === key} onClick={() => setStatus(key)}>
              {t(`hosts.${key}`)} {hosts && <span>{counts[key]}</span>}
            </button>
          ))}
        </div>
        <div className="flex w-full min-w-0 items-center gap-2 max-sm:order-first sm:w-72">
          <div className="relative min-w-0 flex-1">
            <Search aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input type="search" aria-label={t("hosts.searchDomains")} placeholder={t("hosts.searchDomains")}
              className="ps-9 max-sm:h-11" value={searchQuery} onChange={event => setSearchQuery(event.target.value)} />
          </div>
          <Button variant="outline" size="icon" aria-label={t("common.refresh")} title={t("common.refresh")}
            onClick={() => { void refetch(); void certificates.refetch(); }} disabled={refreshing}>
            <RefreshCw className={refreshing ? "motion-safe:animate-spin" : undefined} />
          </Button>
        </div>
      </div>
      {isError && <p role="alert" className="text-sm text-destructive">{t("hosts.loadFailed")}</p>}
      {certificates.isError && <p role="alert" className="text-sm text-destructive">{t("hosts.certificatesUnavailable")}</p>}
      {filtered.length > 0 ? (
        <HostsTable
          hosts={filtered}
          certs={certificates.certs}
          certsPending={certificates.isLoading || certificates.isError}
          canManageHosts={canManageHosts}
          onSetEnabled={(domain, enabled) => setHostEnabled.mutate({ domain, enabled })}
          statusUpdating={setHostEnabled.isPending}
          onDelete={handleDeleteHost}
        />
      ) : !isError && (
        <div className="panel flex flex-col items-center gap-3 px-4 py-14 text-center text-sm text-muted-foreground" role="status">
          <Globe2 className="size-7" />
          {t(isLoading ? "common.loading" : hosts?.length ? "hosts.noResults" : "hosts.noHosts")}
          {!!hosts?.length && (
            <Button variant="outline" onClick={() => { setSearchQuery(""); setStatus("all"); }}>
              {t("common.reset")}
            </Button>
          )}
        </div>
      )}

    </div>
  );
}
