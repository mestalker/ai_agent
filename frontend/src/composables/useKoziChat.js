// src/composables/useKoziChat.js
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'

const DEMO_USER_CACHE_KEY = 'kozi-demo-user'

function createFallbackUser(email) {
  return {
    users_id: 1,
    email,
    first_name: 'admin',
    last_name: 'admin',
    role: 'admin'
  }
}

function persistUserToCache(user) {
  localStorage.setItem(DEMO_USER_CACHE_KEY, JSON.stringify(user))
  return user
}

export function useKoziChat() {
  // Reactive state
  const currentUser = ref(null)
  const currentSession = ref(null)
  const messages = ref([])
  const history = ref([])
  const chatStarted = ref(false)
  const loading = ref(false)
  const error = ref(null)
  const currentChatTitle = ref('New Chat')
  const streamingMessage = ref('') // For real-time streaming

  // Load history from localStorage AND backend on mount
  onMounted(async () => {
    const savedHistory = localStorage.getItem('kozi-chat-history')
    if (savedHistory) {
      try {
        const parsedHistory = JSON.parse(savedHistory)
        // Ensure all history items have proper timestamps
        history.value = parsedHistory.map(item => ({
          ...item,
          timestamp: item.timestamp || new Date(item.createdAt).getTime() || Date.now(),
          createdAt: item.createdAt || new Date(item.timestamp) || new Date()
        }))
        console.log('Loaded localStorage chat history:', history.value)
      } catch (e) {
        console.warn('Failed to load localStorage chat history:', e)
        history.value = []
      }
    } else {
      console.log('No saved localStorage chat history found')
      history.value = []
    }
    
    await initializeUser()
    
    if (currentUser.value) {
      await loadHistoryFromBackend()
    }
  })

  watch(
    history,
    (newHistory) => {
      if (newHistory.length > 0) {
        localStorage.setItem('kozi-chat-history', JSON.stringify(newHistory))
      }
    },
    { deep: true },
  )

  function getGreeting(last_name) {
    const hour = new Date().getHours();
    let greet = "Hello";

    if (hour >= 5 && hour < 12) greet = "Good morning";
    else if (hour >= 12 && hour < 18) greet = "Good afternoon";
    else greet = "Good evening";

    return `${greet} ${last_name} 👋! I'm your AI assistant. How can I help you today?`;
  }

  const initializeUser = async () => {
    try {
      loading.value = true
      const user = await getUser()
      currentUser.value = user
      console.log('User initialized:', user)
    } catch (e) {
      console.error('Failed to initialize user:', e)
      error.value = 'Failed to initialize. Please refresh the page.'
      messages.value = [
        {
          sender: 'assistant',
          text: 'Sorry, I had trouble connecting. Please refresh the page and try again.',
        },
      ]
    } finally {
      loading.value = false
    }
  }

  const addBotMessage = (text) => {
    messages.value.push({ sender: 'assistant', text: formatMessage(text) })
  }

  const addUserMessage = (text) => {
    messages.value.push({ sender: 'user', text })
  }

  // NEW: Update chat title in backend
  const updateChatTitle = async (sessionId, title) => {
    if (!sessionId || !title) return false
    
    try {
      const url = `${API_BASE}/admin/chat/session/title`
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, title })
      })
      
      if (!res.ok) {
        console.error('Failed to update chat title in backend')
        return false
      }
      
      const result = await res.json()
      console.log('Chat title updated in backend:', result)
      return true
    } catch (error) {
      console.error('Error updating chat title:', error)
      return false
    }
  }

  const generateChatTitle = async (firstMessage, sessionId = null) => {
    if (!firstMessage) return 'New Chat'

    let title = firstMessage.trim()
    title = title.replace(
      /^(how|what|when|where|why|can|could|would|should|tell me|help me)\s+/i,
      '',
    )
    title = title.charAt(0).toUpperCase() + title.slice(1)

    if (title.length > 50) {
      title = title.substring(0, 47) + '...'
    }

    const finalTitle = title || 'New Chat'

    // If we have a session ID, update the title in the backend
    if (sessionId) {
      await updateChatTitle(sessionId, finalTitle)
    }

    return finalTitle
  }

  const saveCurrentChatToHistory = async () => {
    if (!currentSession.value || messages.value.length === 0) return

    const firstUserMessage = messages.value.find((m) => m.sender === 'user')?.text
    const finalTitle = firstUserMessage
      ? await generateChatTitle(firstUserMessage, currentSession.value)
      : currentChatTitle.value

    const lastMessage = messages.value[messages.value.length - 1]
    let cleanLastMessage = ''

    if (lastMessage) {
      if (lastMessage.sender === 'user') {
        cleanLastMessage = lastMessage.text
      } else {
        cleanLastMessage = stripHtmlAndFormat(lastMessage.text)
      }
    }

    // FIX: Use current timestamp for new entries
    const currentTimestamp = Date.now()

    const chatEntry = {
      sessionId: currentSession.value,
      title: finalTitle,
      date: new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      timestamp: currentTimestamp, // Use current timestamp
      messageCount: messages.value.length,
      lastMessage: cleanLastMessage.substring(0, 100),
      createdAt: new Date(currentTimestamp) // Add createdAt field
    }

    // Remove existing entry and add new one at the beginning
    const filtered = history.value.filter((item) => item.sessionId !== currentSession.value)
    history.value = [chatEntry, ...filtered].slice(0, 50)
    
    console.log('Saved chat to history:', chatEntry)
  }

  const startNewChat = async () => {
    if (!currentUser.value) {
      console.warn('No user available for new chat')
      return
    }

    if (currentSession.value && messages.value.length > 0) {
      await saveCurrentChatToHistory()
    }

    messages.value = []
    currentSession.value = null
    chatStarted.value = false
    error.value = null
    currentChatTitle.value = 'New Chat'
    loading.value = true

    try {
      const data = await startSession(currentUser.value.users_id)
      console.log('Session started:', data)

      if (data?.data?.session_id) {
        currentSession.value = data.data.session_id
        chatStarted.value = true
        addBotMessage(getGreeting(currentUser.value.last_name))
      } else {
        throw new Error('Invalid session response')
      }
    } catch (e) {
      console.error('Failed to start session:', e)
      error.value = 'Failed to start chat session'
      addBotMessage('Sorry, I had trouble starting our chat. Please try again.')
    } finally {
      loading.value = false
    }
  }

  // 🚀 UPDATED: Streaming message handler with title persistence
  const sendMessage = async (text) => {
    if (!text.trim() || !currentUser.value || loading.value) {
      return
    }

    console.log('Sending message:', text)

    // Auto-start chat if needed
    if (!chatStarted.value || !currentSession.value) {
      console.log('Auto-starting chat session...')
      try {
        loading.value = true
        const data = await startSession(currentUser.value.users_id)

        if (data?.data?.session_id) {
          currentSession.value = data.data.session_id
          chatStarted.value = true
          addBotMessage(getGreeting(currentUser.value.last_name))
        } else {
          throw new Error('Failed to start session')
        }
      } catch (e) {
        console.error('Auto-start failed:', e)
        addBotMessage('Sorry, I had trouble starting our chat. Please try the "New Chat" button.')
        loading.value = false
        return
      } finally {
        loading.value = false
      }
    }

    // Add user message immediately
    addUserMessage(text)

    const userMessages = messages.value.filter(m => m.sender === 'user')
    const isFirstUserMessage = userMessages.length === 1

    // NEW: Generate and update title for first message
    if (isFirstUserMessage) {
      const newTitle = await generateChatTitle(text, currentSession.value)
      currentChatTitle.value = newTitle
    }

    // Create empty placeholder for streaming response (shows only bot icon + typing dots)
    const botMessageIndex = messages.value.length
    messages.value.push({ 
      sender: 'assistant', 
      text: '', // Start with empty content
      streaming: true 
    })

    loading.value = true
    error.value = null
    streamingMessage.value = ''

    try {
      // 🚀 Call streaming API
      await streamChatMessage(
        currentSession.value, 
        text, 
        isFirstUserMessage,
        (chunk, status) => {
          // Only process content chunks, ignore status
          if (chunk) {
            streamingMessage.value += chunk
            // Use formatEmailMessage for email responses, formatMessage for others
            const formattedText = isEmailResponse(streamingMessage.value) 
              ? formatEmailMessage(streamingMessage.value)
              : formatMessage(streamingMessage.value)
            messages.value[botMessageIndex].text = formattedText
            messages.value[botMessageIndex].streaming = true
          }
        },
        async (title) => {
          // Title update callback - persist to backend
          if (title && currentSession.value) {
            currentChatTitle.value = title
            await updateChatTitle(currentSession.value, title)
          }
        }
      )

      // Mark streaming as complete
      messages.value[botMessageIndex].streaming = false

      // NEW: Save to history after message completion
      await saveCurrentChatToHistory()

    } catch (e) {
      console.error('Failed to send message:', e)
      error.value = 'Failed to send message'
      messages.value[botMessageIndex].text = formatMessage('Sorry, I had trouble processing your message. Please try again.')
      messages.value[botMessageIndex].streaming = false
    } finally {
      loading.value = false
      streamingMessage.value = ''
    }
  }

  const sendSuggestion = async (text) => {
    await sendMessage(text)
  }

