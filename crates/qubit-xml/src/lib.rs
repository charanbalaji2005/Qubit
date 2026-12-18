//! Qubit's XML engine.
//!
//! * [`check`] parses with a strict, conformant parser (`roxmltree`) and
//!   reports the first fatal error with its exact line and column, plus
//!   warnings (duplicate IDs, a declared encoding that is not the text's)
//!   and document statistics.
//! * [`format`] pretty-prints or minifies. It works on the source bytes, not
//!   on a re-serialised tree, so text, entity and character references,
//!   CDATA sections, attribute quoting and mixed content come out exactly as
//!   written: only insignificant whitespace between tags changes.
//! * [`query`] evaluates an XPath 1.0 subset (paths, `//`, `@attr`, `*`,
//!   `text()`, `..`, and predicates).
//! * [`to_json`] converts a document to JSON in document order.
//!
//! Every function parses first, so ill-formed input is never "fixed up".

mod format;
mod json;
mod query;

pub use format::{format, FormatOptions};
pub use json::to_json;
pub use query::{query, QueryMatch, QueryResult};

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::time::Instant;

/// Largest document accepted, in bytes.
pub const MAX_INPUT: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
}

/// A problem at a 1-based line and column (columns count characters).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub severity: Severity,
    pub line: u32,
    pub column: u32,
    pub message: String,
    /// The source line the problem is on, at most 240 characters.
    pub snippet: String,
}

impl Diagnostic {
    fn new(severity: Severity, src: &str, line: u32, column: u32, message: String) -> Self {
        let snippet = src
            .lines()
            .nth(line.saturating_sub(1) as usize)
            .unwrap_or("")
            .chars()
            .take(240)
            .collect();
        Diagnostic {
            severity,
            line,
            column,
            message,
            snippet,
        }
    }

    pub(crate) fn error(src: &str, line: u32, column: u32, message: impl Into<String>) -> Self {
        Self::new(Severity::Error, src, line, column, message.into())
    }
}

impl std::fmt::Display for Diagnostic {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}:{}: {}", self.line, self.column, self.message)
    }
}

impl std::error::Error for Diagnostic {}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Namespace {
    pub prefix: String,
    pub uri: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub bytes: usize,
    pub lines: usize,
    pub root: String,
    pub elements: usize,
    pub attributes: usize,
    pub text_nodes: usize,
    pub comments: usize,
    pub processing_instructions: usize,
    pub max_depth: usize,
    pub namespaces: Vec<Namespace>,
    pub has_doctype: bool,
    pub parse_micros: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// True when the document is well-formed (warnings do not change this).
    pub ok: bool,
    pub diagnostics: Vec<Diagnostic>,
    pub stats: Option<Stats>,
}

/// Drops a leading byte-order mark, which the tokenizer does not expect.
pub(crate) fn strip_bom(src: &str) -> &str {
    src.strip_prefix('\u{feff}').unwrap_or(src)
}

/// Parses strictly. DTDs are allowed (internal entities are expanded, with
/// the parser's own limits against entity-expansion attacks); external
/// entities are never fetched.
pub(crate) fn parse(src: &str) -> Result<roxmltree::Document<'_>, Diagnostic> {
    if src.len() > MAX_INPUT {
        return Err(Diagnostic::error(
            src,
            1,
            1,
            format!(
                "the document is {} MB; the limit is {} MB",
                src.len() >> 20,
                MAX_INPUT >> 20
            ),
        ));
    }
    if src.trim().is_empty() {
        return Err(Diagnostic::error(
            src,
            1,
            1,
            "the document is empty: XML needs one root element",
        ));
    }
    let opt = roxmltree::ParsingOptions {
        allow_dtd: true,
        ..Default::default()
    };
    roxmltree::Document::parse_with_options(src, opt).map_err(|e| {
        let pos = e.pos();
        let mut msg = e.to_string();
        // roxmltree appends " at LINE:COL"; the position has its own fields.
        let suffix = format!(" at {}:{}", pos.row, pos.col);
        if let Some(stripped) = msg.strip_suffix(&suffix) {
            msg = stripped.to_string();
        }
        Diagnostic::error(src, pos.row, pos.col, msg)
    })
}

/// Byte offsets where each line starts, built once per call so positions
/// cost a binary search instead of a scan from the top of the document.
pub(crate) struct LineIndex<'s> {
    src: &'s str,
    starts: Vec<usize>,
}

