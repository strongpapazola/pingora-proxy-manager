import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Plus, RefreshCw, Trash2, Globe, Server, Shield, Redo2, type LucideIcon } from "lucide-react";
import type { Host } from "@/hooks/useHosts";
import { toast } from "sonner";
import { useAddHost } from "@/hooks/useHosts";
import { useAccessLists } from "@/hooks/useAccessLists";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";
import { certificateCoversHost } from "@/hooks/useCertificates";
import { HostCertificateSelect } from "./HostCertificateSelect";
import { HstsFields } from "./HstsFields";

interface AddHostDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const Section = ({ title, icon: Icon, children, className }: { title: string, icon: LucideIcon, children: React.ReactNode, className?: string }) => (
  <div className={cn("p-4 rounded-lg border bg-muted/30 space-y-3", className)}>
    <div className="flex items-center gap-2 text-sm font-semibold text-muted-foreground border-b pb-2 mb-2">
      <Icon className="h-4 w-4" />
      {title}
    </div>
    {children}
  </div>
);

const parseOptionalNumber = (value: string): number | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

const createEmptyHostForm = (): Partial<Host> => ({
  domain: "",
  target: "",
  scheme: "http",
  ssl_forced: false,
  verify_ssl: true,
  upstream_sni: "",
  connection_timeout_ms: null,
  read_timeout_ms: null,
  write_timeout_ms: null,
  max_request_body_bytes: null,
  redirect_to: "",
  redirect_status: 301,
  access_list_id: null
});

