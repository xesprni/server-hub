use super::{domain::*, integration as crypto, repository as db};
use crate::{domain::*, repository::Tx, service::Portal};
use chrono::Utc;
use data_encoding::BASE32_NOPAD;
pub(super) async fn check(api: &Portal, tx: &Tx, u: &User, otp: &str) -> Result<()> {
    let id = u.profile.id;
    if otp.len() == 16 && u.profile.enrolled {
        let hash = crypto::signature(&api.config.key, "recovery", &format!("{id}:{otp}"));
        if db::recover(tx, id, hash).await? {
            db::record(tx, id, "recovery").await?;
            return Ok(());
        }
        return Err(Error::Expired);
    }
    let clear = crypto::open(
        &api.config.key,
        id,
        u.seed.as_deref().ok_or(Error::Expired)?,
    )?;
    let step = crypto::step(&clear, otp, u.last_step, Utc::now().timestamp())?;
    db::advance(tx, id, step).await
}
pub(super) enum Change {
    Enroll,
    Confirm,
    Disable,
    Password,
}
pub(super) struct Outcome {
    pub payload: V,
    pub renewed: Option<String>,
}
pub(super) async fn change(
    api: &Portal,
    client: &Client,
    input: Credentials,
    op: Change,
) -> Result<Outcome> {
    let tx = api.tx().await?;
    let initial = db::authenticate(&tx, &client.digest, false, client.passive).await?;
    tx.commit().await?;
    let id = initial.user.profile.id;
    super::service::limit(api, &format!("factor-user:{id}"), 300, 10).await?;
    if !matches!(op, Change::Confirm) && !crypto::verify(input.password, &initial.user.phc).await? {
        return super::service::failed(api, id, Error::Login).await;
    }
    let replacement = if matches!(op, Change::Password) {
        validate_password(&input.next)?;
        Some(crypto::hash(input.next).await?)
    } else {
        None
    };
    let tx = api.tx().await?;
    let Session {
        user: u,
        id: current,
    } = db::authenticate(&tx, &client.digest, true, client.passive).await?;
    if current != initial.id || !u.unchanged(&initial.user) {
        return Err(Error::Unauthorized);
    }
    let rotate = matches!(op, Change::Confirm | Change::Disable);
    let needs_code = match op {
        Change::Confirm
            if !u.profile.enrolled && u.pending_until.is_some_and(|t| t > Utc::now()) =>
        {
            true
        }
        Change::Disable if u.profile.enrolled => true,
        Change::Password => u.profile.enrolled,
        Change::Enroll if !u.profile.enrolled => false,
        _ => return Err(Error::Conflict),
    };
    if needs_code && let Err(err) = check(api, &tx, &u, &input.otp).await {
        if err == Error::Expired {
            db::record(&tx, id, "failed").await?;
            tx.commit().await?;
        }
        return Err(err);
    }
    let (action, value) = match op {
        Change::Enroll => {
            let seed = crypto::random::<20>()?;
            db::stage(&tx, id, crypto::seal(&api.config.key, id, &seed)?).await?;
            ("enroll", json!({"seed":BASE32_NOPAD.encode(&seed)}))
        }
        Change::Confirm => {
            let mut codes = Vec::new();
            for _ in 0..8 {
                codes.push(BASE32_NOPAD.encode(&crypto::random::<10>()?))
            }
            db::configure(
                &tx,
                id,
                codes
                    .iter()
                    .map(|code| {
                        crypto::signature(&api.config.key, "recovery", &format!("{id}:{code}"))
                    })
                    .collect(),
            )
            .await?;

            ("enabled", json!({"codes":codes}))
        }
        Change::Disable => {
            db::configure(&tx, id, vec![]).await?;

            ("disabled", json!({}))
        }
        Change::Password => {
            db::password(&tx, id, replacement.ok_or(Error::Invalid)?).await?;
            ("password", json!({}))
        }
    };
    let renewed = if rotate {
        db::revoke_all(&tx, id, None).await?;
        Some(super::service::new_session(api, &tx, id, client.device.clone()).await?)
    } else {
        None
    };
    db::record(&tx, id, action).await?;
    tx.commit().await?;
    Ok(Outcome {
        payload: value,
        renewed,
    })
}
