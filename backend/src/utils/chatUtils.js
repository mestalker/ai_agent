const OpenAI = require('openai');
const { PrismaClient } = require('@prisma/client');
const dotenv = require('dotenv');
const { PROMPT_TEMPLATES } = require('./prompts');

dotenv.config();

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
if (!OPENAI_API_KEY) {
  console.warn('OPENAI_API_KEY not set — OpenAI features will be disabled in development.');
}

const openai = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;
const prisma = new PrismaClient();
const titleModel = OPENAI_API_KEY ? new OpenAI({ apiKey: OPENAI_API_KEY }) : null;

function normalizeVector(vec) {
  const mag = Math.sqrt(vec.reduce((sum, x) => sum + x * x, 0));
  return vec.map((x) => x / mag);
}

async function getEmbedding(text) {
  const response = await openai.embeddings.create({
    model: process.env.OPENAI_EMBEDDING_MODEL,
    input: text,
  });
  return normalizeVector(response.data[0].embedding);
}

function cosineSimilarity(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  return a.reduce((sum, x, i) => sum + x * b[i], 0);
}

function isTextPart(part) {
  return part?.text !== undefined;
}

function extractMessageContent(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const partsArray = content;
    const textParts = partsArray
      .filter(isTextPart)
      .map((part) => part.text ?? '');
    return textParts.join('');
  }
  return '';
}

async function searchSimilarDocuments(query, limit = 5) {
  const queryEmbedding = await getEmbedding(query);

  const docs = await prisma.documents.findMany({
    where: { embedding: { not: null } },
    select: { id: true, title: true, content: true, embedding: true },
  });

  const results = docs
    .map((doc) => {
      try {
        const emb = Array.isArray(doc.embedding)
          ? doc.embedding
          : typeof doc.embedding === 'string'
          ? JSON.parse(doc.embedding)
          : [];

        if (!emb.length) return null;

        return { ...doc, similarity: cosineSimilarity(queryEmbedding, emb) };
      } catch (err) {
        console.error('Embedding parse error', doc.id, err);
        return null;
      }
    })
    .filter(Boolean)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);

  return results;
}

// 🚀 IMPROVED: Title generation with better error handling and fallbacks
async function generateChatTitle(firstMessage) {
  try {
    // Clean the message for title generation
    let cleanedMessage = firstMessage.trim();
    
    // Remove common question starters for better titles
    cleanedMessage = cleanedMessage.replace(
      /^(how|what|when|where|why|can|could|would|should|tell me|help me|i need|i want)\s+/i,
      ''
    );
    
    // Capitalize first letter
    cleanedMessage = cleanedMessage.charAt(0).toUpperCase() + cleanedMessage.slice(1);
    
    // If message is short enough, use it directly
    if (cleanedMessage.length <= 50) {
      return cleanedMessage;
    }

    // Use AI for longer messages
    const resp = await titleModel.chat.completions.create({
      model: process.env.OPENAI_CHAT_MODEL || 'gpt-3.5-turbo',
      messages: [
        {
          role: 'system',
          content: PROMPT_TEMPLATES.titleGeneration || `You are a title generator. Create a short, descriptive title (max 6-7 words, under 60 characters) for chat conversations. Return only the title without quotes or explanations.`,
        },
        { 
          role: 'user', 
          content: `Create a short, descriptive title (max 6-7 words) for this chat: "${firstMessage}"` 
        },
      ],
      max_tokens: 30,
      temperature: 0.7,
    });

    let title = resp.choices[0]?.message?.content?.trim();
    
    // Clean up the title
    if (title) {
      // Remove quotes if present
      title = title.replace(/^["']|["']$/g, '');
      // Ensure it's not too long
      if (title.length > 60) {
        title = title.substring(0, 57) + '...';
      }
    }
    
    return title || cleanedMessage.substring(0, 50) + '...';
  } catch (error) {
    console.error('Title generation error:', error);
    // Fallback: use first few words of the message
    const words = firstMessage.trim().split(/\s+/).slice(0, 5).join(' ');
    return words + (firstMessage.trim().split(/\s+/).length > 5 ? '...' : '');
  }
}

function setupSSEHeaders(res) {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('Access-Control-Allow-Origin', '*');
}

function processMessageContent(deltaContent) {
  let contentStr = '';

  if (typeof deltaContent === 'string') {
    contentStr = deltaContent;
  } else if (Array.isArray(deltaContent)) {
    const partsArray = deltaContent;
    const textParts = partsArray
      .filter(isTextPart)
      .map((part) => part.text ?? '');
    contentStr = textParts.join('');
  }

  return contentStr;
}

module.exports = {
  openai,
  prisma,
  titleModel,
  normalizeVector,
  getEmbedding,
  cosineSimilarity,
  isTextPart,
  extractMessageContent,
  searchSimilarDocuments,
  generateChatTitle,
  setupSSEHeaders,
  processMessageContent,
};
