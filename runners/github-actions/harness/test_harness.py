import json
import unittest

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


if __name__ == "__main__":
    unittest.main()
