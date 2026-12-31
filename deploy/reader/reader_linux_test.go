//go:build linux && fixture

package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"syscall"
	"testing"
)

func TestCounters(t *testing.T) {
	d := map[string]any{}
	memory("MemTotal: 123 kB\nMemAvailable: 23 kB\nSwapTotal: 14 kB\nSwapFree: 10 kB", d)
	if d["ram"] != uint64(102400) || d["swap"] != uint64(4096) {
		t.Fatal("KiB")
	}
	rx, tx, e := network("lo: 123 1 1 1 1 1 1 1 345\nbr-lan: 200 1 1 1 1 1 1 1 999", []string{"br-lan"})
	if e != nil || rx != 200 || tx != 999 || delta(42, 1) != 0 {
		t.Fatal("interface/reset")
	}
	if _, _, e := network("", []string{"wan"}); e == nil {
		t.Fatal("missing interface")
	}
	o, e := windowsData([]byte(`{"CPU":32,"Memory":8192,"Free":4096,"Uptime":250,"Processes":20,"Net":[{"Name":"Ethernet","ReceivedBytes":12,"SentBytes":11}],"Volumes":[{"DeviceID":"C:","Size":500,"FreeSpace":120}]}`), config{Interfaces: []string{"ethernet"}})
	if e != nil || o.Rx != 12 || o.Tx != 11 || o.Detail["ram"] != uint64(4096) || o.Detail["disk"] == nil {
		t.Fatal("CIM projection")
	}
	for _, url := range []string{"http://example.invalid", "https://user@invalid", "https://example.invalid/command"} {
		if endpoint(url) {
			t.Fatal("unsafe origin")
		}
	}
}
func TestLoopback(t *testing.T) {
	dir := t.TempDir()
	monitor := strings.Repeat("x", 40)
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("request")
		}
		switch r.URL.Path {
		case "/agent/register":
			if fmt.Sprint(body["caps"]) != "[monitor]" {
				t.Error("caps")
			}
			json.NewEncoder(w).Encode(map[string]string{"monitor": monitor, "host": "lab", "secret": "not-for-storage"})
		case "/sample":
			if r.Header.Get("Authorization") != "Bearer "+monitor || body["host"] != "lab" {
				t.Error("identity")
			}
			s := body["samples"].([]any)[0].(map[string]any)
			d := s["detail"].(map[string]any)
			if s["source"] != "host" || d["memory"] == nil || d["rx"] == nil || d["uptime"] == nil || d["disk"] == nil {
				t.Error("metrics")
			}
			fmt.Fprint(w, `{"interval":60,"targets":["ignored"]}`)
		default:
			t.Error("unexpected endpoint")
		}
	}))
	defer ts.Close()
	v, _ := json.Marshal(config{Hub: ts.URL, Monitor: ts.URL, Interfaces: []string{"lo"}})
	os.WriteFile(dir+"/reader.json", v, 0600)
	os.WriteFile(dir+"/enrollment", []byte("lab"), 0600)
	for _, action := range []string{"register", "once"} {
		if err := run(dir, action); err != nil {
			t.Fatal(err)
		}
	}
	b, _ := os.ReadFile(dir + "/identity.json")
	if strings.Contains(string(b), "not-for-storage") {
		t.Fatal("control identity persisted")
	}
}

func TestEndpointLoopback(t *testing.T) {
	for _, endpointURL := range []string{"http://[::1]:8080", "http://[::1]", "http://127.0.0.1:8080"} {
		if !endpoint(endpointURL) {
			t.Error("expected loopback origin")
		}
	}
	for _, endpointURL := range []string{"http://[::]", "http://[::1%25zone]", "http://[::1]/path", "http://[::1]?q=1", "http://localhost"} {
		if endpoint(endpointURL) {
			t.Error("unexpected origin")
		}
	}
}
func TestVolumeUnits(t *testing.T) {
	s := syscall.Statfs_t{Frsize: 1024, Bsize: 4096, Blocks: 10, Bavail: 3}
	if capacity(s)["size"] != 10240 || capacity(s)["free"] != 3072 {
		t.Fatal("fragment unit")
	}
	s.Frsize = 0
	if capacity(s)["size"] != 40960 {
		t.Fatal("block fallback")
	}
	s.Bsize = 0
	if capacity(s) != nil {
		t.Fatal("invalid unit")
	}
}
