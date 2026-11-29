# Lore Studio

How to run, test and lay out the code is in `CONTRIBUTING.md`, and its house rules apply. This file is how each change gets made.

## Workflow

Coco is new to git: explain git and terminal steps simply, one at a time. The goal is speed: size the process to the change, and never leave Coco waiting. The `ship` and `release` skills follow these steps.

### Sizes

- **Tiny** (a typo, a colour, a spacing or wording fix): no issue, no plan, no review agent. The PR is the record.
- **Normal** (a bug fix, small polish): a short issue, then start right away. The plan goes in the PR description.
- **Big** (a new feature): use the `grilling` skill to interview Coco as much as it takes, write the plan into the issue, and wait for Coco to approve it (label `ready`). Before posting a plan, check each worked example in it (a rounding, a before and after) against the rule it illustrates.

Changes already agreed in chat can be built together without waiting for approval. Issues opened by other people: label and summarize them, and build nothing until Coco picks one.

### Steps

1. **Build** on a branch named after the issue or change, e.g. `42-music-shuffle`, starting from the latest `main` on GitHub rather than Coco's local folder. Bundle related tiny and normal fixes into one PR so Coco tests them together. Add a test with every feature or bug fix. Run the lint checks from `CONTRIBUTING.md` before opening the PR.
2. **PR.** Open a normal PR (not a draft), with the PR template filled in and `Fixes #<issue>` when there is one. Don't bump the version here.
   - Commit as `Coco <183875663+cococolacake@users.noreply.github.com>`.
   - Commits and PRs carry no AI attribution lines and no session links.
   - `gh pr` commands use GraphQL, which is blocked in Claude sessions. Use the REST API: `gh api repos/cococolacake/lore-studio/pulls -f title=... -f head=... -f base=main -F body=@body.md`.
3. **Review** (normal and big only). A subagent that didn't write the code runs `code-review` on the branch, against the issue and "Keep it lean" below. Start it as soon as the PR is open so it runs while Coco tests. Fix what it finds, or say why not.
4. **Coco tests it** with `.\test-pr.bat <PR number>` from the repo folder. It switches to the PR's branch, installs anything new and starts the app. `git checkout main` goes back.
5. **Merge.** Coco merges, or says "merge 42" and Claude runs `gh api -X PUT repos/cococolacake/lore-studio/pulls/42/merge`.
6. **Keep going.** While Coco tests one PR, start the next one on its own branch.
7. **Release** only when Coco says so, once a batch has built up (the `release` skill). The release PR bumps `__version__` in `studio/__init__.py`. Merging it posts the release, and `.github/release_notes.py` adds the notes of every PR merged since the last release.
8. **Wrap-up.** Comment on the issue with what's done and what's left. A retro is optional: do one only when something went wrong or felt slow, and suggest a change to this file when the same thing went wrong twice.

## Keep it lean

- Build exactly what the issue asks for. Put other ideas in the PR description as suggestions.
- Comments explain why, never what. Keep the one-line header at the top of each file.
- Add a helper, option or flag only when something uses it now.
- Handle the errors that can really happen and let the rest surface.
- Every import and variable is used. Remove debug logging and commented-out code before review.
- Reuse an existing helper before writing a new one.
- Fluff you spot outside the issue goes in the PR description, for its own `cleanup` issue.
- When new CSS has to override existing rules, check its specificity against them, and test the computed value rather than just the attributes.

## Rules for this repo

- Lore Studio is its own app: never mention or link Coco's other apps, in code, docs or UI.
- Labels and buttons explain themselves. Skip hint text that repeats a label; keep setup steps, warnings and syntax help.
- AI works with Claude and with local models (Ollama and other OpenAI-compatible servers).
- Write without em dashes, in the UI, docs, issues and PRs.
- Files listed in `.github/check_shared.py` are shared with a sister app; flag changes to them in the PR.

## Agent skills

### Issue tracker

Issues live in this repo's GitHub Issues, used through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

needs-plan, needs-info, ready, ready-for-human, wontfix, with bug, feature, polish and cleanup for the type. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `CONTEXT.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
