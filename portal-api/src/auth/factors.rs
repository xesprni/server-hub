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
pub(super) async fn change(
    api: &Portal,
    client: Client,
    input: Credentials,
    op: Change,
) -> Result<V> {
    let tx = api.tx().await?;
    let Session {
        user: u,
        id: current,
    } = db::authenticate(&tx, &client.digest).await?;
    let id = u.profile.id;
    if !matches!(op, Change::Confirm) && !crypto::verify(input.password, &u.phc).await? {
        return Err(Error::Login);
    }
    let (action, value) = match op {
        Change::Enroll if !u.profile.enrolled => {
            let seed = crypto::random::<20>()?;
            db::stage(&tx, id, crypto::seal(&api.config.key, id, &seed)?).await?;
            ("enroll", json!({"seed":BASE32_NOPAD.encode(&seed)}))
        }
        Change::Confirm
            if !u.profile.enrolled && u.pending_until.is_some_and(|d| d > Utc::now()) =>
        {
            check(api, &tx, &u, &input.otp).await?;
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
            db::revoke_all(&tx, id, Some(current)).await?;
            ("enabled", json!({"codes":codes}))
        }
        Change::Disable if u.profile.enrolled => {
            check(api, &tx, &u, &input.otp).await?;
            db::configure(&tx, id, vec![]).await?;
            db::revoke_all(&tx, id, Some(current)).await?;
            ("disabled", json!({}))
        }
        Change::Password => {
            validate_password(&input.next)?;
            if u.profile.enrolled {
                check(api, &tx, &u, &input.otp).await?
            }
            db::password(&tx, id, crypto::hash(input.next).await?).await?;
            ("password", json!({}))
        }
        _ => return Err(Error::Conflict),
    };
    db::record(&tx, id, action).await?;
    tx.commit().await?;
    Ok(value)
}
