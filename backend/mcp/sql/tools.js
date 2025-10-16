const { PrismaClient } = require('@prisma/client');
const { queryWithNaturalLanguage } = require('../../src/utils/sqlAgent');

const prisma = new PrismaClient();

async function queryRaw(sql) {
  const result = await prisma.$queryRawUnsafe(sql);
  return result;
}

async function findMany(model, where = undefined) {
  if (!prisma[model]) throw new Error(`Model '${model}' not found`);
  return prisma[model].findMany({ where });
}

async function notifyAdminPayments() {
  const today = new Date();
  const twoDaysLater = new Date();
  twoDaysLater.setDate(today.getDate() + 2);
  const payments = await prisma.payment.findMany({
    where: { OR: [{ dueDate: { lt: today } }, { dueDate: { gte: today, lte: twoDaysLater } }] },
    include: { user: true },
  });
  if (!payments.length) return 'No upcoming or overdue payments.';
  return payments
    .map((p) => {
      const due = new Date(p.dueDate);
      const isOverdue = due < today;
      return `${isOverdue ? 'OVERDUE' : 'Upcoming'}: Payment of ${p.amount} for ${p.user.firstName} ${p.user.lastName} (Due: ${due.toDateString()})`;
    })
    .join('\n');
}

async function naturalQuery(question) {
  const result = await queryWithNaturalLanguage(question);
  if (result.success && result.formattedResponse) return result.formattedResponse;
  if (result.success) return JSON.stringify(result.data, null, 2);
  return result.friendlyMessage || `Query failed: ${result.error}`;
}

module.exports = { queryRaw, findMany, notifyAdminPayments, naturalQuery };
