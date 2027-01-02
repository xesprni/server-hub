use super::*;
fn spec(mut rows: V) -> Spec {
    rows.as_array_mut().unwrap().push(json!({"id":"Pool","type":"select","name":"Pool","members":[{"kind":"builtin","value":"DIRECT"}]}));
    Spec::parse(&json!({"client":"mihomo","mode":"manual","terminal":"Pool","sources":[{"id":1,"items":[{"path":"base","target":"Pool","enabled":true}]}],"proxyGroups":rows})).unwrap()
}
#[test]
fn primary_and_effective_empty_are_checked_before_writing() {
    let old = spec(json!([
        {"id":"Child","name":"Child","type":"select","members":[{"kind":"group","groupId":"Pool"}]},
        {"id":"Parent","name":"Parent","type":"select","members":[{"kind":"group","groupId":"Child"},{"kind":"builtin","value":"REJECT"}]}
    ]));
    let mut new = old.clone();
    new.proxy_groups.as_mut().unwrap()[0].disabled = true;
    let ids = disabling(&old, &new);
    let ns = [json!({"id":1,"name":"Tokyo"})];
    let verify = |s: &Spec| check(&old, s, &ids, Some(&ns), Some(&ns), false);
    assert!(verify(&new).is_err());
    new.proxy_groups.as_mut().unwrap()[1].members.remove(0);
    assert!(verify(&new).is_err());
    let empty:Member=serde_json::from_value(json!({"kind":"filter","field":"name","mode":"keyword","include":["missing"],"exclude":[],"sort":"id-asc"})).unwrap();
    new.proxy_groups.as_mut().unwrap()[1]
        .members
        .insert(0, empty);
    assert!(verify(&new).is_err());
    new.proxy_groups.as_mut().unwrap()[1].members.pop();
    assert!(verify(&new).is_err());
    new.proxy_groups.as_mut().unwrap()[1]
        .members
        .push(Member::Group {
            group_id: "Pool".into(),
        });
    verify(&new).unwrap();
}
#[test]
fn protected_targets_and_direct_confirmation() {
    let ids = shared::routing::plan::sample_ids();
    for mi in [true, false] {
        let old = Spec::parse(&shared::routing::plan::build(mi, &ids)).unwrap();
        let mut new = old.clone();
        new.proxy_groups
            .as_mut()
            .unwrap()
            .iter_mut()
            .find(|g| g.id == "Final")
            .unwrap()
            .disabled = true;
        let disabled = disabling(&old, &new);
        new.terminal = "DIRECT".into();
        let verify = |s: &Spec, ok| check(&old, s, &disabled, None, None, ok);
        assert!(verify(&new, true).is_err());
        let last = |s: &mut Spec, exit: &str| {
            s.sources
                .iter_mut()
                .flat_map(|r| &mut r.items)
                .find(|r| r.path == *s.policy.as_ref().unwrap().order.last().unwrap())
                .unwrap()
                .target = exit.into()
        };
        last(&mut new, "DIRECT");
        assert!(verify(&new, false).is_err());
        verify(&new, true).unwrap();
        assert_eq!(changes(&old, &new).len(), 1);
        if mi {
            last(&mut new, "Default");
            assert!(verify(&new, true).is_err());
        }
        new.sources[0].items.pop();
        assert!(verify(&new, true).is_err());
    }
}

