use crate::error::SshError;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileType, OpenFlags};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::Path;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RemoteKind {
    File,
    Dir,
    Symlink,
    Other,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteEntry {
    pub name: String,
    pub path: String,
    pub kind: RemoteKind,
    pub size: u64,
    /// Unix permission bits (e.g. 0o755) when the server reports them.
    pub mode: Option<u32>,
    pub mtime: Option<u32>,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
    pub owner: Option<String>,
    pub group: Option<String>,
    pub hidden: bool,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferProgress {
    pub done: u64,
    pub total: Option<u64>,
}

pub struct SftpClient {
    s: SftpSession,
}

pub fn join(dir: &str, name: &str) -> String {
    if dir.ends_with('/') {
        format!("{dir}{name}")
    } else {
        format!("{dir}/{name}")
    }
}

const CHUNK: usize = 256 * 1024;

impl SftpClient {
    pub(crate) async fn new<S>(stream: S) -> Result<Self, SshError>
    where
        S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    {
        let s = SftpSession::new(stream).await?;
        s.set_timeout(30);
        Ok(Self { s })
    }

    pub async fn home(&self) -> Result<String, SshError> {
        Ok(self.s.canonicalize(".").await?)
    }

    pub async fn canonicalize(&self, path: &str) -> Result<String, SshError> {
        Ok(self.s.canonicalize(path).await?)
    }

    /// List a directory, directories first, then by name.
    pub async fn list(&self, dir: &str) -> Result<Vec<RemoteEntry>, SshError> {
        let mut out = Vec::new();
        for e in self.s.read_dir(dir).await? {
            let name = e.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let m = e.metadata();
            let kind = match e.file_type() {
                FileType::Dir => RemoteKind::Dir,
                FileType::File => RemoteKind::File,
                FileType::Symlink => RemoteKind::Symlink,
                FileType::Other => RemoteKind::Other,
            };
            out.push(RemoteEntry {
                path: join(dir, &name),
                hidden: name.starts_with('.'),
                name,
                kind,
                size: m.size.unwrap_or(0),
                mode: m.permissions.map(|p| p & 0o7777),
                mtime: m.mtime,
                uid: m.uid,
                gid: m.gid,
                owner: m.user.clone(),
                group: m.group.clone(),
            });
        }
        out.sort_by(|a, b| {
            (a.kind != RemoteKind::Dir, a.name.to_lowercase())
                .cmp(&(b.kind != RemoteKind::Dir, b.name.to_lowercase()))
        });
        Ok(out)
    }

    pub async fn mkdir(&self, path: &str) -> Result<(), SshError> {
        Ok(self.s.create_dir(path).await?)
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<(), SshError> {
        Ok(self.s.rename(from, to).await?)
    }

    pub async fn chmod(&self, path: &str, mode: u32) -> Result<(), SshError> {
        let mut m = self.s.metadata(path).await?;
        let kind_bits = m.permissions.unwrap_or(0) & !0o7777;
        m.permissions = Some(kind_bits | (mode & 0o7777));
        Ok(self.s.set_metadata(path, m).await?)
    }

    /// Delete a file, symlink or (recursively) a directory. Symlinks to
    /// directories are removed as links; their targets are never traversed.
    pub fn remove<'a>(
        &'a self,
        path: &'a str,
    ) -> futures::future::BoxFuture<'a, Result<(), SshError>> {
        Box::pin(async move {
            let m = self.s.symlink_metadata(path).await?;
            if m.is_dir() && !m.is_symlink() {
                for e in self.list(path).await? {
                    self.remove(&e.path).await?;
                }
                Ok(self.s.remove_dir(path).await?)
            } else {
                Ok(self.s.remove_file(path).await?)
            }
        })
    }

    /// Read a (small) text file for the editor. Refuses files over `max`.
    pub async fn read_file(&self, path: &str, max: u64) -> Result<Vec<u8>, SshError> {
        let m = self.s.metadata(path).await?;
        if m.size.unwrap_or(0) > max {
            return Err(SshError::Sftp(format!(
                "file is larger than {} KiB",
                max / 1024
            )));
        }
        Ok(self.s.read(path).await?)
    }

    /// Download `remote` into `local`. Writes to a temporary sibling file and
    /// renames on success so a failed transfer never leaves a truncated file.
    /// Returns the SHA-256 of the received bytes.
    pub async fn download(
        &self,
        remote: &str,
        local: &Path,
        cancel: &CancellationToken,
        mut progress: impl FnMut(TransferProgress) + Send,
    ) -> Result<String, SshError> {
        let total = self.s.metadata(remote).await?.size;
        let mut src = self.s.open(remote).await?;
        let tmp = local.with_extension(format!(
            "{}qubit-part",
            local
                .extension()
                .map(|e| format!("{}.", e.to_string_lossy()))
                .unwrap_or_default()
        ));
        let mut dst = tokio::fs::File::create(&tmp).await?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        let res: Result<(), SshError> = async {
            loop {
                if cancel.is_cancelled() {
                    return Err(SshError::Cancelled);
                }
                let n = src.read(&mut buf).await?;
                if n == 0 {
                    break;
                }
                dst.write_all(&buf[..n]).await?;
                hasher.update(&buf[..n]);
                done += n as u64;
                progress(TransferProgress { done, total });
            }
            dst.flush().await?;
            dst.sync_all().await?;
            Ok(())
        }
        .await;
        drop(dst);
        if let Err(e) = res {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e);
        }
        tokio::fs::rename(&tmp, local).await?;
        Ok(hex::encode(hasher.finalize()))
    }

    /// Upload `local` to `remote` (created or truncated). Returns the SHA-256
    /// of the bytes sent.
    pub async fn upload(
        &self,
        local: &Path,
        remote: &str,
        cancel: &CancellationToken,
        mut progress: impl FnMut(TransferProgress) + Send,
    ) -> Result<String, SshError> {
        let mut src = tokio::fs::File::open(local).await?;
        let total = src.metadata().await.ok().map(|m| m.len());
        let mut dst = self
            .s
            .open_with_flags(
                remote,
                OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
            )
            .await?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; CHUNK];
        let mut done = 0u64;
        loop {
            if cancel.is_cancelled() {
                let _ = dst.shutdown().await;
                return Err(SshError::Cancelled);
            }
            let n = src.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            dst.write_all(&buf[..n]).await?;
            hasher.update(&buf[..n]);
            done += n as u64;
            progress(TransferProgress { done, total });
        }
        dst.flush().await?;
        dst.shutdown().await?;
        Ok(hex::encode(hasher.finalize()))
    }

    pub async fn write_file(&self, path: &str, data: &[u8]) -> Result<(), SshError> {
        let mut f = self
            .s
            .open_with_flags(
                path,
                OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
            )
            .await?;
        f.write_all(data).await?;
        f.shutdown().await?;
        Ok(())
    }

    pub async fn close(&self) {
        let _ = self.s.close().await;
    }
}
