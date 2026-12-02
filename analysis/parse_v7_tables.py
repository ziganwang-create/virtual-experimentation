"""Parse Tables 1-4 of version 7 (June 2026) from the plain-text extraction of the .docx into a CSV.

Input: the text produced from "Which Assets Bubble More_v7.docx" (one table row per line, cells
separated by " | "). Output columns: table, block (the asset pair heading of the block), row (the
parameter string or the pair), col (1-based position among the numeric cells), value, raw.

Cells are kept exactly as printed. Two cells of Table 3 are malformed in the source and are flagged:
"-2,4" (decimal comma) is read as -2.4, and the Perpetual row with replacement rate 30% has its
mixed-round value one cell to the right.

Usage: python parse_v7_tables.py <v7_text> <out_csv>
"""
import csv
import re
import sys

BLOCK_RE = re.compile(r"^(X|Linear Declining|Perpetual|Linear Growth|Cyclical|Random Walk|Jump Crash)\s*[–-]\s*"
                      r"(Linear Declining|Perpetual|perpetual|Linear Growth|Cyclical|Random Walk|Jump Crash)\s*$")


def num(s):
    s = s.strip()
    if s == "":
        return None, ""
    flag = ""
    t = s.replace("−", "-")
    if re.fullmatch(r"-?\d+,\d+", t):
        t = t.replace(",", ".")
        flag = "decimal comma in source"
    try:
        return float(t), flag
    except ValueError:
        return None, "not numeric"


def main():
    src, out = sys.argv[1], sys.argv[2]
    lines = open(src, encoding="utf-8").read().splitlines()
    table = None
    block = None
    in_tab = False
    rows = []
    for ln in lines:
        s = ln.strip()
        m = re.match(r"^Table ([1-4]):", s)
        if m:
            table = int(m.group(1))
            block = None
            continue
        if table is None:
            continue
        if s == "[TABLE]":
            in_tab = True
            continue
        if s == "[/TABLE]":
            in_tab = False
            continue
        if not in_tab:
            bm = BLOCK_RE.match(s)
            if bm:
                block = f"{bm.group(1)} - {bm.group(2).title() if bm.group(2) == 'perpetual' else bm.group(2)}"
            continue
        cells = [c for c in ln.split(" | ")]
        if cells[0].strip().startswith("Parameters"):
            continue
        label = cells[0].strip()
        for j, c in enumerate(cells[1:], start=1):
            v, flag = num(c)
            if v is None and flag == "":
                continue
            rows.append({"table": table, "block": block, "row": label, "col": j, "value": v, "raw": c.strip(), "flag": flag})
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["table", "block", "row", "col", "value", "raw", "flag"])
        w.writeheader()
        w.writerows(rows)
    by = {}
    for r in rows:
        by[r["table"]] = by.get(r["table"], 0) + 1
    print("cells per table:", by, "| flagged:", [(r["table"], r["block"], r["row"][:30], r["raw"], r["flag"]) for r in rows if r["flag"]])


if __name__ == "__main__":
    main()
