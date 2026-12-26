"""Saving, publishing and undoing. The scripts, and some steps of the workflows, run with a stand-in for gh that keeps the release in a folder."""
import json
import os
import pathlib
import re
import subprocess
import tarfile
import tempfile
import textwrap
import unittest

ROOT = pathlib.Path(__file__).resolve().parent.parent.parent
GH = r"""#!/usr/bin/env bash
set -euo pipefail
[ ! -e "$FAKE/down" ] || { echo "HTTP 503" >&2; exit 1; }
case "$1 $2" in
  api*/runs*|"api --paginate") exec python3 "$FAKE/bin/runs.py" "$@" ;;
  api*/deploy.yml) cat "$FAKE/state"; exit ;;
  workflow*) echo "$*" >> "$FAKE/log"; exit ;;
  "run cancel") printf completed > "$FAKE/runs/$3"; exit ;;
esac
[ "$1" = release ]
case $2 in
  view) [ -d "$FAKE/data" ] || { echo "release not found" >&2; exit 1; }; ls "$FAKE/data" ;;
  create) mkdir "$FAKE/data"; echo "$*" >> "$FAKE/log" ;;
  upload) [ ! -e "$FAKE/full" ] || exit 1; cp "$4" "$FAKE/data/"; echo "upload" >> "$FAKE/log" ;;
  delete-asset) rm "$FAKE/data/$4"; echo "delete" >> "$FAKE/log" ;;
  download) cp "$FAKE/data/$5" "$7/" ;;
esac
"""


# The runs of deploy.yml, newest first, as GitHub gives them: in pages, and only one state if that was asked. The folder
# runs/ has a file for each, named by its id, with its state in it. "waiting then in_progress" is a run that starts at the
# worst moment: right after the answer that would have had it.
RUNS = r"""
import json, os, pathlib, re, subprocess, sys
args = sys.argv[1:]
url = next(a for a in args if "/runs" in a)
state = re.search(r"status=(\w+)", url)
files = sorted((pathlib.Path(os.environ["FAKE"]) / "runs").glob("*"), key=lambda f: -int(f.name))
runs = [{"id": int(f.name), "status": f.read_text().split(" then ")[0]} for f in files]
runs = [r for r in runs if not state or r["status"] == state[1]]
for i in range(0, len(runs) if "--paginate" in args else 1, 100):
    subprocess.run(["jq", "-r", args[args.index("--jq") + 1]], input=json.dumps({"workflow_runs": runs[i:i + 100]}), text=True, check=True)
for f in files:
    later = f.read_text().split(" then ")[-1]
    if not state or later == state[1]:
        f.write_text(later)
"""
YEARS = {y: 1000 for y in range(2018, 2027)}


def make_data(folder, years=YEARS):
    """A folder of built data with this many summonses in each year."""
    for d in ("packed", "summons"):
        (folder / d).mkdir(parents=True, exist_ok=True)
    for y in years:
        for name in (f"packed/summons-{y}.bin", f"summons/{y}.csv", f"summons/{y}.parquet", f"summons/{y}.bin"):
            (folder / name).write_text("evnt_key\n")
    (folder / "meta.json").write_text(json.dumps({"counts": {str(y): {"BIKE": n} for y, n in years.items()}}))


def step(flow, name):
    """What one step of a workflow runs."""
    text = (ROOT / ".github/workflows" / flow).read_text().split(f"- name: {name}\n")[1]
    return textwrap.dedent(re.search(r"run: \|\n((?: {10}.*\n|\n)+)", text)[1])


