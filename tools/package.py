"""Create deterministic, ready-to-serve browser and declaration archives."""
from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parents[1]
pin = json.loads((root / "reaction-forge.json").read_text())

def archive(name, paths):
    destination = root / "dist" / name
    with zipfile.ZipFile(destination, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as output:
        for name in sorted(paths):
            source = root / name
            info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            output.writestr(info, source.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    print(destination.relative_to(root))

archive("grammar-forge-browser.zip", [
    "index.html", "examples/workshop.css", "examples/workshop.js",
    "dist/grammarForge.js", "dist/grammar-forge.manifest.json",
    "reaction-forge.json", pin["output"],
])
archive("grammar-forge-types.zip", [
    *[str(path.relative_to(root)) for path in (root / "types").glob("*.d.ts")],
    *[str(path.relative_to(root)) for path in (root / "vendor/reaction-forge/types").rglob("*.d.ts")],
])
