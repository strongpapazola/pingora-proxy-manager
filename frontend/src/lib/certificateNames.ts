const normalize = (name: string) => name.trim().replace(/\.$/, "").toLowerCase();

export function certificateCoversHost(certificate: string, domain: string) {
  const host = normalize(domain);
  const firstDot = host.indexOf(".");
  return certificate.split(",").some(item => {
    const name = normalize(item);
    return host === name || (firstDot > 0 && name === `*${host.slice(firstDot)}`);
  });
}

export function automaticCertificate<T extends { domain: string }>(certs: T[], host: string) {
  const domain = normalize(host);
  const dot = domain.indexOf(".");
  const patterns = dot > 0 ? [domain, `*${domain.slice(dot)}`] : [domain];
  for (const pattern of patterns) {
    const direct = certs.find(cert => cert.domain === pattern);
    if (direct) return direct;
    const bundles = certs.filter(cert => cert.domain.split(",").includes(pattern));
    if (bundles.length) return bundles.reduce((a, b) => a.domain < b.domain ? a : b);
  }
}

export function parseCertificateNames(input: string, dns: boolean) {
  const items = input.split(",");
  if (items.length > 100) return { error: "tooManyDomains" } as const;
  const names = new Set<string>();
  for (const item of items) {
    const name = normalize(item);
    const labels = name.replace(/^\*\./, "").split(".");
    if (/[^a-zA-Z0-9*.-]/.test(item.trim()) || name.length > 253 ||
      labels.length < 2 || !/[a-z]/.test(labels.at(-1)!) ||
      labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) {
      return { error: "invalidDomains" } as const;
    }
    names.add(name);
  }
  for (const name of names) {
    if (name.startsWith("*.")) {
      if (!dns) return { error: "wildcardNote" } as const;
    } else if (names.has(`*${name.slice(name.indexOf("."))}`)) {
      return { error: "redundantDomain" } as const;
    }
  }
  return { domain: [...names].join(",") } as const;
}
