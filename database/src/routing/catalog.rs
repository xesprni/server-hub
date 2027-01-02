//! Compact reference indexes. The initial version is deliberately distinct
//! from a synchronized Git snapshot, even when both pin the same commit.
use super::*;

struct Index {
    root: String,
    files: BTreeMap<String, V>,
}
impl Index {
    fn add(
        &mut self,
        path: &str,
        kind: &str,
        count: &str,
        reason: &str,
        body: String,
        payload: String,
    ) -> Result<()> {
        let entries = count.parse::<u32>()?;
        let format = if payload.is_empty() {
            "reference"
        } else {
            "classical"
        };
        let row = json!({"path":path,"kind":kind,"entries":entries,"reason":reason,"digest":shared::hash(&body),"body":body,"payload":payload,"format":format});
        ensure!(
            self.files.insert(path.into(), row).is_none(),
            "duplicate routing path"
        );
        Ok(())
    }

    fn native(&mut self) -> Result<()> {
        // Registration describes only the files this installation needs.
        // The complete library, counts and include graph come from sync.
        let ids = plan::sample_ids();
        let spec = plan::build(true, &ids);
        let profile = &spec["distribution"];
        let mut paths = std::collections::BTreeSet::new();
        let community = spec["sources"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["id"] == ids["data"])
            .unwrap();
        for item in community["items"].as_array().unwrap() {
            let path = item["path"].as_str().unwrap();
            paths.insert(path.strip_prefix("dns/").unwrap_or(path));
        }
        for value in profile["extra"].as_object().unwrap().values() {
            paths.insert(value["path"].as_str().unwrap());
        }
        for path in paths {
            let (kind, body) = if path.starts_with("local/") {
                let kind = match path.split('/').nth(1) {
                    Some("groups") => "groups",
                    Some("services") => "services",
                    Some("networks") => "geoip",
                    _ => "variants",
                };
                (kind, format!("Local composition · {path}"))
            } else {
                ("services", format!("{}/{path}", self.root))
            };
            self.add(path, kind, "0", "", body, String::new())?;
        }
        Ok(())
    }
}

pub(super) async fn install(db: &mut PgConnection, origin: &V, license: &str) -> Result<String> {
    let [repo, reference, path, adapter] =
        ["repo", "reference", "path", "adapter"].map(|key| origin[key].as_str().unwrap());
    let base = if adapter == registry::FEED {
        format!("https://{repo}/{path}")
    } else {
        format!("https://raw.githubusercontent.com/{repo}/{reference}/{path}")
    };
    let mut index = Index {
        root: base.clone(),
        files: BTreeMap::new(),
    };
    match adapter {
        "v2fly" => index.native()?,
        _ => index.add(
            path,
            if adapter == "cidr" || adapter == registry::FEED {
                "geoip"
            } else {
                "rules"
            },
            "0",
            "",
            base,
            String::new(),
        )?,
    }
    let rows = index.files.values().collect::<Vec<_>>();
    let version = shared::hash(json!(["reference", origin, REVISION]).to_string());
    let groups = rows.iter().filter(|r| r["kind"] == "groups").count();
    let limited = rows.iter().filter(|r| r["reason"] != "").count();
    let includes = rows
        .iter()
        .filter_map(|r| r["body"].as_str())
        .map(|s| s.matches("\ninclude:").count())
        .sum::<usize>();
    let total: u64 = rows.iter().filter_map(|r| r["entries"].as_u64()).sum();
    let summary = json!({"origin":origin,"commit":if reference.len()==40{reference}else{""},"reference":reference,"license":license,"referenceOnly":true,"verifiedFiles":0,
        "counts":{"files":rows.len(),"groups":groups,"limited":limited,"includes":includes,"rules":total}});
    sqlx::query(
        "INSERT INTO public.routing_versions(sha,tree,created,summary)
            VALUES ($1,'',extract(epoch FROM now())::bigint,$2::text::jsonb)",
    )
    .bind(&version)
    .bind(summary.to_string())
    .execute(&mut *db)
    .await
    .map_err(|e| database_error("routing index", e))?;
    sqlx::query("INSERT INTO public.routing_files(sha,path,search,payload,digest,client,kind,format,reason,entries,body)
            SELECT $1,path,lower(path),payload,digest,'mihomo',kind,format,reason,entries,body
            FROM jsonb_to_recordset($2::text::jsonb) AS f(path text,payload text,digest text,kind text,
                format text,reason text,entries int,body text)")
        .bind(&version).bind(json!(rows).to_string()).execute(db).await.map_err(|e|database_error("routing files",e))?;
    Ok(version)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn closed_indexes() {
        let mut index = Index {
            root: String::new(),
            files: BTreeMap::new(),
        };
        index.native().unwrap();
        assert!(index.files.contains_key(plan::AD_LIST));
        assert!(index.files.contains_key("cn"));
        assert_eq!(index.files.len(), 71);
    }
}
