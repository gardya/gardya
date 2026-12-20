// Wiring: configuration → connectors → tools → MCP server.
import { Audit } from './audit.mjs';
import { buildTools } from './tools.mjs';
import { McpServer } from './mcp.mjs';
import { Paperless } from './connectors/paperless.mjs';
import { Wallos } from './connectors/wallos.mjs';
import { Actual } from './connectors/actual.mjs';
import { CalDav } from './connectors/caldav.mjs';
import { DemoDocuments, DemoSubscriptions, DemoFinances, DemoCalendar } from './connectors/demo.mjs';

export function buildApp(cfg, { log = (m) => process.stderr.write(m + '\n'), fetchImpl } = {}) {
  const policy = cfg.policy;
  const documents = cfg.demo ? new DemoDocuments() : cfg.paperless ? new Paperless(cfg.paperless, policy, fetchImpl) : null;
  const subscriptions = cfg.demo ? new DemoSubscriptions() : cfg.wallos ? new Wallos(cfg.wallos) : null;
  const finances = cfg.demo ? new DemoFinances() : cfg.actual ? new Actual(cfg.actual) : null;
  const calendar = cfg.demo ? new DemoCalendar() : cfg.caldav ? new CalDav(cfg.caldav, fetchImpl) : null;
  const audit = new Audit(cfg.audit.file, policy);
  const tools = buildTools({ documents, subscriptions, finances, calendar, policy, audit });
  const server = new McpServer(tools, { log });
  return { server, audit, tools, sources: { documents, subscriptions, finances, calendar, policy } };
}
