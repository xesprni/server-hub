// Compiled as an overlay in the pinned, unmodified upstream package. Synthetic loopback only.
package panel

import (
	"net/http"
	"net/url"
	"os"
	"strconv"
	"testing"
	"time"
)

func TestDurableAccounting(t *testing.T) {
	endpoint, _ := url.Parse(os.Getenv("LOCAL_RECEIVER"))
	if endpoint == nil || endpoint.Hostname() != "127.0.0.1" || endpoint.Scheme != "http" {
		t.Fatal("loopback required")
	}
	id, _ := strconv.Atoi(os.Getenv("LOCAL_NODE"))
	uid, _ := strconv.Atoi(os.Getenv("LOCAL_USER"))
	client := &Client{nodeID: id, token: os.Getenv("LOCAL_SECRET"), baseURL: endpoint.String(), httpClient: &http.Client{Timeout: 3 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	var delta map[int][2]int64
	phase := os.Getenv("LOCAL_PHASE")
	if phase != "resume" {
		delta = map[int][2]int64{uid: {111, 222}}
	}
	err := client.Report(delta, nil, nil, 0, [2]uint64{}, [2]uint64{}, [2]uint64{}, nil)
	if phase == "full" {
		if err == nil {
			t.Fatal("queue must return backpressure")
		}
		if out, ok := err.(interface{ HubPersisted() bool }); ok && out.HubPersisted() {
			t.Fatal("tracker must retain the new delta")
		}
		return
	}
	if phase == "resume" || phase == "confirmed" {
		if err != nil {
			t.Fatalf("pending flush: %v", err)
		}
		return
	}
	if out, ok := err.(interface{ HubPersisted() bool }); !ok || !out.HubPersisted() {
		t.Fatal("failed acknowledgment must leave a durable delta outside the tracker")
	}
}

func TestUsageProtocol(t *testing.T) {
	for _, c := range []struct {
		status     int
		body, want string
	}{
		{200, `{"report":1}`, "confirmed"}, {200, `{"report":0}`, "retry"}, {200, `{"report":1}garbage`, "retry"},
		{401, "", "authorization"}, {403, "", "authorization"}, {403, `{"code":"usage_unbound"}`, "unbound"},
		{400, `{"code":"invalid_usage"}`, "invalid"}, {400, `{"code":"future_usage"}`, "future"},
		{409, `{"code":"event_conflict"}`, "conflict"}, {409, "", "review"}, {400, "", "review"},
		{429, "", "throttled"}, {408, "", "retry"}, {503, "", "retry"},
	} {
		if decideUsage(c.status, []byte(c.body), "").reason != c.want {
			t.Errorf("status %d expected %s", c.status, c.want)
		}
	}
	if decideUsage(429, nil, "128").delay != 128*time.Second {
		t.Fatal("Retry-After")
	}
}
