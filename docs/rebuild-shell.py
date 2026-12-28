"""Refresh the atomic offline app shell after changes to CSS, JS or boot catalogue.
Run from any directory: python3 docs/rebuild-shell.py
The marked blocks in index.html are generated; edit their original source files.
"""
import json
from pathlib import Path
root=Path(__file__).resolve().parent
path=root/"index.html"
html=path.read_text(encoding="utf-8")
def replace(which, content):
    global html
    start=f"<!-- UQ-INLINE-{which}:START -->"
    end=f"<!-- UQ-INLINE-{which}:END -->"
    a=html.index(start)+len(start)
    b=html.index(end,a)
    html=html[:a]+"\n"+content+"\n"+html[b:]
style=(root/"style.css").read_text(encoding="utf-8")
assert "</style" not in style.lower()
replace("STYLE","<style>\n"+style+"\n</style>")
data=[]
for id,name in [("uq-meta","meta.json"),("uq-reciters","reciters.json"),("uq-extra","enigma2-v1.json")]:
    value=json.loads((root/"data"/name).read_text(encoding="utf-8"))
    encoded=json.dumps(value,ensure_ascii=False,separators=(",",":")).replace("<","\\u003c")
    data.append(f'<script type="application/json" id="{id}">{encoded}</script>')
replace("DATA","\n".join(data))
scripts=[]
for name in ["prayer-calc.js","royal-card.js","offline-audio.js","app.js"]:
    code=(root/name).read_text(encoding="utf-8")
    assert "</script" not in code.lower(), name
    scripts.append('<script>\n'+code+'\n</script>')
replace("JS","\n".join(scripts))
path.write_text(html,encoding="utf-8")
