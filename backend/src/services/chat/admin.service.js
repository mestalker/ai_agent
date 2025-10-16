const {
  prisma,
  openai,
  searchSimilarDocuments,
  generateChatTitle,
  setupSSEHeaders,
} = require('../../utils/chatUtils');
const { PROMPT_TEMPLATES } = require('../../utils/prompts');
const templates = require('../../utils/responseTemplates');
const { fetchKoziWebsiteContext } = require('../../utils/fetchKoziWebsite');
const { GmailAgentService } = require('../gmail.service');
const { handlePayments } = require('../payment.service');
const { 
  getInsights, 
  intelligentQuery 
} = require('../adminDb.service');
const { ChatOpenAI } = require('@langchain/openai');

const gmail = new GmailAgentService();
const MAX_WEBSITE_CONTEXT_CHARS = 50000;

// ============ ENHANCED LLM-BASED INTENT DETECTION ============
async function detectQueryIntent(text) {
  try {
    const llm = new ChatOpenAI({
      modelName: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
      temperature: 0,
      openAIApiKey: process.env.OPENAI_API_KEY,
      maxTokens: 300,
    });

    const prompt = `You are an intelligent admin assistant router. Analyze this query and determine the PRIMARY intent:

User Query: "${text}"

Intent Categories:
1. PAYMENT - Anything related to:
   - Salaries, payments, payroll
   - Mark as paid, payment status
   - Payment reports, due dates
   - Financial transactions

2. EMAIL - Anything related to:
   - Send/draft emails
   - Read/search/list emails
   - Gmail, inbox, messages
   - Email summaries, replies
   - Latest emails, recent messages
   - Unread emails, specific senders

3. DATABASE - Anything related to:
   - Filter/search jobseekers, employers, jobs
   - Count/statistics (how many, total)
   - Location/skills queries
   - Registration data
   - Past X days/weeks/months queries

4. GENERAL - Everything else including:
   - Greetings (hello, hi, hey, good morning)
   - General questions about Kozi platform
   - Core values, mission, features
   - "What is Kozi", "Tell me about Kozi"
   - How Kozi works
   - Platform information
   - Help requests
   - Casual conversation

CRITICAL Rules:
- Greetings → GENERAL
- Questions about Kozi platform itself → GENERAL
- "Core values", "mission", "about Kozi" → GENERAL
- Payment queries → PAYMENT
- Email queries → EMAIL
- Database statistics → DATABASE

Respond with ONLY ONE WORD: PAYMENT, EMAIL, DATABASE, or GENERAL

Examples:
- "hello" -> GENERAL
- "what are the core values of kozi" -> GENERAL
- "tell me about kozi" -> GENERAL
- "how does kozi work" -> GENERAL
- "show me my latest emails" -> EMAIL
- "how many workers registered" -> DATABASE
- "payment summary" -> PAYMENT`;

    const response = await llm.invoke(prompt);
    const intent = (response.content || '').trim().toUpperCase();
    
    console.log(`[INTENT] "${text.substring(0, 60)}..." -> ${intent}`);
    return intent;
  } catch (err) {
    console.error('[INTENT] Detection failed:', err);
    // Enhanced fallback with better pattern matching
    const t = text.toLowerCase();
    if (/(email|inbox|message|gmail|mail|send|draft|unread|latest.*email|check.*email)/i.test(t)) return 'EMAIL';
    if (/(salary|salaries|payment|payroll|mark.*paid|due|overdue|anything.*payment)/i.test(t)) return 'PAYMENT';
    if (/(filter|search|jobseeker|job seeker|worker|workers|employer|job|register|location|skill|how many|count|total|past.*days?|this month|last week|posted)/i.test(t)) return 'DATABASE';
    return 'GENERAL';
  }
}

// ============ UTILITY FUNCTIONS ============
function formatDataTable(items, maxRows = 10) {
  if (!items || items.length === 0) return 'No records found.';
  
  const rows = items.slice(0, maxRows);
  const keys = Object.keys(rows[0]).slice(0, 5);
  
  let table = '| ' + keys.join(' | ') + ' |\n';
  table += '| ' + keys.map(() => '---').join(' | ') + ' |\n';
  
  for (const row of rows) {
    table += '| ' + keys.map(k => {
      const val = row[k];
      if (val === null || val === undefined) return '-';
      const str = String(val);
      return str.length > 30 ? str.substring(0, 27) + '...' : str;
    }).join(' | ') + ' |\n';
  }
  
  if (items.length > maxRows) {
    table += `\n_...and ${items.length - maxRows} more records_`;
  }
  
  return table;
}

