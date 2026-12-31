import { Command } from 'commander';
import { runConfig } from './commands/config.js';
import { runContact } from './commands/contact.js';
import { runDoctor } from './commands/doctor.js';
import { runExport } from './commands/export.js';
import { runHandoff } from './commands/handoff.js';
import { runImport } from './commands/import.js';
import { runInit } from './commands/init.js';
import {
  runKnowledgeAdd,
  runKnowledgeConnect,
  runKnowledgeGithub,
  runKnowledgeIndex,
  runKnowledgeMemory,
  runKnowledgePush,
  runKnowledgeRemove,
  runKnowledgeSearch,
  runKnowledgeSources,
  runMcp,
} from './commands/knowledge.js';
import { runOpen } from './commands/open.js';
import { runProviders } from './commands/providers.js';
import { runScan } from './commands/scan.js';
import { runServe } from './commands/serve.js';
import { runStatus } from './commands/status.js';
import { runSync } from './commands/sync.js';
import { runVault } from './commands/vault.js';
import { runWatch } from './commands/watch.js';

const program = new Command();

program
  .name('memmix')
  .description('Memmix — Collect, redact, and sync AI coding conversations across devices to your own storage.')
  .version('0.2.2');

program
  .command('init')
  .description('Interactive first-time setup wizard')
  .option('--storage <type>', 'Storage destination (github, mongodb, postgres, github+mongodb, github+postgres)')
  .action(runInit);

program
  .command('scan')
  .description('Discover local conversations across Antigravity, Claude Code, and Codex')
  .option('-p, --provider <provider>', 'Filter to one provider (antigravity, claude-code, codex)')
  .option('--json', 'Output JSON')
  .action(runScan);

program
  .command('sync')
  .description('Sync new and updated conversations to your configured storage')
  .option('-f, --full', 'Re-sync all sessions ignoring local cursor cache')
  .option('-p, --provider <provider>', 'Sync only one provider')
  .option('--dry-run', 'Show what would be synced without writing')
  .action(runSync);

program
  .command('watch')
  .description('Continuously monitor local provider logs and sync updates')
  .option('-d, --debounce <ms>', 'Debounce delay in ms (default 5000)', '5000')
  .action(runWatch);

program.command('status').description('Show device, credential, and sync status').action(runStatus);

program.command('providers').description('List detected AI coding tools and session counts').action(runProviders);

program
  .command('config')
  .description('Inspect or update Memmix configuration')
  .option('--device <id>', 'Update device ID')
  .option('--dashboard <url>', 'Update dashboard URL for `memmix open`')
  .option('--redact <bool>', 'Enable or disable secret redaction (true|false)')
  .option('--account <provider=label>', 'Update provider account label (e.g. antigravity=work)')
  .option('--reset', 'Remove local config.json')
  .action(runConfig);

program.command('doctor').description('Diagnose Node, Git, providers, credentials, and storage').action(runDoctor);

program
  .command('export')
  .description('Export local conversations to Markdown or JSON')
  .option('-f, --format <fmt>', 'Output format: md or json', 'md')
  .option('-o, --out <dir>', 'Output directory', './memmix-export')
  .option('-p, --provider <provider>', 'Filter to one provider')
  .action(runExport);

program
  .command('handoff')
  .alias('continue')
  .description('Copy & continue a chat from one AI tool (e.g. Antigravity) inside another (e.g. Claude Code or Codex)')
  .option('--from <provider>', 'Source provider (antigravity, claude-code, codex)')
  .option('--to <provider>', 'Target provider (claude-code, codex, antigravity)')
  .option('-s, --session <idOrQuery>', 'Source session ID or title substring')
  .option('--cwd <dir>', 'Working directory for target session')
  .option('-l, --limit <n>', 'Max recent conversational turns to include', '80')
  .option('--launch', 'Immediately launch the target CLI resume command')
  .option('--include-tools', 'Include raw tool call and tool output blocks in handoff')
  .option('--include-thinking', 'Include assistant thinking blocks in handoff')
  .action(runHandoff);

