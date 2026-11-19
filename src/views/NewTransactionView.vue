<script setup lang="ts">
import { localDateKeyToIso, todayLocalDateKey } from '../lib/date'
import { isAuthorizationError } from '../lib/session'
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import {
  Calendar,
  X,
  ChevronDown,
  Upload,
  Plus,
  FileText
} from 'lucide-vue-next'
import {
  ledgers,
  categories,
  parentCategories,
  currencies,
  exchangeRates,
  baseCurrency,
  addTransaction
} from '../stores/data'

interface AttachmentSlot {
  id: number // Monotonic unique ID
  file: File | null
}

const MAX_SLOTS = 10
const MAX_FILE_BYTES = 10 * 1024 * 1024
const ALLOWED_ATTACHMENT_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
])
const ACCEPT_ATTACHMENT_ATTR = 'image/jpeg,image/png,image/webp,image/gif,application/pdf'

const router = useRouter()
const isSubmitting = ref(false)
const userSelectedCurrency = ref(false)
const userSelectedLedger = ref(false)

const form = ref({
  amount: '',
  currency: baseCurrency.value || 'CNY',
  date: todayLocalDateKey(),
  categoryId: '',
  subcategoryId: '',
  ledgerId: '',
  description: '',
  attachments: [] as File[], // Compatibility for submit
  type: 'expense' as 'expense' | 'income'
})

// Sync default currency with user's base_currency until user manually changes it
watch(baseCurrency, (newBase) => {
  if (!userSelectedCurrency.value && newBase) {
    form.value.currency = newBase
  }
}, { immediate: true })

// Slot System State (monotonic ID avoids same-millisecond collisions)
let nextSlotId = 1
const slots = ref<AttachmentSlot[]>([
  { id: nextSlotId++, file: null }
])

// Map slot.id -> HTMLInputElement (prevents index drift when removing slots)
const fileInputMap = new Map<number, HTMLInputElement>()
function setFileInputRef(slotId: number, el: unknown) {
  if (el instanceof HTMLInputElement) {
    fileInputMap.set(slotId, el)
  } else {
    fileInputMap.delete(slotId)
  }
}

// Helper for previews — cached blob URLs with immediate revocation on slot removal/replacement
const blobUrlCache = new Map<File, string>()
function getObjectUrl(file: File): string {
  let url = blobUrlCache.get(file)
  if (!url) {
    url = URL.createObjectURL(file)
    blobUrlCache.set(file, url)
  }
  return url
}

function revokeFileUrlIfUnused(file: File | null) {
  if (!file) return
  if (slots.value.some(s => s.file === file)) return
  const url = blobUrlCache.get(file)
  if (url) {
    URL.revokeObjectURL(url)
    blobUrlCache.delete(file)
  }
}

onBeforeUnmount(() => {
  blobUrlCache.forEach(url => URL.revokeObjectURL(url))
  blobUrlCache.clear()
  fileInputMap.clear()
})

function validateAttachment(file: File): string | null {
  if (file.size <= 0) return '附件不能为空文件'
  if (file.size > MAX_FILE_BYTES) return '附件不能超过 10 MB'
  if (!ALLOWED_ATTACHMENT_TYPES.has(file.type)) {
    return '仅支持 JPG、PNG、WebP、GIF 图片或 PDF 文件'
  }
  return null
}

function assignFileToSlot(slotId: number, file: File): boolean {
  const validationError = validateAttachment(file)
  if (validationError) {
    alert(validationError)
    return false
  }
  const slot = slots.value.find(s => s.id === slotId)
  if (!slot) return false
  const prevFile = slot.file
  slot.file = file
  revokeFileUrlIfUnused(prevFile)
  return true
}

// Slot Management
function addSlot() {
  if (slots.value.length < MAX_SLOTS) {
    slots.value.push({ id: nextSlotId++, file: null })
  }
}

function removeSlot(slotId: number) {
  const idx = slots.value.findIndex(s => s.id === slotId)
  if (idx === -1) return
  const oldFile = slots.value[idx]?.file ?? null
  if (slots.value.length > 1) {
    slots.value.splice(idx, 1)
    fileInputMap.delete(slotId)
  } else if (slots.value[0]) {
    slots.value[0].file = null
  }
  revokeFileUrlIfUnused(oldFile)
}

