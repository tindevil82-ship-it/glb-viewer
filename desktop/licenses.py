#!/usr/bin/env python3
"""실행 파일에 들어간 러스트 라이브러리들의 라이선스 글을 한 파일로 모은다: licenses.py <대상> <결과 파일>"""
import json, pathlib, subprocess, sys

target, out = sys.argv[1:]
meta = json.loads(subprocess.check_output(["cargo", "metadata", "--format-version", "1", "--filter-platform", target]))
groups = {}
for p in sorted(meta["packages"], key=lambda p: p["name"]):
    if p["source"] is None:
        continue
    root = pathlib.Path(p["manifest_path"]).parent
    files = sorted(f for f in root.iterdir() if f.is_file() and f.name.upper().startswith(("LICENSE", "LICENCE", "COPYING", "NOTICE")))
    # 둘 중 고를 수 있으면 MIT 글만 넣는다.
    mit = [f for f in files if "MIT" in f.name.upper()]
    text = "\n\n".join(f.read_text("utf-8", "replace").strip() for f in (mit or files)) or f"({p['license']}, {p['repository'] or ''})"
    groups.setdefault(text, []).append(f"{p['name']} {p['version']} ({p['license']})")
with open(out, "w", encoding="utf-8") as f:
    for text, names in groups.items():
        f.write("=" * 72 + "\n" + "\n".join(names) + "\n\n" + text + "\n\n")
