FROM postgres:18@sha256:eb63372c1e05c755f55fa30cbd07aecc443676fc6c0fa90b9002d01537841e1a
COPY deploy/identities.sql deploy/runtime.sql deploy/portal-grants.sql deploy/payment-roles.sql deploy/fulfillment.sql /acl/
USER postgres
ENTRYPOINT ["psql","-X","-h","postgres","-U","postgres","-d","hub","-v","ON_ERROR_STOP=1"]
