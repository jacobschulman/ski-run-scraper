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
REQUIRED = ('index.html', 'config.json', 'dashboards/resort-overview.html',
            'data/index.json', 'data/latest.json', 'data/latest-snow.json', 'data/coverage.json')
DATED = re.compile(r'^data/(?:.*/)?(\d{4}-\d{2}-\d{2})\.(?:json|ndjson)$')
MAX_BYTES = 750_000_000  # Leave headroom below Pages' 1 GB published-site limit.


def build(source, output, revision, today=None, max_bytes=MAX_BYTES):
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
    today = today or dt.datetime.now(dt.timezone.utc).date()
    cutoff = (today - dt.timedelta(days=30)).isoformat()
    archived, published = 0, 0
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
            date = DATED.fullmatch(relative)
            if date and date[1] < cutoff:
                archived += 1
                continue
            target = output / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            if path.suffix == '.html':
                html = path.read_text()
                script = os.path.relpath(output / 'data/archive-routing.js', target.parent).replace(os.sep, '/')
                tag = f'<script src="{script}"></script>'
                # Install routing before inline scripts or existing data readers run.
                html, count = re.subn(r'(<head\b[^>]*>)', lambda m: m[0] + tag, html, count=1, flags=re.I)
                if not count:
                    html = tag + html
                target.write_text(html)
            else:
                shutil.copyfile(path, target)
            published += 1
    routing = Path(__file__).with_name('pages-archive-routing.js').read_text()
    config = {'cutoff': cutoff, 'rawBase': f'https://raw.githubusercontent.com/jacobschulman/ski-run-scraper/{revision}/'}
    (output / 'data/archive-routing.js').write_text('window.SKI_ARCHIVE_CONFIG = ' + json.dumps(config) + ';\n' + routing)
    # Navigating an old bookmark still opens its original raw record. API consumers
    # should use rawBase directly: Pages cannot issue server-side redirects.
    (output / '404.html').write_text('<!doctype html><html><head><meta charset="utf-8"><title>Record not found</title>'
        '<script src="/ski-run-scraper/data/archive-routing.js"></script></head><body>'
        '<p>Record not found. <a href="/ski-run-scraper/">Resort dashboard</a></p>'
        '<script>const target=SkiArchive.url(location.href);if(target!==location.href)location.replace(target);</script></body></html>')
    (output / '.nojekyll').touch()
    size = sum(p.stat().st_size for p in output.rglob('*') if p.is_file())
    manifest = {**config, 'commit': revision, 'builtAt': dt.datetime.now(dt.timezone.utc).isoformat(),
                'publishedFiles': published, 'archivedFiles': archived, 'contentBytes': size}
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
