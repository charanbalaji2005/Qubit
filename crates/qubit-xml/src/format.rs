//! Lossless pretty-printing and minifying.
//!
//! The document is validated first, then split into tokens that are byte
//! ranges of the source. Output is assembled from those ranges, so nothing
//! is unescaped and re-escaped. Layout rules:
//!
//! * Whitespace-only text between tags is layout and is replaced.
//! * An element whose content has text and no child elements is written on
//!   one line with its text exactly as in the source.
//! * Mixed content (text and elements together) and anything under
//!   `xml:space="preserve"` is copied verbatim, because whitespace there is
//!   part of the data.
//! * Start tags are rebuilt with single spaces between attributes; each
//!   attribute keeps its own quote character and raw value.

use crate::{parse, strip_bom, Diagnostic};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FormatOptions {
    /// Indentation for each level; `None` minifies (no newlines at all).
    pub indent: Option<String>,
    /// Write elements with no content as `<a/>` instead of `<a></a>`.
    pub collapse_empty: bool,
    pub keep_comments: bool,
    /// Put each attribute on its own line when a start tag would pass this
    /// column. 0 never wraps. Ignored when minifying.
    pub wrap_width: usize,
}

impl Default for FormatOptions {
    fn default() -> Self {
        FormatOptions {
            indent: Some("  ".into()),
            collapse_empty: false,
            keep_comments: true,
            wrap_width: 0,
        }
    }
}

