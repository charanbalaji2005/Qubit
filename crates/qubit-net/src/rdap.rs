//! RDAP lookups (the structured successor to WHOIS) for domains, IP
//! addresses and AS numbers. The authoritative registry is found through
//! IANA's bootstrap files (RFC 9224), so queries go straight to the
//! registry with no third-party service in between.

use crate::http::get_json;
use ipnet::IpNet;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const BOOTSTRAP: &str = "https://data.iana.org/rdap/";
const CACHE_FOR: Duration = Duration::from_secs(24 * 3600);
const MAX_BODY: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq)]
pub enum Query {
    Domain(String),
    Ip(IpAddr),
    Asn(u32),
}

pub fn classify(input: &str) -> Result<Query, String> {
    let q = input.trim().trim_end_matches('.');
    if q.is_empty() {
        return Err("enter a domain, IP address or AS number".into());
    }
    if let Ok(ip) = q.trim_matches(['[', ']']).parse::<IpAddr>() {
        return Ok(Query::Ip(ip));
    }
    let upper = q.to_ascii_uppercase();
    if let Some(n) = upper.strip_prefix("AS").and_then(|n| n.parse::<u32>().ok()) {
        return Ok(Query::Asn(n));
    }
    match url::Host::parse(q) {
        Ok(url::Host::Domain(d)) if d.contains('.') => Ok(Query::Domain(d.to_string())),
        Ok(url::Host::Domain(_)) => Err("enter a full domain such as example.com".into()),
        _ => Err(format!("{q:?} is not a domain, IP address or AS number")),
    }
}

fn cache() -> &'static Mutex<HashMap<&'static str, (Instant, Value)>> {
    static C: OnceLock<Mutex<HashMap<&'static str, (Instant, Value)>>> = OnceLock::new();
    C.get_or_init(Default::default)
}

async fn bootstrap(kind: &'static str, limit: Duration) -> Result<Value, String> {
    if let Some((at, v)) = cache().lock().unwrap_or_else(|p| p.into_inner()).get(kind) {
        if at.elapsed() < CACHE_FOR {
            return Ok(v.clone());
        }
    }
    let (_, status, v) = get_json(
        &format!("{BOOTSTRAP}{kind}.json"),
        "application/json",
        MAX_BODY,
        limit,
    )
    .await?;
    if status != 200 {
        return Err(format!("IANA's RDAP bootstrap answered {status}"));
    }
    cache()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .insert(kind, (Instant::now(), v.clone()));
    Ok(v)
}

/// `services: [[ [keys...], [urls...] ], ...]` as (keys, preferred url).
fn services(v: &Value) -> Vec<(Vec<String>, String)> {
    v["services"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| {
            let keys = s
                .get(0)?
                .as_array()?
                .iter()
                .filter_map(|k| k.as_str().map(str::to_ascii_lowercase))
                .collect();
            let urls: Vec<&str> = s
                .get(1)?
                .as_array()?
                .iter()
                .filter_map(|u| u.as_str())
                .collect();
            let url = urls
                .iter()
                .find(|u| u.starts_with("https://"))
                .or(urls.first())?
                .to_string();
            Some((keys, url))
        })
        .collect()
}

