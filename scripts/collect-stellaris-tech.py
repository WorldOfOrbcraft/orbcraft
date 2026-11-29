"""Compatibility entry point for the native Stellaris collector."""
from pathlib import Path
import subprocess
import sys

if __name__ == "__main__":
    tool = Path(__file__).resolve().parents[1] / "tools/stellaris/main.go"
    sys.exit(subprocess.call(["go", "run", str(tool), *sys.argv[1:]]))
