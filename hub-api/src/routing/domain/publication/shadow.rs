//! Shadowrocket does not support arbitrary domain regex from native lists.
//! Limit lossy conversions to specific, reviewed inputs. Unknown expressions
//! block delivery unless suffix coverage or the final rule proves equivalence.
use super::*;

fn wild(host: &str) -> String {
    format!("DOMAIN-WILDCARD,{host}")
}
fn reviewed(expr: &str) -> Option<Vec<String>> {
    let digits = |prefix: &str, suffix: &str| {
        (0..=9)
            .map(|i| wild(&format!("{prefix}{i}{suffix}")))
            .collect()
    };
    match expr {
        r"^speed\.(coe|open)\.ad\.[a-z]{2,6}\.prod\.hosts\.ooklaserver\.net$" => Some(
            ["coe", "open"]
                .map(|s| wild(&format!("speed.{s}.ad.*.prod.hosts.ooklaserver.net")))
                .to_vec(),
        ),
        r"^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$" => Some(
            ('a'..='z')
                .map(|c| format!("AND,((DOMAIN-WILDCARD,{c}*),(NOT,((DOMAIN-KEYWORD,.))))"))
                .collect(),
        ),
        r"^chatgpt-async-webps-prod-\S+-\d+\.webpubsub\.azure\.com$" => Some(vec![wild(
            "chatgpt-async-webps-prod-*-*.webpubsub.azure.com",
        )]),
        r"^.+-mihayo\.akamaized\.net$" => Some(vec![wild("*-mihayo.akamaized.net")]),
        r"^cdn\d-epicgames-\d+\.file\.myqcloud\.com$" => {
            Some(digits("cdn", "-epicgames-*.file.myqcloud.com"))
        }
        r"^epicgames-download\d-\d+\.file\.myqcloud\.com$" => {
            Some(digits("epicgames-download", "-*.file.myqcloud.com"))
        }
        _ => {
            let head = expr
                .strip_prefix(r"(^|\.)")?
                .strip_suffix(r".+\.amazonaws\.com$")?;
            if !matches!(
                head,
                "apiproxy-device-prod-nlb-"
                    | "apiproxy-website-nlb-prod-"
                    | r"dualstack\.apiproxy-"
                    | r"dualstack\.ichnaea-web-"
            ) {
                return None;
            }
            let host = format!("{}*.amazonaws.com", head.replace(r"\.", "."));
            Some(vec![wild(&host), wild(&format!("*.{host}"))])
        }
    }
}

pub(super) fn convert(lines: Vec<String>, terminal: bool) -> Result<(Vec<String>, usize)> {
    let suffixes = lines
        .iter()
        .filter_map(|line| line.strip_prefix("DOMAIN-SUFFIX,"))
        .collect::<BTreeSet<_>>();
    let mut output = Vec::with_capacity(lines.len());
    let mut widened = 0;
    let mut regexes = 0;
    for line in &lines {
        let Some(expr) = line.strip_prefix("DOMAIN-REGEX,") else {
            output.push(line.clone());
            continue;
        };
        regexes += 1;
        ensure(regexes <= 2048, BAD)?;
        if terminal {
            continue;
        }
        if let Some(replacements) = finite::expand(expr) {
            output.extend(
                replacements
                    .into_iter()
                    .map(|s| s.replacen("DOMAIN,", "DOMAIN-WILDCARD,", 1)),
            );
        } else if let Some(replacements) = reviewed(expr) {
            widened += 1;
            output.extend(replacements);
        } else {
            ensure(
                finite::covered(expr, &suffixes),
                conflict("unverified-domain-regex"),
            )?;
        }
        ensure(output.len() <= 350_000, BAD)?;
    }
    Ok((output, widened))
}

#[test]
fn unreviewed_and_terminal() {
    let (hosts, broadened) = convert(
        vec![r"DOMAIN-REGEX,.+\.awsdns-[0-9][0-9]\.(co\.uk|com|net|org)$".into()],
        false,
    )
    .unwrap();
    assert_eq!((hosts.len(), broadened), (400, 0));
    assert_eq!(hosts[0], "DOMAIN-WILDCARD,*.awsdns-00.co.uk");
    let r = vec!["DOMAIN-REGEX,^other.*invalid$".to_owned()];
    assert!(convert(r.clone(), false).is_err());
    assert!(convert(r, true).unwrap().0.is_empty());
    assert_eq!(
        reviewed(r"^[a-z]([a-z0-9-]{0,61}[a-z0-9])?$")
            .unwrap()
            .len(),
        26
    );
}
