//! Only publish recognized public inputs. Never include an operator label,
//! arbitrary custom path, credential, upload time or request timestamp.
mod materials;
#[cfg(test)]
mod tests;
use super::*;
use domain::provenance::{self, Material};
use domain::{Source, Spec, combine::Segment};
use service::Document;
use shared::routing::registry::KNOWN as SOURCES;
use std::collections::{BTreeMap, BTreeSet};

const V2: &str = include_str!("../../../LICENSES/V2Fly-MIT.txt");
const CUSTOM: &str = include_str!("../../../LICENSES/DomainListCustom-MIT.txt");
const OBSERVATIONS: &str = include_str!("../../../LICENSES/RouteViews.txt");
const RIS: &str = include_str!("../../../LICENSES/RIPE-RIS.txt");
const CN_INPUTS: &str = "China BGP prefixes · RIPE NCC / RIPE RIS (rrc00, rrc12, rrc21) · https://www.ripe.net/ris\nhttps://www.ripe.net/analyse/internet-measurements/routing-information-service-ris/commercial-use/\nRouteViews (route-views6) · AS classification via https://bgp.potaroo.net/cidr/autnums.html";
const GAO: &str = include_str!("../../../LICENSES/Gaoyifan-MIT.txt");
const WINDOWS: &str = include_str!("../../../LICENSES/WindowsSpyBlocker-MIT.txt");
const FELIX: &str = include_str!("../../../LICENSES/DnsmasqChina-WTFPL-2.0.txt");
const ARRANGEMENT: &str = "Server Hub · GPL-3.0-only · https://www.gnu.org/licenses/gpl-3.0.html\nRouting arrangement adapted 2027-01-02 from leon4z, Proxy Routing (39d161de7ca51d135799323d728e30f157c10193). Data terms below apply separately.";
const GPL: &str = "GPL-3.0 · https://www.gnu.org/licenses/gpl-3.0.html";
const GEO: &str =
    "Loyalsoldier GeoIP · CC-BY-SA-4.0 · https://creativecommons.org/licenses/by-sa/4.0/";
const MAXMIND: &str = "This product includes GeoLite2 data created by MaxMind, available from https://www.maxmind.com · https://www.maxmind.com/en/geolite/eula";
const GFW: &str = "GFWList · LGPL-2.1 · https://www.gnu.org/licenses/old-licenses/lgpl-2.1.html";
const BLACK: &str = "blackmatrix7 · https://www.gnu.org/licenses/old-licenses/gpl-2.0.html · check separate source and retention conditions at https://github.com/blackmatrix7/ios_rule_script/blob/0b6897dc17e0c513d25449c935a9694818e32f0c/README.md";
const IANA: &str = "IANA special-purpose address registries · local network selection · https://www.iana.org/help/licensing-terms";

#[derive(Default)]
pub(super) struct Attribution {
    files: BTreeMap<String, BTreeSet<String>>,
    terms: BTreeSet<&'static str>,
}

impl Attribution {
    fn geo(&mut self, physical: &str) {
        self.terms.insert(GPL);
        match provenance::material(physical) {
            Material::Overlaid => self.terms.extend([V2, CUSTOM, BLACK]),
            Material::Black => self.terms.extend([BLACK]),
            Material::V2 => self.terms.extend([V2]),
            Material::Community => self.terms.extend([V2, CUSTOM]),
            Material::Gfw => self.terms.extend([GFW]),
            Material::Global => self.terms.extend([V2, CUSTOM, GFW, FELIX]),
            Material::Tracker => self
                .terms
                .extend([BLACK, "XIU2 TrackersListCollection · mixed sources"]),
            Material::Unlicensed => self.terms.extend(["xishang0128 · NOASSERTION"]),
            Material::Windows | Material::Dns => {
                let file = physical
                    .rsplit('/')
                    .next()
                    .unwrap()
                    .split('.')
                    .next()
                    .unwrap();
                let declaration = match file {
                    "win-spy" => "crazy-max/WindowsSpyBlocker · data/hosts/spy.txt · MIT",
                    "win-update" => "crazy-max/WindowsSpyBlocker · data/hosts/update.txt · MIT",
                    "win-extra" => "crazy-max/WindowsSpyBlocker · data/hosts/extra.txt · MIT",
                    "google-cn" => "felixonmars/dnsmasq-china-list · google.china.conf · WTFPL-2.0",
                    _ => "felixonmars/dnsmasq-china-list · apple.china.conf · WTFPL-2.0",
                };
                self.terms.extend([
                    declaration,
                    if file.starts_with("win-") {
                        WINDOWS
                    } else {
                        FELIX
                    },
                ]);
            }
            Material::Standard => self.terms.extend([GEO]),
            Material::Bgp => self.terms.extend([GEO, GAO]),
            Material::GeoLite => self.terms.extend([GEO, MAXMIND]),
            Material::Proxy | Material::Unknown => {}
        }
    }

