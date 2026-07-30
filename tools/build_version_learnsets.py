"""プロキオン版・デネブ版の習得技を1つの all_pokemon_data.json にまとめる。

katinukiPD の抽出スクリプトを各ROMに掛けて得た2つのJSONを入力に取り、

    moves        : 両版の和集合（従来どおりの並び。プロキオン版の順 → デネブ版だけの技）
    procyon_only : プロキオン版でしか覚えない技
    deneb_only   : デネブ版でしか覚えない技

を持つJSONを書き出す。プロキオン版の習得技は moves から deneb_only を除いたもの、
デネブ版の習得技は moves から procyon_only を除いたものになる。

使い方:

    python tools/build_version_learnsets.py procyon.json deneb.json all_pokemon_data.json
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

# 習得技以外は両版で完全に一致していることを検証する項目。
SHARED_FIELDS = ("basestats", "type", "ability", "hiragana", "romaji", "weight", "can_evolve")


def _load(path: Path) -> list[dict[str, Any]]:
    return json.loads(path.read_text(encoding="utf-8"))


def merge(procyon: list[dict[str, Any]], deneb: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """種族の並びはプロキオン版に合わせ、習得技だけを版別に分けて持たせる。"""
    deneb_by_name = {entry["name"]: entry for entry in deneb}
    if len(deneb_by_name) != len(deneb):
        raise ValueError("デネブ版のポケモン名が重複している")

    missing = [entry["name"] for entry in procyon if entry["name"] not in deneb_by_name]
    if missing:
        raise ValueError(f"デネブ版に存在しないポケモン: {missing}")
    extra = [entry["name"] for entry in deneb if entry["name"] not in {e["name"] for e in procyon}]
    if extra:
        raise ValueError(f"プロキオン版に存在しないポケモン: {extra}")

    result: list[dict[str, Any]] = []
    for p_entry in procyon:
        d_entry = deneb_by_name[p_entry["name"]]
        for field in SHARED_FIELDS:
            if p_entry.get(field) != d_entry.get(field):
                raise ValueError(
                    f"{p_entry['name']} の {field} が両版で食い違う: "
                    f"{p_entry.get(field)!r} / {d_entry.get(field)!r}"
                )

        p_moves = list(dict.fromkeys(p_entry.get("moves", [])))
        d_moves = list(dict.fromkeys(d_entry.get("moves", [])))
        p_set, d_set = set(p_moves), set(d_moves)

        merged = dict(p_entry)
        merged["moves"] = p_moves + [name for name in d_moves if name not in p_set]
        merged["procyon_only"] = [name for name in p_moves if name not in d_set]
        merged["deneb_only"] = [name for name in d_moves if name not in p_set]
        result.append(merged)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("procyon", type=Path, help="プロキオン版から抽出したJSON")
    parser.add_argument("deneb", type=Path, help="デネブ版から抽出したJSON")
    parser.add_argument("output", type=Path, nargs="?", default=Path("all_pokemon_data.json"))
    args = parser.parse_args()

    merged = merge(_load(args.procyon), _load(args.deneb))
    with args.output.open("w", encoding="utf-8", newline="\n") as output:
        output.write(json.dumps(merged, ensure_ascii=False, indent=2) + "\n")
    print(f"wrote {len(merged)} Pokemon to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