function triggerSlotInput(slotId: number) {
  fileInputMap.get(slotId)?.click()
}

function handleSlotFileChange(event: Event, slotId: number) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) {
    assignFileToSlot(slotId, file)
  }
  input.value = '' // Reset so selecting the same file again still fires change
}

function handleSlotDrop(event: DragEvent, slotId: number) {
  const file = event.dataTransfer?.files?.[0]
  if (file) {
    assignFileToSlot(slotId, file)
  }
}

function handleSlotPaste(event: ClipboardEvent, slotId: number) {
  const file = event.clipboardData?.files?.[0]
  if (file) {
    event.preventDefault()
    assignFileToSlot(slotId, file)
  }
}

// Active (unarchived) ledgers and default ledger selection (never pick archived ledger)
const activeLedgers = computed(() => ledgers.value.filter(l => !l.is_archived))
const defaultLedger = computed(() =>
  activeLedgers.value.find(l => l.is_default) || activeLedgers.value[0] || null
)

watch(activeLedgers, (list) => {
  const hasCurrent = Boolean(form.value.ledgerId)
  const currentStillActive = hasCurrent && list.some(l => l.id === form.value.ledgerId)
  if (currentStillActive) return

  if (hasCurrent && !currentStillActive) {
    // Current ledger was archived or deleted; fall back to default active ledger
    form.value.ledgerId = defaultLedger.value?.id || ''
    return
  }

  if (!userSelectedLedger.value && defaultLedger.value) {
    form.value.ledgerId = defaultLedger.value.id
  }
}, { immediate: true })

const subcategories = computed(() => {
  if (!form.value.categoryId) return []
  return categories.value.filter(c => c.parent_id === form.value.categoryId)
})

watch(() => form.value.categoryId, () => {
  form.value.subcategoryId = ''
})

async function handleSubmit() {
  if (isSubmitting.value) return
  const parsedAmount = Number(form.value.amount)
  if (!form.value.amount || !Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    alert('请填写大于 0 的有效金额')
    return
  }

  // Ensure selected ledger is not archived
  if (form.value.ledgerId && !activeLedgers.value.some(l => l.id === form.value.ledgerId)) {
    alert('所选账本已归档或不存在，请重新选择账本')
    form.value.ledgerId = defaultLedger.value?.id || ''
    return
  }

  isSubmitting.value = true
  try {
    // Collect files
    const finalFiles = slots.value
      .map(s => s.file)
      .filter((f): f is File => f !== null)

    const finalCategoryId = form.value.subcategoryId || form.value.categoryId || null

    await addTransaction({
      ledger_id: form.value.ledgerId || null,
      category_id: finalCategoryId,
      amount: parsedAmount,
      currency: form.value.currency,
      type: form.value.type,
      description: form.value.description,
      transaction_date: localDateKeyToIso(form.value.date || todayLocalDateKey()),
      files: finalFiles
    })

    router.push('/')
  } catch (e: unknown) {
    console.error(e)
    const msg = String((e as any)?.message || '').toLowerCase()
    if (
      isAuthorizationError(e) ||
      msg.includes('refresh token') ||
      msg.includes('not authenticated') ||
      msg.includes('invalid jwt') ||
      (e as any)?.__isAuthError
    ) {
      alert('登录已过期或授权已失效，请重新登录')
      router.push('/login')
    } else {
      alert('保存失败: ' + ((e as any)?.message || '未知错误'))
    }
  } finally {
    isSubmitting.value = false
  }
}
</script>