async function streamText(res, text, chunkSize = 30) {
  for (let i = 0; i < text.length; i += chunkSize) {
    const chunk = text.slice(i, i + chunkSize);
    res.write(`data: ${JSON.stringify({ content: chunk })}\n\n`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

function getFriendlyErrorMessage(context, error) {
  const messages = {
    gmail: "I'm having trouble connecting to Gmail right now. This could be due to:\n• Authentication issues\n• Network connectivity\n• API rate limits\n\n✅ **Suggested Action:** Please verify your Gmail settings or try again in a few minutes.",
    email: "I encountered an issue processing your email request:\n• Gmail service may be temporarily unavailable\n• Authentication may have expired\n• The search criteria may need adjustment\n\n✅ **Suggested Action:** Please try again or rephrase your request.",
    database: "I couldn't access the database at the moment. This might be because:\n• Connection timeout\n• Invalid query parameters\n• Table doesn't exist\n\n✅ **Suggested Action:** Please check your query and try again.",
    payment: "I encountered an issue with the payment system. Let me help you:\n• Try asking 'show me payment summary'\n• Or 'list upcoming payments'\n• Or 'mark payment [ID] as paid'\n\n✅ **Suggested Action:** Please try one of the above commands.",
  };
  
  return messages[context] || `I encountered an unexpected error: ${error}\n\n✅ **Suggested Action:** Please try again or contact support if the issue persists.`;
}

// ============ PAYMENT HANDLER ============
// Now using the enhanced payment handler from paymentHandler.js
// No need to redefine - it's imported above

// ============ ENHANCED GMAIL HANDLER ============
async function handleGmail(userMsg) {
  try {
    console.log('[EMAIL] Processing:', userMsg.substring(0, 100));
    
    const res = await gmail.invoke(userMsg);
    
    // Check if it's a successful response
    if (res && res.success && res.output) {
      console.log('[EMAIL] Success');
      return res.output;
    }
    
    // Handle different response formats
    if (typeof res?.output === 'string') return res.output;
    if (typeof res === 'string') return res;
    
    // If we got here, log for debugging
    console.log('[EMAIL] Unexpected response format:', typeof res);
    return JSON.stringify(res, null, 2);
  } catch (err) {
    console.error('[EMAIL] Error:', err);
    return getFriendlyErrorMessage('email', err.message);
  }
}

// ============ DATABASE HANDLER ============
async function handleDb(userMsg) {
  try {
    console.log('[DB] Processing query:', userMsg);
    
    // Use intelligent query routing
    const result = await intelligentQuery(userMsg);
    
    if (!result.success) {
      console.error('[DB] Query failed:', result.error);
      return result.friendlyMessage || getFriendlyErrorMessage('database', result.error);
    }
    
    // Check if result has pre-formatted response from LLM
    if (result.formattedResponse) {
      console.log('[DB] Using LLM-formatted response');
      return result.formattedResponse;
    }
    
    // Only show database overview if explicitly requested or if it's a general query
    const isGeneralQuery = /overview|summary|stats|statistics|dashboard/i.test(userMsg);
    let insights = null;
    
    if (isGeneralQuery && !result.skipOverview) {
      const i = await getInsights();
      if (i.success && i.available.length > 0 && !i.showByDefault) {
        insights = { available: i.available };
      }
    }
    
    // Fallback formatting if no LLM response
    const response = await templates.databaseResultsMessage(result, insights);
    return response;
  } catch (err) {
    console.error('[DB] Handler error:', err);
    return getFriendlyErrorMessage('database', err.message);
  }
}

// ============ OPENAI CHAT HANDLER ============
async function handleOpenAIChat(session, latestMessage, isFirstUserMessage, res) {
  const sessionId = session.id;
  const isSmallTalk = latestMessage.trim().split(/\s+/).length <= 5;
  let websiteContext = '';
  let dbContext = '';
  let contextSource = 'NO_CONTEXT';

  if (!isSmallTalk) {
    const [websiteResult, dbResult] = await Promise.allSettled([
      fetchKoziWebsiteContext(),
      searchSimilarDocuments(latestMessage, 5),
    ]);

    if (websiteResult.status === 'fulfilled' && websiteResult.value.length > 1000) {
      websiteContext = websiteResult.value.length > MAX_WEBSITE_CONTEXT_CHARS
        ? websiteResult.value.slice(0, MAX_WEBSITE_CONTEXT_CHARS)
        : websiteResult.value;
      contextSource = 'WEBSITE';
    }

    if (dbResult.status === 'fulfilled' && dbResult.value.length > 0) {
      dbContext = dbResult.value
        .map((d, i) => `### Document ${i + 1}: ${d.title}\n${d.content}`)
        .join('\n\n');
      contextSource = 'DATABASE';
    }
  }

  const systemPromptContent =
    PROMPT_TEMPLATES.admin(websiteContext, dbContext) +
    `\n\n[Context source = ${contextSource}]` +
    `\n\nYou are an intelligent admin assistant. Always provide helpful, structured responses with clear next steps.`;

  const previousMessages = await prisma.chatmessage.findMany({
    where: { sessionId: Number(sessionId) },
    orderBy: { createdAt: 'asc' },
  });

  const messages = [
    { role: 'system', content: systemPromptContent },
    ...previousMessages.map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: latestMessage },
  ];

  // Generate title for new sessions
  if (isFirstUserMessage && (!session.title || session.title === 'New Chat' || session.title === 'Admin Assistant')) {
    try {
      const title = await generateChatTitle(latestMessage);
      if (title) {
        await prisma.chatsession.update({
          where: { id: Number(sessionId) },
          data: { title },
        });
        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ title })}\n\n`);
        }
        console.log(`Generated title for session ${sessionId}: ${title}`);
      }
    } catch (error) {
      console.error('Title generation failed:', error);
      const fallbackTitle = latestMessage.slice(0, 50) + (latestMessage.length > 50 ? '...' : '');
      await prisma.chatsession.update({
        where: { id: Number(sessionId) },
        data: { title: fallbackTitle },
      });
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ title: fallbackTitle })}\n\n`);
      }
    }
  }

  const stream = await openai.chat.completions.create({
    model: process.env.OPENAI_CHAT_MODEL || 'gpt-4o',
    messages,
    stream: true,
    max_tokens: 1000,
    temperature: 0.7,
  });

  let fullResponse = '';
  for await (const chunk of stream) {
    const content = chunk.choices[0]?.delta?.content || '';
    if (content) {
      fullResponse += content;
      res.write(`data: ${JSON.stringify({ content })}\n\n`);
    }
  }

  if (fullResponse) {
    await prisma.chatmessage.create({
      data: { sessionId: Number(sessionId), role: 'assistant', content: fullResponse },
    });
  }

  res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
  res.end();
}

