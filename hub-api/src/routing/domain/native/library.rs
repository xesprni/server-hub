//! Construct the local collections from this source revision only. Preserve
//! original files separately so ordinary native selections keep their order.
use super::*;
use shared::routing::{LIBRARY, Service};

fn unique<'a>(key: &'a str, input: &'a Library, budget: &mut usize) -> Result<Vec<&'a Item>> {
    let mut rows = vec![];
    expand(
        key,
        input,
        &mut BTreeSet::new(),
        budget,
        &mut rows,
        &mut vec![],
    )?;
    let mut seen = HashSet::new();
    rows.retain(|item| seen.insert(item.rule.as_str()));
    Ok(rows)
}

// Split a subset out of the parent and include it back at its explicit position.
// This makes the parent's dependants see the same additions as the standalone set.
fn service(graph: &mut Library, s: &Service) -> Result<()> {
    let mut rules = if s.base.is_empty() {
        vec![]
    } else if s.suffixes.is_empty() {
        graph.get(&s.base).ok_or(MISSING)?.clone()
    } else {
        let mut chosen = vec![];
        let parent = graph.get_mut(&s.base).ok_or(MISSING)?;
        parent.retain(|row| {
            if let Row::Rule(item) = row
                && let Some(name) = item.rule.strip_prefix("DOMAIN-SUFFIX,")
                && s.suffixes.iter().any(|k| k == name)
            {
                chosen.push(row.clone());
                return false;
            }
            true
        });
        ensure(
            chosen.len() == s.suffixes.len(),
            conflict("project selection changed"),
        )?;
        parent.push(Row::Include(s.key.clone(), vec![]));
        chosen
    };
    for text in &s.append {
        rules.push(Row::Rule(Item {
            rule: canonical(text)?,
            tags: vec![],
        }));
    }
    ensure(!rules.is_empty(), BAD)?;
    graph.insert(s.key.clone(), rules);
    Ok(())
}
fn project(raw: &Library, budget: &mut usize) -> Result<Library> {
    // Direct conditions precede included children. A service is flattened
    // once, a collection retains its ordered edges and attribute predicates.
    let mut ordered = raw.clone();
    for rows in ordered.values_mut() {
        rows.sort_by_key(|row| matches!(row, Row::Include(..)));
    }
    let mut graph = Library::new();
    let mut bytes = 0;
    for (key, rows) in &ordered {
        let items = if LIBRARY.is_group(key) {
            rows.clone()
        } else {
            let values = unique(key, &ordered, budget)?;
            bytes += values.iter().map(|r| r.rule.len() + 1).sum::<usize>();
            ensure(bytes <= 100 << 20, BAD)?;
            values.into_iter().cloned().map(Row::Rule).collect()
        };
        graph.insert(key.clone(), items);
    }
    for c in &LIBRARY.collections {
        graph.entry(c.key.clone()).or_default().extend(
            c.members
                .iter()
                .map(|key| Row::Include(key.clone(), vec![])),
        );
    }
    for s in &LIBRARY.services {
        service(&mut graph, s)?;
    }
    Ok(graph)
}

fn definition(rows: &[Row]) -> String {
    let mut body = String::new();
    for row in rows {
        let attrs = match row {
            Row::Rule(item) => {
                body += &item.rule;
                &item.tags
            }
            Row::Include(key, tags) => {
                body += &format!("include:{}", LIBRARY.path(key));
                tags
            }
        };
        for tag in attrs {
            body.push(' ');
            body += tag;
        }
        body.push('\n');
    }
    body
}
pub(super) fn insert(
    files: &mut Files,
    path: String,
    body: String,
    kind: &str,
    items: &[&Item],
    bytes: &mut usize,
) -> Result<()> {
    let mut payload = String::new();
    let mut reason = String::new();
    for item in items {
        if item.rule.starts_with("DOMAIN-REGEX,") {
            reason = "unverified-domain-regex".to_owned();
        }
        payload += &item.rule;
        payload.push('\n');
    }
    *bytes += payload.len() + body.len();
    ensure(
        *bytes <= 100 << 20 && files.len() < MAX_FILES && path_allowed(&path),
        BAD,
    )?;
    let row = SourceFile {
        digest: hash(&body),
        body,
        payload,
        reason,
        client: "mihomo".into(),
        kind: kind.into(),
        format: "classical".into(),
        entries: items.len() as i32,
    };
    ensure(files.insert(path, row).is_none(), BAD)
}

