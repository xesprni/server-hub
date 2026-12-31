-- All money is USD minor units. Operational identifiers are immutable.
ALTER TABLE sessions ADD COLUMN shop_proof bytea;
CREATE UNIQUE INDEX session_proof ON sessions(shop_proof) WHERE shop_proof IS NOT NULL;

CREATE TABLE commerce_policy (
    singleton boolean PRIMARY KEY CHECK(singleton),
    max_order bigint NOT NULL CHECK(max_order BETWEEN 1 AND 9000000000000000),
    max_units integer NOT NULL CHECK(max_units BETWEEN 1 AND 100),
    terms jsonb NOT NULL,
    expires_seconds integer NOT NULL CHECK(expires_seconds BETWEEN 60 AND 86400),
    alert_seconds integer NOT NULL CHECK(alert_seconds BETWEEN 60 AND 3600)
);
INSERT INTO commerce_policy VALUES(true,99999999999,20,
 '{"en":"A renewal extends the term without resetting usage.","zh-CN":"同套餐续费延长有效期，不重置已用流量。","zh-TW":"同方案續訂延長效期，不重設已用流量。"}',1800,900);

CREATE TABLE cart_items (
    customer_id uuid NOT NULL REFERENCES customers,
    product_id uuid NOT NULL REFERENCES products ON DELETE CASCADE,
    sku_id uuid NOT NULL REFERENCES skus ON DELETE CASCADE,
    quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100),
    added_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(customer_id,sku_id)
);
CREATE TABLE wallet_accounts (
    customer_id uuid PRIMARY KEY REFERENCES customers,
    available bigint NOT NULL DEFAULT 0 CHECK(available>=0),
    held bigint NOT NULL DEFAULT 0 CHECK(held>=0),
    version bigint NOT NULL DEFAULT 0
);
CREATE TABLE payment_channels (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind text NOT NULL CHECK(kind IN ('stripe','crypto','wise','balance')),
    environment text NOT NULL CHECK(environment IN ('live','sandbox','internal')),
    merchant text NOT NULL CHECK(length(merchant) BETWEEN 1 AND 96),
    version bigint NOT NULL CHECK(version>0),
    enabled boolean NOT NULL DEFAULT false,
    current_version boolean NOT NULL DEFAULT true,
    settings jsonb NOT NULL DEFAULT '{}',
    key_id text NOT NULL,
    credential text NOT NULL,
    hook_secret text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(kind,version),
    CHECK((kind='balance')=(environment='internal')),
    CHECK(kind='balance' OR (credential<>'' AND hook_secret<>'' AND key_id<>''))
);
CREATE UNIQUE INDEX active_channel ON payment_channels(kind) WHERE current_version;
INSERT INTO payment_channels(kind,environment,merchant,version,enabled,key_id,credential,hook_secret)
 VALUES('balance','internal','wallet',1,true,'','','');

CREATE TABLE orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES customers,
    kind text NOT NULL CHECK(kind IN ('purchase','topup','renew')),
    status text NOT NULL CHECK(status IN ('pending','processing','review','paid','fulfilled','failed','expired','canceled','refunding','refunded')),
    total bigint NOT NULL CHECK(total>0), wallet bigint NOT NULL CHECK(wallet>=0 AND wallet<=total),
    external_due bigint NOT NULL CHECK(external_due>=0 AND external_due=total-wallet),
    refunded bigint NOT NULL DEFAULT 0 CHECK(refunded BETWEEN 0 AND total),
    wallet_refunded bigint NOT NULL DEFAULT 0 CHECK(wallet_refunded BETWEEN 0 AND wallet),
    currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
    channel_id uuid NOT NULL REFERENCES payment_channels,
    brand jsonb NOT NULL, locale text NOT NULL, terms jsonb NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
    paid_at timestamptz, service_id uuid,
    revision bigint NOT NULL DEFAULT 1,
    CHECK((kind='renew')=(service_id IS NOT NULL)),
    CHECK(kind<>'topup' OR wallet=0),
    CHECK(refunded>=wallet_refunded AND refunded-wallet_refunded<=external_due),
    UNIQUE(id,customer_id)
);
CREATE INDEX customer_orders ON orders(customer_id,created_at DESC,id);
CREATE INDEX order_deadlines ON orders(expires_at) WHERE status IN ('pending','processing');
CREATE UNIQUE INDEX one_open_renewal ON orders(service_id) WHERE kind='renew' AND status IN ('pending','processing','paid','review','refunding');
CREATE TABLE order_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders,
    product_id uuid NOT NULL, sku_id uuid NOT NULL,
    months integer NOT NULL CHECK(months IN (1,3,6,12)),
    quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 100),
    price bigint NOT NULL CHECK(price>0), wallet bigint NOT NULL CHECK(wallet>=0),
    external_due bigint NOT NULL CHECK(external_due>=0),
    snapshot jsonb NOT NULL,
    CHECK(price*quantity=wallet+external_due), UNIQUE(order_id,sku_id)
);
CREATE INDEX order_lines ON order_items(order_id);
CREATE TABLE payment_intents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id uuid UNIQUE NOT NULL REFERENCES orders,
    channel_id uuid NOT NULL REFERENCES payment_channels,
    reference text UNIQUE NOT NULL, external_id text,
    state text NOT NULL CHECK(state IN ('queued','creating','pending','confirming','review','succeeded','failed','canceling','expired','canceled')),
    asset text, network text, quote jsonb NOT NULL DEFAULT '{}',
    quote_until timestamptz, attempts integer NOT NULL DEFAULT 0,
    lease uuid, lease_until timestamptz, next_at timestamptz NOT NULL DEFAULT now(),
    note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(channel_id,external_id)
);
CREATE INDEX payment_pending ON payment_intents(next_at,lease_until);
CREATE TABLE payment_webhook_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),channel_id uuid NOT NULL REFERENCES payment_channels,
    event_id text NOT NULL, digest text NOT NULL, lookup text NOT NULL,
    received_at timestamptz NOT NULL DEFAULT now(), outcome text NOT NULL DEFAULT 'pending',
    lease_until timestamptz, lease uuid, attempts integer NOT NULL DEFAULT 0,
    UNIQUE(channel_id,event_id)
);
CREATE INDEX webhook_unprocessed ON payment_webhook_events(received_at) WHERE outcome='pending';
CREATE TABLE receipts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    provider text NOT NULL, environment text NOT NULL, merchant text NOT NULL, transaction_id text NOT NULL,
    order_id uuid NOT NULL UNIQUE REFERENCES orders, amount bigint NOT NULL CHECK(amount>0),
    received_at timestamptz NOT NULL DEFAULT now(), evidence jsonb NOT NULL DEFAULT '{}',
    UNIQUE(provider,environment,merchant,transaction_id)
);
-- One journal transfer has exactly two equal and opposing legs. A single-sided
-- entry is not representable, even during a failed or interrupted transaction.
CREATE TABLE wallet_ledger (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operation text NOT NULL UNIQUE, customer_id uuid NOT NULL REFERENCES customers,
    order_id uuid, kind text NOT NULL CHECK(kind IN ('topup','hold','release','capture','purchase','refund','adjust','external','reversal')),
    debit text NOT NULL,credit text NOT NULL,
    amount bigint NOT NULL CHECK(amount>0), available_after bigint NOT NULL CHECK(available_after>=0),
    held_after bigint NOT NULL CHECK(held_after>=0), created_at timestamptz NOT NULL DEFAULT now(),
    CHECK(debit<>credit),
    CHECK(debit IN ('available','held','clearing','sales','adjustments')),
    CHECK(credit IN ('available','held','clearing','sales','adjustments')),
    FOREIGN KEY(order_id,customer_id) REFERENCES orders(id,customer_id)
);
CREATE INDEX customer_ledger ON wallet_ledger(customer_id,id DESC);
CREATE VIEW journal_lines WITH (security_barrier=true) AS
 SELECT id,debit AS account,amount AS minor FROM wallet_ledger
 UNION ALL SELECT id,credit,-amount FROM wallet_ledger;

