# Renders PRIVACY.md into docs/privacy.html, reusing the header and footer of docs/index.html.
# Run after any change to PRIVACY.md:  python3 scripts/build-privacy-page.py
import html, os, re
root = os.path.join(os.path.dirname(__file__), '..')
REPO = 'https://github.com/atmosfree/esote-image-saver/blob/main/'

def inline(s):
    s = html.escape(s, quote=False)
    s = re.sub(r'\*\*(.+?)\*\*', r'<strong>\1</strong>', s)
    s = re.sub(r'`(.+?)`', r'<code>\1</code>', s)
    return re.sub(r'\[(.+?)\]\((.+?)\)', lambda m: f'<a href="{m.group(2) if m.group(2).startswith("http") else REPO + m.group(2)}">{m.group(1)}</a>', s)

lines = open(os.path.join(root, 'PRIVACY.md'), encoding='utf-8').read().splitlines()
out, i = [], 0
while i < len(lines):
    l = lines[i]
    if l.startswith('# '): out.append(f'<h1>{inline(l[2:])}</h1>')
    elif l.startswith('## '): out.append(f'<h2>{inline(l[3:])}</h2>')
    elif l.startswith('|'):
        rows = []
        while i < len(lines) and lines[i].startswith('|'):
            rows.append([c.strip() for c in lines[i].strip('|').split('|')]); i += 1
        out.append('<table><thead><tr>' + ''.join(f'<th scope="col">{inline(c)}</th>' for c in rows[0]) + '</tr></thead><tbody>'
                   + ''.join('<tr>' + ''.join(f'<td>{inline(c)}</td>' for c in r) + '</tr>' for r in rows[2:]) + '</tbody></table>')
        continue
    elif l.startswith('- '):
        items = []
        while i < len(lines) and lines[i].startswith('- '):
            items.append(f'<li>{inline(lines[i][2:])}</li>'); i += 1
        out.append('<ul>' + ''.join(items) + '</ul>'); continue
    elif l.strip(): out.append(f'<p>{inline(l)}</p>')
    i += 1

page = open(os.path.join(root, 'docs', 'index.html'), encoding='utf-8').read()
head = re.sub(r'<title>.*?</title>', '<title>Privacy policy · ESOTE Image Saver</title>', page.split('<div class="hero">')[0])
foot = '<footer>' + page.split('<footer>')[1]
with open(os.path.join(root, 'docs', 'privacy.html'), 'w', encoding='utf-8') as f:
    f.write(head + '<main class="wrap policy">\n' + '\n'.join(out) + '\n</main>\n' + foot)
print('docs/privacy.html written')
