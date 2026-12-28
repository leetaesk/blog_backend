#!/usr/bin/env bash
# Runs on the API host. Reuse the host's app environment and existing PostgreSQL network.
set -Eeuo pipefail
cd "$HOME"
exec 9>"$HOME/.blog-deploy.lock"
flock -n 9 || { echo "Another deployment is running"; exit 1; }
release=${1:?missing commit SHA}
[[ "$release" =~ ^[0-9a-f]{40}$ ]]
image="leetaesk/blog_backend:$release"
site=/etc/nginx/sites-available/default
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sudo nginx -t
sudo cat "$site" > "$work/original"
active=$(sed -nE 's/^ *proxy_pass http:\/\/(localhost|127\.0\.0\.1):([0-9]+); *$/\2/p' "$work/original")
case "$active" in
  3000) old=blog-backend; port=3101 ;;
  3101) old=blog-api-3101; port=3102 ;;
  3102) old=blog-api-3102; port=3101 ;;
  *) echo "Unrecognized API upstream"; exit 1 ;;
esac
new=blog-api-$port
[[ $(docker inspect -f '{{.State.Running}}' "$old") == true ]]
if [[ $(docker inspect -f '{{.State.Running}}' "$new" 2>/dev/null || true) == true ]]; then
  echo "Standby port still active, refusing to replace it"; exit 1
fi

cat > "$work/slot.yml" <<YAML
services:
  app:
    image: $image
    container_name: $new
    restart: unless-stopped
    environment:
      BLOG_RELEASE: "$release"
    ports: !override
      - "127.0.0.1:$port:3000"
networks:
  default: !override
    name: ubuntu_default
    external: true
YAML
compose=(docker compose -p "$new" -f docker-compose.yml -f "$work/slot.yml")
"${compose[@]}" config --quiet
sed -E "s|proxy_pass http://(localhost\|127[.]0[.]0[.]1):$active;|proxy_pass http://127.0.0.1:$port;|" "$work/original" > "$work/next"
grep -Fq "proxy_pass http://127.0.0.1:$port;" "$work/next"
if [[ ${2:-} == --check ]]; then exit 0; fi

install_site() {
  sudo install -m 644 "$1" "$site.blog-next"
  sudo mv "$site.blog-next" "$site"
  sudo nginx -t
  sudo systemctl reload nginx
}
switched=false
rollback() {
  trap - ERR
  echo "Activation failed, keeping $old"
  if [[ $switched == true ]]; then
    docker start "$old" >/dev/null
    install_site "$work/original"
    # Do not interrupt requests already accepted by the candidate.
    drain
  fi
  if docker inspect "$new" >/dev/null 2>&1; then docker stop -t 20 "$new"; fi
  exit 1
}
drain() {
  for _ in {1..120}; do
    if ! ps -C nginx -o args= | grep -q 'worker process is shutting down'; then return 0; fi
    sleep 1
  done
  echo 'Nginx still has active requests'; return 1
}
ready() {
  local response
  response=$(curl -fsS --max-time 4 "$@" 2>/dev/null || true)
  [[ "$response" == "$release" ]]
}
wait_ready() {
  # Cold starts on the small host can exceed a minute after extracting layers.
  local deadline=$((SECONDS + 180))
  while (( SECONDS < deadline )); do
    if ready "$@"; then return 0; fi
    sleep 1
  done
  echo "Health check failed"; return 1
}

# Pull by immutable commit tag while the old API continues to serve requests.
nice -n 15 docker pull "$image"
trap rollback ERR
"${compose[@]}" up -d --no-deps --force-recreate --pull never app
wait_ready "http://127.0.0.1:$port/health/ready"
curl -fsS --max-time 6 "http://127.0.0.1:$port/api/categories" >/dev/null
sudo cmp "$site" "$work/original"
switched=true
install_site "$work/next"
public=(--resolve api.leetaesk.com:443:127.0.0.1 https://api.leetaesk.com/health/ready)
wait_ready "${public[@]}"
for _ in {1..5}; do sleep 1; ready "${public[@]}"; done
drain
docker update --restart unless-stopped "$old" >/dev/null
docker stop -t 30 "$old"
docker exec "$new" touch /tmp/blog-jobs-active
trap - ERR
echo "Active: $new ($release)"
