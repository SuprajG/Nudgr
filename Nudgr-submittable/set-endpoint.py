"""Set the extension's deployed consumer Worker URL and matching host permission."""
import json, sys
from pathlib import Path
from urllib.parse import urlsplit
if len(sys.argv)!=2: raise SystemExit('Usage: python3 set-endpoint.py https://your-consumer-worker.example/generate')
u=urlsplit(sys.argv[1]);
if u.scheme!='https' or not u.hostname or u.username or u.password or u.query or u.fragment or u.path not in ('','/','/generate'):
    raise SystemExit('Enter an HTTPS Worker origin or /generate URL, without credentials or query strings.')
origin=f'{u.scheme}://{u.netloc}'
base=Path(__file__).resolve().parent/'extension'
(base/'config.js').write_text('// Consumer Worker endpoint.\nconst NUDGR_API_URL='+json.dumps(origin+'/generate')+';\n')
p=base/'manifest.json';d=json.loads(p.read_text());d['host_permissions']=[origin+'/*'];p.write_text(json.dumps(d,indent=2)+'\n')
print('Endpoint set:',origin+'/generate')
