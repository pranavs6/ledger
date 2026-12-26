# Deploying to thinkeagle

Ledger runs as one pod in the `ledger` namespace on k3s. It uses the host's Postgres at `<host-ip>:5432`. Enclosures live on a hostPath volume at `<data-dir>`. Traefik serves it at:

- http://ledger.thinkeagle over WireGuard (AdGuard rewrite to `<wireguard-ip>`)
- http://ledger.local on the home LAN (avahi alias)

Both go through the same `lan_guard` as Pentagon.

All commands run on thinkeagle unless stated otherwise.

## 1. Database and role

```sh
PW="$(openssl rand -hex 24)"
sudo -u postgres psql -v pw="$PW" <<'SQL'
CREATE ROLE ledger LOGIN PASSWORD :'pw';
CREATE DATABASE ledger OWNER ledger;
REVOKE ALL ON DATABASE ledger FROM PUBLIC;
SQL
```

Pods connect from `10.42.0.0/16`. Check that Postgres listens on `<host-ip>` and that `pg_hba.conf` has a line like:

```
host  ledger  ledger  10.42.0.0/16  scram-sha-256
```

Reload with `sudo systemctl reload postgresql` if you add it. Migrations run when the pod starts.

## 2. Secret

Keep the URL in a root-only file and create the secret from it. Nothing secret is committed.

```sh
sudo install -m 600 /dev/null /root/secrets/ledger-db-url
printf 'postgres://ledger:%s@<host-ip>:5432/ledger' "$PW" | sudo tee /root/secrets/ledger-db-url >/dev/null
unset PW
sudo k3s kubectl create namespace ledger --dry-run=client -o yaml | sudo k3s kubectl apply -f -
sudo k3s kubectl -n ledger create secret generic ledger-db --from-file=url=/root/secrets/ledger-db-url
```

## 3. Hostnames

- AdGuard Home on the WireGuard hub: **Filters, DNS rewrites, Add**, `ledger.thinkeagle` to `<wireguard-ip>`. Back up `AdGuardHome.yaml` first, as was done for Pentagon.
- Home LAN: `sudo systemctl enable --now avahi-alias@ledger`.

## 4. Deploy

Copy `deploy/local.env.example` to `deploy/local.env` and fill in the SSH target, key, host IP and data directory. That file is gitignored. Then, from the Mac, on a clean tree:

```sh
LEDGER_SUDO_FILE=/path/to/sudo-password make deploy
```

This ships `git archive HEAD` to `~/ledger-releases/<commit>/` and runs `build.sh` there. That script builds `localhost/ledger:<timestamp>` with buildah, imports it into k3s, fills `HOST_IP` and `DATA_DIR` in the manifests, applies `deploy/*.yaml` from `/srv/k8s/ledger/` and waits for the rollout.

## 5. Your password

```sh
sudo k3s kubectl -n ledger exec -it deploy/ledger -- /nodejs/bin/node dist/cli.js passwd pranav
```

It asks twice and signs out every device.

## 6. Bring over the old ledger (optional)

The import reads a copy of the SQLite file and never writes to it. Running it twice skips what it already imported.

```sh
scp "$HOME/Library/Application Support/ledger/ledger.db"* thinkeagle:/tmp/
```

Then on thinkeagle. The image has no `tar`, so the files are streamed in through Node:

```sh
for f in /tmp/ledger.db*; do
  sudo k3s kubectl -n ledger exec -i deploy/ledger -- /nodejs/bin/node -e \
    "process.stdin.pipe(require('fs').createWriteStream('/tmp/' + process.argv[1]))" "$(basename "$f")" < "$f"
done
sudo k3s kubectl -n ledger exec deploy/ledger -- /nodejs/bin/node --disable-warning=ExperimentalWarning dist/cli.js import /tmp/ledger.db
rm /tmp/ledger.db*
```

## 7. Location Shortcut

Create a token in Settings and follow [docs/shortcut.md](docs/shortcut.md). The address is `http://ledger.thinkeagle/api/location`.

## Settings

`deploy/10-config.yaml` holds everything else:

| Variable | Meaning |
| --- | --- |
| `LEDGER_ALLOWED_HOSTS` | Host names accepted, against DNS rebinding |
| `LEDGER_TRUSTED_PROXIES` | Where `X-Forwarded-For` is believed, for the sign-in lockout |
| `LEDGER_TZ` | Time zone for dates, weeks and case references |
| `LEDGER_MAX_UPLOAD_MB` | Largest enclosure |
| `LEDGER_PUBLIC_URL` | Address shown in Settings for the Shortcut |

Apply a change with `make deploy`, or `kubectl apply -f deploy/10-config.yaml` and a rollout restart.
