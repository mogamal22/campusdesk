// Entry point: node server.js  (or npm start)
import path from 'node:path';
import { createApp } from './src/app.js';

const port = Number(process.env.PORT) || 3000;
const dbPath = process.env.DB_PATH || path.join('data', 'helpdesk.db');

const app = createApp({ dbPath });
app.server.listen(port, '127.0.0.1', () => {
  console.log(`CampusDesk running at http://localhost:${port}  (database: ${dbPath})`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await app.close();
    process.exit(0);
  });
}
