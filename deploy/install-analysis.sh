#!/usr/bin/env bash
# Run as deploy on Edge after checking out the exact pushed IDE revision.
set -euo pipefail
cd "$(dirname "$0")/.."
sha=$(git rev-parse HEAD)
[[ "$sha" == "${1:?expected IDE commit}" ]] || exit 1
changes=$(git status --porcelain)
[[ -z "$changes" ]] || exit 1
id ide-analysis >/dev/null
install_worker() {
    sudo -n install -o root -g root -m 644 deploy/analysis-worker.py /usr/local/lib/innoprog-ide-worker.py
    cmp deploy/analysis-worker.py /usr/local/lib/innoprog-ide-worker.py
}

# The socket units start a fresh supervisor for each connection.
if [[ $# == 2 && ${2:-} == --worker-only ]]; then
    sudo -n systemctl is-active --quiet ide-analysis.service
    sudo -n systemctl is-active --quiet ide-cpp.socket
    sudo -n systemctl is-active --quiet ide-java.socket
    install_worker
    exit 0
fi
[[ $# == 1 ]] || exit 2
base=/opt/innoprog/ide-analysis
target=$base/releases/$sha
sudo -n install -d -m 755 "$target"
sudo -n install -m 644 language-server/{bridge.py,requirements.txt} "$target/"
sudo -n python3 -m venv "$base/venv"
sudo -n "$base/venv/bin/pip" install --disable-pip-version-check -r "$target/requirements.txt"
docker build --label "org.opencontainers.image.revision=$sha" -t "innoprog-ide-analysis:$sha" language-server
install_worker
for lang in cpp java; do
    for suffix in .socket @.service; do
        sed "s/@LANG@/$lang/g;s/@SHA@/$sha/g" "deploy/analysis-worker$suffix.in" |
            sudo -n tee "/etc/systemd/system/ide-$lang$suffix" >/dev/null
    done
done
sudo -n install -m 644 deploy/ide-analysis.service /etc/systemd/system/
sudo -n ln -sfn "$target" "$base/current"
sudo -n systemctl daemon-reload
sudo -n systemctl enable --now ide-cpp.socket ide-java.socket
sudo -n systemctl enable ide-analysis.service
sudo -n systemctl restart ide-analysis.service
sudo -n systemctl is-active ide-analysis.service ide-cpp.socket ide-java.socket
