//go:build windows || fixture

package main

import (
	"encoding/json"
	"errors"
	"strings"
	"time"
)

func windowsData(data []byte, c config) (observation, error) {
	var row struct {
		CPU                             *float64
		Uptime, Memory, Free, Processes uint64
		Net                             []struct {
			Name                     string
			ReceivedBytes, SentBytes uint64
		}
		Volumes []struct {
			DeviceID        string
			Size, FreeSpace uint64
		}
	}
	var o observation
	if json.Unmarshal(data, &row) != nil || row.CPU == nil || *row.CPU < 0 || *row.CPU > 100 || row.Memory == 0 || row.Free > row.Memory {
		return o, errors.New("invalid Windows sample")
	}
	o.At = time.Now()
	o.CPU = *row.CPU
	o.Detail = map[string]any{"uptime": row.Uptime, "memory": row.Memory, "ram": row.Memory - row.Free, "system": map[string]uint64{"processes": row.Processes}}
	allowed := map[string]bool{}
	for _, key := range c.Interfaces {
		allowed[strings.ToLower(key)] = true
	}
	for _, iface := range row.Net {
		name := strings.ToLower(iface.Name)
		if allowed[name] {
			o.Rx += iface.ReceivedBytes
			o.Tx += iface.SentBytes
			delete(allowed, name)
		}
	}
	if len(allowed) > 0 {
		return o, errors.New("interface unavailable")
	}
	disk := c.Disk
	if disk == "" {
		disk = "C:"
	}
	for _, v := range row.Volumes {
		if strings.EqualFold(v.DeviceID, disk) && v.Size > 0 {
			o.Detail["disk"] = []map[string]uint64{{"size": v.Size, "free": v.FreeSpace}}
		}
	}
	return o, nil
}
