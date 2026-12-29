use crate::tls_manager::{certificate_domain, wildcard_certificate};
use openssl::sha::sha256;

/// A canonical DNS name set. The CSV key is only used in SQLite and the API.
/// A single name keeps the original key, including for existing wildcard certs.
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct CertificateNames(Vec<String>);

impl CertificateNames {
    pub fn parse(input: &str) -> Result<Self, &'static str> {
        let mut names = Vec::new();
        for item in input.split(',') {
            if names.len() == 100 {
                return Err("A certificate can contain at most 100 names");
            }
            let name = certificate_domain(item.trim()).ok_or("Invalid certificate domain")?;
            let base = name.strip_prefix("*.").unwrap_or(&name);
            if name.len() > 253
                || !base
                    .rsplit_once('.')
                    .is_some_and(|(_, tld)| tld.bytes().any(|b| b.is_ascii_alphabetic()))
            {
                return Err("Expected a fully qualified DNS name");
            }
            names.push(name);
        }
        names.sort_unstable_by(|a, b| a.starts_with("*.").cmp(&b.starts_with("*.")).then(a.cmp(b)));
        names.dedup();
        if names.iter().any(|name| {
            !name.starts_with("*.")
                && wildcard_certificate(name).is_some_and(|wildcard| names.contains(&wildcard))
        }) {
            return Err("Remove names already covered by a wildcard in this request");
        }
        Ok(Self(names))
    }

    pub fn for_request(input: &str, provider_id: Option<i64>) -> Result<Self, &'static str> {
        let names = Self::parse(input)?;
        if provider_id.is_none() && names.0.iter().any(|name| name.starts_with("*.")) {
            return Err("Wildcard certificates require a DNS provider");
        }
        Ok(names)
    }

    pub fn domains(&self) -> &[String] {
        &self.0
    }

    pub fn key(&self) -> String {
        self.0.join(",")
    }

    pub fn lineage_id(&self) -> String {
        // The underscore keeps the generated name distinct from all valid DNS names.
        use std::fmt::Write;
        let mut id = String::from("ppm_");
        for byte in sha256(self.key().as_bytes()) {
            write!(id, "{byte:02x}").unwrap();
        }
        id
    }

    pub fn file_stem(&self) -> String {
        if self.0.len() == 1 && self.0[0].len() <= 251 {
            self.0[0].clone()
        } else {
            self.lineage_id()
        }
    }
}

/// Single names may also be local or manually provisioned. Never use a CSV as a path.
pub(crate) fn certificate_stem(key: &str) -> Option<String> {
    if key.contains(',') || key.len() > 251 {
        CertificateNames::parse(key)
            .ok()
            .filter(|names| names.key() == key)
            .map(|names| names.file_stem())
    } else {
        certificate_domain(key).filter(|name| name == key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_keys_are_stable_and_separate_from_paths() {
        let set =
            CertificateNames::for_request(" *.Example.COM, Example.com., EXAMPLE.com ", Some(1))
                .unwrap();
        assert_eq!(set.key(), "example.com,*.example.com");
        assert_eq!(
            set,
            CertificateNames::parse("example.com,*.example.com").unwrap()
        );
        assert_eq!(set.file_stem(), set.lineage_id());
        assert!(!set.file_stem().contains([',', '*', '/', ' ']));
        assert_ne!(
            set.file_stem(),
            CertificateNames::parse("example.com,www.example.com")
                .unwrap()
                .file_stem()
        );
        assert_eq!(certificate_stem("*.example.com").unwrap(), "*.example.com");
        assert_eq!(certificate_stem("example.com").unwrap(), "example.com");
    }

    #[test]
    fn invalid_requests_do_not_reach_certbot() {
        for bad in [
            "",
            "a.test,",
            ",a.test",
            "a.test,,b.test",
            "a.test b.test",
            "a.test,../bad",
            "https://a.test",
            "a.test:80",
            "localhost",
            "127.0.0.1",
            "*.test",
            "x.*.test",
            "*.a.test,x.a.test",
            "x..test",
            "-abc.test",
            "good.test, --help",
        ] {
            assert!(
                CertificateNames::for_request(bad, Some(1)).is_err(),
                "{bad}"
            );
        }
        assert!(CertificateNames::for_request("a.test,*.a.test", None).is_err());
        assert!(CertificateNames::for_request("a.test,b.test,c.test", None).is_ok());
        assert!(CertificateNames::parse(&vec!["a.test"; 101].join(",")).is_err());
    }
}