/// The registry base URL for a query, from a parsed bootstrap file.
pub fn pick_server(q: &Query, file: &Value) -> Option<String> {
    let list = services(file);
    match q {
        Query::Domain(d) => {
            // Longest matching suffix (the IANA file lists TLDs).
            let labels: Vec<&str> = d.split('.').collect();
            (0..labels.len()).find_map(|i| {
                let suffix = labels[i..].join(".");
                list.iter().find(|(k, _)| k.contains(&suffix)).map(|(_, u)| u.clone())
            })
        }
        Query::Ip(ip) => list
            .iter()
            .flat_map(|(keys, u)| keys.iter().filter_map(move |k| k.parse::<IpNet>().ok().map(|n| (n, u))))
            .filter(|(n, _)| n.contains(ip))
            .max_by_key(|(n, _)| n.prefix_len())
            .map(|(_, u)| u.clone()),
        Query::Asn(a) => list.iter().find_map(|(keys, u)| {
            keys.iter()
                .any(|k| {
                    let (lo, hi) = k.split_once('-').unwrap_or((k, k));
                    matches!((lo.parse::<u32>(), hi.parse::<u32>()), (Ok(l), Ok(h)) if (l..=h).contains(a))
                })
                .then(|| u.clone())
        }),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RdapEntity {
    pub roles: Vec<String>,
    pub name: String,
    pub handle: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RdapResult {
    pub kind: String,
    pub query: String,
    pub source: String,
    pub handle: Option<String>,
    pub name: Option<String>,
    pub status: Vec<String>,
    pub events: Vec<(String, String)>,
    pub entities: Vec<RdapEntity>,
    pub nameservers: Vec<String>,
    pub range: Option<String>,
    pub country: Option<String>,
    pub raw: String,
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::to_string)
}

/// The "fn" (full name) property of a jCard.
fn vcard_name(e: &Value) -> Option<String> {
    e["vcardArray"][1].as_array()?.iter().find_map(|p| {
        let p = p.as_array()?;
        (p.first()?.as_str()? == "fn").then(|| p.get(3)?.as_str().map(str::to_string))?
    })
}

fn entities(v: &Value, out: &mut Vec<RdapEntity>, depth: usize) {
    for e in v["entities"].as_array().into_iter().flatten() {
        out.push(RdapEntity {
            roles: e["roles"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|r| r.as_str().map(str::to_string))
                .collect(),
            name: vcard_name(e).unwrap_or_default(),
            handle: s(e, "handle").unwrap_or_default(),
        });
        if depth < 2 {
            entities(e, out, depth + 1);
        }
    }
}

pub fn summarize(q: &Query, source: String, v: &Value) -> RdapResult {
    let mut ents = Vec::new();
    entities(v, &mut ents, 0);
    let range = match (s(v, "startAddress"), s(v, "endAddress")) {
        (Some(a), Some(b)) => Some(format!("{a} – {b}")),
        _ => match (v["startAutnum"].as_u64(), v["endAutnum"].as_u64()) {
            (Some(a), Some(b)) => Some(format!("AS{a} – AS{b}")),
            _ => None,
        },
    };
    RdapResult {
        kind: match q {
            Query::Domain(_) => "domain",
            Query::Ip(_) => "ip",
            Query::Asn(_) => "autnum",
        }
        .into(),
        query: match q {
            Query::Domain(d) => d.clone(),
            Query::Ip(ip) => ip.to_string(),
            Query::Asn(a) => format!("AS{a}"),
        },
        source,
        handle: s(v, "handle"),
        name: s(v, "ldhName").or_else(|| s(v, "name")),
        status: v["status"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|x| x.as_str().map(str::to_string))
            .collect(),
        events: v["events"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| Some((s(e, "eventAction")?, s(e, "eventDate")?)))
            .collect(),
        entities: ents,
        nameservers: v["nameservers"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|n| s(n, "ldhName"))
            .collect(),
        range,
        country: s(v, "country"),
        raw: serde_json::to_string_pretty(v).unwrap_or_default(),
    }
}

pub async fn rdap_lookup(input: &str, limit: Duration) -> Result<RdapResult, String> {
    let q = classify(input)?;
    let file = match &q {
        Query::Domain(_) => "dns",
        Query::Ip(IpAddr::V4(_)) => "ipv4",
        Query::Ip(IpAddr::V6(_)) => "ipv6",
        Query::Asn(_) => "asn",
    };
    let boot = bootstrap(file, limit).await?;
    let base = pick_server(&q, &boot).ok_or_else(|| match &q {
        Query::Domain(d) => format!(
            "the registry for .{} does not offer RDAP",
            d.rsplit('.').next().unwrap_or("")
        ),
        _ => "no RDAP registry covers this address".into(),
    })?;
    let base = if base.ends_with('/') {
        base
    } else {
        format!("{base}/")
    };
    let url = match &q {
        Query::Domain(d) => format!("{base}domain/{d}"),
        Query::Ip(ip) => format!("{base}ip/{ip}"),
        Query::Asn(a) => format!("{base}autnum/{a}"),
    };
    let (source, status, v) = get_json(
        &url,
        "application/rdap+json, application/json",
        MAX_BODY,
        limit,
    )
    .await?;
    match status {
        200 => Ok(summarize(&q, source, &v)),
        404 => Err(
            "the registry has no record for this (for a domain: it is probably not registered)"
                .into(),
        ),
        429 => Err("the registry is rate-limiting requests; try again in a minute".into()),
        s => Err(format!(
            "the registry answered HTTP {s}{}",
            v.get("title")
                .and_then(Value::as_str)
                .map(|t| format!(": {t}"))
                .unwrap_or_default()
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn classifies() {
        assert_eq!(
            classify("Example.COM.").unwrap(),
            Query::Domain("example.com".into())
        );
        assert_eq!(
            classify("münchen.de").unwrap(),
            Query::Domain("xn--mnchen-3ya.de".into())
        );
        assert_eq!(
            classify("8.8.8.8").unwrap(),
            Query::Ip("8.8.8.8".parse().unwrap())
        );
        assert_eq!(
            classify("[2001:db8::1]").unwrap(),
            Query::Ip("2001:db8::1".parse().unwrap())
        );
        assert_eq!(classify("as15169").unwrap(), Query::Asn(15169));
        assert!(classify("localhost").is_err());
        assert!(classify("").is_err());
        assert!(classify("a b").is_err());
    }

    #[test]
    fn picks_the_most_specific_server() {
        let dns = json!({"services": [[["com", "net"], ["http://x/", "https://rdap.verisign.com/com/v1/"]], [["uk"], ["https://rdap.nominet.uk/uk/"]]]});
        assert_eq!(
            pick_server(&Query::Domain("a.b.com".into()), &dns).as_deref(),
            Some("https://rdap.verisign.com/com/v1/")
        );
        assert_eq!(
            pick_server(&Query::Domain("x.co.uk".into()), &dns).as_deref(),
            Some("https://rdap.nominet.uk/uk/")
        );
        assert_eq!(pick_server(&Query::Domain("x.org".into()), &dns), None);
        let ip = json!({"services": [[["8.0.0.0/8"], ["https://wide/"]], [["8.8.0.0/16"], ["https://narrow/"]]]});
        assert_eq!(
            pick_server(&Query::Ip("8.8.8.8".parse().unwrap()), &ip).as_deref(),
            Some("https://narrow/")
        );
        assert_eq!(
            pick_server(&Query::Ip("8.1.1.1".parse().unwrap()), &ip).as_deref(),
            Some("https://wide/")
        );
        let asn = json!({"services": [[["1-1876", "15169"], ["https://arin/"]]]});
        assert_eq!(
            pick_server(&Query::Asn(15169), &asn).as_deref(),
            Some("https://arin/")
        );
        assert_eq!(
            pick_server(&Query::Asn(1000), &asn).as_deref(),
            Some("https://arin/")
        );
        assert_eq!(pick_server(&Query::Asn(2000), &asn), None);
    }

    #[test]
    fn summarizes() {
        let v = json!({
            "ldhName": "EXAMPLE.COM", "handle": "2336799_DOMAIN_COM-VRSN",
            "status": ["client delete prohibited"],
            "events": [{"eventAction": "registration", "eventDate": "1995-08-14T04:00:00Z"}],
            "nameservers": [{"ldhName": "A.IANA-SERVERS.NET"}],
            "entities": [{"roles": ["registrar"], "handle": "376",
                "vcardArray": ["vcard", [["version", {}, "text", "4.0"], ["fn", {}, "text", "RESERVED-Internet Assigned Numbers Authority"]]]}]
        });
        let r = summarize(&Query::Domain("example.com".into()), "https://x".into(), &v);
        assert_eq!(r.name.as_deref(), Some("EXAMPLE.COM"));
        assert_eq!(r.events[0].0, "registration");
        assert_eq!(r.nameservers, ["A.IANA-SERVERS.NET"]);
        assert_eq!(
            r.entities[0].name,
            "RESERVED-Internet Assigned Numbers Authority"
        );
        assert_eq!(r.entities[0].roles, ["registrar"]);
    }
}
