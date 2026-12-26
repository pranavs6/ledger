#!/bin/sh
set -eu
cd "$(dirname "$0")"
HOST_IP="${1:?host ip}"
DATA_DIR="${2:?data dir}"
TAG="${3:-$(date +%Y%m%d%H%M)}"
sudo buildah bud --network=host --layers -t "localhost/ledger:$TAG" -f Dockerfile .
sudo rm -f /tmp/ledger.tar
sudo buildah push "localhost/ledger:$TAG" "oci-archive:/tmp/ledger.tar:localhost/ledger:$TAG"
sudo k3s ctr images import /tmp/ledger.tar
sudo rm -f /tmp/ledger.tar
sudo mkdir -p /srv/k8s/ledger
sudo cp deploy/*.yaml /srv/k8s/ledger/
sudo sed -i "s/IMAGE_TAG/$TAG/" /srv/k8s/ledger/20-deployment.yaml
sudo sed -i "s|HOST_IP|$HOST_IP|" /srv/k8s/ledger/40-networkpolicy.yaml
sudo sed -i "s|DATA_DIR|$DATA_DIR|" /srv/k8s/ledger/15-storage.yaml
sudo k3s kubectl apply -f /srv/k8s/ledger/
sudo k3s kubectl -n ledger rollout status deploy/ledger --timeout=120s
echo "deployed localhost/ledger:$TAG"