impl<'s> LineIndex<'s> {
    pub(crate) fn new(src: &'s str) -> Self {
        let mut starts = Vec::with_capacity(src.len() / 40 + 1);
        starts.push(0);
        starts.extend(
            src.bytes()
                .enumerate()
                .filter(|(_, b)| *b == b'\n')
                .map(|(i, _)| i + 1),
        );
        LineIndex { src, starts }
    }

    /// 1-based line and character column of a byte offset.
    pub(crate) fn pos(&self, byte: usize) -> (u32, u32) {
        let line = self.starts.partition_point(|s| *s <= byte) - 1;
        let col = self.src[self.starts[line]..byte].chars().count() + 1;
        (line as u32 + 1, col as u32)
    }

    pub(crate) fn diagnostic(
        &self,
        severity: Severity,
        byte: usize,
        message: String,
    ) -> Diagnostic {
        let (line, column) = self.pos(byte);
        let start = self.starts[line as usize - 1];
        let end = self.src[start..]
            .find('\n')
            .map(|k| start + k)
            .unwrap_or(self.src.len());
        let snippet = self.src[start..end]
            .trim_end_matches('\r')
            .chars()
            .take(240)
            .collect();
        Diagnostic {
            severity,
            line,
            column,
            message,
            snippet,
        }
    }
}

/// Deepest element nesting the converters that recurse will accept; the
/// formatter and checker are iterative and have no such limit.
pub(crate) const MAX_RECURSION: usize = 2000;

/// Nesting depth of the deepest element, without recursion.
pub(crate) fn max_depth(doc: &roxmltree::Document) -> usize {
    let mut open: Vec<usize> = Vec::new();
    let mut deepest = 0;
    for n in doc.descendants().filter(|n| n.is_element()) {
        let r = n.range();
        while open.last().is_some_and(|end| *end <= r.start) {
            open.pop();
        }
        open.push(r.end);
        deepest = deepest.max(open.len());
    }
    deepest
}

/// The name as written, `prefix:local` when the namespace has a prefix.
pub(crate) fn qname(node: roxmltree::Node, ns: Option<&str>, local: &str) -> String {
    match ns.and_then(|uri| node.lookup_prefix(uri)) {
        Some(p) if !p.is_empty() => format!("{p}:{local}"),
        _ => local.to_string(),
    }
}

const XML_NS: &str = "http://www.w3.org/XML/1998/namespace";

/// Checks well-formedness and gathers statistics and warnings.
pub fn check(src: &str) -> Report {
    let src = strip_bom(src);
    let started = Instant::now();
    let doc = match parse(src) {
        Ok(d) => d,
        Err(d) => {
            return Report {
                ok: false,
                diagnostics: vec![d],
                stats: None,
            }
        }
    };
    let parse_micros = started.elapsed().as_micros() as u64;
    let mut diagnostics = Vec::new();

    if let Some(enc) = declared_encoding(src) {
        if !enc.eq_ignore_ascii_case("utf-8") && !enc.eq_ignore_ascii_case("utf8") {
            diagnostics.push(Diagnostic::new(
                Severity::Warning,
                src,
                1,
                1,
                format!("the declaration says encoding=\"{enc}\", but this text is UTF-8; saving it unchanged under that declaration may corrupt non-ASCII characters"),
            ));
        }
    }

    let mut st = Stats {
        bytes: src.len(),
        lines: src.lines().count().max(1),
        root: String::new(),
        elements: 0,
        attributes: 0,
        text_nodes: 0,
        comments: 0,
        processing_instructions: 0,
        max_depth: 0,
        namespaces: Vec::new(),
        has_doctype: src.contains("<!DOCTYPE"),
        parse_micros,
    };
    let root = doc.root_element();
    st.root = qname(root, root.tag_name().namespace(), root.tag_name().name());

    let lines = LineIndex::new(src);
    let mut ids: HashMap<&str, usize> = HashMap::new();
    let mut seen_ns: HashSet<(Option<&str>, &str)> = HashSet::new();
    // Open elements by the byte where they end; descendants() is in
    // document order, so an element is closed once a node starts past it.
    let mut open: Vec<usize> = Vec::new();
    for n in doc.descendants() {
        match n.node_type() {
            roxmltree::NodeType::Element => {
                let r = n.range();
                while open.last().is_some_and(|end| *end <= r.start) {
                    open.pop();
                }
                open.push(r.end);
                st.max_depth = st.max_depth.max(open.len());
                st.elements += 1;
                for ns in n.namespaces() {
                    if ns.uri() == XML_NS {
                        continue;
                    }
                    if seen_ns.insert((ns.name(), ns.uri())) {
                        st.namespaces.push(Namespace {
                            prefix: ns.name().unwrap_or("").to_string(),
                            uri: ns.uri().to_string(),
                        });
                    }
                }
                for a in n.attributes() {
                    st.attributes += 1;
                    let is_id = a.name() == "id"
                        && (a.namespace().is_none() || a.namespace() == Some(XML_NS));
                    if is_id {
                        let here = a.range().start;
                        if let Some(first) = ids.get(a.value()).filter(|_| diagnostics.len() < 500)
                        {
                            let (l, c) = lines.pos(*first);
                            diagnostics.push(lines.diagnostic(
                                Severity::Warning,
                                here,
                                format!("duplicate id \"{}\" (first used at {l}:{c})", a.value()),
                            ));
                        } else {
                            ids.insert(a.value(), here);
                        }
                    }
                }
            }
            roxmltree::NodeType::Text => {
                if !n.text().unwrap_or("").trim().is_empty() {
                    st.text_nodes += 1;
                }
            }
            roxmltree::NodeType::Comment => st.comments += 1,
            roxmltree::NodeType::PI => st.processing_instructions += 1,
            roxmltree::NodeType::Root => {}
        }
    }
    diagnostics.truncate(500);
    Report {
        ok: true,
        diagnostics,
        stats: Some(st),
    }
}

