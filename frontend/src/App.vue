<template>
  <div class="app-container">
    <!-- Sidebar Overlay for Mobile -->
    <div 
      v-if="isMobile && sidebarVisible" 
      class="sidebar-overlay" 
      @click="toggleSidebar"
    ></div>

    <!-- Sidebar - conditionally rendered -->
    <Sidebar 
      :class="{ 'open': sidebarVisible && isMobile, 'desktop-visible': sidebarVisible && !isMobile }"
      :history="history"
      :currentSessionId="currentSession"
      @new-chat="startNewChat" 
      @toggle="toggleSidebar"
      @load-history="enhancedLoadChatHistory"
      @delete-history="deleteHistoryItem"
      @clear-history="clearAllHistory"
    />

    <!-- Main Chat Area -->
    <div class="main-chat">
      <!-- Chat Header -->
      <div class="chat-header">
        <div class="header-left">
          <!-- Always show toggle button on mobile, conditionally on desktop -->
          <button 
            v-if="isMobile || !sidebarVisible"
            class="sidebar-toggle-btn" 
            @click="toggleSidebar"
          >
            <i class="fas fa-bars"></i>
          </button>
          
          <div class="agent-info">
            <h3>Kozi AI Agent</h3>
            <div class="status-indicator">
              <span class="status-dot online"></span>
              <span>Online</span>
              <!-- Show current chat title if available -->
              <span 
                v-if="currentChatTitle && currentChatTitle !== 'New Chat'" 
                class="current-chat-title"
              >
                • {{ currentChatTitle }}
              </span>
            </div>
          </div>
        </div>
        
        <!-- Theme toggle button -->
        <button class="theme-toggle" @click="enhancedToggleTheme">
          <i :class="isDarkMode ? 'fas fa-sun' : 'fas fa-moon'"></i>
        </button>
      </div>

      <!-- Chat Messages Area -->
       <ChatArea 
        :messages="messages" 
        :loading="loading"
        :isNewChat="isNewChat"
        @suggestion-click="sendSuggestion" 
      />
      
      <!-- Chat Input -->
      <ChatInput 
        :disabled="loading" 
        @send="sendMessage" 
      />
    </div>
  </div>
</template>

<script setup>
import { ref, watch, onMounted, onUnmounted } from 'vue'
import Sidebar from './components/Sidebar.vue'
import ChatArea from './components/ChatArea.vue'
import ChatInput from './components/ChatInput.vue'
import { useKoziChat } from './composables/useKoziChat'

// Local component state for sidebar visibility
const sidebarVisible = ref(true)

// Track if we're on mobile
const isMobile = ref(false)

// Track dark mode state
const isDarkMode = ref(false)

// Track if we're in a new chat
const isNewChat = ref(true)

// Check screen size
const checkScreenSize = () => {
  isMobile.value = window.innerWidth <= 768
  // Auto-hide sidebar on mobile by default
  if (isMobile.value) {
    sidebarVisible.value = false
  } else {
    // Show sidebar by default on desktop
    sidebarVisible.value = true
  }
}

// Use our chat composable
const {
  // State
  messages,
  history,
  loading,
  currentChatTitle,
  currentSession,
  
  // Actions
  startNewChat: originalStartNewChat,
  sendMessage: originalSendMessage,
  sendSuggestion: originalSendSuggestion,
  toggleTheme,
  loadChatHistory,
  deleteHistoryItem,
  clearAllHistory,
  addChatToHistory // NEW: Import the new function
} = useKoziChat()

// Enhanced startNewChat that sets isNewChat to true
const startNewChat = () => {
  isNewChat.value = true
  originalStartNewChat()
  // Auto-close sidebar on mobile after starting new chat
  if (isMobile.value) {
    sidebarVisible.value = false
  }
}

// Enhanced sendMessage that sets isNewChat to false when sending first message
const sendMessage = (message) => {
  if (isNewChat.value) {
    isNewChat.value = false
  }
  originalSendMessage(message)
}

// Enhanced sendSuggestion that sets isNewChat to false
const sendSuggestion = (suggestion) => {
  if (isNewChat.value) {
    isNewChat.value = false
  }
  originalSendSuggestion(suggestion)
}

// Enhanced loadChatHistory that sets isNewChat to false
const enhancedLoadChatHistory = (historyItem) => {
  console.log('📂 Loading chat history:', historyItem)
  isNewChat.value = false // Set to false BEFORE loading
  loadChatHistory(historyItem)
  // Auto-close sidebar on mobile after loading chat
  if (isMobile.value) {
    sidebarVisible.value = false
  }
}

// Enhanced toggleTheme function that updates local state
const enhancedToggleTheme = () => {
  toggleTheme()
  setTimeout(() => {
    isDarkMode.value = document.body.classList.contains('dark')
  }, 0)
}

// Sidebar toggle functionality
const toggleSidebar = () => {
  sidebarVisible.value = !sidebarVisible.value
}

// Check initial theme and screen size on component mount
onMounted(() => {
  isDarkMode.value = document.body.classList.contains('dark')
  checkScreenSize()
  
  // Add resize listener
  window.addEventListener('resize', checkScreenSize)
  
  const observer = new MutationObserver((mutations) => {
    mutations.forEach((mutation) => {
      if (mutation.attributeName === 'class') {
        isDarkMode.value = document.body.classList.contains('dark')
      }
    })
  })
  
  observer.observe(document.body, { attributes: true })
})

// Cleanup resize listener
onUnmounted(() => {
  window.removeEventListener('resize', checkScreenSize)
})

// Watch messages to ensure isNewChat is false when messages exist
watch(
  () => messages.value,
  (newMessages) => {
    if (newMessages && newMessages.length > 0) {
      isNewChat.value = false
    }
  },
  { immediate: true, deep: true }
)
</script>

<style>
@import './assets/dashboard.css';
@import '@fortawesome/fontawesome-free/css/all.css';
</style>