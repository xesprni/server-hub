package main

import (
	"errors"
	"os"
	"strconv"
	"strings"
	"syscall"
	"time"
)

func fields(file string) []string {
	b, _ := os.ReadFile(file)
	return strings.Fields(string(b))
}
func cpu(line []string) (total, idle uint64, err error) {
	if len(line) < 5 || line[0] != "cpu" {
		return 0, 0, errors.New("missing CPU counters")
	}
	for i, part := range line[1:min(9, len(line))] {
		x, e := strconv.ParseUint(part, 10, 64)
		if e != nil {
			return 0, 0, e
		}
		total += x
		if i == 3 || i == 4 {
			idle += x
		}
	}
	return
}
func readCPU() (uint64, uint64, error) {
	b, _ := os.ReadFile("/proc/stat")
	return cpu(strings.Fields(strings.SplitN(string(b), "\n", 2)[0]))
}
func memory(data string, d map[string]any) {
	m := map[string]uint64{}
	for _, line := range strings.Split(data, "\n") {
		f := strings.Fields(line)
		if len(f) != 3 || f[2] != "kB" {
			continue
		}
		n, e := strconv.ParseUint(f[1], 10, 64)
		if e == nil {
			m[f[0]] = n * 1024
		}
	}
	if available, ok := m["MemAvailable:"]; ok && m["MemTotal:"] > 0 && available <= m["MemTotal:"] {
		d["memory"] = m["MemTotal:"]
		d["ram"] = m["MemTotal:"] - available
	}
	if free, ok := m["SwapFree:"]; ok && free <= m["SwapTotal:"] {
		d["swapTotal"] = m["SwapTotal:"]
		d["swap"] = m["SwapTotal:"] - free
	}
}
func network(data string, allowed []string) (rx, tx uint64, err error) {
	set := map[string]bool{}
	for _, id := range allowed {
		set[id] = true
	}
	for _, line := range strings.Split(data, "\n") {
		key, values, found := strings.Cut(line, ":")
		name := strings.TrimSpace(key)
		if !found || !set[name] {
			continue
		}
		f := strings.Fields(values)
		if len(f) < 9 {
			continue
		}
		a, e := strconv.ParseUint(f[0], 10, 64)
		if e != nil {
			continue
		}
		b, e := strconv.ParseUint(f[8], 10, 64)
		if e != nil {
			continue
		}
		rx += a
		tx += b
		delete(set, name)
	}
	if len(set) > 0 {
		err = errors.New("interface unavailable")
	}
	return
}
func collect(c config) (observation, error) {
	var o observation
	t, i, e := readCPU()
	if e != nil {
		return o, e
	}
	time.Sleep(350 * time.Millisecond)
	total, idle, e := readCPU()
	if e != nil || total <= t || idle < i || idle-i > total-t {
		return o, errors.New("CPU counters unavailable")
	}
	o.CPU = 100 * (1 - float64(idle-i)/float64(total-t))
	b, e := os.ReadFile("/proc/net/dev")
	if e != nil {
		return o, e
	}
	o.Rx, o.Tx, e = network(string(b), c.Interfaces)
	if e != nil {
		return o, e
	}
	o.At = time.Now()
	d := map[string]any{}
	for path, key := range map[string]string{"/proc/uptime": "uptime", "/proc/loadavg": "load"} {
		if f := fields(path); len(f) > 0 {
			if n, e := strconv.ParseFloat(f[0], 64); e == nil {
				d[key] = n
			}
		}
	}
	b, _ = os.ReadFile("/proc/meminfo")
	memory(string(b), d)
	disk := c.Disk
	if disk == "" {
		disk = "/"
	}
	var stat syscall.Statfs_t
	if syscall.Statfs(disk, &stat) == nil {
		if volume := capacity(stat); volume != nil {
			d["disk"] = []map[string]uint64{volume}
		}
	}
	o.Detail = d
	return o, nil
}

// Statfs counters are measured in fragments on filesystems that expose them.
func capacity(s syscall.Statfs_t) map[string]uint64 {
	unit := int64(s.Frsize)
	if unit <= 0 {
		unit = int64(s.Bsize)
	}
	blocks, available := uint64(s.Blocks), uint64(s.Bavail)
	if unit <= 0 || blocks == 0 || available > blocks || blocks > ^uint64(0)/uint64(unit) {
		return nil
	}
	return map[string]uint64{"size": blocks * uint64(unit), "free": available * uint64(unit)}
}