program
  .command('serve')
  .alias('local')
  .description('Start the local-first Memmix Command Center on http://127.0.0.1:4545')
  .option('-p, --port <port>', 'Port for localhost server', '4545')
  .option('--no-open', 'Start server without opening a browser tab')
  .action(runServe);

program
  .command('import <file>')
  .description('Import ChatGPT or Claude.ai export (.json or .zip) into your Memmix vault')
  .option('--from <source>', 'Source format: chatgpt or claude', 'chatgpt')
  .action(runImport);

program
  .command('vault [action]')
  .description('Manage local append-only SHA-256 checksummed vault (status, snapshot, verify)')
  .action(runVault);

program
  .command('open')
  .alias('ui')
  .alias('dashboard')
  .description('Open the Memmix web dashboard in your browser')
  .option('--url <url>', 'Custom dashboard URL')
  .option('--local', 'Open http://localhost:3456/dashboard')
  .option('--print-only', 'Print dashboard URL without opening a browser')
  .action(runOpen);

program
  .command('contact')
  .description('Show maintainer GitHub and email contact information')
  .option('--json', 'Output JSON')
  .action(runContact);

const knowledge = program
  .command('knowledge')
  .alias('kb')
  .description('Personal knowledge base that AI agents read over MCP (needs Node.js 22.13+)');
knowledge
  .command('add <folder>')
  .description('Index a project folder, a folder of projects, or (with --notes) Markdown notes')
  .option('--notes', 'Treat it as Markdown or Obsidian notes')
  .option('--local-only', 'Never push anything from this folder to a server')
  .action(runKnowledgeAdd);
knowledge.command('remove <folder>').description('Stop indexing a folder').action(runKnowledgeRemove);
knowledge
  .command('github')
  .description('Index your GitHub repositories (README, description, open issues)')
  .option('--off', 'Turn GitHub indexing off')
  .option('--limit <n>', 'Most recently pushed repositories to keep')
  .option('--include-orgs', 'Also organisation and collaborator repositories')
  .option('--local-only', 'Never push GitHub documents to a server')
  .action(runKnowledgeGithub);
knowledge
  .command('index')
  .description('Read conversations, folders and GitHub into the knowledge base')
  .option('-f, --full', 'Parse everything again')
  .action(runKnowledgeIndex);
knowledge.command('sources').description('Show what is indexed').action(runKnowledgeSources);
knowledge
  .command('search <query>')
  .option('-k, --kind <kind>', 'conversation, project, code, note, github or memory')
  .option('-p, --project <name>', 'Limit to one project')
  .option('-l, --limit <n>', 'Number of results', '10')
  .action(runKnowledgeSearch);
knowledge
  .command('memory [action] [id]')
  .description('Review suggested memories: list, review, approve <id>, reject <id>')
  .option('--remote', 'Work on the server instead of this machine')
  .action(runKnowledgeMemory);
knowledge
  .command('push')
  .description('Copy this machine\'s knowledge (except local-only) to your server')
  .option('--url <url>', 'Server address, remembered after the first push')
  .action(runKnowledgePush);
knowledge
  .command('connect')
  .description('Print the setup lines for Claude Code, Codex and Cursor')
  .option('--url <url>', 'For a remote server instead of this machine')
  .action(runKnowledgeConnect);

program
  .command('mcp')
  .description('Run the MCP server over stdio (default) or HTTP')
  .option('--http', 'Serve over HTTP with bearer tokens')
  .option('-p, --port <port>', 'HTTP port', '4546')
  .option('--host <host>', 'HTTP bind address', '127.0.0.1')
  .option('--index', 'With --http, also index this machine\'s sources')
  .option('--no-index', 'Over stdio, do not index in the background')
  .action(runMcp);

program.addHelpCommand('help [command]', 'Display help for command');

program.parseAsync(process.argv).catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
