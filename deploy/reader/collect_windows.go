package main

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// Fixed, local queries only. No user values are inserted into the script.
const inventory = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$sys=Get-CimInstance Win32_OperatingSystem
$cpu=Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'"
if ($null -eq $cpu.PercentProcessorTime) {throw 'CPU unavailable'}
$net=@(Get-NetAdapterStatistics | Select-Object Name,ReceivedBytes,SentBytes)
$volumes=@(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | Select-Object DeviceID,Size,FreeSpace)
@{CPU=$cpu.PercentProcessorTime;Uptime=[int64]((Get-Date)-$sys.LastBootUpTime).TotalSeconds;Memory=$sys.TotalVisibleMemorySize*1024;Free=$sys.FreePhysicalMemory*1024;Processes=$sys.NumberOfProcesses;Net=$net;Volumes=$volumes}|ConvertTo-Json -Depth 4 -Compress
`

func collect(c config) (observation, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	path := filepath.Join(os.Getenv("SystemRoot"), "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	if !filepath.IsAbs(path) {
		return observation{}, errors.New("system directory unavailable")
	}
	data, e := exec.CommandContext(ctx, path, "-NoProfile", "-NonInteractive", "-Command", inventory).Output()
	if e != nil {
		return observation{}, errors.New("local Windows counters unavailable")
	}
	return windowsData(data, c)
}
