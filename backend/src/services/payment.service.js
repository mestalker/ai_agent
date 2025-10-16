const { PrismaClient } = require('@prisma/client');
const { ChatOpenAI } = require('@langchain/openai');
const prisma = new PrismaClient();

// ============ DATABASE OPERATIONS ============

/**
 * List upcoming payments within specified days
 */
async function listUpcomingPayments(daysAhead = 2) {
  try {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysAhead, 23, 59, 59);

    const payments = await prisma.payment.findMany({
      where: {
        status: 'pending',
        dueDate: { gte: start, lte: end },
      },
      orderBy: [{ dueDate: 'asc' }],
      include: {
        employer: { include: { user: true } },
        jobseeker: { include: { user: true } },
      },
    });

    console.log(`[PAYMENT] Found ${payments.length} upcoming payments`);
    return payments;
  } catch (error) {
    console.error('[PAYMENT] listUpcomingPayments error:', error);
    throw new Error(`Failed to fetch upcoming payments: ${error.message}`);
  }
}

/**
 * List overdue payments
 */
async function listOverduePayments() {
  try {
    const now = new Date();
    const payments = await prisma.payment.findMany({
      where: {
        status: 'pending',
        dueDate: { lt: now },
      },
      orderBy: [{ dueDate: 'asc' }],
      include: {
        employer: { include: { user: true } },
        jobseeker: { include: { user: true } },
      },
    });

    console.log(`[PAYMENT] Found ${payments.length} overdue payments`);
    return payments;
  } catch (error) {
    console.error('[PAYMENT] listOverduePayments error:', error);
    throw new Error(`Failed to fetch overdue payments: ${error.message}`);
  }
}

/**
 * List all payments with details (with status filter)
 */
async function listAllPayments(statusFilter = null) {
  try {
    const where = statusFilter ? { status: statusFilter } : {};
    
    const payments = await prisma.payment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      include: {
        employer: { 
          include: { 
            user: { 
              select: { firstName: true, lastName: true, email: true, phone: true } 
            } 
          } 
        },
        jobseeker: { 
          include: { 
            user: { 
              select: { firstName: true, lastName: true, email: true, phone: true } 
            } 
          } 
        },
      },
    });

    console.log(`[PAYMENT] Found ${payments.length} payments${statusFilter ? ` with status: ${statusFilter}` : ''}`);
    return payments;
  } catch (error) {
    console.error('[PAYMENT] listAllPayments error:', error);
    throw new Error(`Failed to fetch payments: ${error.message}`);
  }
}

/**
 * Mark a payment as paid
 */
async function markAsPaid(paymentId) {
  try {
    if (!paymentId) {
      throw new Error('Payment ID is required');
    }

    const payment = await prisma.payment.findUnique({
      where: { id: Number(paymentId) },
    });

    if (!payment) {
      throw new Error(`Payment #${paymentId} not found`);
    }

    if (payment.status === 'paid') {
      throw new Error(`Payment #${paymentId} is already marked as paid`);
    }

    const updated = await prisma.payment.update({
      where: { id: Number(paymentId) },
      data: { status: 'paid', paidAt: new Date() },
      include: {
        employer: { include: { user: true } },
        jobseeker: { include: { user: true } },
      },
    });

    console.log(`[PAYMENT] Marked payment #${paymentId} as paid`);
    return updated;
  } catch (error) {
    console.error('[PAYMENT] markAsPaid error:', error);
    throw error;
  }
}

/**
 * Create a new payment
 */
async function createPayment(data) {
  try {
    if (!data.amount || !data.dueDate) {
      throw new Error('Amount and due date are required');
    }

    if (!['pending', 'paid'].includes(data.status)) {
      data.status = 'pending';
    }

    const payment = await prisma.payment.create({ data });
    console.log(`[PAYMENT] Created payment #${payment.id}`);
    return payment;
  } catch (error) {
    console.error('[PAYMENT] createPayment error:', error);
    throw new Error(`Failed to create payment: ${error.message}`);
  }
}

