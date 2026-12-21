from __future__ import annotations

from dataclasses import dataclass

from ..types import NormalizedMessage, NormalizedSession, StorageAdapter


@dataclass
class MultiAdapterReport:
    adapter_name: str
    ok: bool
    error: str | None = None


@dataclass
class AdapterFailure:
    adapter_name: str
    operation: str
    error: str
    session_id: str | None = None


class MultiStorageError(RuntimeError):
    """Raised when at least one active adapter failed an operation (after every adapter was tried)."""

    def __init__(self, operation: str, failures: list[AdapterFailure]) -> None:
        self.operation = operation
        self.failures = failures
        details = "; ".join(f"{f.adapter_name}: {f.error}" for f in failures)
        super().__init__(f"{operation} failed for {len(failures)} destination(s) ({details})")


class MultiStorageAdapter:
    def __init__(self, adapters: list[StorageAdapter]) -> None:
        self.adapters = adapters
        self.name = "+".join(a.name for a in adapters)
        self._active: list[StorageAdapter] = []
        self.reports: list[MultiAdapterReport] = []
        self.failures: list[AdapterFailure] = []

    def connect(self) -> None:
        self._active = []
        self.reports = []
        self.failures = []
        for a in self.adapters:
            try:
                a.connect()
                self._active.append(a)
                self.reports.append(MultiAdapterReport(adapter_name=a.name, ok=True))
            except Exception as exc:
                self.reports.append(MultiAdapterReport(adapter_name=a.name, ok=False, error=str(exc)))
        if not self._active:
            details = "; ".join(f"{r.adapter_name}: {r.error}" for r in self.reports)
            raise RuntimeError(f"All storage destinations failed to connect ({details})")

    @property
    def connect_failures(self) -> list[MultiAdapterReport]:
        return [r for r in self.reports if not r.ok]

    def failed_adapter_names(self) -> set[str]:
        names = {f.adapter_name for f in self.failures}
        names.update(r.adapter_name for r in self.connect_failures)
        return names

    def has_failures(self) -> bool:
        return bool(self.failures) or bool(self.connect_failures)

    def _run_all(self, operation: str, fn, session_id: str | None = None) -> None:
        failed: list[AdapterFailure] = []
        for a in self._active:
            try:
                fn(a)
            except Exception as exc:
                failed.append(AdapterFailure(adapter_name=a.name, operation=operation, error=str(exc), session_id=session_id))
        if failed:
            self.failures.extend(failed)
            raise MultiStorageError(operation, failed)

    def upsert_session(self, session: NormalizedSession) -> None:
        self._run_all("upsert_session", lambda a: a.upsert_session(session), session.id)

    def upsert_messages(self, session_id: str, messages: list[NormalizedMessage]) -> None:
        self._run_all("upsert_messages", lambda a: a.upsert_messages(session_id, messages), session_id)

    def close(self) -> None:
        self._run_all("close", lambda a: a.close())
