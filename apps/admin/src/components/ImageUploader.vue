<script setup>
import { computed, useTemplateRef } from 'vue'
import { ElMessage } from '@/utils/element-plus'
import { Delete, Picture, Upload } from '@element-plus/icons-vue'
import { uploadImage } from '../api'
import { useUploadTask } from '../composables/useUploadTask'
import { resolveMediaUrl } from '../utils/format'

const props = defineProps({
  placeholder: {
    type: String,
    default: '支持上传图片，或填写 /uploads/...、/media/... 路径'
  }
})

const modelValue = defineModel({ type: String, default: '' })
const fileInputRef = useTemplateRef('fileInput')
const { uploading, run: runUpload } = useUploadTask(modelValue, (file) => uploadImage(file))

const ALLOWED_EXT_RE = /\.(jpe?g|png|webp)$/i
const MAX_BYTES = 5 * 1024 * 1024

const previewUrl = computed(() => resolveMediaUrl(modelValue.value))

function triggerSelect() {
  if (uploading.value) return
  fileInputRef.value?.click()
}

function clearImage() {
  modelValue.value = ''
}

async function handleFileChange(event) {
  const input = event.target
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  if (!ALLOWED_EXT_RE.test(file.name)) {
    ElMessage.error('仅支持 .jpg / .jpeg / .png / .webp 格式图片')
    return
  }
  if (file.size <= 0) {
    ElMessage.error('不能上传空文件')
    return
  }
  if (file.size > MAX_BYTES) {
    ElMessage.error('图片大小不能超过 5 MB')
    return
  }

  try {
    const result = await runUpload(file)
    if (result.status === 'success') ElMessage.success('图片上传成功')
    else if (result.status === 'invalid') ElMessage.error('上传响应缺少文件地址')
  } catch {
    // 400 / 413 / 415 具体错误信息已由 request.js 统一弹出
  }
}
</script>

<template>
  <div class="uploader-box">
    <div class="uploader-controls">
      <el-input
        v-model.trim="modelValue"
        :placeholder="props.placeholder"
        clearable
      />
      <input
        ref="fileInput"
        class="uploader-file-input"
        type="file"
        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
        @change="handleFileChange"
      />
      <el-button type="primary" :icon="Upload" :loading="uploading" @click="triggerSelect">
        {{ uploading ? '上传中' : '上传图片' }}
      </el-button>
      <el-button v-if="modelValue" :icon="Delete" @click="clearImage">清空</el-button>
    </div>

    <div v-if="previewUrl" class="uploader-preview">
      <el-image
        class="uploader-thumb"
        :src="previewUrl"
        :preview-src-list="[previewUrl]"
        fit="cover"
        preview-teleported
      >
        <template #error>
          <div class="uploader-thumb-fallback">
            <el-icon><Picture /></el-icon>
            <span>预览加载失败</span>
          </div>
        </template>
      </el-image>
      <span class="uploader-path mono-text">{{ modelValue }}</span>
    </div>
    <p class="uploader-hint">
      后端执行四道安检门校验：非空文件 → 扩展名白名单 → ≤5MB 限流 → 文件头魔数校验与 UUID 重命名。
    </p>
  </div>
</template>

<style scoped>
.uploader-box {
  width: 100%;
}

.uploader-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.uploader-file-input {
  display: none;
}

.uploader-preview {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
  padding: 8px 10px;
  background: #f8fbfe;
  border: 1px solid var(--ocean-border-soft);
  border-radius: 8px;
}

.uploader-thumb {
  flex: 0 0 84px;
  width: 84px;
  height: 56px;
  border-radius: 6px;
  overflow: hidden;
  background: #e2e8f0;
}

.uploader-thumb-fallback {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 100%;
  color: var(--ocean-muted);
  font-size: 11px;
}

.uploader-path {
  flex: 1;
  min-width: 0;
  color: var(--ocean-secondary);
  font-size: 12px;
  word-break: break-all;
}

.uploader-hint {
  margin-top: 6px;
  color: var(--ocean-muted);
  font-size: 12px;
  line-height: 1.4;
}
</style>