/// The `encoding` pseudo-attribute of the XML declaration, if any.
fn declared_encoding(src: &str) -> Option<&str> {
    let decl = src.strip_prefix("<?xml")?;
    let end = decl.find("?>")?;
    let decl = &decl[..end];
    let i = decl.find("encoding")?;
    let rest = decl[i + 8..].trim_start().strip_prefix('=')?.trim_start();
    let q = rest.chars().next()?;
    if q != '"' && q != '\'' {
        return None;
    }
    let rest = &rest[1..];
    Some(&rest[..rest.find(q)?])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_exact_position_of_mismatched_tag() {
        let r = check("<a>\n  <b>\n  </c>\n</a>");
        assert!(!r.ok);
        let d = &r.diagnostics[0];
        assert_eq!(d.severity, Severity::Error);
        assert_eq!((d.line, d.column), (3, 3));
        assert!(
            d.message.contains('b') && d.message.contains('c'),
            "{}",
            d.message
        );
        assert_eq!(d.snippet, "  </c>");
    }

    #[test]
    fn rejects_empty_and_multiple_roots() {
        assert!(!check("   ").ok);
        assert!(!check("<a/><b/>").ok);
        assert!(!check("<a x='1' x='2'/>").ok);
        assert!(!check("<a>&undefined;</a>").ok);
        assert!(!check("<p:a/>").ok);
    }

    #[test]
    fn stats_and_warnings() {
        let src = "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?>\n<r xmlns=\"urn:d\" xmlns:x=\"urn:x\">\n <i id=\"a\">t</i>\n <x:i id=\"a\"/>\n <!--c-->\n <?pi d?>\n</r>";
        let r = check(src);
        assert!(r.ok);
        let s = r.stats.unwrap();
        assert_eq!(s.root, "r");
        assert_eq!(s.elements, 3);
        assert_eq!(s.attributes, 2);
        assert_eq!(s.text_nodes, 1);
        assert_eq!(s.comments, 1);
        assert_eq!(s.processing_instructions, 1);
        assert_eq!(s.max_depth, 2);
        assert_eq!(s.namespaces.len(), 2);
        let w: Vec<_> = r
            .diagnostics
            .iter()
            .map(|d| (d.line, d.message.clone()))
            .collect();
        assert!(w.iter().any(|(_, m)| m.contains("ISO-8859-1")));
        assert!(w.iter().any(|(l, m)| *l == 4 && m.contains("duplicate id")));
    }

    #[test]
    fn accepts_bom_and_internal_dtd() {
        let r = check("\u{feff}<!DOCTYPE r [<!ENTITY e \"v\">]><r>&e;</r>");
        assert!(r.ok, "{:?}", r.diagnostics);
        assert!(r.stats.unwrap().has_doctype);
    }
}
