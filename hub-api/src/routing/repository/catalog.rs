use super::*;
use files::{Column as C, Entity as Library};
use sea_orm::PaginatorTrait;
impl Tx {
    pub(in crate::routing) async fn routing_digests(&self, sha: &str) -> Result<Digests> {
        let rows = Library::find()
            .filter(C::Sha.eq(sha))
            .select_only()
            .columns([C::Path, C::Digest])
            .into_tuple::<(String, String)>()
            .all(self.connection())
            .await?;
        ensure(sha.is_empty() || !rows.is_empty(), MISSING)?;
        let mut digests: Digests = rows.into_iter().collect();
        // A parent file may be unchanged when a child or an attribute filter
        // changes its effective sequence. Keep displayed SHA-256 values raw.
        let groups = Library::find()
            .filter(C::Sha.eq(sha))
            .filter(C::Kind.eq("groups"))
            .select_only()
            .columns([C::Path, C::Payload])
            .into_tuple::<(String, String)>()
            .all(self.connection())
            .await?;
        super::super::domain::include_sequences(&mut digests, groups)?;
        Ok(digests)
    }

    pub(in crate::routing) async fn routing_catalog(&self, sha: &str, v: &V) -> Result<V> {
        let mut q = Library::find().filter(C::Sha.eq(sha));
        for (name, col) in [("kind", C::Kind), ("format", C::Format)] {
            if let Some(s) = v[name].as_str().filter(|s| !s.is_empty()) {
                q = q.filter(col.eq(s));
            }
        }
        if let Some(value) = v["q"].as_str().filter(|s| !s.is_empty()) {
            ensure(value.len() <= 128, BAD)?;
            q = q.filter(C::Search.contains(value.to_lowercase()));
        }
        if v["client"] == "shadowrocket" && v["availability"] != "unavailable" {
            q = q.filter(C::Reason.eq(""));
        }
        if v["availability"] == "unavailable" {
            q = q.filter(C::Reason.ne(""));
        }
        if v["availability"] == "available" {
            q = q.filter(C::Reason.eq(""));
        }
        let total = q.clone().count(self.connection()).await?;
        let rows = q
            .filter(C::Path.gt(after(v)))
            .order_by_asc(C::Path)
            .limit(101)
            .select_only()
            .columns([
                C::Path,
                C::Client,
                C::Kind,
                C::Format,
                C::Entries,
                C::Digest,
                C::Reason,
            ])
            .into_tuple::<(String, String, String, String, i32, String, String)>()
            .all(self.connection())
            .await?;
        let next = if rows.len() > 100 {
            Some(rows[99].0.clone())
        } else {
            None
        };
        let items=rows.into_iter().take(100).map(|(path,client,kind,format,entries,digest,reason)|{
   json!({"name":path.rsplit('/').next(),"path":path,"client":client,"kind":kind,"format":format,"entries":entries,"sha256":digest,"available":true,"shadowrocket":reason.is_empty(),"reason":reason})
  }).collect::<Vec<_>>();
        Ok(json!({"items":items,"next":next,"total":total,"sha":sha}))
    }
    pub(in crate::routing) async fn inspect_file(
        &self,
        sha: &str,
        path: &str,
        offset: usize,
    ) -> Result<V> {
        let f = Library::find_by_id((sha.to_owned(), path.to_owned()))
            .one(self.connection())
            .await?
            .ok_or(MISSING)?;
        let lines = f.body.lines().skip(offset).take(101).collect::<Vec<_>>();
        let next = (lines.len() > 100).then_some(offset + 100);
        let lines = lines
            .into_iter()
            .take(100)
            .map(|line| line.chars().take(4096).collect::<String>())
            .collect::<Vec<_>>();
        Ok(
            json!({"sha":sha,"path":path,"sha256":f.digest,"entries":f.entries,"reason":f.reason,"format":f.format,"client":f.client,"lines":lines,"next":next}),
        )
    }
}

impl Tx {
    pub(in crate::routing) async fn group_bodies(
        &self,
        version: &str,
    ) -> Result<std::collections::BTreeMap<String, String>> {
        let groups = Library::find()
            .filter(C::Sha.eq(version))
            .filter(C::Kind.eq("groups"))
            .select_only()
            .columns([C::Path, C::Body])
            .into_tuple::<(String, String)>()
            .all(self.connection())
            .await?;
        Ok(groups.into_iter().collect())
    }

    pub(in crate::routing) async fn read_payloads(
        &self,
        version: &str,
        paths: &[String],
    ) -> Result<std::collections::BTreeMap<String, (String, String)>> {
        let rows = Library::find()
            .filter(C::Sha.eq(version))
            .filter(C::Path.is_in(paths))
            .select_only()
            .columns([C::Path, C::Payload, C::Digest])
            .into_tuple::<(String, String, String)>()
            .all(self.connection())
            .await?;
        Ok(rows
            .into_iter()
            .map(|(name, data, digest)| (name, (data, digest)))
            .collect())
    }
}
