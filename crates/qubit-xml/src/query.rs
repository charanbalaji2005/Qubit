//! An XPath 1.0 subset over a parsed document.
//!
//! Supported: absolute and relative paths, `/` and `//`, `.`, `..`, `*`,
//! `prefix:name`, `@attr`, `@*`, `text()`, `node()`, `comment()`,
//! `processing-instruction()`, unions with `|`, `count(...)`, and
//! predicates: `[3]`, `[last()]`, `[@a]`, `[name]`, comparisons with
//! `= != < <= > >=` against strings or numbers, `contains()`,
//! `starts-with()`, `ends-with()`, `not()`, `and`, `or`.
//!
//! An unprefixed name matches elements in any namespace, so documents with
//! a default namespace can be queried without registering prefixes.

use crate::{parse, qname, strip_bom, Diagnostic, LineIndex, XML_NS};
use roxmltree::{Node, NodeType};
use serde::Serialize;
use std::time::Instant;

pub const MAX_MATCHES: usize = 5000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryMatch {
    /// element, attribute, text, comment, pi or document.
    pub kind: &'static str,
    pub name: String,
    /// A path that selects exactly this node, like `/a[1]/b[2]/@id`.
    pub path: String,
    pub line: u32,
    pub column: u32,
    /// String value, at most 400 characters.
    pub value: String,
    /// The node's source, for elements, at most 4000 characters.
    pub xml: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub total: usize,
    pub truncated: bool,
    pub matches: Vec<QueryMatch>,
    pub micros: u64,
}

// ----------------------------------------------------------------- syntax --

#[derive(Debug, Clone, PartialEq)]
enum Axis {
    Child,
    Attribute,
    SelfNode,
    Parent,
}

#[derive(Debug, Clone, PartialEq)]
enum Test {
    Name {
        prefix: Option<String>,
        local: Option<String>,
    }, // local None = *
    Text,
    Node,
    Comment,
    Pi,
}

#[derive(Debug, Clone, PartialEq)]
enum Operand {
    Attr(Test),
    Child(Test),
    Text,
    Dot,
}

#[derive(Debug, Clone, PartialEq)]
enum Lit {
    Str(String),
    Num(f64),
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Op {
    Eq,
    Ne,
    Lt,
    Le,
    Gt,
    Ge,
}

#[derive(Debug, Clone, PartialEq)]
enum Cond {
    Index(usize),
    Last,
    Exists(Operand),
    Cmp(Operand, Op, Lit),
    Func(String, Operand, String),
    Not(Box<Cond>),
    And(Box<Cond>, Box<Cond>),
    Or(Box<Cond>, Box<Cond>),
}

#[derive(Debug, Clone, PartialEq)]
struct Step {
    descendant: bool, // preceded by //
    axis: Axis,
    test: Test,
    preds: Vec<Cond>,
}

struct Parser<'q> {
    s: &'q str,
    i: usize,
    nesting: usize,
    terms: usize,
}

/// Deepest `(` / `not(` nesting accepted in a predicate.
const MAX_NESTING: usize = 64;

type PResult<T> = Result<T, String>;

impl<'q> Parser<'q> {
    fn ws(&mut self) {
        while let Some(c) = self.s[self.i..]
            .chars()
            .next()
            .filter(|c| c.is_whitespace())
        {
            self.i += c.len_utf8();
        }
    }
    fn peek(&mut self, t: &str) -> bool {
        self.ws();
        self.s[self.i..].starts_with(t)
    }
    fn eat(&mut self, t: &str) -> bool {
        if self.peek(t) {
            self.i += t.len();
            true
        } else {
            false
        }
    }
    fn expect(&mut self, t: &str) -> PResult<()> {
        if self.eat(t) {
            Ok(())
        } else {
            Err(format!("expected \"{t}\" at column {}", self.i + 1))
        }
    }
    fn name(&mut self) -> PResult<String> {
        self.ws();
        let rest = &self.s[self.i..];
        let len = rest
            .char_indices()
            .find(|(k, c)| {
                !(c.is_alphanumeric() || *c == '_' || (*k > 0 && matches!(c, '-' | '.')))
            })
            .map(|(k, _)| k)
            .unwrap_or(rest.len());
        if len == 0 {
            return Err(format!("expected a name at column {}", self.i + 1));
        }
        self.i += len;
        Ok(rest[..len].to_string())
    }
    fn name_test(&mut self) -> PResult<Test> {
        if self.eat("*") {
            return Ok(Test::Name {
                prefix: None,
                local: None,
            });
        }
        let first = self.name()?;
        if self.s[self.i..].starts_with(':') && !self.s[self.i..].starts_with("::") {
            self.i += 1;
            let local = if self.eat("*") {
                None
            } else {
                Some(self.name()?)
            };
            return Ok(Test::Name {
                prefix: Some(first),
                local,
            });
        }
        Ok(Test::Name {
            prefix: None,
            local: Some(first),
        })
    }
    fn kind_test(&mut self) -> Option<Test> {
        for (kw, t) in [
            ("text()", Test::Text),
            ("node()", Test::Node),
            ("comment()", Test::Comment),
            ("processing-instruction()", Test::Pi),
        ] {
            if self.eat(kw) {
                return Some(t);
            }
        }
        None
    }

