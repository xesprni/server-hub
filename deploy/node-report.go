// Overlay for the pinned panel client. Keep live status and durable deltas separate.
package panel

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
)

type deliveryDecision struct {
	reason string
	delay  time.Duration
}

func decideUsage(status int, reply []byte, retry string) deliveryDecision {
	var answer struct {
		Report int64  `json:"report"`
		Code   string `json:"code"`
	}
	parsed := len(reply) <= 4096 && json.Unmarshal(reply, &answer) == nil
	switch {
	case parsed && status == http.StatusOK && answer.Report > 0:
		return deliveryDecision{reason: "confirmed"}
	case parsed && status == 403 && answer.Code == "usage_unbound":
		return deliveryDecision{reason: "unbound"}
	case parsed && status == 409 && answer.Code == "event_conflict":
		return deliveryDecision{reason: "conflict"}
	case parsed && status == 400 && answer.Code == "future_usage":
		return deliveryDecision{reason: "future"}
	case parsed && status == 400 && answer.Code == "invalid_usage":
		return deliveryDecision{reason: "invalid"}
	case status == 429:
		delay := time.Minute
		if d, err := strconv.Atoi(retry); err == nil && d > 0 {
			delay = time.Duration(min(d, 86400)) * time.Second
		} else if until, err := http.ParseTime(retry); err == nil {
			delay = max(time.Second, min(time.Until(until), 24*time.Hour))
		}
		return deliveryDecision{"throttled", delay}
	case status == 401 || status == 403:
		return deliveryDecision{reason: "authorization"}
	case status >= 400 && status < 500 && status != 408:
		return deliveryDecision{reason: "review"}
	}
	return deliveryDecision{reason: "retry"}
}

func (c *Client) submitSaved(r durableReport) deliveryDecision {
	body := map[string]interface{}{"traffic": r.Traffic, "event": r.Event, "at": r.At}
	c.injectAuth(body)
	b, err := json.Marshal(body)
	if err != nil {
		return deliveryDecision{reason: "corrupt"}
	}
	resp, err := c.doRequest("POST", "/api/server/report", b, "")
	if err != nil {
		return deliveryDecision{reason: "retry"}
	}
	defer drainAndClose(resp.Body)
	reply, err := io.ReadAll(io.LimitReader(resp.Body, 4097))
	if err != nil {
		return deliveryDecision{reason: "retry"}
	}
	return decideUsage(resp.StatusCode, reply, resp.Header.Get("Retry-After"))
}

func (c *Client) reportQueue(payload map[string]interface{}) (result error) {
	data, _ := payload["traffic"].(map[string][2]int64)
	delete(payload, "traffic")
	j, err := c.openJournal()
	if err != nil {
		return errors.New("usage journal unavailable")
	}
	defer j.root.Close()
	// An error before publication returns new counters to the tracker. An error
	// after publication never does, even when the directory sync itself failed.
	defer func() {
		if result != nil && j.published {
			result = pendingReport{}
		}
		if j.full {
			result = errors.New("usage journal full; retain unpersisted counters")
		}
	}()
	if err = j.locked(func(d *os.File) error { return j.prepare(d, data) }); err != nil {
		return errors.New("usage journal staging failed")
	}
	if j.claim == "" {
		if j.busy {
			return pendingReport{}
		}
		if c.postJSON("/api/server/report", payload) != nil {
			return errors.New("status not acknowledged")
		}
		return nil
	}
	var delay time.Duration
	defer func() {
		if j.release(delay) != nil {
			result = pendingReport{}
		}
	}()
	// No flock or database lock is held while calling the server or sleeping.
	statusErr := c.postJSON("/api/server/report", payload)
	processed := 0
	deferred := false
	for _, name := range j.names {
		if processed >= 16 {
			return pendingReport{}
		}
		r, err := j.read(name)
		if err != nil && !errors.Is(err, errPacket) {
			return pendingReport{}
		}
		if err == nil && r.At > time.Now().Unix()+30 {
			deferred = true
			continue
		}
		processed++
		decision := deliveryDecision{reason: "corrupt"}
		if err == nil {
			for n := 0; n < 3; n++ {
				if n > 0 {
					time.Sleep(time.Second << (n - 1))
				}
				decision = c.submitSaved(r)
				if decision.reason != "retry" {
					break
				}
			}
		}
		switch decision.reason {
		case "future":
			deferred = true
		case "confirmed", "unbound", "conflict", "invalid", "corrupt":
			if j.finish(name, decision.reason) != nil {
				return pendingReport{}
			}
		default:
			delay = decision.delay
			log.Printf("usage pending reason=%s", decision.reason)
			return pendingReport{}
		}
	}
	if deferred {
		log.Print("usage pending reason=future")
		return pendingReport{}
	}
	if statusErr != nil {
		return errors.New("status not acknowledged")
	}
	return nil
}
