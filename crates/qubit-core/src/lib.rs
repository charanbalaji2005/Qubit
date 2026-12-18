//! Shared, dependency-light building blocks for Qubit.
//!
//! Everything here is pure logic (no I/O) so it can be unit tested exhaustively
//! and reused by the desktop app, the CLI tests and future plugins.

pub mod metrics;
pub mod model;
pub mod sshcmd;
pub mod sshconfig;
pub mod term;

pub use model::*;
pub use term::{TermEvent, TermSize};
