<template>
  <div class="chat-messages" ref="chatContainer">
    <!-- Welcome Screen (show ONLY for truly new/empty chats) -->
    <div v-if="showWelcomeScreen" class="welcome-screen">
      <div class="welcome-content">
        <h1>Good to see you! What would you like to explore today?</h1>
        <p>I'm here to help you with everything related to Kozi platform</p>

        <div class="suggestion-cards">
          <div
            v-for="(suggestion, index) in activeSuggestions"
            :key="index"
            class="suggestion-card"
            @click="handleSuggestionClick(suggestion.msg)"
          >
            <i :class="suggestion.icon"></i>
            <span>{{ suggestion.text }}</span>
          </div>
        </div>
      </div>
    </div>

    <div v-else>
      <div
        v-for="(message, index) in messages"
        :key="index"
        :class="[
          'message',
          message.sender === 'user' ? 'user-message' : 'bot-message',
          { 'streaming': message.streaming }
        ]"
      >
        <!-- Message Avatar -->
        <div class="message-avatar">
          <i v-if="message.sender === 'user'" class="fas fa-user"></i>
          <img
            v-else
            :src="botLogo"
            alt="Kozi AI"
            class="bot-logo"
          />
        </div>
        
        <div class="message-content">
          <!-- User messages: plain text -->
          <div v-if="message.sender === 'user'" class="message-text">
            {{ message.text }}
          </div>
          
          <!-- Bot messages: formatted HTML -->
          <div
            v-else
            class="formatted-content"
            v-html="message.text"
          ></div>

          <div 
            v-if="message.streaming && message.sender === 'assistant'" 
            class="typing-indicator"
          >
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
          </div>
        </div>
      </div>

      <div v-if="loading && messages.length === 0" class="loading-indicator">
        <i class="fas fa-spinner fa-spin"></i>
        Initializing chat...
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch, nextTick, onMounted, onUnmounted } from 'vue'

// Define props
const props = defineProps({
  messages: {
    type: Array,
    default: () => []
  },
  loading: {
    type: Boolean,
    default: false
  },
  isNewChat: {
    type: Boolean,
    default: true
  }
})

const emit = defineEmits(['suggestion-click'])
const chatContainer = ref(null)
const isDarkMode = ref(false)
const updateDarkMode = () => {
  isDarkMode.value = document.body.classList.contains('dark')
}

onMounted(() => {
  updateDarkMode()
  
  const observer = new MutationObserver(updateDarkMode)
  observer.observe(document.body, {
    attributes: true,
    attributeFilter: ['class']
  })
  
  window._themeObserver = observer
})

onUnmounted(() => {
  if (window._themeObserver) {
    window._themeObserver.disconnect()
    delete window._themeObserver
  }
})

const botLogo = computed(() => {
  return isDarkMode.value
    ? '/KOZI-TIE-LOGO-white.png'
    : '/KOZI-TIE-LOGO.png'
})

watch(
  () => props.messages,
  async () => {
    await nextTick()
    if (chatContainer.value) {
      chatContainer.value.scrollTop = chatContainer.value.scrollHeight
    }
  },
  { deep: true }
)

const isAdminMode = (import.meta.env.VITE_ADMIN || '').toString().toLowerCase() === 'true'

const showWelcomeScreen = computed(() => {
  console.log('🔍 Welcome screen check:', {
    isAdminMode,
    isNewChat: props.isNewChat,
    messageCount: props.messages.length,
    loading: props.loading
  })

  // Show welcome/suggestions for admins as well (admin cards are used automatically)
  return (props.isNewChat && props.messages.length === 0) ||
         (props.messages.length === 0 && !props.loading)
})

const suggestionCards = [
  {
    icon: 'fas fa-user',
    text: 'Complete Profile',
    msg: 'How do I complete my profile?'
  },
  {
    icon: 'fas fa-file-alt',
    text: 'CV Writing Help',
    msg: 'Help me write a professional CV'
  },
  {
    icon: 'fas fa-briefcase',
    text: 'Find Jobs',
    msg: 'Show me available jobs'
  },
  {
    icon: 'fas fa-upload',
    text: 'Upload Documents',
    msg: 'What documents do I need to upload?'
  }
]

const adminSuggestionCards = [
  {
    icon: 'fas fa-money-bill-wave',
    text: 'Payment Reminders',
    msg: 'Check upcoming salary payment schedules'
  },
  {
    icon: 'fas fa-database',
    text: 'Database Query',
    msg: 'Search and filter worker/employer data'
  },
  {
    icon: 'fas fa-envelope',
    text: 'Gmail Support',
    msg: 'summarize recent emails'
  },
  {
    icon: 'fas fa-chart-bar',
    text: 'Platform Analytics',
    msg: 'Generate admin reports and insights'
  }
]

const activeSuggestions = computed(() => isAdminMode ? adminSuggestionCards : suggestionCards)

const handleSuggestionClick = (message) => {
  emit('suggestion-click', message)
}
</script>