/**
 * Get payment summary statistics
 */
async function getSummary() {
  try {
    const now = new Date();
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const dayAfterTomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2, 23, 59, 59);
    const firstDayOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    const [totalPending, dueSoon, overdue, paidThisMonth, totalPaid] = await Promise.all([
      prisma.payment.count({ where: { status: 'pending' } }),
      prisma.payment.count({ where: { status: 'pending', dueDate: { gte: tomorrow, lte: dayAfterTomorrow } } }),
      prisma.payment.count({ where: { status: 'pending', dueDate: { lt: now } } }),
      prisma.payment.count({ where: { status: 'paid', paidAt: { gte: firstDayOfMonth, lte: lastDayOfMonth } } }),
      prisma.payment.count({ where: { status: 'paid' } }),
    ]);

    const pendingSum = await prisma.payment.aggregate({
      where: { status: 'pending' },
      _sum: { amount: true },
    });

    const paidSumMonth = await prisma.payment.aggregate({
      where: { status: 'paid', paidAt: { gte: firstDayOfMonth, lte: lastDayOfMonth } },
      _sum: { amount: true },
    });

    const summary = {
      totalPending,
      dueSoon,
      overdue,
      paidThisMonth,
      totalPaid,
      pendingAmount: pendingSum._sum.amount || 0,
      paidAmountThisMonth: paidSumMonth._sum.amount || 0,
    };

    console.log('[PAYMENT] Summary retrieved', summary);
    return summary;
  } catch (error) {
    console.error('[PAYMENT] getSummary error:', error);
    throw new Error(`Failed to fetch payment summary: ${error.message}`);
  }
}

/**
 * Format payment for display (with names instead of IDs)
 */
function formatPaymentWithNames(payment) {
  const employerName = payment.employer?.user 
    ? `${payment.employer.user.firstName} ${payment.employer.user.lastName}`
    : payment.employer?.companyName || `Employer #${payment.employerId || 'N/A'}`;
  
  const jobseekerName = payment.jobseeker?.user 
    ? `${payment.jobseeker.user.firstName} ${payment.jobseeker.user.lastName}`
    : `Jobseeker #${payment.jobSeekerId || 'N/A'}`;

  return {
    id: payment.id,
    amount: payment.amount,
    currency: payment.currency || 'RWF',
    status: payment.status,
    dueDate: payment.dueDate,
    paidAt: payment.paidAt,
    employer: employerName,
    jobseeker: jobseekerName,
    createdAt: payment.createdAt,
  };
}

/**
 * Generate a comprehensive payment report
 */
async function generatePaymentReport() {
  try {
    const [upcoming, overdue] = await Promise.all([
      listUpcomingPayments(2), 
      listOverduePayments()
    ]);

    return {
      upcoming: upcoming.map(formatPaymentWithNames),
      overdue: overdue.map(formatPaymentWithNames),
    };
  } catch (error) {
    console.error('[PAYMENT] generatePaymentReport error:', error);
    throw new Error(`Failed to generate payment report: ${error.message}`);
  }
}

// ============ PAYMENT HANDLER LOGIC ============

/**
 * Detect specific payment query intent
 */
