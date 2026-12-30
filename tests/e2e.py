"""Integration suite and shared imports for the standalone protocol checks."""

from lab import (
    HTTPError,
    Request,
    admin,
    adopt,
    agent,
    hub,
    prefix,
    req,
    role,
    root,
    task,
    urlopen,
    work,
)
from subscribe_flow import subscription
from roles_flow import controls
from agent_flow import local_agent

__all__ = [
    "HTTPError",
    "Request",
    "admin",
    "adopt",
    "agent",
    "hub",
    "prefix",
    "req",
    "role",
    "root",
    "task",
    "urlopen",
    "work",
    "subscription",
    "controls",
    "local_agent",
]
if __name__ == "__main__":
    print("lab", work)
    req("/ready")
    for path in [
        "/v1/me",
        "/api/v1/me",
        "/v2/hosts",
        "/api/v2/server/config",
        "/v1/subscriptions",
        "/v1/ready",
    ]:
        req(path, status=404)
    print("PASS unversioned paths and legacy 404")
    subscription()
    controls()
    local_agent()
