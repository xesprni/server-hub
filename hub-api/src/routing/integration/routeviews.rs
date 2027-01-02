//! The credential never enters an Origin or a general-purpose HTTP client.
use super::*;
use reqwest::{
    Method, Request, Url,
    header::{HeaderMap, HeaderValue},
};

pub(in crate::routing) struct Observation {
    request: Request,
}
pub(in crate::routing) enum Reply {
    Body(Vec<u8>),
    Limited(i64),
}

fn status(code: u16, headers: &HeaderMap) -> Result<Option<i64>> {
    // Retry-After in whole seconds starts when the response is received.
    if let Some(at) = rate::reset(code, headers, now() + 1) {
        return Ok(Some(at));
    }
    ensure(
        !matches!(code, 401 | 403),
        Error(Failure::Forbidden, "upstream_forbidden"),
    )?;
    ensure(code == 200, DOWN)?;
    Ok(None)
}
impl Observation {
    pub(in crate::routing) fn new(origin: &Origin) -> Result<Self> {
        allowed(origin)?;
        let key = match std::env::var("ROUTEVIEWS_API_KEY") {
            Ok(value) => value,
            Err(std::env::VarError::NotPresent) => String::new(),
            Err(_) => return Err(DENY),
        };
        Self::build(origin, &key)
    }
    fn build(origin: &Origin, key: &str) -> Result<Self> {
        ensure(
            origin.observed() && Origin::parse(&json!(origin))? == *origin,
            BAD,
        )?;
        let prefix = if key.is_empty() { "guest/" } else { "" };
        let url = Url::parse(&format!("https://{RV}/{prefix}{}", origin.path)).map_err(|_| BAD)?;
        let mut request = Request::new(Method::GET, url);
        if !key.is_empty() {
            ensure(
                key.len() <= 512 && key.bytes().all(|c| c.is_ascii_graphic()),
                DENY,
            )?;
            let mut header = HeaderValue::from_str(key).map_err(|_| DENY)?;
            header.set_sensitive(true);
            request.headers_mut().insert("api-key", header);
        }
        Ok(Self { request })
    }
    pub(in crate::routing) fn spacing(&self) -> i64 {
        if self.request.headers().contains_key("api-key") {
            110
        } else {
            1100
        }
    }
    pub(in crate::routing) async fn send(self) -> Result<Reply> {
        let path = self.request.url().path().trim_start_matches('/');
        #[cfg(all(feature = "lab", debug_assertions))]
        if let Some(dir) = std::env::var_os("ROUTING_LAB_OBSERVATIONS") {
            return self.fixture(dir).await;
        }
        let client = client(RV, path).await?;
        let key = self.request.headers().get("api-key").cloned();
        let response = client.execute(self.request).await.map_err(|_| DOWN)?;
        if let Some(at) = status(response.status().as_u16(), response.headers())? {
            return Ok(Reply::Limited(at));
        }
        let bytes = read(response, 3 << 20).await?;
        if let Some(k) = key {
            ensure(
                !bytes.windows(k.as_bytes().len()).any(|w| w == k.as_bytes()),
                DOWN,
            )?;
        }
        Ok(Reply::Body(bytes))
    }
    // Only a disposable debug lab can select this no-socket transport.
    #[cfg(all(feature = "lab", debug_assertions))]
    async fn fixture(&self, dir: std::ffi::OsString) -> Result<Reply> {
        let path = self.request.url().path();
        let id = path.rsplit('/').next().ok_or(BAD)?;
        let file = std::path::PathBuf::from(dir).join(id);
        let cell: V =
            serde_json::from_slice(&std::fs::read(file).map_err(|_| DOWN)?).map_err(|_| BAD)?;
        if std::env::var("ROUTING_TRACE").as_deref() == Ok("1") {
            let ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|_| DOWN)?
                .as_millis();
            eprintln!(
                "routing fixture {ts} {path} {}",
                self.request.headers().contains_key("api-key")
            );
        }
        let mut h = HeaderMap::new();
        if let Some(retry) = cell["retry"].as_u64() {
            h.insert("retry-after", retry.into());
        }
        tokio::time::sleep(Duration::from_millis(
            cell["delay"].as_u64().unwrap_or(0).min(25000),
        ))
        .await;
        if let Some(at) = status(cell["status"].as_u64().unwrap_or(200) as u16, &h)? {
            return Ok(Reply::Limited(at));
        }
        Ok(Reply::Body(cell["body"].to_string().into_bytes()))
    }
}

pub(in crate::routing) async fn convert(
    o: Origin,
    active: String,
    bytes: Vec<u8>,
) -> Result<Option<Snapshot>> {
    let body = String::from_utf8(bytes).map_err(|_| BAD)?;
    let digest = hash(&body);
    if active == o.version(&digest) {
        return Ok(None);
    }
    tokio::task::spawn_blocking(move || {
        let input = std::collections::BTreeMap::from([(o.path.clone(), body)]);
        let mut snapshot =
            super::super::domain::validate(&o, digest, String::new(), "CC-BY-4.0".into(), input)?;
        snapshot.summary["verifiedFiles"] = json!(1);
        snapshot.summary["revisionType"] = json!("sha256");
        Ok(Some(snapshot))
    })
    .await
    .map_err(|_| DOWN)?
}

#[test]
fn credentials_are_sensitive_and_origin_bound() {
    let mut o=Origin::parse(&json!({"repo":"api.routeviews.org/guest","path":"asn/62041","reference":"live","adapter":"routeviews"})).unwrap();
    let guest = Observation::build(&o, "").unwrap();
    assert_eq!(
        guest.request.url().as_str(),
        "https://api.routeviews.org/guest/asn/62041"
    );
    assert_eq!(guest.spacing(), 1100);
    assert!(guest.request.headers().is_empty());
    let test = "synthetic.UnitTestOnly";
    let a = Observation::build(&o, test).unwrap();
    assert_eq!(a.spacing(), 110);
    assert!(a.request.headers()["api-key"].is_sensitive());
    assert!(a.request.headers()["api-key"] == test);
    assert_eq!(
        a.request.url().as_str(),
        "https://api.routeviews.org/asn/62041"
    );
    assert!(!format!("{:?}", a.request).contains(test));
    for code in [302, 307, 401, 403] {
        assert!(status(code, &HeaderMap::new()).is_err());
    }
    assert!(Observation::build(&o, "bad\nheader").is_err());
    o.path = "asn/1?next=x".into();
    assert!(Observation::build(&o, test).is_err());
    o.path = "asn/1".into();
    o.repo = "other/project".into();
    assert!(Observation::build(&o, test).is_err());
}
