from __future__ import annotations

from ..types import NormalizedMessage, NormalizedSession


class MongoStorageAdapter:
    name = "mongodb"

    def __init__(self, uri: str, database: str = "memmix", sessions_collection: str = "sessions", messages_collection: str = "messages") -> None:
        self.uri = uri
        self.database = database
        self.sessions_collection = sessions_collection
        self.messages_collection = messages_collection
        self._client = None
        self._sessions_col = None
        self._messages_col = None

    def connect(self) -> None:
        from pymongo import MongoClient

        self._client = MongoClient(self.uri, serverSelectionTimeoutMS=10_000)
        self._client.admin.command("ping")
        db = self._client[self.database]
        self._sessions_col = db[self.sessions_collection]
        self._messages_col = db[self.messages_collection]

        self._sessions_col.create_index("id", unique=True)
        self._sessions_col.create_index([("provider", 1), ("deviceId", 1), ("lastMessageAt", -1)])
        self._sessions_col.create_index([("title", "text"), ("projectPath", "text")])
        self._messages_col.create_index([("sessionId", 1), ("sequenceIndex", 1)], unique=True)
        self._messages_col.create_index([("content", "text")])

    def upsert_session(self, session: NormalizedSession) -> None:
        assert self._sessions_col is not None
        self._sessions_col.update_one({"id": session.id}, {"$set": session.to_dict()}, upsert=True)

    def upsert_messages(self, session_id: str, messages: list[NormalizedMessage]) -> None:
        from pymongo import UpdateOne

        assert self._messages_col is not None
        if not messages:
            return
        ops = [
            UpdateOne({"sessionId": session_id, "sequenceIndex": m.sequence_index}, {"$set": m.to_dict()}, upsert=True)
            for m in messages
        ]
        self._messages_col.bulk_write(ops, ordered=False)

    def close(self) -> None:
        if self._client is not None:
            self._client.close()
            self._client = None
