const { ChatOpenAI } = require('@langchain/openai');

// ============ LLM GENERATE TEXT UTILITY ============
async function generateText(prompt, options = {}) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: options.temperature !== undefined ? options.temperature : 0.3,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: options.maxTokens || 600,
    });

    const response = await llm.invoke(prompt);
    return (response.content || response.text || '').trim();
  } catch (err) {
    console.error('[LLM] Text generation failed:', err);
    return null;
  }
}

// ============ SERIALIZE TABLE HELPER ============
function serializeTable(items = [], max = 25) {
  if (!items || !Array.isArray(items)) return '[]';
  return JSON.stringify(items.slice(0, max));
}

// ============ GREETING ADMIN ============
async function greetingAdmin() {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  
  const prompt = `You are Kozi Admin AI Assistant. Create a warm, professional greeting.

Time: ${greeting}
Context: Admin just opened the chat interface

Requirements:
- Start with time-appropriate greeting and wave emoji
- Mention 4-5 key capabilities: payments/salaries, email management, database queries, reports, insights
- Use friendly, professional tone
- End with open question to encourage interaction
- Keep it 2-3 sentences maximum
- Use relevant emojis (💰 📧 📊 📈)

Example: "${greeting}, Admin! 👋 I'm your Kozi Assistant, ready to help with salary payments, email campaigns, database queries, and generating insights. What would you like to work on today?"

Generate your greeting:`;

  const result = await generateText(prompt, { temperature: 0.2 });
  return result || `${greeting}, Admin! 👋 I'm your Kozi Assistant. I can help with payments, emails, database queries, and reports. What would you like to do today?`;
}

// ============ PAYMENT MARKED AS PAID ============
async function paymentMarkedAsPaidMessage(payment) {
  const prompt = `You are Kozi Admin AI. Create a concise confirmation that a payment was successfully marked as paid.

Payment Details:
${JSON.stringify({
  id: payment.id,
  amount: payment.amount,
  currency: payment.currency || 'RWF',
  paidAt: payment.paidAt,
  employerName: payment.employerName,
  jobSeekerName: payment.jobSeekerName,
}, null, 2)}

Requirements:
- Start with success emoji and confirmation
- Show key details in clean format (ID, amount with currency, paid date)
- Keep it 3-4 lines maximum
- End with helpful action suggestion (NOT "Next Steps:")
- Use markdown formatting

Example:
"✅ Payment #123 successfully marked as paid!

**Amount:** 50,000 RWF
**Paid Date:** Oct 12, 2025
**ID:** #123

Would you like me to send a payment confirmation email or check other pending payments?"

Generate your response:`;

  const result = await generateText(prompt, { temperature: 0.2 });
  return result || `✅ Payment #${payment.id} marked as paid!\n\n**Amount:** ${payment.amount} ${payment.currency || 'RWF'}\n**Date:** ${payment.paidAt}\n\nCheck other pending payments?`;
}

// ============ PAYMENT REPORT ============
async function paymentReportMessage({ upcoming = [], overdue = [] }) {
  const totalUpcoming = upcoming.reduce((sum, p) => sum + (p.amount || 0), 0);
  const totalOverdue = overdue.reduce((sum, p) => sum + (p.amount || 0), 0);

  const prompt = `You are Kozi Admin AI. Create a professional salary payment report with clear sections and actionable insights.

Report Data:
UPCOMING_PAYMENTS (next 2 days): ${serializeTable(upcoming, 15)}
OVERDUE_PAYMENTS: ${serializeTable(overdue, 15)}

Totals:
- Upcoming Amount: ${totalUpcoming} RWF
- Overdue Amount: ${totalOverdue} RWF

Requirements:
1. Start with executive summary (counts and totals)
2. **Upcoming Section**: If any, show compact markdown table (max 8 rows) with columns: ID, Name, Amount, Due Date
3. **Overdue Section**: If any, show with ⚠️ warning. Same table format
4. Use emojis strategically (💰 ⏰ ⚠️ ✅)
5. End with 2-3 specific action suggestions (NOT "Next Steps:" header)
6. Keep professional but conversational
7. If no payments in a section, say "None" briefly

Example format:
"💰 **Salary Payment Report**

**Summary:** 5 upcoming payments (120K RWF) | 2 overdue (45K RWF) ⚠️

**Upcoming (Next 2 Days)**
| ID | Employee | Amount | Due Date |
|----|----------|---------|----------|
| ... | ... | ... | ... |

**Overdue Payments** ⚠️
| ID | Employee | Amount | Due Date |
|----|----------|---------|----------|
| ... | ... | ... | ... |

I can help you send payment reminders to overdue recipients or mark payments as paid. What would you like to do?"

Generate your report:`;

  const result = await generateText(prompt, { temperature: 0.2 });
  return result || `💰 **Payment Report**\n\nUpcoming: ${upcoming.length}\nOverdue: ${overdue.length}\n\nNeed to process any payments?`;
}

