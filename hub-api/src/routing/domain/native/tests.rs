use super::*;
#[test]
fn filters_and_order() {
    let lib = BTreeMap::from([
        (
            "leaf".to_owned(),
            parse_v2("a.net @cn\nfull:x.org @ads\n").unwrap(),
        ),
        (
            "root".to_owned(),
            parse_v2("include:leaf @-cn\ninclude:leaf @cn").unwrap(),
        ),
    ]);
    let mut output = vec![];
    expand(
        "root",
        &lib,
        &mut BTreeSet::new(),
        &mut 8,
        &mut output,
        &mut vec![],
    )
    .unwrap();
    assert_eq!(output[0].rule, "DOMAIN,x.org");
    assert_eq!(output[1].rule, "DOMAIN-SUFFIX,a.net");
}
#[test]
fn cycles_and_urls() {
    let lib = BTreeMap::from([("loop".to_owned(), parse_v2("include:loop").unwrap())]);
    assert!(
        expand(
            "loop",
            &lib,
            &mut BTreeSet::new(),
            &mut 10,
            &mut vec![],
            &mut vec![]
        )
        .is_err()
    );
    assert!(classical("x.list", "RULE-SET,http://127.0.0.1").is_err());
    assert!(classical("x.yaml", "payload:\n  - !!exec x").is_err());
}