    fn step(&mut self, descendant: bool) -> PResult<Step> {
        let (axis, test) = if self.eat("..") {
            (Axis::Parent, Test::Node)
        } else if self.eat(".") {
            (Axis::SelfNode, Test::Node)
        } else if self.eat("@") {
            (Axis::Attribute, self.name_test()?)
        } else if let Some(t) = self.kind_test() {
            (Axis::Child, t)
        } else {
            (Axis::Child, self.name_test()?)
        };
        let mut preds = Vec::new();
        while self.eat("[") {
            preds.push(self.or()?);
            self.expect("]")?;
        }
        Ok(Step {
            descendant,
            axis,
            test,
            preds,
        })
    }

    fn path(&mut self) -> PResult<Vec<Step>> {
        let mut steps = Vec::new();
        let mut descendant = if self.eat("//") {
            true
        } else {
            self.eat("/");
            false
        };
        self.ws();
        if self.i >= self.s.len() || self.peek("|") || self.peek(")") {
            if descendant {
                return Err("\"//\" must be followed by a step".into());
            }
            return Ok(steps); // "/" alone: the document
        }
        loop {
            steps.push(self.step(descendant)?);
            if self.eat("//") {
                descendant = true;
            } else if self.eat("/") {
                descendant = false;
            } else {
                return Ok(steps);
            }
        }
    }

    fn operand(&mut self) -> PResult<Operand> {
        if self.eat("@") {
            Ok(Operand::Attr(self.name_test()?))
        } else if self.eat("text()") {
            Ok(Operand::Text)
        } else if self.eat(".") {
            Ok(Operand::Dot)
        } else {
            Ok(Operand::Child(self.name_test()?))
        }
    }

    fn literal(&mut self) -> PResult<Lit> {
        self.ws();
        let rest = &self.s[self.i..];
        if let Some(q) = rest.chars().next().filter(|c| *c == '\'' || *c == '"') {
            let end = rest[1..]
                .find(q)
                .ok_or_else(|| format!("unterminated string at column {}", self.i + 1))?;
            self.i += end + 2;
            return Ok(Lit::Str(rest[1..1 + end].to_string()));
        }
        let len = rest
            .find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-'))
            .unwrap_or(rest.len());
        let n = rest[..len]
            .parse::<f64>()
            .map_err(|_| format!("expected a string or number at column {}", self.i + 1))?;
        self.i += len;
        Ok(Lit::Num(n))
    }

    fn string_lit(&mut self) -> PResult<String> {
        match self.literal()? {
            Lit::Str(s) => Ok(s),
            Lit::Num(n) => Ok(n.to_string()),
        }
    }

