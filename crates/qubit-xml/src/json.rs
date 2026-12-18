//! XML to JSON, keeping document order.
//!
//! Conventions: attributes become `"@name"`, repeated child elements become
//! arrays, an element with only text becomes a string, text next to
//! attributes or children goes in `"#text"`, and an empty element is `null`.
//! Comments and processing instructions are left out.

use crate::{parse, qname, strip_bom, Diagnostic, XML_NS};
use roxmltree::Node;

enum J {
    Null,
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

fn convert(n: Node) -> J {
    let mut fields: Vec<(String, J)> = Vec::new();
    for a in n.attributes() {
        let name = if a.namespace() == Some(XML_NS) {
            format!("xml:{}", a.name())
        } else {
            qname(n, a.namespace(), a.name())
        };
        fields.push((format!("@{name}"), J::Str(a.value().to_string())));
    }
    let has_children = n.children().any(|c| c.is_element());
    let mut text = String::new();
    for c in n.children() {
        if c.is_element() {
            let key = qname(c, c.tag_name().namespace(), c.tag_name().name());
            let value = convert(c);
            match fields.iter_mut().find(|(k, _)| *k == key) {
                Some((_, J::Arr(items))) => items.push(value),
                Some((_, slot)) => {
                    let first = std::mem::replace(slot, J::Null);
                    *slot = J::Arr(vec![first, value]);
                }
                None => fields.push((key, value)),
            }
        } else if c.is_text() {
            let t = c.text().unwrap_or("");
            if has_children {
                // Mixed content: layout whitespace is dropped, words joined.
                let t = t.trim();
                if !t.is_empty() {
                    if !text.is_empty() {
                        text.push(' ');
                    }
                    text.push_str(t);
                }
            } else {
                text.push_str(t);
            }
        }
    }
    if fields.is_empty() {
        return if text.is_empty() {
            J::Null
        } else {
            J::Str(text)
        };
    }
    if !text.trim().is_empty() {
        fields.push(("#text".into(), J::Str(text)));
    }
    J::Obj(fields)
}

fn write(j: &J, depth: usize, out: &mut String) {
    let pad = |out: &mut String, d: usize| {
        out.push('\n');
        for _ in 0..d {
            out.push_str("  ");
        }
    };
    match j {
        J::Null => out.push_str("null"),
        J::Str(s) => out.push_str(&serde_json::to_string(s).expect("string serialises")),
        J::Arr(items) => {
            out.push('[');
            for (k, v) in items.iter().enumerate() {
                if k > 0 {
                    out.push(',');
                }
                pad(out, depth + 1);
                write(v, depth + 1, out);
            }
            pad(out, depth);
            out.push(']');
        }
        J::Obj(fields) => {
            out.push('{');
            for (k, (name, v)) in fields.iter().enumerate() {
                if k > 0 {
                    out.push(',');
                }
                pad(out, depth + 1);
                out.push_str(&serde_json::to_string(name).expect("string serialises"));
                out.push_str(": ");
                write(v, depth + 1, out);
            }
            pad(out, depth);
            out.push('}');
        }
    }
}

/// Converts a document to pretty-printed JSON.
pub fn to_json(src: &str) -> Result<String, Diagnostic> {
    let src = strip_bom(src);
    let doc = parse(src)?;
    let depth = crate::max_depth(&doc);
    if depth > crate::MAX_RECURSION {
        return Err(Diagnostic::error(
            src,
            1,
            1,
            format!(
                "elements are nested {depth} levels deep; JSON conversion supports up to {}",
                crate::MAX_RECURSION
            ),
        ));
    }
    let root = doc.root_element();
    let top = J::Obj(vec![(
        qname(root, root.tag_name().namespace(), root.tag_name().name()),
        convert(root),
    )]);
    let mut out = String::with_capacity(src.len());
    write(&top, 0, &mut out);
    out.push('\n');
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refuses_extreme_nesting_instead_of_overflowing() {
        let n = 200_000;
        let src = format!("{}{}", "<a>".repeat(n), "</a>".repeat(n));
        assert!(to_json(&src).is_err());
    }

    #[test]
    fn converts_in_order() {
        let src = r#"<r xmlns:x="urn:x" v="1"><b>two</b><a>one</a><a x:k="k">three</a><e/><m>hi <i>there</i> you</m><q>"&amp;"</q></r>"#;
        let out = to_json(src).unwrap();
        let v: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["r"]["@v"], "1");
        assert_eq!(v["r"]["b"], "two");
        assert_eq!(v["r"]["a"][0], "one");
        assert_eq!(v["r"]["a"][1]["@x:k"], "k");
        assert_eq!(v["r"]["a"][1]["#text"], "three");
        assert!(v["r"]["e"].is_null());
        assert_eq!(v["r"]["m"]["i"], "there");
        assert_eq!(v["r"]["m"]["#text"], "hi you");
        assert_eq!(v["r"]["q"], "\"&\"");
        // Document order, not alphabetical.
        assert!(out.find("\"b\"").unwrap() < out.find("\"a\"").unwrap());
    }
}
