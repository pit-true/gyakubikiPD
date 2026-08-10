"""とっくんそうち用に両ROMへ埋め込んだ技テーブルから習得技を作り直す。

プロキオン版・デネブ版のROMには、とっくんそうち（EditIVs 技変更モード）が読む
「種族別・ソート済み習得技テーブル」が 0x00B20000 に置いてある。
表示をとっくんそうちと1件もずらさないため、習得技はこのテーブルだけを正とする。

テーブル形式:
    0x00B20000 から 412 本の u32 ポインタ（GBAアドレス。0 は未使用）
    各ポインタ先は u16 の技ID列、0xFFFF 終端。並びは
    タイプ順 → 物理/特殊/変化 → 威力降順（変化技は命中降順）→ 技ID昇順

出力は `--base` のJSONから習得技以外（種族値・タイプ・特性・体重など）を引き継ぎ、
`moves`（両版の和集合）/ `procyon_only` / `deneb_only` だけを差し替える。
和集合もとっくんそうちと同じ規則で並べ直す。並べ替え規則が正しいことは、
プロキオン版・デネブ版それぞれのテーブル順を再現できるかで自己検証する。

使い方:

    python tools/build_learnsets_from_rom.py \
        --procyon-rom Procyon_plus_v0.3_link_v2_phase21_fixed.gba \
        --deneb-rom  2018年4月1日版デネブ_phase21_movetable.gba
"""

from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path
from typing import Any

GBA_ROM_BASE = 0x08000000
MOVE_TABLE_POINTERS = 0x00B20000
MOVE_TABLE_POINTER_COUNT = 412
MOVE_LIST_TERMINATOR = 0xFFFF

SPECIES_NAME_TABLE = 0x01060BA0
SPECIES_NAME_STRIDE = 8
MOVE_NAME_TABLE = 0x01000000
MOVE_NAME_STRIDE = 16
MOVE_DATA_TABLE = 0x01010000
MOVE_DATA_STRIDE = 12
MOVE_COUNT = 680

# チャンピオンズ順（内部タイプID → 表示順位）。フェアリー(9)は末尾。
TYPE_DISPLAY_ORDER = (0, 1, 3, 4, 2, 6, 5, 7, 8, 10, 11, 13, 12, 15, 14, 16, 17, 9)
TYPE_RANK = {type_id: rank for rank, type_id in enumerate(TYPE_DISPLAY_ORDER)}

PHYSICAL, SPECIAL, STATUS = 0, 1, 2


def _u16(rom: bytes, offset: int) -> int:
    return struct.unpack_from("<H", rom, offset)[0]


def _u32(rom: bytes, offset: int) -> int:
    return struct.unpack_from("<I", rom, offset)[0]


def read_move_table(rom: bytes) -> dict[int, list[int]]:
    """species_id → 技ID列（テーブルに入っている並びのまま）"""
    table: dict[int, list[int]] = {}
    for species_id in range(MOVE_TABLE_POINTER_COUNT):
        pointer = _u32(rom, MOVE_TABLE_POINTERS + species_id * 4)
        if pointer == 0:
            continue
        offset = pointer - GBA_ROM_BASE
        if not 0 <= offset < len(rom):
            raise ValueError(f"種族 {species_id} のポインタが範囲外: 0x{pointer:08X}")
        moves: list[int] = []
        while True:
            value = _u16(rom, offset)
            if value == MOVE_LIST_TERMINATOR:
                break
            if not 0 < value < MOVE_COUNT:
                raise ValueError(f"種族 {species_id} に不正な技ID {value}")
            moves.append(value)
            offset += 2
            if len(moves) > MOVE_COUNT:
                raise ValueError(f"種族 {species_id} の技リストが終端しない")
        table[species_id] = moves
    return table


def sort_key(rom: bytes, move_id: int) -> tuple[int, int, int, int]:
    """とっくんそうちの一覧と同じ並び順のキー。"""
    start = MOVE_DATA_TABLE + move_id * MOVE_DATA_STRIDE
    record = rom[start:start + MOVE_DATA_STRIDE]
    power, type_id, accuracy = record[1], record[2], record[3]
    if power == 0:
        category = STATUS
    elif record[10] & 2:
        category = SPECIAL
    else:
        category = PHYSICAL
    if category == STATUS:
        # 必中(命中0)は命中101扱いで先頭に来る
        descending = 101 if accuracy == 0 else accuracy
    else:
        descending = power
    return (TYPE_RANK.get(type_id, len(TYPE_RANK)), category, -descending, move_id)


def _decode(data: bytes, charmap: dict[int, str]) -> str:
    out: list[str] = []
    for value in data:
        if value == 0xFF:
            break
        out.append(charmap[value])
    return "".join(out).rstrip()


def _build_charmap() -> dict[int, str]:
    hira = (
        "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめも"
        "やゆよらりるれろわをんぁぃぅぇぉゃゅょがぎぐげござじずぜぞだぢづでど"
        "ばびぶべぼぱぴぷぺぽっ"
    )
    kata = (
        "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモ"
        "ヤユヨラリルレロワヲンァィゥェォャュョガギグゲゴザジズゼゾダヂヅデド"
        "バビブベボパピプペポッ"
    )
    charmap: dict[int, str] = {0x00: " "}
    charmap.update({code: char for code, char in enumerate(hira, 0x01)})
    charmap.update({code: char for code, char in enumerate(kata, 0x51)})
    charmap.update({code: str(code - 0xA1) for code in range(0xA1, 0xAB)})
    charmap.update(dict(zip(range(0xAB, 0xBB), "！？。ー・…『』‘’♂♀$,*/")))
    charmap.update({code: chr(ord("A") + code - 0xBB) for code in range(0xBB, 0xD5)})
    charmap.update({code: chr(ord("a") + code - 0xD5) for code in range(0xD5, 0xEF)})
    charmap.update(dict(zip(range(0xEF, 0xF7), "▶:ヴÖÜäöü")))
    return charmap


