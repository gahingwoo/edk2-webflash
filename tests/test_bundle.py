"""Tests of the channel choice in scripts/bundle-firmware.py.
    python3 -m unittest discover -s tests
"""
import gzip
import hashlib
import importlib.util
import json
import os
import shutil
import tempfile
import unittest

_path = os.path.join(os.path.dirname(__file__), '..', 'scripts', 'bundle-firmware.py')
_spec = importlib.util.spec_from_file_location('bundle', _path)
bundle = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bundle)


def rel(tag, pre=False, draft=False, id=1, **kw):
    return {'tag_name': tag, 'prerelease': pre, 'draft': draft, 'id': id, **kw}


# The releases of edk2-rk3576 on 2026-11-24, newest first as the API lists them.
REAL = [
    rel('ci', pre=True, id=9, name='CI build cbbb844 2026-11-24',
        body='Built from cbbb844608582bc7f0bd0f6a89d94e62e6872735 on 2026-11-24 by the build workflow on main.',
        target_commitish='cbbb844608582bc7f0bd0f6a89d94e62e6872735'),
    rel('0.4.1', id=8), rel('0.4.0', id=7), rel('0.3.0', id=6),
    rel('0.3.0-tspi3m.1', pre=True, id=5), rel('0.2.1', id=4),
]


class Versions(unittest.TestCase):
    def test_order(self):
        c = bundle.compare_versions
        self.assertGreater(c('0.4.1', '0.4.0'), 0)
        self.assertGreater(c('0.10.0', '0.9.9'), 0)
        self.assertGreater(c('0.4.1', '0.4.1-rc1'), 0)
        self.assertLess(c('0.4.1-rc1', '0.4.1-rc2'), 0)
        self.assertLess(c('0.4.1-rc.2', '0.4.1-rc.10'), 0)
        self.assertGreater(c('0.4.2-rc1', '0.4.1'), 0)
        self.assertEqual(c('v0.4.1', '0.4.1'), 0)


class Channels(unittest.TestCase):
    def test_real_releases(self):
        self.assertEqual(bundle.pick_release(REAL, 'stable')['tag_name'], '0.4.1')
        # The only pre-release is older than 0.4.1, so the newest is 0.4.1.
        self.assertEqual(bundle.pick_release(REAL, 'prerelease')['tag_name'], '0.4.1')
        self.assertEqual(bundle.pick_release(REAL, 'ci')['tag_name'], 'ci')

    def test_newer_prerelease(self):
        rs = REAL + [rel('0.5.0-rc1', pre=True, id=10)]
        self.assertEqual(bundle.pick_release(rs, 'stable')['tag_name'], '0.4.1')
        self.assertEqual(bundle.pick_release(rs, 'prerelease')['tag_name'], '0.5.0-rc1')

    def test_dash_without_flag_is_prerelease(self):
        rs = [rel('0.4.1'), rel('0.5.0-rc1')]
        self.assertEqual(bundle.pick_release(rs, 'stable')['tag_name'], '0.4.1')

    def test_by_version_not_order(self):
        rs = [rel('0.2.1'), rel('0.4.1'), rel('0.3.0')]
        self.assertEqual(bundle.pick_release(rs, 'stable')['tag_name'], '0.4.1')

    def test_drafts_and_ci_never_count(self):
        rs = [rel('0.9.0', draft=True), rel('ci', pre=True), rel('0.4.1')]
        self.assertEqual(bundle.pick_release(rs, 'stable')['tag_name'], '0.4.1')
        self.assertEqual(bundle.pick_release(rs, 'prerelease')['tag_name'], '0.4.1')
        self.assertIsNone(bundle.pick_release([rel('0.4.1')], 'ci'))
        self.assertIsNone(bundle.pick_release([rel('ci', pre=True, draft=True)], 'ci'))

    def test_ci_commit(self):
        self.assertEqual(bundle.ci_commit(REAL[0]), 'cbbb844608582bc7f0bd0f6a89d94e62e6872735')
        self.assertEqual(bundle.ci_commit({'target_commitish': 'main', 'name': 'CI build 1a2b3c4 2026-11-24'}), '1a2b3c4')
        self.assertIsNone(bundle.ci_commit({'target_commitish': 'main', 'name': 'something'}))

    def test_fingerprint(self):
        self.assertEqual(bundle.fingerprint(REAL), 'stable=0.4.1:8;prerelease=0.4.1:8;ci=ci:9')
        self.assertEqual(bundle.fingerprint(REAL[1:]), 'stable=0.4.1:8;prerelease=0.4.1:8;ci=')


