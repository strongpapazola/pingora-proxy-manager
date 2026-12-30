import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { certificateCoversHost, useCertificates } from "@/hooks/useCertificates";
import { IssueCertDialog } from "./IssueCertDialog";

interface HostCertificateSelectProps {
  domains: string[];
  value?: string | null;
  onChange: (certificate: string | null) => void;
}

export function HostCertificateSelect({ domains, value, onChange }: HostCertificateSelectProps) {
  const { t } = useTranslation();
  const { certs, isLoading, isError } = useCertificates(true);
  const [issuing, setIssuing] = useState(false);
  const id = useId();
  const matches = certs.filter(cert =>
    domains.length > 0 && domains.every(domain => certificateCoversHost(cert.domain, domain))
  );
  const savedChoiceMissing = value && !matches.some(cert => cert.domain === value);
  // Certificate choices use a prefix so the automatic value cannot collide with a hostname.
  const selection = value ? `cert:${value}` : "automatic";

  return (
    <div className="grid grid-cols-1 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Label htmlFor={id}>{t("hosts.sslCertificate")}</Label>
        <Button type="button" variant="outline" size="sm" className="max-sm:min-h-11"
          disabled={!domains.length} onClick={() => setIssuing(true)}>
          {t("hosts.issueCert")}
        </Button>
      </div>
      <Select value={selection} onValueChange={choice => onChange(choice === "automatic" ? null : choice.slice(5))}>
        <SelectTrigger id={id} aria-describedby={`${id}-help`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="automatic">{t("hosts.automaticCertificate")}</SelectItem>
          {savedChoiceMissing && <SelectItem value={selection} disabled>{value}</SelectItem>}
          {matches.map(cert => (
            <SelectItem key={cert.id} value={`cert:${cert.domain}`}>{cert.domain.split(",").join(", ")}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground" id={`${id}-help`}>
        {isError ? t("hosts.certificatesUnavailable") : t("hosts.certificateSelectionHelp")}
      </p>
      {!isError && !isLoading && domains.length > 0 && matches.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("hosts.noMatchingCertificates")}</p>
      )}
      {issuing && <IssueCertDialog domain={domains.join(", ")} open onOpenChange={setIssuing} />}
    </div>
  );
}
