import { useRef, useState } from "react";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ArrowRightLeft, CornerDownRight, EllipsisVertical, Link2, LockKeyhole, Power, ShieldAlert, ShieldCheck, SquarePen, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Host } from "@/hooks/useHosts";
import type { Cert } from "@/hooks/useCertificates";
import { automaticCertificate } from "@/lib/certificateNames";
import { EditHostDialog } from "./EditHostDialog";

interface HostsTableProps {
  hosts: Host[];
  certs: Cert[];
  certsPending: boolean;
  canManageHosts: boolean;
  onSetEnabled: (domain: string, enabled: boolean) => void;
  statusUpdating: boolean;
  onDelete: (domain: string) => void;
}

function Certificate({ cert, pending }: { cert?: Cert; pending: boolean }) {
  const { t, i18n } = useTranslation();
  const [now] = useState(() => Date.now() / 1000);
  if (pending) return <span className="text-muted-foreground">—</span>;
  if (!cert) return <span className="text-muted-foreground">{t("hosts.noCertificate")}</span>;

  const daysLeft = Math.floor((cert.expires_at - now) / 86400);
  const expiry = new Date(cert.expires_at * 1000).toLocaleDateString(i18n.resolvedLanguage);
  const Icon = daysLeft < 30 ? ShieldAlert : ShieldCheck;
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-1.5">
        <Icon className={`mt-0.5 size-4 shrink-0 ${daysLeft < 0 ? "text-destructive" : daysLeft < 30 ? "text-warning" : "text-success"}`} />
        <span className="font-mono text-[0.8125rem]" dir="ltr">{cert.domain.split(",").join(", ")}</span>
      </div>
      <p className={`text-xs ${daysLeft < 0 ? "text-destructive" : daysLeft < 30 ? "text-warning" : "text-muted-foreground"}`}>
        {daysLeft < 0 ? t("certificates.expired") : daysLeft < 30 ? t("certificates.renewSoon") : t("certificates.expires")} {expiry}
      </p>
    </div>
  );
}

function Destination({ host }: { host: Host }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold text-muted-foreground xl:hidden">{t("hosts.destination")}</p>
      <div dir="ltr" className="flex items-center gap-1.5 font-mono text-[0.8125rem]">
        {host.redirect_to ? (
          <><Link2 className="size-4 shrink-0" /><span>{host.redirect_to}</span><span className="shrink-0 text-muted-foreground">{host.redirect_status}</span></>
        ) : (
          <span><span className="text-muted-foreground">{host.scheme}://</span>{host.target}</span>
        )}
      </div>
      {!!host.locations?.length && <span className="sr-only">{t("hosts.locations")}</span>}
      {host.locations?.map(location => (
        <div key={location.path} dir="ltr" className="flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
          <CornerDownRight className="size-3.5 shrink-0" />
          <span>{location.path} → {location.target}</span>
          {location.rewrite && <ArrowRightLeft className="size-3.5 shrink-0" aria-label={t("hosts.stripPath")} />}
        </div>
      ))}
    </div>
  );
}

type HostActionsProps = Pick<HostsTableProps, "onSetEnabled" | "statusUpdating" | "onDelete"> & { host: Host };

function HostActions({ host, onSetEnabled, statusUpdating, onDelete }: HostActionsProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const enabled = host.enabled !== false;
  return (
    <>
      <Menu.Root>
        <Menu.Trigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" aria-label={`${t("hosts.actions")} · ${host.domain}`}>
            <EllipsisVertical />
          </Button>
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Content align="end" sideOffset={4} collisionPadding={10} className="floating-panel host-menu">
            <Menu.Label className="host-menu-label">
              {Number.isFinite(host.id) ? t("hosts.proxyHostNumber", { id: host.id }) : host.domain}
            </Menu.Label>
            <Menu.Item onSelect={() => setEditing(true)}>
              <SquarePen />{t("hosts.edit")}
            </Menu.Item>
            <Menu.Item disabled={statusUpdating} onSelect={() => onSetEnabled(host.domain, !enabled)}>
              <Power />{t(enabled ? "hosts.disableHost" : "hosts.enableHost")}
            </Menu.Item>
            <Menu.Separator className="my-2 border-t" />
            <Menu.Item className="data-[highlighted]:text-destructive" onSelect={() => onDelete(host.domain)}>
              <Trash2 />{t("hosts.delete")}
            </Menu.Item>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      {editing && (
        <EditHostDialog host={host} onClose={() => setEditing(false)} returnFocus={() => trigger.current?.focus()} />
      )}
    </>
  );
}

export function HostsTable({ hosts, certs, certsPending, canManageHosts, onSetEnabled, statusUpdating, onDelete }: HostsTableProps) {
  const { t } = useTranslation();
  return (
    <div className="host-list">
      <Table className="hosts-table">
        <TableHeader>
          <TableRow>
            <TableHead>{t("hosts.domain")}</TableHead>
            <TableHead>{t("hosts.destination")}</TableHead>
            <TableHead>{t("hosts.sslCertificate")}</TableHead>
            <TableHead className="w-36">{t("hosts.status")}</TableHead>
            {canManageHosts && <TableHead className="w-20"><span className="sr-only">{t("hosts.actions")}</span></TableHead>}
          </TableRow>
        </TableHeader>
        <TableBody>
          {hosts.map(host => {
            const cert = host.certificate_domain
              ? certs.find(c => c.domain === host.certificate_domain)
              : automaticCertificate(certs, host.domain);
            const enabled = host.enabled !== false;
            return (
              <TableRow key={host.id ?? host.domain}>
                <TableCell>
                  <div className="space-y-1">
                    <div className="font-mono text-sm font-medium" dir="ltr">{host.domain}</div>
                    {!!host.aliases?.length && <span className="sr-only">{t("hosts.aliases")}</span>}
                    {host.aliases?.map(alias => (
                      <div key={alias} dir="ltr" className="font-mono text-xs text-muted-foreground">{alias}</div>
                    ))}
                    {(host.ssl_forced || host.hsts_enabled || !!host.access_list_id) && (
                      <div className="host-meta">
                        {host.ssl_forced && <span>{t("hosts.httpsOnly")}</span>}
                        {host.hsts_enabled && <span>HSTS</span>}
                        {!!host.access_list_id && <span><LockKeyhole className="size-3" />ACL</span>}
                      </div>
                    )}
                  </div>
                </TableCell>
                <TableCell><Destination host={host} /></TableCell>
                <TableCell>
                  <div className="mb-1.5 text-xs font-semibold text-muted-foreground xl:hidden">{t("hosts.sslCertificate")}</div>
                  <Certificate cert={cert} pending={certsPending} />
                </TableCell>
                <TableCell className="host-status">
                  <span className={enabled ? "bg-success/10 text-success" : "bg-muted text-muted-foreground"}
                    title={enabled ? t("hosts.onlineHelp") : undefined}>
                    <span className="status-dot" />{t(enabled ? "hosts.online" : "hosts.disabled")}
                  </span>
                </TableCell>
                {canManageHosts && (
                  <TableCell className="host-actions">
                    <HostActions host={host} onSetEnabled={onSetEnabled} statusUpdating={statusUpdating} onDelete={onDelete} />
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
