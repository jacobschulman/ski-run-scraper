#!/usr/bin/env python3
"""Build a bounded Pages site without changing or deleting source observations."""
import argparse
import datetime as dt
import json
import os
from pathlib import Path
import re
import shutil

ROOTS = ('index.html', 'main.css', 'config.json', 'dashboards', 'data', 'resources', 'lib')
REQUIRED = ('index.html', 'config.json', 'dashboards/resort-overview.html', 'data/resort.js', 'data/manifest.json')
DATA_BASE = 'https://raw.githubusercontent.com/jacobschulman/ski-run-scraper/main/'
MAX_BYTES = 50_000_000  # Leave headroom below Pages' 1 GB published-site limit.


def resort_pages(output, resorts):
    # Use one routed template for each standard report. The checked-in copies
    # predate several resorts and are not the source of truth for Pages.
    keys = {r['key'] for r in resorts}
    added = 0
    for key in sorted(keys):
        if not re.fullmatch(r'[a-z0-9-]+', key):
            raise ValueError(f'Invalid resort key: {key}')
        for page in ('grooming.html', 'snow.html'):
            target = output / 'data' / key / page
            target.parent.mkdir(parents=True, exist_ok=True)
            added += not target.exists()
            shutil.copyfile(output / 'data' / '_templates' / page, target)
    # Keep old index bookmarks working, including any selected date.
    legacy = {'hiddenvalleypa': 'hiddenvalley', 'madriver': 'madrivermountain',
              'wilmotmountain': 'wilmot'}
    for old, key in legacy.items():
        if key not in keys or old in keys:
            continue
        target = output / 'data' / old / 'grooming.html'
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f'../{key}/grooming.html'
        target.write_text(f'<!doctype html><meta charset="utf-8"><title>Grooming report</title>'
                          f'<a href="{url}">Grooming report</a>'
                          f'<script>location.replace("{url}" + location.search + location.hash)</script>')
        added += 1
    return added


def build(source, output, revision, max_bytes=MAX_BYTES):
    source, output = Path(source).resolve(), Path(output).resolve()
    if not re.fullmatch(r'[0-9a-f]{40}', revision):
        raise ValueError('An immutable 40-character Git commit is required')
    if output.exists():
        raise ValueError('Output must not already exist')
    if source == output or output in source.parents:
        raise ValueError('Output cannot contain the source tree')
    for path in REQUIRED:
        if not (source / path).is_file():
            raise ValueError(f'Missing required site file: {path}; use a complete checkout')
    excluded, published = 0, 0
    output.mkdir(parents=True)
    for root in ROOTS:
        start = source / root
        if not start.exists():
            continue
        paths = sorted(start.rglob('*')) if start.is_dir() else [start]
        for path in paths:
            if path.is_symlink():
                raise ValueError(f'Symlinks are not allowed: {path}')
            if not path.is_file():
                continue
            relative = path.relative_to(source).as_posix()
            if any(part.startswith('.') for part in path.relative_to(source).parts):
                continue
            if relative.startswith('data/') and path.suffix in ('.json', '.ndjson') and relative != 'data/manifest.json':
                excluded += 1
                continue
            target = output / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if path.suffix == '.html':
                html = path.read_text()
                if relative == 'data/index.html':
                    html = html.replace('https://jacobschulman.github.io/ski-run-scraper/data/', DATA_BASE + 'data/')
                script = os.path.relpath(output / 'data/repository-data.js', target.parent).replace(os.sep, '/')
                tag = f'<script src="{script}"></script>'
                # Install routing before inline scripts or existing data readers run.
                html, count = re.subn(r'(<head\b[^>]*>)', lambda m: m[0] + tag, html, count=1, flags=re.I)
                if not count:
                    html = tag + html
                target.write_text(html)
            else:
                shutil.copyfile(path, target)
            published += 1
    resorts = json.loads((output / 'config.json').read_text()).get('resorts', [])
    published += resort_pages(output, resorts)
    routing = Path(__file__).with_name('pages-data-routing.js').read_text()
    config = {'dataBase': DATA_BASE, 'timezones': {r['key']: r['timezone'] for r in resorts}}
    (output / 'data/repository-data.js').write_text('window.SKI_DATA_CONFIG = ' + json.dumps(config) + ';\n' + routing)
    # Old data bookmarks open the original record in the repository. API consumers
    # use dataBase directly: Pages cannot issue server-side redirects.
    (output / '404.html').write_text('<!doctype html><html><head><meta charset="utf-8"><title>Record not found</title>'
        '<script src="/ski-run-scraper/data/repository-data.js"></script></head><body>'
        '<p>Record not found. <a href="/ski-run-scraper/">Resort dashboard</a></p>'
        '<script>const target=SkiData.url(location.href);if(target!==location.href)location.replace(target);</script></body></html>')
    (output / '.nojekyll').touch()
    size = sum(p.stat().st_size for p in output.rglob('*') if p.is_file())
    manifest = {'dataBase': DATA_BASE, 'commit': revision, 'builtAt': dt.datetime.now(dt.timezone.utc).isoformat(),
                'publishedFiles': published, 'excludedDataFiles': excluded, 'contentBytes': size}
    (output / 'deployment.json').write_text(json.dumps(manifest, indent=2) + '\n')
    if size + (output / 'deployment.json').stat().st_size > max_bytes:
        raise ValueError(f'Pages payload exceeds {max_bytes:,}-byte safety limit: {size:,} bytes')
    print(json.dumps(manifest, indent=2))
    return manifest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', default='.')
    parser.add_argument('--output', default='_site')
    parser.add_argument('--revision', required=True)
    args = parser.parse_args()
    build(args.source, args.output, args.revision)