const loadChatHistory = async (historyItem) => {
  if (!historyItem.sessionId) return

  console.log('Loading chat history for session:', historyItem.sessionId)
  
  if (currentSession.value && messages.value.length > 0) {
    await saveCurrentChatToHistory()
  }

  loading.value = true
  try {
    const data = await getChatHistory(historyItem.sessionId)
    console.log('Full response from getChatHistory:', data)

    let loadedMessages = []
    
    // 🚀 FIXED: Handle the new response structure
    if (data?.data?.chatmessage && Array.isArray(data.data.chatmessage)) {
      loadedMessages = data.data.chatmessage
    } else if (data?.data?.messages && Array.isArray(data.data.messages)) {
      loadedMessages = data.data.messages
    } else if (data?.messages && Array.isArray(data.messages)) {
      loadedMessages = data.messages
    } else if (Array.isArray(data)) {
      loadedMessages = data
    } else if (data?.success && data?.messages && Array.isArray(data.messages)) {
      loadedMessages = data.messages
    }

    console.log('Loaded messages array:', loadedMessages)

    if (loadedMessages.length > 0) {
      // 🚀 FIXED: Process messages with correct structure
      const msgs = loadedMessages.map((m) => ({
        sender: m.type === 'user' ? 'user' : 'assistant',
        text: m.type === 'user' 
          ? m.content 
          : (isEmailResponse(m.content || m.message || '') 
            ? formatEmailMessage(m.content || m.message || '')
            : formatMessage(m.content || m.message || '')
          ),
      }))
      
      console.log('Processed messages for display:', msgs)
      messages.value = msgs
      
      // 🚀 FIXED: Convert sessionId to string to match prop type
      currentSession.value = String(historyItem.sessionId)
      currentChatTitle.value = data.data?.title || historyItem.title || 'New Chat'
      chatStarted.value = true
      
      console.log('✅ Chat history loaded successfully. Messages:', msgs.length)
    } else {
      // 🚀 FIXED: Convert sessionId to string
      currentSession.value = String(historyItem.sessionId)
      currentChatTitle.value = historyItem.title
      chatStarted.value = true
      messages.value = []
      console.log('ℹ️ No messages found in history, starting empty chat')
    }
  } catch (e) {
    console.error('Failed to load history:', e)
    // 🚀 FIXED: Convert sessionId to string
    currentSession.value = String(historyItem.sessionId)
    currentChatTitle.value = historyItem.title
    chatStarted.value = true
    messages.value = []
  } finally {
    loading.value = false
  }
}

  async function getUserChatSessions(users_id) {
    const url = `${API_BASE}/admin/chat/sessions?users_id=${users_id}`
    const res = await fetch(url, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
    })
    
    if (!res.ok) {
      const errorText = await res.text()
      console.error('getUserChatSessions error:', res.status, errorText)
      throw new Error(`getUserChatSessions failed: ${res.status}`)
    }
    
    return await res.json()
  }

  const loadHistoryFromBackend = async () => {
    if (!currentUser.value) return
    
    try {
      console.log('Loading chat history from backend for user:', currentUser.value.users_id)
      const data = await getUserChatSessions(currentUser.value.users_id)
      
      if (data?.sessions && Array.isArray(data.sessions)) {
        const backendHistory = data.sessions.map(session => {
          const lastMessage = session.messages && session.messages.length > 0 
            ? session.messages[session.messages.length - 1]
            : null
          
          let cleanLastMessage = ''
          if (lastMessage) {
            cleanLastMessage = lastMessage.type === 'user' 
              ? lastMessage.content 
              : stripHtmlAndFormat(lastMessage.content)
          }
          
          // FIX: Use proper timestamp from backend
          const sessionTimestamp = session.timestamp || 
                                  new Date(session.created_at).getTime() || 
                                  new Date(session.createdAt).getTime() ||
                                  Date.now()
          
          return {
            sessionId: session.id,
            title: session.title || 'New Chat',
            date: new Date(sessionTimestamp).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
            }),
            timestamp: sessionTimestamp, // Use the proper timestamp
            messageCount: session.messages ? session.messages.length : 0,
            lastMessage: cleanLastMessage.substring(0, 100),
            // Add createdAt for consistency
            createdAt: new Date(sessionTimestamp)
          }
        })
        
        // Sort backend history by timestamp descending (newest first)
        backendHistory.sort((a, b) => b.timestamp - a.timestamp)
        
        history.value = backendHistory
        console.log('Loaded backend chat history:', backendHistory)
        localStorage.setItem('kozi-chat-history', JSON.stringify(backendHistory))
      } else {
        console.log('No chat sessions found in backend')
      }
    } catch (e) {
      console.error('Failed to load chat history from backend:', e)
    }
  }

  // Delete a chat session by ID (backend + local)
  const deleteHistoryItem = async (sessionId) => {
    if (!sessionId) return

    try {
      const url = `${API_BASE}/admin/chat/session/${sessionId}`
      const res = await fetch(url, { method: "DELETE" })

      if (!res.ok) {
        const errorText = await res.text()
        console.error("deleteChatSession error:", res.status, errorText)
        throw new Error(`deleteChatSession failed: ${res.status}`)
      }

      const result = await res.json()
      console.log("Deleted chat session:", result)

      // ✅ Remove from local history (filter instead of recursion)
      history.value = history.value.filter(
        (item) => item.sessionId !== sessionId
      )

      // Reset current session if it was the one deleted
      if (currentSession.value === sessionId) {
        currentSession.value = null
        messages.value = []
        currentChatTitle.value = "New Chat"
        chatStarted.value = false
      }

      return result
    } catch (err) {
      console.error("Failed to delete chat session:", err)
      throw err
    }
  }

 const clearAllHistory = async () => {
  // ✅ Get users_id from currentUser
  if (!currentUser.value || !currentUser.value.users_id) {
    console.error("❌ Cannot clear history: User not logged in")
    return
  }

  const users_id = currentUser.value.users_id

  try {
    // Show confirmation dialog
    const confirmed = confirm("Are you sure you want to delete ALL chat history? This action cannot be undone.")
    if (!confirmed) return

    console.log("🗑️ Clearing all history for user:", users_id)

    // Clear local history first
    history.value = []
    localStorage.removeItem("kozi-chat-history")

    // Call backend API to clear sessions
    const res = await fetch(`${API_BASE}/admin/chat/sessions/all`, {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ users_id }),
    })

    if (!res.ok) {
      const errorText = await res.text()
      console.error("❌ Failed to clear server history:", res.status, errorText)
      
      let errorMessage = "Failed to clear server history"
      try {
        const errorData = JSON.parse(errorText)
        errorMessage = errorData.error || errorData.message || errorMessage
      } catch (e) {
        // If not JSON, use text as is
      }
      
      throw new Error(errorMessage)
    }

    const data = await res.json()
    console.log(`✅ Cleared ${data.deletedCount} sessions from server`)

    // ✅ Reset current session state
    currentSession.value = null
    messages.value = []
    currentChatTitle.value = "New Chat"
    chatStarted.value = false

    // Show success message
    if (data.deletedCount > 0) {
      console.log(`✅ Successfully deleted ${data.deletedCount} chat sessions`)
    } else {
      console.log("ℹ️ No chat sessions to delete")
    }

  } catch (err) {
    console.error("❌ Error clearing history:", err)
    // Show error message to user
    error.value = `Failed to clear history: ${err.message}`
  }
}
  const toggleTheme = () => {
    document.body.classList.toggle('dark')
  }

  const handleBeforeUnload = () => {
    if (currentSession.value && messages.value.length > 0) {
      saveCurrentChatToHistory()
    }
  }

  // Debug function to check timestamp consistency
  const debugHistoryTimestamps = () => {
    console.log('=== HISTORY TIMESTAMP DEBUG ===')
    history.value.forEach((item, index) => {
      console.log(`[${index}] ${item.title}:`, {
        timestamp: item.timestamp,
        date: item.date,
        createdAt: item.createdAt,
        sessionId: item.sessionId
      })
    })
  }

  onMounted(() => {
    window.addEventListener('beforeunload', handleBeforeUnload)
  })

  onUnmounted(() => {
    window.removeEventListener('beforeunload', handleBeforeUnload)
    handleBeforeUnload()
  })

  return {
    // State
    currentUser: computed(() => currentUser.value),
    currentSession: computed(() => currentSession.value),
    messages: computed(() => messages.value),
    history: computed(() => history.value),
    chatStarted: computed(() => chatStarted.value),
    loading: computed(() => loading.value),
    error: computed(() => error.value),
    currentChatTitle: computed(() => currentChatTitle.value),

    // Actions
    startNewChat,
    sendMessage,
    sendSuggestion,
    loadChatHistory,
    deleteHistoryItem,
    clearAllHistory,
    toggleTheme,
    debugHistoryTimestamps, // Export debug function
  }
}