CREATE TABLE customer_services (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES customers,
    line_id uuid NOT NULL REFERENCES order_items, unit integer NOT NULL CHECK(unit>0),
    subscription_id bigint UNIQUE NOT NULL, routing_link bigint UNIQUE, product_id uuid NOT NULL,
    snapshot jsonb NOT NULL, expires_at timestamptz NOT NULL, active boolean NOT NULL DEFAULT true,
    revision bigint NOT NULL DEFAULT 1, UNIQUE(line_id,unit), UNIQUE(id,customer_id)
);
ALTER TABLE orders ADD FOREIGN KEY(service_id,customer_id) REFERENCES customer_services(id,customer_id);

CREATE TABLE fulfillment_jobs (
    order_id uuid PRIMARY KEY REFERENCES orders, state text NOT NULL CHECK(state IN ('ready','leased','retry','alert','done','blocked')),
    lease uuid, lease_until timestamptz, attempts integer NOT NULL DEFAULT 0,
    next_at timestamptz NOT NULL DEFAULT now(), created_at timestamptz NOT NULL DEFAULT now(),
    error_code text NOT NULL DEFAULT '', previous_expiry timestamptz, granted_revision bigint,
    revoke boolean NOT NULL DEFAULT false
);
CREATE INDEX fulfill_due ON fulfillment_jobs(next_at,lease_until) WHERE state IN ('ready','retry','leased');
CREATE TABLE refunds (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders,
    amount bigint NOT NULL CHECK(amount>0), wallet bigint NOT NULL CHECK(wallet>=0),
    external_due bigint NOT NULL CHECK(external_due>=0),
    CHECK(wallet+external_due=amount),
    prior text NOT NULL, state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','review','succeeded','failed')),
    external_id text, lease uuid, lease_until timestamptz, actor text NOT NULL, reason text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_refund ON refunds(order_id) WHERE state IN ('pending','review');
CREATE TABLE wise_reviews (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),order_id uuid NOT NULL REFERENCES orders,
    transaction_id text NOT NULL,amount bigint NOT NULL CHECK(amount>0),
    evidence text NOT NULL,proposer text NOT NULL,reviewer text,created_at timestamptz NOT NULL DEFAULT now(),
    state text NOT NULL DEFAULT 'proposed' CHECK(state IN ('proposed','approved','rejected','matched')),
    CHECK(proposer IS DISTINCT FROM reviewer),
    UNIQUE(order_id,transaction_id)
);
CREATE TABLE shop_requests (
    customer_id uuid NOT NULL REFERENCES customers, operation text NOT NULL, command_key uuid NOT NULL,
    request_hash bytea NOT NULL, result jsonb NOT NULL,
    PRIMARY KEY(customer_id,operation,command_key)
);
CREATE TABLE shop_events (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,order_id uuid REFERENCES orders,
    kind text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), details jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX shop_event_order ON shop_events(order_id,id);
-- Isolated provider state is never consulted for live channels.
CREATE TABLE test_receipts (
    intent_id uuid PRIMARY KEY REFERENCES payment_intents,
    payload jsonb NOT NULL, command uuid NOT NULL
);
