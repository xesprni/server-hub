"""Synthetic lab records only. Never seed the runtime database automatically."""


def offers(route):
    for i, (
        slug,
        scene,
        title,
        desc,
        quota,
        mbps,
        devices,
        coverage,
        price,
    ) in enumerate(
        [
            (
                "drift",
                "daily",
                ["轻旅", "輕旅", "Drift"],
                [
                    "轻量浏览和日常影音，覆盖常用的亚洲线路。",
                    "輕量瀏覽和日常影音，涵蓋常用的亞洲線路。",
                    "For everyday browsing and streaming across Asia.",
                ],
                180,
                200,
                3,
                "HKG, TYO, SIN",
                590,
            ),
            (
                "horizon",
                "direct",
                ["远境", "遠境", "Horizon"],
                [
                    "兼顾跨区会议和高清视频，六地线路灵活切换。",
                    "兼顧跨區會議和高畫質影音，靈活切換六地線路。",
                    "For calls across time zones and high-resolution streaming.",
                ],
                600,
                500,
                6,
                "HKG, TYO, SIN, SJC, FRA, LHR",
                1290,
            ),
            (
                "summit",
                "team",
                ["云巅", "雲巔", "Summit"],
                [
                    "充足的团队流量，为多设备与大文件传输而设。",
                    "充足的團隊流量，為多裝置和大型檔案傳輸而設。",
                    "Room for a whole team and frequent large file transfers.",
                ],
                1600,
                1000,
                12,
                "HKG, TYO, SIN, SJC, FRA, LHR",
                2490,
            ),
            (
                "studio",
                "dev",
                ["云端工作室", "雲端工作室", "Studio"],
                [
                    "为远程开发和跨区协作提供灵活的线路选择。",
                    "為遠端開發和跨區協作提供彈性的線路選擇。",
                    "Flexible routes for distributed teams and remote development.",
                ],
                880,
                800,
                8,
                "TYO, SJC, FRA",
                1890,
            ),
        ]
    ):
        t = {
            k: dict(title=title[j], description=desc[j])
            for j, k in enumerate(["zh-CN", "zh-TW", "en"])
        }
        for k, names, descriptions in (
            (
                "ja",
                ["そよ風", "地平線", "頂上", "クラウド工房"],
                [
                    "アジアを中心に、普段の検索や動画視聴に。",
                    "海外との会議や高画質動画に、6地域の経路を選べます。",
                    "大容量ファイルの転送や複数端末での共同作業に。",
                    "リモート開発や複数地域での動作確認に。",
                ],
            ),
            (
                "ko",
                ["산들바람", "지평선", "정상", "클라우드 작업실"],
                [
                    "아시아 주요 지역에서 가볍게 웹을 탐색하고 영상을 즐기세요.",
                    "여섯 지역을 오가며 국제 회의와 고화질 영상을 이용하세요.",
                    "팀 파일 전송과 여러 기기에 충분한 데이터를 제공합니다.",
                    "원격 개발과 여러 지역의 테스트 환경에 적합합니다.",
                ],
            ),
            (
                "ru",
                ["Бриз", "Горизонт", "Вершина", "Облачная студия"],
                [
                    "Для сайтов и видео в популярных регионах Азии.",
                    "Шесть регионов для международных звонков и видео в высоком качестве.",
                    "Большой объём для обмена файлами и работы в команде.",
                    "Для удалённой разработки и тестирования в разных регионах.",
                ],
            ),
        ):
            t[k] = dict(title=names[i], description=descriptions[i])
        p = dict(
            slug=slug,
            scene=scene,
            position=i,
            featured=slug == "horizon",
            group_code="atlas",
            routing_id=route if i in (1, 2) else None,
            prices=[
                dict(months=m, minor=str(price * m * (100 - discount) // 100))
                for m, discount in [(1, 0), (3, 5), (6, 10), (12, 15)]
            ],
            quota_gb=quota,
            period_days=30,
            mbps=mbps,
            devices=devices,
            regions=coverage,
            clients="Mihomo, Clash, Shadowrocket, Sing-box"
            if i not in (1, 2)
            else "Mihomo",
            translations=t,
        )
        yield p


def unmodified_recommendations(rows, route):
    # Only the original fixture payload at its initial published revision
    # qualifies. Never match on slug alone or reapply after an operator edit.
    by_slug = {row["product"]["slug"]: row for row in rows}
    for offer in offers(route):
        if offer["slug"] not in ("drift", "summit"):
            continue
        row = by_slug.get(offer["slug"])
        if (
            row
            and row["revision"] == 2
            and row["listed"]
            and row["product"] == dict(offer, featured=True)
        ):
            yield row["id"], row["revision"], offer


def seed_empty_catalog(route):
    from commerce import req, write

    assert not req("/commerce/products")["items"], "empty lab catalog required"
    for product in offers(route):
        row = write("products", dict(expected=0, product=product))
        write("products/" + row["id"] + "/visibility", dict(expected=1, listed=True))


if __name__ == "__main__":
    fresh = list(offers(1))
    assert len(fresh) == 4 and [o["slug"] for o in fresh if o["featured"]] == [
        "horizon"
    ]
    old = [
        dict(id=i, revision=2, listed=True, product=dict(o, featured=i < 3))
        for i, o in enumerate(fresh)
    ]
    assert len(list(unmodified_recommendations(old, 1))) == 2
    old[0]["revision"] = 3
    old[2]["product"]["prices"][0]["minor"] = "99"
    assert not list(unmodified_recommendations(old, 1))
    print("PASS one featured demo, changed prices and newer revisions untouched")
