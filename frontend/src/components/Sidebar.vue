<template>
  <div class="sidebar">
    <!-- Sidebar Header -->
    <div class="sidebar-header">
      <h2>Chats</h2>
      <button class="menu-toggle" @click="handleToggle">
        <i class="fas fa-times"></i>
      </button>
    </div>

    <!-- New Chat Button -->
    <button class="new-chat-btn" @click="handleNewChat">
      <i class="fas fa-plus"></i>
      New Chat
    </button>

    <!-- Chat History Section -->
    <div class="chat-history">
      <div class="history-controls">
        <div class="history-header">HISTORY</div>
        
        <!-- Clear All History Button -->
        <button 
          v-if="history.length > 0"
          :class="['clear-history-btn', { 'confirm': showClearConfirm }]"
          @click="handleClearAll"
          :title="showClearConfirm ? 'Click again to confirm' : 'Clear all history'"
        >
          <i v-if="showClearConfirm" class="fas fa-exclamation-triangle"></i>
          <span v-if="showClearConfirm">Confirm?</span>
          <i v-else class="fas fa-trash-alt"></i>
        </button>
      </div>
      
      <!-- History Content -->
      <div class="history-content">
        <!-- Empty State -->
        <div v-if="history.length === 0" class="empty-history">
          <p>No chat history yet</p>
          <p class="subtext">Start a new conversation</p>
        </div>
        
        <!-- History Items - STATIC SORTING BY CREATION TIME -->
        <div 
          v-else
          v-for="(item, index) in sortedHistory"
          :key="item.sessionId || index" 
          class="history-item"
          :class="{ 'active': isActive(item.sessionId) }"
          @click="handleHistoryClick(item)"
        >
          <div class="history-item-content">
            <div class="history-title">{{ item.title || 'New Chat' }}</div>
            <div class="history-time">{{ formatTime(item.createdAt || item.timestamp) }}</div>
          </div>
          
          <!-- Delete Individual Chat Button -->
          <button 
            class="delete-chat-btn"
            @click.stop="handleDeleteClick(item.sessionId)"
            title="Delete this chat"
          >
            <i class="fas fa-trash"></i>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed } from 'vue'

// Define props
const props = defineProps({
  history: {
    type: Array,
    default: () => []
  },
  currentSessionId: {
    type: String,
    default: null
  }
})

// Define events this component can emit
const emit = defineEmits([
  'new-chat',
  'toggle', 
  'load-history',
  'delete-history',
  'clear-history'
])

// Local state for clear confirmation
const showClearConfirm = ref(false)

// Check if item is active
const isActive = (sessionId) => {
  return sessionId === props.currentSessionId
}

// FIXED: Static sorting by creation time only - no reordering on click
const sortedHistory = computed(() => {
  if (!props.history || props.history.length === 0) {
    return []
  }
  
  console.log('🔍 Raw history for static sorting:', props.history.map(h => ({
    title: h.title,
    sessionId: h.sessionId,
    createdAt: h.createdAt,
    timestamp: h.timestamp
  })))
  
  // Create a copy to avoid mutating the original prop
  const historyCopy = [...props.history]
  
  // STATIC SORTING: Only by creation time, never changes
  const sorted = historyCopy.sort((a, b) => {
    // Get creation timestamp with fallbacks
    const getCreationTimestamp = (item) => {
      // Use createdAt first (static creation time)
      if (item.createdAt) {
        const created = new Date(item.createdAt).getTime()
        if (!isNaN(created)) return created
      }
      // Fallback to timestamp if createdAt is not available
      if (item.timestamp && !isNaN(item.timestamp)) return item.timestamp
      // Final fallback
      return 0
    }
    
    const timeA = getCreationTimestamp(a)
    const timeB = getCreationTimestamp(b)
    
    // Descending order (newest chats first) - but positions remain static
    return timeB - timeA
  })
  
  console.log('✅ STATIC Sorted history (creation time only):', sorted.map(h => ({
    title: h.title,
    sessionId: h.sessionId,
    createdAt: h.createdAt ? new Date(h.createdAt).toISOString() : 'none',
    staticPosition: true
  })))
  
  return sorted
})

// Format timestamp for display (shows when chat was created, not last accessed)
const formatTime = (timestamp) => {
  if (!timestamp || isNaN(timestamp)) return 'Unknown time'
  
  try {
    const date = new Date(timestamp)
    if (isNaN(date.getTime())) {
      return 'Invalid date'
    }
    
    const now = new Date()
    const diffMs = now - date
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMs / 3600000)
    const diffDays = Math.floor(diffMs / 86400000)
    
    // Less than 1 minute
    if (diffMins < 1) {
      return 'Just now'
    }
    // Less than 1 hour
    else if (diffMins < 60) {
      return `${diffMins}m ago`
    }
    // Less than 24 hours
    else if (diffHours < 24) {
      return `${diffHours}h ago`
    }
    // Less than 7 days
    else if (diffDays < 7) {
      return `${diffDays}d ago`
    }
    // More than 7 days - show date
    else {
      return date.toLocaleDateString('en-US', { 
        month: 'short', 
        day: 'numeric',
        year: diffDays > 365 ? 'numeric' : undefined
      })
    }
  } catch (error) {
    console.error('Error formatting time:', error, timestamp)
    return 'Time error'
  }
}

// Event handlers
const handleNewChat = () => {
  emit('new-chat')
}

const handleToggle = () => {
  emit('toggle')
}

const handleHistoryClick = (historyItem) => {
  console.log('Loading history item (NO REORDERING):', historyItem)
  emit('load-history', historyItem)
}

const handleDeleteClick = (sessionId) => {
  emit('delete-history', sessionId)
}

const handleClearAll = () => {
  if (showClearConfirm.value) {
    emit('clear-history')
    showClearConfirm.value = false
  } else {
    showClearConfirm.value = true
    setTimeout(() => {
      showClearConfirm.value = false
    }, 3000)
  }
}
</script>

<style scoped>
.history-item {
  position: relative;
  transition: background-color 0.2s;
}

.history-item-content {
  flex: 1;
  min-width: 0;
}

.history-title {
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-time {
  font-size: 0.75rem;
  opacity: 0.6;
  margin-top: 2px;
}
</style>