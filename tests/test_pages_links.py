"""Exercise the built Pages artifact, including generated per-resort routes."""
from html.parser import HTMLParser
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).parents[1]
spec = importlib.util.spec_from_file_location('pages', ROOT / 'scripts/build-pages.py')
pages = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pages)


class Cards(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        link = dict(attrs)
        if tag == 'a' and 'resort-card' in link.get('class', '').split():
            self.links.append(link['href'])


class ReportLinks(unittest.TestCase):
    def test_built_site_covers_each_resort_once_and_preserves_old_bookmarks(self):
        with tempfile.TemporaryDirectory() as tmp:
            site = Path(tmp) / 'site'
            pages.build(ROOT, site, 'a' * 40)
            keys = {r['key'] for r in json.loads((site / 'config.json').read_text())['resorts']}
            data = site / 'data'
            self.assertIn('"telluride": "America/Denver"', (data / 'repository-data.js').read_text())
            cards = Cards()
            cards.feed((data / 'index.html').read_text())
            self.assertCountEqual(cards.links, [key + '/grooming.html' for key in keys])
            for key in keys:
                for page in ('grooming', 'snow', 'trails', 'lifts', 'trail', 'lift'):
                    route = data / key / (page + '.html')
                    self.assertTrue(route.is_file(), str(route))
                    self.assertIn('src="../repository-data.js"', route.read_text())
            for old, current in [('hiddenvalleypa', 'hiddenvalley'), ('madriver', 'madrivermountain'),
                                 ('wilmotmountain', 'wilmot')]:
                html = (data / old / 'grooming.html').read_text()
                self.assertIn('../' + current + '/grooming.html', html)
                self.assertIn('location.search + location.hash', html)
