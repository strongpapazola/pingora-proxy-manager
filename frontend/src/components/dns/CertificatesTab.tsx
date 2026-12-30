import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useDnsProviders, type CreateDnsProviderReq } from "../../hooks/useDnsProviders";
import { useCertificates, type Cert } from "../../hooks/useCertificates";
import { IssueCertDialog } from "../hosts/IssueCertDialog";
import { ApiError } from "@/lib/api";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../ui/table";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "../ui/tabs";
import { Trash2, Plus, Shield, Globe, CheckCircle, AlertTriangle } from "lucide-react";
import { toast } from "sonner";

const PROVIDER_TEMPLATES: Record<string, string> = {
  cloudflare: "dns_cloudflare_api_token = YOUR_CLOUDFLARE_API_TOKEN",
  route53: `[default]
aws_access_key_id = YOUR_ACCESS_KEY_ID
aws_secret_access_key = YOUR_SECRET_ACCESS_KEY
# aws_session_token = YOUR_SESSION_TOKEN (Optional, for temporary credentials)`,
  google: `google_cloud_dns_service_account_json = { /* YOUR GCP SERVICE ACCOUNT JSON HERE */ }`, // Note: Certbot expects JSON content directly
  digitalocean: "dns_digitalocean_api_token = YOUR_DIGITALOCEAN_API_TOKEN",
  hetzner: "dns_hetzner_api_token = YOUR_HETZNER_API_TOKEN",
};

