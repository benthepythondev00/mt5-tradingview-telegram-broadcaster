import { readConfig } from './config.mjs';
import { createServer } from './server.mjs';

let config;
try {
  config = readConfig();
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

const server = createServer(config);
server.listen(config.port, () => {
  process.stdout.write(`signal broadcaster listening on port ${config.port}\n`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
