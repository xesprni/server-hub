//! Authorization, side-effect boundary and task replay.
use super::*;
impl Agent {
    async fn execute(&self, t: &Task, policy: &[String]) -> Result<V> {
        let s = policy::authorize(self, t, policy)?;
        match t.op.as_str() {
            "summary" | "network" | "processes" => metrics::diagnose(&t.op).await,
            "discover" => service::discover(&self.config).await,
            "read" | "write" | "list" | "file_chunk" | "file_meta" => files::handle(s, t),
            "file_stage" | "file_finish" => files::stage(&self.state, s, t),
            "upgrade" => service::upgrade(self, t).await,
            _ => service::operate(self, s, t).await,
        }
    }

    pub async fn process(&self, task: Task, policy: &[String]) -> Result<V> {
        let saved = journal::read(&self.state, "last.json")?.unwrap_or(V::Null);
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
        } else {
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
