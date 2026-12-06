#!/usr/bin/env bash
# Read-only network check for Claude Code and git push problems.
# Run from the repo root:  bash scripts/net-check.sh   then paste the output to Claude.
# It changes nothing and prints no secrets.

line() { printf '\n== %s\n' "$1"; }

line "Proxy settings"
env | grep -i -E '^(https?|no|all)_proxy=' | sed -E 's#://[^:@/]+:[^@/]+@#://***:***@#' || echo "(none set)"

line "HTTPS reachability (code 000 = blocked or no connection)"
for url in https://api.anthropic.com https://claude.ai https://console.anthropic.com https://github.com https://registry.npmjs.org; do
  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "$url" 2>&1)
  err=$(curl -sS -o /dev/null -m 10 "$url" 2>&1 | head -1)
  printf '%-32s %s %s\n' "$url" "$code" "$err"
done

line "Claude Code"
command -v claude >/dev/null && claude --version 2>&1 | head -1 || echo "claude command not found"

line "GitHub SSH on port 22"
ssh -T -o ConnectTimeout=10 -o BatchMode=yes git@github.com 2>&1 | head -2

line "GitHub SSH over port 443 (fallback)"
ssh -T -o ConnectTimeout=10 -o BatchMode=yes -p 443 git@ssh.github.com 2>&1 | head -2

line "SSH keys loaded"
ssh-add -l 2>&1 | head -5

line "Git identity and remote"
git config --global user.name; git config --global user.email
git remote -v
git status -sb | head -3

line "Push test (dry run, sends nothing)"
timeout 30 git push --dry-run 2>&1 | tail -5

line "Local firewall (firewalld)"
command -v firewall-cmd >/dev/null && firewall-cmd --state 2>&1 || echo "firewalld not installed"
