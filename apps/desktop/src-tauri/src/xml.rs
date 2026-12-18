//! XML studio commands. The engine lives in `qubit-xml`; every call runs on
//! a blocking worker so multi-megabyte documents never stall the window.
//! Problems in the document come back as data (`error`), not as a failed
//! command, so the UI can point at the line and column.

use crate::error::{ApiError, ApiResult};
use qubit_xml::{Diagnostic, FormatOptions, QueryResult, Report};
use serde::Serialize;
use std::time::Instant;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlOutput {
    pub output: Option<String>,
    pub error: Option<Diagnostic>,
    pub micros: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct XmlQueryOutput {
    pub result: Option<QueryResult>,
    pub error: Option<Diagnostic>,
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> ApiResult<T> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| ApiError::new("xml", e.to_string()))
}

fn timed(f: impl FnOnce() -> Result<String, Diagnostic>) -> XmlOutput {
    let started = Instant::now();
    let r = f();
    let micros = started.elapsed().as_micros() as u64;
    match r {
        Ok(output) => XmlOutput {
            output: Some(output),
            error: None,
            micros,
        },
        Err(e) => XmlOutput {
            output: None,
            error: Some(e),
            micros,
        },
    }
}

#[tauri::command]
pub async fn xml_check(text: String) -> ApiResult<Report> {
    blocking(move || qubit_xml::check(&text)).await
}

#[tauri::command]
pub async fn xml_format(text: String, options: Option<FormatOptions>) -> ApiResult<XmlOutput> {
    let options = options.unwrap_or_default();
    if let Some(indent) = &options.indent {
        if indent.len() > 16 || !indent.chars().all(|c| c == ' ' || c == '\t') {
            return Err(ApiError::invalid("indent must be up to 16 spaces or tabs"));
        }
    }
    blocking(move || timed(|| qubit_xml::format(&text, &options))).await
}

#[tauri::command]
pub async fn xml_minify(text: String, keep_comments: Option<bool>) -> ApiResult<XmlOutput> {
    let options = FormatOptions {
        keep_comments: keep_comments.unwrap_or(false),
        ..FormatOptions::minify()
    };
    blocking(move || timed(|| qubit_xml::format(&text, &options))).await
}

#[tauri::command]
pub async fn xml_to_json(text: String) -> ApiResult<XmlOutput> {
    blocking(move || timed(|| qubit_xml::to_json(&text))).await
}

#[tauri::command]
pub async fn xml_query(text: String, expr: String) -> ApiResult<XmlQueryOutput> {
    if expr.len() > 4096 {
        return Err(ApiError::invalid(
            "the query is longer than 4096 characters",
        ));
    }
    blocking(move || match qubit_xml::query(&text, &expr) {
        Ok(result) => XmlQueryOutput {
            result: Some(result),
            error: None,
        },
        Err(e) => XmlQueryOutput {
            result: None,
            error: Some(e),
        },
    })
    .await
}

/// Reads a document picked by the user, up to the engine's size limit.
#[tauri::command]
pub async fn xml_open(path: String) -> ApiResult<String> {
    let md = tokio::fs::metadata(&path)
        .await
        .map_err(|e| ApiError::new("io", e.to_string()))?;
    if !md.is_file() {
        return Err(ApiError::invalid("not a file"));
    }
    if md.len() > qubit_xml::MAX_INPUT as u64 {
        return Err(ApiError::invalid(format!(
            "the file is {} MB; the XML studio opens files up to {} MB",
            md.len() >> 20,
            qubit_xml::MAX_INPUT >> 20
        )));
    }
    let bytes = tokio::fs::read(&path)
        .await
        .map_err(|e| ApiError::new("io", e.to_string()))?;
    String::from_utf8(bytes)
        .map_err(|_| ApiError::invalid("the file is not UTF-8 text; convert it to UTF-8 first"))
}

/// Saves the studio's output to a path the user chose in a save dialog.
#[tauri::command]
pub async fn xml_save(path: String, text: String) -> ApiResult<()> {
    tokio::fs::write(&path, text)
        .await
        .map_err(|e| ApiError::new("io", e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn errors_are_data() {
        let out = timed(|| qubit_xml::format("<a>", &FormatOptions::default()));
        assert!(out.output.is_none());
        assert_eq!(out.error.unwrap().line, 1);
    }
}
