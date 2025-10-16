const cron = require('node-cron');
const logger = require('./logger');
const mcpClient = require('../../mcp/client');

function getAdminEmails() {
  const raw = process.env.ADMIN_EMAILS || '';
  return raw.split(',').map((e) => e.trim()).filter(Boolean);
}

function buildReminderMessage(notifications) {
  if (!notifications || notifications.length === 0) return '';
  const lines = notifications.map((line) => `• ${line}`);
  return ['Reminder: Salaries due or overdue', '', 'Notifications:', ...lines].join('\n');
}

async function notifyAdmins() {
  try {
    const notificationsText = await mcpClient.callTool('SQL','notifyAdminPayments', {});
    if (!notificationsText || String(notificationsText).trim().length === 0) {
      logger.info('Cron: No upcoming payments');
      return;
    }

    const admins = getAdminEmails();
    const message = buildReminderMessage(String(notificationsText).split('\n'));

    if (!admins.length) {
      logger.warn('Cron: ADMIN_EMAILS not configured; logging reminder only');
      logger.info(message);
      return;
    }

    const to = admins[0];
    const ccList = admins.slice(1).join(', ');
    const subject = 'Salary reminder: payments due or overdue';
    const body = `${message}\n\nActions:\n- Reply with \"generate salary report\"\n- Reply with \"mark as paid <ID>\"`;

    // Draft email via Gmail MCP (IPC)
    await mcpClient.callTool('GMAIL','draftEmail',{ to, subject, contextText: body, instructions: 'Salary reminders' });

    logger.info(`Cron: Created salary reminder draft to ${to}`);
  } catch (err) {
    logger.error('Cron error', err?.message || String(err));
  }
}

function initCronJobs() {
  // Run every day at 08:00 UTC
  cron.schedule('0 8 * * *', notifyAdmins, { timezone: 'UTC' });
}

module.exports = { initCronJobs, notifyAdmins };