pub(super) fn build(raw: &Library, files: &mut Files, summary: &mut V) -> Result<()> {
    let mut budget = 5_000_000;
    let graph = project(raw, &mut budget)?;
    let mut bytes = 0;
    let mut includes = 0;
    for (name, rows) in &graph {
        includes += rows
            .iter()
            .filter(|x| matches!(x, Row::Include(..)))
            .count();
        let mut rules = unique(name, &graph, &mut budget)?;
        let kind = if LIBRARY.is_group(name) {
            "groups"
        } else {
            "services"
        };
        insert(
            files,
            LIBRARY.path(name),
            definition(rows),
            kind,
            &rules,
            &mut bytes,
        )?;
        if LIBRARY.routing.contains(name) {
            // Address matches are inlined by the plan with no-resolve.
            rules.retain(|r| !r.tags.iter().any(|t| t == "@ads") && !r.rule.starts_with("IP-"));
            ensure(!rules.is_empty(), BAD)?;
            let body = rules
                .iter()
                .map(|r| r.rule.as_str())
                .collect::<Vec<_>>()
                .join("\n");
            insert(
                files,
                format!("local/routing/{name}"),
                body,
                "variants",
                &rules,
                &mut bytes,
            )?;
        }
    }
    sites::build(raw, files, &mut bytes, &mut budget)?;
    let counts = &mut summary["counts"];
    counts["nativeFiles"] = json!(raw.len());
    counts["collections"] = json!(graph.len());
    counts["collectionIncludes"] = json!(includes);
    counts["files"] = json!(files.len());
    counts["groups"] = json!(files.values().filter(|f| f.kind == "groups").count());
    counts["rules"] = json!(files.values().map(|f| i64::from(f.entries)).sum::<i64>());
    counts["limited"] = json!(files.values().filter(|f| !f.reason.is_empty()).count());
    Ok(())
}

#[test]
fn local_recipes_preserve_parent_order_and_filter_tags() {
    let mut raw = Library::new();
    for service in &LIBRARY.services {
        if service.base.is_empty() {
            continue;
        }
        let rows = raw
            .entry(service.base.clone())
            .or_insert_with(|| parse_v2("input.example\nfull:ad.example @ads").unwrap());
        for domain in &service.suffixes {
            rows.extend(parse_v2(domain).unwrap());
        }
    }
    raw.insert(
        "category-ai-!cn".into(),
        parse_v2("include:openai\ntail.example").unwrap(),
    );
    for name in shared::routing::plan::sites() {
        raw.entry(name.split('@').next().unwrap().into())
            .or_insert(parse_v2("fixture.example @cn").unwrap());
    }
    let mut files = Files::new();
    build(&raw, &mut files, &mut json!({"counts":{}})).unwrap();
    let ai = &files["local/routing/ai"].payload;
    assert!(ai.contains("tail.example") && !ai.contains("ad.example") && !ai.contains("IP-"));
    assert_eq!(ai.matches("input.example").count(), 1);
    assert!(files["local/services/claude"].payload.contains("IP-CIDR,"));
    let finance = &files["local/groups/category-finance"].payload;
    assert!(finance.find("bbae.com").unwrap() < finance.find("tradingview.com").unwrap());
    raw.remove("anthropic");
    assert!(project(&raw, &mut 5_000_000).is_err());
}
