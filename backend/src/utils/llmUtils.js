const { ChatOpenAI } = require('@langchain/openai');

function getChatModel(options = {}) {
  const model = new ChatOpenAI({
    modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o-mini',
    temperature: options.temperature ?? 0.7,
    openAIApiKey: process.env.OPENAI_API_KEY,
    maxTokens: options.maxTokens ?? 800,
  });
  return model;
}

async function generateText(prompt, options = {}) {
  const llm = getChatModel(options);
  const res = await llm.invoke(prompt);
  const content = res?.content || res?.text || '';
  return typeof content === 'string' ? content.trim() : String(content);
}

module.exports = { getChatModel, generateText };
