const cron = require('node-cron');
const { GmailAgentService } = require('../services/gmail.service');
const { listUpcomingPayments, getSummary } = require('../services/payment.service');
const logger = require('./logger');

const gmail = new GmailAgentService();

function getAdminEmails() {
  const raw = process.env.ADMIN_EMAILS || '';
  return raw.split(',').map((e) => e.trim()).filter(Boolean);
}

function buildReminderMessage(upcoming, summary) {
  const lines = upcoming.map((p) => {
    const date = new Date(p.dueDate).toISOString().slice(0, 10);
    const who =
      p.jobseeker?.user
        ? `${p.jobseeker.user.firstName} ${p.jobseeker.user.lastName}`
        : `JobSeeker#${p.jobSeekerId}`;
    return `• ${date} — ${who} — ${p.amount}`;
  });

  return [
    'Reminder: Salaries due in 2 days',
    '',
    'Upcoming Payments:',
    ...lines,
    '',
    `Summary: dueSoon=${summary.dueSoon}, overdue=${summary.overdue}, paidThisMonth=${summary.paidThisMonth}`,
    '',
    'Suggested next step: Generate a salary payment report or mark items as paid.',
  ].join('\n');
}

async function notifyAdmins() {
  try {
    const upcoming = await listUpcomingPayments(2);
    if (!upcoming.length) {
      logger.info('Cron: No upcoming payments in 2 days');
      return;
    }

    const summary = await getSummary();
    const message = buildReminderMessage(upcoming, summary);
    const admins = getAdminEmails();

    if (!admins.length) {
      logger.warn('Cron: ADMIN_EMAILS not configured; logging reminder only');
      logger.info(message);
      return;
    }

    const to = admins[0];
    const ccList = admins.slice(1).join(', ');
    const subject = 'Salary reminder: payments due in 2 days';
    const body = `${message}\n\nActions:\n- Reply with "generate salary report"\n- Reply with "mark as paid <ID>"`;

    const input = `Create draft to ${to}${ccList ? ` cc ${ccList}` : ''} with subject "${subject}" and body: ${body}`;
    await gmail.invoke(input);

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
