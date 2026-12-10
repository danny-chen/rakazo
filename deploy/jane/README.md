# Jane deployment

Runs the rakazo fork on Jane (`rd02`, 192.168.100.62) as an independent platform: its own
database, its own Keycloak realm, its own certificates. The production host at
10.36.216.102 is not modified and is not a dependency except for the shared model gateway.

## What is here

| File | Purpose |
| --- | --- |
| `make-certs.sh` | Issues the CA and server certificate on Jane. Keys stay at `/etc/ai-workforce-poc/tls` (0600); nothing here writes a key into this repository. Re-running leaves an existing CA alone so installed browser trust keeps working. |
| `nginx-web.conf` | 5443 → rakazo web. Browsers only expose the microphone in a secure context. Carries WebSocket upgrades for the live session. |
| `nginx-keycloak.conf` | 6443 → Keycloak's plain HTTP on 8085. This is the address the OIDC issuer should use. |
| `compose.tls.yaml` | The two proxies. Certificate is not port-specific, so one pair serves both. |
| `.env.jane.example` | Every value with the reason it has that value. Copy to `.env`, `chmod 600`, fill the REQUIRED lines. |
| `bring-up.sh` | Starts the stack in dependency order and verifies each one-shot job. Replaces the hand-typed compose commands that left the first attempt broken. |

## Order of operations

```sh
sudo ./deploy/jane/make-certs.sh          # once; keys stay on the host
# create the rakazo client in Keycloak realm ai-workforce, put its secret in .env
cp deploy/jane/.env.jane.example .env && chmod 600 .env
docker compose -p ai-workforce-tls -f deploy/jane/compose.tls.yaml up -d
sudo ./deploy/jane/bring-up.sh            # the rakazo stack, in order
sudo ./deploy/jane/bring-up.sh --status   # read-only, any time
```

`bring-up.sh` refuses to run until every REQUIRED value in `.env` is filled, and it
checks that `secrets-postgres` actually received its `start` wrapper before reporting
success. See item 6 below for what happens when that check is skipped.

## Things that will bite you

1. **The model gateway address.** The GPU host answers as `192.168.30.231`; Jane has no route to
   `10.36.216.102` even though it is the same machine. Verified: `:4000` and `:8000` answer on
   the former, and `10.36.216.102` times out on every port from Jane.
2. **The model is a reasoning model.** With a small `max_tokens` the whole budget goes to
   reasoning and the reply is HTTP 200 with an **empty** content string — measured at 100,
   fine at 200 and 400. An agent with a small default looks broken rather than starved.
3. **`ENCRYPTION_KEY` cannot be recovered.** Losing it loses every encrypted record.
4. **Browser trust.** Install `/etc/ai-workforce-poc/tls/ca.crt` on each workstation, or the
   proxies will show a certificate warning.
5. **Do not reuse another service's database.** GitLab, Keycloak, Temporal, Odoo and Squash TM
   each have their own; this stack gets its own container and volume.
6. **Never use `--no-deps`, and never background an `up -d` with plain `nohup`.** This is how
   the first attempt broke, and the error message points somewhere else entirely.

   Every service starts through `entrypoint: [sh, /run/rakazo-secrets/start, ...]`, and that
   wrapper is written by the one-shot `secrets` service. The compose file already says
   `depends_on: {secrets: {condition: service_completed_successfully}}`, so a plain
   `up -d <service>` is correct. Two things defeat it:

   - **`--no-deps`** switches that protection off. Postgres then mounts an empty
     `secrets-postgres` volume, fails with
     `sh: 0: cannot open /run/rakazo-secrets/start: No such file`, and enters
     `Restarting (2)`. The message reads like a missing dependency; the dependency is
     declared and correct.
   - **`nohup … &`** inside an SSH exec channel is killed when the channel closes.
     `secrets`, `data-init` and `migrate` are `restart: "no"`, so a killed one never
     returns and its container is left stuck in `Created` — which compose then *reuses*
     instead of recreating.

   A timed-out invocation also leaves a process holding the project lock, so a later
   `up -d` fails in a way that does not say why. `bring-up.sh` kills anything matching
   the project name first, runs each one-shot job to `exit 0`, and refuses to continue
   past a failure. If you are hand-typing instead, use `setsid nohup … </dev/null >log 2>&1 &`
   and then poll the log — and never add `--no-deps`.
