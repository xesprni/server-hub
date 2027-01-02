use super::*;
use shared::routing::plan;

fn defaults() -> Spec {
    Spec::parse(&plan::build(true, &plan::sample_ids())).unwrap()
}

fn group<'a>(rows: &'a [V], name: &str) -> &'a V {
    rows.iter().find(|g| g["name"] == name).unwrap()
}

#[test]
fn selected_node_tracks_mihomo_include_all_order() {
    let hk = json!({"id":1,"name":"HK-Edge"});
    let de = json!({"id":7,"name":"DE-Edge"});
    let cases = [
        (
            vec![hk.clone(), de.clone()],
            json!(["DE-Edge-7", "HK-Edge-1"]),
            json!(["DE-Edge-7"]),
        ),
        (vec![hk], json!(["HK-Edge-1"]), json!(["REJECT"])),
        (vec![de], json!(["DE-Edge-7"]), json!(["DE-Edge-7"])),
    ];
    for (pool, all, other) in cases {
        let layout = resolve(&defaults(), Some(&pool)).unwrap();
        assert!(layout.valid());
        let output = config(&layout, true).unwrap();
        let groups = output.as_array().unwrap();
        assert_eq!(groups.len(), 19);
        assert_eq!(group(groups, "默认代理")["proxies"][0], "全部节点");
        assert_eq!(group(groups, "OpenAI")["proxies"][0], "AI");
        assert!(groups.iter().all(|g| g.get("default-selected").is_none()));
        for (name, expected) in [("全部节点", all), ("其他地区", other)] {
            let row = group(groups, name);
            assert_eq!(row["include-all"], true);
            assert_eq!(row["empty-fallback"], "REJECT");
            assert!(row.get("proxies").is_none());
            assert_eq!(group(&layout.groups, name)["ordered"], expected);
        }
    }
}

#[test]
fn user_fixed_reject_and_member_order_are_explicit() {
    let mut spec = defaults();
    let groups = spec.proxy_groups.as_mut().unwrap();
    let all = groups.iter_mut().find(|g| g.id == "All").unwrap();
    all.members.insert(
        0,
        Member::Builtin {
            value: "REJECT".into(),
        },
    );
    let layout = resolve(&spec, Some(&[json!({"id":7,"name":"DE-Edge"})])).unwrap();
    let output = config(&layout, true).unwrap();
    let rows = output.as_array().unwrap();
    assert_eq!(group(rows, "全部节点")["proxies"], json!(["REJECT"]));
    assert_eq!(
        group(&layout.groups, "全部节点")["ordered"],
        json!(["REJECT", "DE-Edge-7"])
    );
    assert_eq!(
        group(rows, "广告拦截")["proxies"],
        json!(["PASS", "REJECT"])
    );
    assert_eq!(group(rows, "Apple")["proxies"][0], "DIRECT");
}
