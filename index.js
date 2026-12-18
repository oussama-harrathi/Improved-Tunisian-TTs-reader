import { config, Problem } from './src/config.js';
import { createReader } from './src/server.js';

try {
  if (process.argv.includes('--production') && process.env.NODE_ENV !== 'production')
    throw new Problem('Production service requires NODE_ENV=production');
  const cfg = config();
  const reader = await createReader(cfg);
  const origin = await reader.listen();
  console.log('Webhook-only listener on loopback port', cfg.webhookPort,
    cfg.webhookOrigin ? 'HTTPS origin configured' : 'Local only');
  console.log('Tunisian reader', origin, cfg.hosted ? 'Hosted' : 'Local demo',
    cfg.live ? 'Provider testing enabled' : 'Simulation only');
  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    await reader.close();
  }
  process.once('SIGINT', close);
  process.once('SIGTERM', close);
} catch (error) {
  console.error(error instanceof Problem ? error.message : 'Reader startup failed. Check port, permissions and database settings.');
  process.exit(1);
}
