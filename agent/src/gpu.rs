//! Optional sensors. Report only vetted numeric fields, never vendor tool stdout.
use super::*;
fn number(s: &str) -> Option<f64> {
    s.trim()
        .parse::<f64>()
        .ok()
        .filter(|n| n.is_finite() && *n >= 0.)
}
fn apple(data: &str, name: &str) -> Option<f64> {
    let field = format!("\"{name}\"");
    let value = data
        .split_once(&field)?
        .1
        .trim_start()
        .strip_prefix('=')?
        .trim_start();
    number(
        value
            .split(|c: char| !c.is_ascii_digit() && c != '.')
            .next()?,
    )
}
fn linux(root: &Path) -> Option<V> {
    for n in 0..16 {
        let card = root.join(format!("card{n}/device"));
        let read = |path: &str| {
            fs::read_to_string(card.join(path))
                .ok()
                .and_then(|s| number(&s))
        };
        if let Some(busy) = read("gpu_busy_percent").filter(|n| *n <= 100.) {
            let temp = (0..16)
                .find_map(|i| read(&format!("hwmon/hwmon{i}/temp1_input")))
                .map(|v| v / 1000.);
            return Some(
                json!({"gpu":busy,"vram_bytes":read("mem_info_vram_used"),"gpu_temperature":temp,"gpu_status":"DRM"}),
            );
        }
    }
    None
}
fn nvidia(data: &str) -> Option<V> {
    data.lines().take(16).find_map(|line|{
        let mut parts=line.split(',');
        let busy=parts.next().and_then(number).filter(|n| *n<=100.)?;
        let bytes=parts.next().and_then(number).map(|n|n*1048576.).filter(|n|n.is_finite());
        let temperature=parts.next().and_then(number);
        Some(json!({"gpu":busy,"gpu_status":"NVIDIA","vram_bytes":bytes,"gpu_temperature":temperature}))
    })
}
pub async fn collect() -> V {
    if cfg!(target_os = "macos") {
        if let Ok(text) = service::run(
            "ioreg",
            &[
                "-r",
                "-c",
                "IOAccelerator",
                "-d",
                "1",
                "-k",
                "PerformanceStatistics",
            ],
            3,
        )
        .await
            && let Some(busy) = apple(&text, "Device Utilization %").filter(|n| *n <= 100.)
        {
            return json!({"gpu":busy,"gpu_status":"IOAccelerator","gpu_shared_bytes":apple(&text,"In use system memory")});
        }
    } else {
        if let Ok(data) = service::run(
            "nvidia-smi",
            &[
                "--query-gpu=utilization.gpu,memory.used,temperature.gpu",
                "--format=csv,noheader,nounits",
            ],
            3,
        )
        .await
            && let Some(value) = nvidia(&data)
        {
            return value;
        }
        if let Ok(Some(v)) =
            tokio::task::spawn_blocking(|| linux(Path::new("/sys/class/drm"))).await
        {
            return v;
        }
    }
    json!({"gpu":null,"gpu_status":"sensor unavailable or permission denied"})
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn vendor_samples() {
        let root = env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let device = root.join("card2/device");
        fs::create_dir_all(device.join("hwmon/hwmon4")).unwrap();
        fs::write(device.join("gpu_busy_percent"), "101").unwrap();
        assert_eq!(linux(&root), None);
        fs::write(device.join("gpu_busy_percent"), "36").unwrap();
        fs::write(device.join("mem_info_vram_used"), "65536").unwrap();
        fs::write(device.join("hwmon/hwmon4/temp1_input"), "41000").unwrap();
        let card = linux(&root).unwrap();
        assert_eq!(card["gpu"], 36.);
        assert_eq!(card["gpu_temperature"], 41.);
        assert_eq!(card["vram_bytes"], 65536.);
        let other = nvidia("N/A,1,5\n77,2,57").unwrap();
        assert_eq!(other["vram_bytes"], 2097152.);
        assert_eq!(other["gpu_temperature"], 57.);
        assert_eq!(nvidia("101,N/A,N/A"), None);
        assert_eq!(
            apple(r#""In use system memory"=1234"#, "In use system memory"),
            Some(1234.)
        );
    }
    #[test]
    fn parse_optional() {
        assert_eq!(
            apple(
                r#"{"Device Utilization %"=42,"extra"=3}"#,
                "Device Utilization %"
            ),
            Some(42.)
        );
        assert_eq!(number("N/A"), None);
        assert_eq!(number("nan"), None)
    }
}