async function detectPaymentIntent(userMsg) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 200,
    });

    const prompt = `Analyze this payment query and determine the action:

User Query: "${userMsg}"

Actions:
1. LIST_ALL - List all payments ("list all payments", "show all payments")
2. LIST_PAID - List paid payments ("paid payments", "show paid")
3. LIST_PENDING - List pending ("pending payments", "unpaid")
4. MARK_PAID - Mark as paid ("mark payment X as paid")
5. UPCOMING - Upcoming payments ("upcoming", "due soon")
6. OVERDUE - Overdue ("overdue", "late payments")
7. SUMMARY - Summary/overview (default)
8. ALERTS - Set up alerts ("set up alerts")

Respond with ONE WORD: LIST_ALL, LIST_PAID, LIST_PENDING, MARK_PAID, UPCOMING, OVERDUE, SUMMARY, or ALERTS`;

    const response = await llm.invoke(prompt);
    const intent = (response.content || '').trim().toUpperCase();
    
    console.log(`[PAYMENT-INTENT] "${userMsg.substring(0, 50)}..." -> ${intent}`);
    return intent;
  } catch (err) {
    console.error('[PAYMENT-INTENT] Detection failed:', err);
    const lower = userMsg.toLowerCase();
    if (/(list|show|display).*all.*payment/i.test(lower)) return 'LIST_ALL';
    if (/(paid|completed).*payment/i.test(lower)) return 'LIST_PAID';
    if (/(pending|unpaid|outstanding)/i.test(lower)) return 'LIST_PENDING';
    if (/mark.*paid/i.test(lower)) return 'MARK_PAID';
    if (/(upcoming|due soon)/i.test(lower)) return 'UPCOMING';
    if (/(overdue|late)/i.test(lower)) return 'OVERDUE';
    if (/(alert|notification)/i.test(lower)) return 'ALERTS';
    return 'SUMMARY';
  }
}

/**
 * Format payment data as table
 */
function formatPaymentsTable(payments) {
  if (!payments || payments.length === 0) {
    return 'No payment records found.';
  }

  let table = '\n| ID | Employer | Jobseeker | Amount | Status | Due Date |\n';
  table += '|----|----------|-----------|--------|--------|----------|\n';
  
  payments.slice(0, 20).forEach(p => {
    const dueDate = p.dueDate ? new Date(p.dueDate).toISOString().split('T')[0] : 'N/A';
    const amount = `${p.amount} ${p.currency}`;
    const emp = p.employer.length > 15 ? p.employer.substring(0, 12) + '...' : p.employer;
    const job = p.jobseeker.length > 15 ? p.jobseeker.substring(0, 12) + '...' : p.jobseeker;
    table += `| ${p.id} | ${emp} | ${job} | ${amount} | ${p.status} | ${dueDate} |\n`;
  });

  if (payments.length > 20) {
    table += `\n_...and ${payments.length - 20} more payments_`;
  }

  return table;
}

/**
 * Generate concise LLM response
 */
async function generatePaymentResponse(action, data, userQuery) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0.7,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 400,
    });

    let context = '';
    
    switch (action) {
      case 'LIST_ALL':
      case 'LIST_PAID':
      case 'LIST_PENDING':
        context = `Payment List (${data.payments.length} records):\n${formatPaymentsTable(data.payments)}`;
        break;
      
      case 'SUMMARY':
        context = `Stats: Pending=${data.summary.totalPending}, Overdue=${data.summary.overdue}, DueSoon=${data.summary.dueSoon}, PaidThisMonth=${data.summary.paidThisMonth}, PendingAmount=${data.summary.pendingAmount}RWF`;
        break;
      
      case 'UPCOMING':
        context = `Upcoming (${data.upcoming.length}):\n${formatPaymentsTable(data.upcoming)}`;
        break;
      
      case 'OVERDUE':
        context = `Overdue (${data.overdue.length}):\n${formatPaymentsTable(data.overdue)}`;
        break;
      
      case 'MARK_PAID':
        context = `Payment #${data.payment.id} marked paid: ${data.payment.amount} ${data.payment.currency} to ${data.payment.jobseeker}`;
        break;
    }

    const prompt = `Create a VERY CONCISE payment response (2-4 sentences max).

User: "${userQuery}"
Action: ${action}
Data: ${context}

Rules:
1. Be EXTREMELY concise - max 3 sentences
2. Include key numbers directly
3. Use emojis sparingly (💰 ✅ ⚠️)
4. If table exists, show it without intro
5. End with ONE brief suggestion
6. NO verbose text

Examples:

LIST_ALL: "💰 All ${data.payments?.length || 0} payments:

[table]

Filter by status?"

SUMMARY: "💰 ${data.summary?.totalPending || 0} pending (${data.summary?.pendingAmount || 0} RWF), ${data.summary?.overdue || 0} overdue, ${data.summary?.paidThisMonth || 0} paid this month. Need details?"

MARK_PAID: "✅ Payment #${data.payment?.id} paid (${data.payment?.amount} RWF). Show pending?"

Response:`;

    const response = await llm.invoke(prompt);
    return (response.content || response.text || '').trim();
  } catch (err) {
    console.error('[PAYMENT-RESPONSE] Failed:', err);
    switch (action) {
      case 'LIST_ALL':
      case 'LIST_PAID':
      case 'LIST_PENDING':
        return `💰 ${data.payments.length} payments:\n${formatPaymentsTable(data.payments)}`;
      case 'SUMMARY':
        return `💰 ${data.summary.totalPending} pending (${data.summary.pendingAmount} RWF), ${data.summary.overdue} overdue, ${data.summary.paidThisMonth} paid this month.`;
      default:
        return JSON.stringify(data, null, 2);
    }
  }
}

