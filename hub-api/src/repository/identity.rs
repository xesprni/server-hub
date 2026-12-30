use super::*;
use command_keys as c;
use principals as p;
use roles as r;
use sessions as s;
#[derive(FromQueryResult)]
struct Identity {
    role: String,
    name: String,
    scope: String,
    permissions: Vec<String>,
    groups: Vec<String>,
    menus: Vec<String>,
}
impl From<Identity> for Actor {
    fn from(i: Identity) -> Self {
        Self {
            name: i.name,
            role: i.role,
            scope: i.scope,
            perms: i.permissions,
            groups: i.groups,
            menus: i.menus,
        }
    }
}
fn identities() -> sea_orm::Select<p::Entity> {
    p::Entity::find()
        .select_only()
        .columns([p::Column::Name, p::Column::Role, p::Column::Scope])
        .columns([r::Column::Permissions, r::Column::Groups, r::Column::Menus])
        .join(JoinType::InnerJoin, p::Relation::Role.def())
        .filter(p::Column::Enabled.eq(true))
        .lock_shared()
}
impl Tx {
    pub async fn bootstrap(&self, digest: String) -> Result<()> {
        r::Entity::insert(r::ActiveModel {
            name: Set("root".into()),
            permissions: Set(vec!["admin".into()]),
            groups: Set(vec![]),
            menus: Set(vec![]),
        })
        .on_conflict(OnConflict::column(r::Column::Name).do_nothing().to_owned())
        .exec_without_returning(&self.0)
        .await?;
        p::Entity::insert(p::ActiveModel {
            name: Set("admin".into()),
            role: Set("root".into()),
            secret: Set(digest),
            ..Default::default()
        })
        .on_conflict(OnConflict::column(p::Column::Name).do_nothing().to_owned())
        .exec_without_returning(&self.0)
        .await?;
        Ok(())
    }
    pub async fn identify(&self, digest: &str, personal: bool) -> Result<Actor> {
        let mut condition = Condition::any().add(p::Column::Secret.eq(digest));
        if !personal {
            let valid = s::Entity::find()
                .select_only()
                .column(s::Column::Actor)
                .filter(s::Column::Token.eq(digest))
                .filter(s::Column::Expires.gt(now()))
                .into_query();
            condition = condition.add(p::Column::Name.in_subquery(valid));
        }
        Ok(identities()
            .filter(condition)
            .into_model::<Identity>()
            .one(&self.0)
            .await?
            .ok_or(AUTH)?
            .into())
    }
    pub async fn actors(&self, names: &[String]) -> Result<Vec<Actor>> {
        if names.is_empty() {
            return Ok(vec![]);
        }
        Ok(identities()
            .filter(p::Column::Name.is_in(names))
            .into_model::<Identity>()
            .all(&self.0)
            .await?
            .into_iter()
            .map(Into::into)
            .collect())
    }
    pub async fn actor(&self, name: &str) -> Result<Actor> {
        identities()
            .filter(p::Column::Name.eq(name))
            .into_model::<Identity>()
            .one(&self.0)
            .await?
            .map(Into::into)
            .ok_or(AUTH)
    }
    pub async fn session(&self, name: String, digest: String, expires: i64) -> Result<()> {
        s::Entity::insert(s::ActiveModel {
            token: Set(digest),
            actor: Set(name),
            expires: Set(expires),
        })
        .exec_without_returning(&self.0)
        .await?;
        Ok(())
    }
    pub async fn logout(&self, digest: &str) -> Result<()> {
        s::Entity::delete_by_id(digest).exec(&self.0).await?;
        Ok(())
    }
    pub async fn save_role(
        &self,
        name: &str,
        permissions: Vec<String>,
        groups: Vec<String>,
        menus: Vec<String>,
    ) -> Result<()> {
        let role = r::ActiveModel {
            name: Set(name.into()),
            permissions: Set(permissions),
            groups: Set(groups),
            menus: Set(menus),
        };
        r::Entity::insert(role)
            .on_conflict(
                OnConflict::column(r::Column::Name)
                    .update_columns([r::Column::Permissions, r::Column::Groups, r::Column::Menus])
                    .to_owned(),
            )
            .exec_without_returning(&self.0)
            .await?;
        Ok(())
    }
    pub async fn save_account(
        &self,
        name: &str,
        role: &str,
        digest: String,
        enabled: bool,
        scope: &str,
    ) -> Result<()> {
        let user = p::ActiveModel {
            name: Set(name.into()),
            secret: Set(digest),
            enabled: Set(enabled),
            scope: Set(scope.into()),
            role: Set(role.into()),
        };
        p::Entity::insert(user)
            .on_conflict(
                OnConflict::column(p::Column::Name)
                    .update_columns([
                        p::Column::Role,
                        p::Column::Enabled,
                        p::Column::Scope,
                        p::Column::Secret,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(&self.0)
            .await?;
        Ok(())
    }
    pub async fn revoke_sessions(&self, actor: &str) -> Result<()> {
        s::Entity::delete_many()
            .filter(s::Column::Actor.eq(actor))
            .exec(&self.0)
            .await?;
        Ok(())
    }
    pub async fn roles(&self) -> Result<V> {
        Ok(json!(
            r::Entity::find()
                .order_by_asc(r::Column::Name)
                .limit(500)
                .all(&self.0)
                .await?
        ))
    }
    pub async fn accounts(&self) -> Result<V> {
        let rows = p::Entity::find()
            .select_only()
            .columns([
                p::Column::Name,
                p::Column::Role,
                p::Column::Scope,
                p::Column::Enabled,
            ])
            .order_by_asc(p::Column::Name)
            .limit(500)
            .into_tuple::<(String, String, String, bool)>()
            .all(&self.0)
            .await?;
        Ok(V::Array(rows.into_iter().map(|(name,role,scope,enabled)|json!({"name":name,"role":role,"scope":scope,"enabled":enabled})).collect()))
    }
    pub async fn audit_list(&self, before: i64) -> Result<V> {
        Ok(json!(
            audit::Entity::find()
                .filter(audit::Column::Id.lt(before))
                .order_by_desc(audit::Column::Id)
                .limit(100)
                .all(&self.0)
                .await?
        ))
    }
    pub async fn audit(&self, v: Audit<'_>) -> Result<()> {
        write_audit(&self.0, v).await
    }
    pub async fn command(&self, key: &CommandKey<'_>) -> Result<Option<(String, String, V)>> {
        let row = c::Entity::find_by_id((key.actor.into(), key.op.into(), key.key_hash.clone()))
            .filter(c::Column::Expires.gt(now()))
            .one(&self.0)
            .await?;
        Ok(row.map(|r| (r.body_hash, r.grant_hash, r.result)))
    }
    pub async fn remember(&self, key: CommandKey<'_>, result: V, expires: i64) -> Result<()> {
        let record = c::ActiveModel {
            actor: Set(key.actor.into()),
            operation: Set(key.op.into()),
            key_hash: Set(key.key_hash),
            body_hash: Set(key.body_hash),
            grant_hash: Set(key.grant_hash),
            result: Set(result),
            expires: Set(expires),
        };
        c::Entity::insert(record)
            .on_conflict(
                OnConflict::columns([c::Column::Actor, c::Column::Operation, c::Column::KeyHash])
                    .update_columns([
                        c::Column::Result,
                        c::Column::Expires,
                        c::Column::GrantHash,
                        c::Column::BodyHash,
                    ])
                    .to_owned(),
            )
            .exec_without_returning(&self.0)
            .await?;
        Ok(())
    }
}
pub(super) async fn write_audit(db: &impl ConnectionTrait, v: Audit<'_>) -> Result<()> {
    audit::Entity::insert(audit::ActiveModel {
        actor: Set(v.actor.into()),
        action: Set(v.action.into()),
        target: Set(v.target.into()),
        result: Set(v.result),
        request_id: Set(v.request_id.map(str::to_owned)),
        ..Default::default()
    })
    .exec_without_returning(db)
    .await?;
    Ok(())
}
impl Store {
    pub async fn audit(&self, entry: Audit<'_>) -> Result<()> {
        write_audit(&self.0, entry).await
    }
}
