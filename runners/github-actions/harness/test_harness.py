import json
import pathlib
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

    def declared(self):
        on = self.called()["on"]
        return (on.get("workflow_call") if isinstance(on, dict) else None) or {}

    def test_hands_on_every_input_and_secret_the_called_workflow_declares(self):
        declared = self.declared()
        self.assertEqual(self.job().get("with", {}), {n: f"${{{{ inputs.{n} }}}}" for n in declared.get("inputs") or {}})
        self.assertEqual(self.job().get("secrets", {}), {n: f"${{{{ secrets.{n} }}}}" for n in declared.get("secrets") or {}})

    def test_grants_every_permission_a_called_job_asks_for(self):
        granted = self.written()["permissions"]
        short = [f"{j}: {scope}: {level}" for j, job in self.called()["jobs"].items()
                 for scope, level in job["permissions"].items()
                 if self.LEVEL[granted.get(scope, "none")] < self.LEVEL[level]]
        self.assertEqual(short, [])

    def test_grants_what_the_copy_grants_and_no_more(self):
        copy = self.template()
        wanted = dict(copy["permissions"])
        if not wanted:
            for job in copy["jobs"].values():
                for scope, level in job.get("permissions", {}).items():
                    if self.LEVEL[level] > self.LEVEL[wanted.get(scope, "none")]:
                        wanted[scope] = level
        self.assertEqual(self.written()["permissions"], wanted)

    def test_called_workflow_runs_the_copys_jobs(self):
        self.assertLessEqual(set(self.template()["jobs"]), set(self.called()["jobs"]))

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


class ArchitectureCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-architecture.yml", "architecture", staticmethod(h.architecture_caller)


class SettingsCheckCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-settings-check.yml", "settings-check", staticmethod(h.settings_check_caller)

    def test_hands_on_no_secret(self):
        self.assertNotIn("secrets", self.job())


class VerifyDoctorCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-verify-doctor.yml", "verify-doctor", staticmethod(h.verify_doctor_caller)

    def test_triggers_on_a_skill_change_on_main_and_a_dispatch(self):
        on = self.written()["on"]
        self.assertEqual(on["push"], {"branches": ["main"], "paths": [".claude/skills/verify-*/**"]})
        self.assertIn("workflow_dispatch", on)


class VerifyUpkeepCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-verify-upkeep.yml", "verify-upkeep", staticmethod(h.verify_upkeep_caller)


class InstallWorkflowsCaller(CopiedCaller, unittest.TestCase):
    NAME, JOB, WRITE = "agent-install-workflows.yml", "install-workflows", staticmethod(h.install_workflows_caller)

    def test_hands_on_only_the_owners_install_token(self):
        self.assertEqual(self.job()["secrets"], {"WORKFLOW_INSTALL_TOKEN": "${{ secrets.WORKFLOW_INSTALL_TOKEN }}"})

    def test_triggers_on_a_push_to_main_and_a_pull_request(self):
        self.assertEqual(self.written()["on"], {"push": {"branches": ["main"]}, "pull_request": None})


class Callers(unittest.TestCase):
    def test_install_writes_a_caller_for_every_called_workflow_but_the_docs_pass(self):
        self.assertEqual(h.CALLERS, {"agent.yml": h.caller, "agent-review.yml": h.review_caller,
                                     "agent-mention.yml": h.mention_caller, "agent-update-branch.yml": h.update_branch_caller,
                                     "agent-architecture.yml": h.architecture_caller,
                                     "agent-settings-check.yml": h.settings_check_caller,
                                     "agent-verify-doctor.yml": h.verify_doctor_caller,
                                     "agent-verify-upkeep.yml": h.verify_upkeep_caller,
                                     "agent-install-workflows.yml": h.install_workflows_caller})
        called = {p.name[len("called-"):] for p in (h.KIT / ".github/workflows").glob("called-*.yml")}
        self.assertEqual(called - set(h.CALLERS), {"agent-docs.yml", "agent-vercel-preview.yml", "agent-vercel-bootstrap.yml",
                                                   "agent-promote.yml"})

    def test_the_vercel_and_promotion_workflows_have_no_caller_in_the_harness_which_has_neither(self):
        self.assertFalse({"agent-vercel-preview.yml", "agent-vercel-bootstrap.yml", "agent-promote.yml"} & set(h.CALLERS))


class Sh(unittest.TestCase):
    def test_a_failing_command_raises_with_its_stderr(self):
        with self.assertRaisesRegex(RuntimeError, r"exited 3: gh: Resource not accessible \(HTTP 403\)"):
            h.sh("sh", "-c", "echo out; echo 'gh: Resource not accessible (HTTP 403)' >&2; exit 3")

    def test_returns_stdout_and_leaves_an_unchecked_failure_alone(self):
        self.assertEqual(h.sh("sh", "-c", "echo out"), "out\n")
        self.assertEqual(h.sh("sh", "-c", "echo out; exit 1", check=False), "out\n")


def gh_run(path, event="workflow_dispatch", created="2026-12-16T10:00:00Z", conclusion="success", called=None):
    return {"path": f".github/workflows/{path}", "event": event, "created_at": created, "status": "completed",
            "conclusion": conclusion, "html_url": "u", "referenced_workflows": [{"path": called}] if called else []}