    fn add(&mut self, s: &Source, path: &str) {
        let o = &s.origin;
        if o.observed() {
            self.files
                .entry(format!("{} · RouteViews · CC BY 4.0", s.snapshot_date))
                .or_default()
                .insert(format!(
                    "https://{}/{} · SHA-256 {}",
                    shared::routing::registry::OBSERVER,
                    o.path,
                    s.snapshot_commit
                ));
            self.terms.insert(OBSERVATIONS);
            return;
        }
        let Some(row) = SOURCES.iter().find(|r| o.repo.eq_ignore_ascii_case(&r[1])) else {
            return;
        };
        let repo = &row[1];
        let stamp = &s.snapshot_date;
        let revision = if domain::is_sha(&s.snapshot_commit) {
            &s.snapshot_commit
        } else if domain::is_sha(&o.reference) {
            &o.reference
        } else {
            return;
        };
        let physical = if o.single() {
            o.path.clone()
        } else {
            format!("{}/{path}", o.path)
        };
        let reference = format!("https://github.com/{repo}/tree/{revision}");
        let mut paths = BTreeSet::new();
        let license =
            if repo == "v2fly/domain-list-community" && o.path == "data" && o.adapter == "v2fly" {
                if o.compose && path == "local/networks/special-use" {
                    self.terms.insert(IANA);
                    self.files
                        .entry(format!("{stamp} · IANA registry assignments"))
                        .or_default()
                        .insert("local/networks/special-use".into());
                    return;
                }
                if o.compose && path.starts_with("local/") {
                    self.terms.insert(ARRANGEMENT);
                }
                for root in materials::entries(path) {
                    paths.insert(format!("data/{root}"));
                }
                if paths.is_empty() {
                    self.files
                        .entry(format!("{stamp} · Server Hub local conditions"))
                        .or_default();
                    return;
                }
                self.terms.insert(V2);
                "MIT · entry files and their includes"
            } else if repo == provenance::META
                && (physical.starts_with("geo/") || physical.starts_with("geo-lite/"))
            {
                if provenance::material(&physical) == Material::Unknown {
                    return;
                }
                self.geo(&physical);
                let source = provenance::upstream(&physical);
                paths.insert(physical);
                source.unwrap_or("mixed · check file-specific terms")
            } else if let Some(file) = SOURCES.iter().find(|r| r[1] == *repo && r[3] == physical) {
                paths.insert(physical);
                match repo.as_str() {
                    "Loyalsoldier/domain-list-custom" => self.terms.extend([CUSTOM, V2]),
                    "Loyalsoldier/geoip" => {
                        self.terms.extend([GPL, GEO]);
                        if file[5].contains("GeoLite") {
                            self.terms.insert(MAXMIND);
                        }
                        if file[3] == "text/cn.txt" {
                            self.terms.insert(GAO);
                        }
                    }
                    "MetaCubeX/meta-rules-dat" | "XIU2/TrackersListCollection" => {
                        self.terms.extend([GPL])
                    }
                    "gaoyifan/china-operator-ip" => {
                        self.terms.extend([GAO, OBSERVATIONS, RIS, CN_INPUTS])
                    }
                    "crazy-max/WindowsSpyBlocker" => self.terms.extend([WINDOWS]),
                    "felixonmars/dnsmasq-china-list" => self.terms.extend([FELIX]),
                    "gfwlist/gfwlist" => self.terms.extend([GFW]),
                    "blackmatrix7/ios_rule_script" => self.terms.extend([BLACK]),
                    _ => {}
                }
                &file[5]
            } else {
                "other input · verify applicable terms"
            };
        self.files
            .entry(format!("{stamp} · {reference} · {license}"))
            .or_default()
            .extend(paths);
    }

    pub(super) fn attach(self, mut doc: Document) -> Document {
        if self.files.is_empty() {
            return doc;
        }
        let mut header = String::from(
            "# Server Hub · inputs selected, normalized and converted for this client.\n",
        );
        for (info, files) in self.files {
            header += &format!("# Modified by Server Hub on {info} (UTC snapshot)\n");
            for file in files {
                header += &format!("# File: {file}\n");
            }
        }
        for line in self.terms.into_iter().flat_map(str::lines) {
            header.push_str("# ");
            header.push_str(line);
            header.push('\n');
        }
        let offset = if doc.format == "module" {
            doc.body.find("[Rule]").unwrap_or(0)
        } else {
            0
        };
        doc.body.insert_str(offset, &header);
        doc
    }
}

pub(super) fn inputs(sources: &[Source], b: &domain::publication::Provider<'_>) -> Attribution {
    let mut notices = Attribution::default();
    for item in b.parts().filter(|part| !part.inline) {
        if let Some(s) = sources.iter().find(|s| s.id == item.source) {
            notices.add(s, item.physical)
        }
    }
    notices
}

pub(super) fn document(
    doc: Document,
    sources: &[Source],
    spec: &Spec,
    segments: &[Segment],
) -> Document {
    let mut notices = Attribution::default();
    if spec
        .distribution
        .as_ref()
        .is_some_and(|d| d.profile.source == "ServerHub/native")
    {
        notices.terms.insert(ARRANGEMENT);
    }
    if spec.distribution.is_some()
        && let Ok(bindings) = domain::publication::providers(spec, sources)
    {
        for provider in bindings {
            for item in provider.parts() {
                if let Some(s) = sources.iter().find(|s| s.id == item.source) {
                    notices.add(s, item.physical)
                }
            }
        }
        return notices.attach(doc);
    }
    for g in segments {
        if let Some(s) = sources.iter().find(|s| s.id == g.source) {
            let path = if spec
                .distribution
                .as_ref()
                .is_some_and(|d| d.dns.contains(&g.path))
            {
                g.path.strip_prefix("dns/").unwrap_or(&g.path)
            } else {
                &g.path
            };
            notices.add(s, path);
        } else if g.source == -1
            && let Some(s) = sources.iter().find(|s| Some(s.id) == spec.project_source)
        {
            for path in domain::projects::input_files(spec, Some(&g.path)).unwrap_or_default() {
                notices.add(s, &path)
            }
            if spec.variants
                && spec.profile().filter.contains(&g.path)
                && let Some(meta) = sources.iter().find(|m| m.origin.adapter == "meta")
            {
                notices.add(meta, &spec.profile().ads);
            }
        }
    }
    notices.attach(doc)
}