class Assets(unittest.TestCase):
    def test_sums(self):
        s = bundle.parse_sums('a' * 64 + '  CM5IO-emmc-edk2-ci-cbbb844.img\n' + 'B' * 64 + ' *x.img\nnot a line\n')
        self.assertEqual(s, {'CM5IO-emmc-edk2-ci-cbbb844.img': 'a' * 64, 'x.img': 'b' * 64})

    def test_image_asset(self):
        r = {'tag_name': 'ci', 'assets': [{'name': n} for n in (
            'CM5IO-emmc-edk2-ci-cbbb844.img', 'CM5IO-sdcard-edk2-ci-cbbb844.img', 'CM5IO-emmc.sfdisk',
            'TaishanPi3M-emmc-edk2-ci-cbbb844.img')]}
        a, v = bundle.image_asset(r, 'CM5IO-emmc-edk2-')
        self.assertEqual((a['name'], v), ('CM5IO-emmc-edk2-ci-cbbb844.img', 'ci-cbbb844'))
        self.assertEqual(bundle.image_asset(r, 'ROCK4D-spi-edk2-'), (None, None))
        two = {'assets': [{'name': 'ROCK4D-spi-edk2-1.img'}, {'name': 'ROCK4D-spi-edk2-2.img'}]}
        self.assertEqual(bundle.image_asset(two, 'ROCK4D-spi-edk2-'), (None, None))


class OtherBoards(unittest.TestCase):
    ASSET = 'TAISHANPI-1M_EFI.img.gz'

    def test_pick(self):
        a = [{'name': self.ASSET}]
        rs = [rel('v2.3', assets=[{'name': 'QUARTZ64_EFI.img.gz'}]),
              rel('v2.3-tspi1m.1', id=2, assets=a), rel('v2.3-tspi1m.2', id=3, draft=True, assets=a),
              rel('v2.2-tspi1m.9', id=4, assets=a)]
        self.assertEqual(bundle.pick_board_release(rs, self.ASSET)['tag_name'], 'v2.3-tspi1m.1')
        self.assertIsNone(bundle.pick_board_release(rs[:1], self.ASSET))

    def test_fingerprint_keeps_ci_last(self):
        fp = bundle.board_fingerprint({'tspi1m': rel('v2.3-tspi1m.1', id=7)}) + ';' + bundle.fingerprint(REAL)
        self.assertEqual(fp, 'tspi1m=v2.3-tspi1m.1:7;stable=0.4.1:8;prerelease=0.4.1:8;ci=ci:9')
        self.assertEqual(bundle.board_fingerprint({'tspi1m': None}), 'tspi1m=')

    def _bundle(self, raw, digest=None):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        site, work = os.path.join(tmp, 'site'), os.path.join(tmp, 'work')
        os.makedirs(site)
        os.makedirs(work)
        gz = gzip.compress(raw)
        asset = {'name': self.ASSET, 'browser_download_url': 'x'}
        if digest is not False:
            asset['digest'] = 'sha256:' + (digest or hashlib.sha256(gz).hexdigest())

        def fake_download(a, dest):
            with open(dest, 'wb') as f:
                f.write(gz)
            return hashlib.sha256(gz).hexdigest()
        real, bundle.download = bundle.download, fake_download
        self.addCleanup(setattr, bundle, 'download', real)
        r = rel('v2.3-tspi1m.1', assets=[asset], html_url='https://example/r')
        return bundle.bundle_other_board('tspi1m', r, site, work), site

    def test_bundle_stores_raw(self):
        raw = bytearray(16 * 1024 * 1024)
        raw[20480 * 512:20480 * 512 + 4] = b'\xd0\x0d\xfe\xed'
        d, site = self._bundle(bytes(raw))
        self.assertEqual(d['image'], {'version': 'v2.3-tspi1m.1', 'file': 'tspi1m-emmc-edk2.img',
                                      'size': len(raw), 'sha256': hashlib.sha256(raw).hexdigest()})
        self.assertEqual(d['repo'], 'gahingwoo/quartz64_uefi')
        with open(os.path.join(site, 'tspi1m-emmc-edk2.img'), 'rb') as f:
            self.assertEqual(f.read(), bytes(raw))
        json.dumps(d)

    def test_bundle_refuses(self):
        with self.assertRaises(bundle.Refused):
            self._bundle(bytes(16 * 1024 * 1024))          # no FIT at sector 20480
        raw = bytearray(16 * 1024 * 1024)
        raw[20480 * 512:20480 * 512 + 4] = b'\xd0\x0d\xfe\xed'
        with self.assertRaises(bundle.Refused):
            self._bundle(bytes(raw), digest='0' * 64)      # GitHub's digest differs
        self._bundle(bytes(raw), digest=False)             # no digest: gzip CRC only