fn pair() -> Spec {
    spec(json!([
        {"id":"Child","name":"Child","type":"select","members":[{"kind":"group","groupId":"Pool"}]},
        {"id":"Parent","name":"Parent","type":"select","members":[{"kind":"group","groupId":"Child"},{"kind":"builtin","value":"REJECT"}]}
    ]))
}
fn verify(old: &Spec, new: &Spec, confirmed: bool) -> Result<()> {
    check(
        old,
        new,
        &disabling(old, new),
        Some(&[]),
        Some(&[]),
        confirmed,
    )
}
#[test]
fn protect_nonterminal_profile_identity_in_every_layer() {
    for layer in ["guards", "exceptions", "bypass", "before", "after"] {
        let mut input = json!(pair());
        input["profile"] = json!({(layer):[
            {"condition":"DOMAIN,keep.example","target":"Child"},
            {"condition":"DOMAIN,next.example","target":"Pool"}
        ]});
        let old: Spec = serde_json::from_value(input.clone()).unwrap();
        input["proxyGroups"][0]["disabled"] = json!(true);
        input["proxyGroups"][1]["members"][0]["groupId"] = json!("Pool");
        input["profile"][layer][0]["target"] = json!("Pool");
        let test = |v: V| verify(&old, &serde_json::from_value(v).unwrap(), false);
        test(input.clone()).unwrap();
        for (key, value) in [
            ("udp", json!(true)),
            ("udpOnly", json!(true)),
            ("condition", json!("DOMAIN,next.example")),
        ] {
            let mut changed = input.clone();
            changed["profile"][layer][0][key] = value;
            assert_eq!(test(changed), Err(conflict("protected rule")));
        }
        input["profile"][layer].as_array_mut().unwrap().remove(0);
        assert_eq!(test(input), Err(conflict("protected rule")));
    }
}
#[test]
fn deletion_and_disable_both_require_parent_and_route_confirmation() {
    for delete in [false, true] {
        let mut old = pair();
        old.sources[0].items[0].target = "Child".into();
        let mut next = old.clone();
        let groups = next.proxy_groups.as_mut().unwrap();
        groups[0].disabled = true;
        groups[1].members[0] = Member::Group {
            group_id: "Pool".into(),
        };
        if delete {
            groups.remove(0);
        }
        next.sources[0].items[0].target = "DIRECT".into();
        assert!(disabling(&old, &next).contains("Child"));
        assert_eq!(
            verify(&old, &next, false),
            Err(conflict("confirm direct exit"))
        );
        verify(&old, &next, true).unwrap();
        next.sources[0].items[0].target = "Pool".into();
        let index = usize::from(!delete);
        next.proxy_groups.as_mut().unwrap()[index].members[0] = Member::Builtin {
            value: "DIRECT".into(),
        };
        assert_eq!(
            verify(&old, &next, false),
            Err(conflict("confirm direct exit"))
        );
        verify(&old, &next, true).unwrap();
        next.proxy_groups.as_mut().unwrap()[index].members.remove(0);
        assert_eq!(
            verify(&old, &next, true),
            Err(conflict("reject-becomes-primary"))
        );
    }
}
#[test]
fn zero_ready_and_inactive_dynamic_parents_are_checked_without_blocking_other_pools() {
    for inactive in [false, true] {
        let mut old = pair();
        let filter:Member=serde_json::from_value(json!({"kind":"filter","field":"name","mode":"keyword","include":["missing"],"exclude":[],"sort":"id-asc"})).unwrap();
        let groups = old.proxy_groups.as_mut().unwrap();
        groups[1].disabled = inactive;
        groups[1].members.insert(0, filter.clone());
        groups[2].members = vec![filter];
        let mut next = old.clone();
        next.proxy_groups.as_mut().unwrap()[0].disabled = true;
        next.proxy_groups.as_mut().unwrap()[1].members.remove(1);
        assert_eq!(
            verify(&old, &next, false),
            Err(conflict("reject-becomes-primary"))
        );
        assert_eq!(
            check(&old, &next, &disabling(&old, &next), None, None, false),
            Err(DENY)
        );
        next.proxy_groups.as_mut().unwrap()[1].members.pop();
        assert_eq!(verify(&old, &next, false), Err(conflict("empty-group")));
        next.proxy_groups.as_mut().unwrap()[1]
            .members
            .push(Member::Group {
                group_id: "Pool".into(),
            });
        verify(&old, &next, false).unwrap();
        assert_eq!(matches(&old, Some(&[])).unwrap()["Parent"][0], 0);
    }
}

