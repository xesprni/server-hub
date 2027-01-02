//! A single service-owned window, separate from every user run (which
//! always has a positive source ID). Use the existing history permissions.
//! Both admission and release use database time, in short transactions.
use super::*;
use sea_orm::ActiveModelTrait;
use serde::{Deserialize, Serialize};

const ACTOR: &str = "$routeviews";
const LOCK: &str = "routing:routeviews-window";
const STATUS: &str = "outbound-window";
const LEASE_MS: i64 = 35_000;

#[derive(Serialize, Deserialize, Default)]
struct Window {
    owner: i64,
    until_ms: i64,
    retry_at: i64,
    strikes: u8,
}

pub(in crate::routing) enum Slot {
    Acquired,
    Cooling,
    Wait(u64),
}

impl Tx {
    async fn window(&self) -> Result<(i64, Option<i64>, Window)> {
        let at: i64 = self
            .connection()
            .query_one(statement(
                "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint",
                [],
            ))
            .await?
            .ok_or(DOWN)?
            .try_get_by_index(0)?;
        let row = history::Entity::find()
            .filter(history::Column::Source.eq(0))
            .filter(history::Column::Actor.eq(ACTOR))
            .filter(history::Column::Status.eq(STATUS))
            .one(self.connection())
            .await?;
        match row {
            Some(r) => Ok((
                at,
                Some(r.id),
                serde_json::from_value(r.details).map_err(|_| DOWN)?,
            )),
            None => Ok((at, None, Window::default())),
        }
    }
    async fn save_window(&self, at: i64, id: Option<i64>, state: Window) -> Result<()> {
        let details = Set(json!(state));
        if let Some(id) = id {
            history::ActiveModel {
                id: Set(id),
                details,
                ..Default::default()
            }
            .update(self.connection())
            .await?;
        } else {
            history::ActiveModel {
                source: Set(0),
                at: Set(at / 1000),
                actor: Set(ACTOR.into()),
                status: Set(STATUS.into()),
                sha: Set(String::new()),
                prior: Set(String::new()),
                details,
                ..Default::default()
            }
            .insert(self.connection())
            .await?;
        }
        Ok(())
    }
    pub(in crate::routing) async fn observation_deadline(&self) -> Result<i64> {
        let (at, _, state) = self.window().await?;
        Ok(if state.retry_at > at / 1000 {
            state.retry_at
        } else {
            0
        })
    }
    pub(in crate::routing) async fn observation_slot(&self, run: i64) -> Result<Slot> {
        self.serialize(LOCK).await?;
        let (at, id, mut state) = self.window().await?;
        if state.retry_at > at / 1000 {
            return Ok(Slot::Cooling);
        }
        if state.until_ms > at {
            return Ok(Slot::Wait((state.until_ms - at).min(350) as u64));
        }
        ensure(run > 0, BAD)?;
        state.owner = run;
        state.until_ms = at + LEASE_MS;
        self.save_window(at, id, state).await?;
        Ok(Slot::Acquired)
    }
    pub(in crate::routing) async fn observation_done(
        &self,
        run: i64,
        gap: i64,
        retry: Option<i64>,
        success: bool,
    ) -> Result<()> {
        self.serialize(LOCK).await?;
        let (at, id, mut state) = self.window().await?;
        ensure(state.owner == run && run > 0, CONFLICT)?;
        state.owner = 0;
        state.until_ms = at + gap;
        if let Some(until) = retry {
            let backoff = 1_i64 << state.strikes.min(9);
            state.retry_at = until.max(at / 1000 + 1 + backoff);
            state.strikes = state.strikes.saturating_add(1);
        } else if success {
            state.strikes = 0;
            state.retry_at = 0;
        }
        self.save_window(at, id, state).await
    }
}
