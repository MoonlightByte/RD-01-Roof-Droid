"""Generate an owner-held key once, or derive only its public verification header."""
from pathlib import Path
import os
import sys
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

def load(path):
    if path.is_symlink() or path.stat().st_mode & 0o077 or path.stat().st_uid != os.getuid():
        raise ValueError("Owner-only private key required")
    return Ed25519PrivateKey.from_private_bytes(path.read_bytes())

if __name__=="__main__":
    mode, name, directory = sys.argv[1:]
    path = Path(name).absolute()
    if Path(__file__).resolve().parents[1] in path.resolve().parents:
        raise SystemExit("Keep signing keys outside the project")
    if mode == "init":
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with os.fdopen(os.open(path, os.O_WRONLY|os.O_CREAT|os.O_EXCL, 0o600),"wb") as f:
            f.write(Ed25519PrivateKey.generate().private_bytes_raw())
    elif mode != "header":
        raise SystemExit("Use init or header")
    key = load(path).public_key().public_bytes_raw()
    out = Path(directory)
    out.mkdir(parents=True, exist_ok=True)
    (out/"release_key.hpp").write_text("static constexpr unsigned char release_key[32]={"+",".join(map(str,key))+"};\n")
    (out/"public.hex").write_text(key.hex()+"\n")
