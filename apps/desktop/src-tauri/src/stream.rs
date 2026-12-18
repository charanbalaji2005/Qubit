use qubit_core::TermEvent;
use qubit_runtime::clients::Client;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::mpsc;
use tokio_serial::SerialPortBuilderExt;

pub type Input = mpsc::Sender<Vec<u8>>;
type Events = mpsc::Receiver<TermEvent>;

#[derive(Default)]
enum Telnet {
    #[default]
    Text,
    Command,
    Option(u8),
    Sub,
    SubCommand,
}

impl Telnet {
    // Keep partial IAC commands between reads. Accept remote echo and suppress-go-ahead.
    fn decode(&mut self, bytes: &[u8]) -> (Vec<u8>, Vec<u8>) {
        let (mut text, mut replies) = (Vec::new(), Vec::new());
        for &b in bytes {
            *self = match (std::mem::take(self), b) {
                (Self::Text, 255) => Self::Command,
                (Self::Text, _) | (Self::Command, 255) => {
                    text.push(b);
                    Self::Text
                }
                (Self::Command, 250) => Self::Sub,
                (Self::Sub, 255) => Self::SubCommand,
                (Self::SubCommand, 240) => Self::Text,
                (Self::Sub | Self::SubCommand, _) => Self::Sub,
                (Self::Command, 251..=254) => Self::Option(b),
                (Self::Option(251), _) => {
                    replies.extend([255, if matches!(b, 1 | 3) { 253 } else { 254 }, b]);
                    Self::Text
                }
                (Self::Option(253), _) => {
                    replies.extend([255, 252, b]);
                    Self::Text
                }
                _ => Self::Text,
            };
        }
        (text, replies)
    }
}

fn bridge<S: AsyncRead + AsyncWrite + Send + Unpin + 'static>(
    mut stream: S,
    telnet: bool,
) -> (Input, Events) {
    let (tx, mut input) = mpsc::channel::<Vec<u8>>(128);
    let (events, rx) = mpsc::channel(64);
    tokio::spawn(async move {
        let mut parser = Telnet::default();
        let mut buf = [0u8; 8192];
        let result:std::io::Result<()>=async {
            loop {
                tokio::select! {
                    _ = events.closed()=>break,
                    data=input.recv()=>{
                        let Some(mut data)=data else {break};
                        if telnet && data==b"\r" {data.push(b'\n');}
                        stream.write_all(&data).await?;
                    }
                    n=stream.read(&mut buf)=>{
                        let n=n?;
                        if n==0 {break;}
                        let (data,reply)=if telnet {parser.decode(&buf[..n])}else{(buf[..n].to_vec(),Vec::new())};
                        if !reply.is_empty(){stream.write_all(&reply).await?;}
                        if !data.is_empty() && events.send(TermEvent::Data(data)).await.is_err(){break;}
                    }
                }
            }
            Ok(())
        }.await;
        if let Err(e) = &result {
            let _ = events
                .send(TermEvent::Data(format!("\r\n{e}\r\n").into_bytes()))
                .await;
        }
        let _ = events
            .send(TermEvent::Exit(Some(i32::from(result.is_err()))))
            .await;
    });
    (tx, rx)
}

pub async fn open(client: &Client) -> Result<(Input, Events), String> {
    client.validate()?;
    if client.protocol == "serial" {
        let serial = tokio_serial::new(&client.host, client.port)
            .open_native_async()
            .map_err(|e| e.to_string())?;
        return Ok(bridge(serial, false));
    }
    let mut stream = tokio::time::timeout(
        Duration::from_secs(12),
        tokio::net::TcpStream::connect((client.host.as_str(), client.port as u16)),
    )
    .await
    .map_err(|_| "Connection timed out")?
    .map_err(|e| e.to_string())?;
    if client.protocol == "rlogin" {
        let login = if client.user.is_empty() {
            "guest"
        } else {
            &client.user
        };
        stream
            .write_all(format!("\0{login}\0{login}\0xterm/38400\0").as_bytes())
            .await
            .map_err(|e| e.to_string())?;
        let status = tokio::time::timeout(Duration::from_secs(10), stream.read_u8())
            .await
            .map_err(|_| "Rlogin timed out")?
            .map_err(|e| e.to_string())?;
        if status != 0 {
            return Err("Rlogin rejected the login request".into());
        }
    }
    Ok(bridge(stream, client.protocol == "telnet"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn negotiates_split_options_and_transfers_input() {
        let (local, mut peer) = tokio::io::duplex(128);
        let (tx, mut rx) = bridge(local, true);
        peer.write_all(&[255, 251]).await.unwrap();
        tokio::task::yield_now().await;
        peer.write_all(&[1, 255, 250, 8, 255, 240, b'A', 255, 255])
            .await
            .unwrap();
        let mut ack = [0; 3];
        peer.read_exact(&mut ack).await.unwrap();
        assert_eq!(ack, [255, 253, 1]);
        assert!(matches!(rx.recv().await,Some(TermEvent::Data(d)) if d==[65,255]));
        tx.send(vec![13]).await.unwrap();
        peer.read_exact(&mut ack[..2]).await.unwrap();
        assert_eq!(&ack[..2], b"\r\n");
        drop(peer);
        assert!(matches!(rx.recv().await, Some(TermEvent::Exit(Some(0)))));
    }
}
