"""Stamps a new version of the web app so installed copies pick it up by themselves.

    python release.py          next build number
    python release.py --same   keep the number, only refresh version.json

It sets BUILD in index.html and VERSION in sw.js, and writes version.json with the build number and the
SHA-256 of index.html as git stores it. Then: commit, push. The Android app checks version.json, downloads
index.html, compares the checksum, and switches to it. The web app updates through its service worker.
"""
import hashlib, io, json, re, sys, datetime

html = io.open('index.html', encoding='utf-8', newline='').read().replace('\r\n', '\n')
m = re.search(r'const BUILD = (\d+);', html)
build = int(m.group(1)) + (0 if '--same' in sys.argv else 1)
html = html[:m.start()] + 'const BUILD = %d;' % build + html[m.end():]
io.open('index.html', 'w', encoding='utf-8', newline='\n').write(html)

sw = io.open('sw.js', encoding='utf-8', newline='').read().replace('\r\n', '\n')
sw, n = re.subn(r"const VERSION = 'seder-v\d+';", "const VERSION = 'seder-v%d';" % build, sw)
assert n == 1, 'VERSION not found in sw.js'
io.open('sw.js', 'w', encoding='utf-8', newline='\n').write(sw)

info = {'v': build, 'sha256': hashlib.sha256(html.encode('utf-8')).hexdigest(), 'date': datetime.date.today().isoformat()}
io.open('version.json', 'w', encoding='utf-8', newline='\n').write(json.dumps(info) + '\n')
print('build', build, info['sha256'][:12])
