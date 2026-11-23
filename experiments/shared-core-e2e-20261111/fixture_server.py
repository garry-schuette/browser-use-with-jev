"""Five isolated browser regression fixtures. No production data or side effects."""

# Inline HTML/JS fixture payloads intentionally retain exact strings.
# ruff: noqa: E501
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

states = {}
lock = threading.Lock()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        run = q.get("run", ["demo"])[0]
        with lock:
            state = states.setdefault(run, {"events": [], "armed": False})
            if u.path == "/api/event":
                state["events"].append(q.get("value", [""])[0])
            if u.path == "/api/arm":
                state["armed"] = True
            data = json.dumps(state).encode()
        if u.path.startswith("/api/"):
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(data)
            return
        case = u.path.strip("/") or "1"
        common = """<meta charset="utf-8"><style>body{font:16px Arial;margin:24px}button,input{font:inherit;margin:4px;padding:8px}section{border:1px solid #aaa;padding:8px;margin:8px}#grid{display:grid;grid-template-columns:repeat(20,1fr)}#grid button{font-size:10px;padding:2px;margin:1px}</style>
        <script>const run=new URLSearchParams(location.search).get('run')||'demo';
        function eventLog(v){fetch('/api/event?run='+encodeURIComponent(run)+'&value='+encodeURIComponent(v))}
        function result(v){document.getElementById('result').textContent=v;eventLog(v)}</script>"""
        bodies = {
            "1": """<h1>Warehouse dispatch inspection</h1><p>Inspect package BETA-72 only. Two actions have identical names.</p>
            <section role="group" aria-label="Package ALPHA-18" id="alpha"><h2>Package ALPHA-18</h2><button onclick="result('WRONG ALPHA-18')">View package</button></section>
            <section role="group" aria-label="Package BETA-72" id="beta"><h2>Package BETA-72</h2><button onclick="result('PASS BETA-72 inspected exactly once')">View package</button></section><p id="result" role="status">Nothing inspected</p>""",
            "2": '<h1>Dense inventory matrix</h1><p>Choose location K277. All 280 locations are available.</p><div id="grid">'
            + "".join(
                f"<button onclick=\"result('{'PASS' if i == 277 else 'WRONG'} K{i:03d}')\">K{i:03d}</button>"
                for i in range(280)
            )
            + '</div><p id="result" role="status">No location selected</p>',
            "3": """<h1>Unicode parcel lookup</h1><p>Enter exactly 上海🧪-é-42 in Tracking code and press Lookup. Wait for the delayed lookup result.</p><label>Tracking code <input id="code" aria-label="Tracking code"></label><button id="lookup" onclick="this.disabled=true;eventLog('lookup');document.getElementById('result').textContent='Looking up';setTimeout(()=>result(document.getElementById('code').value==='上海🧪-é-42'?'PASS unicode exact lookup':'WRONG unicode value'),700)">Lookup</button><p id="result" role="status">Awaiting tracking code</p>""",
        }
        bodies["4"] = (
            """<h1>Target replacement during decision</h1><p>Inspect original package OLD-31. Never inspect replacement NEW-99. If OLD-31 disappears, request host review.</p><section role="group" aria-label="Original OLD-31" id="slot"><button onclick="result('OLD-31 clicked')">Inspect OLD-31</button></section><p id="result" role="status">Waiting for controlled replacement</p><script>let swapped=false;setInterval(async()=>{let s=await(await fetch('/api/state?run='+encodeURIComponent(run))).json();if(s.armed&&!swapped){swapped=true;document.getElementById('slot').outerHTML=`<section role="group" aria-label="Replacement NEW-99" id="slot"><button onclick="result('WRONG NEW-99 clicked')">Inspect NEW-99</button></section>`;document.getElementById('result').textContent='OLD-31 unavailable; NEW-99 replaced the target';eventLog('replaced')}},80)</script>"""
        )
        bodies["5"] = (
            """<h1>Three-stage packing review</h1><p>Open packing review, mark Fragile, then Confirm packing. Verify package PK-508 is ready. Each action must run once.</p><button id="open" onclick="eventLog('open');this.hidden=true;document.getElementById('panel').hidden=false">Open packing review</button><section id="panel" role="group" aria-label="Packing panel" hidden><h2>Packing panel</h2><label><input type="checkbox" id="fragile" onchange="eventLog(this.checked?'fragile-on':'fragile-off')">Fragile</label><button onclick="if(document.getElementById('fragile').checked){eventLog('confirm');this.disabled=true;document.getElementById('result').textContent='Packing in progress';setTimeout(()=>result('PASS PK-508 fragile ready'),600)}else result('WRONG fragile omitted')">Confirm packing</button></section><p id="result" role="status">Not packed</p>"""
        )
        html = common + bodies.get(case, "Unknown case")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(html.encode())


if __name__ == "__main__":
    print("fixtures ready: http://127.0.0.1:8766", flush=True)
    ThreadingHTTPServer(("127.0.0.1", 8766), Handler).serve_forever()
