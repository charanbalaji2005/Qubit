use serde::{Deserialize, Serialize};

/// Size of a terminal grid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct TermSize {
    pub cols: u16,
    pub rows: u16,
}

impl Default for TermSize {
    fn default() -> Self {
        Self {
            cols: 120,
            rows: 32,
        }
    }
}

/// Events produced by any terminal backend (local PTY, SSH shell, container exec).
///
/// Byte streams are kept separate from structured application events: the UI
/// receives `Data` on a dedicated channel per session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TermEvent {
    Data(Vec<u8>),
    Exit(Option<i32>),
}
