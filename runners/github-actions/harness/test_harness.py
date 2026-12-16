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


class Answered(unittest.TestCase):
    def job(self, name, conclusion):
        return {"name": name, "conclusion": conclusion}

    def test_a_run_whose_respond_job_ran_or_is_running_answered(self):
        self.assertTrue(h.answered([self.job("mention / pick", "success"), self.job("mention / respond", "success")]))
        self.assertTrue(h.answered([self.job("mention / pick", "success"), self.job("mention / respond", None)]))
        self.assertTrue(h.answered([self.job("respond", "failure")]))

    def test_a_run_for_a_comment_without_claude_did_not(self):
        self.assertFalse(h.answered([self.job("mention / pick", "skipped"), self.job("mention / respond", "skipped")]))
        self.assertFalse(h.answered([]))
        self.assertFalse(h.answered([self.job("mention / responder", "success")]))


class Resolved(unittest.TestCase):
    def pull(self, sha, mergeable):
        return {"head": {"sha": sha}, "mergeable": mergeable}

    def test_resolved_once_the_head_moved_and_it_merges(self):
        self.assertTrue(h.resolved(self.pull("b", True), "a"))

    def test_not_while_the_head_is_where_the_conflict_left_it_or_it_does_not_merge(self):
        self.assertFalse(h.resolved(self.pull("a", True), "a"))
        self.assertFalse(h.resolved(self.pull("b", False), "a"))
        self.assertFalse(h.resolved(self.pull("b", None), "a"))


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


class CopiedCaller(CallerText):
    def called(self):
        with open(h.KIT / f".github/workflows/called-{self.NAME}", encoding="utf-8") as fh:
            return self.load(fh.read())

    def template(self):
        with open(h.KIT / "runners/github-actions/test/golden/go.txt", encoding="utf-8") as fh:
            copy = fh.read().split(f"===== .github/workflows/{self.NAME}\n", 1)[1].split("\n===== ", 1)[0]
        return self.load(copy)

    def written(self):
        return self.load(self.WRITE(self.SHA))

    def job(self):
        return self.written()["jobs"][self.JOB]

    def test_calls_the_kits_called_workflow_at_the_given_commit(self):
        self.assertEqual(self.job()["uses"], f"stevebargelt/stevieb-kit/.github/workflows/called-{self.NAME}@{self.SHA}")

    def test_passes_the_copys_triggers(self):
        self.assertEqual(self.written()["on"], self.template()["on"])

    def test_hands_on_every_input_and_secret_the_called_workflow_declares(self):
        declared = self.called()["on"]["workflow_call"]
        self.assertEqual(self.job().get("with", {}), {n: f"${{{{ inputs.{n} }}}}" for n in declared.get("inputs") or {}})
        self.assertEqual(self.job()["secrets"], {n: f"${{{{ secrets.{n} }}}}" for n in declared["secrets"]})

    def test_grants_every_permission_a_called_job_asks_for(self):
        granted = self.written()["permissions"]
        short = [f"{j}: {scope}: {level}" for j, job in self.called()["jobs"].items()
                 for scope, level in job["permissions"].items()
                 if self.LEVEL[granted.get(scope, "none")] < self.LEVEL[level]]
        self.assertEqual(short, [])

    def test_grants_what_the_copy_grants_and_no_more(self):
        self.assertEqual(self.written()["permissions"], self.template()["permissions"])

    def test_refuses_anything_but_a_full_commit_sha(self):
        for sha in ("", "main", self.SHA[:7], self.SHA + "\n"):
            with self.assertRaises(ValueError):
                self.WRITE(sha)

    def test_is_named_as_the_copy_is(self):
        self.assertEqual((self.written()["name"], self.written().get("run-name")),
                         (self.template()["name"], self.template().get("run-name")))

    def test_install_writes_it_under_the_copys_name(self):
        self.assertIs(h.CALLERS[self.NAME], self.WRITE)


class MentionCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-mention.yml", "mention", staticmethod(h.mention_caller)

    def test_triggers_on_comments_and_reviews(self):
        self.assertEqual(set(self.written()["on"]), {"issue_comment", "pull_request_review_comment", "pull_request_review"})


class UpdateBranchCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-update-branch.yml", "update-branch", staticmethod(h.update_branch_caller)

    def test_triggers_on_a_push_to_main_and_a_dispatch_for_one_pull_request(self):
        on = self.written()["on"]
        self.assertEqual(on["push"], {"branches": ["main"]})
        self.assertEqual(set(on["workflow_dispatch"]["inputs"]), {"pr", "review", "update"})


class Callers(unittest.TestCase):
    def test_install_writes_the_build_review_mention_and_update_branch_callers(self):
        self.assertEqual(h.CALLERS, {"agent.yml": h.caller, "agent-review.yml": h.review_caller,
                                     "agent-mention.yml": h.mention_caller, "agent-update-branch.yml": h.update_branch_caller})


if __name__ == "__main__":
    unittest.main()
