"""UI 테스트가 남긴 화면 캡처를 한 폴더로 모으고 이름·크기를 정리한다.

사용:
  python3 collect_shots.py <out_dir> [<xcresult_export_dir> ...] --runner <SimShots_dir> ...

- xcresulttool export attachments 가 만든 manifest 에서 (내보낸 파일 → 첨부 이름) 짝을 읽는다.
- UI 테스트 러너 컨테이너의 Documents/SimShots/*.png 는 파일 이름이 곧 화면 이름이다.
  (경로들은 환경변수 SIMSHOTS_DIRS 에 줄바꿈으로 넘긴다.)
- 두 경로를 모두 합쳐 `01-login.png` 처럼 읽기 쉬운 이름으로 복사한다.
"""
import json
import os
import re
import shutil
import sys
from pathlib import Path


def png_size(path: Path):
    head = path.read_bytes()[:24]
    if len(head) < 24 or head[:8] != b'\x89PNG\r\n\x1a\n':
        return None
    return int.from_bytes(head[16:20], 'big'), int.from_bytes(head[20:24], 'big')


def safe_name(name: str) -> str:
    name = name.strip()
    name = re.sub(r'\.png$', '', name, flags=re.IGNORECASE)
    name = re.sub(r'[^A-Za-z0-9._-]+', '-', name).strip('-')
    return name or 'shot'


# 우리가 찍는 화면 이름만 받는다: 01-login, 07-route-entry-hint 처럼 두 자리 숫자로 시작하는 소문자 이름.
# XCTest 가 스스로 남기는 진단 첨부(긴 UUID, Debug description …)는 버린다.
WANTED = re.compile(r'^\d{2}[a-z0-9]*-[a-z0-9]+(-[a-z0-9]+)*$')


def walk_manifest(node, pairs):
    if isinstance(node, dict):
        exported = node.get('exportedFileName') or node.get('exported_file_name')
        suggested = (
            node.get('suggestedHumanReadableName')
            or node.get('suggested_human_readable_name')
            or node.get('name')
        )
        if isinstance(exported, str) and isinstance(suggested, str):
            pairs.append((exported, suggested))
        for value in node.values():
            walk_manifest(value, pairs)
    elif isinstance(node, list):
        for value in node:
            walk_manifest(value, pairs)


def main(argv):
    out = Path(argv[1])
    out.mkdir(parents=True, exist_ok=True)
    exports = []
    runners = []
    mode = 'export'
    for arg in argv[2:]:
        if arg == '--runner':
            mode = 'runner'
            continue
        (runners if mode == 'runner' else exports).append(Path(arg))

    found = {}
    for export_dir in exports:
        if not export_dir.exists():
            continue
        pairs = []
        for json_file in sorted(export_dir.rglob('*.json')):
            try:
                walk_manifest(json.loads(json_file.read_text(encoding='utf-8')), pairs)
            except Exception as exc:  # noqa: BLE001 - 손상된 manifest 는 건너뛴다
                print(f'manifest skip {json_file}: {exc}')
        for exported, suggested in pairs:
            candidate = export_dir / exported
            if not candidate.exists():
                hits = list(export_dir.rglob(exported))
                candidate = hits[0] if hits else None
            if candidate and candidate.exists():
                found.setdefault(safe_name(suggested), candidate)

    for raw in os.environ.get('SIMSHOTS_DIRS', '').splitlines():
        if raw.strip():
            runners.append(Path(raw.strip()))

    for runner_dir in runners:
        if not runner_dir.exists():
            continue
        for png in sorted(runner_dir.glob('*.png')):
            found.setdefault(safe_name(png.stem), png)

    rows = []
    for raw_name in sorted(found):
        # xcresult 내보내기는 첨부 이름 뒤에 `_0_<UUID>` 를 붙이기도 한다.
        name = re.sub(r'_0_[0-9A-Fa-f-]{36}$', '', raw_name)
        if not WANTED.match(name):
            continue
        src = found[raw_name]
        if png_size(src) is None or src.stat().st_size < 20000:
            continue
        dst = out / f'{name}.png'
        if dst.exists():
            continue
        shutil.copyfile(src, dst)
        size = png_size(dst)
        dims = f'{size[0]}x{size[1]}' if size else 'NOT_PNG'
        rows.append((dst.name, dst.stat().st_size, dims))

    lines = [f'{n}\t{b} bytes\t{d}' for n, b, d in rows]
    (out / 'shots-manifest.txt').write_text('\n'.join(lines) + ('\n' if lines else ''), encoding='utf-8')
    print(f'collected {len(rows)} screenshot(s) into {out}')
    for line in lines:
        print('  ' + line)
    if not rows:
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