// Utility functions
function stripHtmlAndFormat(text = '') {
  if (!text) return ''
  let cleaned = text.replace(/<[^>]*>/g, '')
  cleaned = cleaned.replace(/\*\*(.+?)\*\*/g, '$1')
  cleaned = cleaned.replace(/\*(.+?)\*/g, '$1')
  cleaned = cleaned.replace(/#{1,6}\s*(.+)/g, '$1')
  cleaned = cleaned.replace(/^\d+\.\s*/gm, '')
  cleaned = cleaned.replace(/^[-•]\s*/gm, '')
  cleaned = cleaned.replace(/\s+/g, ' ').trim()
  return cleaned
}

// NEW: Check if response is an email summary
function isEmailResponse(message = '') {
  if (!message) return false
  const str = String(message).toLowerCase()
  return str.includes('"success":true') && 
         str.includes('"output"') && 
         (str.includes('"overall"') || str.includes('email'))
}

// NEW: Format email summary responses
function formatEmailMessage(message = '') {
  if (!message) return ''
  
  try {
    // Try to parse as JSON
    const parsed = JSON.parse(message)
    
    if (parsed.success && parsed.output) {
      const { overall, details } = parsed.output
      
      let html = '<div class="email-summary" style="padding: 16px; background: #f8f9fa; border-radius: 8px; margin: 8px 0;">'
      
      // Overall summary
      if (overall) {
        html += `<div class="email-overall" style="margin-bottom: 16px; padding: 12px; background: white; border-radius: 6px; border-left: 4px solid #4f46e5;">
          <strong style="font-size: 16px; color: #1f2937;">📧 Email Summary</strong><br>
          <span style="font-size: 15px; color: #374151; line-height: 1.6; display: block; margin-top: 8px;">${overall}</span>
        </div>`
      }
      
      // Email details
      if (details && Array.isArray(details)) {
        html += '<div class="email-details" style="display: flex; flex-direction: column; gap: 12px;">'
        details.forEach((detail, index) => {
          // Parse the detail string
          const fromMatch = detail.match(/^From:\s*(.+?)(?=Subject:|Summary:|$)/s)
          const subjectMatch = detail.match(/Subject:\s*(.+?)(?=Summary:|$)/s)
          const summaryMatch = detail.match(/Summary:\s*(.+?)(?=on\s+\d|$)/s)
          const dateMatch = detail.match(/on\s+(.+)$/)
          
          const from = fromMatch ? fromMatch[1].trim() : ''
          const subject = subjectMatch ? subjectMatch[1].trim() : ''
          const summary = summaryMatch ? summaryMatch[1].trim() : ''
          const date = dateMatch ? dateMatch[1].trim() : ''
          
          html += `
            <div class="email-item" style="padding: 12px; background: white; border-radius: 6px; border: 1px solid #e5e7eb;">
              <div style="margin-bottom: 8px;">
                <strong style="font-size: 15px; color: #6366f1;">Email ${index + 1}</strong>
              </div>
              ${from ? `<div style="font-size: 14px; margin-bottom: 4px;"><strong style="color: #4b5563;">From:</strong> <span style="color: #374151;">${from}</span></div>` : ''}
              ${subject ? `<div style="font-size: 14px; margin-bottom: 4px;"><strong style="color: #4b5563;">Subject:</strong> <span style="color: #374151;">${subject}</span></div>` : ''}
              ${summary ? `<div style="font-size: 14px; margin-bottom: 4px;"><strong style="color: #4b5563;">Summary:</strong> <span style="color: #374151;">${summary}</span></div>` : ''}
              ${date ? `<div style="font-size: 13px; color: #6b7280; font-style: italic; margin-top: 8px;">Received: ${date}</div>` : ''}
            </div>
          `
        })
        html += '</div>'
      }
      
      html += '</div>'
      return html
    }
  } catch (e) {
    // If parsing fails, fall back to regular formatting
    console.warn('Failed to parse email response as JSON, using regular format:', e)
  }
  
  // Fallback to regular formatting
  return formatMessage(message)
}

function formatMessage(message = '') {
  if (!message) return ''
  let formatted = String(message).trim()

  // Remove any orphan/mismatched **
  formatted = formatted.replace(/(^|\s)\*\*([^*]+)(\s|$)/g, '$1<strong>$2</strong>$3')
  formatted = formatted.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  formatted = formatted.replace(/\*([^*]+)\*/g, '<em>$1</em>')

  // Strip markdown headings / blockquotes
  formatted = formatted.replace(/^[#>]+\s*/gm, '')

  // Numbered list items → custom styled divs
  formatted = formatted.replace(
    /^(\d+)\.\s+([^:]+:\s*.+)$/gm,
    '<div class="numbered-item large-font"><span class="number">$1.</span><span class="full-text"> $2</span></div>'
  )

  // Bullet list items
  formatted = formatted.replace(/^\s*[-•]\s+(.+)$/gm, '<div class="bullet-item large-font">$1</div>')

  // Section headers
  formatted = formatted.replace(/^(.+):$/gm, '<div class="section-header large-font">$1</div>')

  // Paragraph spacing
  formatted = formatted.replace(/([^\n])\n\n([^\n])/g, '$1</p><p class="large-font">$2')
  formatted = formatted.replace(/(?<!<\/div>)\n(?!<div)/g, '<br>')
  formatted = formatted.replace(/^\s*<br>\s*<br>\s*/, '')

  // Wrap in <p> if not already formatted
  if (!formatted.includes('<div') && !formatted.includes('<p>')) {
    formatted = `<p class="large-font">${formatted}</p>`
  }

  return formatted
}


// ===== API integration with STREAMING =====
const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '')

async function getUser(email = import.meta.env.VITE_EMPLOYEE_EMAIL) {
  try {
    // If running in ADMIN mode, do not use the KOZI API token or external apis
    const isAdminMode = (import.meta.env.VITE_ADMIN || '').toString().toLowerCase() === 'true';

    // Check local cache first
    const cached = localStorage.getItem(DEMO_USER_CACHE_KEY);
    if (cached) {
      try {
        const user = JSON.parse(cached);
        if (user && user.users_id && user.email === email) {
          return user;
        } else {
          localStorage.removeItem(DEMO_USER_CACHE_KEY);
        }
      } catch (e) {
        localStorage.removeItem(DEMO_USER_CACHE_KEY);
      }
    }

    if (isAdminMode) {
      // Return a simple admin demo user without relying on external tokens
      const adminUser = {
        users_id: 1,
        email: email || 'admin@kozi.rw',
        first_name: 'Boss',
        last_name: 'Admin',
        role: 'admin',
      };
      return persistUserToCache(adminUser);
    }

    const API_TOKEN = import.meta.env.VITE_KOZI_API_TOKEN;

    if (!API_TOKEN) {
      console.warn('Missing VITE_KOZI_API_TOKEN. Using demo user profile instead.')
      return persistUserToCache(createFallbackUser(email))
    }

    // Fetch user_id
    const resId = await fetch(
      `https://apis.kozi.rw/get_user_id_by_email/${encodeURIComponent(email)}`,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${API_TOKEN}`,
        },
      }
    );
    if (!resId.ok) throw new Error("Failed to fetch user ID");
    const dataId = await resId.json();

    // Fetch full profile to get real name
    const resProfile = await fetch(
      `https://apis.kozi.rw/provider/view_profile/${dataId.users_id}`,
      {
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${API_TOKEN}`,
        },
      }
    );
    if (!resProfile.ok) throw new Error("Failed to fetch user profile");
    const profile = await resProfile.json();

    // Build user object
    const user = {
      users_id: dataId.users_id,
      email,
      first_name: profile.first_name || "Alice",
      last_name: profile.last_name || "Admin",
      role: "admin",
    };

    return persistUserToCache(user);
  } catch (e) {
    console.error("getUser error:", e);
    return persistUserToCache(createFallbackUser(email));
  }
}

async function startSession(users_id, firstMessage) {
  const url = `${API_BASE}/admin/chat/new` 
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ users_id, firstMessage }), 
  })
  if (!res.ok) {
    const errorText = await res.text()
    console.error('startSession error:', res.status, errorText)
    throw new Error(`startSession failed: ${res.status} - ${errorText}`)
  }
  return await res.json()
}

// 🚀 NEW: Streaming message function
async function streamChatMessage(sessionId, message, isFirstUserMessage, onChunk, onTitle) {
  const url = `${API_BASE}/admin/chat`
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ 
      sessionId, 
      message, 
      isFirstUserMessage
    }),
  })

  if (!res.ok) {
    const errorText = await res.text()
    console.error('streamChatMessage error:', res.status, errorText)
    throw new Error(`streamChatMessage failed: ${res.status}`)
  }

  // Handle SSE streaming
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''
    
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('data:')) continue
      
      const payload = trimmed.slice(5).trim()
      if (!payload || payload === '[DONE]') continue
      
      try {
        const event = JSON.parse(payload)
        if (event.content) {
          // Content chunk - only process actual content
          onChunk(event.content, null)
        } else if (event.title) {
          // Title update
          onTitle(event.title)
        } else if (event.done) {
          // Streaming complete
          break
        } else if (event.error) {
          throw new Error(event.error)
        }
        // Ignore status events (processing, generating)
      } catch (parseError) {
        console.warn('Failed to parse SSE event:', parseError)
      }
    }
  }
}

async function getChatHistory(sessionId) {
  const url = `${API_BASE}/admin/chat?action=loadPreviousSession`
  console.log('Fetching chat history from:', url, 'with sessionId:', sessionId)
  
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  })
  
  if (!res.ok) {
    const errorText = await res.text()
    console.error('getChatHistory error:', res.status, errorText)
    throw new Error(`getChatHistory failed: ${res.status}`)
  }
  
  const responseData = await res.json()
  console.log('Raw response from getChatHistory:', JSON.stringify(responseData, null, 2))
  return responseData
}