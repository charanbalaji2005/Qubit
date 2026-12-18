//! Talks to real servers, so it is ignored by default:
//! `cargo test -p qubit-net --test live -- --ignored --nocapture`

use std::time::Duration;

const T: Duration = Duration::from_secs(15);

#[tokio::test]
#[ignore]
async fn tls_http_and_rdap_against_the_internet() {
    let r = qubit_net::tls_inspect("example.com", T).await.unwrap();
    println!(
        "example.com: {} {} trusted={} leaf={} expires {} ({} days) {:?}",
        r.tls.version,
        r.tls.cipher,
        r.tls.trusted,
        r.tls.chain[0].subject,
        r.tls.chain[0].not_after,
        r.tls.chain[0].days_left,
        r.timings
    );
    assert!(r.tls.trusted);
    assert!(r.tls.chain[0]
        .sans
        .iter()
        .any(|s| s.contains("example.com")));

    let bad = qubit_net::tls_inspect("expired.badssl.com", T)
        .await
        .unwrap();
    println!(
        "expired.badssl.com: trusted={} error={:?} expired={}",
        bad.tls.trusted, bad.tls.trust_error, bad.tls.chain[0].expired
    );
    assert!(!bad.tls.trusted && bad.tls.chain[0].expired);

    let p = qubit_net::http_probe("http://example.com/", "HEAD", 5, T)
        .await
        .unwrap();
    for h in &p.hops {
        println!("{} -> {} {} ({:?})", h.url, h.status, h.reason, h.timings);
    }

    let d = qubit_net::rdap_lookup("example.com", T).await.unwrap();
    println!(
        "RDAP {} from {}: {:?} ns={:?} events={:?}",
        d.query, d.source, d.name, d.nameservers, d.events
    );
    assert!(d.name.unwrap().eq_ignore_ascii_case("example.com"));
    let ip = qubit_net::rdap_lookup("8.8.8.8", T).await.unwrap();
    println!(
        "RDAP 8.8.8.8 from {}: {:?} {:?}",
        ip.source, ip.name, ip.range
    );
    let asn = qubit_net::rdap_lookup("AS15169", T).await.unwrap();
    println!("RDAP AS15169 from {}: {:?}", asn.source, asn.name);
}
