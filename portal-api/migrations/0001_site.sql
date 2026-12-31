CREATE TABLE brand_versions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    expected bigint NOT NULL CHECK(expected >= 0),
    config jsonb NOT NULL CHECK(jsonb_typeof(config)='object'),
    author text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE publications (
    revision bigint PRIMARY KEY CHECK(revision > 0),
    version_id uuid NOT NULL REFERENCES brand_versions,
    publisher text NOT NULL,
    published_at timestamptz NOT NULL DEFAULT now(),
    rollback_from bigint REFERENCES publications
);
WITH initial AS (
    INSERT INTO brand_versions(expected, author, config) VALUES (0, 'setup', '{
      "name":"MtCloud",
      "slogans":{"zh-CN":"轻松连接世界","zh-TW":"輕鬆連接世界","en":"Connect the world effortlessly"},
      "logo":"M6 22a5 5 0 0 1 1-9.9A8 8 0 0 1 22 11a5.5 5.5 0 0 1 0 11H6ZM6 22l7-10 6 10m-2-3 3-4 5 6",
      "mail":"","receipt":"","prefix":""
    }') RETURNING id
)
INSERT INTO publications(revision,version_id,publisher) SELECT 1,id,'setup' FROM initial;

CREATE VIEW live_site AS
  SELECT revision, config->>'name' AS name, config->'slogans' AS slogans,
         config->>'logo' AS logo,
         coalesce(nullif(config->>'mail',''),config->>'name') AS sender,
         coalesce(nullif(config->>'prefix',''),config->>'name') AS prefix
  FROM publications p JOIN brand_versions b ON p.version_id=b.id
  ORDER BY revision DESC LIMIT 1;

CREATE TABLE operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    actor text NOT NULL, action text NOT NULL, target text NOT NULL,
    reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 150),
    request_id text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX operations_target ON operations(target,created_at DESC);

CREATE TABLE currencies (
    code text PRIMARY KEY, exponent smallint NOT NULL CHECK(exponent BETWEEN 0 AND 8)
);
INSERT INTO currencies VALUES ('USD',2);

CREATE TABLE products (
    id uuid PRIMARY KEY, slug text UNIQUE NOT NULL CHECK(slug ~ '^[a-z][a-z0-9-]{1,63}$'),
    revision bigint NOT NULL CHECK(revision>0),
    translations jsonb NOT NULL CHECK(jsonb_typeof(translations)='object'),
    scene text NOT NULL CHECK(scene IN ('daily','direct','dev','team')),
    position integer NOT NULL CHECK(position>=0),
    featured boolean NOT NULL DEFAULT false,
    listed boolean NOT NULL DEFAULT false
);
CREATE INDEX shelf ON products(position,id) WHERE listed;

-- One plan per product at launch. Independent plan IDs keep future offers and
-- service terms separate from presentation, slug and merchandising order.
CREATE TABLE plans (
    id uuid PRIMARY KEY, product_id uuid NOT NULL UNIQUE REFERENCES products,
    quota_gb integer NOT NULL CHECK(quota_gb BETWEEN 1 AND 1000000),
    period_days integer NOT NULL CHECK(period_days BETWEEN 1 AND 365),
    mbps integer NOT NULL CHECK(mbps BETWEEN 1 AND 1000000),
    devices integer NOT NULL CHECK(devices BETWEEN 1 AND 10000),
    regions text NOT NULL, clients text NOT NULL,
    group_code text NOT NULL, routing_id bigint, routing_revision bigint,
    CHECK((routing_id IS NULL)=(routing_revision IS NULL))
);
CREATE TABLE skus (
    id uuid PRIMARY KEY, plan_id uuid NOT NULL REFERENCES plans,
    months integer NOT NULL CHECK(months IN (1,3,6,12)),
    currency text NOT NULL REFERENCES currencies CHECK(currency='USD'),
    minor bigint NOT NULL CHECK(minor BETWEEN 1 AND 99999999999),
    UNIQUE(plan_id,months)
);
CREATE TABLE checkout_policy (
    singleton boolean PRIMARY KEY CHECK(singleton),
    promotions boolean NOT NULL CHECK(NOT promotions),
    prorated_upgrade boolean NOT NULL CHECK(NOT prorated_upgrade)
);
INSERT INTO checkout_policy VALUES (true,false,false);

CREATE VIEW live_catalog AS
 SELECT p.id,p.slug,p.revision,p.translations,p.scene,p.position,p.featured,
        l.quota_gb,l.period_days,l.mbps,l.devices,l.regions,l.clients,
        l.routing_id IS NOT NULL AS routing,
        jsonb_agg(jsonb_build_object('id',s.id,'months',s.months,'currency',s.currency,
              'exponent',c.exponent,'minor',s.minor::text) ORDER BY s.months) AS prices
 FROM products p JOIN plans l ON l.product_id=p.id
 JOIN skus s ON s.plan_id=l.id JOIN currencies c ON c.code=s.currency
 WHERE p.listed GROUP BY p.id,l.id;
