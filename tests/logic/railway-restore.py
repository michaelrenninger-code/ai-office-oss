"""Offline recovery safeguards. No network or real customer records."""
import hashlib
import io
import json
import runpy
import tarfile
import tempfile
import unittest
from pathlib import Path

verify = runpy.run_path(str(Path(__file__).resolve().parents[2] /
                            "scripts/railway/backup/verify.py"))["verify"]


class Recovery(unittest.TestCase):
    def test_bad_digest_and_path_escape(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            archive = root / "data.tar.gz"
            with tarfile.open(archive, "w:gz") as out:
                info = tarfile.TarInfo("../outside")
                info.size = 1
                out.addfile(info, io.BytesIO(b"x"))
            report = root / "verification.json"
            report.write_text('{"sha256":"wrong"}')
            with self.assertRaisesRegex(ValueError, "checksum"):
                verify(root)
            digest = hashlib.sha256(archive.read_bytes()).hexdigest()
            report.write_text(json.dumps({"sha256": digest}))
            with self.assertRaises(tarfile.FilterError):
                verify(root)
            self.assertEqual(set(root.iterdir()), {archive, report})


if __name__ == "__main__":
    unittest.main()
