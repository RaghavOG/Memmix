from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import click
import questionary
import platform
from rich.console import Console
from rich.panel import Panel
from watchdog.events import FileSystemEventHandler
from watchdog.observers import Observer

from . import __version__
from .config import (
    create_default_config,
    get_config_path,
    get_logs_dir,
    get_vault_dir,
    load_config,
    load_sync_state,
    save_config,
    save_sync_state,
)
from .credentials import detect_credential_backend, get_secret, set_secret
from .handoff import list_recent_local_sessions, perform_handoff
from .importers import import_web_history
from .providers import ALL_PROVIDER_IDS, detect_all_providers, get_provider_adapter
from .opener import open_http_url
from .storage import (
    GitHubStorageAdapter,
    MongoStorageAdapter,
    MultiStorageAdapter,
    PostgresStorageAdapter,
    render_session_markdown,
)
from .types import ProviderId, SessionBundle
from .vault import archive_bundles_to_vault, load_vault_manifest, verify_vault_integrity

console = Console()

DEFAULT_DASHBOARD_URL = "https://memmix.raghavsingla.tech/dashboard"

MEMMIX_CONTACT = {
    "author": "Raghav Singla",
    "github": "https://github.com/RaghavOG",
    "repository": "https://github.com/RaghavOG/Memmix",
    "email": "04raghavsingla28@gmail.com",
    "issues": "https://github.com/RaghavOG/Memmix/issues",
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class SyncFailedError(click.ClickException):
    """At least one storage destination failed; the CLI exits non-zero."""


def _try_gh_token() -> str | None:
    try:
        res = subprocess.run(["gh", "auth", "token"], capture_output=True, text=True)
        if res.returncode != 0:
            return None
        token = (res.stdout or "").strip()
        return token or None
    except Exception:
        return None


def _build_storage(config: dict[str, Any]):
    storage_type = config.get("storage", "github")
    adapters = []

    if "github" in storage_type:
        gh_cfg = config.get("github") or {}
        repo = gh_cfg.get("repo")
        if not repo:
            raise click.ClickException("GitHub repository is not configured. Run `memmix-py init` first.")
        adapters.append(
            GitHubStorageAdapter(
                repo=repo,
                branch=gh_cfg.get("branch", "main"),
                token=get_secret("github_token"),
                device_id=config["deviceId"],
            )
        )

    if "mongodb" in storage_type:
        uri = get_secret("mongodb_uri")
        if not uri:
            raise click.ClickException("MongoDB URI not found in credential store. Run `memmix-py init`.")
        m_cfg = config.get("mongodb") or {}
        adapters.append(
            MongoStorageAdapter(
                uri=uri,
                database=m_cfg.get("database", "memmix"),
                sessions_collection=m_cfg.get("sessionsCollection", "sessions"),
                messages_collection=m_cfg.get("messagesCollection", "messages"),
            )
        )

    if "postgres" in storage_type:
        uri = get_secret("postgres_uri")
        if not uri:
            raise click.ClickException("PostgreSQL URI not found in credential store. Run `memmix-py init`.")
        p_cfg = config.get("postgres") or {}
        adapters.append(PostgresStorageAdapter(uri=uri, schema=p_cfg.get("schema", "public")))

    if not adapters:
        raise click.ClickException(f"Unsupported storage configuration: {storage_type}")
    return adapters[0] if len(adapters) == 1 else MultiStorageAdapter(adapters)


@click.group(context_settings={"help_option_names": ["-h", "--help"]})
@click.version_option(__version__, "-V", "--version", prog_name="memmix")
def cli() -> None:
    """Memmix (Python) — Collect, redact, and sync AI coding conversations across devices."""


@cli.command()
@click.option("--storage", type=click.Choice(["github", "mongodb", "postgres", "github+mongodb", "github+postgres"]), default=None)
def init(storage: str | None) -> None:
    """Interactive first-time setup wizard."""
    console.print(Panel.fit("[bold cyan]Memmix Setup (Python)[/bold cyan]"))
    existing = load_config()
    detections = detect_all_providers(existing)

    summary_lines = []
    for d in detections:
        if d.detected:
            summary_lines.append(f"[green]✓[/green] [bold]{d.display_name}[/bold] — {d.session_count} chats ({d.base_dir})")
        else:
            summary_lines.append(f"[dim]○ {d.display_name} — not detected locally[/dim]")
    console.print(Panel("\n".join(summary_lines), title="STEP 1 OF 3 · PROVIDERS"))

    selected: list[str] = questionary.checkbox(
        "Which AI tools do you want Memmix to sync? (Space to toggle, Enter to confirm)",
        choices=[
            questionary.Choice(
                title=f"{d.display_name} ({d.session_count} detected)" if d.detected else f"{d.display_name} (not found yet)",
                value=d.provider,
                checked=d.detected,
            )
            for d in detections
        ],
    ).ask()
    if not selected:
        raise click.Abort()

    config = existing or create_default_config()
    for pid in ALL_PROVIDER_IDS:
        cur_p = config["providers"].setdefault(pid, {"enabled": False, "accountLabel": "default"})
        cur_p["enabled"] = pid in selected

    for pid in selected:
        cur_p = config["providers"].setdefault(pid, {"enabled": True, "accountLabel": "default"})
        cur_label = cur_p.get("accountLabel", "default")
        label = questionary.text(f"Account label for {pid} (e.g. work / personal):", default=cur_label).ask()
        if label is None:
            raise click.Abort()
        cur_p["accountLabel"] = label.strip() or "default"

    if not storage:
        storage = questionary.select(
            "STEP 2 OF 3 · STORAGE — Where should your conversations be stored?",
            choices=[
                questionary.Choice("Private GitHub repository (Recommended)", value="github"),
                questionary.Choice("My own MongoDB / MongoDB Atlas", value="mongodb"),
                questionary.Choice("My own PostgreSQL / Supabase / Neon", value="postgres"),
                questionary.Choice("Both: GitHub + MongoDB", value="github+mongodb"),
                questionary.Choice("Both: GitHub + PostgreSQL", value="github+postgres"),
            ],
            default=config.get("storage", "github"),
        ).ask()
        if not storage:
            raise click.Abort()
    config["storage"] = storage

    if "github" in storage:
        repo = questionary.text(
            "Private GitHub repository (owner/repo):",
            default=(config.get("github") or {}).get("repo", ""),
            validate=lambda v: True if "/" in v else "Enter owner/repo (e.g. RaghavOG/memmix-backup)",
        ).ask()
        if repo is None:
            raise click.Abort()
        branch = questionary.text("Git branch:", default=(config.get("github") or {}).get("branch", "main")).ask()
        if branch is None:
            raise click.Abort()
        config["github"] = {"repo": repo.strip(), "branch": branch.strip() or "main"}

        gh_token = _try_gh_token()
        token_to_save: str | None = None
        if gh_token and questionary.confirm("Detected logged-in `gh` CLI token. Store it securely for Memmix?", default=True).ask():
            token_to_save = gh_token
        if not token_to_save:
            pat = questionary.password("GitHub Personal Access Token (leave blank to rely on git credentials):").ask()
            if pat and pat.strip():
                token_to_save = pat.strip()
        if token_to_save:
            set_secret("github_token", token_to_save)

    if "mongodb" in storage:
        mongo_uri = questionary.password(
            "MongoDB Connection URI:",
            validate=lambda v: True if v.startswith("mongodb") else "Enter a valid mongodb:// or mongodb+srv:// URI",
        ).ask()
        if mongo_uri is None:
            raise click.Abort()
        db_name = questionary.text("MongoDB Database Name:", default=(config.get("mongodb") or {}).get("database", "memmix")).ask()
        sessions_col = questionary.text("Sessions Collection:", default=(config.get("mongodb") or {}).get("sessionsCollection", "sessions")).ask()
        config["mongodb"] = {
            "database": (db_name or "memmix").strip(),
            "sessionsCollection": (sessions_col or "sessions").strip(),
            "messagesCollection": (config.get("mongodb") or {}).get("messagesCollection", "messages"),
        }
        set_secret("mongodb_uri", mongo_uri.strip())

    if "postgres" in storage:
        pg_uri = questionary.password(
            "PostgreSQL / Supabase / Neon Connection URI:",
            validate=lambda v: True if v.startswith("postgres") else "Enter a valid postgres:// or postgresql:// URI",
        ).ask()
        if pg_uri is None:
            raise click.Abort()
        schema = questionary.text("PostgreSQL Schema:", default=(config.get("postgres") or {}).get("schema", "public")).ask()
        config["postgres"] = {"schema": (schema or "public").strip()}
        set_secret("postgres_uri", pg_uri.strip())

    default_dev = config.get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", socket.gethostname().lower())
    dev_id = questionary.text("STEP 3 OF 3 · DEVICE — Identify this machine:", default=default_dev).ask()
    if dev_id is None:
        raise click.Abort()
    config["deviceId"] = dev_id.strip() or default_dev
    config["redactSecrets"] = bool(
        questionary.confirm("Automatically redact API keys, tokens, and DB passwords before syncing?", default=True).ask()
    )

    save_config(config)
    dash_url = os.environ.get("MEMMIX_DASHBOARD_URL") or config.get("dashboardUrl") or DEFAULT_DASHBOARD_URL
    console.print(f"\n[green]✓[/green] Configuration saved to [cyan]{get_config_path()}[/cyan]")
    console.print(f"[green]✓[/green] Credentials protected with [cyan]{detect_credential_backend()}[/cyan]")
    console.print("\n1. Run [bold cyan]memmix-py sync[/bold cyan] to sync your conversations now.")
    console.print(f"2. Run [bold cyan]memmix-py open[/bold cyan] (or visit [cyan]{dash_url}[/cyan]) to view them in the web dashboard.")


@cli.command()
@click.option("-p", "--provider", type=click.Choice(ALL_PROVIDER_IDS), default=None)
@click.option("--json", "as_json", is_flag=True, help="Output JSON")
def scan(provider: str | None, as_json: bool) -> None:
    """Discover local conversations across Antigravity, Claude Code, and Codex."""
    config = load_config()
    results = [get_provider_adapter(provider, config).detect()] if provider else detect_all_providers(config)

    enriched = []
    for r in results:
        adapter = get_provider_adapter(r.provider, config)
        files = adapter.discover() if r.detected else []
        total_bytes = sum(f.size for f in files)
        latest = datetime.fromtimestamp(files[0].mtime_ms / 1000.0, tz=timezone.utc).isoformat() if files else None
        enriched.append({**r.to_dict(), "totalBytes": total_bytes, "latest": latest})

    if as_json:
        click.echo(json.dumps(enriched, indent=2))
        return

    console.print("\n[bold]Memmix Local Scan (Python)[/bold]\n")
    for item in enriched:
        icon = "[green]✓[/green]" if item["detected"] else "[dim]○[/dim]"
        mb = item["totalBytes"] / (1024 * 1024)
        console.print(f"{icon} [bold]{item['displayName']}[/bold] ({item['provider']})")
        console.print(f"  Path:     [dim]{item['baseDir']}[/dim]")
        console.print(f"  Chats:    [cyan]{item['sessionCount']}[/cyan] ({mb:.2f} MB)")
        if item["latest"]:
            console.print(f"  Latest:   [dim]{item['latest']}[/dim]")
        console.print("")


def _run_sync_impl(full: bool = False, provider: str | None = None, dry_run: bool = False) -> None:
    config = load_config()
    if not config:
        raise click.ClickException("No Memmix configuration found. Run `memmix-py init` first.")

    state = load_sync_state()
    provider_ids: list[ProviderId] = (
        [provider]  # type: ignore[list-item]
        if provider
        else [pid for pid, pcfg in config["providers"].items() if pcfg.get("enabled")]  # type: ignore[misc]
    )

    pending = []
    for pid in provider_ids:
        adapter = get_provider_adapter(pid, config)
        account_label = config["providers"].get(pid, {}).get("accountLabel", "default")
        for f in adapter.discover():
            prev = state["files"].get(f.file_path)
            if not full and prev and prev.get("mtimeMs") == f.mtime_ms and prev.get("size") == f.size:
                continue
            pending.append((pid, f, account_label))

    if not pending:
        console.print("[green]✓ Everything is already up to date (0 changed sessions).[/green]")
        return

    console.print(f"[cyan]Found {len(pending)} new or updated session(s) to {'inspect (dry-run)' if dry_run else 'sync'}...[/cyan]")
    if dry_run:
        for pid, f, _ in pending[:25]:
            console.print(f"  • [{pid}] {f.external_id}")
        return

    storage = _build_storage(config)
    storage.connect()

    synced_new = 0
    synced_updated = 0
    skipped = 0
    errors: list[str] = []
    storage_errors: list[str] = []
    archived_bundles: list[SessionBundle] = []
    # File cursors are only committed once every active destination accepted the data (incl. close/push).
    new_file_entries: dict[str, dict[str, Any]] = {}

    try:
        for pid, f, account_label in pending:
            adapter = get_provider_adapter(pid, config)
            is_update = f.file_path in state["files"]
            try:
                bundle = adapter.parse(f, device_id=config["deviceId"], account_label=account_label, redact=config.get("redactSecrets", True))
            except Exception as exc:
                errors.append(f"{pid}/{f.external_id}: {exc}")
                continue
            if not bundle:
                skipped += 1
                continue
            archived_bundles.append(bundle)
            try:
                storage.upsert_session(bundle.session)
                storage.upsert_messages(bundle.session.id, bundle.messages)
            except Exception as exc:
                storage_errors.append(f"{pid}/{f.external_id}: {exc}")
                continue
            new_file_entries[f.file_path] = {
                "mtimeMs": f.mtime_ms,
                "size": f.size,
                "contentHash": bundle.session.content_hash,
                "lastSyncedAt": _now_iso(),
                "sessionId": bundle.session.id,
            }
            if is_update:
                synced_updated += 1
            else:
                synced_new += 1
    finally:
        close_error: str | None = None
        try:
            storage.close()
        except Exception as exc:
            close_error = str(exc)

    if close_error:
        storage_errors.append(f"close/push: {close_error}")
        # Nothing was durably written for this batch: keep every file pending for the next run.
        new_file_entries = {}
        synced_new = synced_updated = 0

    state["files"].update(new_file_entries)
    synced = synced_new + synced_updated
    now = _now_iso()
    state["lastSyncAt"] = now
    if isinstance(storage, MultiStorageAdapter):
        failed_names = storage.failed_adapter_names()
        for rep in storage.reports:
            prev_dest = state["destinations"].get(rep.adapter_name, {})
            ok = rep.ok and rep.adapter_name not in failed_names
            adapter_errors = [f.error for f in storage.failures if f.adapter_name == rep.adapter_name]
            state["destinations"][rep.adapter_name] = {
                "lastSuccessAt": now if ok else prev_dest.get("lastSuccessAt"),
                "lastError": None if ok else (rep.error or "; ".join(adapter_errors[:3]) or "unknown error"),
                "syncedCount": prev_dest.get("syncedCount", 0) + (synced if ok else 0),
            }
        for rep in storage.connect_failures:
            storage_errors.append(f"{rep.adapter_name}: could not connect: {rep.error}")
    else:
        prev_dest = state["destinations"].get(storage.name, {})
        ok = not storage_errors
        state["destinations"][storage.name] = {
            "lastSuccessAt": now if ok else prev_dest.get("lastSuccessAt"),
            "lastError": None if ok else storage_errors[0],
            "syncedCount": prev_dest.get("syncedCount", 0) + synced,
        }

    save_sync_state(state)
    if archived_bundles:
        try:
            archive_bundles_to_vault(archived_bundles)
        except Exception:
            pass
    get_logs_dir().mkdir(parents=True, exist_ok=True)
    with open(get_logs_dir() / "sync.log", "a", encoding="utf-8") as lf:
        lf.write(
            f"[{now}] synced={synced} skipped={skipped} errors={len(errors)} "
            f"storage_errors={len(storage_errors)} storage={storage.name}\n"
        )

    console.print(f"[green]✓ Synced {synced} session(s) ({synced_new} new, {synced_updated} updated) to [bold]{storage.name}[/bold][/green]")
    dash_url = os.environ.get("MEMMIX_DASHBOARD_URL") or config.get("dashboardUrl") or DEFAULT_DASHBOARD_URL
    console.print(f"[dim]  View in dashboard: {dash_url} (or run `memmix-py open`)[/dim]")
    if errors:
        console.print(f"[yellow]⚠ {len(errors)} session(s) could not be parsed:[/yellow]")
        for e in errors[:10]:
            console.print(f"  [dim]- {e}[/dim]")
    if storage_errors:
        console.print(f"[red]✗ {len(storage_errors)} storage failure(s); affected sessions stay pending:[/red]")
        for e in storage_errors[:10]:
            console.print(f"  [red]- {e}[/red]")
        raise SyncFailedError(f"{len(storage_errors)} storage destination failure(s) during sync")


@cli.command()
@click.option("-f", "--full", is_flag=True, help="Re-sync all sessions ignoring cursor cache")
@click.option("-p", "--provider", type=click.Choice(ALL_PROVIDER_IDS), default=None)
@click.option("--dry-run", is_flag=True, help="Show pending sessions without writing")
def sync(full: bool, provider: str | None, dry_run: bool) -> None:
    """Sync new and updated conversations to your configured storage."""
    _run_sync_impl(full=full, provider=provider, dry_run=dry_run)


WATCHED_SUFFIXES = (".jsonl", ".json", ".md", ".vscdb")


def is_watched_path(event: Any) -> bool:
    paths = [str(getattr(event, "src_path", "") or ""), str(getattr(event, "dest_path", "") or "")]
    return any(p.endswith(WATCHED_SUFFIXES) for p in paths if p)


class CoalescingRunner:
    """Run ``fn`` without overlap; a trigger that arrives mid-run schedules exactly one more run."""

    def __init__(self, fn) -> None:
        self._fn = fn
        self._lock = threading.Lock()
        self._running = False
        self._pending = False

    def trigger(self) -> None:
        with self._lock:
            if self._running:
                self._pending = True
                return
            self._running = True
        try:
            while True:
                self._fn()
                with self._lock:
                    if not self._pending:
                        self._running = False
                        return
                    self._pending = False
        except BaseException:
            with self._lock:
                self._running = False
                self._pending = False
            raise


@cli.command()
@click.option("-d", "--debounce", default=5000, show_default=True, help="Debounce delay in ms")
def watch(debounce: int) -> None:
    """Continuously monitor local provider logs and sync updates."""
    config = load_config()
    if not config:
        raise click.ClickException("No Memmix configuration found. Run `memmix-py init` first.")

    debounce_s = max(1.0, debounce / 1000.0)
    watch_paths = [
        str(get_provider_adapter(pid, config).get_base_dir())  # type: ignore[arg-type]
        for pid, pcfg in config["providers"].items()
        if pcfg.get("enabled")
    ]

    console.print("[cyan]Running initial sync before watching...[/cyan]")
    _run_sync_impl()
    console.print("\n[bold]Watching for conversation updates:[/bold]")
    for wp in watch_paths:
        console.print(f"  • [dim]{wp}[/dim]")
    console.print(f"[dim]Debounce: {debounce}ms · Press Ctrl+C to stop[/dim]\n")

    lock = threading.Lock()
    timer_holder: dict[str, threading.Timer | None] = {"t": None}
    def run_once() -> None:
        try:
            _run_sync_impl()
        except Exception as exc:
            console.print(f"[red]Watch sync failed:[/red] {exc}")

    runner = CoalescingRunner(run_once)
    trigger = runner.trigger

    class Handler(FileSystemEventHandler):
        def on_any_event(self, event) -> None:
            if event.is_directory or not is_watched_path(event):
                return
            with lock:
                if timer_holder["t"] is not None:
                    timer_holder["t"].cancel()
                t = threading.Timer(debounce_s, trigger)
                t.daemon = True
                t.start()
                timer_holder["t"] = t

    observer = Observer()
    handler = Handler()
    for wp in watch_paths:
        if Path(wp).exists():
            observer.schedule(handler, wp, recursive=True)
    observer.start()

    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        console.print("\n[dim]Stopping Memmix watcher...[/dim]")
        observer.stop()
    observer.join()


@cli.command()
def status() -> None:
    """Show device, credential, and sync status."""
    config = load_config()
    if not config:
        console.print("[yellow]Memmix is not initialized yet. Run `memmix-py init`.[/yellow]")
        return

    state = load_sync_state()
    console.print("\n[bold]Memmix Status (Python)[/bold]\n")
    console.print(f"Device ID:     [cyan]{config['deviceId']}[/cyan]")
    console.print(f"Config File:   [dim]{get_config_path()}[/dim]")
    console.print(f"Storage Mode:  [cyan]{config['storage']}[/cyan]")
    console.print(f"Redaction:     {'[green]enabled[/green]' if config.get('redactSecrets') else '[yellow]disabled[/yellow]'}")
    console.print(f"Last Sync:     {state.get('lastSyncAt') or '[dim]never[/dim]'}")
    console.print(f"Tracked Files: [cyan]{len(state.get('files', {}))}[/cyan]\n")
    console.print("[bold]Credentials:[/bold]")
    console.print(f"  Backend:     {detect_credential_backend()}")
    console.print(f"  GitHub PAT:  {'[green]stored[/green]' if get_secret('github_token') else '[dim]not set[/dim]'}")
    console.print(f"  MongoDB URI: {'[green]stored[/green]' if get_secret('mongodb_uri') else '[dim]not set[/dim]'}")
    console.print(f"  Postgres URI:{'[green]stored[/green]' if get_secret('postgres_uri') else '[dim]not set[/dim]'}\n")


@cli.command()
def providers() -> None:
    """List detected AI coding tools and session counts."""
    config = load_config()
    results = detect_all_providers(config)
    console.print("\n[bold]Supported AI Providers (Python)[/bold]\n")
    for r in results:
        enabled = config["providers"].get(r.provider, {}).get("enabled", True) if config else r.detected
        label = config["providers"].get(r.provider, {}).get("accountLabel", "default") if config else "default"
        icon = "[green]✓[/green]" if r.detected else "[dim]○[/dim]"
        console.print(f"{icon} [bold]{r.display_name}[/bold] ({r.provider})")
        console.print(f"  Detected: {'yes' if r.detected else 'no'} · Sync: {'enabled' if enabled else 'disabled'} · Account: {label}")
        console.print(f"  Base Dir: [dim]{r.base_dir}[/dim]")
        console.print(f"  Sessions: [cyan]{r.session_count}[/cyan]\n")


@cli.command("config")
@click.option("--device", default=None, help="Update device ID")
@click.option("--dashboard", default=None, help="Update dashboard URL for `memmix-py open`")
@click.option("--redact", type=click.Choice(["true", "false"]), default=None, help="Toggle secret redaction")
@click.option("--account", default=None, help="Update account label (e.g. antigravity=work)")
@click.option("--reset", is_flag=True, help="Remove local config.json")
def config_cmd(device: str | None, dashboard: str | None, redact: str | None, account: str | None, reset: bool) -> None:
    """Inspect or update Memmix configuration."""
    if reset:
        get_config_path().unlink(missing_ok=True)
        console.print("[yellow]Removed Memmix config.json.[/yellow]")
        return

    config = load_config()
    if not config:
        raise click.ClickException("No config found. Run `memmix-py init` first.")

    modified = False
    if device:
        config["deviceId"] = device
        modified = True
    if dashboard:
        config["dashboardUrl"] = dashboard
        modified = True
    if redact is not None:
        config["redactSecrets"] = redact == "true"
        modified = True
    if account:
        if "=" not in account:
            raise click.ClickException("Use `--account provider=label`")
        prov, label = account.split("=", 1)
        if prov not in ALL_PROVIDER_IDS:
            raise click.ClickException(f"Unknown provider: {prov}")
        config["providers"].setdefault(prov, {"enabled": True, "accountLabel": "default"})["accountLabel"] = label
        modified = True

    if modified:
        save_config(config)
        console.print("[green]✓ Updated configuration.[/green]")
    click.echo(json.dumps(config, indent=2))


@cli.command()
def doctor() -> None:
    """Diagnose Python, Git, providers, credentials, and storage connectivity."""
    console.print("\n[bold]Memmix Doctor (Python)[/bold]\n")
    console.print(f"[green]✓[/green] Python {sys.version.split()[0]} (requires >=3.10)")

    for tool in ("git", "gh"):
        res = subprocess.run([tool, "--version"], capture_output=True, text=True)
        if res.returncode == 0:
            console.print(f"[green]✓[/green] {res.stdout.splitlines()[0].strip()}")
        else:
            console.print(f"[yellow]![/yellow] {tool} not found")

    console.print(f"[green]✓[/green] Credential backend: {detect_credential_backend()}")
    config = load_config()
    if not config:
        console.print("[yellow]![/yellow] Memmix not initialized yet (run `memmix-py init`)")
        return

    console.print(f"[green]✓[/green] Config loaded (device={config['deviceId']}, storage={config['storage']})")
    for p in detect_all_providers(config):
        console.print(f"{'[green]✓[/green]' if p.detected else '[dim]○[/dim]'} {p.display_name}: {p.session_count if p.detected else 'not found'}")

    try:
        adapter = _build_storage(config)
        adapter.connect()
        adapter.close()
        console.print(f"[green]✓[/green] Storage connection ({adapter.name}) verified\n")
    except Exception as exc:
        console.print(f"[red]✗[/red] Storage connection failed: {exc}\n")
        sys.exit(1)


@cli.command("export")
@click.option("-f", "--format", "fmt", type=click.Choice(["md", "json"]), default="md")
@click.option("-o", "--out", default="./memmix-export")
@click.option("-p", "--provider", type=click.Choice(ALL_PROVIDER_IDS), default=None)
def export_cmd(fmt: str, out: str, provider: str | None) -> None:
    """Export local conversations to Markdown or JSON."""
    config = load_config()
    out_dir = Path(out).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    device_id = (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", socket.gethostname().lower())
    redact = (config or {}).get("redactSecrets", True)
    pids: list[ProviderId] = [provider] if provider else list(ALL_PROVIDER_IDS)  # type: ignore[assignment]

    exported = 0
    for pid in pids:
        adapter = get_provider_adapter(pid, config)
        label = (config or {}).get("providers", {}).get(pid, {}).get("accountLabel", "default")
        for f in adapter.discover():
            bundle = adapter.parse(f, device_id=device_id, account_label=label, redact=redact)
            if not bundle:
                continue
            dest = out_dir / pid
            dest.mkdir(parents=True, exist_ok=True)
            safe = re.sub(r"[^a-z0-9._-]", "_", f.external_id, flags=re.IGNORECASE)
            if fmt == "json":
                payload = {"session": bundle.session.to_dict(), "messages": [m.to_dict() for m in bundle.messages]}
                (dest / f"{safe}.json").write_text(json.dumps(payload, indent=2), encoding="utf-8")
            else:
                (dest / f"{safe}.md").write_text(render_session_markdown(bundle.session, bundle.messages), encoding="utf-8")
            exported += 1

    console.print(f"[green]✓ Exported {exported} session(s) as {fmt.upper()} to [cyan]{out_dir}[/cyan][/green]")


@cli.command()
@click.option("--json", "as_json", is_flag=True, help="Output JSON")
def contact(as_json: bool) -> None:
    """Show maintainer GitHub and email contact information."""
    if as_json:
        click.echo(json.dumps(MEMMIX_CONTACT, indent=2))
        return
    console.print("\n[bold]Memmix Contact & Maintainer Info[/bold]\n")
    console.print(f"Author:     [cyan]{MEMMIX_CONTACT['author']}[/cyan]")
    console.print(f"GitHub:     [cyan]{MEMMIX_CONTACT['github']}[/cyan]")
    console.print(f"Repository: [cyan]{MEMMIX_CONTACT['repository']}[/cyan]")
    console.print(f"Email:      [cyan]{MEMMIX_CONTACT['email']}[/cyan]")
    console.print(f"Issues:     [dim]{MEMMIX_CONTACT['issues']}[/dim]\n")


def _copy_to_clipboard(text: str) -> bool:
    sys_name = platform.system().lower()
    try:
        if sys_name == "windows":
            escaped = text.replace("'", "''")
            res = subprocess.run(
                ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", f"Set-Clipboard -Value '{escaped}'"],
                capture_output=True,
            )
            return res.returncode == 0
        if sys_name == "darwin":
            res = subprocess.run(["pbcopy"], input=text.encode("utf-8"), capture_output=True)
            return res.returncode == 0
    except Exception:
        pass
    return False


def _run_handoff_impl(
    from_provider: str | None,
    to_provider: str | None,
    session_query: str | None,
    cwd: str | None,
    limit: int,
    launch: bool,
    include_tools: bool = False,
    include_thinking: bool = False,
) -> None:
    config = load_config()
    device_id = (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", socket.gethostname().lower())
    candidates = list_recent_local_sessions(from_provider, device_id)  # type: ignore[arg-type]
    if not candidates:
        raise click.ClickException("No local sessions found to hand off.")

    chosen = None
    if session_query:
        q_low = session_query.lower()
        for c in candidates:
            if c["externalId"] == session_query or session_query in c["externalId"] or q_low in c["title"].lower():
                chosen = c
                break
        if not chosen:
            raise click.ClickException(f'No session matched "{session_query}".')
    else:
        picked = questionary.select(
            "Select a conversation to continue in another AI tool:",
            choices=[
                questionary.Choice(
                    title=f"[{c['provider']}] {c['title']} ({c['externalId'][:12]})",
                    value=c["filePath"],
                )
                for c in candidates[:25]
            ],
        ).ask()
        if not picked:
            raise click.Abort()
        chosen = next((c for c in candidates if c["filePath"] == picked), None)

    if not chosen:
        return

    if not to_provider:
        to_provider = questionary.select(
            f"Continue this {chosen['provider']} chat inside which tool?",
            choices=[
                questionary.Choice(
                    title="Claude Code (claude --resume)"
                    if pid == "claude-code"
                    else "OpenAI Codex (codex resume)"
                    if pid == "codex"
                    else "Antigravity (workspace handoff + clipboard)",
                    value=pid,
                )
                for pid in ("claude-code", "codex", "antigravity")
                if pid != chosen["provider"]
            ],
        ).ask()
        if not to_provider:
            raise click.Abort()

    adapter = get_provider_adapter(chosen["provider"], config)
    files = adapter.discover()
    match = next((f for f in files if f.file_path == chosen["filePath"]), None)
    if not match:
        raise click.ClickException("Selected session file no longer exists on disk.")

    account_label = (config or {}).get("providers", {}).get(chosen["provider"], {}).get("accountLabel", "default")
    bundle = adapter.parse(match, device_id=device_id, account_label=account_label, redact=(config or {}).get("redactSecrets", True))
    if not bundle:
        raise click.ClickException("Selected session had no parseable messages.")

    target_cwd = str(Path(cwd or bundle.session.project_path or Path.cwd()).resolve())
    res = perform_handoff(
        bundle,
        to_provider,  # type: ignore[arg-type]
        cwd=target_cwd,
        max_messages=limit,
        include_tools=include_tools,
        include_thinking=include_thinking,
    )
    copied = _copy_to_clipboard(res.prompt_text)

    console.print(f"\n[green]✓ Cross-provider handoff ready ({res.source_provider} → {res.target_provider})[/green]")
    console.print(f"  Source Chat:  [dim]{bundle.session.title}[/dim]")
    console.print(f"  Target File:  [cyan]{res.target_file_path}[/cyan]")
    console.print(f"  Handoff MD:   [dim]{res.handoff_markdown_path}[/dim]")
    if copied:
        console.print("  Clipboard:    [green]continuation prompt copied[/green]")
    console.print("")

    if res.resume_command:
        console.print(f"Run this in [cyan]{target_cwd}[/cyan] to continue:")
        console.print(f"  [bold cyan]{res.resume_command}[/bold cyan]\n")
        if launch:
            subprocess.run(res.resume_command, cwd=target_cwd, shell=True)
    else:
        console.print("Open Antigravity in that workspace and paste the prompt from your clipboard.\n")


@cli.command("handoff")
@click.option("--from", "from_provider", type=click.Choice(["antigravity", "claude-code", "codex"]), default=None)
@click.option("--to", "to_provider", type=click.Choice(["antigravity", "claude-code", "codex"]), default=None)
@click.option("-s", "--session", "session_query", default=None, help="Source session ID or title substring")
@click.option("--cwd", default=None, help="Working directory for target session")
@click.option("-l", "--limit", default=80, show_default=True, help="Max recent conversational turns to include")
@click.option("--launch", is_flag=True, help="Immediately launch the target CLI resume command")
@click.option("--include-tools", is_flag=True, help="Include raw tool calls and tool results in handoff")
@click.option("--include-thinking", is_flag=True, help="Include assistant thinking blocks in handoff")
def handoff_cmd(from_provider, to_provider, session_query, cwd, limit, launch, include_tools, include_thinking) -> None:
    """Copy & continue a chat from one AI tool (e.g. Antigravity) inside another (e.g. Claude Code or Codex)."""
    _run_handoff_impl(from_provider, to_provider, session_query, cwd, limit, launch, include_tools, include_thinking)


@cli.command("continue")
@click.option("--from", "from_provider", type=click.Choice(["antigravity", "claude-code", "codex"]), default=None)
@click.option("--to", "to_provider", type=click.Choice(["antigravity", "claude-code", "codex"]), default=None)
@click.option("-s", "--session", "session_query", default=None, help="Source session ID or title substring")
@click.option("--cwd", default=None, help="Working directory for target session")
@click.option("-l", "--limit", default=80, show_default=True, help="Max recent conversational turns to include")
@click.option("--launch", is_flag=True, help="Immediately launch the target CLI resume command")
@click.option("--include-tools", is_flag=True, help="Include raw tool calls and tool results in handoff")
@click.option("--include-thinking", is_flag=True, help="Include assistant thinking blocks in handoff")
def continue_cmd(from_provider, to_provider, session_query, cwd, limit, launch, include_tools, include_thinking) -> None:
    """Alias for `memmix-py handoff`."""
    _run_handoff_impl(from_provider, to_provider, session_query, cwd, limit, launch, include_tools, include_thinking)


def _open_dashboard_impl(url: str | None, local: bool, print_only: bool) -> None:
    config = load_config() or {}
    target = (
        "http://localhost:3456/dashboard"
        if local
        else url or os.environ.get("MEMMIX_DASHBOARD_URL") or config.get("dashboardUrl") or DEFAULT_DASHBOARD_URL
    )
    console.print(f"\n[bold]Memmix Dashboard:[/bold] [cyan]{target}[/cyan]\n")
    if print_only:
        return
    if not open_http_url(target):
        console.print("[yellow]Could not auto-open browser (only http(s) URLs are opened). Paste the URL above into your browser.[/yellow]")
        return
    console.print("[dim]Opened in your default browser. Sign in and connect your GitHub / MongoDB / PostgreSQL source.[/dim]")


@cli.command("open")
@click.option("--url", default=None, help="Custom dashboard URL")
@click.option("--local", is_flag=True, help="Open http://localhost:3456/dashboard")
@click.option("--print-only", is_flag=True, help="Print dashboard URL without opening browser")
def open_cmd(url: str | None, local: bool, print_only: bool) -> None:
    """Open the Memmix web dashboard in your browser."""
    _open_dashboard_impl(url, local, print_only)


@cli.command("ui")
@click.option("--url", default=None, help="Custom dashboard URL")
@click.option("--local", is_flag=True, help="Open http://localhost:3456/dashboard")
@click.option("--print-only", is_flag=True, help="Print dashboard URL without opening browser")
def ui_cmd(url: str | None, local: bool, print_only: bool) -> None:
    """Alias for `memmix-py open`."""
    _open_dashboard_impl(url, local, print_only)


def _serve_impl(port: int, no_open: bool) -> None:
    from .serve import start_local_server

    server, bound_port, _index = start_local_server(
        port=port,
        open_browser=not no_open,
        sync_fn=lambda: _run_sync_impl(full=False, provider=None, dry_run=False),
    )
    url = f"http://127.0.0.1:{bound_port}"
    console.print("")
    console.print("[bold]Memmix Local Command Center[/bold]")
    console.print(f"  URL:  [cyan]{url}[/cyan]")
    console.print("  Mode: [green]100% local · 127.0.0.1 only[/green]")
    console.print("  Press Ctrl+C to stop.")
    console.print("")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


@cli.command("serve")
@click.option("-p", "--port", type=int, default=4545, help="Localhost port (default: 4545)")
@click.option("--no-open", is_flag=True, help="Do not auto-open the browser")
def serve_cmd(port: int, no_open: bool) -> None:
    """Launch the local-first Memmix Command Center on 127.0.0.1."""
    _serve_impl(port, no_open)


@cli.command("local")
@click.option("-p", "--port", type=int, default=4545, help="Localhost port (default: 4545)")
@click.option("--no-open", is_flag=True, help="Do not auto-open the browser")
def local_cmd(port: int, no_open: bool) -> None:
    """Alias for `memmix-py serve`."""
    _serve_impl(port, no_open)


@cli.command("import")
@click.argument("file_path", type=click.Path(exists=True))
@click.option("--from", "source", type=click.Choice(["chatgpt", "claude", "claude-web"]), default="chatgpt", help="Source format")
def import_cmd(file_path: str, source: str) -> None:
    """Import ChatGPT or Claude.ai export (.json or .zip) into your Memmix vault."""
    norm_src = "chatgpt" if source == "chatgpt" else "claude-web"
    config = load_config()
    res = import_web_history(
        norm_src,
        file_path=file_path,
        device_id=(config or {}).get("deviceId"),
        redact=(config or {}).get("redactSecrets", True),
    )
    console.print(f"[green]✓ Imported {res['importedCount']} {norm_src} conversation(s) into {res['targetDir']}[/green]")


@cli.command("vault")
@click.argument("action", type=click.Choice(["status", "snapshot", "verify"]), default="status")
def vault_cmd(action: str) -> None:
    """Manage local append-only SHA-256 checksummed vault (status, snapshot, verify)."""
    if action == "snapshot":
        config = load_config()
        dev = (config or {}).get("deviceId") or re.sub(r"[^a-z0-9-_]", "-", socket.gethostname().lower())
        redact = (config or {}).get("redactSecrets", True)
        bundles: list[SessionBundle] = []
        for det in detect_all_providers(config):
            if not det.detected:
                continue
            adapter = get_provider_adapter(det.provider, config)
            label = (config or {}).get("providers", {}).get(det.provider, {}).get("accountLabel", "default")
            for f in adapter.discover():
                b = adapter.parse(f, device_id=dev, account_label=label, redact=redact)
                if b:
                    bundles.append(b)
        res = archive_bundles_to_vault(bundles)
        console.print(f"[green]✓ Vault snapshot complete ({res['archivedCount']} new/updated, {res['totalSessions']} total).[/green]")
        return

    if action == "verify":
        res = verify_vault_integrity()
        if res["ok"]:
            console.print(f"[green]✓ Vault integrity verified ({res['verifiedBlobs']} blobs, {res['ledgerEntries']} ledger entries, 0 errors)[/green]")
        else:
            console.print(f"[red]✗ Vault verification found {len(res['errors'])} issue(s):[/red]")
            for err in res["errors"][:15]:
                console.print(f"  [red]- {err}[/red]")
            sys.exit(1)
        return

    m = load_vault_manifest()
    console.print("")
    console.print("[bold]Memmix Local Append-Only Vault[/bold]")
    console.print(f"  Directory:     [cyan]{get_vault_dir()}[/cyan]")
    console.print(f"  Blobs:         {m['blobCount']}")
    console.print(f"  Ledger chains: {m['ledgerCount']}")
    console.print(f"  Sessions:      {len(m['sessionHashes'])}")
    console.print(f"  Last verified: {m.get('lastVerifiedAt') or 'never'}")
    console.print(f"  Integrity:     {m.get('lastVerifyOk')}")
    console.print("")


@cli.command("help")
@click.argument("command_name", required=False)
@click.pass_context
def help_cmd(ctx: click.Context, command_name: str | None) -> None:
    """Display help for Memmix commands."""
    parent = ctx.parent or ctx
    if command_name:
        cmd = cli.get_command(parent, command_name)
        if cmd:
            with click.Context(cmd, info_name=command_name, parent=parent) as sub_ctx:
                click.echo(cmd.get_help(sub_ctx))
            return
    click.echo(parent.get_help())


def main() -> None:
    # Redirected output on Windows defaults to cp1252, which cannot print the status symbols.
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure") and (stream.encoding or "").lower() != "utf-8":
            stream.reconfigure(encoding="utf-8", errors="replace")
    cli()
