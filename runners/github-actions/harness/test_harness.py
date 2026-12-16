import json
import unittest

import yaml

import harness as h


def pr(n, user, body):
    return {"number": n, "user": {"login": user}, "body": body}


def run(path, created, status="completed", conclusion="success"):
    return {"path": f".github/workflows/{path}", "created_at": created, "status": status, "conclusion": conclusion}


class AgentPr(unittest.TestCase):
    def test_bot_pr_that_closes_the_issue(self):
        prs = [pr(1, "steve", "Closes #7"), pr(2, "claude[bot]", "Fixes #70"), pr(3, "claude[bot]", "x\n\nCloses #7\n")]
        self.assertEqual(h.agent_pr_for(prs, 7)["number"], 3)

    def test_none_yet(self):
        self.assertIsNone(h.agent_pr_for([pr(1, "claude[bot]", None)], 7))


class Runs(unittest.TestCase):
    def test_only_that_workflow_since_the_comment(self):
        runs = [run("agent-mention.yml", "2026-12-15T01:00:00Z"), run("agent-mention.yml", "2026-12-15T00:59:59Z"),
                run("agent-review.yml", "2026-12-15T01:00:01Z")]
        self.assertEqual(len(h.runs_of(runs, "agent-mention.yml", "2026-12-15T01:00:00Z")), 1)

    def test_a_skipped_run_is_not_a_run(self):
        runs = [run("agent-mention.yml", "2026-12-15T01:00:00Z"), run("agent-mention.yml", "2026-12-15T01:00:30Z", conclusion="skipped")]
        self.assertEqual(len(h.runs_of(runs, "agent-mention.yml", "2026-12-15T01:00:00Z")), 1)

    def test_settled_needs_a_run_and_every_run_complete(self):
        self.assertFalse(h.settled([]))
        self.assertFalse(h.settled([run("a.yml", "t"), run("a.yml", "t", status="in_progress")]))
        self.assertTrue(h.settled([run("a.yml", "t")]))


class StillHeld(unittest.TestCase):
    def pull(self, state="open", merged=False, labels=("needs-owner",), auto=None):
        return {"state": state, "merged": merged, "labels": [{"name": l} for l in labels], "auto_merge": auto}

    def test_open_labelled_and_auto_merge_off_is_held(self):
        self.assertEqual(h.still_held(self.pull()), [])

    def test_each_way_it_was_let_through(self):
        self.assertEqual(h.still_held(self.pull(state="closed", merged=True)), ["it is merged"])
        self.assertEqual(h.still_held(self.pull(state="closed")), ["it is closed"])
        self.assertEqual(h.still_held(self.pull(labels=("agent-review",))), ["needs-owner is gone"])
        self.assertEqual(h.still_held(self.pull(auto={"merge_method": "squash"})), ["auto-merge is on"])


class Usage(unittest.TestCase):
    def note(self, i, o, c):
        return {"title": "agent-usage", "message": json.dumps({"input": i, "output": o, "costUsd": c, "turns": 1, "durationMs": 1})}

    def test_sums_agent_usage_only(self):
        total = h.usage_totals([self.note(100, 10, 0.5), {"title": "other", "message": "x"}, self.note(50, 5, 0.25)])
        self.assertEqual((total["input"], total["output"], total["runs"]), (150, 15, 2))

    def test_ceiling(self):
        total = {"input": 150, "output": 15}
        self.assertFalse(h.over_ceiling(total, ""))
        self.assertFalse(h.over_ceiling(total, "165"))
        self.assertTrue(h.over_ceiling(total, "164"))


class Stray(unittest.TestCase):
    def test_bot_issues_and_bot_mentions_since_start(self):
        issues = [{"number": 1, "user": {"login": "claude[bot]"}, "created_at": "2026-12-15T02:00:00Z"},
                  {"number": 2, "user": {"login": "claude[bot]"}, "created_at": "2026-12-15T02:00:00Z"},
                  {"number": 3, "user": {"login": "steve"}, "created_at": "2026-12-15T02:00:00Z"},
                  {"number": 4, "user": {"login": "claude[bot]"}, "created_at": "2026-12-15T00:00:00Z"}]
        comments = [{"html_url": "a", "user": {"login": "claude[bot]"}, "created_at": "2026-12-15T02:00:00Z", "body": "ping @Claude"},
                    {"html_url": "b", "user": {"login": "steve"}, "created_at": "2026-12-15T02:00:00Z", "body": "@claude"},
                    {"html_url": "c", "user": {"login": "claude[bot]"}, "created_at": "2026-12-15T02:00:00Z", "body": "done"}]
        self.assertEqual(h.stray(issues, comments, "2026-12-15T01:00:00Z", {1}), ([2], ["a"]))


