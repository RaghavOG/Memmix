import {
  GitHubStorageAdapter,
  MongoStorageAdapter,
  MultiStorageAdapter,
  PostgresStorageAdapter,
  getSecret,
  type MemmixConfig,
  type StorageAdapter,
} from '@memmix/core';

export async function buildStorageAdapter(config: MemmixConfig): Promise<StorageAdapter> {
  const adapters: StorageAdapter[] = [];

  if (config.storage === 'github' || config.storage === 'github+mongodb' || config.storage === 'github+postgres') {
    if (!config.github?.repo) {
      throw new Error('GitHub repository is not configured. Run `memmix init` first.');
    }
    const token = await getSecret('github_token');
    adapters.push(
      new GitHubStorageAdapter({
        repo: config.github.repo,
        branch: config.github.branch || 'main',
        token,
        deviceId: config.deviceId,
      })
    );
  }

  if (config.storage === 'mongodb' || config.storage === 'github+mongodb') {
    const uri = await getSecret('mongodb_uri');
    if (!uri) {
      throw new Error('MongoDB URI not found in credential store. Run `memmix init` to configure it.');
    }
    adapters.push(
      new MongoStorageAdapter({
        uri,
        database: config.mongodb?.database || 'memmix',
        sessionsCollection: config.mongodb?.sessionsCollection || 'sessions',
        messagesCollection: config.mongodb?.messagesCollection || 'messages',
      })
    );
  }

  if (config.storage === 'postgres' || config.storage === 'github+postgres') {
    const uri = await getSecret('postgres_uri');
    if (!uri) {
      throw new Error('PostgreSQL URI not found in credential store. Run `memmix init` to configure it.');
    }
    adapters.push(
      new PostgresStorageAdapter({
        uri,
        schema: config.postgres?.schema || 'public',
      })
    );
  }

  if (adapters.length === 0) {
    throw new Error(`Unsupported storage configuration: ${config.storage}`);
  }
  return adapters.length === 1 ? adapters[0] : new MultiStorageAdapter(adapters);
}
