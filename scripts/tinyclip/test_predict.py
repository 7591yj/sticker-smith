import subprocess
import tempfile
import unittest
from pathlib import Path

import numpy as np

from predict import MODEL, predict, rank, sample, visible_frames


class TinyClipTest(unittest.TestCase):
    def test_ranking_averages_frames_and_abstains(self):
        scores = np.array(
            [[0.5, 0.3, 0.2, 0.1], [0.12, 0.34, 0.2, 0.1], [0.28, 0.35, 0.1, 0.1]]
        )
        labels = ["🍌", "🍕", "👋", "❤️"]
        self.assertEqual(rank(scores, labels), ["🍕", "🍌"])
        self.assertEqual(rank(scores / 10, labels), [])
        self.assertEqual(rank(np.full_like(scores, 0.35), labels), [])

    def test_transparent_and_flat_frames_do_not_vote(self):
        frames = np.zeros((3, 32, 32, 4), dtype=np.uint8)
        frames[0, 16:] = [255, 0, 0, 0]
        frames[1] = [255, 0, 0, 255]
        frames[2, 16:] = [255, 0, 0, 255]
        self.assertEqual(visible_frames(frames).tolist(), [False, False, True])

    def clip(self, length, name="clip", source="testsrc2="):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        path = Path(folder.name) / f"{name}.webm"
        subprocess.run(
            [
                "ffmpeg",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"{source}s=96x64:r=30",
                "-frames:v",
                str(length),
                "-c:v",
                "libvpx-vp9",
                path,
            ],
            check=True,
        )
        return path

    def test_decodes_three_distinct_frames_and_rejects_out_of_bounds_lengths(self):
        frames = sample(self.clip(30))
        self.assertEqual(frames.shape, (3, 224, 224, 4))
        self.assertTrue((frames[:, 0, :, 3] == 0).all())
        self.assertTrue((frames[0] != frames[1]).any())
        self.assertTrue((frames[1] != frames[2]).any())
        self.assertIsNone(sample(self.clip(2)))
        self.assertIsNone(sample(self.clip(91)))

    @unittest.skipUnless(MODEL.exists(), "run export_model.py first")
    def test_local_model_on_converted_clips(self):
        clips = [self.clip(6), self.clip(6, "blank", "color=c=white:")]
        results = predict(clips)
        self.assertEqual(results["blank.webm"], [])
        self.assertTrue(results["clip.webm"])
        self.assertLessEqual(len(results["clip.webm"]), 3)