    fn or(&mut self) -> PResult<Cond> {
        let mut c = self.and()?;
        while self.eat("or ") {
            c = Cond::Or(Box::new(c), Box::new(self.and()?));
        }
        Ok(c)
    }
    fn and(&mut self) -> PResult<Cond> {
        let mut c = self.atom()?;
        while self.eat("and ") {
            c = Cond::And(Box::new(c), Box::new(self.atom()?));
        }
        Ok(c)
    }
    fn atom(&mut self) -> PResult<Cond> {
        // and/or chains nest to the left, so their length is bounded too.
        self.terms += 1;
        if self.terms > 256 {
            return Err("a query may hold at most 256 conditions".into());
        }
        self.ws();
        let group = self.eat("(");
        let negate = !group && self.eat("not(");
        if group || negate {
            self.nesting += 1;
            if self.nesting > MAX_NESTING {
                return Err(format!(
                    "parentheses nested deeper than {MAX_NESTING} levels"
                ));
            }
            let c = self.or()?;
            self.expect(")")?;
            self.nesting -= 1;
            return Ok(if negate { Cond::Not(Box::new(c)) } else { c });
        }
        if self.eat("last()") {
            return Ok(Cond::Last);
        }
        for f in ["contains", "starts-with", "ends-with"] {
            if self.eat(&format!("{f}(")) {
                let o = self.operand()?;
                self.expect(",")?;
                let l = self.string_lit()?;
                self.expect(")")?;
                return Ok(Cond::Func(f.to_string(), o, l));
            }
        }
        if self.s[self.i..].starts_with(|c: char| c.is_ascii_digit()) {
            let Lit::Num(n) = self.literal()? else {
                unreachable!()
            };
            if n < 1.0 || n.fract() != 0.0 {
                return Err(format!("position must be a whole number from 1, not {n}"));
            }
            return Ok(Cond::Index(n as usize));
        }
        let o = self.operand()?;
        let op = [
            ("!=", Op::Ne),
            ("<=", Op::Le),
            (">=", Op::Ge),
            ("=", Op::Eq),
            ("<", Op::Lt),
            (">", Op::Gt),
        ]
        .into_iter()
        .find(|(t, _)| self.eat(t))
        .map(|(_, o)| o);
        match op {
            Some(op) => Ok(Cond::Cmp(o, op, self.literal()?)),
            None => Ok(Cond::Exists(o)),
        }
    }
}

fn parse_query(q: &str) -> PResult<Vec<Vec<Step>>> {
    let mut q = q.trim();
    // count(PATH) as the whole expression; the total is the count.
    if let Some(inner) = q.strip_prefix("count(").and_then(|r| r.strip_suffix(')')) {
        let mut depth = 0i32;
        let balanced = inner.chars().all(|c| {
            depth += match c {
                '(' => 1,
                ')' => -1,
                _ => 0,
            };
            depth >= 0
        }) && depth == 0;
        if balanced {
            q = inner;
        }
    }
    if q.is_empty() {
        return Err("enter a path such as //item or /root/item[@id='1']".into());
    }
    let mut p = Parser {
        s: q,
        i: 0,
        nesting: 0,
        terms: 0,
    };
    let mut paths = vec![p.path()?];
    while p.eat("|") {
        paths.push(p.path()?);
    }
    p.ws();
    if p.i < q.len() {
        return Err(format!(
            "unexpected \"{}\" at column {}",
            q[p.i..].chars().take(12).collect::<String>(),
            p.i + 1
        ));
    }
    Ok(paths)
}

// ------------------------------------------------------------- evaluation --

#[derive(Clone, Copy)]
enum Item<'a, 'i> {
    Node(Node<'a, 'i>),
    Attr(Node<'a, 'i>, usize),
}

impl<'a, 'i> Item<'a, 'i> {
    fn key(&self) -> (u32, usize) {
        match self {
            Item::Node(n) => (n.id().get(), 0),
            Item::Attr(n, k) => (n.id().get(), k + 1),
        }
    }
    fn string_value(&self) -> String {
        match self {
            Item::Attr(n, k) => n
                .attributes()
                .nth(*k)
                .map(|a| a.value().to_string())
                .unwrap_or_default(),
            Item::Node(n) => match n.node_type() {
                NodeType::Text | NodeType::Comment => n.text().unwrap_or("").to_string(),
                NodeType::PI => n.pi().and_then(|p| p.value).unwrap_or("").to_string(),
                _ => n
                    .descendants()
                    .filter(|d| d.is_text())
                    .filter_map(|d| d.text())
                    .collect(),
            },
        }
    }
}