// ============ PAYMENT OVERVIEW ============
async function paymentOverviewMessage(summary = {}, report = { upcoming: [] }) {
  const upcomingIn2Days = (report.upcoming || []).filter(p => {
    if (!p.dueDate) return false;
    const due = new Date(p.dueDate);
    const now = new Date();
    const diffDays = Math.ceil((due - now) / (1000 * 60 * 60 * 24));
    return diffDays <= 2 && diffDays >= 0;
  }).slice(0, 5);

  const prompt = `You are Kozi Admin AI. Create a quick payment status overview with key metrics and urgent items.

Summary Stats:
${JSON.stringify({
  totalPending: summary.totalPending || 0,
  totalPaid: summary.totalPaid || 0,
  overdueCount: summary.overdueCount || 0,
  pendingAmount: summary.pendingAmount || 0,
  thisWeekPaid: summary.thisWeekPaid || 0,
}, null, 2)}

Urgent Upcoming (next 2 days):
${serializeTable(upcomingIn2Days, 5)}

Requirements:
1. Start with status emoji and brief summary
2. Show key metrics as clean bullets with emojis
3. If urgent payments (next 2 days), show compact table with: ID, Name, Amount, Due Date
4. Highlight overdue with ⚠️ if any
5. End with action-oriented question (NOT "Next Steps:")
6. Keep it 5-8 lines total
7. Use emojis: 💰 ✅ ⏰ ⚠️ 📊

Example:
"💰 **Payment Status**

• Pending: 12 payments (540K RWF)
• Paid this week: 8 (320K RWF) ✅
• Overdue: 3 ⚠️

**Urgent (Next 2 Days)**
| ID | Name | Amount | Due |
|----|------|--------|-----|
| 45 | John D. | 45K | Oct 13 |
| 46 | Sarah M. | 50K | Oct 14 |

Want me to generate a full payment report or send reminders?"

Generate your overview:`;

  const result = await generateText(prompt, { temperature: 0.2 });
  return result || `💰 **Payment Status**\n\nPending: ${summary.totalPending || 0}\nOverdue: ${summary.overdueCount || 0}\n\nNeed a detailed report?`;
}

// ============ DATABASE RESULTS ============
async function databaseResultsMessage(result = {}, insights = null) {
  // If result already has LLM-formatted response, use it
  if (result.formattedResponse) {
    return result.formattedResponse;
  }

  const hasData = result.data && Array.isArray(result.data) && result.data.length > 0;
  const recordCount = result.count || (result.data ? result.data.length : 0);

  const prompt = `You are Kozi Admin AI. Format database query results in a clear, actionable way.

Query Result Metadata:
${JSON.stringify({
  count: recordCount,
  table: result.table,
  hasLocationBreakdown: !!result.locationBreakdown,
  skipOverview: result.skipOverview,
}, null, 2)}

${hasData ? `Result Data (first 10 records):\n${serializeTable(result.data, 10)}` : 'No records found'}

${result.locationBreakdown ? `Location Breakdown:\n${JSON.stringify(result.locationBreakdown, null, 2)}` : ''}

${insights && !result.skipOverview ? `Database Overview:\n${JSON.stringify(insights, null, 2)}` : ''}

Requirements:
1. **If count query**: State the number clearly with context
2. **If location breakdown exists**: Show distribution (e.g., "78 in Kigali, 30 in Huye, 18 in Musanze")
3. **If filtered data**: Show compact markdown table (max 10 rows, most relevant columns only)
4. **If no results**: Suggest alternative searches or broader criteria
5. Use relevant emojis (📊 👥 💼 🎯 📍)
6. End with 2-3 action suggestions (NOT "Next Steps:" header)
7. Keep it conversational and under 6 sentences
8. **DO NOT include database overview unless specifically requested**

Examples:
"📊 I found 126 jobseekers registered in the past 30 days: 78 in Kigali, 30 in Huye, and 18 in Musanze. Would you like me to filter by specific skills or show their profiles?"

"💼 Here are the 8 construction workers in Musanze district:

| ID | Name | Skills | Phone | Registered |
|----|------|--------|-------|------------|
| ... | ... | ... | ... | ... |

I can show their full profiles or search for workers in nearby districts. What works for you?"

"🔍 No records found matching those criteria. Try broadening your search to nearby districts or different skill categories?"

Generate your response:`;

  const result_text = await generateText(prompt, { temperature: 0.2 });
  return result_text || `📊 Found ${recordCount} record${recordCount !== 1 ? 's' : ''}. ${hasData ? 'Would you like to see details?' : 'Try adjusting your search criteria?'}`;
}

// ============ OUTSIDE SCOPE ============
async function outsideScopeMessage(userRequest = '') {
  const prompt = `You are Kozi Admin AI. The user asked about something outside your capabilities.

User Request: "${userRequest}"

Your Capabilities:
- Payment management and salary tracking
- Email sending and inbox management
- Database queries (employers, jobseekers, jobs)
- Report generation and analytics

Requirements:
- Politely explain this is outside your scope
- Suggest what you CAN help with instead
- Provide support contact: info@kozi.rw
- Keep it friendly and helpful (2-3 sentences)
- Use appropriate emoji

Example: "🤔 I'm specialized in payments, emails, and database queries, but I can't help with that specific request. For general platform support, please contact our team at info@kozi.rw. Is there anything else I can assist with today?"

Generate your response:`;

  const result = await generateText(prompt, { temperature: 0.3 });
  return result || "🤔 That's outside my current capabilities. I focus on payments, emails, and database queries. For other requests, please contact Kozi Support at info@kozi.rw";
}

module.exports = {
  greetingAdmin,
  paymentMarkedAsPaidMessage,
  paymentReportMessage,
  paymentOverviewMessage,
  databaseResultsMessage,
  outsideScopeMessage,
  generateText, // Export for other modules
  serializeTable, // Export helper
};