// ============ UPDATE CHAT TITLE ============
async function updateChatTitle(req, res) {
  try {
    const { sessionId, title } = req.body;
    
    if (!sessionId || !title) {
      return res.status(400).json({ 
        error: 'Session ID and title are required',
        details: 'Please provide both sessionId and title parameters'
      });
    }

    console.log(`Updating title for session ${sessionId} to: ${title}`);

    const updatedSession = await prisma.chatsession.update({
      where: { id: Number(sessionId) },
      data: { 
        title: title.trim(),
        updatedAt: new Date()
      },
      select: {
        id: true,
        title: true,
        users_id: true,
        createdAt: true,
        updatedAt: true
      }
    });

    console.log('Successfully updated chat title:', updatedSession);

    res.json({ 
      success: true, 
      message: 'Chat title updated successfully',
      data: {
        session: updatedSession
      }
    });
  } catch (error) {
    console.error('Error updating chat title:', error);
    
    if (error.code === 'P2025') {
      return res.status(404).json({ 
        error: 'Session not found',
        message: 'The specified chat session does not exist'
      });
    }
    
    res.status(500).json({ 
      error: 'Failed to update chat title',
      message: 'Internal server error. Please try again.',
      details: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
}

// ============ NEW CHAT SESSION ============
async function newChat(req, res) {
  try {
    const { users_id, firstMessage } = req.body;
    if (!users_id) return res.status(400).json({ error: 'users_id required' });

    let title = 'New Chat';
    
    if (firstMessage?.trim()) {
      try {
        title = await generateChatTitle(firstMessage);
        if (!title) {
          title = firstMessage.trim().split(/\s+/).slice(0, 5).join(' ');
          if (title.length > 50) {
            title = title.substring(0, 47) + '...';
          }
        }
      } catch (error) {
        console.error('Title generation failed, using fallback:', error);
        title = firstMessage.trim().split(/\s+/).slice(0, 5).join(' ');
        if (title.length > 50) {
          title = title.substring(0, 47) + '...';
        }
      }
    }

    console.log(`Creating new chat session for user ${users_id} with title: ${title}`);
    
    const session = await prisma.chatsession.create({ 
      data: { 
        users_id: Number(users_id), 
        title: title 
      } 
    });

    res.json({ 
      success: true, 
      data: { 
        session_id: session.id, 
        title: session.title 
      } 
    });
  } catch (err) {
    console.error('POST /admin/new-chat error:', err);
    res.status(500).json({ 
      error: 'Failed to create new chat session',
      message: 'Please try again or contact support if the issue persists.',
      details: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
}

// ============ MAIN CHAT HANDLER ============
async function chat(req, res) {
  try {
    const action = req.query.action;

    // Load previous session
    if (action === 'loadPreviousSession') {
      const { sessionId } = req.body;
      if (!sessionId) return res.status(400).json({ error: 'sessionId required' });

      const session = await prisma.chatsession.findUnique({
        where: { id: Number(sessionId) },
        include: { chatmessage: { orderBy: { createdAt: 'asc' } } },
      });

      if (!session) return res.status(404).json({ error: 'Session not found' });

      return res.json({
        success: true,
        data: {
          id: session.id,
          title: session.title || 'New Chat',
          users_id: session.users_id,
          createdAt: session.createdAt,
          chatmessage: session.chatmessage.map((m) => ({ 
            type: m.role, 
            content: m.content, 
            timestamp: m.createdAt 
          }))
        }
      });
    }

    // Regular message handling
    const { sessionId, message, isFirstUserMessage } = req.body;
    if (!sessionId || !message) {
      return res.status(400).json({ error: 'sessionId and message required' });
    }

    const session = await prisma.chatsession.findUnique({ 
      where: { id: Number(sessionId) } 
    });
    
    if (!session) {
      return res.status(404).json({ error: 'Chat session not found' });
    }

    const text = Array.isArray(message) 
      ? message.map((m) => m.content).join('\n') 
      : String(message);
    
    await prisma.chatmessage.create({ 
      data: { 
        sessionId: Number(sessionId), 
        role: 'user', 
        content: text 
      } 
    });

    setupSSEHeaders(res);

    // Let greetings and general questions go through intent detection
    // No hardcoded responses - let OpenAI handle them naturally

    // Use LLM-based intent detection
    const intent = await detectQueryIntent(text);
    console.log(`[CHAT] Routing to: ${intent}`);

    let response;
    
    // Route based on detected intent
    try {
      switch (intent) {
        case 'PAYMENT':
          response = await handlePayments(text);
          break;
        
        case 'EMAIL':
          response = await handleGmail(text);
          break;
        
        case 'DATABASE':
          response = await handleDb(text);
          break;
        
        case 'GENERAL':
        default:
          // Use OpenAI for general queries
          return await handleOpenAIChat(session, text, isFirstUserMessage, res);
      }

      // Stream the response
      await streamText(res, response);
      await prisma.chatmessage.create({ 
        data: { 
          sessionId: Number(sessionId), 
          role: 'assistant', 
          content: response 
        } 
      });
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (handlerError) {
      console.error(`[CHAT] Handler error for ${intent}:`, handlerError);
      const errorResponse = getFriendlyErrorMessage(intent.toLowerCase(), handlerError.message);
      await streamText(res, errorResponse);
      await prisma.chatmessage.create({ 
        data: { 
          sessionId: Number(sessionId), 
          role: 'assistant', 
          content: errorResponse 
        } 
      });
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    }

  } catch (err) {
    console.error('POST /admin/chat error:', err);
    if (!res.headersSent) {
      return res.status(500).json({ 
        error: 'Internal server error',
        message: 'An unexpected error occurred. Please try again.'
      });
    } else {
      const errorMsg = '❌ I encountered an unexpected error. Please try again or contact support if this continues.';
      res.write(`data: ${JSON.stringify({ content: errorMsg })}\n\n`);
      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    }
  }
}

// ============ GET USER CHAT SESSIONS ============
async function getUserChatSessions(req, res) {
  try {
    const { users_id } = req.query;
    if (!users_id) return res.status(400).json({ error: 'users_id required' });

    const sessions = await prisma.chatsession.findMany({
      where: { users_id: Number(users_id) },
      include: {
        chatmessage: {
          orderBy: { createdAt: 'desc' },
          take: 1,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const formattedSessions = sessions.map(session => {
      const lastMessage = session.chatmessage[0];
      let cleanLastMessage = '';
      
      if (lastMessage) {
        cleanLastMessage = lastMessage.role === 'user' 
          ? lastMessage.content 
          : stripHtmlAndFormat(lastMessage.content);
      }

      return {
        id: session.id,
        title: session.title || 'New Chat',
        users_id: session.users_id,
        createdAt: session.createdAt,
        updatedAt: session.updatedAt,
        timestamp: new Date(session.updatedAt).getTime(),
        chatmessage: session.chatmessage,
        messageCount: session.chatmessage.length,
        lastMessage: cleanLastMessage.substring(0, 100),
      };
    });

    res.json({
      success: true,
      sessions: formattedSessions
    });
  } catch (err) {
    console.error('GET /admin/chat/sessions error:', err);
    res.status(500).json({ 
      error: 'Failed to retrieve chat sessions',
      message: 'Please try again later.'
    });
  }
}

// ============ DELETE CHAT SESSION ============
async function deleteChatSession(req, res) {
  try {
    const { sessionId } = req.params;
    if (!sessionId) return res.status(400).json({ error: 'sessionId required' });

    await prisma.chatmessage.deleteMany({ 
      where: { sessionId: Number(sessionId) } 
    });
    
    const deletedSession = await prisma.chatsession.delete({ 
      where: { id: Number(sessionId) } 
    });

    res.json({ 
      success: true, 
      message: 'Chat session deleted successfully', 
      deletedSessionId: deletedSession.id 
    });
  } catch (err) {
    console.error('DELETE /admin/chat/session error:', err);
    res.status(500).json({ 
      error: 'Failed to delete chat session',
      message: 'Please verify the session ID and try again.'
    });
  }
}

// ============ DELETE ALL CHAT SESSIONS ============
async function deleteAllChatSessions(req, res) {
  try {
    const { users_id } = req.body;
    if (!users_id) return res.status(400).json({ error: 'users_id required' });

    const numericUserId = Number(users_id);
    console.log(`🗑️ Deleting all chat sessions for user: ${numericUserId}`);

    const result = await prisma.$transaction(async (tx) => {
      const userSessions = await tx.chatsession.findMany({
        where: { users_id: numericUserId },
        select: { id: true }
      });

      const sessionIds = userSessions.map(session => session.id);
      
      if (sessionIds.length === 0) {
        return { deletedCount: 0, sessionIds: [] };
      }

      await tx.chatmessage.deleteMany({
        where: {
          sessionId: {
            in: sessionIds
          }
        }
      });

      const deletedSessions = await tx.chatsession.deleteMany({
        where: { users_id: numericUserId }
      });

      return {
        deletedCount: deletedSessions.count,
        sessionIds: sessionIds
      };
    });

    console.log(`✅ Deleted ${result.deletedCount} sessions and their messages`);

    res.json({
      success: true,
      message: result.deletedCount > 0 
        ? 'All chat sessions deleted successfully' 
        : 'No chat sessions to delete',
      deletedCount: result.deletedCount,
      deletedSessionIds: result.sessionIds
    });

  } catch (err) {
    console.error('DELETE /admin/chat/sessions/all error:', err);
    res.status(500).json({
      error: 'Failed to delete chat sessions',
      message: 'Please try again later.',
      details: process.env.NODE_ENV === 'development' ? err.message : undefined
    });
  }
}

// Utility function to strip HTML and format text
function stripHtmlAndFormat(text = '') {
  if (!text) return '';
  let cleaned = text.replace(/<[^>]*>/g, '');
  cleaned = cleaned.replace(/\*\*(.+?)\*\*/g, '$1');
  cleaned = cleaned.replace(/\*(.+?)\*/g, '$1');
  cleaned = cleaned.replace(/#{1,6}\s*(.+)/g, '$1');
  cleaned = cleaned.replace(/^\d+\.\s*/gm, '');
  cleaned = cleaned.replace(/^[-•]\s*/gm, '');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  return cleaned;
}

module.exports = { 
  newChat, 
  chat, 
  getUserChatSessions, 
  deleteChatSession, 
  deleteAllChatSessions,
  updateChatTitle
};