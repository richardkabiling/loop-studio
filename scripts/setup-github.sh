#!/usr/bin/env bash
# Interactive setup wizard for human-only Git & GitHub bootstrap steps for loop-studio.
set -euo pipefail

REPO_SLUG="richardkabiling/loop-studio"
REPO_URL="https://github.com/${REPO_SLUG}.git"

echo "=== Loop Studio — Git & GitHub Bootstrap Wizard ==="
echo "This script walks through human-only setup steps: git init, gh CLI install/auth, labels, and solo branch protection."
echo

# 1. Initialize git repository if needed
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "[OK] Git repository already initialized."
else
  read -r -p "Initialize git repo on branch 'main' now? [Y/n] " ans
  if [[ "${ans:-Y}" =~ ^[Yy]$ ]]; then
    git init -b main
    echo "[OK] Initialized git repo on 'main'."
  fi
fi

# 2. Configure local .githooks
if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git config core.hooksPath .githooks
  chmod +x .githooks/pre-commit .githooks/pre-push
  echo "[OK] Configured core.hooksPath = .githooks."

  if ! git remote get-url origin >/dev/null 2>&1; then
    read -r -p "Add git remote 'origin' -> ${REPO_URL}? [Y/n] " ans
    if [[ "${ans:-Y}" =~ ^[Yy]$ ]]; then
      git remote add origin "${REPO_URL}"
      echo "[OK] Added origin remote."
    fi
  else
    echo "[OK] Remote 'origin' already set: $(git remote get-url origin)"
  fi
fi

# 3. Verify gh CLI installation
if ! command -v gh >/dev/null 2>&1; then
  echo
  echo "[ACTION NEEDED] GitHub CLI ('gh') is not installed."
  echo "Install it on Ubuntu/WSL2 with:"
  echo "  (type -p wget >/dev/null || (sudo apt update && sudo apt-get install wget -y)) \\"
  echo "  && sudo mkdir -p -m 755 /etc/apt/keyrings \\"
  echo "  && out=\$(mktemp) && wget -nv -O\$out https://cli.github.com/packages/githubcli-archive-keyring.gpg \\"
  echo "  && cat \$out | sudo tee /etc/apt/keyrings/githubcli-archive-keyring.gpg > /dev/null \\"
  echo "  && sudo chmod go+r /etc/apt/keyrings/githubcli-archive-keyring.gpg \\"
  echo "  && echo \"deb [arch=\$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main\" | sudo tee /etc/apt/sources.list.d/github-cli.list > /dev/null \\"
  echo "  && sudo apt update && sudo apt install gh -y"
  echo
  echo "Re-run ./scripts/setup-github.sh after installing gh."
  exit 0
fi
echo "[OK] Found $(gh --version | head -n 1)"

# 4. Authenticate gh CLI
if ! gh auth status >/dev/null 2>&1; then
  echo
  echo "[ACTION NEEDED] Authenticate with GitHub:"
  gh auth login
fi
echo "[OK] GitHub CLI authenticated."

# 5. Seed standard label taxonomy
read -r -p "Seed Loop Studio labels (type:*, phase:*, tier:*, status:*, target:*) on ${REPO_SLUG}? [Y/n] " ans
if [[ "${ans:-Y}" =~ ^[Yy]$ ]]; then
  LABELS=(
    "type:epic|5319e7|Top-level Epic parent issue"
    "type:work-item|0052cc|Single buildable Work Item child issue"
    "phase:intent|7c3aed|Intent phase"
    "phase:design|0d9488|Design phase"
    "phase:plan|d97706|Plan phase"
    "phase:build|db2777|Build phase"
    "phase:improve|64748b|Improve phase"
    "tier:routine|00a05a|Routine change tier"
    "tier:expedited|ffb400|Expedited change tier"
    "tier:standard|0a5cff|Standard change tier"
    "tier:emergency|e6261f|Emergency change tier"
    "status:in-progress|fbca04|Work Item actively in progress"
    "status:awaiting-epic-pr|0e8a16|Work Item built locally, awaiting consolidated Epic PR"
  )
  TARGETS=(
    schema kb engine templates tooling server web
    skill-entrypoint skill-explore skill-collaborate skill-generate skill-document
    evals docs-public docs-contributing
    harness-rubrics harness-agents harness-runtime harness-docs repo-infra
  )
  for entry in "${LABELS[@]}"; do
    IFS="|" read -r name color desc <<< "$entry"
    gh label create "$name" --repo "$REPO_SLUG" --color "$color" --description "$desc" --force
  done
  for target in "${TARGETS[@]}"; do
    gh label create "target:${target}" --repo "$REPO_SLUG" --color "ededed" --description "Target: ${target}" --force
  done
  echo "[OK] Labels seeded."
fi

# 6. Solo-friendly branch protection (requires CI, blocks force-push, allows solo self-merge)
read -r -p "Apply solo-friendly branch protection on 'main' (requires Tier 0 & Tier 1 CI checks, blocks force-push, no 2nd human reviewer required)? [y/N] " ans
if [[ "${ans:-N}" =~ ^[Yy]$ ]]; then
  gh api --method PUT "repos/${REPO_SLUG}/branches/main/protection" \
    --input - <<'JSON'
{
  "required_status_checks": {
    "strict": true,
    "contexts": [
      "Tier 0 — Static, Linters & Sync",
      "Tier 1 — Unit & Contract Tests"
    ]
  },
  "enforce_admins": false,
  "required_pull_request_reviews": null,
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
  echo "[OK] Solo-friendly branch protection applied to 'main'."
fi

echo
echo "=== Setup complete! Run 'npm run harness:doctor' to verify environment health. ==="
