use hickory_resolver::proto::rr::{Name, RecordType};
use hickory_resolver::TokioResolver;
use serde::Serialize;
use std::net::IpAddr;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DnsAnswer {
    pub name: String,
    pub record_type: String,
    pub ttl: u32,
    pub value: String,
}

fn resolver() -> Result<TokioResolver, String> {
    TokioResolver::builder_tokio()
        .map_err(|e| format!("cannot read the system DNS configuration: {e}"))?
        .build()
        .map_err(|e| e.to_string())
}

pub async fn dns_lookup(name: &str, record_type: &str) -> Result<Vec<DnsAnswer>, String> {
    let rt: RecordType = record_type
        .to_ascii_uppercase()
        .parse()
        .map_err(|_| format!("unsupported record type {record_type}"))?;
    let r = resolver()?;
    let lookup = r.lookup(name.trim(), rt).await.map_err(|e| e.to_string())?;
    Ok(lookup
        .answers()
        .iter()
        .map(|rec| DnsAnswer {
            name: rec.name.to_string(),
            record_type: rec.record_type().to_string(),
            ttl: rec.ttl,
            value: rec.data.to_string(),
        })
        .collect())
}

pub async fn reverse_lookup(ip: &str) -> Result<Vec<String>, String> {
    let ip: IpAddr = ip
        .trim()
        .parse()
        .map_err(|_| format!("'{ip}' is not an IP address"))?;
    let r = resolver()?;
    let lookup = r
        .lookup(Name::from(ip), RecordType::PTR)
        .await
        .map_err(|e| e.to_string())?;
    Ok(lookup
        .answers()
        .iter()
        .map(|rec| rec.data.to_string())
        .collect())
}
