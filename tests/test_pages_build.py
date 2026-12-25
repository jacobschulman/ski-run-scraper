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

        self.write('data/index.json', '{"resorts":{"vail":{"name":"Vail"}}}')

    def test_native_directory_is_published_without_modifying_source(self):
        original = {'resorts': {'vail': {'name': 'Vail', 'files': ['2026-12-25.json'],
                    'dataCapabilities': {'liftStatusAvailable': False, 'snowReportAvailable': True}}}}
        path = self.write('data/index.json', json.dumps(original))
        self.write('data/coverage.json', json.dumps({'resorts': {'vail': {'capabilities': {
            'lifts': {'status': 'accepted'}, 'snow': {'status': 'unavailable'}}}}}))
        self.build()
        resort = json.loads((self.output / 'data/index.json').read_text())['resorts']['vail']
        self.assertTrue(resort['dataCapabilities']['liftStatusAvailable'])
        self.assertTrue(resort['dataCapabilities']['snowReportAvailable'])
        self.assertEqual(resort['files'], ['2026-12-25.json'])
        self.assertEqual(json.loads(path.read_text()), original)
        self.assertFalse((self.output / 'data/coverage.json').exists())

    def test_empty_directory_fails_before_upload(self):
        self.write('data/index.json', '{"resorts":{}}')
        with self.assertRaisesRegex(ValueError, 'directory entries'):
            self.build()

    def write(self, name, data):
        path = self.source / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(data)
        return path

    def build(self, **kwargs):
        return pages.build(self.source, self.output, SHA, **kwargs)

    def test_data_stays_in_repository_and_manifest_stays_on_pages(self):
        records = [
            self.write('data/vail/lifts/2026-11-10.ndjson', '{"timestamp":"old"}\n'),
            self.write('data/vail/terrain/2026-12-11.json', '{ "n": 1234567890123456789 }\n'),
            self.write('data/vail/seasons/2025-2026/report.json', '{"archive":true}\n'),
            self.write('data/latest.json', '{"current":true}\n'),
        ]
        original = [path.read_bytes() for path in records]
        manifest = self.build()
        self.assertEqual(manifest['excludedDataFiles'], 4)
        for path, content in zip(records, original):
            self.assertEqual(path.read_bytes(), content)
            self.assertFalse((self.output / path.relative_to(self.source)).exists())
        self.assertEqual((self.output / 'data/manifest.json').read_bytes(), (self.source / 'data/manifest.json').read_bytes())
        self.assertTrue(manifest['dataBase'].endswith('/main/'))
        self.assertEqual(manifest['commit'], SHA)

    def test_html_routing_precedes_readers_and_excludes_server_code(self):
        self.write('data/vail/snow.html', '<HTML><HEAD><script>fetch("snow/latest.json")</script></HEAD></HTML>')
        self.write('hetzner/config.json', '{"not":"public"}')
        self.build()
        html = (self.output / 'data/vail/snow.html').read_text()
        self.assertLess(html.index('../repository-data.js'), html.index('fetch('))
        self.assertFalse((self.output / 'hetzner').exists())
        self.assertIn('location.replace', (self.output / '404.html').read_text())

    def test_oversize_build_fails_before_upload(self):
        with self.assertRaisesRegex(ValueError, 'safety limit'):
            self.build(max_bytes=10)

    def test_incomplete_checkout_rejected(self):
        (self.source / 'data/manifest.json').unlink()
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
