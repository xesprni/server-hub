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

    // One batch of index probes. Public catalogs only need existence checks,
    // while mixed inputs require an exact match for each approved path.
    pub(in crate::routing) async fn binding_files(
        &self,
        requested: Vec<V>,
    ) -> Result<Vec<(i64, bool, Option<String>)>> {
        if requested.is_empty() {
            return Ok(vec![]);
        }
        self.connection()
            .query_all(statement(
                "SELECT x.id,x.dns,x.path FROM jsonb_to_recordset($1::jsonb)
             AS x(id bigint,sha text,dns boolean,path text)
             WHERE EXISTS (SELECT FROM routing_files f WHERE f.sha=x.sha
             AND (x.path IS NULL OR f.path=x.path) AND f.entries>0
             AND f.format<>'reference' AND octet_length(f.payload)>0
             AND (NOT x.dns OR (f.kind<>'geoip' AND f.payload ~ '(^|\n)DOMAIN(-SUFFIX)?,')))",
                [json!(requested).into()],
            ))
            .await?
            .into_iter()
            .map(|r| {
                Ok((
                    r.try_get("", "id")?,
                    r.try_get("", "dns")?,
                    r.try_get("", "path")?,
                ))
            })
            .collect()
    }

    pub(in crate::routing) async fn routing_catalog(
        &self,
        sha: &str,
        v: &V,
        binding: Option<(bool, Option<Vec<String>>)>,
    ) -> Result<V> {
        let mut q = Library::find().filter(C::Sha.eq(sha));
        if let Some((dns, paths)) = binding {
            q = q
                .filter(C::Entries.gt(0))
                .filter(C::Format.ne("reference"))
                .filter(Expr::cust("octet_length(payload)>0"));
            if let Some(paths) = paths {
                q = q.filter(C::Path.is_in(paths))
            }
            if dns {
                q = q
                    .filter(C::Kind.ne("geoip"))
                    .filter(Expr::cust("payload ~ '(^|\n)DOMAIN(-SUFFIX)?,'"))
            }
        }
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
        let found = Library::find_by_id((sha.to_owned(), path.to_owned()))
            .one(self.connection())
            .await?;
        let f = if let Some(f) = found {
            f
        } else {
            let physical = path.strip_prefix("dns/").ok_or(MISSING)?;
            Library::find_by_id((sha.to_owned(), physical.to_owned()))
                .one(self.connection())
                .await?
                .ok_or(MISSING)?
        };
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

    pub(in crate::routing) async fn populated_paths(
        &self,
        version: &str,
    ) -> Result<std::collections::BTreeSet<String>> {
        Ok(Library::find()
            .filter(C::Sha.eq(version))
            .filter(C::Entries.gt(0))
            .filter(Expr::cust("btrim(payload, E' \\n\\t\\r') <> ''"))
            .select_only()
            .column(C::Path)
            .into_tuple::<String>()
            .all(self.connection())
            .await?
            .into_iter()
            .collect())
    }
    pub(in crate::routing) async fn files_for_plan(
        &self,
        requests: &std::collections::BTreeMap<String, Vec<String>>,
        content: bool,
    ) -> Result<std::collections::BTreeMap<(String, String), (String, String)>> {
        let mut selected = Condition::any();
        for (version, paths) in requests {
            selected = selected.add(
                Condition::all()
                    .add(C::Sha.eq(version))
                    .add(C::Path.is_in(paths)),
            );
        }
        let q =
            Library::find()
                .filter(selected)
                .select_only()
                .columns([C::Sha, C::Path, C::Digest]);
        let q = if content {
            q.column(C::Payload)
        } else {
            q.expr(Expr::val(""))
        };
        let rows = q
            .into_tuple::<(String, String, String, String)>()
            .all(self.connection())
            .await?;
        Ok(rows
            .into_iter()
            .map(|(sha, path, digest, data)| ((sha, path), (data, digest)))
            .collect())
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
