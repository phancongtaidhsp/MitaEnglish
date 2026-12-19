#!/bin/bash
# Runs on the server (through AWS Systems Manager): writes .env from SSM Parameter Store
# (/vocabflow/*; SecureString values decrypted) and (re)starts the stack with the given image.
#   deploy-on-server.sh <image-uri> <domain>
set -euo pipefail
IMAGE="$1"; DOMAIN="$2"; REGION="${AWS_REGION:-ap-southeast-1}"
cd /opt/vocabflow
umask 077
{
  echo "VOCABFLOW_IMAGE=$IMAGE"
  echo "DOMAIN=$DOMAIN"
  aws ssm get-parameters-by-path --region "$REGION" --path /vocabflow/ --with-decryption \
    --query 'Parameters[].[Name,Value]' --output text |
    while IFS=$'\t' read -r name value; do echo "${name#/vocabflow/}=$value"; done
} > .env
docker compose pull --quiet
docker compose up -d --remove-orphans
docker image prune -f >/dev/null
docker compose ps --format '{{.Service}} {{.State}} {{.Status}}'