class Scheduled(unittest.TestCase):
    SHA = CallerText.SHA

    def test_dispatches_the_architecture_settings_check_doctor_and_upkeep(self):
        self.assertEqual(set(h.SCHEDULED), {"agent-architecture.yml", "agent-settings-check.yml",
                                            "agent-verify-doctor.yml", "agent-verify-upkeep.yml"})

    def test_each_wants_every_job_of_its_called_workflow(self):
        for name, (_, jobs) in h.SCHEDULED.items():
            with open(h.KIT / f".github/workflows/called-{name}", encoding="utf-8") as fh:
                self.assertEqual(set(jobs), set(yaml.safe_load(fh)["jobs"]), name)

    def test_a_dispatched_run_is_found_skipped_or_not_and_only_after_since(self):
        runs = [gh_run("agent-architecture.yml", conclusion="skipped"), gh_run("agent-architecture.yml", created="2026-12-16T09:00:00Z"),
                gh_run("agent-architecture.yml", event="schedule"), gh_run("agent-verify-doctor.yml")]
        self.assertEqual(h.dispatched(runs, "agent-architecture.yml", "2026-12-16T09:30:00Z"), [runs[0]])

    def test_called_at_reads_the_called_workflow_and_commit(self):
        at = f"stevebargelt/stevieb-kit/.github/workflows/called-agent-verify-doctor.yml@{self.SHA}"
        self.assertTrue(h.called_at(gh_run("agent-verify-doctor.yml", called=at), "agent-verify-doctor.yml", self.SHA))
        self.assertFalse(h.called_at(gh_run("agent-verify-doctor.yml", called=at.replace(self.SHA, "0" * 40)), "agent-verify-doctor.yml", self.SHA))
        self.assertFalse(h.called_at(gh_run("agent-verify-doctor.yml"), "agent-verify-doctor.yml", self.SHA))

    def test_ended_as_compares_the_run_and_each_called_job(self):
        run = gh_run("agent-verify-doctor.yml", conclusion="failure")
        jobs = [{"name": "verify-doctor / pick", "conclusion": "success"}, {"name": "verify-doctor / doctor", "conclusion": "failure"},
                {"name": "verify-doctor / dispatch", "conclusion": "skipped"}]
        self.assertEqual(h.ended_as(run, jobs, *h.SCHEDULED["agent-verify-doctor.yml"]), [])
        self.assertEqual(len(h.ended_as(run, jobs[:2], *h.SCHEDULED["agent-verify-doctor.yml"])), 1)
        self.assertEqual(len(h.ended_as({**run, "conclusion": "success"}, jobs, *h.SCHEDULED["agent-verify-doctor.yml"])), 1)


class InstallWorkflows(unittest.TestCase):
    def test_a_pull_request_runs_the_stale_check_and_a_push_the_install(self):
        pr = [{"name": "install-workflows / stale", "conclusion": "success"}, {"name": "install-workflows / install", "conclusion": "skipped"}]
        push = [{"name": "install-workflows / stale", "conclusion": "skipped"}, {"name": "install-workflows / install", "conclusion": "success"}]
        self.assertEqual(h.ended_as(gh_run("x", event="pull_request"), pr, "success", h.INSTALL_ON["pull_request"]), [])
        self.assertEqual(h.ended_as(gh_run("x", event="push"), push, "success", h.INSTALL_ON["push"]), [])
        self.assertNotEqual(h.ended_as(gh_run("x", event="push"), pr, "success", h.INSTALL_ON["push"]), [])

    def test_installs_on_each_event_its_caller_triggers_on(self):
        self.assertEqual(set(h.INSTALL_ON), set(yaml.safe_load(h.install_workflows_caller(CallerText.SHA))[True]))


class FlatRuns(unittest.TestCase):
    def test_every_page_of_runs(self):
        self.assertEqual(h.flat_runs([{"workflow_runs": [1, 2]}, {"workflow_runs": [3]}, {"workflow_runs": []}]), [1, 2, 3])


class Stable(unittest.TestCase):
    wf = yaml.safe_load((pathlib.Path(__file__).resolve().parents[3] / ".github/workflows/kit-harness.yml").read_text())

    def test_the_harness_runs_on_each_push_to_main_it_proves(self):
        on = self.wf[True]
        self.assertEqual(on["push"]["branches"], ["main"])
        self.assertEqual(on["push"]["paths"], on["pull_request"]["paths"])

    def test_stable_moves_only_after_a_green_harness_on_a_push(self):
        job = self.wf["jobs"]["stable"]
        self.assertEqual(job["needs"], "harness")
        self.assertEqual(job["if"], "github.event_name == 'push' && needs.harness.result == 'success'")

    def test_stable_only_fast_forwards(self):
        run = self.wf["jobs"]["stable"]["steps"][0]["run"]
        self.assertIn("-F force=false", run)
        self.assertNotIn("force=true", run)
        self.assertEqual(self.wf["jobs"]["stable"]["steps"][0]["env"]["SHA"], "${{ github.sha }}")

    def test_only_the_stable_job_writes(self):
        self.assertEqual(self.wf["permissions"], {"contents": "read"})
        self.assertNotIn("permissions", self.wf["jobs"]["harness"])
        self.assertEqual(self.wf["jobs"]["stable"]["permissions"], {"contents": "write"})


if __name__ == "__main__":
    unittest.main()