#[test]
fn moving_an_existing_direct_to_a_child_slot_requires_consent() {
    let mut old = pair();
    old.proxy_groups.as_mut().unwrap()[1].members = serde_json::from_value(json!([
    {"kind":"group","groupId":"Pool"},{"kind":"group","groupId":"Child"},
    {"kind":"builtin","value":"REJECT"},{"kind":"builtin","value":"DIRECT"}]))
    .unwrap();
    let mut next = old.clone();
    let groups = next.proxy_groups.as_mut().unwrap();
    groups[0].disabled = true;
    groups[1].members.remove(1);
    verify(&old, &next, false).unwrap();
    next.proxy_groups.as_mut().unwrap()[1].members.swap(1, 2);
    assert_eq!(
        verify(&old, &next, false),
        Err(conflict("confirm direct exit"))
    );
    verify(&old, &next, true).unwrap();
}

#[test]
fn duplicate_predicates_must_keep_both_positions_on_redirect() {
    for layer in ["guards", "exceptions", "bypass", "before", "after"] {
        let mut input = json!(pair());
        input["profile"] = json!({(layer):[
           {"condition":"DOMAIN,same.example","target":"Child"},
           {"condition":"DOMAIN,same.example","target":"Pool"}
        ]});
        let old: Spec = serde_json::from_value(input.clone()).unwrap();
        input["proxyGroups"][0]["disabled"] = json!(true);
        input["proxyGroups"][1]["members"][0]["groupId"] = json!("Pool");
        input["profile"][layer][0]["target"] = json!("Pool");
        verify(&old, &serde_json::from_value(input.clone()).unwrap(), false).unwrap();
        input["profile"][layer].as_array_mut().unwrap().remove(0);
        let deleted = serde_json::from_value(input).unwrap();
        assert_eq!(
            verify(&old, &deleted, false),
            Err(conflict("protected rule"))
        );
    }
}

fn regional() -> Spec {
    spec(json!([
        {"id":"Kid","name":"Kid","type":"select","members":[{"kind":"group","groupId":"Pool"}]},
        {"id":"Regional","name":"Regional","type":"select","members":[
            {"kind":"filter","field":"region","include":["JP"],"exclude":[],"mode":"keyword","sort":"id-asc"}
        ]}
    ]))
}

#[test]
fn unbound_filter_can_return_or_materialize_in_an_empty_inventory() {
    let active = regional();
    let mut off = active.clone();
    off.proxy_groups.as_mut().unwrap()[1].disabled = true;
    verify(&active, &off, false).unwrap();
    verify(&off, &active, false).unwrap();
    let mut legacy = active.clone();
    legacy.proxy_groups = None;
    verify(&legacy, &active, false).unwrap();
    let mut empty = active.clone();
    empty.proxy_groups.as_mut().unwrap()[1].members.clear();
    for previous in [&legacy, &off] {
        assert_eq!(
            verify(previous, &empty, false),
            Err(conflict("empty-group"))
        );
    }
    let mut bound = active.clone();
    bound.group_subscription = Some(1);
    assert_eq!(verify(&off, &bound, false), Err(conflict("empty-group")));
}

#[test]
fn a_partial_inventory_only_tolerates_unchanged_unrelated_filters() {
    let pool = [json!({"id":1,"name":"HK-01","region_code":"HK"})];
    let old = regional();
    let mut new = old.clone();
    new.proxy_groups.as_mut().unwrap()[0].disabled = true;
    let test = |spec: &Spec| {
        check(
            &old,
            spec,
            &disabling(&old, spec),
            Some(&pool),
            Some(&pool),
            false,
        )
    };
    test(&new).unwrap();
    assert!(!resolve(&new, Some(&pool)).unwrap().valid());
    let members = &mut new.proxy_groups.as_mut().unwrap()[1].members;
    if let Member::Filter { include, .. } = &mut members[0] {
        include.push("TW".into());
    }
    assert_eq!(test(&new), Err(conflict("empty-group")));
    new.proxy_groups.as_mut().unwrap()[1].members = vec![Member::Node { node_id: 2 }];
    assert!(test(&new).is_err());
}