<template>
  <div class="max-w-2xl mx-auto space-y-6">
    <div>
      <h1 class="text-3xl font-bold text-gray-900 dark:text-white">新增账单</h1>
      <p class="text-gray-500 dark:text-slate-400 mt-1">记录一笔新的收入或支出</p>
    </div>

    <form @submit.prevent="handleSubmit" class="bg-white dark:bg-slate-800 rounded-2xl p-6 shadow-xs border border-gray-100 dark:border-slate-700 space-y-6">
      <!-- Type Toggle -->
      <div class="flex gap-4">
        <button type="button" @click="form.type = 'expense'" :class="['flex-1 py-3 rounded-xl font-medium transition-all', form.type === 'expense' ? 'bg-red-500 text-white shadow-md shadow-red-500/30' : 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-400']">支出</button>
        <button type="button" @click="form.type = 'income'" :class="['flex-1 py-3 rounded-xl font-medium transition-all', form.type === 'income' ? 'bg-green-500 text-white shadow-md shadow-green-500/30' : 'bg-gray-100 dark:bg-slate-700 text-gray-600 dark:text-slate-400']">收入</button>
      </div>

      <!-- Amount & Currency -->
      <div class="flex gap-4">
        <div class="flex-1">
          <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">金额 *</label>
          <div class="relative">
             <input v-model="form.amount" type="number" min="0.01" step="0.01" placeholder="0.00" class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-2xl font-bold text-gray-900 dark:text-white placeholder-gray-400 outline-hidden focus:ring-2 focus:ring-primary-500" />
          </div>
        </div>
        <div class="w-32">
          <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">币种</label>
          <div class="relative">
            <select v-model="form.currency" @change="userSelectedCurrency = true" class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-900 dark:text-white appearance-none cursor-pointer outline-hidden">
              <option v-for="c in currencies" :key="c.code" :value="c.code" :disabled="c.code !== baseCurrency && !exchangeRates.some(rate => rate.currency_code === c.code)">{{ c.code }}</option>
            </select>
            <ChevronDown :size="16" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
          </div>
        </div>
      </div>

      <!-- Category -->
      <div>
        <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">分类</label>
        <div class="relative">
          <select v-model="form.categoryId" class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-900 dark:text-white appearance-none cursor-pointer outline-hidden">
            <option value="">选择分类...</option>
            <option v-for="cat in parentCategories" :key="cat.id" :value="cat.id">{{ cat.icon }} {{ cat.name }}</option>
          </select>
          <ChevronDown :size="16" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>
      </div>

      <!-- Subcategory -->
      <div v-if="subcategories.length > 0">
        <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">子分类</label>
        <div class="relative">
          <select v-model="form.subcategoryId" class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-900 dark:text-white appearance-none cursor-pointer outline-hidden">
            <option value="">不选择子分类</option>
            <option v-for="sub in subcategories" :key="sub.id" :value="sub.id">{{ sub.icon }} {{ sub.name }}</option>
          </select>
          <ChevronDown :size="16" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>
      </div>

      <!-- Ledger -->
      <div>
        <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">账本</label>
        <div class="relative">
          <select v-model="form.ledgerId" @change="userSelectedLedger = true" class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-900 dark:text-white appearance-none cursor-pointer outline-hidden">
            <option value="">未指定账本（总账户）</option>
            <option v-for="ledger in activeLedgers" :key="ledger.id" :value="ledger.id">{{ ledger.icon || '📒' }} {{ ledger.name }}</option>
          </select>
          <ChevronDown :size="16" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>
        <p class="text-xs text-gray-400 mt-1">选择记入哪个账本</p>
      </div>

      <!-- Date -->
      <div>
        <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">日期</label>
        <div class="relative">
          <input v-model="form.date" type="date" class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-900 dark:text-white outline-hidden" />
           <Calendar :size="18" class="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        </div>
      </div>

      <!-- Description -->
      <div>
        <label class="block text-sm font-medium text-gray-700 dark:text-slate-300 mb-2">备注</label>
        <textarea v-model="form.description" rows="2" placeholder="添加备注..." class="w-full px-4 py-3 bg-gray-50 dark:bg-slate-700 border border-gray-200 dark:border-slate-600 rounded-xl text-gray-900 dark:text-white placeholder-gray-400 resize-none outline-hidden"></textarea>
      </div>

      <!-- SLOTS SYSTEM -->
      <div>
        <div class="flex items-center justify-between mb-2">
            <label class="block text-sm font-medium text-gray-700 dark:text-slate-300">附件 ({{ slots.length }}/{{ MAX_SLOTS }})</label>
            <span class="text-xs text-gray-400">点击卡槽或粘贴图片</span>
        </div>

        <div class="space-y-4">
          <!-- Slot Loop -->
          <div
             v-for="slot in slots"
             :key="slot.id"
             @paste="handleSlotPaste($event, slot.id)"
             @dragover.prevent
             @drop.prevent="handleSlotDrop($event, slot.id)"
             class="group relative transition-all rounded-xl focus:outline-hidden focus:ring-2 focus:ring-primary-500 focus:ring-offset-2"
             tabindex="0"
          >
             <!-- 1. FILLED STATE -->
             <div
               v-if="slot.file"
               class="aspect-[3/1] sm:aspect-[4/1] bg-gray-100 dark:bg-slate-700 rounded-xl overflow-hidden border border-gray-200 dark:border-slate-600 flex items-center p-3 gap-4"
             >
                <!-- Preview Thumbnail -->
                <div class="w-16 h-16 shrink-0 rounded-lg overflow-hidden bg-white dark:bg-slate-600 border border-gray-200 dark:border-slate-500 flex items-center justify-center">
                   <img
                      v-if="slot.file.type.startsWith('image/')"
                      :src="getObjectUrl(slot.file)"
                      class="w-full h-full object-cover"
                   />
                   <FileText v-else :size="24" class="text-red-500" />
                </div>

                <!-- Info -->
                <div class="flex-1 min-w-0">
                  <p class="text-sm font-medium text-gray-900 dark:text-white truncate">{{ slot.file.name }}</p>
                  <p class="text-xs text-gray-500 dark:text-slate-400">{{ (slot.file.size / 1024).toFixed(1) }} KB</p>
                </div>

                <!-- Delete Action -->
                <button
                  type="button"
                  @click="removeSlot(slot.id)"
                  class="p-2 bg-white dark:bg-slate-600 text-gray-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-slate-500 rounded-lg transition-all"
                >
                  <X :size="18" />
                </button>
             </div>

             <!-- 2. EMPTY STATE (The Big Box Logic) -->
             <div
               v-else
               class="relative rounded-xl border-2 border-dashed border-gray-300 dark:border-slate-600 bg-gray-50 dark:bg-slate-700/30 hover:border-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/10 transition-all py-8 flex flex-col items-center justify-center gap-2 cursor-text"
             >
                <!-- Clickable Upload Button (Stops propagation) -->
                <button
                  type="button"
                  @click.stop="triggerSlotInput(slot.id)"
                  class="p-4 bg-white dark:bg-slate-600 rounded-full shadow-xs text-gray-400 hover:text-primary-500 hover:shadow-sm hover:scale-110 transition-all cursor-pointer z-10"
                >
                  <Upload :size="24" />
                </button>
                <div class="text-center pointer-events-none">
                  <span class="block text-sm font-medium text-gray-500 dark:text-slate-400">点击按钮选择文件</span>
                  <span class="block text-xs text-gray-400 mt-1">支持 JPG/PNG/WebP/GIF/PDF，或 Ctrl+V 粘贴</span>
                </div>

                <!-- Delete Empty Slot (Only if > 1) -->
                <button
                  v-if="slots.length > 1"
                  type="button"
                  @click.stop="removeSlot(slot.id)"
                  class="absolute top-2 right-2 p-1.5 text-gray-300 hover:text-red-500 transition-colors z-20"
                >
                  <X :size="16" />
                </button>
             </div>

             <!-- Hidden Input mapped by slot.id -->
             <input
               :ref="(el) => setFileInputRef(slot.id, el)"
               type="file"
               :accept="ACCEPT_ATTACHMENT_ATTR"
               @change="handleSlotFileChange($event, slot.id)"
               class="hidden"
             />
          </div>

          <!-- Add Button -->
          <button 
             v-if="slots.length < MAX_SLOTS"
             type="button" 
             @click="addSlot"
             class="w-full py-3 border-2 border-dashed border-gray-200 dark:border-slate-700 rounded-xl text-gray-400 hover:text-primary-500 hover:border-primary-300 hover:bg-gray-50 dark:hover:bg-slate-800 transition-all flex items-center justify-center gap-2 font-medium"
          >
            <Plus :size="20" />
            <span>增加附件</span>
          </button>
        </div>
      </div>

      <!-- Submit -->
      <button type="submit" :disabled="isSubmitting" class="w-full py-4 bg-primary-500 hover:bg-primary-600 disabled:bg-gray-400 text-white font-medium rounded-xl transition-all shadow-md shadow-primary-500/30">
        {{ isSubmitting ? '保存中...' : '保存账单' }}
      </button>
    </form>
  </div>
</template>
