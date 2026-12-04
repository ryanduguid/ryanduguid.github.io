use super::{LOCATETAGEND, RAW_TEXT_TAGS, re};
use html5ever::tendril::{StrTendril, TendrilSink};
use html5ever::tokenizer::TokenSink;
use html5ever::tree_builder::{Tracer, TreeBuilderOpts};
use html5ever::{ParseOpts, Parser, ns, parse_document};
use markup5ever_rcdom::{Handle, Node, NodeData, RcDom};
use std::cell::RefCell;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;

#[derive(Default)]
pub(crate) struct CitationContext {
    pub(super) raw_starts: HashSet<usize>,
    pub(super) cdata_starts: HashSet<usize>,
    pub(crate) pairs: HashSet<(usize, usize)>,
}

struct Candidate<'a> {
    start: usize,
    name: &'a str,
    closing: bool,
}

#[derive(Default)]
struct Point<'a> {
    tags: Vec<Candidate<'a>>,
    cdata: bool,
}

fn points(text: &str) -> BTreeMap<usize, Point<'_>> {
    let mut ends = BTreeMap::<_, Point<'_>>::new();
    let tags = re(r"(?i)<(/?)([a-z][a-z0-9]*)(?=[\t\n\r\x0c />])", 0);
    for m in tags.captures_iter(text) {
        let name = m.get(2).expect("tag name");
        let closing = !m[1].is_empty();
        if !name.as_str().eq_ignore_ascii_case("cite")
            && (closing
                || !RAW_TEXT_TAGS
                    .iter()
                    .any(|tag| tag.eq_ignore_ascii_case(name.as_str())))
        {
            continue;
        }
        let tag = re(LOCATETAGEND, 0)
            .match_at(text, name.start())
            .expect("candidate starts with an ASCII tag name");
        let end = tag.get(0).expect("tag").end();
        if text.as_bytes()[end - 1] == b'>' {
            ends.entry(end).or_default().tags.push(Candidate {
                start: m.get(0).expect("opening bracket").start(),
                name: name.as_str(),
                closing,
            });
        }
    }
    for (start, _) in text.match_indices("<![CDATA[") {
        ends.entry(start).or_default().cdata = true;
    }
    ends
}

type Handles = HashMap<*const Node, Handle>;

#[derive(Default)]
struct OpenTags(RefCell<Handles>);

fn html_name(node: &Handle) -> Option<&str> {
    match &node.data {
        NodeData::Element { name, .. } if name.ns == ns!(html) => Some(&name.local),
        _ => None,
    }
}

impl Tracer for OpenTags {
    type Handle = Handle;
    fn trace_handle(&self, node: &Handle) {
        if let Some(name) = html_name(node)
            && (name == "cite" || RAW_TEXT_TAGS.contains(&name))
        {
            self.0.borrow_mut().insert(Rc::as_ptr(node), node.clone());
        }
    }
}

fn open_tags(parser: &Parser<RcDom>) -> Handles {
    let tags = OpenTags::default();
    parser.tokenizer.sink.trace_handles(&tags);
    tags.0.into_inner()
}

fn record_tag_changes(
    possible: Vec<Candidate<'_>>,
    before: &Handles,
    after: &Handles,
    opened: &mut Vec<(Handle, usize)>,
    result: &mut CitationContext,
) {
    for tag in possible {
        if tag.closing {
            for (node, start) in opened.iter() {
                if before.contains_key(&Rc::as_ptr(node)) && !after.contains_key(&Rc::as_ptr(node))
                {
                    result.pairs.insert((*start, tag.start));
                }
            }
        } else if let Some(node) = after.values().find(|node| {
            !before.contains_key(&Rc::as_ptr(node))
                && html_name(node).is_some_and(|name| name.eq_ignore_ascii_case(tag.name))
        }) {
            if tag.name.eq_ignore_ascii_case("cite") {
                opened.push((node.clone(), tag.start));
            } else {
                result.raw_starts.insert(tag.start);
            }
        }
    }
}

impl CitationContext {
    pub(super) fn for_document(text: &str) -> Option<Self> {
        if !re(r"(?i)<(?:svg|math)(?:[\t\n\r\x0c />]|$)", 0).is_match(text) {
            return None;
        }
        let mut result = Self::default();
        let mut parser = parse_document(
            RcDom::default(),
            ParseOpts {
                tree_builder: TreeBuilderOpts {
                    scripting_enabled: false,
                    ..Default::default()
                },
                ..Default::default()
            },
        );
        let mut opened = Vec::<(Handle, usize)>::new();
        let mut cursor = 0;
        // Only the final '>' of a real tag changes the open element stack. Feeding that
        // byte separately ties the browser's decision to the original source, including
        // tags containing quoted '>' characters and identical titles in two namespaces.
        for (pos, point) in points(text) {
            if !point.tags.is_empty() {
                parser.process(StrTendril::from_slice(&text[cursor..pos - 1]));
                let before = open_tags(&parser);
                parser.process(StrTendril::from_slice(">"));
                let after = open_tags(&parser);
                record_tag_changes(point.tags, &before, &after, &mut opened, &mut result);
                opened.retain(|(node, _)| after.contains_key(&Rc::as_ptr(node)));
                cursor = pos;
            }
            if point.cdata {
                parser.process(StrTendril::from_slice(&text[cursor..pos]));
                cursor = pos;
                if parser
                    .tokenizer
                    .sink
                    .adjusted_current_node_present_but_not_in_html_namespace()
                {
                    result.cdata_starts.insert(pos);
                }
            }
        }
        Some(result)
    }
}
