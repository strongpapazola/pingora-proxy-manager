import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Plus, RefreshCw, Trash2, Globe, Server, Shield, Redo2 } from "lucide-react";
import { toast } from "sonner";
import { useSaveHost, type Host } from "@/hooks/useHosts";
import { useAccessLists } from "@/hooks/useAccessLists";
import { useTranslation } from "react-i18next";
import { createHostDraft, hasAdvancedConfig, parseOptionalNumber } from "@/lib/hostForm";
import { HostSection } from "./HostSection";
import { certificateCoversHost } from "@/hooks/useCertificates";
import { HostCertificateSelect } from "./HostCertificateSelect";
import { HstsFields } from "./HstsFields";

interface HostSettingsFormProps {
  host?: Host;
  onSaved: () => void;
}

export function HostSettingsForm({ host, onSaved }: HostSettingsFormProps) {
  const { t } = useTranslation();
  const saveHost = useSaveHost();
  const { data: accessLists } = useAccessLists();
  const [draft, setDraft] = useState(() => createHostDraft(host));
  const [aliasText, setAliasText] = useState(() => (host?.aliases ?? []).join("\n"));
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkDomains, setBulkDomains] = useState("");
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(() => hasAdvancedConfig(host));
  const [isSubmitting, setIsSubmitting] = useState(false);

  const domains = (bulkMode ? bulkDomains.split(/[,\n]/) : [draft.domain])
    .map(domain => domain.trim()).filter(Boolean);
  const aliases = bulkMode ? [] : aliasText.split(/[,\n]/).map(domain => domain.trim()).filter(Boolean);
  const targets = draft.target.split(",").map(target => target.trim());
  const setTargets = (next: string[]) => setDraft({ ...draft, target: next.join(",") });

  const handleSave = async () => {
    if (domains.length === 0) {
      toast.warning(t(bulkMode ? "hosts.bulkWarning" : "hosts.domainRequired"));
      return;
    }
    const certificate = draft.certificate_domain;
    if (certificate && [...domains, ...aliases].some(domain => !certificateCoversHost(certificate, domain))) {
      toast.warning(t("hosts.certificateDoesNotMatch"));
      return;
    }

    const payload = {
      ...draft,
      aliases: bulkMode ? undefined : aliases,
      target: host ? draft.target : draft.target || "127.0.0.1:8080",
      redirect_to: draft.redirect_to || null,
      access_list_id: draft.access_list_id || null,
    };
    setIsSubmitting(true);
    const results = await Promise.allSettled(domains.map(domain =>
      saveHost.mutateAsync({ ...payload, domain })
    ));
    setIsSubmitting(false);
    if (results.some(result => result.status === "rejected")) return;

    toast.success(bulkMode
      ? t("hosts.bulkSuccess", { count: domains.length })
      : t(host ? "hosts.hostUpdated" : "hosts.hostAdded"));
    onSaved();
  };

  return (
    <>
      <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
        <HostSection title={t('hosts.general')} icon={Globe}>
          <div className="grid grid-cols-1 items-start gap-4 md:grid-cols-2 md:gap-6">
            <div className="grid grid-cols-1 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Label htmlFor="host-domain">{t(bulkMode ? 'certificates.domainNames' : 'hosts.domain')}</Label>
                {!host && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setBulkMode(!bulkMode)}
                    className="h-auto min-h-10 whitespace-normal px-2 text-primary sm:min-h-7"
                  >
                    {bulkMode ? t('hosts.singleMode') : t('hosts.bulkMode')}
                  </Button>
                )}
              </div>
              {bulkMode ? (
                <Textarea
                  id="host-domain"
                  value={bulkDomains}
                  onChange={e => setBulkDomains(e.target.value)}
                  placeholder={t('hosts.bulkPlaceholder')}
                  rows={3}
                />
              ) : (
                <Input
                  id="host-domain"
                  readOnly={!!host}
                  className={host ? "bg-muted font-mono" : undefined}
                  value={draft.domain}
                  onChange={e => setDraft({...draft, domain: e.target.value})}
                  placeholder={t('hosts.domainPlaceholder')}
                />
              )}
              {bulkMode && (
                <p className="text-xs text-muted-foreground leading-tight">
                  {t('hosts.bulkHelp')}
                </p>
              )}
            </div>
            {!bulkMode && (
              <div className="grid grid-cols-1 gap-2">
                <Label htmlFor="host-aliases">{t("hosts.aliases")}</Label>
                <Textarea id="host-aliases" rows={2} value={aliasText}
                  onChange={event => setAliasText(event.target.value)} />
                <p className="text-xs text-muted-foreground">{t("hosts.aliasesHelp")}</p>
              </div>
            )}
          </div>
        </HostSection>

        <HostSection title={t("hosts.ssl")} icon={Shield}>
          <HostCertificateSelect
            domains={[...domains, ...aliases]}
            value={draft.certificate_domain}
            onChange={certificate_domain => setDraft({ ...draft, certificate_domain })}
          />
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="checkbox"
              id="ssl_forced"
              className="h-4 w-4"
              checked={draft.ssl_forced ?? false}
              onChange={event => setDraft({ ...draft, ssl_forced: event.target.checked })}
            />
            <Label htmlFor="ssl_forced">{t("hosts.forceSsl")}</Label>
            <Badge variant="outline" className="text-xs text-muted-foreground">{t("hosts.httpsOnly")}</Badge>
          </div>
          <HstsFields enabled={draft.hsts_enabled ?? false} subdomains={draft.hsts_subdomains ?? false}
            onChange={(hsts_enabled, hsts_subdomains) => setDraft({ ...draft, hsts_enabled, hsts_subdomains })} />
        </HostSection>

        <HostSection title={t('hosts.upstream')} icon={Server}>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
            <div className="md:col-span-5 space-y-4">
              <div className="grid gap-2">
                <Label htmlFor="host-scheme">{t('hosts.scheme')}</Label>
                <Select value={draft.scheme} onValueChange={v => setDraft({...draft, scheme: v as Host["scheme"]})}>
                  <SelectTrigger id="host-scheme"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="http">http://</SelectItem>
                    <SelectItem value="https">https://</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="upstream_sni" className="text-xs">{t('hosts.upstreamSni')}</Label>
                <Input
                  id="upstream_sni"
                  value={draft.upstream_sni || ""}
                  onChange={e => setDraft({...draft, upstream_sni: e.target.value})}
                  placeholder={targets[0]?.split(':')[0] || t('hosts.upstreamSniPlaceholder')}
                />
                <p className="text-xs text-muted-foreground">
                  {t('hosts.upstreamSniHelp')} <span className="text-foreground font-medium">({t('hosts.upstreamSniBadge')})</span>
                </p>
              </div>
              <div className="flex items-center space-x-2">
                <input
                  type="checkbox"
                  id="verify_ssl"
                  className="size-4 shrink-0 rounded border-input text-primary focus:ring-primary"
                  checked={draft.verify_ssl ?? true}
                  onChange={(e) => setDraft({...draft, verify_ssl: e.target.checked})}
                />
                <Label htmlFor="verify_ssl" className="cursor-pointer text-xs text-muted-foreground">
                    {t('hosts.verifySsl')}
                </Label>
              </div>
            </div>

            <div className="md:col-span-7 grid grid-cols-1 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <Label htmlFor="host-target-0">{t('hosts.target')}</Label>
                <Button type="button" variant="outline" size="sm" onClick={() => setTargets([...targets, ""])} className="h-auto min-h-10 sm:min-h-7 whitespace-normal px-2 text-xs font-bold">
                  <Plus className="h-3 w-3 me-1" /> {t('common.add')}
                </Button>
              </div>
              <div className="space-y-2 max-h-[160px] overflow-y-auto overscroll-contain p-0.5">
                {targets.map((target, idx) => (
                  <div key={idx} className="flex gap-2">
                    <Input
                      id={`host-target-${idx}`}
                      aria-label={`${t('hosts.target')} ${idx + 1}`}
                      value={target}
                      onChange={e => setTargets(targets.map((item, i) => i === idx ? e.target.value : item))}
                      placeholder={idx === 0 ? t('hosts.targetPlaceholder') : "10.0.0.2:8080"}
                      className="min-w-0 flex-1 font-mono max-sm:h-11"
                    />
                    {targets.length > 1 && (
                      <Button type="button" variant="ghost" size="icon" onClick={() => setTargets(targets.filter((_, i) => i !== idx))}
                        aria-label={`${t("common.delete")} ${t("hosts.target")} ${idx + 1}`} className="shrink-0 max-sm:size-11">
                        <Trash2 className="h-4 w-4 text-destructive" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">
                {t('hosts.loadBalancingHelp')}
              </p>
            </div>
          </div>

          <div className="border-t pt-4 space-y-3">
            <div className="flex items-center space-x-2">
              <input
                type="checkbox"
                id="show_advanced_config"
                className="size-4 shrink-0 rounded border-input text-primary focus:ring-primary"
                checked={showAdvancedConfig}
                onChange={(e) => setShowAdvancedConfig(e.target.checked)}
              />
              <Label htmlFor="show_advanced_config" className="cursor-pointer text-xs font-medium">
                {t('hosts.showAdvancedConfig')}
              </Label>
            </div>

            {showAdvancedConfig && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="host-connection-timeout" className="text-xs">{t('hosts.connectionTimeoutMs')}</Label>
                  <Input
                    id="host-connection-timeout"
                    type="number"
                    min="1"
                    value={draft.connection_timeout_ms ?? ""}
                    onChange={e => setDraft({ ...draft, connection_timeout_ms: parseOptionalNumber(e.target.value) })}
                    placeholder="500"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="host-read-timeout" className="text-xs">{t('hosts.readTimeoutMs')}</Label>
                  <Input
                    id="host-read-timeout"
                    type="number"
                    min="1"
                    value={draft.read_timeout_ms ?? ""}
                    onChange={e => setDraft({ ...draft, read_timeout_ms: parseOptionalNumber(e.target.value) })}
                    placeholder="10000"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="host-write-timeout" className="text-xs">{t('hosts.writeTimeoutMs')}</Label>
                  <Input
                    id="host-write-timeout"
                    type="number"
                    min="1"
                    value={draft.write_timeout_ms ?? ""}
                    onChange={e => setDraft({ ...draft, write_timeout_ms: parseOptionalNumber(e.target.value) })}
                    placeholder="5000"
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="host-max-request-body" className="text-xs">{t('hosts.maxRequestBodyBytes')}</Label>
                  <Input
                    id="host-max-request-body"
                    type="number"
                    min="1"
                    value={draft.max_request_body_bytes ?? ""}
                    onChange={e => setDraft({ ...draft, max_request_body_bytes: parseOptionalNumber(e.target.value) })}
                    placeholder="10485760"
                  />
                </div>
                <p className="text-xs text-muted-foreground md:col-span-2">
                  {t('hosts.advancedConfigHelp')}
                </p>
              </div>
            )}
          </div>
        </HostSection>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <HostSection title={t('hosts.accessControl')} icon={Shield} className="h-full">
            <div className="grid gap-2">
              <Label htmlFor="host-access-list">{t('hosts.accessList')}</Label>
              <Select value={draft.access_list_id?.toString() || "0"} onValueChange={v => setDraft({...draft, access_list_id: parseInt(v)})}>
                <SelectTrigger id="host-access-list"><SelectValue placeholder={t('hosts.publicNoAuth')} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">{t('hosts.publicNoAuth')}</SelectItem>
                  {accessLists?.map(acl => (
                    <SelectItem key={acl.id} value={acl.id.toString()}>{acl.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </HostSection>

          <HostSection title={t('hosts.redirection')} icon={Redo2} className="h-full">
            <div className="grid gap-4">
              <div className="grid gap-2">
                <Label htmlFor="host-redirect" className="text-xs">{t('hosts.redirectToUrl')}</Label>
                <Input
                  id="host-redirect"
                  value={draft.redirect_to || ""}
                  onChange={e => setDraft({...draft, redirect_to: e.target.value})}
                  placeholder="https://google.com"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="host-status-code" className="text-xs">{t('hosts.statusCode')}</Label>
                <Select value={draft.redirect_status?.toString()} onValueChange={v => setDraft({...draft, redirect_status: parseInt(v)})}>
                  <SelectTrigger id="host-status-code"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="301">301 ({t('common.permanent')})</SelectItem>
                    <SelectItem value="302">302 ({t('common.temporary')})</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </HostSection>
        </div>
      </div>

      <DialogFooter className="border-t pt-4">
        <Button onClick={handleSave} disabled={isSubmitting} className="w-full md:w-auto px-8 max-sm:min-h-11">
          {isSubmitting && <RefreshCw className="h-4 w-4 motion-safe:animate-spin" />}
          {t(host ? "common.saveChanges" : "common.save")}
        </Button>
      </DialogFooter>
    </>
  );
}
