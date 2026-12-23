#!/usr/bin/env python3
"""Jira intake overlay (Matar, 12-09): a DEMO issue with label <label> in status "In Progress" files a work item on the
line through the org's hosted Jira integration `jira` (getport.atlassian.net, OAuth, so .self is api.atlassian.com and
source_url is set explicitly). Replaces any commented-out intake block. Usage: intake.py <line.yaml> <label>"""
import re, sys
out, label = sys.argv[1:]
s = open(out).read()
s = re.sub(r"(?:# Keep intake queries[^\n]*\n)?(?:# Optional: auto-file[^\n]*\n)?# intake:\n(?:#[^\n]*\n)*\n?", "", s)
assert "\nintake:" not in s and "\nline:\n" in s, "intake overlay: unexpected layout"
block = f"""# Jira intake: move a DEMO issue to "In Progress" with label {label} to file it on this line (one label per line).
intake:
  - type: jira
    installation_id: jira
    query: '.fields.project.key == "DEMO" and any(.fields.labels[]?; . == "{label}") and .fields.status.name == "In Progress"'
    jql: 'project = DEMO AND labels = {label} AND status = "In Progress"'
    source_url: '"https://getport.atlassian.net/browse/" + .key'

"""
s = s.replace("\nline:\n", "\n" + block + "line:\n", 1)
s = s.replace("\n# Regenerate with ./render.sh", f"\n# Overlay (intake): Jira label {label} + status In Progress.\n# Regenerate with ./render.sh", 1)
open(out, "w").write(s)
