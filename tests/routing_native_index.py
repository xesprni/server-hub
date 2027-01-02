"""Recompute V2Fly class, expanded distinct counts, regex status and ordered edges."""

import sys
from pathlib import Path


def native_index(data):
    yield from expand_index({f.name: f.read_text() for f in sorted(data.iterdir())})


def expand_index(files):
    lists = {}
    for name, body in files.items():
        lines = (s.partition("#")[0].split() for s in body.splitlines())
        lists[name] = [tokens for tokens in lines if tokens]

    def expand(key, filters=(), parents=()):
        assert len(parents) < 64 and key not in parents
        for item, *tags in lists[key]:
            if item.startswith("include:"):
                yield from expand(item[8:], (*filters, *tags), (*parents, key))
            elif all(
                ("@" + x[2:] not in tags) if x.startswith("@-") else x in tags
                for x in filters
            ):
                kind, sep, value = item.partition(":")
                yield (kind, value) if sep else ("domain", item)

    for key, items in lists.items():
        children = [
            " ".join([x[0][8:], *x[1:]]) for x in items if x[0].startswith("include:")
        ]
        rules = set(expand(key))
        limited = any(kind == "regexp" for kind, _ in rules)
        yield [key, str(len(rules)), str(int(limited)), *children]


if __name__ == "__main__":
    for row in native_index(Path(sys.argv[1])):
        print(*row, sep="\t")