/**
 * Main payment handler with intelligent routing
 */
async function handlePayments(userMsg) {
  try {
    const intent = await detectPaymentIntent(userMsg);
    console.log(`[PAYMENT] Handling: ${intent}`);

    switch (intent) {
      case 'LIST_ALL': {
        const payments = await listAllPayments();
        const formatted = payments.map(formatPaymentWithNames);
        return await generatePaymentResponse('LIST_ALL', { payments: formatted }, userMsg);
      }

      case 'LIST_PAID': {
        const payments = await listAllPayments('paid');
        const formatted = payments.map(formatPaymentWithNames);
        return await generatePaymentResponse('LIST_PAID', { payments: formatted }, userMsg);
      }

      case 'LIST_PENDING': {
        const payments = await listAllPayments('pending');
        const formatted = payments.map(formatPaymentWithNames);
        return await generatePaymentResponse('LIST_PENDING', { payments: formatted }, userMsg);
      }

      case 'MARK_PAID': {
        const idMatch = userMsg.match(/\b(\d+)\b/);
        if (!idMatch) {
          return '❌ Specify payment ID. Example: "mark payment 42 as paid"';
        }
        
        const payment = await markAsPaid(Number(idMatch[1]));
        const formatted = formatPaymentWithNames(payment);
        return await generatePaymentResponse('MARK_PAID', { payment: formatted }, userMsg);
      }

      case 'UPCOMING': {
        const upcoming = await listUpcomingPayments(7);
        const formatted = upcoming.map(formatPaymentWithNames);
        return await generatePaymentResponse('UPCOMING', { upcoming: formatted }, userMsg);
      }

      case 'OVERDUE': {
        const overdue = await listOverduePayments();
        const formatted = overdue.map(formatPaymentWithNames);
        return await generatePaymentResponse('OVERDUE', { overdue: formatted }, userMsg);
      }

      case 'ALERTS': {
        return `💡 Alerts are managed in admin dashboard. Configure:\n• Email notifications for due payments\n• Overdue alerts\n• Daily summaries\n\nShow upcoming payments?`;
      }

      case 'SUMMARY':
      default: {
        const summary = await getSummary();
        const report = await generatePaymentReport();
        return await generatePaymentResponse('SUMMARY', { summary, ...report }, userMsg);
      }
    }
  } catch (err) {
    console.error('[PAYMENT] Error:', err);
    return `⚠️ ${err.message}\n\nTry: "show payment summary", "list all payments", or "mark payment [ID] as paid"`;
  }
}

module.exports = {
  listUpcomingPayments,
  listOverduePayments,
  listAllPayments,
  createPayment,
  markAsPaid,
  getSummary,
  generatePaymentReport,
  formatPaymentWithNames,
  handlePayments,
};