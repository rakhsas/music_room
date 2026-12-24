
#!/usr/bin/env bash
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"

# Android emulator accesses host through 10.0.2.2
ANDROID_API="http://10.0.2.2:8000/"
WEB_API="http://localhost:8000/api"

echo "Updating API URLs..."

# Update root .env
python3 - "$ROOT/.env" "$ANDROID_API" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
url = sys.argv[2]

if not path.exists():
    raise SystemExit(f"Missing file: {path}")

lines = path.read_text().splitlines()
result = []
updated = False

for line in lines:
    if line.startswith("DEFAULT_API_URL="):
        if not updated:
            result.append(f"DEFAULT_API_URL={url}")
            updated = True
    else:
        result.append(line)

if not updated:
    result.append(f"DEFAULT_API_URL={url}")

path.write_text("\n".join(result) + "\n")
PY

# Update web/.env
python3 - "$ROOT/web/.env" "$WEB_API" <<'PY'
import sys
from pathlib import Path

path = Path(sys.argv[1])
url = sys.argv[2]

lines = path.read_text().splitlines() if path.exists() else []
result = []
updated = False

for line in lines:
    if line.startswith("NEXT_PUBLIC_API_URL="):
        if not updated:
            result.append(f"NEXT_PUBLIC_API_URL={url}")
            updated = True
    else:
        result.append(line)

if not updated:
    result.append(f"NEXT_PUBLIC_API_URL={url}")

path.parent.mkdir(parents=True, exist_ok=True)
path.write_text("\n".join(result) + "\n")
PY

echo "API URLs updated successfully!"
echo "Android API: $ANDROID_API"
echo "Web API:     $WEB_API"
