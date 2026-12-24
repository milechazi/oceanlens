import { onScopeDispose, shallowRef, watch } from 'vue'

/**
 * 单字段上传状态机：迟到响应只能在绑定值未变、任务未取消且组件仍存活时写回。
 *
 * @param {import('vue').Ref<string>} modelValue 上传完成时写入的绑定值
 * @param {(...args: any[]) => Promise<{ url?: string }>} uploadFile 实际执行上传的请求
 */
export function useUploadTask(modelValue, uploadFile) {
  const uploading = shallowRef(false)
  let uploadSeq = 0
  let uploadStartValue = ''

  function invalidate() {
    uploadSeq += 1
    uploading.value = false
  }

  // 手动改写、表单重置或换绑到另一条记录时，旧上传不能再写回当前字段。
  watch(
    modelValue,
    (value) => {
      if (uploading.value && value !== uploadStartValue) invalidate()
    },
    { flush: 'sync' }
  )

  onScopeDispose(() => {
    uploadSeq += 1
    uploading.value = false
  })

  async function run(...args) {
    const seq = ++uploadSeq
    uploadStartValue = modelValue.value
    uploading.value = true
    try {
      const res = await uploadFile(...args)
      if (seq !== uploadSeq) return { status: 'stale', res: null }
      if (!res?.url) return { status: 'invalid', res: null }

      uploadStartValue = res.url
      modelValue.value = res.url
      return { status: 'success', res }
    } finally {
      if (seq === uploadSeq) uploading.value = false
    }
  }

  return { uploading, run }
}
