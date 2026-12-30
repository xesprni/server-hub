// This file is added only to the pinned Xboard-Node panel package by build-node.py.
// Keep credentials and transient telemetry out of the durable accounting journal.
package panel

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
)

type durableReport struct {
	Event   string              `json:"event"`
	At      int64               `json:"at"`
	Traffic map[string][2]int64 `json:"traffic"`
}

type pendingReport struct{}

func (pendingReport) Error() string      { return "durable usage pending confirmation" }
func (pendingReport) HubPersisted() bool { return true }

// A 2xx without the committed report id is not an acknowledgement.
func (c *Client) submitSaved(r durableReport) bool {
	body := map[string]interface{}{"traffic": r.Traffic, "event": r.Event, "at": r.At}
	c.injectAuth(body)
	b, err := json.Marshal(body)
	if err != nil {
		return false
	}
	resp, err := c.doRequest("POST", "/api/server/report", b, "")
	if err != nil {
		return false
	}
	defer drainAndClose(resp.Body)
	var ack struct {
		Report int64 `json:"report"`
	}
	if resp.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(resp.Body, 4096)).Decode(&ack) != nil || ack.Report <= 0 {
		return false
	}
	return true
}

func (c *Client) reportQueue(payload map[string]interface{}) (result error) {
	dir := os.Getenv("HUB_REPORT_DIR")
	if dir == "" {
		home, err := os.UserConfigDir()
		if err != nil {
			return errors.New("private report directory required")
		}
		dir = filepath.Join(home, "server-hub", "reports")
	}
	if !filepath.IsAbs(dir) || filepath.Clean(dir) != dir {
		return errors.New("report directory must be absolute")
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return errors.New("report directory unavailable")
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return errors.New("unsafe report directory")
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return err
	}
	defer root.Close()
	// Lock the directory for local multi-process exclusion, including final shutdown flushes.
	d, err := root.Open(".")
	if err != nil {
		return err
	}
	defer d.Close()
	if err = syscall.Flock(int(d.Fd()), syscall.LOCK_EX); err != nil {
		return err
	}
	defer syscall.Flock(int(d.Fd()), syscall.LOCK_UN)
	prefix := fmt.Sprintf("%x-", sha256.Sum256([]byte(fmt.Sprintf("%s/%d/%d", c.baseURL, c.machineID, c.nodeID))))
	entries, err := d.ReadDir(4097)
	if err != nil && err != io.EOF {
		return err
	}
	var names []string
	for _, entry := range entries {
		if strings.HasPrefix(entry.Name(), prefix) && strings.HasSuffix(entry.Name(), ".packet") {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)
	data, hasUsage := payload["traffic"].(map[string][2]int64)
	delete(payload, "traffic")
	if hasUsage && (len(entries) > 4096 || len(names) >= 512) {
		// Drain earlier packets even at the limit. The caller must retain this new, unpersisted delta.
		defer func() { result = errors.New("report queue capacity exhausted; retain new counters") }()
	} else if hasUsage && len(data) > 0 {
		event := rand.Text()
		packet := durableReport{event, time.Now().Unix(), data}
		buf, err := json.Marshal(packet)
		if err != nil || len(buf) > 480*1024 {
			return errors.New("usage event exceeds local limit")
		}
		name := fmt.Sprintf("%s%020d-%s.packet", prefix, time.Now().UnixNano(), event)
		tmp := name + ".tmp"
		f, err := root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		_, err = f.Write(buf)
		if err == nil {
			err = f.Sync()
		}
		closeErr := f.Close()
		if err != nil || closeErr != nil {
			return errors.New("report staging failed")
		}
		if root.Rename(tmp, name) != nil {
			return errors.New("could not publish pending report")
		}
		// After publication never return this delta to the tracker under a different id.
		if d.Sync() != nil {
			return pendingReport{}
		}
		names = append(names, name)
	}
	// Send fresh status separately so replay never replaces newer authorization state.
	statusErr := c.postJSON("/api/server/report", payload)
	for i, name := range names {
		if i >= 16 {
			return pendingReport{}
		}
		info, err := root.Lstat(name)
		if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 480*1024 || info.Sys().(*syscall.Stat_t).Nlink != 1 {
			return pendingReport{}
		}
		bytes, err := root.ReadFile(name)
		var r durableReport
		if err != nil || json.Unmarshal(bytes, &r) != nil || r.Event == "" || !strings.HasSuffix(name, "-"+r.Event+".packet") || len(r.Traffic) == 0 {
			return pendingReport{}
		}
		var confirmed bool
		for retry := 0; retry < 3; retry++ {
			if retry > 0 {
				time.Sleep(time.Duration(1<<(retry-1)) * time.Second)
			}
			if c.submitSaved(r) {
				confirmed = true
				break
			}
		}
		if !confirmed || root.Remove(name) != nil || d.Sync() != nil {
			return pendingReport{}
		}
	}
	if hasUsage && statusErr != nil {
		return pendingReport{}
	}
	return statusErr
}
