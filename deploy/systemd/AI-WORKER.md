# Supervised AI worker deployment reference (systemd)

This is a host-adaptable reference, not an enabled service or production deployment record. It deliberately does not set the AI worker enablement or production approval flags. The worker remains disabled unless an operator explicitly provisions those values after all release and operational gates are approved.

## Prerequisites

- Apply migrations through `0029_ai_task_worker_control.sql`.
- Install the exact reviewed application commit and production dependencies into `/opt/virgoscorpio-hub/current`.
- Create a dedicated non-login `virgoscorpio-hub` service account. The account must not own or modify the release tree.
- Provision `/etc/virgoscorpio-hub/ai-worker.env` through the approved secret manager. Set owner `root`, group `virgoscorpio-hub`, and mode `0640` or stricter.
- Set `DATABASE_URL` to a dedicated non-superuser worker principal with required queue privileges and read-only heartbeat/control access. Never use the operator control role or a PostgreSQL owner/superuser.
- Keep `VIRGOSCORPIO_HUB_AI_WORKER_CONTROL_DATABASE_URL` out of this service environment. It belongs only to the separately authorized operator CLI environment.
- Configure the approved AI payload encryption key/keyring, provider credentials, bounded worker settings, and telemetry export credentials using the deployment secret process. Do not put secrets in the unit or repository.
- Keep `VIRGOSCORPIO_HUB_AI_QUEUE_WORKER_ENABLED` unset/false and `VIRGOSCORPIO_HUB_WORKER_APPROVED` unset/false until the deployment owner explicitly approves worker execution. Production startup requires both gates.

## Install and inspect

1. Review `virgoscorpio-hub-ai-worker.service` and adjust paths, Node executable, service account, resource limits, and hardening for the target host.
2. Verify that the environment file is not readable by unrelated users and contains no operator-only database credential.
3. Run `systemd-analyze verify /etc/systemd/system/virgoscorpio-hub-ai-worker.service`.
4. Copy the reviewed unit to `/etc/systemd/system/`, then run `systemctl daemon-reload`. Do not enable/start it until the required approvals and deployment gates are recorded.
5. After approval, use `systemctl enable --now virgoscorpio-hub-ai-worker.service`; inspect `systemctl status` and `journalctl -u virgoscorpio-hub-ai-worker.service`.
6. Verify heartbeat readiness with `npm run ai-worker:ready`. Set `VIRGOSCORPIO_HUB_AI_WORKER_EXPECTED_INSTANCES` to the approved replica count, and optionally set `VIRGOSCORPIO_HUB_AI_WORKER_READINESS_ID` to scope the check to a logical worker ID. The check exits non-zero when the expected count of fresh `running` instances is not present, a matching instance is stale/failed, the result is truncated, or the heartbeat schema is unavailable.

The readiness command is an external probe, not a systemd `Type=notify` integration. Wire it into the target platform readiness mechanism with its own probe cadence and timeout; do not treat a systemd process-active state as proof that the worker is ready.

## Pause, drain, restart and rollback

- Use `npm run ai-worker:control -- pause --reason "..."` through the separate operator environment to stop new claims. Pause does not cancel in-flight provider work or stop the process.
- For process shutdown, use `systemctl stop`; systemd sends `SIGTERM` and the worker records `draining` before graceful shutdown. Confirm the final heartbeat is `stopped`.
- `Restart=on-failure` restarts only after abnormal exit. Review repeated restarts and database/schema/credential failures; do not mask them by increasing restart frequency.
- Resume queue consumption only through the audited operator CLI after checking queue state and current deployment approvals. Resume does not set worker feature flags.
- Roll back only to an application version compatible with already-applied additive migrations. Keep migration 0029 and audit history intact; do not drop control/heartbeat tables as part of routine rollback.

## Host qualification still required

Before production use, qualify the unit on the exact OS image and target systemd version; verify service identity, file permissions, outbound network policy, memory/CPU/file-descriptor limits, signal handling, restart behavior, stale-heartbeat recovery, and rollback. Define and test deployment-specific alert thresholds and routing for stale/missing workers, repeated restarts, queue age/backlog, retries, terminal failures, provider latency, and provider delivery failures. This reference does not authorize production enablement.