fn name_matches(
    node: Node,
    ns: Option<&str>,
    name: &str,
    prefix: &Option<String>,
    local: &Option<String>,
) -> bool {
    if let Some(l) = local {
        if l != name {
            return false;
        }
    }
    match prefix {
        None => true,
        Some(p) if p == "xml" => ns == Some(XML_NS),
        Some(p) => match node.lookup_namespace_uri(Some(p.as_str())) {
            Some(uri) => ns == Some(uri),
            None => false,
        },
    }
}

fn test_node(n: Node, t: &Test) -> bool {
    match t {
        Test::Node => true,
        Test::Text => n.is_text(),
        Test::Comment => n.is_comment(),
        Test::Pi => n.is_pi(),
        Test::Name { prefix, local } => {
            n.is_element()
                && name_matches(
                    n,
                    n.tag_name().namespace(),
                    n.tag_name().name(),
                    prefix,
                    local,
                )
        }
    }
}

fn axis_items<'a, 'i>(ctx: Item<'a, 'i>, axis: &Axis, test: &Test, out: &mut Vec<Item<'a, 'i>>) {
    let n = match ctx {
        Item::Node(n) => n,
        Item::Attr(n, _) => {
            match axis {
                Axis::Parent => out.push(Item::Node(n)),
                Axis::SelfNode => out.push(ctx),
                _ => {}
            }
            return;
        }
    };
    match axis {
        Axis::Child => out.extend(n.children().filter(|c| test_node(*c, test)).map(Item::Node)),
        Axis::SelfNode => {
            if test_node(n, test) {
                out.push(ctx)
            }
        }
        Axis::Parent => out.extend(n.parent().map(Item::Node)),
        Axis::Attribute => {
            if let Test::Name { prefix, local } = test {
                for (k, a) in n.attributes().enumerate() {
                    if name_matches(n, a.namespace(), a.name(), prefix, local) {
                        out.push(Item::Attr(n, k));
                    }
                }
            }
        }
    }
}

fn operand_values(item: Item, o: &Operand) -> Vec<String> {
    let mut v = Vec::new();
    match o {
        Operand::Attr(t) => {
            let mut tmp = Vec::new();
            axis_items(item, &Axis::Attribute, t, &mut tmp);
            v.extend(tmp.iter().map(Item::string_value));
        }
        Operand::Child(t) => {
            let mut tmp = Vec::new();
            axis_items(item, &Axis::Child, t, &mut tmp);
            v.extend(tmp.iter().map(Item::string_value));
        }
        Operand::Text => {
            let mut tmp = Vec::new();
            axis_items(item, &Axis::Child, &Test::Text, &mut tmp);
            v.extend(tmp.iter().map(Item::string_value));
        }
        Operand::Dot => v.push(item.string_value()),
    }
    v
}

fn compare(value: &str, op: Op, lit: &Lit) -> bool {
    let num = |a: f64, b: f64| match op {
        Op::Eq => a == b,
        Op::Ne => a != b,
        Op::Lt => a < b,
        Op::Le => a <= b,
        Op::Gt => a > b,
        Op::Ge => a >= b,
    };
    match lit {
        Lit::Num(b) => value
            .trim()
            .parse::<f64>()
            .map(|a| num(a, *b))
            .unwrap_or(false),
        Lit::Str(b) => match op {
            Op::Eq => value == b,
            Op::Ne => value != b,
            _ => match (value.trim().parse::<f64>(), b.trim().parse::<f64>()) {
                (Ok(a), Ok(b)) => num(a, b),
                _ => false,
            },
        },
    }
}

fn eval_cond(item: Item, pos: usize, last: usize, c: &Cond) -> bool {
    match c {
        Cond::Index(k) => pos == *k,
        Cond::Last => pos == last,
        Cond::Exists(o) => !operand_values(item, o).is_empty(),
        Cond::Cmp(o, op, lit) => operand_values(item, o).iter().any(|v| compare(v, *op, lit)),
        Cond::Func(f, o, s) => operand_values(item, o).iter().any(|v| match f.as_str() {
            "contains" => v.contains(s.as_str()),
            "starts-with" => v.starts_with(s.as_str()),
            _ => v.ends_with(s.as_str()),
        }),
        Cond::Not(c) => !eval_cond(item, pos, last, c),
        Cond::And(a, b) => eval_cond(item, pos, last, a) && eval_cond(item, pos, last, b),
        Cond::Or(a, b) => eval_cond(item, pos, last, a) || eval_cond(item, pos, last, b),
    }
}

