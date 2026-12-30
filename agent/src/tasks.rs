//! Authorization, side-effect boundary and task replay.
use super::*;
impl Agent {
    async fn execute(&self, t: &Task, policy: &[String]) -> Result<V> {
        let s = policy::authorize(self, t, policy).await?;
        match t.op.as_str() {
            "summary" | "network" | "processes" => metrics::diagnose(&t.op).await,
            "discover" => discovery::discover(&self.config).await,
            "verify_write" | "read" | "write" | "list" | "file_chunk" | "file_meta"
            | "file_stage" | "file_finish" => {
                let state = self.state.clone();
                let s = s.clone();
                let task: Task = serde_json::from_value(json!(t))?;
                tokio::task::spawn_blocking(move || {
                    if matches!(task.op.as_str(), "file_stage" | "file_finish") {
                        spool::stage(&state, &s, &task)
                    } else {
                        files::handle(&s, &task)
                    }
                })
                .await?
            }
            "upgrade" => service::upgrade(self, t).await,
            _ => service::operate(self, s, t).await,
        }
    }

    pub async fn process(&self, task: Task, policy: &[String]) -> Result<V> {
        let saved = journal::read(&self.state, "last.json")?.unwrap_or(V::Null);
        let fingerprint = shared::hash(serde_json::to_vec(&task)?);
        let mut recent = journal::read(&self.state, "recent.json")?.unwrap_or(json!([]));
        let entries = recent.as_array_mut().context("invalid journal")?;
        if let Some(old) = entries.iter().find(|v| v["id"] == task.id) {
            ensure!(old["fingerprint"] == fingerprint, "task identity conflict");
        }
        let payload = if saved["id"] == task.id {
            if saved["result"]["unknown"] == true
                && matches!(task.op.as_str(), "deploy" | "rollback")
                && let Ok(data) = service::reconcile(self, &task, policy).await
            {
                let r = json!({"protocol":shared::PROTOCOL,"id":task.id,"result":{"ok":true,"data":data,"at":shared::now()}});
                journal::save(&self.state, "last.json", &r)?;
                r
            } else {
                saved
            }
        } else if entries.iter().any(|v| v["id"] == task.id)
            || entries.len() >= 64
                && entries
                    .iter()
                    .all(|v| v["id"].as_i64().is_some_and(|id| id > task.id))
        {
            json!({"protocol":shared::PROTOCOL,"id":task.id,"result":{"ok":false,"unknown":true,"error":"retired task, inspect state"}})
        } else {
            entries.push(json!({"id":task.id,"fingerprint":fingerprint}));
            entries.sort_by_key(|v| v["id"].as_i64());
            if entries.len() > 64 {
                entries.remove(0);
            }
            journal::save(&self.state, "recent.json", &recent)?;
            let mut r = json!({"protocol":shared::PROTOCOL,"id":task.id,"result":{"ok":false,"error":"interrupted, verify actual state","unknown":true}});
            journal::save(&self.state, "last.json", &r)?;
            r["result"] = match self.execute(&task, policy).await {
                Ok(data) => json!({"ok":true,"data":data,"at":shared::now()}),
                Err(e) => {
                    json!({"ok":false,"unchanged":task.op=="deploy" && !matches!(e.to_string().as_str(),"switch failed"|"health check failed"),"error":e.to_string().chars().take(160).collect::<String>()})
                }
            };
            journal::save(&self.state, "last.json", &r)?;
            r
        };

        Ok(payload)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn replay_after_another_job_cannot_execute_again() {
        let root = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir(&root).unwrap();
        let agent = Agent {
            state: root,
            config: json!({}),
            identity: V::Null,
            caps: vec!["monitor".into()],
            client: Client::new(),
            enabled: Default::default(),
            transport: Default::default(),
        };
        let deadline = shared::now() + 600;
        let job = |id| Task {
            id,
            protocol: 1,
            op: "summary".into(),
            deadline,
            args: json!({}),
            service: "".into(),
            adopted: false,
        };
        let first = agent.process(job(1), &agent.caps).await.unwrap();
        assert_eq!(first["result"]["ok"], true);
        assert_eq!(first, agent.process(job(1), &agent.caps).await.unwrap());
        agent.process(job(2), &agent.caps).await.unwrap();
        assert_eq!(
            agent.process(job(1), &agent.caps).await.unwrap()["result"]["unknown"],
            true
        );
        let mut changed = job(2);
        changed.args = json!({"different":1});
        assert!(agent.process(changed, &agent.caps).await.is_err())
    }
}