CHARMAP = _build_charmap()


def move_name(rom: bytes, move_id: int) -> str:
    start = MOVE_NAME_TABLE + move_id * MOVE_NAME_STRIDE
    return _decode(rom[start:start + MOVE_NAME_STRIDE], CHARMAP)


def species_name(rom: bytes, species_id: int) -> str:
    start = SPECIES_NAME_TABLE + species_id * SPECIES_NAME_STRIDE
    return _decode(rom[start:start + SPECIES_NAME_STRIDE], CHARMAP)


def verify_sort_rule(rom: bytes, table: dict[int, list[int]], label: str) -> None:
    """テーブルの並びを自前の規則で再現できるか確かめる。"""
    bad = [
        species_id
        for species_id, moves in table.items()
        if sorted(moves, key=lambda m: sort_key(rom, m)) != moves
    ]
    if bad:
        raise ValueError(f"{label}: 並び順を再現できない種族 {len(bad)}件 {bad[:10]}")
    print(f"  {label}: 並び順規則が全 {len(table)} 種族で一致")


def build(procyon_rom: bytes, deneb_rom: bytes, base: list[dict[str, Any]]) -> list[dict[str, Any]]:
    procyon_table = read_move_table(procyon_rom)
    deneb_table = read_move_table(deneb_rom)
    verify_sort_rule(procyon_rom, procyon_table, "プロキオン")
    verify_sort_rule(deneb_rom, deneb_table, "デネブ")

    # 種族スロットは両ROMで一致している前提。名前で突き合わせて確認する。
    species_by_name: dict[str, int] = {}
    for species_id in range(MOVE_TABLE_POINTER_COUNT):
        name = species_name(procyon_rom, species_id)
        if not name:
            continue
        if species_name(deneb_rom, species_id) != name:
            raise ValueError(
                f"種族ID {species_id} の名前が両ROMで違う: "
                f"{name} / {species_name(deneb_rom, species_id)}"
            )
        species_by_name.setdefault(name, species_id)

    result: list[dict[str, Any]] = []
    for entry in base:
        name = entry["name"]
        if name not in species_by_name:
            raise ValueError(f"ROMに存在しないポケモン: {name}")
        species_id = species_by_name[name]
        procyon_ids = procyon_table.get(species_id, [])
        deneb_ids = deneb_table.get(species_id, [])

        # 技名はIDが両ROM共通なのでプロキオン側の技名テーブルで引く
        for move_id in set(procyon_ids) | set(deneb_ids):
            if not move_name(procyon_rom, move_id):
                raise ValueError(f"{name}: 技ID {move_id} の名前が空")

        procyon_set, deneb_set = set(procyon_ids), set(deneb_ids)
        union = sorted(procyon_set | deneb_set, key=lambda m: sort_key(procyon_rom, m))

        merged = dict(entry)
        merged["moves"] = [move_name(procyon_rom, m) for m in union]
        merged["move_ids"] = union
        merged["procyon_only"] = [
            move_name(procyon_rom, m) for m in union if m in procyon_set and m not in deneb_set
        ]
        merged["procyon_only_ids"] = [
            m for m in union if m in procyon_set and m not in deneb_set
        ]
        merged["deneb_only"] = [
            move_name(procyon_rom, m) for m in union if m in deneb_set and m not in procyon_set
        ]
        merged["deneb_only_ids"] = [
            m for m in union if m in deneb_set and m not in procyon_set
        ]

        # 同名の別技を名前で潰さないよう、版別リストは技IDで検証する。
        deneb_only_ids = set(merged["deneb_only_ids"])
        procyon_only_ids = set(merged["procyon_only_ids"])
        rebuilt_procyon = [m for m in merged["move_ids"] if m not in deneb_only_ids]
        rebuilt_deneb = [m for m in merged["move_ids"] if m not in procyon_only_ids]
        if rebuilt_procyon != procyon_ids:
            raise ValueError(f"{name}: プロキオン版の並びがテーブルと違う")
        if rebuilt_deneb != deneb_ids:
            raise ValueError(f"{name}: デネブ版の並びがテーブルと違う")

        result.append(merged)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--procyon-rom", type=Path, required=True)
    parser.add_argument("--deneb-rom", type=Path, required=True)
    parser.add_argument("--base", type=Path, default=Path("all_pokemon_data.json"))
    parser.add_argument("--output", type=Path, default=Path("all_pokemon_data.json"))
    args = parser.parse_args()

    base = json.loads(args.base.read_text(encoding="utf-8"))
    result = build(
        args.procyon_rom.read_bytes(),
        args.deneb_rom.read_bytes(),
        base,
    )
    with args.output.open("w", encoding="utf-8", newline="\n") as output:
        output.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    print(f"wrote {len(result)} Pokemon to {args.output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
