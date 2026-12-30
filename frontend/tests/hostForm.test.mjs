import assert from "node:assert/strict";
import test from "node:test";
import { createHostDraft, hasAdvancedConfig } from "../src/lib/hostForm.ts";

test("editing starts with the saved certificate, HTTPS settings and upstream options", () => {
  const settings = {
    domain: "app.example.test",
    certificate_domain: "*.example.test",
    ssl_forced: true,
    hsts_enabled: true,
    hsts_subdomains: true,
    target: "gateway:8443,backup:8443",
    scheme: "https",
    verify_ssl: false,
    upstream_sni: "gateway.example.test",
    connection_timeout_ms: 750,
    read_timeout_ms: null,
    write_timeout_ms: null,
    max_request_body_bytes: 4096,
    redirect_to: "",
    redirect_status: 302,
    access_list_id: 3,
  };
  const host = { ...settings, id: 84, enabled: false, headers: [], locations: [] };
  assert.deepEqual(createHostDraft(host), settings);
  assert.equal(hasAdvancedConfig(host), true);
});

test("a fresh draft leaves the certificate unset and editing preserves explicit automatic selection", () => {
  const fresh = createHostDraft();
  assert.equal(fresh.domain, "");
  assert.equal(fresh.certificate_domain, undefined);
  assert.equal(fresh.ssl_forced, false);
  assert.equal(fresh.verify_ssl, true);
  assert.equal(hasAdvancedConfig(fresh), false);
  const automatic = createHostDraft({ ...fresh, certificate_domain: null });
  assert.equal(automatic.certificate_domain, null);
});
