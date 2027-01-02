//! Server-expanded node predicates shared by routing and group removal checks.
use super::*;
use regex::{RegexSet, RegexSetBuilder};
fn matcher(terms: &[String], regex: bool) -> Result<RegexSet> {
    ensure(
        terms.len() <= 16
            && terms.iter().all(|s| {
                !s.is_empty() && s.chars().count() <= 128 && !s.chars().any(char::is_control)
            }),
        BAD,
    )?;
    let expressions = terms
        .iter()
        .map(|s| if regex { s.clone() } else { regex::escape(s) });
    RegexSetBuilder::new(expressions)
        .case_insensitive(true)
        .size_limit(262144)
        .dfa_size_limit(262144)
        .build()
        .map_err(|_| BAD)
}

pub(crate) fn matching<'a>(
    pool: &'a [V],
    field: &str,
    mode: &str,
    include: &[String],
    exclude: &[String],
    sort: &str,
) -> Result<Vec<&'a V>> {
    ensure(matches!(sort, "id-asc" | "name-asc" | "name-desc"), BAD)?;
    let mut found = vec![];
    if field == "region" {
        ensure(
            mode == "keyword"
                && include.len() <= 16
                && exclude.len() <= 16
                && include.iter().chain(exclude).all(|s| {
                    s == "Other" || s.len() == 2 && s.bytes().all(|x| x.is_ascii_uppercase())
                }),
            BAD,
        )?;
        for n in pool {
            let region = n["region"].as_str().ok_or(BAD)?;
            if (include.is_empty() || include.iter().any(|s| s == region))
                && !exclude.iter().any(|s| s == region)
            {
                found.push(n);
            }
        }
    } else {
        ensure(field == "name" && matches!(mode, "keyword" | "regex"), BAD)?;
        let positive = matcher(include, mode == "regex")?;
        let negative = matcher(exclude, mode == "regex")?;
        for n in pool {
            let name = n["name"].as_str().ok_or(BAD)?;
            if (include.is_empty() || positive.is_match(name)) && !negative.is_match(name) {
                found.push(n);
            }
        }
    }
    found.sort_by(|a, b| {
        let mut cmp = a["name"].as_str().cmp(&b["name"].as_str());
        if sort == "name-desc" {
            cmp = cmp.reverse();
        }
        if sort == "id-asc" {
            cmp = std::cmp::Ordering::Equal;
        }
        cmp.then_with(|| a["id"].as_i64().cmp(&b["id"].as_i64()))
    });
    Ok(found)
}
