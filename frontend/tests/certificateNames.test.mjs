import assert from "node:assert/strict";
import test from "node:test";
import {
  automaticCertificate,
  certificateCoversHost,
  parseCertificateNames,
} from "../src/lib/certificateNames.ts";

test("normalizes names and requires DNS validation for wildcards anywhere", () => {
  assert.equal(parseCertificateNames("EXAMPLE.com., *.example.com, example.com", true).domain,
    "example.com,*.example.com");
  assert.equal(parseCertificateNames("example.com,*.example.com", false).error, "wildcardNote");
  assert.equal(parseCertificateNames("a.test, b.test, c.test", false).domain, "a.test,b.test,c.test");
});

test("rejects malformed, empty, excessive and redundant entries", () => {
  for (const input of ["", "a.test,", ",a.test", "a.test,,b.test", "https://a.test", "a.test:80",
    "a.test, bad name", "a.*.test", "localhost", "127.0.0.1", "x..test", "-abc.test"]) {
    assert.equal(parseCertificateNames(input, true).error, "invalidDomains", input);
  }
  assert.equal(parseCertificateNames("*.a.test, www.a.test", true).error, "redundantDomain");
  assert.equal(parseCertificateNames(Array(101).fill("a.test").join(","), false).error, "tooManyDomains");
});

test("chooses exact names before wildcards and limits wildcard depth", () => {
  const wildcard = { domain: "*.example.test" };
  const bundle = { domain: "example.test,*.example.test" };
  const exact = { domain: "www.example.test" };
  const withExactName = { domain: "site.test,www.example.test" };
  assert.equal(certificateCoversHost(bundle.domain, "EXAMPLE.test."), true);
  assert.equal(certificateCoversHost(bundle.domain, "www.example.test"), true);
  assert.equal(certificateCoversHost(bundle.domain, "a.b.example.test"), false);
  assert.equal(automaticCertificate([bundle, wildcard], "www.example.test"), wildcard);
  assert.equal(automaticCertificate([bundle, wildcard, withExactName], "www.example.test"), withExactName);
  assert.equal(automaticCertificate([bundle, withExactName, exact], "www.example.test"), exact);
});
