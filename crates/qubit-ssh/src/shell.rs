use qubit_core::{TermEvent, TermSize};
use russh::client::Msg;
use russh::{Channel, ChannelMsg};
use tokio::sync::mpsc;

enum Cmd {
    Data(Vec<u8>),
    Resize(TermSize),
    Close,
}

/// Control side of a remote interactive shell. Cheap to clone.
#[derive(Clone)]
pub struct ShellHandle {
    tx: mpsc::Sender<Cmd>,
}

impl ShellHandle {
    pub async fn write(&self, data: Vec<u8>) -> bool {
        self.tx.send(Cmd::Data(data)).await.is_ok()
    }
    pub async fn resize(&self, size: TermSize) -> bool {
        self.tx.send(Cmd::Resize(size)).await.is_ok()
    }
    pub async fn close(&self) {
        let _ = self.tx.send(Cmd::Close).await;
    }
}

/// One task owns the channel: it multiplexes user input/resizes with server
/// output. Output goes into a bounded channel so a slow UI applies
/// backpressure all the way to the SSH flow-control window.
pub(crate) fn spawn(ch: Channel<Msg>) -> (ShellHandle, mpsc::Receiver<TermEvent>) {
    let (cmd_tx, mut cmd_rx) = mpsc::channel::<Cmd>(256);
    let (out_tx, out_rx) = mpsc::channel::<TermEvent>(256);
    let (mut read, write) = ch.split();
    tokio::spawn(async move {
        let mut code: Option<i32> = None;
        loop {
            tokio::select! {
                cmd = cmd_rx.recv() => match cmd {
                    Some(Cmd::Data(d)) => {
                        if write.data(&d[..]).await.is_err() { break; }
                    }
                    Some(Cmd::Resize(s)) => {
                        let _ = write.window_change(s.cols as u32, s.rows as u32, 0, 0).await;
                    }
                    Some(Cmd::Close) | None => {
                        let _ = write.eof().await;
                        let _ = write.close().await;
                        break;
                    }
                },
                msg = read.wait() => match msg {
                    Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                        if out_tx.send(TermEvent::Data(data.to_vec())).await.is_err() { break; }
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => code = Some(exit_status as i32),
                    Some(ChannelMsg::ExitSignal { .. }) => code = code.or(Some(-1)),
                    Some(ChannelMsg::Close) | None => break,
                    _ => {}
                },
            }
        }
        let _ = out_tx.send(TermEvent::Exit(code)).await;
    });
    (ShellHandle { tx: cmd_tx }, out_rx)
}
