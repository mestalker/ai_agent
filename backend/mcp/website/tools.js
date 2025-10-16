const axios = require('axios');
const OpenAI = require('openai');
const { fetchKoziWebsiteContext } = require('../../src/utils/fetchKoziWebsite');

async function fetchContent(url) {
  const res = await axios.get(url, { timeout: 15000 });
  return res.data;
}

async function koziContext() {
  return await fetchKoziWebsiteContext();
}

async function answerWithWebsite(question) {
  const context = await fetchKoziWebsiteContext();
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return 'OPENAI_API_KEY not set. Cannot answer using website context.';
  const openai = new OpenAI({ apiKey });
  const prompt = `Use the KOZI website context to answer the question clearly.\n\nContext:\n${context.substring(0, 45000)}\n\nQuestion: ${question}\n\nAnswer:`;
  const completion = await openai.chat.completions.create({
    model: process.env.OPENAI_CHAT_MODEL || 'gpt-4.1-mini',
    messages: [{ role: 'user', content: prompt }],
    temperature: 0.3,
  });
  return completion.choices[0]?.message?.content?.trim() || 'Sorry, I could not find relevant information.';
}

module.exports = { fetchContent, koziContext, answerWithWebsite };
