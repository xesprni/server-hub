use super::*;
const LIMIT: usize = 12 * 1024 * 1024;

fn includes(line: &str, host: &str) -> bool {
    match line.split_once(',') {
        Some(("DOMAIN", value)) => value == host,
        Some(("DOMAIN-SUFFIX", suffix)) => {
            host == suffix || host.strip_suffix(suffix).is_some_and(|s| s.ends_with('.'))
        }
        Some(("DOMAIN-KEYWORD", keyword)) => host.contains(keyword),
        // For IP rules and wildcards the client can also have a destination name.
        _ => true,
    }
}
pub(super) fn render(c: &Compiled) -> Result<String> {
    let exceptions = c
        .groups
        .iter()
        .filter(|g| g.source == -3)
        .flat_map(|g| &g.lines)
        .filter_map(|l| l.strip_prefix("DOMAIN,"))
        .collect::<Vec<_>>();
    let mut out = String::from("#!name=Ad Blocking\n[Rule]\n");
    for g in c.groups.iter().filter(|g| g.source != -3) {
        for raw in &g.lines {
            let line = shadow(raw);
            let guards = exceptions
                .iter()
                .filter(|host| includes(raw, host))
                .map(|name| format!("(DOMAIN,{name})"))
                .collect::<Vec<_>>();
            if guards.is_empty() {
                if let Some(ip) = line.strip_suffix(",no-resolve") {
                    out.push_str(&format!("{ip},REJECT,no-resolve\n"));
                } else {
                    out.push_str(&format!("{line},REJECT\n"));
                }
            } else {
                let guard = if guards.len() == 1 {
                    guards[0].clone()
                } else {
                    format!("(OR,({}))", guards.join(","))
                };
                out.push_str(&format!("AND,(({line}),(NOT,({guard}))),REJECT\n"));
            }
            ensure(out.len() <= LIMIT, conflict("module size limit"))?;
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn single_exact_exception_has_no_unary_or() {
        let mut v = shared::routing::plan::module(1);
        v["moduleExceptions"] = json!(["DOMAIN,safe.example"]);
        let spec = Spec::parse(&v).unwrap();
        let mut malformed = v.clone();
        malformed["moduleExceptions"] = json!([]);
        assert!(Spec::parse(&malformed).is_err());
        let text = super::super::ad_module(&spec, "https://example.org/ads")
            .unwrap()
            .body;
        assert!(text.contains("#!desc=") && text.contains("(NOT,((DOMAIN,safe.example)))"));
        assert!(!text.contains("(OR,"));
    }
    #[test]
    fn output_budget_and_guards() {
        let mut c = Compiled {
            published: None,
            bundle: None,
            report: json!({}),
            groups: vec![
                Segment {
                    source: -3,
                    path: "example".into(),
                    target: "Default".into(),
                    resolve: false,
                    lines: vec!["DOMAIN,one.example.test".into()],
                },
                Segment {
                    source: 1,
                    path: "sample".into(),
                    target: "REJECT".into(),
                    resolve: false,
                    lines: vec![
                        "DOMAIN-SUFFIX,example.test".into(),
                        "DOMAIN,unrelated.invalid".into(),
                    ],
                },
            ],
        };
        let text = render(&c).unwrap();
        assert_eq!(text.matches("NOT,").count(), 1);
        assert!(text.contains("DOMAIN,unrelated.invalid,REJECT"));
        c.groups[1].lines = vec![
            format!(
                "DOMAIN,{}.{}.{}.test",
                "a".repeat(55),
                "b".repeat(55),
                "c".repeat(55)
            );
            100_000
        ];
        assert!(render(&c).is_err());
    }
}
