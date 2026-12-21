const assert = require('node:assert/strict')
const { readdirSync } = require('node:fs')
const { test } = require('node:test')
const { startServer, expectJson } = require('./02-security-8-redline.test')

const spotFixture = { name: '观察样点', category: '潮间带滩涂', district: '泉州惠安', lat: 24.95, lng: 118.67 }
const png = Buffer.from(
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
	'base64'
)

async function expectError(response, status) {
	const body = await response.json()
	assert.equal(response.status, status, body.message)
	assert.equal(body.code, status)
	assert.ok(body.message)
	return body
}

function uploadForm(filename, data) {
	const form = new FormData()
	form.append('file', new Blob([data]), filename)
	return form
}

function uploadedFiles(directory) {
	try {
		return readdirSync(directory, { recursive: true, withFileTypes: true })
			.filter((entry) => entry.isFile()).map((entry) => entry.name)
	} catch (error) {
		if (error.code === 'ENOENT') return []
		throw error
	}
}

test('观察点创建、查询、编辑、上下架和删除，重名或存在讲解词返回 409', async (t) => {
	const { request, adminLogin, db } = await startServer(t)
	const { token } = await adminLogin()
	const base = '/api/admin/spots'
	const created = await expectJson(await request('POST', base, { token, json: spotFixture }), 200)
	assert.ok(Number.isInteger(created.id) && created.id > 0)
	assert.equal(created.name, spotFixture.name)
	const route = base + '/' + created.id
	const publicRoute = '/api/spots/' + created.id
	const duplicate = await expectError(await request('POST', base, { token, json: spotFixture }), 409)
	assert.ok(duplicate.message.includes('名称') || duplicate.message.includes('重'))
	const list = await expectJson(await request('GET', base, { token }), 200)
	assert.deepEqual(list.list.map((item) => item.id), [created.id])

	const name = '更新后的观察样点'
	await expectJson(await request('PUT', route, { token, json: { name } }), 200)
	assert.equal((await expectJson(await request('GET', publicRoute), 200)).name, name)
	await expectJson(await request('PATCH', route + '/status', { token, json: { status: 0 } }), 200)
	await expectError(await request('GET', publicRoute), 404)
	await expectJson(await request('PATCH', route + '/status', { token, json: { status: 1 } }), 200)

	const guide = await expectJson(await request('POST', '/api/admin/guides', {
		token, json: { spotId: created.id, title: '潮间带观察', content: '记录岩礁生物', source: '课程示例' }
	}), 200)
	const conflict = await expectError(await request('DELETE', route, { token }), 409)
	assert.deepEqual(conflict.data, { guides: 1, favorites: 0, checkins: 0, chats: 0 })
	assert.equal(db.prepare('SELECT spot_id FROM spot_guides WHERE id = ?').get(guide.id).spot_id, created.id)
	assert.equal(db.prepare('SELECT name FROM coastal_spots WHERE id = ?').get(created.id).name, name)

	await expectJson(await request('DELETE', '/api/admin/guides/' + guide.id, { token }), 200)
	await expectJson(await request('DELETE', route, { token }), 200)
	await expectError(await request('GET', publicRoute), 404)
	assert.equal(db.prepare('SELECT id FROM coastal_spots WHERE id = ?').get(created.id), undefined)
})

test('非法分页参数产生字段级 400，空列表返回分页契约', async (t) => {
	const { request } = await startServer(t)
	const invalid = await expectError(await request('GET', '/api/spots?page=abc'), 400)
	assert.ok(invalid.errors.some((error) => error.field === 'page'))
	const empty = await expectJson(await request('GET', '/api/spots?page=1&pageSize=10'), 200)
	assert.deepEqual(empty, { list: [], page: 1, pageSize: 10, total: 0, hasMore: false })
})

