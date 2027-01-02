use crate::{domain::*, repository::*};
mod entity;
mod membership;
mod references;

impl Tx {
    pub(in crate::nodes) async fn assign_node(
        &self,
        id: i64,
        region: Option<String>,
        join: bool,
    ) -> Result<()> {
        let db = self.connection();
        if let Some(region) = region {
            db.execute(statement(
                "UPDATE nodes SET region_code=$2 WHERE id=$1",
                [id.into(), region.into()],
            ))
            .await?;
        }
        if join {
            db.execute(statement("INSERT INTO node_groups(slug,name) SELECT grp,grp FROM nodes WHERE id=$1 ON CONFLICT DO NOTHING",[id.into()])).await?;
            db.execute(statement("INSERT INTO node_group_members SELECT g.id,n.id,true FROM node_groups g JOIN nodes n ON n.grp=g.slug WHERE n.id=$1 AND g.match_mode<>'rule' ON CONFLICT DO NOTHING",[id.into()])).await?;
        }
        Ok(())
    }
    pub(in crate::nodes) async fn set_membership(
        &self,
        node: i64,
        add: Vec<i64>,
        remove: Vec<i64>,
    ) -> Result<()> {
        let db = self.connection();
        let total = add.len() + remove.len();
        if total == 0 {
            return Ok(());
        }
        let n=db.execute(statement("UPDATE node_groups SET revision=revision+1,match_mode=CASE WHEN match_mode='rule' AND id=ANY($1) THEN 'hybrid' ELSE match_mode END WHERE id=ANY($1) OR id=ANY($2)",[add.clone().into(),remove.clone().into()])).await?;
        ensure(n.rows_affected() as usize == total, CONFLICT)?;
        db.execute(statement(
            "DELETE FROM node_group_members WHERE node_id=$1 AND group_id=ANY($2)",
            [node.into(), remove.clone().into()],
        ))
        .await?;
        db.execute(statement("INSERT INTO node_group_members SELECT id,$1,id=ANY($2) FROM node_groups WHERE id=ANY($2) OR (match_mode<>'explicit' AND id=ANY($3)) ON CONFLICT(group_id,node_id) DO UPDATE SET included=excluded.included",[node.into(),add.into(),remove.into()])).await?;
        Ok(())
    }
    pub(in crate::nodes) async fn tags(&self, ids: Vec<i64>, all: bool) -> Result<Vec<V>> {
        projection(self.connection(),"SELECT jsonb_build_object('id',n.id,'groups',coalesce(jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'slug',g.slug,'color',g.color) ORDER BY g.id) FILTER(WHERE g.id IS NOT NULL),'[]'))
    FROM nodes n LEFT JOIN node_group_roster m ON m.node_id=n.id LEFT JOIN node_groups g ON g.id=m.group_id AND ($2 OR g.slug=n.grp)
    WHERE n.id=ANY($1) GROUP BY n.id ORDER BY n.id",[ids.into(),all.into()]).await
    }
    pub(in crate::nodes) async fn directory(&self, group: Option<i64>, cut: i64) -> Result<V> {
        let rows=projection(self.connection(),"WITH members AS MATERIALIZED (
      SELECT r.group_id,n.id,n.name,n.region_code,n.grp,n.ready,
        (n.enabled AND NOT n.revoked AND coalesce(n.seen>$2,false)) AS online
      FROM node_group_roster r JOIN nodes n ON n.id=r.node_id
    ), regions AS (SELECT group_id,jsonb_object_agg(region_code,c) AS counts FROM (
      SELECT group_id,region_code,count(*) c FROM members GROUP BY 1,2) x GROUP BY group_id)
    SELECT jsonb_build_object('node_count',(SELECT count(*) FROM nodes),
      'online_count',(SELECT count(*) FROM nodes WHERE enabled AND NOT revoked AND seen>$2),
      'unassigned_node_count',(SELECT count(*) FROM nodes n WHERE NOT n.revoked AND NOT EXISTS(SELECT FROM members WHERE id=n.id)),
      'items',coalesce(jsonb_agg(to_jsonb(g)||jsonb_build_object(
       'rule_filter',jsonb_build_object('regions',g.regions,'keyword',g.keyword),
       'member_ids',ARRAY(SELECT m.node_id FROM node_group_members m JOIN nodes n ON n.id=m.node_id WHERE m.group_id=g.id AND m.included AND NOT n.revoked ORDER BY 1),
       'excluded_node_ids',ARRAY(SELECT node_id FROM node_group_members WHERE group_id=g.id AND NOT included ORDER BY 1),
       'region_counts',coalesce(regions.counts,'{}'),
       'online_count',(SELECT count(*) FROM members WHERE group_id=g.id AND online),
       'total_count',(SELECT count(*) FROM members WHERE group_id=g.id),
       'members',coalesce((SELECT jsonb_agg(to_jsonb(m)||jsonb_build_object('online_status',CASE WHEN NOT online THEN 'offline' WHEN NOT ready THEN 'syncing' ELSE 'online' END) ORDER BY m.id) FROM members m WHERE m.group_id=g.id),'[]')
      ) ORDER BY g.id),'[]')) FROM node_groups g LEFT JOIN regions ON regions.group_id=g.id WHERE $1::bigint IS NULL OR g.id=$1",[group.into(),cut.into()]).await?;
        rows.into_iter().next().ok_or(DOWN)
    }
    pub(in crate::nodes) async fn write_group(
        &self,
        id: Option<i64>,
        v: &V,
        regions: Vec<String>,
    ) -> Result<i64> {
        let record = if id.is_some() {
            "UPDATE node_groups SET name=$1,description=$2,color=$3,match_mode=$4,regions=$5,keyword=$6,revision=revision+1 WHERE id=$7 RETURNING id"
        } else {
            "INSERT INTO node_groups(name,description,color,match_mode,regions,keyword,slug) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id"
        };
        Ok(self
            .connection()
            .query_one(statement(
                record,
                [
                    v["name"].as_str().into(),
                    v["description"].as_str().into(),
                    v["color"].as_str().into(),
                    v["match_mode"].as_str().into(),
                    regions.into(),
                    v["rule_filter"]["keyword"].as_str().unwrap_or("").into(),
                    match id {
                        Some(i) => i.into(),
                        None => v["slug"].as_str().into(),
                    },
                ],
            ))
            .await?
            .ok_or(MISSING)?
            .try_get_by_index(0)?)
    }
    pub(in crate::nodes) async fn write_members(
        &self,
        id: i64,
        reset: bool,
        add: Vec<i64>,
        remove: Vec<i64>,
        dynamic: bool,
    ) -> Result<()> {
        let db = self.connection();
        if reset {
            use entity::node_group_members::{Column, Entity};
            Entity::delete_many()
                .filter(Column::GroupId.eq(id))
                .exec(db)
                .await?;
        } else {
            db.execute(statement("UPDATE node_groups SET revision=revision+1,match_mode=CASE WHEN match_mode='rule' AND $2 THEN 'hybrid' ELSE match_mode END WHERE id=$1",[id.into(),(!add.is_empty()).into()])).await?;
        }
        if !dynamic {
            db.execute(statement(
                "DELETE FROM node_group_members WHERE group_id=$1 AND node_id=ANY($2)",
                [id.into(), remove.clone().into()],
            ))
            .await?;
        }
        for (ids, included) in [(add, true), (remove, false)] {
            if !ids.is_empty() && (included || dynamic) {
                db.execute(statement("INSERT INTO node_group_members SELECT $1,x,$3 FROM unnest($2::bigint[]) x ON CONFLICT(group_id,node_id) DO UPDATE SET included=excluded.included",[id.into(),ids.into(),included.into()])).await?;
            }
        }
        db.execute(statement("UPDATE subscriptions s SET changed=greatest(s.changed+1,floor(extract(epoch FROM clock_timestamp()))::bigint) FROM subscription_profiles p WHERE p.subscription_id=s.id AND NOT p.deleted AND $1=ANY(p.node_group_ids) AND NOT portal.managed_resource('subscriptions',s.id)",[id.into()])).await?;
        Ok(())
    }
}
