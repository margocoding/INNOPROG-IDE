#!/usr/bin/env bash
# Run as deploy on Edge after checking out the exact pushed IDE revision.
set -euo pipefail
cd "$(dirname "$0")/.."
sha=$(git rev-parse HEAD)
[[ "$sha" == "${1:?expected IDE commit}" && -z "$(git status --porcelain)" ]]
account=ide-analysis
home=/home/$account
uid=$(id -u "$account")
[[ "$(getent passwd "$account" | cut -d: -f6)" == "$home" ]]
as_user() {
    sudo -n -Hu "$account" env XDG_RUNTIME_DIR="/run/user/$uid" DOCKER_HOST="unix:///run/user/$uid/docker.sock" "$@"
}
as_user docker info --format '{{.SecurityOptions}}' | grep -qw rootless
target=$home/releases/$sha
sudo -n install -d -o "$account" -g "$account" "$target" "$home/.config/systemd/user"
sudo -n install -m 644 language-server/{Dockerfile,start.sh,bridge.py,requirements.txt} "$target/"
as_user python3 -m venv "$home/venv"
as_user "$home/venv/bin/pip" install --disable-pip-version-check -r "$target/requirements.txt"
as_user docker build --label "org.opencontainers.image.revision=$sha" -t "innoprog-ide-analysis:$sha" "$target"
printf 'IDE_ANALYSIS_IMAGE=innoprog-ide-analysis:%s\n' "$sha" | sudo -n tee "$target/revision" >/dev/null
sudo -n install -m 644 deploy/ide-analysis.service "$home/.config/systemd/user/"
as_user ln -sfn "$target" "$home/current"
as_user systemctl --user daemon-reload
as_user systemctl --user enable ide-analysis.service
as_user systemctl --user restart ide-analysis.service
as_user systemctl --user is-active ide-analysis.service
