# {{NAME}}

A reference repo: read to understand, never changed. Remote: `{{REMOTE}}`. Clone: `{{CLONE}}`.

**Last read at:** (not read yet: the commit `git -C {{CLONE}} rev-parse HEAD` printed when it was)

## What it is

{{WHAT}}

## Architecture

## Where things live

## What changed

Before reading, bring the clone up to date: `git -C {{CLONE}} pull --ff-only`. What changed since the
last read is `git -C {{CLONE}} log --oneline <last read>..HEAD`. Read it, record here what matters,
then set **Last read at** to the new commit.