class LatestRelease(unittest.TestCase):
    """The TaishanPi 4M: edk2-rk3588's latest release, a raw image checked against SHA256SUMS.txt."""
    NAME = 'tspi-4m_UEFI_Release_v1.2.img'

    def _image(self):
        raw = bytearray(4096 * 512)
        raw[2048 * 512:2048 * 512 + 4] = b'\xd0\x0d\xfe\xed'
        return bytes(raw)

    def _release(self, **kw):
        names = ('SHA256SUMS.txt', 'rock-5b_UEFI_Release_v1.2.img', 'tspi-4m_UEFI_Debug_v1.2.img',
                 'tspi-4m_UEFI_Release_v1.2-from-lba34.img', self.NAME)
        return rel('v1.2', assets=[{'name': n, 'browser_download_url': n} for n in names], **kw)

    def _patch(self, name, value):
        self.addCleanup(setattr, bundle, name, getattr(bundle, name))
        setattr(bundle, name, value)

    def test_asset(self):
        """The Release image, whole: not Debug, not the one from sector 34, not another board's."""
        self.assertEqual(bundle.other_asset(self._release(), bundle.OTHER_BOARDS['tspi4m'][1])['name'], self.NAME)

    def test_find(self):
        asked = []
        self._patch('fetch_releases', lambda repo: asked.append(('all', repo)) or [])
        self._patch('fetch_latest', lambda repo: asked.append(('latest', repo)) or self._release())
        found = bundle.find_other_boards()
        self.assertEqual(asked, [('all', 'gahingwoo/quartz64_uefi'), ('latest', 'gahingwoo/edk2-rk3588')])
        self.assertEqual(found['tspi4m']['tag_name'], 'v1.2')
        self._patch('fetch_latest', lambda repo: rel('v1.3', assets=[]))
        self.assertIsNone(bundle.find_other_boards()['tspi4m'])

    def _bundle(self, raw, sums):
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        site = os.path.join(tmp, 'site')
        os.makedirs(site)

        def fake_download(a, dest):
            data = sums.encode() if a['name'] == 'SHA256SUMS.txt' else raw
            with open(dest, 'wb') as f:
                f.write(data)
            return hashlib.sha256(data).hexdigest()
        self._patch('download', fake_download)
        return bundle.bundle_other_board('tspi4m', self._release(), site, tmp), site

    def test_bundle(self):
        raw = self._image()
        sha = hashlib.sha256(raw).hexdigest()
        d, site = self._bundle(raw, f'{sha}  {self.NAME}\n')
        self.assertEqual(d['image'], {'version': 'v1.2', 'file': 'tspi4m-emmc-edk2.img', 'size': len(raw), 'sha256': sha})
        with open(os.path.join(site, 'tspi4m-emmc-edk2.img'), 'rb') as f:
            self.assertEqual(f.read(), raw)

    def test_refuses(self):
        raw = self._image()
        with self.assertRaises(bundle.Refused):
            self._bundle(raw, '0' * 64 + f'  {self.NAME}\n')
        with self.assertRaises(bundle.Refused):
            self._bundle(raw, '')
        flat = bytes(len(raw))
        with self.assertRaises(bundle.Refused):
            self._bundle(flat, f'{hashlib.sha256(flat).hexdigest()}  {self.NAME}\n')


if __name__ == '__main__':
    unittest.main()
