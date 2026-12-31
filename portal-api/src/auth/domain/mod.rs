use crate::domain::*;
use chrono::{DateTime, Utc};
use serde::Deserialize;
pub(super) struct User {
    pub profile: Profile,
    pub phc: String,
    pub verified: bool,
    pub frozen: bool,
    pub seed: Option<Vec<u8>>,
    pub pending_until: Option<DateTime<Utc>>,
    pub last_step: i64,
}
pub(super) struct Session {
    pub user: User,
    pub id: Uuid,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields, default)]
pub(super) struct Credentials {
    pub email: String,
    pub password: String,
    pub next: String,
    pub code: String,
    pub otp: String,
    pub locale: String,
}
impl Credentials {
    pub(super) fn address(&self) -> Result<String> {
        let email = self.email.trim().to_ascii_lowercase();
        if !email.is_ascii()
            || email.len() > 254
            || email
                .chars()
                .any(|c| c.is_control() || c.is_whitespace() || "<>(),;".contains(c))
            || !email_address::EmailAddress::is_valid(&email)
            || !email.rsplit_once('@').is_some_and(|(_, d)| d.contains('.'))
        {
            return Err(Error::Invalid);
        }
        Ok(email)
    }
}
pub(super) fn validate_password(p: &str) -> Result<()> {
    if !(10..=128).contains(&p.chars().count())
        || p.trim().chars().count() < 10
        || p.chars().any(char::is_control)
    {
        return Err(Error::Password);
    }
    Ok(())
}

impl User {
    // A random-salt PHC change is a new credential version. Freeze or
    // operator revocation increments revision, including freeze/unfreeze ABA.
    pub(super) fn unchanged(&self, initial: &Self) -> bool {
        self.profile.id == initial.profile.id
            && self.profile.revision == initial.profile.revision
            && self.phc == initial.phc
            && self.verified == initial.verified
            && self.frozen == initial.frozen
            && self.profile.enrolled == initial.profile.enrolled
            && self.seed == initial.seed
            && self.pending_until == initial.pending_until
    }
}