export function CertificatesTab() {
  const { t } = useTranslation();
  
  return (
    <div className="space-y-5">
      <h1 className="page-title">{t("tabs.certificates")}</h1>
      <Tabs defaultValue="certs" className="space-y-4">
        <TabsList className="max-sm:grid max-sm:grid-cols-2">
          <TabsTrigger value="certs">{t('certificates.issuedCertificates')}</TabsTrigger>
          <TabsTrigger value="providers">{t('certificates.dnsProviders')}</TabsTrigger>
        </TabsList>
        
        <TabsContent value="certs" className="space-y-4">
          <IssuedCertificates />
        </TabsContent>
        
        <TabsContent value="providers" className="space-y-4">
          <DnsProviders />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function IssuedCertificates() {
  const { t } = useTranslation();
  const { certs, deleteCert, isDeleting, isLoading, isError } = useCertificates(true);
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const handleDelete = async (cert: Cert) => {
    if (!confirm(t("certificates.deleteCertificateConfirm", { domain: cert.domain.split(",").join(", ") }))) return;
    try {
      await deleteCert(cert.id);
      toast.success(t("certificates.certificateDeleted"));
    } catch (error) {
      const conflict = error instanceof ApiError && error.status === 409;
      toast.error(t(conflict ? "certificates.certificateInUse" : "certificates.certificateDeleteFailed"));
    }
  };

  // eslint-disable-next-line react-hooks/purity
  const now = Math.floor(Date.now() / 1000);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center">
        <div>
          <p className="text-sm text-muted-foreground">
            {t('certificates.issuedCertsDesc')}
          </p>
        </div>
        <Button onClick={() => setIsCreateOpen(true)}>
          <Plus className="h-4 w-4" /> {t('certificates.requestCertificate')}
        </Button>
        {isCreateOpen && (
          <IssueCertDialog domain={null} open={isCreateOpen} onOpenChange={setIsCreateOpen} />
        )}
      </div>

      <div className="min-w-0">
        <Table className="stacked-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t('certificates.domain')}</TableHead>
              <TableHead>{t('certificates.expires')}</TableHead>
              <TableHead>{t('certificates.status')}</TableHead>
              <TableHead>{t("certificates.usage")}</TableHead>
              <TableHead className="text-end">{t("certificates.actions")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading || isError || certs.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center h-24 text-muted-foreground">
                  {t(isLoading ? "certificates.loading" : isError ? "hosts.certificatesUnavailable" : "certificates.noCertificatesFound")}
                </TableCell>
              </TableRow>
            ) : (
              certs.map((cert) => {
                const daysLeft = Math.floor((cert.expires_at - now) / 86400);
                const isExpired = daysLeft < 0;
                const isWarning = daysLeft < 30;
                const hosts = cert.used_by ?? [];
                const inUse = hosts.length > 0;
                const deleteLabel = t("certificates.deleteCertificate", { domain: cert.domain.split(",").join(", ") });

                return (
                  <TableRow key={cert.id}>
                    <TableCell className="font-medium flex items-center gap-2">
                      <Globe className="size-4 shrink-0 text-muted-foreground" />
                      <div className="grid min-w-0 gap-1 font-mono text-[0.8125rem]">
                        {cert.domain.split(",").map(name => <span key={name}>{name}</span>)}
                      </div>
                    </TableCell>
                    <TableCell data-label={t('certificates.expires')}>
                      <span>
                        {new Date(cert.expires_at * 1000).toLocaleDateString()}{" "}
                        {!isExpired && <span className="text-muted-foreground">
                          ({daysLeft} {t('certificates.daysLeft')})
                        </span>}
                      </span>
                    </TableCell>
                    <TableCell data-label={t('certificates.status')}>
                      {isExpired ? (
                        <span className="flex items-center text-destructive gap-1">
                          <AlertTriangle className="h-4 w-4" /> {t('certificates.expired')}
                        </span>
                      ) : isWarning ? (
                        <span className="flex items-center text-warning gap-1">
                          <AlertTriangle className="h-4 w-4" /> {t('certificates.renewSoon')}
                        </span>
                      ) : (
                        <span className="flex items-center text-success gap-1">
                          <CheckCircle className="h-4 w-4" /> {t('certificates.valid')}
                        </span>
                      )}
                    </TableCell>
                    <TableCell data-label={t('certificates.usage')}>
                      <Badge className={inUse ? "bg-success/10 text-success" : "text-muted-foreground"} title={hosts.join(", ")}>
                        {inUse ? t("certificates.inUse", { count: hosts.length }) : t("certificates.notInUse")}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-end">
                      <span title={inUse ? t("certificates.certificateInUse") : deleteLabel}>
                        <Button variant="ghost" size="icon" aria-label={deleteLabel}
                          onClick={() => handleDelete(cert)} disabled={inUse || isDeleting || !cert.used_by}>
                          <Trash2 className="h-4 w-4 text-destructive" />
                        </Button>
                      </span>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

function DnsProviders() {
  const { t } = useTranslation();
  const { dnsProviders, createDnsProvider, deleteDnsProvider } = useDnsProviders();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newProvider, setNewProvider] = useState<CreateDnsProviderReq>({
    name: "",
    provider_type: "cloudflare",
    credentials: PROVIDER_TEMPLATES["cloudflare"],
  });

  const handleCreate = async () => {
    if (!newProvider.name || !newProvider.credentials) {
      toast.error(t('certificates.fillAllFields'));
      return;
    }
    try {
      await createDnsProvider(newProvider);
      toast.success(t('certificates.dnsProviderCreated'));
      setIsCreateOpen(false);
      setNewProvider({
        name: "",
        provider_type: "cloudflare",
        credentials: PROVIDER_TEMPLATES["cloudflare"],
      });
    } catch (e) {
      toast.error(t('certificates.dnsProviderCreateFailed'));
      console.error(e);
    }
  };

  const handleDelete = async (id: number) => {
    if (confirm(t('certificates.deleteDnsProviderConfirm'))) {
      try {
        await deleteDnsProvider(id);
        toast.success(t('certificates.dnsProviderDeleted'));
      } catch (e) {
        toast.error(t(e instanceof ApiError && e.status === 409
          ? "certificates.providerBusy" : "certificates.dnsProviderDeleteFailed"));
      }
    }
  };

  const handleTypeChange = (val: string) => {
    setNewProvider({
      ...newProvider,
      provider_type: val,
      credentials: PROVIDER_TEMPLATES[val] || "",
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center">
        <div>
          <p className="text-sm text-muted-foreground">
            {t('certificates.dnsProvidersDesc')}
          </p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button variant="outline">
              <Plus className="h-4 w-4" /> {t('certificates.addProvider')}
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[500px]" aria-describedby={undefined}>
            <DialogHeader>
              <DialogTitle>{t('certificates.addDnsProvider')}</DialogTitle>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="name">{t('certificates.name')}</Label>
                <Input
                  id="name"
                  placeholder={t('certificates.namePlaceholder')}
                  value={newProvider.name}
                  onChange={(e) =>
                    setNewProvider({ ...newProvider, name: e.target.value })
                  }
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="type">{t('certificates.providerType')}</Label>
                <Select
                  value={newProvider.provider_type}
                  onValueChange={handleTypeChange}
                >
                  <SelectTrigger>
                    <SelectValue placeholder={t('certificates.selectProvider')} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cloudflare">{t('certificates.cloudflare')}</SelectItem>
                    <SelectItem value="route53">{t('certificates.route53')}</SelectItem>
                    <SelectItem value="digitalocean">{t('certificates.digitalocean')}</SelectItem>
                    <SelectItem value="google">{t('certificates.googleCloudDns')}</SelectItem>
                    <SelectItem value="hetzner">{t('certificates.hetzner')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="credentials">{t('certificates.credentials')}</Label>
                <Textarea
                  id="credentials"
                  className="font-mono text-sm h-[150px]"
                  value={newProvider.credentials}
                  onChange={(e) =>
                    setNewProvider({ ...newProvider, credentials: e.target.value })
                  }
                />
                <p className="text-xs text-muted-foreground">
                  {t('certificates.credentialsNote')}
                </p>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={handleCreate}>{t('certificates.save')}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="min-w-0">
        <Table className="stacked-table">
          <TableHeader>
            <TableRow>
              <TableHead>{t('certificates.name')}</TableHead>
              <TableHead>{t('certificates.type')}</TableHead>
              <TableHead>{t('certificates.createdAt')}</TableHead>
              <TableHead className="w-[100px]">{t('certificates.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {dnsProviders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={4} className="text-center h-24 text-muted-foreground">
                  {t('certificates.noDnsProvidersFound')}
                </TableCell>
              </TableRow>
            ) : (
              dnsProviders.map((provider) => (
                <TableRow key={provider.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <Shield className="h-4 w-4 text-muted-foreground" />
                    {provider.name}
                  </TableCell>
                  <TableCell data-label={t('certificates.type')} className="capitalize">
                    {provider.provider_type}
                  </TableCell>
                  <TableCell data-label={t('certificates.createdAt')}>
                    {new Date(provider.created_at * 1000).toLocaleDateString()}
                  </TableCell>
                  <TableCell className="max-md:text-end">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={t('common.delete')}
                      onClick={() => handleDelete(provider.id)}
                    >
                      <Trash2 className="h-4 w-4 text-destructive" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
