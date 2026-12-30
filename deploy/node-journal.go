// Private, bounded accounting journal. No credentials, network operations or timers.
package panel

import (
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"syscall"
	"time"
)

const packetLimit = 480 * 1024

var errPacket = errors.New("invalid accounting packet")

type durableReport struct {
	Event   string              `json:"event"`
	At      int64               `json:"at"`
	Traffic map[string][2]int64 `json:"traffic"`
}
type pendingReport struct{}

func (pendingReport) Error() string      { return "durable usage pending confirmation" }
func (pendingReport) HubPersisted() bool { return true }

type journal struct {
	root                  *os.Root
	prefix, claim         string
	names                 []string
	published, busy, full bool
}

func (c *Client) openJournal() (*journal, error) {
	dir := os.Getenv("HUB_REPORT_DIR")
	if dir == "" {
		home, err := os.UserConfigDir()
		if err != nil {
			return nil, err
		}
		dir = filepath.Join(home, "server-hub", "reports")
	}
	if !filepath.IsAbs(dir) || filepath.Clean(dir) != dir || os.MkdirAll(dir, 0700) != nil {
		return nil, errPacket
	}
	info, err := os.Lstat(dir)
	if err != nil || !info.IsDir() || info.Mode().Perm()&0077 != 0 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return nil, errPacket
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	prefix := fmt.Sprintf("%x-", sha256.Sum256([]byte(fmt.Sprintf("%s/%d/%d", c.baseURL, c.machineID, c.nodeID))))
	return &journal{root: root, prefix: prefix}, nil
}
func (j *journal) locked(fn func(*os.File) error) error {
	d, err := j.root.Open(".")
	if err != nil {
		return err
	}
	defer d.Close()
	if err = syscall.Flock(int(d.Fd()), syscall.LOCK_EX); err != nil {
		return err
	}
	defer syscall.Flock(int(d.Fd()), syscall.LOCK_UN)
	return fn(d)
}
func (j *journal) read(name string) (durableReport, error) {
	var r durableReport
	info, err := j.root.Lstat(name)
	if err != nil {
		return r, err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > packetLimit || info.Sys().(*syscall.Stat_t).Nlink != 1 || info.Sys().(*syscall.Stat_t).Uid != uint32(os.Geteuid()) {
		return r, errPacket
	}
	b, err := j.root.ReadFile(name)
	if err != nil {
		return r, err
	}
	if json.Unmarshal(b, &r) != nil || len(r.Event) != 26 || r.At < 0 || !strings.HasSuffix(strings.TrimSuffix(name, ".tmp"), "-"+r.Event+".packet") || len(r.Traffic) == 0 {
		return r, errPacket
	}
	canonical, err := json.Marshal(r)
	if err != nil || !bytes.Equal(canonical, b) {
		return r, errPacket
	}
	return r, nil
}

func (j *journal) isolate(name, reason string) error {
	// Never replace evidence, even after an operator retries a rejected event.
	target := name + "." + reason
	if _, err := j.root.Lstat(target); err == nil {
		target = name + "." + rand.Text() + "." + reason
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := j.root.Rename(name, target); err != nil {
		return err
	}
	log.Printf("usage held for reconciliation reason=%s reference=%x", reason, sha256.Sum256([]byte(target)))
	return nil
}

func (j *journal) prepare(d *os.File, data map[string][2]int64) error {
	entries, err := d.ReadDir(4097)
	if err != nil && err != io.EOF {
		return err
	}
	if len(entries) > 4096 {
		return errors.New("unsafe journal size")
	}
	size, own := len(entries), 0
	leasePrefix := j.prefix + "lease-"
	for _, e := range entries {
		name := e.Name()
		if !strings.HasPrefix(name, j.prefix) {
			continue
		}
		if strings.HasPrefix(name, leasePrefix) {
			info, err := j.root.Lstat(name)
			if err != nil {
				return err
			}
			if time.Since(info.ModTime()) < 45*time.Second {
				j.busy = true
				continue
			}
			if err = j.root.Remove(name); err != nil {
				return err
			}
			size--
			continue
		}
		own++
		if strings.HasSuffix(name, ".packet.tmp") {
			// A live writer holds the same short lock. Thus a complete orphan can be republished.
			_, er := j.read(name)
			dest := strings.TrimSuffix(name, ".tmp")
			_, exists := j.root.Lstat(dest)
			if er != nil && !errors.Is(er, errPacket) {
				return er
			}
			if er != nil || !errors.Is(exists, os.ErrNotExist) {
				if err = j.isolate(name, "partial"); err != nil {
					return err
				}
				continue
			}
			if err = j.root.Rename(name, dest); err != nil {
				return err
			}
			name = dest
		}
		if strings.HasSuffix(name, ".packet") {
			j.names = append(j.names, name)
		}
	}
	if len(data) > 0 {
		j.full = own >= 512 || size >= 4095
		if !j.full {
			event := rand.Text()
			b, err := json.Marshal(durableReport{event, time.Now().Unix(), data})
			if err != nil || len(b) > packetLimit {
				return errPacket
			}
			name := fmt.Sprintf("%s%020d-%s.packet", j.prefix, time.Now().UnixNano(), event)
			if err = j.publish(name, b); err != nil {
				return err
			}
			j.published = true
			j.names = append(j.names, name)
			size++
		}
	}
	if !j.busy && len(j.names) > 0 {
		if size >= 4096 {
			return errors.New("journal requires reconciliation")
		}
		sort.Strings(j.names)
		j.claim = leasePrefix + rand.Text()
		f, err := j.root.OpenFile(j.claim, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return err
		}
		if err = f.Close(); err != nil {
			return err
		}
	}
	return d.Sync()
}
func (j *journal) publish(name string, b []byte) error {
	tmp := name + ".tmp"
	f, err := j.root.OpenFile(tmp, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	defer j.root.Remove(tmp)
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil || closeErr != nil {
		return errors.New("report staging failed")
	}
	return j.root.Rename(tmp, name)
}
func (j *journal) finish(name, reason string) error {
	return j.locked(func(d *os.File) error {
		now := time.Now()
		// Only the original owner can finalize. An expired owner cannot delete a successor's work.
		if err := j.root.Chtimes(j.claim, now, now); err != nil {
			return err
		}
		if reason == "confirmed" {
			if err := j.root.Remove(name); err != nil {
				return err
			}
		} else if err := j.isolate(name, reason); err != nil {
			return err
		}
		return d.Sync()
	})
}
func (j *journal) release(delay time.Duration) error {
	return j.locked(func(d *os.File) error {
		if delay > 0 {
			t := time.Now().Add(delay - 45*time.Second)
			if err := j.root.Chtimes(j.claim, t, t); err != nil {
				return err
			}
		} else if err := j.root.Remove(j.claim); err != nil {
			return err
		}
		return d.Sync()
	})
}
