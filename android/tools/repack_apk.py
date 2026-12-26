"""
Rebuild an APK zip with two corrections that aapt2 + .NET on Windows get wrong:

1. Entry names: aapt2 writes asset paths with backslashes on Windows
   ("assets/www\\app.js"). Android's AssetManager looks names up literally by
   '/', so those entries are unreachable and the WebView loads a blank page.

2. resources.arsc must be STORED, not deflated: apps targeting API 30+ are
   rejected at install time with INSTALL_FAILED_VERIFICATION_FAILURE otherwise.

Usage: python repack_apk.py <in.apk> <out.apk> <classes.dex>
"""

import sys
import zipfile

# Fixed timestamp keeps builds byte-reproducible and avoids the 1980 clamp issues.
EPOCH = (1980, 1, 1, 0, 0, 0)


def make_info(name: str) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(name, date_time=EPOCH)
    info.external_attr = 0o644 << 16
    return info


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__)
        return 2

    src, dst, dex_path = sys.argv[1], sys.argv[2], sys.argv[3]

    renamed = 0
    with zipfile.ZipFile(src, "r") as zin, zipfile.ZipFile(dst, "w") as zout:
        for item in zin.infolist():
            if item.filename.endswith("/"):
                continue

            name = item.filename.replace("\\", "/")
            if name != item.filename:
                renamed += 1

            data = zin.read(item.filename)
            info = make_info(name)
            # resources.arsc must stay uncompressed for targetSdk >= 30.
            info.compress_type = (
                zipfile.ZIP_STORED if name == "resources.arsc" else zipfile.ZIP_DEFLATED
            )
            zout.writestr(info, data)

        with open(dex_path, "rb") as f:
            dex = f.read()
        info = make_info("classes.dex")
        info.compress_type = zipfile.ZIP_DEFLATED
        zout.writestr(info, dex)

    print(f"repacked: {renamed} entry name(s) normalized")
    return 0


if __name__ == "__main__":
    sys.exit(main())
