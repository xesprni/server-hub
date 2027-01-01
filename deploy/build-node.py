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
    "kernel/singbox/conntracker": "526aa832664f1e79ab44c1f7bc05c9e1dd9d6a0a654a747af819c680b3e66751",
    "kernel/singbox/singbox": "ff7015e030c6cfa989804124261e8e936dfc8292120dfe93e422afa8a9a0ae06",
    "kernel/singbox/config": "716a53096c7ef2ec214a0e2a90fc7d17bdf7f9cf26280d09ae4eecd0a8b549b9",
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
    if name == "kernel/singbox/conntracker":
        # Close only streams of removed credentials. Registration rechecks the
        # current map under the publication lock to fence in-flight handshakes.
        src = once(
            src,
            "type ConnTracker struct {",
            """type hubStream struct { key string; stream interface{ Close() error } }
        type ConnTracker struct {
           hubStreams map[string]hubStream""",
        )
        src = once(
            src,
            "t.uuidMap = m",
            """t.uuidMap = m
          if t.hubStreams==nil { t.hubStreams=make(map[string]hubStream) }
          var stale []hubStream
          for id, c:=range t.hubStreams {
             if _,ok:=m[c.key]; !ok { stale=append(stale,c);delete(t.hubStreams,id) }
          }
          defer func(){ for _,c:=range stale{ c.stream.Close() } }()""",
        )
        src = once(
            src,
            "delete(t.connMap, connID)",
            "delete(t.hubStreams,connID); delete(t.connMap, connID)",
        )
        admission = """t.usersMu.Lock()
          if uid==0 || t.uuidMap[uuid]!=uid {
             t.usersMu.Unlock()
             if us!=nil {us.removeConn(sourceIP)}
             conn.Close()
             return conn
          }
          t.hubStreams[connID]=hubStream{uuid,conn}
        """
        src = once(
            src,
            "t.usersMu.Lock()\n\tt.connMap[connID] = conn",
            admission + "t.connMap[connID] = conn",
        )
        src = once(
            src,
            "return &trackedPacketConn{",
            admission + "t.usersMu.Unlock(); return &trackedPacketConn{",
        )
        return src.replace('"user", uuid, "ip", sourceIP,', '"user_id", uid,')
    if name == "kernel/singbox/singbox":
        src = once(src, '"bytes"', '"bytes"; "crypto/sha256"')
        src = once(
            src,
            "// Step 1: close all listen sockets",
            "if s.connTracker!=nil { s.connTracker.SetUserMap(map[string]int{}) }; // Step 1: close all listen sockets",
        )
        src = once(
            src,
            "go recycleOldBox(",
            "if oldTracker!=nil { oldTracker.SetUserMap(map[string]int{}) }; go recycleOldBox(",
        )
        return (
            src
            + """
        // Only report after the kernel update AND stale stream closure.
        func(s *SingBox) HubApplied()map[string]string{
          s.mu.Lock(); defer s.mu.Unlock()
          out:=make(map[string]string)
          if s.box!=nil && s.connTracker!=nil {
            for _,u:=range s.users{
              out[fmt.Sprint(u.ID)]=fmt.Sprintf("%x",sha256.Sum256([]byte(fmt.Sprintf("hub-applied:%d:%s",u.ID,u.UUID))))
            }
          }
          return out
        }
        """
        )

    if name == "kernel/singbox/config":
        # This branch is explicitly opt-in, contains no users and never loads any
        # of the configured outbounds, DNS providers or routes.
        return once(
            src,
            "var outbounds []M",
            """
    if nc.ListenIP=="127.0.0.1" && nc.Protocol=="shadowsocks" {
        return M{
         "inbounds":[]M{{"type":"direct","network":"tcp","tag":"hub-check","listen":"127.0.0.1","listen_port":nc.ServerPort}},
         "outbounds":[]M{{"type":"block","tag":"hub-denied"}},
         "route":M{"final":"hub-denied"},
        }
    }
    var outbounds []M""",
        )
    if name == "panel/client":
        # Only the panel client in this build changes its outbound request target.
        src, count = re.subn(r'"/api/v[12]/server/', '"/api/server/', src)
        if count != 11:
            raise ValueError(f"Unexpected endpoint count {count}")
        src = once(
            src,
            'return c.postJSON("/api/server/report", payload)',
            "return c.reportQueue(payload)",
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
    src = once(
        src,
        "s.tracker.RestoreTraffic(traffic)",
        "if persisted,ok:=err.(interface{HubPersisted() bool}); !ok || !persisted.HubPersisted() { s.tracker.RestoreTraffic(traffic) }",
    )
    src = once(
        src,
        "if len(bootstrap.Users) == 0 {",
        """if len(bootstrap.Users)==0 && s.hubCheckOnly(){
        if !s.startKernel(bootstrap.Config,nil){return fmt.Errorf("isolated preflight failed")}
        s.markMailboxReadyAndDrain(ctx)
        return nil
    }
    if len(bootstrap.Users) == 0 {""",
    )
    src = once(
        src,
        "func (s *Service) applyChanges(ctx context.Context, configChanged, usersChanged bool) {",
        """func (s *Service) hubCheckOnly() bool {
     return s.lastConfig!=nil && s.lastConfig.ListenIP=="127.0.0.1" && s.lastConfig.Protocol=="shadowsocks" && s.kernel.Name()=="sing-box"
    }

    func (s *Service) applyChanges(ctx context.Context, configChanged, usersChanged bool) {
      if s.hubCheckOnly(){
        s.kernel.Stop()
        s.updateUserState([]model.UserSpec{})
        s.startKernel(s.lastConfig,nil)
        return
      }
      if s.appliedState.Config!=nil && s.appliedState.Config.ListenIP=="127.0.0.1"{
        s.kernel.Stop()
      }
    """,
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
        """if s.hubCheckOnly(){s.updateUserState([]model.UserSpec{});if !s.kernel.IsRunning(){s.startKernel(s.lastConfig,nil)};return}
    if len(users)==0 {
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
        m["hub_users"]=applied
        if k,ok:=s.kernel.(interface{HubApplied()map[string]string});ok { m["hub_proofs"]=k.HubApplied() }""",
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
    extension = Path(__file__).resolve().with_name("node-report.go")
    files[str(root / "internal/panel/hub_outbox.go")] = str(extension)
    files[str(root / "internal/panel/hub_journal.go")] = str(
        extension.with_name("node-journal.go")
    )
    if "--with-test" in sys.argv[3:]:
        files[str(root / "internal/panel/hub_outbox_test.go")] = str(
            extension.parent.parent / "tests/usage_queue_test.go"
        )
    manifest = out / "overlay.json"
    manifest.write_text(json.dumps({"Replace": files}))
    if "--with-test" in sys.argv[3:]:
        subprocess.run(
            [
                "go",
                "test",
                "-c",
                "-mod=readonly",
                "-overlay",
                str(manifest),
                "-o",
                str(out / "panel-test"),
                "./internal/panel",
            ],
            cwd=root,
            check=True,
            env={**os.environ, "CGO_ENABLED": "0"},
        )
        return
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
