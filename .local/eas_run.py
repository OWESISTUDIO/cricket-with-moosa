import os, subprocess, sys
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import dynamic_credential_entry
entry = dynamic_credential_entry("custom.expo")
env = dict(os.environ)
env["EXPO_TOKEN"] = str(entry["surrogate"]).strip()
env["CI"] = "1"
r = subprocess.run(["npx", "-y", "eas-cli@latest"] + sys.argv[1:], cwd="/home/hatch/workspace/repos/cwm-fixes", env=env)
sys.exit(r.returncode)