export function AddHostDialog({ open, onOpenChange }: AddHostDialogProps) {
  const { t } = useTranslation();
  const addHostMutation = useAddHost();
  const { data: accessLists } = useAccessLists();

  const [bulkMode, setBulkMode] = useState(false);
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(false);
  const [bulkDomains, setBulkDomains] = useState("");
  const [aliasText, setAliasText] = useState("");
  const [newHost, setNewHost] = useState<Partial<Host>>(() => createEmptyHostForm());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const domains = (bulkMode ? bulkDomains.split(/[,\n]/) : [newHost.domain ?? ""])
    .map(domain => domain.trim())
    .filter(Boolean);
  const aliases = bulkMode ? [] : aliasText.split(/[,\n]/).map(domain => domain.trim()).filter(Boolean);

  const resetDialogState = () => {
    setBulkMode(false);
    setShowAdvancedConfig(false);
    setBulkDomains("");
    setAliasText("");
    setNewHost(createEmptyHostForm());
  };

  const getTargets = () => {
    if (!newHost.target) return [""];
    return newHost.target.split(',').map(t => t.trim());
  };

  const setTargets = (targets: string[]) => {
    setNewHost({ ...newHost, target: targets.join(',') });
  };

  const handleAddTarget = () => {
    const current = getTargets();
    setTargets([...current, ""]);
  };

  const handleRemoveTarget = (index: number) => {
    const current = getTargets();
    if (current.length <= 1) {
      setTargets([""]);
      return;
    }
    const next = current.filter((_, i) => i !== index);
    setTargets(next);
  };

  const handleTargetChange = (index: number, value: string) => {
    const current = getTargets();
    current[index] = value;
    setTargets(current);
  };

  const handleAddHost = async () => {
    if (domains.length === 0) {
      toast.warning(t(bulkMode ? 'hosts.bulkWarning' : 'hosts.domainRequired'));
      return;
    }
    const certificate = newHost.certificate_domain;
    if (certificate && [...domains, ...aliases].some(domain => !certificateCoversHost(certificate, domain))) {
      toast.warning(t("hosts.certificateDoesNotMatch"));
      return;
    }

    const hostPayload = {
      ...newHost,
      aliases: bulkMode ? undefined : aliases,
      target: newHost.target || "127.0.0.1:8080",
      redirect_to: newHost.redirect_to || null,
      access_list_id: newHost.access_list_id === 0 ? null : newHost.access_list_id
    };

    setIsSubmitting(true);
    const results = await Promise.allSettled(domains.map(domain =>
      addHostMutation.mutateAsync({ ...hostPayload, domain })
    ));
    setIsSubmitting(false);
    if (results.every(result => result.status === "fulfilled")) {
      resetDialogState();
      onOpenChange(false);
      if (bulkMode) toast.success(t('hosts.bulkSuccess', { count: domains.length }));
    }
  };


  return (
    <Dialog open={open} onOpenChange={(isOpen) => {
      if (!isOpen) {
        resetDialogState();
      }
      onOpenChange(isOpen);
    }}>
      <DialogTrigger asChild>
        <Button>
          <Plus className="mr-2 h-4 w-4" /> {t('hosts.addHost')}
        </Button>
      </DialogTrigger>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('hosts.addNewHost')}</DialogTitle>
          <DialogDescription>{t('hosts.addDescription')}</DialogDescription>
        </DialogHeader>
        
        <div className="flex flex-col gap-6 py-4">
          <Section title={t('hosts.general')} icon={Globe}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-start">
              <div className="grid gap-2">
                <div className="flex items-center justify-between">
                  <Label>{t('hosts.domain')}{bulkMode ? "s" : ""}</Label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setBulkMode(!bulkMode)}
                    className="text-[10px] h-6 px-2 uppercase tracking-wider font-bold"
                  >
                    {bulkMode ? t('hosts.singleMode') : t('hosts.bulkMode')}
                  </Button>
                </div>
                {bulkMode ? (
                  <Textarea
                    value={bulkDomains}
                    onChange={e => setBulkDomains(e.target.value)}
                    placeholder={t('hosts.bulkPlaceholder')}
                    rows={3}
                    className="text-sm"
                  />
                ) : (
                  <Input 
                    value={newHost.domain} 
                    onChange={e => setNewHost({...newHost, domain: e.target.value})} 
                    placeholder={t('hosts.domainPlaceholder')}
                  />
                )}
                {bulkMode && (
                  <p className="text-[10px] text-muted-foreground leading-tight">
                    {t('hosts.bulkHelp')}
                  </p>
                )}
              </div>
              {!bulkMode && (
                <div className="grid gap-2">
                  <Label htmlFor="create-host-aliases">{t("hosts.aliases")}</Label>
                  <Textarea id="create-host-aliases" rows={2} value={aliasText}
                    onChange={event => setAliasText(event.target.value)} />
                  <p className="text-xs text-muted-foreground">{t("hosts.aliasesHelp")}</p>
                </div>
              )}
            </div>
          </Section>

          <Section title={t("hosts.ssl")} icon={Shield}>
            <HostCertificateSelect
              domains={[...domains, ...aliases]}
              value={newHost.certificate_domain}
              onChange={certificate_domain => setNewHost({ ...newHost, certificate_domain })}
            />
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="ssl_forced"
                className="h-4 w-4"
                checked={newHost.ssl_forced ?? false}
                onChange={event => setNewHost({ ...newHost, ssl_forced: event.target.checked })}
              />
              <Label htmlFor="ssl_forced">{t("hosts.forceSsl")}</Label>
              <Badge variant="outline" className="text-[10px] bg-yellow-50 text-yellow-700 border-yellow-200">{t("hosts.httpsOnly")}</Badge>
            </div>
            <HstsFields enabled={newHost.hsts_enabled ?? false} subdomains={newHost.hsts_subdomains ?? false}
              onChange={(hsts_enabled, hsts_subdomains) => setNewHost({ ...newHost, hsts_enabled, hsts_subdomains })} />
          </Section>

          <Section title={t('hosts.upstream')} icon={Server}>
            <div className="grid grid-cols-1 md:grid-cols-12 gap-8">
              <div className="md:col-span-5 space-y-4">
                <div className="grid gap-2">
                  <Label>{t('hosts.scheme')}</Label>
                  <Select value={newHost.scheme} onValueChange={v => setNewHost({...newHost, scheme: v as Host["scheme"]})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="http">http://</SelectItem>
                      <SelectItem value="https">https://</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="upstream_sni" className="text-xs whitespace-nowrap">{t('hosts.upstreamSni')}</Label>
                  </div>
                  <Input 
                    id="upstream_sni"
                    value={newHost.upstream_sni || ""} 
                    onChange={e => setNewHost({...newHost, upstream_sni: e.target.value})} 
                    placeholder={getTargets()[0]?.split(':')[0] || t('hosts.upstreamSniPlaceholder')}
                    className="text-sm"
                  />
                  <p className="text-[10px] text-muted-foreground leading-tight italic">
                    {t('hosts.upstreamSniHelp')} <span className="text-blue-600 font-medium not-italic">({t('hosts.upstreamSniBadge')})</span>
                  </p>
                </div>
                <div className="flex items-center space-x-2">
                  <input 
                    type="checkbox" 
                    id="verify_ssl" 
                    className="h-3 w-3 rounded border-gray-300 text-primary focus:ring-primary"
                    checked={newHost.verify_ssl ?? true}
                    onChange={(e) => setNewHost({...newHost, verify_ssl: e.target.checked})}
                  />
                  <Label htmlFor="verify_ssl" className="cursor-pointer text-xs text-muted-foreground">
                      {t('hosts.verifySsl')}
                  </Label>
                </div>
              </div>
              
              <div className="md:col-span-7 grid gap-2">
                <div className="flex items-center justify-between">
                  <Label>{t('hosts.target')}</Label>
                  <Button type="button" variant="outline" size="sm" onClick={handleAddTarget} className="h-7 px-2 text-[10px] font-bold uppercase tracking-wider">
                    <Plus className="h-3 w-3 mr-1" /> {t('common.add')}
                  </Button>
                </div>
                <div className="space-y-2 max-h-[160px] overflow-y-auto pr-1">
                  {getTargets().map((t_val, idx) => (
                    <div key={idx} className="flex gap-2">
                      <Input 
                        value={t_val} 
                        onChange={e => handleTargetChange(idx, e.target.value)} 
                        placeholder={idx === 0 ? t('hosts.targetPlaceholder') : "10.0.0.2:8080"} 
                        className="flex-1 text-sm font-mono"
                      />
                      {getTargets().length > 1 && (
                        <Button type="button" variant="ghost" size="icon" onClick={() => handleRemoveTarget(idx)} className="h-9 w-9">
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      )}
                    </div>
                  ))}
                </div>
                <p className="text-[10px] text-muted-foreground italic">
                  {t('hosts.loadBalancingHelp')}
                </p>
              </div>
            </div>

            <div className="border-t pt-4 space-y-3">
              <div className="flex items-center space-x-2">
                <input
                  type="checkbox"
                  id="show_advanced_config"
                  className="h-4 w-4 rounded border-gray-300 text-primary focus:ring-primary"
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
                    <Label className="text-xs">{t('hosts.connectionTimeoutMs')}</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newHost.connection_timeout_ms ?? ""}
                      onChange={e => setNewHost({ ...newHost, connection_timeout_ms: parseOptionalNumber(e.target.value) })}
                      placeholder="500"
                      className="text-sm"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-xs">{t('hosts.readTimeoutMs')}</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newHost.read_timeout_ms ?? ""}
                      onChange={e => setNewHost({ ...newHost, read_timeout_ms: parseOptionalNumber(e.target.value) })}
                      placeholder="10000"
                      className="text-sm"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-xs">{t('hosts.writeTimeoutMs')}</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newHost.write_timeout_ms ?? ""}
                      onChange={e => setNewHost({ ...newHost, write_timeout_ms: parseOptionalNumber(e.target.value) })}
                      placeholder="5000"
                      className="text-sm"
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-xs">{t('hosts.maxRequestBodyBytes')}</Label>
                    <Input
                      type="number"
                      min="1"
                      value={newHost.max_request_body_bytes ?? ""}
                      onChange={e => setNewHost({ ...newHost, max_request_body_bytes: parseOptionalNumber(e.target.value) })}
                      placeholder="10485760"
                      className="text-sm"
                    />
                  </div>
                  <p className="text-[10px] text-muted-foreground italic md:col-span-2">
                    {t('hosts.advancedConfigHelp')}
                  </p>
                </div>
              )}
            </div>
          </Section>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <Section title={t('hosts.accessControl')} icon={Shield} className="h-full">
              <div className="grid gap-2">
                <Label>{t('hosts.accessList')}</Label>
                <Select value={newHost.access_list_id?.toString() || "0"} onValueChange={v => setNewHost({...newHost, access_list_id: parseInt(v)})}>
                  <SelectTrigger><SelectValue placeholder={t('hosts.publicNoAuth')} /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">{t('hosts.publicNoAuth')}</SelectItem>
                    {accessLists?.map(acl => (
                      <SelectItem key={acl.id} value={acl.id.toString()}>{acl.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </Section>

            <Section title={t('hosts.redirection')} icon={Redo2} className="h-full">
              <div className="grid gap-4">
                <div className="grid gap-2">
                  <Label className="text-xs">{t('hosts.redirectToUrl')}</Label>
                  <Input 
                    value={newHost.redirect_to || ""} 
                    onChange={e => setNewHost({...newHost, redirect_to: e.target.value})} 
                    placeholder="https://google.com" 
                    className="text-sm"
                  />
                </div>
                <div className="grid gap-2">
                  <Label className="text-xs">{t('hosts.statusCode')}</Label>
                  <Select value={newHost.redirect_status?.toString()} onValueChange={v => setNewHost({...newHost, redirect_status: parseInt(v)})}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="301">301 ({t('common.permanent')})</SelectItem>
                      <SelectItem value="302">302 ({t('common.temporary')})</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </Section>
          </div>
        </div>


        <DialogFooter className="border-t pt-4">
          <Button onClick={handleAddHost} disabled={isSubmitting} className="w-full md:w-auto px-8">
            {isSubmitting && <RefreshCw className="mr-2 h-4 w-4 animate-spin" />}
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
