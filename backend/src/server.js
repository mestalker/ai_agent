const app = require('./app');
const logger = require('./utils/logger');
const { initCronJobs } = require('./utils/cronJobs');

const port = process.env.port || process.env.PORT || 5030;

// Start scheduled jobs
try {
  initCronJobs();
  logger.info({ msg: 'Cron jobs initialized' });
} catch (e) {
  logger.error({ msg: 'Failed to initialize cron jobs', err: e?.message || String(e) });
}

app.listen(port, () => {
  console.log(`API running on: http://localhost:${port}`);
  logger.info({ msg: `API running on :${port}` });
});
