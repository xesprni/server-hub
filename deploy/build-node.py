"""Build a dedicated Hub client from an unmodified, pinned Xboard-Node checkout.

The overlay is local to go build. Never change upstream files or expose a proxy.
"""

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

REVISION = "0a29338e1f102a462363ce3527417029f89bab28"
PIN = {
    "controlplane/mailbox": "7cec1bab7cb128f8658d59fb867c908df4e79756fa99c03bbe721bb4bf7590b5",
    "panel/client": "f9e5211fed901b44690c24ebec92962c5c60ca5b7e0d0f857f83ae3cdb8ac9eb",
    "panel/ws": "dda733ec1976ce415ce7d7a6e5222d16e10cf22df53871a40eafe8ed5456c0a5",
    "service/service": "6ac9c609df1794e3e4b5c9d2d7d98405ef0c1958f8fc4b2acf5a3e31306ada8e",
}


def once(source, old, new):
    if source.count(old) != 1:
        raise ValueError("Unexpected upstream layout")
    return source.replace(old, new)


def adapt(name, src):
    if name == "panel/client":
        # Only the panel client in this build changes its outbound request target.
        src, count = re.subn(r'"/api/v[12]/server/', '"/api/server/', src)
        if count != 11:
            raise ValueError(f"Unexpected endpoint count {count}")
        src = once(src, "import (", 'import (\n "crypto/rand"')
        src = once(
            src,
            'return c.postJSON("/api/server/report", payload)',
            """
        if len(traffic)==0 { return c.postJSON("/api/server/report", payload) }
        // All retries for this flush carry the same event id and accounting time.
        payload["event"]=rand.Text()
        payload["at"]=time.Now().Unix()
        var err error
        for attempt:=0;attempt<3;attempt++ {
            if attempt>0 {time.Sleep(time.Duration(attempt)*250*time.Millisecond)}
            err=c.postJSON("/api/server/report",payload)
            if err==nil{return nil}
        }
        return err""",
        )
        src = once(
            src,
            "Timeout: 30 * time.Second,",
            """Timeout: 10 * time.Second,
        CheckRedirect: func(*http.Request, []*http.Request) error {return http.ErrUseLastResponse},""",
        )
        return src
    if name == "panel/ws":
        # Do not log the query token. An explicit [] must survive weak decoding.
        src = once(
            src,
            'nlog.Core().Debug("ws connecting", "url", u.String())',
            'nlog.Core().Debug("ws connecting")',
        )
        return once(
            src,
            'if len(p.Users) == 0 {\n\t\t\tnlog.Core().Warn("ws: users payload empty")\n\t\t\treturn\n\t\t}',
            """if len(p.Users)==0 {
            var frame struct {Users []User `json:"users"`}
            if json.Unmarshal(msg.Data,&frame)!=nil || frame.Users==nil{return}
            p.Users=frame.Users
        }""",
        )
    if name == "controlplane/mailbox":
        return once(
            src,
            "current = append([]model.UserSpec(nil), filtered...)",
            "current = append([]model.UserSpec{}, filtered...)",
        )
    # Reconcile empty snapshots and fail closed when disconnected beyond the local lease.
    src = once(
        src,
        "if s.wsClient != nil && s.wsClient.IsConnected() {\n\t\t\t\tcontinue",
        "if s.wsClient != nil && s.wsClient.IsConnected() && time.Since(s.hubRefresh)<lease/2 {\n\t\t\t\tcontinue",
    )
    src = once(
        src, "type Service struct {", "type Service struct {\n hubRefresh time.Time"
    )
    src = src.replace(
        "s.startWSClient(ctx)",
        """s.startWSClient(ctx)
    s.hubRefresh=time.Now()
    lease:=time.Duration(3*s.pullInterval)*time.Second
    if lease<15*time.Second{lease=15*time.Second}
    audit:=time.NewTicker(time.Second)
    defer audit.Stop()""",
        1,
    )
    src = once(
        src,
        "case <-trackTicker.C:",
        """case <-audit.C:
        if time.Since(s.hubRefresh)>lease && len(s.lastUsers)>0 {
            s.kernel.Stop()
            s.updateUserState([]model.UserSpec{})
            nlog.Core().Warn("Hub lease expired, listener stopped")
        }
        case <-trackTicker.C:""",
    )
    src = once(
        src,
        "newHash := computeUserHash(event.Users)",
        "s.hubRefresh=time.Now()\n newHash := computeUserHash(event.Users)",
    )
    src = once(
        src,
        "usersChanged := result.userHash != s.lastUserHash",
        "s.hubRefresh=time.Now()\n usersChanged := result.userHash != s.lastUserHash",
    )
    src = src.replace(
        "if !s.ensureRunning() {",
        """if len(users)==0 {
        s.kernel.Stop()
        s.updateUserState([]model.UserSpec{})
        nlog.Core().Info("Hub authorization empty, listener stopped")
        return
    }
    if !s.kernel.IsRunning() && s.lastConfig!=nil {
        if s.startKernel(s.lastConfig,users){s.updateUserState(users)}
        return
    }
    if !s.ensureRunning() {""",
        1,
    )
    src = once(
        src,
        'm["total_users"] = len(lastUsers)',
        """m["total_users"] = len(lastUsers)
        applied:=make([]int,0,len(lastUsers))
        if s.kernel.IsRunning(){ for _, u:=range lastUsers { applied=append(applied,u.ID) } }
        m["hub_users"]=applied""",
    )
    return src


def main():
    root = Path(sys.argv[1]).resolve()
    out = Path(sys.argv[2]).resolve()
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    files = {}
    for name, expected in PIN.items():
        path = root / "internal" / (name + ".go")
        if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
            raise SystemExit("Expected Xboard-Node v1.13 " + REVISION)
        target = out / path.name
        target.write_text(adapt(name, path.read_text()))
        files[str(path)] = str(target)
    manifest = out / "overlay.json"
    manifest.write_text(json.dumps({"Replace": files}))
    subprocess.run(
        [
            "go",
            "build",
            "-mod=readonly",
            "-trimpath",
            "-overlay",
            str(manifest),
            "-ldflags",
            "-s -w -X main.version=1.13-hub",
            "-o",
            str(out / "xboard-node"),
            "./cmd/xboard-node",
        ],
        cwd=root,
        check=True,
        env={**os.environ, "CGO_ENABLED": "0"},
    )


if __name__ == "__main__":
    main()