fn eval_path<'a, 'i>(doc: &'a roxmltree::Document<'i>, steps: &[Step]) -> Vec<Item<'a, 'i>> {
    let mut ctx = vec![Item::Node(doc.root())];
    for step in steps {
        let mut sources = Vec::new();
        if step.descendant {
            for c in &ctx {
                if let Item::Node(n) = c {
                    sources.extend(n.descendants().map(Item::Node));
                }
            }
            sources.sort_by_key(Item::key);
            sources.dedup_by_key(|i| i.key());
        } else {
            sources = ctx;
        }
        let mut next = Vec::new();
        let mut cand = Vec::new();
        for src in sources {
            cand.clear();
            axis_items(src, &step.axis, &step.test, &mut cand);
            for p in &step.preds {
                let last = cand.len();
                let mut pos = 0;
                cand.retain(|it| {
                    pos += 1;
                    eval_cond(*it, pos, last, p)
                });
            }
            next.extend_from_slice(&cand);
        }
        next.sort_by_key(Item::key);
        next.dedup_by_key(|i| i.key());
        ctx = next;
        if ctx.is_empty() {
            break;
        }
    }
    ctx
}

fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        let mut t: String = s.chars().take(max).collect();
        t.push('…');
        t
    }
}

fn element_path(n: Node) -> String {
    let mut parts = Vec::new();
    let mut cur = Some(n);
    while let Some(e) = cur.filter(|e| e.is_element()) {
        let name = qname(e, e.tag_name().namespace(), e.tag_name().name());
        let idx = 1 + e
            .prev_siblings()
            .skip(1)
            .filter(|s| s.is_element() && s.tag_name() == e.tag_name())
            .count();
        parts.push(format!("{name}[{idx}]"));
        cur = e.parent();
    }
    parts.reverse();
    format!("/{}", parts.join("/"))
}

fn describe(src: &str, lines: &LineIndex, item: Item) -> QueryMatch {
    match item {
        Item::Attr(n, k) => {
            let a = n.attributes().nth(k).expect("attribute index");
            let name = if a.namespace() == Some(XML_NS) {
                format!("xml:{}", a.name())
            } else {
                qname(n, a.namespace(), a.name())
            };
            let (line, column) = lines.pos(a.range().start);
            QueryMatch {
                kind: "attribute",
                path: format!("{}/@{name}", element_path(n)),
                name,
                line,
                column,
                value: truncate(a.value(), 400),
                xml: None,
            }
        }
        Item::Node(n) => {
            let (line, column) = lines.pos(n.range().start);
            let value = truncate(&item.string_value(), 400);
            let (kind, name, path) = match n.node_type() {
                NodeType::Root => ("document", "/".to_string(), "/".to_string()),
                NodeType::Element => (
                    "element",
                    qname(n, n.tag_name().namespace(), n.tag_name().name()),
                    element_path(n),
                ),
                NodeType::Text => {
                    let k = 1 + n.prev_siblings().skip(1).filter(|s| s.is_text()).count();
                    (
                        "text",
                        "#text".into(),
                        format!("{}/text()[{k}]", element_path(n.parent().unwrap_or(n))),
                    )
                }
                NodeType::Comment => (
                    "comment",
                    "#comment".into(),
                    format!("{}/comment()", element_path(n.parent().unwrap_or(n))),
                ),
                NodeType::PI => {
                    let t = n.pi().map(|p| p.target.to_string()).unwrap_or_default();
                    (
                        "pi",
                        t.clone(),
                        format!(
                            "{}/processing-instruction('{t}')",
                            element_path(n.parent().unwrap_or(n))
                        ),
                    )
                }
            };
            let xml = n.is_element().then(|| truncate(&src[n.range()], 4000));
            QueryMatch {
                kind,
                name,
                path,
                line,
                column,
                value,
                xml,
            }
        }
    }
}

