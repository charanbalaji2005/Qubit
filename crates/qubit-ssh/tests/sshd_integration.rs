//! End-to-end tests against a real OpenSSH server started on a random
//! loopback port. Skipped (with a message) when `sshd` is unavailable or the
//! test is not running as root (sshd privilege separation needs it).
//!
//! Run locally: `sudo -E cargo test -p qubit-ssh --test sshd_integration`

use qubit_core::{metrics, TermEvent, TermSize};
use qubit_ssh::tunnel;
use qubit_ssh::{AuthSecret, ConnectOptions, KnownHosts, SshClient, SshError};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

struct Sshd {
    child: Child,
    port: u16,
    dir: tempfile::TempDir,
}

impl Drop for Sshd {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn sshd_path() -> Option<PathBuf> {
    ["/usr/sbin/sshd", "/usr/bin/sshd", "/usr/local/sbin/sshd"]
        .iter()
        .map(PathBuf::from)
        .find(|p| p.exists())
}

fn keygen(path: &Path, passphrase: &str) {
    let ok = Command::new("ssh-keygen")
        .args(["-q", "-t", "ed25519", "-N", passphrase, "-f"])
        .arg(path)
        .status()
        .expect("ssh-keygen")
        .success();
    assert!(ok);
}

fn free_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn start_sshd() -> Option<Sshd> {
    let sshd = sshd_path()?;
    // SAFETY-free check for root without libc: `id -u`.
    let uid = Command::new("id").arg("-u").output().ok()?;
    if String::from_utf8_lossy(&uid.stdout).trim() != "0" {
        return None;
    }
    let _ = std::fs::create_dir_all("/run/sshd");
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    keygen(&d.join("host_ed25519"), "");
    keygen(&d.join("client"), "");
    keygen(&d.join("client_enc"), "s3cret");
    keygen(&d.join("other"), "");
    let mut auth = std::fs::read_to_string(d.join("client.pub")).unwrap();
    auth.push_str(&std::fs::read_to_string(d.join("client_enc.pub")).unwrap());
    std::fs::write(d.join("authorized_keys"), auth).unwrap();
    let port = free_port();
    let cfg = format!(
        "Port {port}\nListenAddress 127.0.0.1\nHostKey {d}/host_ed25519\nPidFile {d}/sshd.pid\n\
AuthorizedKeysFile {d}/authorized_keys\nPasswordAuthentication no\nKbdInteractiveAuthentication no\n\
PubkeyAuthentication yes\nPermitRootLogin yes\nStrictModes no\nUsePAM no\nAllowTcpForwarding yes\n\
Subsystem sftp internal-sftp\nLogLevel ERROR\n",
        d = d.display()
    );
    std::fs::write(d.join("sshd_config"), cfg).unwrap();
    let child = Command::new(sshd)
        .args(["-D", "-e", "-f"])
        .arg(d.join("sshd_config"))
        .stdout(Stdio::null())
        .stderr(Stdio::inherit())
        .spawn()
        .ok()?;
    for _ in 0..50 {
        if std::net::TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return Some(Sshd { child, port, dir });
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    None
}

fn user() -> String {
    std::env::var("USER").unwrap_or_else(|_| "root".into())
}

fn opts(port: u16, key: &Path, passphrase: Option<&str>) -> ConnectOptions {
    ConnectOptions {
        host: "127.0.0.1".into(),
        port,
        username: user(),
        auth: AuthSecret::PrivateKey {
            path: key.to_path_buf(),
            passphrase: passphrase.map(Into::into),
        },
        keepalive_secs: 15,
        timeout_secs: 10,
        jump: None,
    }
}

async fn echo_server() -> std::net::SocketAddr {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut s, _)) = l.accept().await else {
                break;
            };
            tokio::spawn(async move {
                let mut b = [0u8; 1024];
                while let Ok(n) = s.read(&mut b).await {
                    if n == 0 || s.write_all(&b[..n]).await.is_err() {
                        break;
                    }
                }
            });
        }
    });
    addr
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn end_to_end_against_openssh() {
    let Some(sshd) = start_sshd() else {
        eprintln!("SKIPPED: sshd not available or not running as root");
        return;
    };
    let d = sshd.dir.path().to_path_buf();
    let known = Arc::new(KnownHosts::new(d.join("qubit_known_hosts"), None));

    // 1. Unknown host key is reported with the real fingerprint, never auto-trusted.
    let err = SshClient::connect(
        opts(sshd.port, &d.join("client"), None),
        known.clone(),
        None,
    )
    .await
    .err()
    .expect("must not connect to an untrusted host");
    let info = match &err {
        SshError::HostKeyUnknown(i) => (**i).clone(),
        other => panic!("expected HostKeyUnknown, got {other:?}"),
    };
    let fp = Command::new("ssh-keygen")
        .arg("-lf")
        .arg(d.join("host_ed25519.pub"))
        .output()
        .unwrap();
    assert!(
        String::from_utf8_lossy(&fp.stdout).contains(&info.fingerprint),
        "fingerprint mismatch"
    );

    // 2. Trust it, then connect with key auth.
    known
        .trust(&info.host, info.port, &info.public_key)
        .unwrap();
    let c = SshClient::connect(
        opts(sshd.port, &d.join("client"), None),
        known.clone(),
        None,
    )
    .await
    .expect("connect after trust");

    // 3. exec with stdout, stderr and exit status.
    let out = c
        .exec(
            "echo hi; echo err >&2; exit 4",
            Duration::from_secs(10),
            1 << 20,
        )
        .await
        .unwrap();
    assert_eq!(out.stdout, "hi\n");
    assert_eq!(out.stderr, "err\n");
    assert_eq!(out.exit_code, Some(4));

    // 4. keepalive RTT
    let rtt = c.ping().await.unwrap();
    assert!(rtt < Duration::from_secs(5));

    // 5. interactive shell with PTY + resize
    let (sh, mut rx) = c
        .open_shell(TermSize { cols: 80, rows: 24 }, &[])
        .await
        .unwrap();
    sh.resize(TermSize {
        cols: 132,
        rows: 43,
    })
    .await;
    sh.write(b"stty size; echo qubit-$((2+3)); exit 0\n".to_vec())
        .await;
    let mut buf = Vec::new();
    let mut code = None;
    while let Ok(Some(ev)) = tokio::time::timeout(Duration::from_secs(10), rx.recv()).await {
        match ev {
            TermEvent::Data(d) => buf.extend(d),
            TermEvent::Exit(c) => {
                code = c;
                break;
            }
        }
    }
    let text = String::from_utf8_lossy(&buf);
    assert!(text.contains("qubit-5"), "{text}");
    assert!(text.contains("43 132"), "{text}");
    assert_eq!(code, Some(0));

    // 6. SFTP round trip with checksums
    let sftp = c.sftp().await.unwrap();
    let home = sftp.home().await.unwrap();
    let base = format!("{}/qubit-it-{}", d.display(), std::process::id());
    let _ = home;
    sftp.mkdir(&base).await.unwrap();
    let payload: Vec<u8> = (0..(1024 * 1024 + 123))
        .map(|i| (i * 31 % 251) as u8)
        .collect();
    let local_src = d.join("payload.bin");
    std::fs::write(&local_src, &payload).unwrap();
    let cancel = CancellationToken::new();
    let mut last = 0;
    let up_hash = sftp
        .upload(&local_src, &format!("{base}/p.bin"), &cancel, |p| {
            last = p.done
        })
        .await
        .unwrap();
    assert_eq!(last, payload.len() as u64);
    let listing = sftp.list(&base).await.unwrap();
    assert_eq!(listing.len(), 1);
    assert_eq!(listing[0].size, payload.len() as u64);
    let local_dst = d.join("back.bin");
    let down_hash = sftp
        .download(&format!("{base}/p.bin"), &local_dst, &cancel, |_| {})
        .await
        .unwrap();
    assert_eq!(up_hash, down_hash);
    assert_eq!(std::fs::read(&local_dst).unwrap(), payload);
    let remote_sum = c
        .exec(
            &format!("sha256sum {base}/p.bin"),
            Duration::from_secs(10),
            4096,
        )
        .await
        .unwrap();
    assert!(remote_sum.stdout.starts_with(&up_hash));
    sftp.rename(&format!("{base}/p.bin"), &format!("{base}/q.bin"))
        .await
        .unwrap();
    sftp.mkdir(&format!("{base}/sub")).await.unwrap();
    sftp.write_file(&format!("{base}/sub/x.txt"), b"x")
        .await
        .unwrap();
    sftp.chmod(&format!("{base}/q.bin"), 0o640).await.unwrap();
    let l2 = sftp.list(&base).await.unwrap();
    assert_eq!(l2[0].name, "sub"); // directories first
    assert_eq!(
        l2.iter().find(|e| e.name == "q.bin").unwrap().mode,
        Some(0o640)
    );
    sftp.remove(&base).await.unwrap();
    assert!(!Path::new(&base).exists());

    // 7. local forward and 8. SOCKS5 to a loopback echo server
    let echo = echo_server().await;
    let fwd = tunnel::local_forward(
        c.clone(),
        "127.0.0.1:0".parse().unwrap(),
        "127.0.0.1".into(),
        echo.port(),
    )
    .await
    .unwrap();
    let mut s = tokio::net::TcpStream::connect(fwd.bound).await.unwrap();
    s.write_all(b"through-the-tunnel").await.unwrap();
    let mut r = [0u8; 18];
    s.read_exact(&mut r).await.unwrap();
    assert_eq!(&r, b"through-the-tunnel");
    drop(s);
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert!(fwd.stats.snapshot().bytes_up >= 18);
    fwd.stop();

    let socks = tunnel::socks_proxy(c.clone(), "127.0.0.1:0".parse().unwrap())
        .await
        .unwrap();
    let mut s = tokio::net::TcpStream::connect(socks.bound).await.unwrap();
    s.write_all(&[5, 1, 0]).await.unwrap();
    let mut r = [0u8; 2];
    s.read_exact(&mut r).await.unwrap();
    let mut req = vec![5, 1, 0, 1, 127, 0, 0, 1];
    req.extend_from_slice(&echo.port().to_be_bytes());
    s.write_all(&req).await.unwrap();
    let mut rep = [0u8; 10];
    s.read_exact(&mut rep).await.unwrap();
    assert_eq!(rep[1], 0, "SOCKS reply should be success");
    s.write_all(b"socks!").await.unwrap();
    let mut r = [0u8; 6];
    s.read_exact(&mut r).await.unwrap();
    assert_eq!(&r, b"socks!");
    socks.stop();

    // 9. ProxyJump through the same server
    let mut via = opts(sshd.port, &d.join("client"), None);
    via.jump = Some(Box::new(opts(sshd.port, &d.join("client"), None)));
    let j = SshClient::connect(via, known.clone(), None)
        .await
        .expect("jump connect");
    assert_eq!(
        j.exec("echo jumped", Duration::from_secs(10), 1024)
            .await
            .unwrap()
            .stdout,
        "jumped\n"
    );

    // 10. Remote metrics from procfs
    let m1 = c
        .exec(
            &metrics::collect_command(),
            Duration::from_secs(10),
            1 << 20,
        )
        .await
        .unwrap();
    let s1 = metrics::parse_sample(&m1.stdout);
    tokio::time::sleep(Duration::from_millis(300)).await;
    let m2 = c
        .exec(
            &metrics::collect_command(),
            Duration::from_secs(10),
            1 << 20,
        )
        .await
        .unwrap();
    let s2 = metrics::parse_sample(&m2.stdout);
    let hm = metrics::derive(Some(&s1), &s2, 0.3);
    assert!(hm.mem_total_kb.unwrap_or(0) > 0, "{}", m1.stdout);
    assert!(hm.cpu_count.unwrap_or(0) > 0);

    // 11. Auth failures are explicit
    let e = SshClient::connect(opts(sshd.port, &d.join("other"), None), known.clone(), None)
        .await
        .err()
        .unwrap();
    assert!(matches!(e, SshError::Auth(_)), "{e:?}");
    let e = SshClient::connect(
        opts(sshd.port, &d.join("client_enc"), None),
        known.clone(),
        None,
    )
    .await
    .err()
    .unwrap();
    assert!(matches!(e, SshError::KeyNeedsPassphrase), "{e:?}");
    SshClient::connect(
        opts(sshd.port, &d.join("client_enc"), Some("s3cret")),
        known.clone(),
        None,
    )
    .await
    .expect("encrypted key with passphrase");

    // 12. A changed host key blocks the connection
    let impostor = std::fs::read_to_string(d.join("other.pub")).unwrap();
    let known2 = Arc::new(KnownHosts::new(d.join("kh2"), None));
    known2.trust("127.0.0.1", sshd.port, &impostor).unwrap();
    let e = SshClient::connect(opts(sshd.port, &d.join("client"), None), known2, None)
        .await
        .err()
        .unwrap();
    assert!(matches!(e, SshError::HostKeyChanged { .. }), "{e:?}");

    // 13. Unreachable port fails fast with a connect error
    let dead = free_port();
    let e = SshClient::connect(opts(dead, &d.join("client"), None), known.clone(), None)
        .await
        .err()
        .unwrap();
    assert!(matches!(e, SshError::Connect { .. }), "{e:?}");

    c.disconnect().await;
}