test('S5 上传拒绝四种非法输入，合格 PNG 使用 UUID 文件名且可读', async (t) => {
	const { request, adminLogin, uploadDirectory } = await startServer(t, { uploadMaxMb: 1 })
	const { token } = await adminLogin()
	const route = '/api/admin/upload'
	const invalidFiles = [
		['empty.png', Buffer.alloc(0), 400],
		['unsupported.txt', png, 415],
		['oversized.png', Buffer.concat([png, Buffer.alloc(1024 * 1024)]), 413],
		['mismatch.jpg', Buffer.from('普通文本文件'), 415]
	]
	for (const [name, data, status] of invalidFiles) {
		await expectError(await request('POST', route, { token, form: uploadForm(name, data) }), status)
		assert.deepEqual(uploadedFiles(uploadDirectory), [], name + ' 不应留下任何文件')
	}

	const saved = await expectJson(await request('POST', route, {
		token, form: uploadForm('pixel.png', png)
	}), 200)
	const uploadPath = /^\/uploads\/\d{6}\/([0-9a-f-]+)\.png$/.exec(saved.url)
	assert.ok(uploadPath, saved.url)
	const uuid = uploadPath[1]
	assert.match(uuid, /^(?:[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/)
	assert.match(uuid.replaceAll('-', ''), /^[0-9a-f]{12}4[0-9a-f]{3}[89ab][0-9a-f]{15}$/)
	assert.equal(saved.filename, saved.url.split('/').at(-1))
	assert.equal(saved.size, png.length)
	assert.deepEqual(uploadedFiles(uploadDirectory), [saved.filename])
	const image = await request('GET', saved.url)
	assert.equal(image.status, 200)
	assert.equal(image.headers.get('content-type'), 'image/png')
	assert.deepEqual(Buffer.from(await image.arrayBuffer()), png)
})

test('S5 识图入口先拒绝非图片的 base64 内容', async (t) => {
	const { request, userLogin } = await startServer(t)
	const { token } = await userLogin()
	const vision = t.mock.method(require('../clients/baidu'), 'identifyWithMeta', async () => {
		throw new Error('非图片输入不应进入上游识图')
	})
	await expectError(await request('POST', '/api/ai/identify', {
		token, json: { image: Buffer.from('普通文本文件').toString('base64') }
	}), 415)
	assert.equal(vision.mock.callCount(), 0)
})

test('观察点详情返回关联物种摘要，不因 speciesKb 未导入抛 500', async (t) => {
	const { request, adminLogin } = await startServer(t)
	const { token } = await adminLogin()
	const created = await expectJson(await request('POST', '/api/admin/spots', {
		token,
		json: { ...spotFixture, name: '关联物种回归样点', relatedSpeciesIds: [1, 2] }
	}), 200)
	const detail = await expectJson(await request('GET', '/api/spots/' + created.id), 200)
	assert.equal(detail.id, created.id)
	assert.ok(Array.isArray(detail.relatedSpecies), '应返回 relatedSpecies 数组')
	assert.ok(detail.relatedSpecies.length >= 1, '应解析出至少 1 条上架关联物种摘要')
	assert.ok(detail.relatedSpecies[0].name, '关联物种摘要应包含物种名称')
})

test('科普专栏 slug 留空自动生成且更新清空不写入空唯一值', async (t) => {
	const { request, adminLogin } = await startServer(t)
	const { token } = await adminLogin()
	const base = '/api/admin/articles'
	const first = await expectJson(await request('POST', base, {
		token, json: { title: 'Slug 回归专栏一', slug: '' }
	}), 200)
	const second = await expectJson(await request('POST', base, {
		token, json: { title: 'Slug 回归专栏二', slug: '   ' }
	}), 200)
	assert.match(first.slug, /^article-\d+-\d+(?:-\d+)?$/)
	assert.match(second.slug, /^article-\d+-\d+(?:-\d+)?$/)
	assert.notEqual(first.slug, second.slug)

	const clearedFirst = await expectJson(await request('PUT', `${base}/${first.id}`, {
		token, json: { slug: '' }
	}), 200)
	const clearedSecond = await expectJson(await request('PUT', `${base}/${second.id}`, {
		token, json: { slug: '   ' }
	}), 200)
	assert.ok(clearedFirst.slug && clearedFirst.slug.trim() !== '')
	assert.ok(clearedSecond.slug && clearedSecond.slug.trim() !== '')
	assert.notEqual(clearedFirst.slug, clearedSecond.slug)

	const list = await expectJson(await request('GET', `${base}?page=1&pageSize=100`, { token }), 200)
	const saved = list.list.filter((item) => item.id === first.id || item.id === second.id)
	assert.equal(saved.length, 2)
	assert.ok(saved.every((item) => item.slug && item.slug.trim() !== ''))

	const duplicate = await expectError(await request('PUT', `${base}/${first.id}`, {
		token, json: { slug: clearedSecond.slug }
	}), 409)
	assert.ok(duplicate.message.includes('slug'))
	await expectError(await request('PUT', `${base}/${first.id}`, {
		token, json: { slug: '非法 slug!' }
	}), 400)
})
