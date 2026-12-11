import datetime as dt
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('pages', Path(__file__).parents[1] / 'scripts/build-pages.py')
pages = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pages)
SHA = 'a' * 40


class PagesBuild(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.source = self.root / 'source'
        self.output = self.root / 'site'
        for name in pages.REQUIRED:
            self.write(name, '<!doctype html><html><head></head><body></body></html>' if name.endswith('.html') else '{}\n')

    def write(self, name, data):
        path = self.source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(data)
        return path

    def build(self, **kwargs):
        return pages.build(self.source, self.output, SHA, dt.date(2026, 12, 11), **kwargs)

    def test_archive_boundary_and_source_preservation(self):
        old = self.write('data/vail/lifts/2026-11-10.ndjson', '{"timestamp":"old"}\n')
        current = self.write('data/vail/terrain/2026-11-11.json', '{ "n": 1234567890123456789 }\n')
        summary = self.write('data/vail/seasons/2025-2026/report.json', '{"archive":true}\n')
        manifest = self.build()
        self.assertEqual(manifest['archivedFiles'], 1)
        self.assertEqual(old.read_text(), '{"timestamp":"old"}\n')
        self.assertFalse((self.output / old.relative_to(self.source)).exists())
        for path in [current, summary]:
            self.assertEqual(path.read_bytes(), (self.output / path.relative_to(self.source)).read_bytes())
        self.assertEqual(manifest['cutoff'], '2026-11-11')
        self.assertIn(SHA, manifest['rawBase'])

    def test_html_routing_precedes_readers_and_excludes_server_code(self):
        self.write('data/vail/snow.html', '<HTML><HEAD><script>fetch("snow/latest.json")</script></HEAD></HTML>')
        self.write('hetzner/config.json', '{"not":"public"}')
        self.build()
        html = (self.output / 'data/vail/snow.html').read_text()
        self.assertLess(html.index('../archive-routing.js'), html.index('fetch('))
        self.assertFalse((self.output / 'hetzner').exists())
        self.assertIn('location.replace', (self.output / '404.html').read_text())

    def test_oversize_build_fails_before_upload(self):
        with self.assertRaisesRegex(ValueError, 'safety limit'):
            self.build(max_bytes=10)

    def test_incomplete_checkout_rejected(self):
        (self.source / 'data/coverage.json').unlink()
        with self.assertRaisesRegex(ValueError, 'complete checkout'):
            self.build()
        self.assertFalse(self.output.exists())

    def test_symlinks_rejected(self):
        (self.source / 'data/link.json').symlink_to(self.source / 'config.json')
        with self.assertRaisesRegex(ValueError, 'Symlinks'):
            self.build()

    def test_existing_output_never_removed(self):
        self.output.mkdir()
        with self.assertRaisesRegex(ValueError, 'already exist'):
            self.build()
