#!/bin/bash
# First boot of the VocabFlow server (Ubuntu 24.04 arm64): Docker, Compose, the ECR credential helper
# and the AWS CLI. Security updates are installed automatically (unattended-upgrades, Ubuntu default).
set -euxo pipefail
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 amazon-ecr-credential-helper unattended-upgrades
snap install aws-cli --classic
systemctl enable --now docker
mkdir -p /opt/vocabflow /root/.docker
chmod 700 /opt/vocabflow
echo '{"credsStore":"ecr-login"}' > /root/.docker/config.json
# Reboot for kernel updates at a quiet hour (Vietnam night).
cat > /etc/apt/apt.conf.d/52vocabflow-reboot <<'CONF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "19:30";
CONF
touch /opt/vocabflow/.bootstrapped