/// Runs an XPath-subset query. Errors in the query are reported at line 0
/// so they are not mistaken for positions in the document.
pub fn query(src: &str, expr: &str) -> Result<QueryResult, Diagnostic> {
    let src = strip_bom(src);
    let paths = parse_query(expr).map_err(|m| Diagnostic {
        severity: crate::Severity::Error,
        line: 0,
        column: 0,
        message: format!("query: {m}"),
        snippet: expr.to_string(),
    })?;
    let doc = parse(src)?;
    let started = Instant::now();
    let mut all: Vec<Item> = paths.iter().flat_map(|p| eval_path(&doc, p)).collect();
    all.sort_by_key(Item::key);
    all.dedup_by_key(|i| i.key());
    let total = all.len();
    let lines = LineIndex::new(src);
    let matches = all
        .iter()
        .take(MAX_MATCHES)
        .map(|i| describe(src, &lines, *i))
        .collect();
    Ok(QueryResult {
        total,
        truncated: total > MAX_MATCHES,
        matches,
        micros: started.elapsed().as_micros() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const DOC: &str = r#"<shop xmlns="urn:shop" xmlns:p="urn:p">
  <item id="1" p:tag="new"><name>Lamp</name><price>12.5</price></item>
  <item id="2"><name>Desk</name><price>120</price><note>big desk</note></item>
  <item id="3"><name>Chair</name><price>45</price></item>
  <!-- end -->
</shop>"#;

    fn names(q: &str) -> Vec<String> {
        query(DOC, q)
            .unwrap()
            .matches
            .into_iter()
            .map(|m| m.value)
            .collect()
    }

    #[test]
    fn paths_and_predicates() {
        assert_eq!(names("/shop/item/name"), ["Lamp", "Desk", "Chair"]);
        assert_eq!(names("//name"), ["Lamp", "Desk", "Chair"]);
        assert_eq!(names("//item[2]/name"), ["Desk"]);
        assert_eq!(names("//item[last()]/name"), ["Chair"]);
        assert_eq!(names("//item[@id='3']/name"), ["Chair"]);
        assert_eq!(names("//item[price > 40]/name"), ["Desk", "Chair"]);
        assert_eq!(names("//item[price >= 45 and price < 100]/name"), ["Chair"]);
        assert_eq!(names("//item[note]/@id"), ["2"]);
        assert_eq!(names("//item[not(note)]/@id"), ["1", "3"]);
        assert_eq!(names("//item[contains(name, 'es')]/@id"), ["2"]);
        assert_eq!(
            names("//item[starts-with(name,'L') or ends-with(name,'r')]/@id"),
            ["1", "3"]
        );
        assert_eq!(names("//@p:tag"), ["new"]);
        assert_eq!(names("//p:*"), Vec::<String>::new());
        assert_eq!(names("//name/text()"), ["Lamp", "Desk", "Chair"]);
        assert_eq!(names("//name[.='Desk']/../price"), ["120"]);
        assert_eq!(names("//comment()"), [" end "]);
        assert_eq!(names("//item[1]/name | //item[3]/name"), ["Lamp", "Chair"]);
        assert_eq!(query(DOC, "count(//item)").unwrap().total, 3);
        assert_eq!(query(DOC, "count(//item[(@id='1')])").unwrap().total, 1);
        assert_eq!(names("//item[\u{a0}@id='2']/name"), ["Desk"]);
    }

    #[test]
    fn positions_and_paths() {
        let r = query(DOC, "//item[2]/@id").unwrap();
        let m = &r.matches[0];
        assert_eq!((m.kind, m.line, m.column), ("attribute", 3, 9));
        assert_eq!(m.path, "/shop[1]/item[2]/@id");
        let r = query(DOC, "//note").unwrap();
        assert_eq!(r.matches[0].xml.as_deref(), Some("<note>big desk</note>"));
    }

    #[test]
    fn query_errors() {
        let deep = format!("//item[{}1{}]", "(".repeat(100_000), ")".repeat(100_000));
        let long_chain = format!("//item[{}]", vec!["@id"; 100_000].join(" and "));
        let union_of_counts = "count(//a) | count(//b)";
        for bad in [
            "",
            "//",
            "//item[",
            "//item[@id=]",
            "//item]",
            "//item[0]",
            "//item[\u{a0}@x",
            &deep,
            &long_chain,
            union_of_counts,
        ] {
            let e = query(DOC, bad).unwrap_err();
            assert_eq!(e.line, 0, "{bad}: {}", e.message);
        }
        // Errors in the document keep their real position.
        assert_eq!(query("<a>", "/a").unwrap_err().line, 1);
    }
}
