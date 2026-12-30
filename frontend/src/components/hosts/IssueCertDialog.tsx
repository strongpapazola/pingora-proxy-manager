import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useDnsProviders } from "@/hooks/useDnsProviders";
import { useCertificates } from "@/hooks/useCertificates";
import { parseCertificateNames } from "@/lib/certificateNames";
import { ApiError } from "@/lib/api";
import { toast } from "sonner";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

interface IssueCertDialogProps {
  domain: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function IssueCertDialog({ domain, open, onOpenChange }: IssueCertDialogProps) {
  const { t } = useTranslation();
  const { dnsProviders } = useDnsProviders();
  const { requestCert } = useCertificates();

  const [domains, setDomains] = useState(domain ?? "");
  const [email, setEmail] = useState("");
  const [providerId, setProviderId] = useState<string>("http");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleRequest = async () => {
    const parsed = parseCertificateNames(domains, providerId !== "http");
    if (parsed.error) {
      toast.error(t(`certificates.${parsed.error}`));
      return;
    }
    if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim())) {
      toast.error(t('certificates.emailRequired'));
      return;
    }

    setIsSubmitting(true);
    try {
      await requestCert({
        domain: parsed.domain,
        email: email.trim(),
        provider_id: providerId === "http" ? undefined : Number(providerId),
      });
      toast.success(t('certificates.certRequested'));
      onOpenChange(false);
    } catch (e) {
      toast.error(t(e instanceof ApiError && e.status === 409
        ? "certificates.requestBusy" : "certificates.certRequestFailed"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{t('certificates.issueCertificateTitle')}</DialogTitle>
          <DialogDescription>
            {t('certificates.domainHelp')}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="cert-domains">{t("certificates.domainNames")}</Label>
            <Input id="cert-domains" placeholder="example.com, *.example.com"
              value={domains} onChange={event => setDomains(event.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="email">{t('certificates.emailAddress')}</Label>
            <Input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('certificates.emailPlaceholder')}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="provider">{t('certificates.validationMethod')}</Label>
            <Select value={providerId} onValueChange={setProviderId}>
              <SelectTrigger id="provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="http">{t('certificates.useHttp01')}</SelectItem>
                {dnsProviders.map((p) => (
                  <SelectItem key={p.id} value={p.id.toString()}>
                    DNS-01 ({p.name} - {p.provider_type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {t('certificates.dns01Note')}
            </p>
          </div>
        </div>
        <DialogFooter>
          <Button onClick={handleRequest} disabled={isSubmitting}>
            {isSubmitting && (
              <RefreshCw className="h-4 w-4 motion-safe:animate-spin" />
            )}
            {t('certificates.requestCertificate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
