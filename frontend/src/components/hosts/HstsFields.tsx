import { useId } from "react";
import { useTranslation } from "react-i18next";
import { Label } from "@/components/ui/label";

interface HstsFieldsProps {
  enabled: boolean;
  subdomains: boolean;
  onChange: (enabled: boolean, subdomains: boolean) => void;
}

export function HstsFields({ enabled, subdomains, onChange }: HstsFieldsProps) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="space-y-2 border-t pt-3">
      <div className="flex items-center gap-2">
        <input type="checkbox" id={id} className="h-4 w-4" checked={enabled}
          aria-describedby={`${id}-help`}
          onChange={event => onChange(event.target.checked, event.target.checked && subdomains)} />
        <Label htmlFor={id}>{t("hosts.hsts")}</Label>
      </div>
      <p className="text-xs text-muted-foreground" id={`${id}-help`}>{t("hosts.hstsHelp")}</p>
      <div className="flex items-center gap-2">
        <input type="checkbox" id={`${id}-subdomains`} className="h-4 w-4"
          checked={subdomains} disabled={!enabled}
          onChange={event => onChange(enabled, event.target.checked)} />
        <Label htmlFor={`${id}-subdomains`}>{t("hosts.hstsSubdomains")}</Label>
      </div>
    </div>
  );
}
