from __future__ import annotations

from dataclasses import dataclass

from ..types import NormalizedMessage, NormalizedSession, StorageAdapter


@dataclass
class MultiAdapterReport:
    adapter_name: str
    ok: bool
    error: str | None = None


class MultiStorageAdapter:
    def __init__(self, adapters: list[StorageAdapter]) -> None:
        self.adapters = adapters
        self.name = "+".join(a.name for a in adapters)
        self._active: list[StorageAdapter] = []
        self.reports: list[MultiAdapterReport] = []

    def connect(self) -> None:
        self._active = []
        self.reports = []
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

    def upsert_session(self, session: NormalizedSession) -> None:
        for a in self._active:
            try:
                a.upsert_session(session)
            except Exception:
                pass

    def upsert_messages(self, session_id: str, messages: list[NormalizedMessage]) -> None:
        for a in self._active:
            try:
                a.upsert_messages(session_id, messages)
            except Exception:
                pass

    def close(self) -> None:
        for a in self._active:
            try:
                a.close()
            except Exception:
                pass
