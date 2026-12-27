"""Build a portable PING inbox and run its dependency-free entry point."""
from pathlib import Path
import hashlib
import json
import os
import stat
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parent
dist = root / 'dist'
dist.mkdir(exist_ok=True)
bundle = dist / 'PING.zip'
allowed = [
    'LICENSE', 'README.md', 'README.en.md', 'VERIFICATION.md', 'API.md',
    'AI-SETUP.md', 'package.json', 'package-lock.json', 'mcp.example.json',
    'Start PING.cmd', 'Start PING.command', 'ping.mjs',
    'docs/triage-zh.png', 'docs/triage-en.png',
    'src/actions.mjs', 'src/ci-evidence.mjs', 'src/config.mjs',
    'src/edits.schema.json', 'src/github.mjs', 'src/inbox.mjs',
    'src/local.mjs', 'src/programs.mjs', 'src/protocol.mjs', 'src/repair.mjs',
    'src/runners.mjs', 'src/service.mjs', 'src/triage.mjs',
    'web/app.js', 'web/index.html', 'web/setup.js', 'web/style.css',
]
version = json.loads((root/'package.json').read_text(encoding='utf8'))['version']
assert version == json.loads((root/'package-lock.json').read_text(encoding='utf8'))['version']
assert set(str(p.relative_to(root)).replace('\\','/') for d in ('web','src')
           for p in (root/d).rglob('*') if p.is_file()) <= set(allowed)
home = str(Path.home())
private = [s.encode() for s in (home, home.replace('\\','/'), home.replace('\\','\\\\'))]
with zipfile.ZipFile(bundle, 'w') as archive:
    for name in allowed:
        path = root / name
        assert path.resolve().is_relative_to(root) and not path.is_symlink()
        payload = path.read_bytes()
        if path.suffix != '.png':
            assert not any(v in payload for v in private), name
            payload = payload.replace(b'\r\n', b'\n')
            if path.suffix == '.cmd':
                payload = payload.replace(b'\n', b'\r\n')
        info = zipfile.ZipInfo('PING/' + name, (2026, 12, 27, 0, 0, 0))
        info.create_system = 3
        mode = 0o755 if name in ('Start PING.command','ping.mjs') else 0o644
        info.external_attr = (stat.S_IFREG | mode) << 16
        archive.writestr(info, payload, compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(bundle) as archive, tempfile.TemporaryDirectory(prefix='ping package ') as tmp:
    assert archive.testzip() is None
    assert archive.getinfo('PING/Start PING.command').external_attr >> 16 & 0o111
    assert len(archive.infolist()) == len(set(allowed))
    archive.extractall(tmp)
    folder = Path(tmp) / 'PING'
    env = {**os.environ, 'NODE_PATH':'', 'PING_HOME':tmp}
    output = subprocess.check_output(['node', 'ping.mjs', 'schema'], cwd=folder, env=env, timeout=30)
    tools = json.loads(output)
    assert len(tools) == 9 and any(t['name']=='ping_triage' and t['annotations']['readOnlyHint'] for t in tools)
    initialized = subprocess.check_output(['node','ping.mjs','mcp'], input=b'{"jsonrpc":"2.0","method":"initialize","id":1}\n', cwd=folder, env=env, timeout=30)
    assert json.loads(initialized)['result']['serverInfo']['version'] == version
digest = hashlib.sha256(bundle.read_bytes()).hexdigest()
(dist/'SHA256SUMS.txt').write_bytes((digest+'  PING.zip\n').encode('ascii'))
print('PING', version, len(allowed), 'entries, CLI and MCP verified', digest)
