---
name: push
description: Commit the user's in-scope changes and push the current branch to its GitHub remote. Use for /push, requests to push to GitHub, and the GitHub step of /deploy.
---

# Push

1. Inspect the current repository, branch, GitHub remote, upstream, working tree and staged changes. Use the existing upstream or establish it on the matching GitHub remote. Preserve unrelated changes and skip generated local files and credentials.
2. Review and stage the requested changes. Run checks appropriate to the changes if they have not already run. Commit with a concise message if there are staged changes. If the intended work is already committed, push those commits directly.
3. Push the current branch. If the remote is ahead, fetch and reconcile it while preserving both sides of the change. Use a regular push. If the configured credential helper stalls or uses the wrong GitHub account, retry with the authenticated GitHub CLI account that has access. Confirm the remote branch contains the intended commit.
4. Report the branch and commit or a specific blocker. This skill ends at GitHub.
