use super::*;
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
    pub(in crate::accounts) async fn session(
        &self,
        name: String,
        digest: String,
        expires: i64,
    ) -> Result<()> {
        s::Entity::insert(s::ActiveModel {
            token: Set(digest),
            actor: Set(name),
            expires: Set(expires),
        })
        .exec_without_returning(self.connection())
        .await?;
        Ok(())
    }
    pub(in crate::accounts) async fn logout(&self, digest: &str) -> Result<()> {
        s::Entity::delete_by_id(digest)
            .exec(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::accounts) async fn save_role(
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
            .exec_without_returning(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::accounts) async fn save_account(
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
            .exec_without_returning(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::accounts) async fn revoke_sessions(&self, actor: &str) -> Result<()> {
        s::Entity::delete_many()
            .filter(s::Column::Actor.eq(actor))
            .exec(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::accounts) async fn roles(&self, after: &str) -> Result<V> {
        Ok(V::Array(r::Entity::find().filter(r::Column::Name.gt(after)).order_by_asc(r::Column::Name).limit(500).all(self.connection()).await?.into_iter().map(|r|json!({"name":r.name,"permissions":r.permissions,"groups":r.groups,"menus":r.menus})).collect()))
    }
    pub(in crate::accounts) async fn accounts(&self, after: &str) -> Result<V> {
        let rows = p::Entity::find()
            .filter(p::Column::Name.gt(after))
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
            .all(self.connection())
            .await?;
        Ok(V::Array(rows.into_iter().map(|(name,role,scope,enabled)|json!({"name":name,"role":role,"scope":scope,"enabled":enabled})).collect()))
    }
}

impl Store {}
impl Credentials for Tx {
    async fn bootstrap(&self, digest: String) -> Result<()> {
        r::Entity::insert(r::ActiveModel {
            name: Set("root".into()),
            permissions: Set(vec!["admin".into()]),
            groups: Set(vec![]),
            menus: Set(vec![]),
        })
        .on_conflict(OnConflict::column(r::Column::Name).do_nothing().to_owned())
        .exec_without_returning(self.connection())
        .await?;
        p::Entity::insert(p::ActiveModel {
            name: Set("admin".into()),
            role: Set("root".into()),
            secret: Set(digest),
            ..Default::default()
        })
        .on_conflict(OnConflict::column(p::Column::Name).do_nothing().to_owned())
        .exec_without_returning(self.connection())
        .await?;
        Ok(())
    }
    async fn identify(&self, digest: &str, personal: bool) -> Result<Actor> {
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
            .one(self.connection())
            .await?
            .ok_or(AUTH)?
            .into())
    }
}

impl Principals for Tx {
    async fn actor(&self, name: &str) -> Result<Actor> {
        identities()
            .filter(p::Column::Name.eq(name))
            .into_model::<Identity>()
            .one(self.connection())
            .await?
            .map(Into::into)
            .ok_or(AUTH)
    }
    async fn actors(&self, names: &[String]) -> Result<Vec<Actor>> {
        if names.is_empty() {
            return Ok(vec![]);
        }
        Ok(identities()
            .filter(p::Column::Name.is_in(names))
            .into_model::<Identity>()
            .all(self.connection())
            .await?
            .into_iter()
            .map(Into::into)
            .collect())
    }
}

impl SessionRetention for Store {
    async fn prune_sessions(&self, at: i64) -> Result<()> {
        sessions::Entity::delete_many()
            .filter(sessions::Column::Expires.lt(at))
            .exec(self.connection())
            .await?;
        Ok(())
    }
}
