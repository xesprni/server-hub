// A one-way companion to the full Agent. This binary has no task client.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"runtime"
	"strings"
	"time"
)

type config struct {
	Hub        string
	Monitor    string
	Interfaces []string
	Disk       string
}
type identity struct {
	Host    string
	Monitor string
}
type observation struct {
	CPU    float64
	Rx, Tx uint64
	Detail map[string]any
	At     time.Time
}
type reply struct{ Interval int }

func endpoint(raw string) bool {
	u, e := url.Parse(raw)
	return e == nil && u.Hostname() != "" && u.User == nil && u.Path == "" && u.Fragment == "" && u.RawQuery == "" && !u.ForceQuery &&
		(u.Scheme == "https" || u.Scheme == "http" && (u.Hostname() == "127.0.0.1" || u.Hostname() == "[::1]"))
}
func post(endpoint, key string, payload, target any) error {
	data, e := json.Marshal(payload)
	if e != nil {
		return e
	}
	req, e := http.NewRequest("POST", endpoint, bytes.NewReader(data))
	if e != nil {
		return e
	}
	req.Header.Set("Authorization", "Bearer "+key)
	req.Header.Set("Content-Type", "application/json")
	client := http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	resp, e := client.Do(req)
	if e != nil {
		return errors.New("connection failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(target)
}
func read(path string, v any) error {
	b, e := os.ReadFile(path)
	if e != nil {
		return e
	}
	return json.Unmarshal(b, v)
}
func register(c config, dir string) error {
	file := dir + "/identity.json"
	if _, e := os.Lstat(file); !os.IsNotExist(e) {
		return errors.New("identity exists or directory unavailable")
	}
	b, e := os.ReadFile(dir + "/enrollment")
	if e != nil {
		return e
	}
	var id identity
	if e = post(c.Hub+"/agent/register", strings.TrimSpace(string(b)), map[string]any{
		"protocol": 1, "version": "reader-1", "os": runtime.GOOS, "arch": runtime.GOARCH, "caps": []string{"monitor"},
	}, &id); e != nil {
		return e
	}
	if id.Host == "" || len(id.Monitor) < 32 {
		return errors.New("incomplete registration")
	}
	f, e := os.OpenFile(file, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	if e = json.NewEncoder(f).Encode(id); e != nil {
		return e
	}
	return f.Sync()
}
func delta(a, b uint64) uint64 {
	if b < a {
		return 0
	}
	return b - a
}
func report(id identity, prev, cur observation, sequence int64) map[string]any {
	elapsed := cur.At.Sub(prev.At).Seconds()
	rx, tx := delta(prev.Rx, cur.Rx), delta(prev.Tx, cur.Tx)
	if elapsed > 0 {
		cur.Detail["rx"] = float64(rx) / elapsed
		cur.Detail["tx"] = float64(tx) / elapsed
	}
	sample := map[string]any{"source": "host", "value": cur.CPU, "bytes": rx + tx, "detail": cur.Detail}
	return map[string]any{"host": id.Host, "at": cur.At.Unix(), "seq": sequence, "samples": []any{sample}}
}
func run(dir, action string) error {
	var c config
	if read(dir+"/reader.json", &c) != nil || !endpoint(c.Monitor) || !endpoint(c.Hub) || len(c.Interfaces) == 0 {
		return errors.New("check origins and interface allowlist in reader.json")
	}
	if action == "register" {
		return register(c, dir)
	}
	if action != "once" && action != "run" {
		return errors.New("expected register, once or run")
	}
	var id identity
	if read(dir+"/identity.json", &id) != nil || id.Host == "" || len(id.Monitor) < 32 {
		return errors.New("identity unavailable")
	}
	prev, e := collect(c)
	if e != nil {
		return e
	}
	time.Sleep(time.Second)
	var seq int64
	for {
		cur, e := collect(c)
		interval := 60
		if e == nil {
			seq = max(seq+1, cur.At.UnixMilli())
			var response reply
			e = post(c.Monitor+"/sample", id.Monitor, report(id, prev, cur, seq), &response)
			prev = cur // A lost acknowledgement must not double charge the next interval.
			if e == nil && response.Interval > 0 {
				interval = min(3600, max(5, response.Interval))
			}
		}
		if action == "once" {
			return e
		}
		if e != nil {
			fmt.Fprintln(os.Stderr, "collection or delivery unavailable, retrying")
		}
		time.Sleep(time.Duration(interval) * time.Second)
	}
}
func main() {
	if len(os.Args) != 3 {
		fmt.Fprintln(os.Stderr, "usage: hub-reader directory register|once|run")
		os.Exit(2)
	}
	if e := run(os.Args[1], os.Args[2]); e != nil {
		fmt.Fprintln(os.Stderr, "reader:", e)
		os.Exit(1)
	}
}
