#!/usr/bin/env bash
# Sets up Claude Code for this repo:
#   - .claude/settings.json, .claude/agents/*, .mcp.json   (from scripts/claude-config/)
#   - backend/.claude/skills                              (mirrors backend/.agents/skills)
#   - .claude/skills                                      (third-party skills, cloned fresh)
# Re-run any time to update skills to the latest upstream versions.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="$ROOT/.claude/skills"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$DEST" "$ROOT/.claude/agents" "$ROOT/backend/.claude/skills"

CFG="$ROOT/scripts/claude-config"
cp "$CFG/settings.json" "$ROOT/.claude/settings.json"
cp "$CFG"/agents/*.md "$ROOT/.claude/agents/"
cp "$CFG/mcp.json" "$ROOT/.mcp.json"
cp -r "$ROOT/backend/.agents/skills/." "$ROOT/backend/.claude/skills/"
echo "✓ settings, agents, .mcp.json, backend nestjs skills"

# repo | path inside repo holding skill folders ("." = repo root is one skill named by 3rd field)
SOURCES=(
  "anthropics/skills|skills"
  "DietrichGebert/ponytail|skills"
  "abhigyanpatwari/GitNexus|gitnexus-claude-plugin/skills"
  "nextlevelbuilder/ui-ux-pro-max-skill|.claude/skills"
  "dickwu/apple-design-skill|.|apple-design"
  "google/skills|skills"
  "GoogleChrome/modern-web-guidance|skills"
  "cloudflare/security-audit-skill|skills"
  "headroomlabs-ai/headroom|skills"
)

# Skills whose names clash with Claude Code built-in commands (Claude Code refuses to load them).
SKIP=("claude-api")
for s in "${SKIP[@]}"; do rm -rf "$DEST/$s"; done

for entry in "${SOURCES[@]}"; do
  IFS='|' read -r repo path name <<<"$entry"
  dir="$TMP/${repo//\//_}"
  echo "→ $repo"
  git clone -q --depth 1 "https://github.com/$repo.git" "$dir"

  if [[ "$path" == "." ]]; then
    rm -rf "$DEST/$name"; mkdir -p "$DEST/$name"
    cp -rL "$dir/SKILL.md" "$DEST/$name/"
    for sub in references scripts assets; do
      [[ -d "$dir/$sub" ]] && cp -rL "$dir/$sub" "$DEST/$name/"
    done
    echo "   + $name"
    continue
  fi

  # Every folder containing a SKILL.md (handles nested category dirs like google/skills)
  while IFS= read -r skillmd; do
    src="$(dirname "$skillmd")"
    skill="$(basename "$src")"
    if [[ " ${SKIP[*]} " == *" $skill "* ]]; then echo "   - $skill (skipped: built-in command)"; continue; fi
    rm -rf "$DEST/$skill"
    cp -rL "$src" "$DEST/$skill"
    echo "   + $skill"
  done < <(find -L "$dir/$path" -name SKILL.md -not -path '*/node_modules/*' | sort)
done

echo "Done: $(find "$DEST" -maxdepth 2 -name SKILL.md | wc -l) skills in $DEST"