impl FormatOptions {
    pub fn minify() -> Self {
        FormatOptions {
            indent: None,
            collapse_empty: true,
            keep_comments: false,
            wrap_width: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Decl,
    Pi,
    Comment,
    Doctype,
    CData,
    Text,
    Start,
    Empty,
    End,
}

#[derive(Debug, Clone, Copy)]
struct Tok {
    kind: Kind,
    start: usize,
    end: usize,
}

fn find(s: &str, from: usize, pat: &str) -> usize {
    s[from..]
        .find(pat)
        .map(|i| from + i + pat.len())
        .unwrap_or(s.len())
}

/// Splits well-formed XML into tokens. The input must already have been
/// accepted by the parser; on anything else the result is unspecified but
/// never panics.
fn tokenize(s: &str) -> Vec<Tok> {
    let b = s.as_bytes();
    let n = b.len();
    let mut out = Vec::with_capacity(n / 16);
    let mut i = 0;
    while i < n {
        let start = i;
        let kind;
        if b[i] != b'<' {
            i = s[i..].find('<').map(|k| i + k).unwrap_or(n);
            kind = Kind::Text;
        } else if s[i..].starts_with("<?") {
            i = find(s, i + 2, "?>");
            let target = &s[start + 2..i.saturating_sub(2).max(start + 2)];
            let is_decl = target.len() > 3
                && target.starts_with("xml")
                && target.as_bytes()[3].is_ascii_whitespace();
            kind = if is_decl { Kind::Decl } else { Kind::Pi };
        } else if s[i..].starts_with("<!--") {
            i = find(s, i + 4, "-->");
            kind = Kind::Comment;
        } else if s[i..].starts_with("<![CDATA[") {
            i = find(s, i + 9, "]]>");
            kind = Kind::CData;
        } else if s[i..].starts_with("<!") {
            i = scan_doctype(s, i + 2);
            kind = Kind::Doctype;
        } else if s[i..].starts_with("</") {
            i = find(s, i + 2, ">");
            kind = Kind::End;
        } else {
            let mut j = i + 1;
            let mut quote = 0u8;
            while j < n {
                let c = b[j];
                if quote != 0 {
                    if c == quote {
                        quote = 0;
                    }
                } else if c == b'"' || c == b'\'' {
                    quote = c;
                } else if c == b'>' {
                    break;
                }
                j += 1;
            }
            i = (j + 1).min(n);
            kind = if j > 0 && b[j - 1] == b'/' {
                Kind::Empty
            } else {
                Kind::Start
            };
        }
        out.push(Tok {
            kind,
            start,
            end: i,
        });
    }
    out
}

/// Finds the end of `<!DOCTYPE ...>`, including an internal subset that may
/// hold quoted strings, comments and markup declarations containing `>`.
fn scan_doctype(s: &str, mut i: usize) -> usize {
    let b = s.as_bytes();
    let n = b.len();
    let mut in_subset = false;
    while i < n {
        match b[i] {
            b'"' | b'\'' => {
                let q = b[i];
                i += 1;
                while i < n && b[i] != q {
                    i += 1;
                }
            }
            b'<' if in_subset && s[i..].starts_with("<!--") => {
                i = find(s, i + 4, "-->") - 1;
            }
            b'<' if in_subset && s[i..].starts_with("<?") => {
                i = find(s, i + 2, "?>") - 1;
            }
            b'[' => in_subset = true,
            b']' => in_subset = false,
            b'>' if !in_subset => return i + 1,
            _ => {}
        }
        i += 1;
    }
    n
}

struct Attr<'a> {
    name: &'a str,
    quote: char,
    value: &'a str,
}

/// Name and attributes of a start or empty-element tag.
fn split_tag(raw: &str) -> (&str, Vec<Attr<'_>>) {
    let inner = raw.trim_start_matches('<').trim_end_matches('>');
    let inner = inner.strip_suffix('/').unwrap_or(inner);
    let name_end = inner
        .find(|c: char| c.is_ascii_whitespace())
        .unwrap_or(inner.len());
    let name = &inner[..name_end];
    let mut attrs = Vec::new();
    let mut rest = &inner[name_end..];
    loop {
        rest = rest.trim_start();
        let Some(eq) = rest.find('=') else { break };
        let attr_name = rest[..eq].trim_end();
        let after = rest[eq + 1..].trim_start();
        let Some(quote) = after.chars().next().filter(|c| *c == '"' || *c == '\'') else {
            break;
        };
        let Some(close) = after[1..].find(quote) else {
            break;
        };
        attrs.push(Attr {
            name: attr_name,
            quote,
            value: &after[1..1 + close],
        });
        rest = &after[close + 2..];
    }
    (name, attrs)
}

fn is_ws(s: &str) -> bool {
    s.bytes().all(|c| matches!(c, b' ' | b'\t' | b'\r' | b'\n'))
}

#[derive(Default, Clone, Copy)]
struct ElemInfo {
    end: usize,
    has_text: bool,
    has_child: bool,
    preserve: bool,
}

/// Pretty-prints (or, with `indent: None`, minifies) a document.
pub fn format(src: &str, opts: &FormatOptions) -> Result<String, Diagnostic> {
    let src = strip_bom(src);
    parse(src)?;
    let toks = tokenize(src);

    // For each start tag: its end tag and what its direct content holds.
    let mut info = vec![ElemInfo::default(); toks.len()];
    let mut stack: Vec<usize> = Vec::new();
    for (i, t) in toks.iter().enumerate() {
        let raw = &src[t.start..t.end];
        match t.kind {
            Kind::Start => {
                if let Some(&p) = stack.last() {
                    info[p].has_child = true;
                }
                info[i].preserve = raw.contains("xml:space")
                    && split_tag(raw)
                        .1
                        .iter()
                        .any(|a| a.name == "xml:space" && a.value == "preserve");
                stack.push(i);
            }
            Kind::End => {
                if let Some(p) = stack.pop() {
                    info[p].end = i;
                }
            }
            Kind::Empty | Kind::Pi => {
                if let Some(&p) = stack.last() {
                    info[p].has_child = true;
                }
            }
            Kind::Comment => {
                if let Some(&p) = stack.last() {
                    if opts.keep_comments {
                        info[p].has_child = true;
                    }
                }
            }
            Kind::Text | Kind::CData => {
                if let Some(&p) = stack.last() {
                    if t.kind == Kind::CData || !is_ws(raw) {
                        info[p].has_text = true;
                    }
                }
            }
            Kind::Decl | Kind::Doctype => {}
        }
    }

    let pretty = opts.indent.is_some();
    let unit = opts.indent.as_deref().unwrap_or("");
    let mut out = String::with_capacity(src.len() + src.len() / 4);
    let newline = |out: &mut String, depth: usize| {
        if pretty {
            if !out.is_empty() {
                out.push('\n');
            }
            for _ in 0..depth {
                out.push_str(unit);
            }
        }
    };

    let mut depth = 0usize;
    let mut i = 0;
    while i < toks.len() {
        let t = toks[i];
        let raw = &src[t.start..t.end];
        match t.kind {
            // Only whitespace text is ever reached here: text with content
            // makes its element inline or verbatim, which consume it.
            Kind::Text => {}
            Kind::Comment => {
                if opts.keep_comments {
                    newline(&mut out, depth);
                    out.push_str(raw);
                }
            }
            Kind::Decl | Kind::Pi | Kind::Doctype | Kind::CData => {
                newline(&mut out, depth);
                out.push_str(raw);
            }
            Kind::Empty => {
                newline(&mut out, depth);
                write_tag(&mut out, raw, true, pretty, depth, unit, opts.wrap_width);
            }
            Kind::End => {
                depth = depth.saturating_sub(1);
                newline(&mut out, depth);
                write_end(&mut out, raw);
            }
            Kind::Start => {
                let inf = info[i];
                let e = inf.end;
                newline(&mut out, depth);
                if inf.preserve || inf.has_text {
                    // Text-only or mixed content: copy the content as written
                    // (minus comments when they are being dropped).
                    write_tag(&mut out, raw, false, pretty, depth, unit, opts.wrap_width);
                    for c in &toks[i + 1..e] {
                        if c.kind == Kind::Comment && !opts.keep_comments && !inf.preserve {
                            continue;
                        }
                        out.push_str(&src[c.start..c.end]);
                    }
                    write_end(&mut out, &src[toks[e].start..toks[e].end]);
                    i = e;
                } else if !inf.has_child {
                    write_tag(
                        &mut out,
                        raw,
                        opts.collapse_empty,
                        pretty,
                        depth,
                        unit,
                        opts.wrap_width,
                    );
                    if !opts.collapse_empty {
                        write_end(&mut out, &src[toks[e].start..toks[e].end]);
                    }
                    i = e;
                } else {
                    write_tag(&mut out, raw, false, pretty, depth, unit, opts.wrap_width);
                    depth += 1;
                }
            }
        }
        i += 1;
    }
    if pretty {
        out.push('\n');
    }
    Ok(out)
}

fn write_tag(
    out: &mut String,
    raw: &str,
    empty: bool,
    pretty: bool,
    depth: usize,
    unit: &str,
    wrap: usize,
) {
    // Fast path: a tag already written the canonical way (single spaces,
    // nothing around `=`) is copied without being split up.
    let body = raw.strip_suffix('>').unwrap_or(raw);
    let body = body.strip_suffix('/').unwrap_or(body);
    let may_wrap = pretty && wrap > 0 && depth * unit.len() + raw.len() > wrap;
    if !may_wrap
        && !body.ends_with(' ')
        && !body.bytes().any(|b| matches!(b, b'\t' | b'\n' | b'\r'))
        && !body.contains("  ")
        && !body.contains(" =")
        && !body.contains("= ")
    {
        out.push_str(body);
        out.push_str(if empty { "/>" } else { ">" });
        return;
    }
    let (name, attrs) = split_tag(raw);
    let flat_len: usize = 1
        + name.len()
        + attrs
            .iter()
            .map(|a| a.name.len() + a.value.len() + 4)
            .sum::<usize>()
        + 2;
    let wrap_now = pretty && wrap > 0 && attrs.len() > 1 && depth * unit.len() + flat_len > wrap;
    out.push('<');
    out.push_str(name);
    for a in &attrs {
        if wrap_now {
            out.push('\n');
            for _ in 0..=depth {
                out.push_str(unit);
            }
        } else {
            out.push(' ');
        }
        out.push_str(a.name);
        out.push('=');
        out.push(a.quote);
        out.push_str(a.value);
        out.push(a.quote);
    }
    out.push_str(if empty { "/>" } else { ">" });
}

fn write_end(out: &mut String, raw: &str) {
    let name = raw
        .trim_start_matches("</")
        .trim_end_matches('>')
        .trim_end();
    out.push_str("</");
    out.push_str(name);
    out.push('>');
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pretty(s: &str) -> String {
        format(s, &FormatOptions::default()).unwrap()
    }

    /// Structural equality: same elements, attributes, non-layout text,
    /// comments and PIs in the same order.
    fn same_infoset(a: &str, b: &str, ignore_comments: bool) {
        fn walk(n: roxmltree::Node, out: &mut Vec<String>, ignore_comments: bool) {
            for c in n.children() {
                match c.node_type() {
                    roxmltree::NodeType::Element => {
                        let mut attrs: Vec<String> = c
                            .attributes()
                            .map(|a| format!("{:?}{}={}", a.namespace(), a.name(), a.value()))
                            .collect();
                        attrs.sort();
                        out.push(format!(
                            "<{:?}{} {:?}",
                            c.tag_name().namespace(),
                            c.tag_name().name(),
                            attrs
                        ));
                        walk(c, out, ignore_comments);
                        out.push(">".into());
                    }
                    roxmltree::NodeType::Text => {
                        let t = c.text().unwrap();
                        if !t.trim().is_empty() {
                            out.push(format!("t{t}"));
                        }
                    }
                    roxmltree::NodeType::Comment if !ignore_comments => {
                        out.push(format!("c{}", c.text().unwrap()))
                    }
                    roxmltree::NodeType::PI => out.push(format!("p{:?}", c.pi())),
                    _ => {}
                }
            }
        }
        let (da, db) = (crate::parse(a).unwrap(), crate::parse(b).unwrap());
        let (mut va, mut vb) = (Vec::new(), Vec::new());
        walk(da.root(), &mut va, ignore_comments);
        walk(db.root(), &mut vb, ignore_comments);
        assert_eq!(va, vb, "\n{a}\n---\n{b}");
    }

    const SAMPLE: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE catalog [
  <!ENTITY pub "Qubit &amp; Co">
  <!-- a > inside a comment -->
  <!ATTLIST book id ID #IMPLIED>
]>
<catalog xmlns="urn:books"   xmlns:x='urn:x'><!-- top -->
<book id="b1" x:rating='4"5'><title>XML &amp; You</title>
<price currency="EUR">  12.50 </price><note>Ships <b>fast</b>, <i>free</i>.</note>
<blurb xml:space="preserve">  keep
   this </blurb><empty></empty><empty2/>
<raw><![CDATA[<not> & markup]]></raw><?render fast?></book></catalog>"#;

    #[test]
    fn pretty_layout() {
        let out = pretty(SAMPLE);
        let expected = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE catalog [
  <!ENTITY pub "Qubit &amp; Co">
  <!-- a > inside a comment -->
  <!ATTLIST book id ID #IMPLIED>
]>
<catalog xmlns="urn:books" xmlns:x='urn:x'>
  <!-- top -->
  <book id="b1" x:rating='4"5'>
    <title>XML &amp; You</title>
    <price currency="EUR">  12.50 </price>
    <note>Ships <b>fast</b>, <i>free</i>.</note>
    <blurb xml:space="preserve">  keep
   this </blurb>
    <empty></empty>
    <empty2/>
    <raw><![CDATA[<not> & markup]]></raw>
    <?render fast?>
  </book>
</catalog>
"#;
        assert_eq!(out, expected);
        same_infoset(SAMPLE, &out, false);
        // Formatting is idempotent.
        assert_eq!(pretty(&out), out);
    }

    #[test]
    fn minify_keeps_data() {
        let out = format(SAMPLE, &FormatOptions::minify()).unwrap();
        assert!(!out.contains("<!-- top -->"));
        assert!(out.contains("<catalog xmlns=\"urn:books\" xmlns:x='urn:x'><book"));
        assert!(out.contains("<empty/><empty2/>"));
        assert!(out.contains("<price currency=\"EUR\">  12.50 </price>"));
        assert!(!out.contains('\n') || out.contains("keep\n"));
        same_infoset(SAMPLE, &out, true);
    }

    #[test]
    fn tabs_collapse_and_wrap() {
        let src = "<a><b one=\"1\" two=\"2\" three=\"3\"></b></a>";
        let out = format(
            src,
            &FormatOptions {
                indent: Some("\t".into()),
                collapse_empty: true,
                keep_comments: true,
                wrap_width: 20,
            },
        )
        .unwrap();
        assert_eq!(
            out,
            "<a>\n\t<b\n\t\tone=\"1\"\n\t\ttwo=\"2\"\n\t\tthree=\"3\"/>\n</a>\n"
        );
        same_infoset(src, &out, false);
    }

    #[test]
    fn refuses_ill_formed_input() {
        let e = format("<a><b></a>", &FormatOptions::default()).unwrap_err();
        assert_eq!(e.line, 1);
    }

    #[test]
    fn attribute_values_with_gt_and_newlines() {
        let src = "<a  x = \"1 > 0\"\n   y='a\nb'  ><c/></a >";
        let out = pretty(src);
        assert_eq!(out, "<a x=\"1 > 0\" y='a\nb'>\n  <c/>\n</a>\n");
        same_infoset(src, &out, false);
    }

    #[test]
    fn deep_documents_do_not_recurse() {
        let depth = 20_000;
        let src = format!("{}{}", "<d>".repeat(depth), "</d>".repeat(depth));
        // roxmltree caps nesting depth; either outcome must not overflow.
        let _ = format(&src, &FormatOptions::minify());
    }

    #[test]
    #[ignore]
    fn throughput() {
        let mut src = String::from("<root>");
        for i in 0..200_000 {
            src.push_str(&format!(
                "<item id=\"{i}\" kind='k'><name>Item &amp; {i}</name><v>{}</v></item>",
                i * 7
            ));
        }
        src.push_str("</root>");
        let t = std::time::Instant::now();
        crate::parse(&src).unwrap();
        println!("parse {:?}", t.elapsed());
        let t = std::time::Instant::now();
        let toks = tokenize(&src);
        println!("tokenize {:?} {}", t.elapsed(), toks.len());
        let t = std::time::Instant::now();
        let out = pretty(&src);
        let el = t.elapsed();
        let r = crate::check(&src);
        let el2 = t.elapsed() - el;
        let mb = src.len() as f64 / 1e6;
        println!(
            "{mb:.1} MB: format {:?} ({:.0} MB/s), check {:?} ({:.0} MB/s), out {} bytes, ok {}",
            el,
            mb / el.as_secs_f64(),
            el2,
            mb / el2.as_secs_f64(),
            out.len(),
            r.ok
        );
    }
}
