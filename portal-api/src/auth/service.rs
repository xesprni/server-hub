use super::{domain::*, integration as crypto, repository as db};
use crate::{domain::*, i18n, service::Portal, site};
use data_encoding::HEXLOWER;
pub(crate) async fn limit(api: &Portal, key: &str, seconds: i64, max: i32) -> Result<()> {
    let tx = api.tx().await?;
    let allowed = db::take(
        &tx,
        crypto::signature(&api.config.key, "rate", key),
        seconds,
        max,
    )
    .await?;
    tx.commit().await?;
    if allowed { Ok(()) } else { Err(Error::Rate) }
}
pub(super) async fn send(
    api: &Portal,
    input: Credentials,
    purpose: &str,
    register: bool,
) -> Result<()> {
    let email = input.address()?;
    limit(api, &format!("mail:{email}"), 600, 6).await?;
    if api.config.mailbox.is_none() {
        return Err(Error::Unavailable);
    }
    let mut phc = if register {
        validate_password(&input.password)?;
        Some(crypto::hash(input.password).await?)
    } else {
        None
    };
    let tx = api.tx().await?;
    let id = match db::by_email(&tx, &email).await? {
        Some(u) if !u.frozen && u.verified == (purpose == "reset") => u.profile.id,
        None if register => {
            let locale = if i18n::supported(&input.locale) {
                input.locale
            } else {
                "en".into()
            };
            match db::register(
                &tx,
                email.clone(),
                locale,
                phc.take().ok_or(Error::Invalid)?,
            )
            .await
            {
                Ok(id) => id,
                Err(Error::Conflict) => return Ok(()),
                Err(e) => return Err(e),
            }
        }
        _ => return Ok(()),
    };
    let code = loop {
        let value = u32::from_be_bytes(crypto::random()?);
        if value < 4_200_000_000 {
            break format!("{:08}", value % 100_000_000);
        }
    };
    let digest = crypto::signature(&api.config.key, purpose, &format!("{id}:{code}"));
    if !db::issue(&tx, id, purpose, digest).await? {
        return Ok(());
    }
    if let Some(new_password) = phc {
        db::restart_unverified(&tx, id, new_password).await?;
    }
    let sender = site::sender(&tx).await?;
    tx.commit().await?;
    crypto::deliver(&api.config, sender, email, purpose, code).await
}
pub(super) async fn confirm(api: &Portal, input: Credentials, purpose: &str) -> Result<()> {
    let email = input.address()?;
    limit(api, &format!("verify:{email}"), 600, 12).await?;
    if purpose == "reset" {
        validate_password(&input.next)?
    }
    let tx = api.tx().await?;
    let initial = db::by_email(&tx, &email)
        .await?
        .filter(|u| !u.frozen && u.verified == (purpose == "reset"))
        .ok_or(Error::Expired)?;
    let id = initial.profile.id;
    let digest = crypto::signature(&api.config.key, purpose, &format!("{id}:{}", input.code));
    let proof = db::proof(&tx, id, purpose, &digest, None).await?;
    tx.commit().await?;
    let proof = proof.ok_or(Error::Expired)?;
    let replacement = if purpose == "reset" {
        Some(crypto::hash(input.next).await?)
    } else {
        if !crypto::verify(input.password, &initial.phc).await? {
            return failed(api, id, Error::Login).await;
        }
        None
    };
    let tx = api.tx().await?;
    db::by_email(&tx, &email)
        .await?
        .filter(|u| u.unchanged(&initial))
        .ok_or(Error::Expired)?;
    db::proof(&tx, id, purpose, &digest, Some(proof))
        .await?
        .ok_or(Error::Expired)?;
    if let Some(phc) = replacement {
        db::password(&tx, id, phc).await?
    } else {
        db::verified(&tx, id).await?
    }
    db::record(&tx, id, purpose).await?;
    tx.commit().await
}
pub(super) async fn failed<T>(api: &Portal, id: Uuid, error: Error) -> Result<T> {
    let tx = api.tx().await?;
    db::record(&tx, id, "failed").await?;
    tx.commit().await?;
    Err(error)
}
pub(super) async fn new_session(
    api: &Portal,
    tx: &crate::repository::Tx,
    id: Uuid,
    device: String,
) -> Result<String> {
    let raw = HEXLOWER.encode(&crypto::random::<32>()?);
    let proof = crypto::signature(&api.config.key, "shop", &raw);
    let hash = ring::digest::digest(&ring::digest::SHA256, &proof);
    db::start(
        tx,
        id,
        crypto::digest(&api.config.key, &raw),
        hash.as_ref().to_vec(),
        device,
    )
    .await?;
    Ok(raw)
}
pub(super) async fn login(
    api: &Portal,
    input: Credentials,
    client: Client,
) -> Result<(Profile, String)> {
    let email = input.address()?;
    limit(api, &format!("login:{email}"), 300, 10).await?;
    let tx = api.tx().await?;
    let initial = db::lookup(&tx, &email).await?;
    tx.commit().await?;
    let Some(initial) = initial else {
        crypto::hash(input.password).await?;
        return Err(Error::Login);
    };
    let id = initial.profile.id;
    if !crypto::verify(input.password, &initial.phc).await? || !initial.verified || initial.frozen {
        return failed(api, id, Error::Login).await;
    }
    if initial.profile.enrolled {
        if input.otp.is_empty() {
            return Err(Error::Factor);
        }
        limit(api, &format!("factor-user:{id}"), 300, 10).await?;
    }
    let tx = api.tx().await?;
    let u = db::by_email(&tx, &email)
        .await?
        .filter(|u| u.unchanged(&initial))
        .ok_or(Error::Login)?;
    if u.profile.enrolled
        && let Err(err) = super::factors::check(api, &tx, &u, &input.otp).await
    {
        if err == Error::Expired {
            db::record(&tx, id, "failed").await?;
            tx.commit().await?;
        }
        return Err(err);
    }
    db::revoke_presented(&tx, &client.digest).await?;
    let raw = new_session(api, &tx, id, client.device).await?;
    db::record(&tx, id, "login").await?;
    tx.commit().await?;
    Ok((u.profile, raw))
}
