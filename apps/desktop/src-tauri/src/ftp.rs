//! Small passive FTP client. The data connection always goes to the control peer.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;

const MAX: u64 = 16 * 1024 * 1024;
#[derive(Deserialize)]
pub struct Request {
    host: String,
    port: u16,
    user: String,
    password: String,
    path: String,
    action: String,
    data: Option<String>,
}

fn passive_port(reply: &str) -> Option<u16> {
    let value = reply.split_once('(')?.1.split_once(')')?.0;
    if reply.starts_with("229") {
        let delimiter = value.chars().next()?;
        value.split(delimiter).nth(3)?.parse().ok()
    } else {
        let parts = value
            .split(',')
            .map(|x| x.trim().parse::<u8>())
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        (parts.len() == 6).then(|| u16::from_be_bytes([parts[4], parts[5]]))
    }
}

struct Control(BufReader<TcpStream>);
impl Control {
    async fn command(&mut self, cmd: &str, allowed: &[u16]) -> Result<String, String> {
        if cmd.contains(['\r', '\n', '\0']) {
            return Err("Invalid FTP command field".into());
        }
        if !cmd.is_empty() {
            self.0
                .get_mut()
                .write_all(format!("{cmd}\r\n").as_bytes())
                .await
                .map_err(|e| e.to_string())?;
        }
        let mut end: Option<String> = None;
        for _ in 0..100 {
            let mut line = String::new();
            let n = (&mut self.0)
                .take(8192)
                .read_line(&mut line)
                .await
                .map_err(|e| e.to_string())?;
            if n == 0 || n >= 8192 {
                return Err("Invalid FTP response".into());
            }
            if let Some(prefix) = &end {
                if !line.starts_with(prefix.as_str()) {
                    continue;
                }
            } else if line.as_bytes().get(3) == Some(&b'-') {
                end = Some(format!("{} ", line.get(..3).unwrap_or_default()));
                continue;
            }
            let code = line.get(..3).and_then(|s| s.parse().ok()).unwrap_or(0);
            return if allowed.contains(&code) {
                Ok(line)
            } else {
                Err(format!("FTP request failed ({code})"))
            };
        }
        Err("Too many FTP response lines".into())
    }
}

async fn transfer(r: Request) -> Result<String, String> {
    let stream = TcpStream::connect((r.host.as_str(), r.port))
        .await
        .map_err(|e| e.to_string())?;
    let mut addr = stream.peer_addr().map_err(|e| e.to_string())?;
    let mut c = Control(BufReader::new(stream));
    c.command("", &[220]).await?;
    if c.command(&format!("USER {}", r.user), &[230, 331])
        .await?
        .starts_with("331")
    {
        c.command(&format!("PASS {}", r.password), &[230]).await?;
    }
    c.command("TYPE I", &[200]).await?;
    let reply = c.command("EPSV", &[229, 500, 501, 502, 504, 522]).await?;
    let reply = if reply.starts_with("229") {
        reply
    } else {
        c.command("PASV", &[227]).await?
    };
    let port = passive_port(&reply)
        .filter(|p| *p >= 1024)
        .ok_or("Invalid passive port")?;
    addr.set_port(port);
    let mut data = TcpStream::connect(addr).await.map_err(|e| e.to_string())?;
    let verb = match r.action.as_str() {
        "list" => "NLST",
        "get" => "RETR",
        "put" => "STOR",
        _ => return Err("Unknown FTP operation".into()),
    };
    let upload = if verb == "STOR" {
        let bytes = STANDARD
            .decode(r.data.ok_or("No file selected")?)
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX {
            return Err("16 MiB upload limit".into());
        }
        Some(bytes)
    } else {
        None
    };
    c.command(&format!("{verb} {}", r.path), &[125, 150])
        .await?;
    let mut bytes = Vec::new();
    if let Some(upload) = upload {
        data.write_all(&upload).await.map_err(|e| e.to_string())?;
        data.shutdown().await.map_err(|e| e.to_string())?;
        drop(data);
    } else {
        data.take(MAX + 1)
            .read_to_end(&mut bytes)
            .await
            .map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX {
            return Err("16 MiB download limit".into());
        }
    }
    c.command("", &[226, 250]).await?;
    Ok(if verb == "NLST" {
        String::from_utf8_lossy(&bytes).into_owned()
    } else {
        STANDARD.encode(bytes)
    })
}

#[tauri::command]
pub async fn ftp_transfer(request: Request) -> Result<String, String> {
    tokio::time::timeout(Duration::from_secs(60), transfer(request))
        .await
        .map_err(|_| "FTP timed out")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn local_passive_download() {
        use tokio::net::TcpListener;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let mut io = BufReader::new(socket);
            let data = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let greeting = format!("229 Passive (|||{}|)", data.local_addr().unwrap().port());
            io.get_mut().write_all(b"220 Ready\r\n").await.unwrap();
            for (expected, reply) in [
                ("USER guest", "331 Password"),
                ("PASS test", "230 Welcome"),
                ("TYPE I", "200 Binary"),
                ("EPSV", greeting.as_str()),
                ("RETR /test", "150 Sending"),
            ] {
                let mut line = String::new();
                io.read_line(&mut line).await.unwrap();
                assert_eq!(line.trim(), expected);
                io.get_mut()
                    .write_all(format!("{reply}\r\n").as_bytes())
                    .await
                    .unwrap();
            }
            let (mut file, _) = data.accept().await.unwrap();
            file.write_all(&[0, 255, 123]).await.unwrap();
            drop(file);
            io.get_mut().write_all(b"226 Done\r\n").await.unwrap();
        });
        let r = Request {
            host: "127.0.0.1".into(),
            port,
            user: "guest".into(),
            password: "test".into(),
            path: "/test".into(),
            action: "get".into(),
            data: None,
        };
        let result = tokio::time::timeout(Duration::from_secs(5), transfer(r))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(result, STANDARD.encode([0, 255, 123]));
        server.await.unwrap();
    }
    #[test]
    fn passive_ports() {
        assert_eq!(passive_port("229 Passive (|||40211|)"), Some(40211));
        assert_eq!(passive_port("227 Passive (1,2,3,4,20,1)"), Some(5121));
        assert_eq!(passive_port("227 Passive (1,2,3,4,999,1)"), None);
    }
}
