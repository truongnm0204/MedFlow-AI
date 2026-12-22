#!/usr/bin/env bash
# MedFlowAI production deploy helper.
#
# Usage:
#   sudo ./scripts/deploy.sh frontend   # default: Node check, npm ci, build, rsync dist -> /var/www/medflow
#   sudo ./scripts/deploy.sh backend    # docker compose build + up for backend/ai-service/ollama
#   sudo ./scripts/deploy.sh all        # backend then frontend
#
# Environment overrides:
#   WEB_ROOT=/var/www/medflow
#   ENV_FILE=/opt/medflow/.env.prod
#   SKIP_NGINX_RELOAD=1 to skip nginx -t/reload after frontend rsync.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONTEND_DIR="$ROOT/medflow-ai-frontend"
WEB_ROOT="${WEB_ROOT:-/var/www/medflow}"
ENV_FILE="${ENV_FILE:-$ROOT/.env.prod}"
COMPOSE_FILE="$ROOT/docker-compose.prod.yml"
ACTION="${1:-frontend}"

if [ "$(id -u)" -eq 0 ]; then
    SUDO=""
elif command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
else
    echo "ERROR: need root or sudo to write $WEB_ROOT and reload nginx." >&2
    exit 1
fi

check_node() {
    if ! command -v node >/dev/null 2>&1; then
        echo "ERROR: node not found. Install Node 22 LTS (Vite 8 requires ^20.19.0 || ^22.12.0 || >=24.0.0)." >&2
        exit 1
    fi

    local version major minor
    version="$(node -v | sed 's/^v//')"
    IFS=. read -r major minor _ <<< "$version"

    if { [ "$major" -eq 20 ] && [ "$minor" -ge 19 ]; } \
        || { [ "$major" -eq 22 ] && [ "$minor" -ge 12 ]; } \
        || [ "$major" -ge 24 ]; then
        echo "Node v$version OK"
    else
        echo "ERROR: Node v$version unsupported. Vite 8 requires ^20.19.0 || ^22.12.0 || >=24.0.0 (recommend Node 22 LTS)." >&2
        exit 1
    fi
}

deploy_frontend() {
    check_node

    if ! command -v rsync >/dev/null 2>&1; then
        echo "ERROR: rsync not found (sudo apt-get install -y rsync)." >&2
        exit 1
    fi

    cd "$FRONTEND_DIR"
    echo "==> npm ci"
    npm ci --no-audit --no-fund
    echo "==> npm run build"
    npm run build

    echo "==> deploy dist/ -> $WEB_ROOT"
    $SUDO mkdir -p "$WEB_ROOT"
    $SUDO rsync -a --delete "$FRONTEND_DIR/dist/" "$WEB_ROOT/"

    if [ "${SKIP_NGINX_RELOAD:-0}" != "1" ] \
        && command -v nginx >/dev/null 2>&1 \
        && [ -f /etc/nginx/sites-enabled/medflow.conf ]; then
        echo "==> nginx -t && reload"
        $SUDO nginx -t
        $SUDO systemctl reload nginx
    else
        echo "Skipping nginx reload (not installed, site missing, or SKIP_NGINX_RELOAD=1)."
    fi
}

deploy_backend() {
    if ! command -v docker >/dev/null 2>&1; then
        echo "ERROR: docker not found." >&2
        exit 1
    fi
    if [ ! -f "$ENV_FILE" ]; then
        echo "ERROR: $ENV_FILE not found. Copy .env.prod.example to .env.prod, fill values, chmod 600." >&2
        exit 1
    fi

    cd "$ROOT"
    echo "==> docker compose build backend ai-service"
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" build backend ai-service
    echo "==> docker compose up -d"
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" up -d
    docker compose --env-file "$ENV_FILE" -f "$COMPOSE_FILE" ps
}

case "$ACTION" in
    frontend)
        deploy_frontend
        ;;
    backend)
        deploy_backend
        ;;
    all)
        deploy_backend
        deploy_frontend
        ;;
    *)
        echo "Usage: $0 [frontend|backend|all]" >&2
        exit 2
        ;;
esac
