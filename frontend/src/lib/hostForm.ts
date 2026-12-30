import type { Host, Location } from "@/hooks/useHosts";

export const parseOptionalNumber = (value: string): number | null => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
};

export const createHostDraft = (host?: Host) => ({
  domain: host?.domain ?? "",
  target: host?.target ?? "",
  scheme: host?.scheme ?? "http",
  ssl_forced: host?.ssl_forced ?? false,
  hsts_enabled: host?.hsts_enabled,
  hsts_subdomains: host?.hsts_subdomains,
  certificate_domain: host?.certificate_domain,
  verify_ssl: host?.verify_ssl ?? true,
  upstream_sni: host?.upstream_sni ?? "",
  connection_timeout_ms: host?.connection_timeout_ms ?? null,
  read_timeout_ms: host?.read_timeout_ms ?? null,
  write_timeout_ms: host?.write_timeout_ms ?? null,
  max_request_body_bytes: host?.max_request_body_bytes ?? null,
  redirect_to: host?.redirect_to ?? "",
  redirect_status: host?.redirect_status ?? 301,
  access_list_id: host?.access_list_id ?? null,
});

export const hasAdvancedConfig = (config?: Host | Location): boolean =>
  Boolean(
    config?.connection_timeout_ms ||
      config?.read_timeout_ms ||
      config?.write_timeout_ms ||
      config?.max_request_body_bytes
  );