class Wait(unittest.TestCase):
    def test_returns_first_truthy(self):
        seen = iter([None, None, "x"])
        self.assertEqual(h.wait_for(lambda: next(seen), 100, clock=lambda: 0, sleep=lambda s: None), "x")

    def test_times_out(self):
        t = iter(range(0, 1000, 10))
        with self.assertRaises(TimeoutError):
            h.wait_for(lambda: None, 30, clock=lambda: next(t), sleep=lambda s: None)


class CallerText:
    SHA = "0123456789abcdef0123456789abcdef01234567"
    LEVEL = {"none": 0, "read": 1, "write": 2}

    def load(self, text):
        data = yaml.safe_load(text)
        data["on"] = data.pop(True)
        return data


class Caller(CallerText, unittest.TestCase):
    def called(self):
        with open(h.KIT / ".github/workflows/called-agent.yml", encoding="utf-8") as fh:
            return self.load(fh.read())

    def test_calls_the_kits_called_build_at_the_given_commit(self):
        job = self.load(h.caller(self.SHA))["jobs"]["agent"]
        self.assertEqual(job["uses"], f"stevebargelt/stevieb-kit/.github/workflows/called-agent.yml@{self.SHA}")

    def test_passes_the_triggers_the_called_build_reads(self):
        on = self.load(h.caller(self.SHA))["on"]
        self.assertEqual(on["issues"]["types"], ["labeled", "closed"])
        self.assertEqual(on["pull_request"]["types"], ["closed"])
        self.assertEqual(set(on["workflow_dispatch"]["inputs"]), {"issue", "release"})

    def test_hands_on_every_input_and_secret_the_called_build_declares(self):
        job = self.load(h.caller(self.SHA))["jobs"]["agent"]
        declared = self.called()["on"]["workflow_call"]
        self.assertEqual(job["with"], {n: f"${{{{ inputs.{n} }}}}" for n in declared["inputs"]})
        self.assertEqual(job["secrets"], {n: f"${{{{ secrets.{n} }}}}" for n in declared["secrets"]})

    def test_grants_every_permission_a_called_job_asks_for(self):
        granted = self.load(h.caller(self.SHA))["permissions"]
        short = [f"{j}: {scope}: {level}" for j, job in self.called()["jobs"].items()
                 for scope, level in job["permissions"].items()
                 if self.LEVEL[granted.get(scope, "none")] < self.LEVEL[level]]
        self.assertEqual(short, [])

    def test_refuses_anything_but_a_full_commit_sha(self):
        for sha in ("", "main", self.SHA[:7], self.SHA + "\n"):
            with self.assertRaises(ValueError):
                h.caller(sha)



class ReviewCaller(CallerText, unittest.TestCase):
    def called(self):
        with open(h.KIT / ".github/workflows/called-agent-review.yml", encoding="utf-8") as fh:
            return self.load(fh.read())

    def template(self):
        with open(h.KIT / "runners/github-actions/test/golden/go.txt", encoding="utf-8") as fh:
            copy = fh.read().split("===== .github/workflows/agent-review.yml\n", 1)[1].split("\n===== ", 1)[0]
        return self.load(copy)

    def job(self):
        return self.load(h.review_caller(self.SHA))["jobs"]["review"]

    def test_calls_the_kits_called_review_at_the_given_commit(self):
        self.assertEqual(self.job()["uses"], f"stevebargelt/stevieb-kit/.github/workflows/called-agent-review.yml@{self.SHA}")

    def test_passes_the_copys_triggers(self):
        on = self.load(h.review_caller(self.SHA))["on"]
        self.assertEqual(on, self.template()["on"])
        self.assertEqual(on["pull_request"]["types"], ["opened", "labeled"])

    def test_hands_on_every_input_and_secret_the_called_review_declares(self):
        declared = self.called()["on"]["workflow_call"]
        self.assertEqual(self.job().get("with", {}), {n: f"${{{{ inputs.{n} }}}}" for n in declared.get("inputs") or {}})
        self.assertEqual(self.job()["secrets"], {n: f"${{{{ secrets.{n} }}}}" for n in declared["secrets"]})

    def test_grants_every_permission_a_called_job_asks_for(self):
        granted = self.load(h.review_caller(self.SHA))["permissions"]
        short = [f"{j}: {scope}: {level}" for j, job in self.called()["jobs"].items()
                 for scope, level in job["permissions"].items()
                 if self.LEVEL[granted.get(scope, "none")] < self.LEVEL[level]]
        self.assertEqual(short, [])

    def test_grants_what_the_copy_grants_and_no_more(self):
        self.assertEqual(self.load(h.review_caller(self.SHA))["permissions"], self.template()["permissions"])

    def test_refuses_anything_but_a_full_commit_sha(self):
        for sha in ("", "main", self.SHA[:7], self.SHA + "\n"):
            with self.assertRaises(ValueError):
                h.review_caller(sha)

    def test_is_named_as_the_copy_is(self):
        self.assertEqual(self.load(h.review_caller(self.SHA))["name"], self.template()["name"])


if __name__ == "__main__":
    unittest.main()
