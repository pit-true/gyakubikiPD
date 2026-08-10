"""Add ROM move IDs to the reverse-lookup data without discarding manual fixes.

The Procyon/Deneb ROMs contain distinct moves with the same displayed name.
Names alone therefore cannot identify a move or its learners.  This tool adds
IDs to every move record and every Pokemon learnset, and includes otherwise
unlearned ROM moves when their name duplicates a learnable move.

Unlike build_learnsets_from_rom.py, this tool preserves the existing name
lists.  That is important for reviewed JSON corrections which intentionally
differ from the in-ROM Tokkun table.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from pathlib import Path
from typing import Any, Iterable

from build_learnsets_from_rom import (
    CHARMAP,
    MOVE_COUNT,
    MOVE_DATA_STRIDE,
    MOVE_DATA_TABLE,
    MOVE_NAME_STRIDE,
    MOVE_NAME_TABLE,
    MOVE_TABLE_POINTER_COUNT,
    _decode,
    move_name,
    read_move_table,
    species_name,
)


MOVE_DESCRIPTION_TABLE = 0x01020000
MOVE_DESCRIPTION_STRIDE = 60
TYPE_NAME_TABLE = 0x00411E1C
TYPE_NAME_STRIDE = 6
PLACEHOLDER_MOVE_NAME = "ー"

MOVE_CLASS_BY_EFFECT = {
    29: "multi_hit",
    40: "harf",
    41: "fixed",
    44: "two_hit",
    77: "two_hit",
    81: "variable",
    87: "fixed",
    88: "two_fold",
    91: "itamiwake",
    99: "pinch_up",
    109: "noroi",
    117: "variable",
    122: "variable",
    128: "two_fold",
    135: "awaken_power",
    146: "two_fold",
    148: "absolute",
    149: "two_fold",
    150: "two_fold",
    151: "solarbeam",
    154: "variable",
    161: "special_case",
    169: "two_fold",
    185: "two_fold",
    189: "variable",
    190: "pinch_down",
    203: "weather_ball",
    234: "two_fold",
}


def move_class(move_id: int, effect_id: int) -> str:
    if move_id == 120:
        return "jibaku"
    if move_id == 153:
        return "b_harf"
    return MOVE_CLASS_BY_EFFECT.get(effect_id, "standard")


def move_category(power: int, category_flags: int) -> str:
    if power == 0:
        return "Status"
    return "Special" if category_flags & 2 else "Physical"


def fixed_text(rom: bytes, table: int, stride: int, item_id: int) -> str:
    return _decode(rom[table + item_id * stride : table + (item_id + 1) * stride], CHARMAP)


def description(rom: bytes, move_id: int) -> str:
    charmap = dict(CHARMAP)
    charmap[0xFE] = "\n"
    start = MOVE_DESCRIPTION_TABLE + move_id * MOVE_DESCRIPTION_STRIDE
    return _decode(rom[start : start + MOVE_DESCRIPTION_STRIDE], charmap)


def extract_move(rom: bytes, move_id: int, template: dict[str, Any]) -> dict[str, Any]:
    start = MOVE_DATA_TABLE + move_id * MOVE_DATA_STRIDE
    record = rom[start : start + MOVE_DATA_STRIDE]
    effect_id = record[0]
    power = record[1]
    entry: dict[str, Any] = {
        "id": move_id,
        "name": move_name(rom, move_id),
        "romaji": template["romaji"],
        "type": fixed_text(rom, TYPE_NAME_TABLE, TYPE_NAME_STRIDE, record[2]),
        "power": power,
        "accuracy": record[3],
        "category": move_category(power, record[10]),
        "class": move_class(move_id, effect_id),
        "target": 2 if record[6] in (8, 32) else 1,
        "description": description(rom, move_id),
        "effect_id": effect_id,
        # Keep the established pokemon_moves.json field semantics (this value
        # is the move record's PP byte despite the legacy key name).
        "effect_chance": record[4],
        "contact": bool(record[8] & 1),
    }
    if effect_id == 41:
        entry["fixed_value"] = 20 if move_id == 49 else 40
    elif effect_id == 87:
        entry["fixed_value"] = "level"
    return entry


def group_move_ids(rom: bytes) -> dict[str, list[int]]:
    grouped: dict[str, list[int]] = defaultdict(list)
    for move_id in range(1, MOVE_COUNT):
        name = move_name(rom, move_id)
        if name and name != PLACEHOLDER_MOVE_NAME:
            grouped[name].append(move_id)
    return dict(grouped)


def build_move_records(
    procyon_rom: bytes,
    deneb_rom: bytes,
    existing: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    procyon_ids = {move for moves in read_move_table(procyon_rom).values() for move in moves}
    deneb_ids = {move for moves in read_move_table(deneb_rom).values() for move in moves}
    learnable_ids = procyon_ids | deneb_ids
    grouped = group_move_ids(procyon_rom)

    existing_by_name: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for entry in existing:
        existing_by_name[entry["name"]].append(entry)

    relevant_ids = set(learnable_ids)
    for move_id in learnable_ids:
        relevant_ids.update(grouped[move_name(procyon_rom, move_id)])

    result: list[dict[str, Any]] = []
    first_id_by_name = {name: min(ids) for name, ids in grouped.items()}
    for move_id in sorted(relevant_ids):
        name = move_name(procyon_rom, move_id)
        if move_name(deneb_rom, move_id) != name:
            raise ValueError(f"move ID {move_id} has different names between ROMs")
        templates = existing_by_name.get(name, [])
        if not templates:
            raise ValueError(f"move ID {move_id} ({name}) is missing from the input move JSON")
        first_id = first_id_by_name[name]
        template = next(
            (entry for entry in templates if entry.get("id") == first_id),
            templates[0],
        )
        if move_id == first_id:
            result.append({"id": move_id, **{key: value for key, value in template.items() if key != "id"}})
        else:
            result.append(extract_move(procyon_rom, move_id, template))

    if len({entry["id"] for entry in result}) != len(result):
        raise ValueError("duplicate move IDs in generated move JSON")
    return result


def unique_in_order(values: Iterable[int]) -> list[int]:
    return list(dict.fromkeys(values))


def version_ids_for_names(
    names: list[str],
    actual_ids: list[int],
    rom: bytes,
    global_ids: dict[str, list[int]],
    pokemon_name: str,
) -> list[int]:
    actual_by_name: dict[str, list[int]] = defaultdict(list)
    for move_id in actual_ids:
        actual_by_name[move_name(rom, move_id)].append(move_id)

    result: list[int] = []
    for name in names:
        candidates = actual_by_name.get(name, [])
        if not candidates:
            candidates = global_ids.get(name, [])
            if len(candidates) != 1:
                raise ValueError(
                    f"{pokemon_name}: cannot uniquely map manually retained move {name!r} to a ROM ID"
                )
        result.extend(candidates)
    return unique_in_order(result)


def add_pokemon_move_ids(
    procyon_rom: bytes,
    deneb_rom: bytes,
    pokemon: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    procyon_table = read_move_table(procyon_rom)
    deneb_table = read_move_table(deneb_rom)
    global_ids = group_move_ids(procyon_rom)
    species_by_name: dict[str, int] = {}
    for species_id in range(MOVE_TABLE_POINTER_COUNT):
        name = species_name(procyon_rom, species_id)
        if not name:
            continue
        if species_name(deneb_rom, species_id) != name:
            raise ValueError(f"species ID {species_id} has different names between ROMs")
        species_by_name.setdefault(name, species_id)

    result: list[dict[str, Any]] = []
    for entry in pokemon:
        name = entry["name"]
        species_id = species_by_name.get(name)
        if species_id is None:
            raise ValueError(f"Pokemon {name!r} is not present in the ROM")

        names = list(entry.get("moves", []))
        procyon_only_names = set(entry.get("procyon_only", []))
        deneb_only_names = set(entry.get("deneb_only", []))
        procyon_names = [move for move in names if move not in deneb_only_names]
        deneb_names = [move for move in names if move not in procyon_only_names]
        procyon_ids = version_ids_for_names(
            procyon_names,
            procyon_table.get(species_id, []),
            procyon_rom,
            global_ids,
            name,
        )
        deneb_ids = version_ids_for_names(
            deneb_names,
            deneb_table.get(species_id, []),
            deneb_rom,
            global_ids,
            name,
        )
        procyon_set, deneb_set = set(procyon_ids), set(deneb_ids)
        union_set = procyon_set | deneb_set

        union: list[int] = []
        for move in names:
            matching = [move_id for move_id in union_set if move_name(procyon_rom, move_id) == move]
            if not matching:
                raise ValueError(f"{name}: move {move!r} could not be mapped to either ROM")
            union.extend(sorted(matching))
        union = unique_in_order(union)

        projected_names = unique_in_order(move_name(procyon_rom, move_id) for move_id in union)
        if projected_names != names:
            raise ValueError(f"{name}: adding IDs changed the existing move-name list")

        merged = dict(entry)
        merged["move_ids"] = union
        merged["procyon_only_ids"] = [move_id for move_id in union if move_id in procyon_set - deneb_set]
        merged["deneb_only_ids"] = [move_id for move_id in union if move_id in deneb_set - procyon_set]
        result.append(merged)
    return result


def write_json(path: Path, data: Any) -> None:
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
        newline="\n",
    )


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--procyon-rom", type=Path, required=True)
    parser.add_argument("--deneb-rom", type=Path, required=True)
    parser.add_argument("--pokemon", type=Path, default=Path("all_pokemon_data.json"))
    parser.add_argument("--moves", type=Path, default=Path("pokemon_moves.json"))
    args = parser.parse_args()

    procyon_rom = args.procyon_rom.read_bytes()
    deneb_rom = args.deneb_rom.read_bytes()
    pokemon = json.loads(args.pokemon.read_text(encoding="utf-8"))
    moves = json.loads(args.moves.read_text(encoding="utf-8"))
    move_result = build_move_records(procyon_rom, deneb_rom, moves)
    pokemon_result = add_pokemon_move_ids(procyon_rom, deneb_rom, pokemon)
    write_json(args.moves, move_result)
    write_json(args.pokemon, pokemon_result)
    print(f"wrote {len(move_result)} move IDs to {args.moves}")
    print(f"wrote move IDs for {len(pokemon_result)} Pokemon to {args.pokemon}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
