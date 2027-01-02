# Third-party license texts

The [project license](../LICENSE) is GNU GPL version 3 only. Its bytes match the [official GNU text](https://www.gnu.org/licenses/gpl-3.0.txt) and GPL-3.0.txt below. Other texts document individual inputs and optional materials. Inclusion of a notice does not imply an input ships. See [scope and obligations](../THIRD_PARTY_NOTICES.md).

| Local text | Inspected revision | SHA-256 |
| --- | --- | --- |
| [GPL-3.0.txt](GPL-3.0.txt) | [leon4z/proxy-routing](https://github.com/leon4z/proxy-routing/blob/39d161de7ca51d135799323d728e30f157c10193/LICENSE) | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` |
| [V2Fly-MIT.txt](V2Fly-MIT.txt) | [v2fly/domain-list-community](https://github.com/v2fly/domain-list-community/blob/2bf8665122405d576138a21d3c7d98858850b3ef/LICENSE) | `b9d84a22870d3f21c91a4c6e410c9cc51d00902f5233ad0c84011479244bf7d2` |
| [DomainListCustom-MIT.txt](DomainListCustom-MIT.txt) | [Loyalsoldier/domain-list-custom](https://github.com/Loyalsoldier/domain-list-custom/blob/d176f1e11686d83dd790fa6bf171096d1d95af7c/LICENSE) | `35f18e0331a1ecd1835400c50e3b367c2ce09f6c13d91c4a0f3cb11f71d3bbc3` |
| [Gaoyifan-MIT.txt](Gaoyifan-MIT.txt) | [gaoyifan/china-operator-ip](https://github.com/gaoyifan/china-operator-ip/blob/a8497dd662262e7e7ebf4865da8f67d1bab5eb44/LICENSE) | `8f4d03a581484143945a9fac471c3b669d5aada68361fd1f25886c3ddbdd786a` |
| [WindowsSpyBlocker-MIT.txt](WindowsSpyBlocker-MIT.txt) | [crazy-max/WindowsSpyBlocker](https://github.com/crazy-max/WindowsSpyBlocker/blob/87266541e57a5f4332d8fd939f2a03675566e17c/LICENSE) | `2f39b073aeaa8761f239f5b598d8b08acb3188153b2a8c7aa8b10f03a4d74bc3` |
| [DnsmasqChina-WTFPL-2.0.txt](DnsmasqChina-WTFPL-2.0.txt) | [felixonmars/dnsmasq-china-list](https://github.com/felixonmars/dnsmasq-china-list/blob/1353593db277f38fc4fad54ead95b9671183c342/LICENSE) | `f9e00539c44942d94e3c6d20f0c90e63e810ea181b10f16a252c93e4ea5cefd7` |
| [GPL-2.0.txt](GPL-2.0.txt) | [blackmatrix7/ios_rule_script](https://github.com/blackmatrix7/ios_rule_script/blob/0b6897dc17e0c513d25449c935a9694818e32f0c/LICENSE) | `8177f97513213526df2cf6184d8ff986c675afb514d4e68a404010521b880643` |
| [LGPL-2.1.txt](LGPL-2.1.txt) | [gfwlist/gfwlist](https://github.com/gfwlist/gfwlist/blob/5655e711d6ee48678d03e12865d22b0d8c908e2f/COPYING.txt) | `dc626520dcd53a22f727af3ee42c770e56c97a64fe3adb063799d8ab032fe551` |
| [CC-BY-SA-4.0.txt](CC-BY-SA-4.0.txt) | [Loyalsoldier/geoip](https://github.com/Loyalsoldier/geoip/blob/e1c7dda900c2b269dfc40cf5f37ab83ee59614b8/LICENSE) | `5e436ff8ffbb77d8607220e9bce20c8915d860010feeb6c1ebef5a85688e9b39` |
| [CC-BY-4.0.txt](CC-BY-4.0.txt) | [Creative Commons](https://creativecommons.org/licenses/by/4.0/legalcode.txt) | `9e5f1b3c610b9c2da5c313bf81d577a7d1acec686bdb0384edefa6df0f90cd94` |
| [RouteViews.png](RouteViews.png) | [Original attribution logo](https://assets.routeviews.org/logos/png/transparent-background/routeviews-transparent_SMALL.png) | `88f7c9170903e1d37955c0e21a7f30cc1a8b1d80d0c032fc946334aee33ee9bf` |
| [RouteViews.txt](RouteViews.txt) | [Attribution clause, description and links](https://www.routeviews.org/routeviews/licenses/) | `52ed8c6d50151d2647b98fb1057f8be0d35bcf96f6a943d6b294ffa9b6ccc560` |
| [RIPE-NCC.png](RIPE-NCC.png) | [RIPE NCC horizontal main logo](https://www.ripe.net/images/7Eor_RlPEruNMJpWgVMB9rZNcp8=/2922/original/) · [trademark conditions](https://www.ripe.net/about-us/press-centre/ripe-ncc-logos/) | `36d63e682d2b5686cefbab7b37244e14840aab61073ae2c82b66e0d7de9ead4e` |
| [RIPE-RIS.txt](RIPE-RIS.txt) | [RIPE NCC commercial-use description](https://www.ripe.net/analyse/internet-measurements/routing-information-service-ris/commercial-use/) · HTML line breaks as newlines | `a6ba4164f2656f711277734dd1fac9ee12639422140a8db671036c2130231e2d` |

These RIPE NCC materials are supplied solely for required source attribution. See [operator obligations](../THIRD_PARTY_NOTICES.md#indirect-inputs-to-china46txt). The main mark must keep its proportions, clear space and a minimum web width of 160 px on a white or light grey background.

CC-BY-4.0.txt omits the final empty line of the official plain-text file. The upstream SHA-256 with that extra newline is `9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411`.

## Dependencies

[The dependency inventory](dependencies.tsv) records the declared terms of external Cargo packages and the three npm lockfiles. It includes build tools and platform alternatives. Regenerate from the repository root with `python3 tests/dependency_notices.py --write` after changing dependencies. Run without arguments after both UI builds to check the inventory, bundled module records and font licenses.

The image export collects top-level license and notice files and files in LICENSES from the crates available in the builder. Two subcrates use the same upstream notices already carried by the parent packages. [sea-orm-macros 1.1.20](https://github.com/SeaQL/sea-orm/tree/2a99e6c81b2c2c14aa68860e90f67535e10d81ff) is from the same revision as sea-orm. The [MIT text for sea-query-binder 0.7.0](https://github.com/SeaQL/sea-query/blob/b91ba14f680e11a2e813880b775299a44d279c66/LICENSE-MIT) matches the sea-query 0.32.7 MIT file. [sea-bae 0.2.2](https://github.com/SeaQL/sea-bae/tree/69863a9b02bbc2eed3d04fe20a5845a147e3a749) declares MIT in Cargo.toml. No separate license text was found at this revision. Review any additional attribution needed if distributing that build tool.

Use `python3 tests/routing_images.py HUB_TAR PORTAL_TAR` to compare both exported container filesystems with the checked-in notices. Check any missing or nonstandard crate notices and source delivery obligations before distribution.
