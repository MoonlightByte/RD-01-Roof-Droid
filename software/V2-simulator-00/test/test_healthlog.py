import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'pi'))
import healthlog


class HealthTest(unittest.TestCase):
    def test_rotation_and_missing_tools(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(healthlog, 'LIMIT', 16):
            path = Path(tmp)/'health.jsonl'
            for i in range(4):
                healthlog.append(path, {'index': i})
            self.assertEqual(len(list(Path(tmp).iterdir())), 2)
            self.assertEqual(json.loads(path.read_text()), {'index': 3})
            self.assertEqual(json.loads(path.with_suffix('.previous').read_text()), {'index': 2})
        with patch.object(healthlog, 'command', return_value=''):
            row = healthlog.collect('sample')
            self.assertNotIn('throttled', row)
            self.assertEqual(row['event'], 'sample')


if __name__ == '__main__':
    unittest.main()
