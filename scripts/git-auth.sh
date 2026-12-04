#!/usr/bin/env bash
# ── Restauration de la session GitHub ────────────────────────────────
# Le serveur redémarre souvent et efface /home/ubuntu/.config et /home/ubuntu
# (dossier personnel). Le jeton est donc stocké ICI, dans le projet, qui est
# sauvegardé : ce script remet la session en place sans aucune saisie.
#
#   source scripts/git-auth.sh      # dans le projet
#   bash scripts/git-auth.sh        # ou directement
#
# Le jeton n'est jamais affiché ni poussé : .github-token et .git-credentials
# sont dans .gitignore.
set -u

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && pwd)"
TOKEN_FILE="$PROJECT_DIR/.github-token"
CRED_FILE="$PROJECT_DIR/.git-credentials"
GH_BIN="${GH_BIN:-$(command -v gh 2>/dev/null || true)}"

if [ ! -s "$TOKEN_FILE" ]; then
  echo "git-auth: aucun jeton enregistré ($TOKEN_FILE absent)" >&2
  return 1 2>/dev/null || exit 1
fi

TOKEN="$(tr -d ' \n\r' < "$TOKEN_FILE")"

# 1) Identifiants git (utilisés par « git push »).
umask 077
printf "https://natsu-242dev:%s@github.com\n" "$TOKEN" > "$CRED_FILE"
chmod 600 "$CRED_FILE"
git config --global credential.helper "store --file=$CRED_FILE"
git config --global user.name  "natsu-242dev"
git config --global user.email "natsu-242dev@users.noreply.github.com"

# 2) Client gh (optionnel) : configuration écrite hors du dossier personnel.
if [ -n "$GH_BIN" ] && [ -x "$GH_BIN" ]; then
  GH_CONFIG_DIR="${GH_CONFIG_DIR:-/tmp/ghconfig}"
  mkdir -p "$GH_CONFIG_DIR"
  umask 077
  if [ -f "$GH_CONFIG_DIR/hosts.yml" ]; then
    # Remplacer l'ancien jeton par le nouveau.
    sed -i "0,/oauth_token: .*/s//oauth_token: $TOKEN/" "$GH_CONFIG_DIR/hosts.yml"
  else
    printf 'github.com:\n    oauth_token: %s\n    git_protocol: https\n    users:\n        natsu-242dev:\n            oauth_token: %s\n    user: natsu-242dev\n' \
      "$TOKEN" "$TOKEN" > "$GH_CONFIG_DIR/hosts.yml"
  fi
  chmod 600 "$GH_CONFIG_DIR/hosts.yml"
  export GH_CONFIG_DIR
fi

echo "git-auth: session GitHub restaurée (${#TOKEN} caractères)"
