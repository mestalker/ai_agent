const { google } = require('googleapis');
const dotenv = require('dotenv');
const OpenAI = require('openai');

dotenv.config();

function getGmailClient() {
  const oAuth2Client = new google.auth.OAuth2(
    process.env.GMAIL_CLIENT_ID,
    process.env.GMAIL_CLIENT_SECRET,
    process.env.GMAIL_REDIRECT_URI
  );
  oAuth2Client.setCredentials({
    access_token: process.env.GMAIL_ACCESS_TOKEN,
    refresh_token: process.env.GMAIL_REFRESH_TOKEN,
  });
  return google.gmail({ version: 'v1', auth: oAuth2Client });
}

async function listEmails({ days = 1, isUnread = false, from, subject } = {}) {
  const gmail = getGmailClient();
  let query = `after:${new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .split('T')[0]}`;
  if (isUnread) query += ' is:unread';
  if (from) query += ` from:${from}`;
  if (subject) query += ` subject:${subject}`;

  const res = await gmail.users.messages.list({ userId: 'me', q: query, maxResults: 10 });
  const messages = res.data.messages || [];
  const detailed = await Promise.all(
    messages.map(async (m) => {
      const msgRes = await gmail.users.messages.get({ userId: 'me', id: m.id });
      const headers = msgRes.data.payload?.headers || [];
      const h = (name) => headers.find((x) => x.name === name)?.value;
      return {
        id: m.id,
        threadId: msgRes.data.threadId,
        snippet: msgRes.data.snippet,
        subject: h('Subject'),
        from: h('From'),
        date: h('Date'),
      };
    })
  );
  return detailed;
}

async function summarizeEmails(messages = []) {
  if (!messages.length) return 'No emails to summarize.';
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return 'OPENAI_API_KEY not set. Cannot summarize emails.';
  const openai = new OpenAI({ apiKey });
  const combinedText = messages
    .map((m, i) => `Email ${i + 1}: ${m.snippet || m.subject || JSON.stringify(m)}`)
    .join('\n');
  const completion = await openai.chat.completions.create({
    model: process.env.OPENAI_CHAT_MODEL || 'gpt-4.1-mini',
    messages: [{ role: 'user', content: `Summarize briefly with actions:\n\n${combinedText}` }],
  });
  return completion.choices[0]?.message?.content?.trim() || 'Summary unavailable.';
}

async function draftEmail({ to, subject, contextText, instructions }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return 'OPENAI_API_KEY not set. Cannot draft email.';
  const openai = new OpenAI({ apiKey });
  const prompt = `Draft a professional email to: ${to || 'recipient'}\nSubject: ${subject || 'Subject'}\nContext: ${contextText}\nInstructions: ${instructions || ''}`;
  const completion = await openai.chat.completions.create({
    model: process.env.OPENAI_CHAT_MODEL || 'gpt-4.1-mini',
    messages: [{ role: 'user', content: prompt }],
  });
  return completion.choices[0]?.message?.content?.trim() || '';
}

async function draftAndSendEmail({ to, subject, contextText, instructions }) {
  const draft = await draftEmail({ to, subject, contextText, instructions });
  const gmail = getGmailClient();
  const encodedMessage = Buffer.from(`To: ${to}\r\nSubject: ${subject}\r\n\r\n${draft}`).toString('base64');
  await gmail.users.messages.send({ userId: 'me', requestBody: { raw: encodedMessage } });
  return 'Email drafted and sent successfully';
}

module.exports = { listEmails, summarizeEmails, draftEmail, draftAndSendEmail };
