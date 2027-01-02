use super::*;
pub(super) use crate::domain::node_filters::matching;

pub fn nodes(input: &[V]) -> Result<Vec<V>> {
    let mut options = pool(input)?;
    for n in &mut options {
        n.as_object_mut().ok_or(DOWN)?.remove("group_ids");
    }
    Ok(options)
}
pub(super) fn pool(input: &[V]) -> Result<Vec<V>> {
    input
        .iter()
        .map(|n| {
            let name = key(n, "name")?;
            Ok(json!({"id":num(n,"id")?,"name":name,"region":n["region_code"].as_str().unwrap_or_else(||groups::region(name)),"group_ids":n["group_ids"]}))
        })
        .collect()
}
