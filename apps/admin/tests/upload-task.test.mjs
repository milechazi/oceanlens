import assert from 'node:assert/strict'
import test from 'node:test'
import { effectScope, ref } from 'vue'
import { useUploadTask } from '../src/composables/useUploadTask.js'

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup(initialValue, uploadFile) {
  const modelValue = ref(initialValue)
  const scope = effectScope()
  const task = scope.run(() => useUploadTask(modelValue, uploadFile))
  return { modelValue, scope, task }
}

test('正常上传只写入一次并复位 loading', async () => {
  const upload = deferred()
  const receivedArgs = []
  const { modelValue, scope, task } = setup('/media/old.jpg', (...args) => {
    receivedArgs.push(...args)
    return upload.promise
  })
  const pending = task.run('chosen-file')
  assert.equal(task.uploading.value, true)
  assert.deepEqual(receivedArgs, ['chosen-file'])
  upload.resolve({ url: '/uploads/new.jpg' })
  assert.deepEqual(await pending, { status: 'success', res: { url: '/uploads/new.jpg' } })
  assert.equal(modelValue.value, '/uploads/new.jpg')
  assert.equal(task.uploading.value, false)
  scope.stop()
})

test('上传期间绑定值被改写后，迟到的成功响应不会回写', async () => {
  const upload = deferred()
  const { modelValue, scope, task } = setup('/media/a.jpg', () => upload.promise)
  const pending = task.run()
  modelValue.value = '/media/b.jpg'
  assert.equal(task.uploading.value, false)
  upload.resolve({ url: '/uploads/a-late.jpg' })
  assert.equal((await pending).status, 'stale')
  assert.equal(modelValue.value, '/media/b.jpg')
  assert.equal(task.uploading.value, false)
  scope.stop()
})

test('上传期间清空输入框后，旧响应不会把图片写回来', async () => {
  const upload = deferred()
  const { modelValue, scope, task } = setup('/media/a.jpg', () => upload.promise)
  const pending = task.run()
  modelValue.value = ''
  upload.resolve({ url: '/uploads/a-late.jpg' })
  assert.equal((await pending).status, 'stale')
  assert.equal(modelValue.value, '')
  scope.stop()
})

test('组件卸载后，迟到的成功响应既不改值也不改 loading 状态', async () => {
  const upload = deferred()
  const { modelValue, scope, task } = setup('/media/a.jpg', () => upload.promise)
  const pending = task.run()
  scope.stop()
  assert.equal(task.uploading.value, false)
  upload.resolve({ url: '/uploads/a-late.jpg' })
  assert.equal((await pending).status, 'stale')
  assert.equal(modelValue.value, '/media/a.jpg')
  assert.equal(task.uploading.value, false)
})

test('旧上传与换绑后的新上传交错返回，旧 finally 不会提前结束新上传', async () => {
  const first = deferred()
  const second = deferred()
  let calls = 0
  const { modelValue, scope, task } = setup('/media/a.jpg', () => (++calls === 1 ? first.promise : second.promise))

  const firstPending = task.run()
  modelValue.value = '/media/b.jpg'
  const secondPending = task.run()
  assert.equal(task.uploading.value, true)

  first.resolve({ url: '/uploads/a-late.jpg' })
  assert.equal((await firstPending).status, 'stale')
  assert.equal(modelValue.value, '/media/b.jpg')
  assert.equal(task.uploading.value, true)

  second.resolve({ url: '/uploads/b-new.jpg' })
  assert.equal((await secondPending).status, 'success')
  assert.equal(modelValue.value, '/uploads/b-new.jpg')
  assert.equal(task.uploading.value, false)
  scope.stop()
})

test('缺少 url 的响应不会覆盖原值，且会复位 loading', async () => {
  const upload = deferred()
  const { modelValue, scope, task } = setup('/media/a.jpg', () => upload.promise)
  const pending = task.run()
  upload.resolve({})
  assert.equal((await pending).status, 'invalid')
  assert.equal(modelValue.value, '/media/a.jpg')
  assert.equal(task.uploading.value, false)
  scope.stop()
})
