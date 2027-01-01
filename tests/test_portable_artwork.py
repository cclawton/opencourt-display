import base64
import hashlib
import io
import json
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse

from test_player_supervisor import PLAYER, SCRIPT_PATH


class Response(io.BytesIO):
    def __init__(self, payload, headers=None):
        super().__init__(payload)
        self.headers = headers or {}
        self.status = 200


class PortableArtworkTests(unittest.TestCase):
    def test_fresh_surrogate_launches_verified_replacement_keeps_it_after_rejection(self):
        image = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOQDOwBAAF9APfUDX6LAAAAAElFTkSuQmCC')
        settings = {'deviceId': 'fixture-tv', 'configUrl': 'https://control.example.test/config',
                    'statusUrl': 'https://control.example.test/status', 'statusToken': 'fixture-token'}
        image_url = 'https://assets.example.test/display-assets/legacy-image/replacement.png'
        baseline = {'schemaVersion': 1, 'deviceId': settings['deviceId'], 'revision': 1,
                    'source': {'type': 'google_slides', 'url': 'https://docs.google.com/presentation/d/fixture/preview'}}
        migrated = {**baseline, 'revision': 2, 'source': {
            'type': 'image', 'url': image_url, 'mimeType': 'image/png', 'byteSize': len(image),
            'expectedWidth': 1, 'expectedHeight': 1, 'sha256': hashlib.sha256(image).hexdigest()}}
        for unavailable in [
            {'type': 'image', 'url': 'not-provisioned.png'},
            {**migrated['source'], 'url': image_url.replace('replacement', 'missing')},
            {**migrated['source'], 'url': image_url.replace('replacement', 'bad-size'), 'byteSize': len(image) + 1},
            {**migrated['source'], 'url': image_url.replace('replacement', 'bad-digest'), 'sha256': 'a' * 64},
            {**migrated['source'], 'url': image_url.replace('replacement', 'bad-width'), 'expectedWidth': 2},
        ]:
            with self.subTest(unavailable=unavailable), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                path, assets = root / 'device-config.json', root / 'assets'
                shutil.copyfile(SCRIPT_PATH.with_name('player.html'), root / 'player.html')
                PLAYER.write_config_atomically(baseline, path)
                self.assertFalse(assets.exists())
                candidates = iter([migrated, {**baseline, 'revision': 3, 'source': unavailable}])
                heartbeats, requests = [], []
                stop = mock.Mock()
                stop.is_set.side_effect = lambda: requests.count(settings['configUrl']) >= 2
                browser = mock.Mock()
                browser.poll.return_value = None

                def open_request(request, timeout):
                    url = request.full_url
                    requests.append(url)
                    if url == settings['configUrl']:
                        candidate = next(candidates)
                        return Response(json.dumps(candidate).encode(), {'ETag': str(candidate['revision'])})
                    if url == settings['statusUrl']:
                        self.assertEqual(request.get_header('Authorization'), 'Bearer fixture-token')
                        heartbeats.append(json.loads(request.data))
                        return Response(b'')
                    if url.endswith('/missing.png'):
                        raise HTTPError(url, 404, 'Not Found', None, io.BytesIO())
                    self.assertIn(url, [image_url, unavailable['url']])
                    return Response(image, {'Content-Type': 'image/png'})

                original_load = PLAYER.load_config

                def latest_config():
                    return original_load(path)

                def persist(candidate):
                    return original_write(candidate, path)

                original_write = PLAYER.write_config_atomically
                with mock.patch.multiple(PLAYER, CONTENT_DIR=root, ASSET_DIR=assets, STOP=stop), \
                     mock.patch.object(PLAYER.signal, 'signal'), mock.patch.object(PLAYER, 'load_config', latest_config), \
                     mock.patch.object(PLAYER, 'write_config_atomically', persist), \
                     mock.patch.object(PLAYER, 'load_remote_settings', return_value=settings), \
                     mock.patch.object(PLAYER, 'device_diagnostics', return_value={}), \
                     mock.patch.object(PLAYER, 'stop_browser'), \
                     mock.patch.object(PLAYER, 'urlopen', side_effect=open_request), \
                     mock.patch.object(PLAYER.subprocess, 'Popen', return_value=browser) as launch:
                    self.assertEqual(PLAYER.main(), 0)
                    self.assertEqual(launch.call_count, 2)  # bootstrap and migrated; never rejected
                    query = parse_qs(urlparse(launch.call_args.args[0][-1]).query)
                    self.assertEqual(query['revision'], ['2'])
                    self.assertEqual(requests.count(image_url), 1)
                    self.assertEqual(list(assets.iterdir()), [root / query['image'][0]])
                    self.assertEqual((root / query['image'][0]).read_bytes(), image)
                    self.assertEqual(latest_config(), migrated)
                    self.assertEqual(heartbeats[-1], {'revision': 2, 'rejectedRevision': 3})
                    with mock.patch.object(PLAYER, 'urlopen', side_effect=AssertionError('offline cache must not fetch')):
                        self.assertEqual(PLAYER.target_url(latest_config()), launch.call_args.args[0][-1])