class WithGitHub(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.dir = pathlib.Path(t.name)
        (self.dir / "bin").mkdir()
        (self.dir / "bin/gh").write_text(GH)
        (self.dir / "bin/gh").chmod(0o755)
        (self.dir / "bin/runs.py").write_text(RUNS)
        (self.dir / "runs").mkdir()
        self.data = self.dir / "data"
        self.src = self.dir / "src"
        (self.src / "deep").mkdir(parents=True)
        (self.src / "deep/a.txt").write_text("one")
        make_data(self.src)

    def run_it(self, command, **env):
        env = {**os.environ, "PATH": f"{self.dir / 'bin'}:{os.environ['PATH']}", "FAKE": str(self.dir), "GITHUB_REF_NAME": "main", **env}
        return subprocess.run(command, env=env, capture_output=True, text=True)

    def run_script(self, *args, **env):
        return self.run_it([str(ROOT / "scripts" / args[0]), *map(str, args[1:])], **env)

    def old(self, *names):
        self.data.mkdir(exist_ok=True)
        for n in names:
            with tarfile.open(self.data / n, "w:gz") as t:
                t.add(self.src, ".")

    def saved(self, kind="site-data"):
        return sorted(p.name for p in self.data.glob(f"{kind}-*"))


class SavedDataTest(WithGitHub):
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

    def test_a_year_that_is_gone_or_far_smaller_is_never_saved(self):
        self.old("site-data-20250101T000000Z.tar.gz")
        whole = self.saved()
        for years, why in (({2026: 1000}, "2018 is missing"), ({**YEARS, 2021: 0}, "2021 is missing"),
                           ({**YEARS, 2025: 899}, "2025 has 899 summonses, and 1,000"),
                           ({y: n for y, n in YEARS.items() if y < 2026}, "2026 is missing")):
            bad = self.dir / f"bad{len(years)}{sum(years.values())}"
            make_data(bad, years)
            for _ in range(2):
                r = self.run_script("saved_data.sh", "save", "site-data", bad)
                self.assertNotEqual(r.returncode, 0)
                self.assertIn(why, r.stderr)
        self.assertEqual(self.saved(), whole)
        # a person looked, and says it is right. A year that is gone is still refused
        self.assertNotEqual(self.run_script("saved_data.sh", "save", "site-data", self.dir / "bad11000", ACCEPT_FEWER="true").returncode, 0)
        gone = self.dir / f"bad8{8000}"  # the newest one, too
        self.assertIn("2026 is missing", self.run_script("saved_data.sh", "save", "site-data", gone, ACCEPT_FEWER="true").stderr)
        self.assertEqual(self.saved(), whole)
        make_data(self.dir / "fewer", {**YEARS, 2025: 899})
        self.assertEqual(self.run_script("saved_data.sh", "save", "site-data", self.dir / "fewer", ACCEPT_FEWER="true").returncode, 0)
        # a few corrections, and a new year, are fine
        make_data(self.dir / "new", {**YEARS, 2025: 899, 2026: 990, 2027: 3})
        self.assertEqual(self.run_script("saved_data.sh", "save", "site-data", self.dir / "new").returncode, 0)

    def test_a_year_without_its_files_is_not_whole(self):
        for name in ("packed/summons-2020.bin", "summons/2021.bin"):
            (self.src / name).write_text("")
            r = self.run_script("check_data.py", self.src)
            self.assertEqual(r.returncode, 1)
            self.assertIn(name, r.stderr)

    def test_one_measure_of_far_fewer(self):
        """The pipeline swaps in our own copy of a year at the same point as this check would stop it."""
        keep = [re.search(r"^KEEP = (\S+)", (ROOT / f).read_text(), re.M)[1] for f in ("scripts/check_data.py", "pipeline/fetch_summons.py")]
        self.assertEqual(keep[0], keep[1])
        for name in ("Build data", "Save the built data and the raw downloads"):
            self.assertIn("ACCEPT_FEWER: ${{ inputs.accept_fewer }}", (ROOT / ".github/workflows/data.yml").read_text().split(f"- name: {name}\n")[1].split("- name:")[0])

    def test_only_main_saves(self):
        for kind in ("site-data", "raw"):
            r = self.run_script("saved_data.sh", "save", kind, self.src, GITHUB_REF_NAME="try-something")
            self.assertEqual(r.returncode, 1)
            self.assertIn("only main", r.stderr)
        self.assertFalse(self.data.exists())
        text = (ROOT / ".github/workflows/data.yml").read_text()
        for name in ("Save the built data and the raw downloads", "Publish the site with it"):
            self.assertRegex(text, rf"- name: {name}\n +if: github\.ref == 'refs/heads/main'\n")

    def test_plates_are_found_by_any_name_and_never_saved(self):
        for i, (name, text) in enumerate((("a.csv", "evnt_key,REG_PLATE_NUM\n1,X\n"), ("b.csv", '"evnt_key","Plate ID"\n'), ("c.json", '{"plate_id": 1}'),
                                          ("d.parquet", "PAR1\0Reg_State_Cd\0"), (".tmp/e.csv", "evnt_key,LicensePlate\n"), ("f.CSV", "plate,evnt_key\n"))):
            raw = self.dir / f"raw{i}"
            (raw / name).parent.mkdir(parents=True)
            (raw / name).write_text(text)
            r = self.run_script("saved_data.sh", "save", "raw", raw)
            self.assertEqual(r.returncode, 1, name)
            self.assertIn("plate column", r.stderr)
        self.assertFalse(self.data.exists())
        (self.src / "words.json").write_text('{"note": "a white plate on the template_x, licensed"}')
        (self.src / "words.csv").write_text("evnt_key,template\n1,his plate\n")
        self.assertEqual(self.run_script("no_plates.sh", self.src).returncode, 0)

    def test_plates_stop_it_and_so_does_a_folder_that_is_not_there(self):
        self.assertEqual(self.run_script("no_plates.sh", self.src).returncode, 0)
        self.assertNotEqual(self.run_script("no_plates.sh", self.src, self.dir / "nowhere").returncode, 0)
        (self.src / "deep/b.csv").write_text("evnt_key,reg_plate_num\n")
        self.assertEqual(self.run_script("no_plates.sh", self.src).returncode, 1)


class WorkflowStepsTest(WithGitHub):
    """Steps of the workflows, run as they are written there."""

    def setUp(self):
        super().setUp()
        (self.dir / "bin/sleep").write_text("#!/bin/sh\n")
        (self.dir / "bin/sleep").chmod(0o755)
        self.log = self.dir / "log"
        self.log.touch()

    def run_step(self, flow, name):
        return self.run_it(["bash", "-e", "-c", step(flow, name)], GH_REPO="a/b")

    def test_the_undo_stops_every_run_however_many_newer_ones_there_are(self):
        for i, state in enumerate(("queued", "in_progress", "waiting", "pending", "requested")):
            (self.dir / "runs" / str(100 + i)).write_text(state)
        for i in range(1000, 1250):
            (self.dir / "runs" / str(i)).write_text("completed")
        r = self.run_step("put-back.yml", "Turn off the build workflow, and stop its runs")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("workflow disable deploy.yml", self.log.read_text())
        self.assertEqual({f.read_text() for f in (self.dir / "runs").iterdir()}, {"completed"})

    def test_the_undo_finds_a_run_that_starts_while_it_asks(self):
        for start in ("waiting then in_progress", "queued then in_progress", "in_progress then waiting", "pending then queued"):
            (self.dir / "runs/7").write_text(start)
            r = self.run_step("put-back.yml", "Turn off the build workflow, and stop its runs")
            self.assertEqual((r.returncode, (self.dir / "runs/7").read_text()), (0, "completed"), start)

    def test_the_undo_does_not_say_it_worked_while_a_run_goes_on(self):
        (self.dir / "bin/gh").write_text(GH.replace('printf completed > "$FAKE/runs/$3"', "true"))
        (self.dir / "runs/7").write_text("in_progress")
        r = self.run_step("put-back.yml", "Turn off the build workflow, and stop its runs")
        self.assertEqual((r.returncode, r.stderr), (1, "a run of deploy.yml did not stop\n"))

    def test_the_undo_stops_when_github_does_not_say_what_runs(self):
        (self.dir / "bin/gh").write_text(GH.replace('exec python3 "$FAKE/bin/runs.py" "$@"', "exit 1"))
        self.assertNotEqual(self.run_step("put-back.yml", "Turn off the build workflow, and stop its runs").returncode, 0)

    def test_new_data_starts_a_publish_only_when_publishing_is_on(self):
        for state, started in (("active", True), ("disabled_manually", False)):
            self.log.write_text("")
            (self.dir / "state").write_text(state)
            r = self.run_step("data.yml", "Publish the site with it")
            self.assertEqual((r.returncode, "workflow run deploy.yml" in self.log.read_text()), (0, started), state)
        (self.dir / "down").touch()
        self.assertNotEqual(self.run_step("data.yml", "Publish the site with it").returncode, 0, "no answer is not the same as off")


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
