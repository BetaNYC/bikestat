"""Saving, publishing and undoing. scripts/saved_data.sh and scripts/no_plates.sh run with a stand-in for gh that keeps the release in a folder."""
import os
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
GH = r"""#!/usr/bin/env bash
set -euo pipefail
[ ! -e "$FAKE/down" ] || { echo "HTTP 503" >&2; exit 1; }
[ "$1" = release ]
case $2 in
  view) [ -d "$FAKE/data" ] || { echo "release not found" >&2; exit 1; }; ls "$FAKE/data" ;;
  create) mkdir "$FAKE/data"; echo "$*" >> "$FAKE/log" ;;
  upload) [ ! -e "$FAKE/full" ] || exit 1; cp "$4" "$FAKE/data/"; echo "upload" >> "$FAKE/log" ;;
  delete-asset) rm "$FAKE/data/$4"; echo "delete" >> "$FAKE/log" ;;
  download) cp "$FAKE/data/$5" "$7/" ;;
esac
"""


class SavedDataTest(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = pathlib.Path(t.name)
        (self.dir / "bin").mkdir()
        (self.dir / "bin/gh").write_text(GH)
        (self.dir / "bin/gh").chmod(0o755)
        self.data = self.dir / "data"
        self.src = self.dir / "src"
        (self.src / "deep").mkdir(parents=True)
        (self.src / "deep/a.txt").write_text("one")

    def run_script(self, *args):
        env = {**os.environ, "PATH": f"{self.dir / 'bin'}:{os.environ['PATH']}", "FAKE": str(self.dir)}
        return subprocess.run([str(ROOT / "scripts" / args[0]), *map(str, args[1:])], env=env, capture_output=True, text=True)

    def old(self, *names):
        self.data.mkdir(exist_ok=True)
        for n in names:
            (self.data / n).write_bytes(b"")

    def test_nothing_saved_yet_is_its_own_answer(self):
        self.assertEqual(self.run_script("saved_data.sh", "get", "site-data", self.dir / "out").returncode, 3)
        self.old("raw-20261228T120000Z.tar.gz")  # another kind
        self.assertEqual(self.run_script("saved_data.sh", "get", "site-data", self.dir / "out").returncode, 3)

    def test_github_down_is_a_failure_and_not_nothing_saved(self):
        (self.dir / "down").touch()
        r = self.run_script("saved_data.sh", "get", "site-data", self.dir / "out")
        self.assertEqual(r.returncode, 1, r.stderr)
        self.assertIn("503", r.stderr)

    def test_save_then_get(self):
        r = self.run_script("saved_data.sh", "save", "site-data", self.src)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("--latest=false", (self.dir / "log").read_text())
        r = self.run_script("saved_data.sh", "get", "site-data", self.dir / "out")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual((self.dir / "out/deep/a.txt").read_text(), "one")

    def test_the_newest_five_of_one_kind_are_kept_and_the_new_one_goes_up_first(self):
        times = [f"2025{m:02d}01T000000Z" for m in range(1, 8)]
        self.old(*[f"site-data-{t}.tar.gz" for t in times], "raw-20250101T000000Z.tar.gz", "notes.txt")
        self.assertEqual(self.run_script("saved_data.sh", "save", "site-data", self.src).returncode, 0)
        left = sorted(p.name for p in self.data.iterdir())
        self.assertEqual(left[:2], ["notes.txt", "raw-20250101T000000Z.tar.gz"])
        self.assertEqual(left[2:6], [f"site-data-{t}.tar.gz" for t in times[3:]])
        self.assertEqual(len(left), 7)
        self.assertEqual((self.dir / "log").read_text().split(), ["upload"] + ["delete"] * 3)

    def test_a_failed_upload_deletes_nothing(self):
        names = [f"site-data-2025{m:02d}01T000000Z.tar.gz" for m in range(1, 8)]
        self.old(*names)
        (self.dir / "full").touch()
        self.assertNotEqual(self.run_script("saved_data.sh", "save", "site-data", self.src).returncode, 0)
        self.assertEqual(sorted(p.name for p in self.data.iterdir()), names)

    def test_an_empty_folder_is_not_saved(self):
        (self.dir / "empty").mkdir()
        self.assertNotEqual(self.run_script("saved_data.sh", "save", "site-data", self.dir / "empty").returncode, 0)
        self.assertFalse(self.data.exists())

    def test_plates_stop_it_and_so_does_a_folder_that_is_not_there(self):
        self.assertEqual(self.run_script("no_plates.sh", self.src).returncode, 0)
        self.assertNotEqual(self.run_script("no_plates.sh", self.src, self.dir / "nowhere").returncode, 0)
        (self.src / "deep/b.csv").write_text("evnt_key,reg_plate_num\n")
        self.assertEqual(self.run_script("no_plates.sh", self.src).returncode, 1)


class UndoStaysSafeTest(unittest.TestCase):
    """After "Put back a saved version", nothing may publish over the old site (.github/workflows/)."""

    def setUp(self):
        folder = ROOT / ".github/workflows"
        self.flows = {f.name: "\n".join(line for line in f.read_text().splitlines() if not line.strip().startswith("#")) for f in folder.iterdir()}

    def test_only_one_other_workflow_publishes_and_it_is_the_one_turned_off(self):
        publish = {name for name, text in self.flows.items() if "deploy-pages" in text or "pages: write" in text}
        self.assertEqual(publish, {"deploy.yml", "put-back.yml"})
        undo = self.flows["put-back.yml"]
        self.assertIn("gh workflow disable deploy.yml", undo)
        self.assertLess(undo.index("gh workflow disable deploy.yml"), undo.index("deploy-pages"))

    def test_nothing_turns_it_on_again(self):
        for name, text in self.flows.items():
            self.assertNotRegex(text, r"workflow enable|/enable", name)

    def test_a_run_that_was_waiting_asks_first(self):
        text = self.flows["deploy.yml"]
        self.assertLess(text.index("actions/workflows/deploy.yml"), text.index("deploy-pages"))

    def test_a_push_cannot_push_the_undo_out_of_the_queue(self):
        groups = {name: text.split("concurrency:")[1].split("group: ")[1].split()[0] for name, text in self.flows.items() if "concurrency:" in text}
        self.assertEqual(groups, {"deploy.yml": "pages", "data.yml": "data", "put-back.yml": "put-back"})


if __name__ == "__main__":
    unittest.main()
