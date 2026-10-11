"""Recover rows from a SQLite file whose schema was dropped.

``DROP TABLE`` removes the schema entries but leaves the table b-tree pages in
the file (they move to the freelist).  This tool walks every page, decodes the
leaf table cells and prints the surviving records, so a database that was wiped
by a stray ``drop_all()`` can be inspected and, where possible, rebuilt.

Usage (from ``backend/``)::

    python recover_sqlite_rows.py instance/sportif.db --json data/recovery/rows.json

Limitations: records that spill onto overflow pages are reported as partial, and
the owning table name is unknown (the schema is gone) - rows are grouped by
their column shape instead.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import struct
from typing import Any, Dict, Iterable, List, Tuple

LEAF_TABLE = 0x0D


def read_varint(data: bytes, offset: int) -> Tuple[int, int]:
    """Decode a SQLite variable length integer; returns (value, bytes_read)."""
    result = 0
    for index in range(9):
        byte = data[offset + index]
        if index == 8:
            result = (result << 8) | byte
            return result, 9
        result = (result << 7) | (byte & 0x7F)
        if not byte & 0x80:
            return result, index + 1
    return result, 9


def decode_record(payload: bytes) -> List[Any]:
    """Decode a SQLite record (header of serial types + body)."""
    header_length, read = read_varint(payload, 0)
    serial_types: List[int] = []
    position = read
    while position < header_length:
        serial_type, read = read_varint(payload, position)
        serial_types.append(serial_type)
        position += read

    values: List[Any] = []
    body = header_length
    for serial_type in serial_types:
        if serial_type == 0:
            values.append(None)
            continue
        if 1 <= serial_type <= 6:
            size = {1: 1, 2: 2, 3: 3, 4: 4, 5: 6, 6: 8}[serial_type]
            raw = payload[body:body + size]
            values.append(int.from_bytes(raw, "big", signed=True))
            body += size
            continue
        if serial_type == 7:
            values.append(struct.unpack(">d", payload[body:body + 8])[0])
            body += 8
            continue
        if serial_type == 8:
            values.append(0)
            continue
        if serial_type == 9:
            values.append(1)
            continue
        if serial_type >= 12:
            size = (serial_type - 12) // 2
            raw = payload[body:body + size]
            if serial_type % 2 == 0:
                values.append(raw.hex())
            else:
                values.append(raw.decode("utf-8", "replace"))
            body += size
            continue
        values.append(None)
    return values


def carve(path: str) -> List[List[Any]]:
    """Return every record that survives in the file's leaf table pages."""
    with open(path, "rb") as handle:
        data = handle.read()

    if data[:16] != b"SQLite format 3\x00":
        raise ValueError("not a SQLite database")

    page_size = int.from_bytes(data[16:18], "big")
    if page_size == 1:
        page_size = 65536

    records: List[List[Any]] = []
    pages = len(data) // page_size

    for page_number in range(1, pages + 1):
        start = (page_number - 1) * page_size
        page = data[start:start + page_size]
        if not page:
            continue
        page_type = page[0]
        if page_type != LEAF_TABLE:
            continue

        # Page 1 carries the 100-byte file header before the b-tree header.
        header_offset = 100 if page_number == 1 else 0
        cell_count = int.from_bytes(page[header_offset + 3:header_offset + 5], "big")
        cell_pointer_start = header_offset + 8
        usable = page_size

        for cell_index in range(cell_count):
            pointer_offset = cell_pointer_start + cell_index * 2
            if pointer_offset + 2 > page_size:
                break
            cell_offset = int.from_bytes(page[pointer_offset:pointer_offset + 2], "big")
            if cell_offset <= 0 or cell_offset >= page_size:
                continue
            try:
                payload_length, read_length = read_varint(page, cell_offset)
                _, rowid_length = read_varint(page, cell_offset + read_length)
                payload_start = cell_offset + read_length + rowid_length
                local = payload_length
                truncated = payload_start + local > usable
                payload = page[payload_start:min(payload_start + local, page_size)]
                values = decode_record(payload)
                if truncated:
                    values.append("<overflow: 记录分页，内容不完整>")
                records.append(values)
            except Exception:
                continue

    return records


def summarize(records: Iterable[List[Any]]) -> Dict[str, List[List[Any]]]:
    """Group recovered rows by column count, longest rows first."""
    groups: Dict[str, List[List[Any]]] = {}
    for record in records:
        groups.setdefault(str(len(record)), []).append(record)
    for key in groups:
        groups[key].sort(key=lambda row: -sum(len(str(value)) for value in row))
    return groups


def main() -> int:
    argument_parser = argparse.ArgumentParser(description=__doc__)
    argument_parser.add_argument("database")
    argument_parser.add_argument("--json", help="write the recovered rows here")
    argument_parser.add_argument("--limit", type=int, default=0, help="rows to print per group")
    args = argument_parser.parse_args()

    records = carve(args.database)
    groups = summarize(records)

    print(f"文件: {args.database}")
    print(f"恢复记录数: {len(records)}")
    for key in sorted(groups, key=lambda item: -len(groups[item])):
        print(f"  {key} 列: {len(groups[key])} 行")

    for key in sorted(groups, key=lambda item: -len(groups[item])):
        print(f"\n=== {key} 列 ===")
        rows = groups[key] if not args.limit else groups[key][: args.limit]
        for row in rows[:20]:
            print("  ", json.dumps(row, ensure_ascii=False)[:400])

    if args.json:
        with open(args.json, "w", encoding="utf-8") as handle:
            json.dump(groups, handle, ensure_ascii=False, indent=1)
        print(f"\n已写入 {args.json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
