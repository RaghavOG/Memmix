import { MongoClient, type Collection, type Db } from 'mongodb';
import type { NormalizedMessage, NormalizedSession, StorageAdapter, SyncState } from '../types.js';

export interface MongoStorageOptions {
  uri: string;
  database: string;
  sessionsCollection: string;
  messagesCollection: string;
}

export class MongoStorageAdapter implements StorageAdapter {
  readonly name = 'mongodb';
  private client: MongoClient | null = null;
  private db: Db | null = null;
  private sessionsCol: Collection<NormalizedSession> | null = null;
  private messagesCol: Collection<NormalizedMessage> | null = null;

  constructor(private readonly options: MongoStorageOptions) {}

  async connect(): Promise<void> {
    this.client = new MongoClient(this.options.uri, {
      serverSelectionTimeoutMS: 10_000,
    });
    await this.client.connect();
    this.db = this.client.db(this.options.database);
    this.sessionsCol = this.db.collection<NormalizedSession>(this.options.sessionsCollection);
    this.messagesCol = this.db.collection<NormalizedMessage>(this.options.messagesCollection);

    await Promise.all([
      this.sessionsCol.createIndex({ id: 1 }, { unique: true }),
      this.sessionsCol.createIndex({ provider: 1, deviceId: 1, lastMessageAt: -1 }),
      this.sessionsCol.createIndex({ title: 'text', projectPath: 'text' }),
      this.messagesCol.createIndex({ sessionId: 1, sequenceIndex: 1 }, { unique: true }),
      this.messagesCol.createIndex({ content: 'text' }),
    ]);
  }

  async upsertSession(session: NormalizedSession): Promise<void> {
    if (!this.sessionsCol) throw new Error('MongoStorageAdapter not connected');
    await this.sessionsCol.updateOne({ id: session.id }, { $set: session }, { upsert: true });
  }

  async upsertMessages(sessionId: string, messages: NormalizedMessage[]): Promise<void> {
    if (!this.messagesCol) throw new Error('MongoStorageAdapter not connected');
    if (messages.length === 0) return;

    const ops = messages.map((msg) => ({
      updateOne: {
        filter: { sessionId, sequenceIndex: msg.sequenceIndex },
        update: { $set: msg },
        upsert: true,
      },
    }));

    await this.messagesCol.bulkWrite(ops, { ordered: false });
  }

  async getLastSyncState(): Promise<Partial<SyncState>> {
    return {};
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.close();
      this.client = null;
    }
  }
}
