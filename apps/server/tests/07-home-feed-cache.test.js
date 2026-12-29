const assert = require('node:assert/strict')
const { test } = require('node:test')
const { startServer, expectJson } = require('./02-security-8-redline.test')

test('D2 /api/species/home 返回弱 ETag 与安全头，If-None-Match 命中直返 304', async (t) => {
	const { request } = await startServer(t)

	const first = await request('GET', '/api/species/home')
	assert.equal(first.status, 200)
	const etag = first.headers.get('etag')
	assert.match(etag || '', /^W\/"home-[a-f0-9]{16}"$/)
	assert.match(first.headers.get('cache-control') || '', /max-age=30/)
	assert.ok(first.headers.get('x-request-id'))
	assert.equal(first.headers.get('x-content-type-options'), 'nosniff')
	const firstData = (await first.json()).data
	assert.ok(Array.isArray(firstData.biomes) && firstData.biomes.length >= 4)
	assert.ok(Array.isArray(firstData.articles) && firstData.articles.length > 0)

	const second = await request('GET', '/api/species/home', {
		headers: { 'If-None-Match': etag }
	})
	assert.equal(second.status, 304)
	assert.equal(second.headers.get('etag'), etag)
	assert.ok(second.headers.get('x-request-id'))
	assert.equal(second.headers.get('x-content-type-options'), 'nosniff')
	assert.equal(await second.text(), '')
})

test('D2 /api/species/feed 支持确定性 LRU 分页复用与 ETag/304 协商缓存', async (t) => {
	const { request } = await startServer(t)

	const p1 = await request('GET', '/api/species/feed?tab=all&page=1&pageSize=12&seed=qa-seed')
	assert.equal(p1.status, 200)
	const etag1 = p1.headers.get('etag')
	assert.match(etag1 || '', /^W\/"feed-[a-f0-9]{16}"$/)
	const data1 = (await p1.json()).data
	assert.equal(data1.list.length, 12)
	assert.equal(data1.page, 1)

	const p1NotModified = await request('GET', '/api/species/feed?tab=all&page=1&pageSize=12&seed=qa-seed', {
		headers: { 'If-None-Match': etag1 }
	})
	assert.equal(p1NotModified.status, 304)
	assert.equal(await p1NotModified.text(), '')

	const p2 = await request('GET', '/api/species/feed?tab=all&page=2&pageSize=12&seed=qa-seed')
	assert.equal(p2.status, 200)
	const etag2 = p2.headers.get('etag')
	assert.notEqual(etag2, etag1, '不同页码必须生成不同 ETag')
	const data2 = (await p2.json()).data
	assert.equal(data2.list.length, 12)
	const ids1 = new Set(data1.list.map((item) => item.feedId))
	assert.equal(data2.list.some((item) => ids1.has(item.feedId)), false, '同 seed 翻页不应重复首屏卡片')
})

test('D2 管理端更新专栏或物种后，首页与瀑布流 ETag 立即失效返回最新内容', async (t) => {
	const { request, adminLogin } = await startServer(t)
	const { token } = await adminLogin()

	const beforeHome = await request('GET', '/api/species/home')
	assert.equal(beforeHome.status, 200)
	const oldHomeEtag = beforeHome.headers.get('etag')
	const oldHomeData = (await beforeHome.json()).data
	const targetArticle = oldHomeData.articles[0]
	assert.ok(targetArticle && targetArticle.id)

	const beforeFeed = await request('GET', '/api/species/feed?tab=article&page=1&pageSize=12&seed=inv')
	const oldFeedEtag = beforeFeed.headers.get('etag')
	await beforeFeed.arrayBuffer()

	const newTitle = '海洋专栏缓存失效验证标题'
	await expectJson(await request('PUT', `/api/admin/articles/${targetArticle.id}`, {
		token,
		json: { title: newTitle }
	}), 200)

	const afterHome = await request('GET', '/api/species/home', {
		headers: { 'If-None-Match': oldHomeEtag }
	})
	assert.equal(afterHome.status, 200, '专栏修改后旧 ETag 必须立即失效而非返回 304')
	assert.notEqual(afterHome.headers.get('etag'), oldHomeEtag)
	const afterHomeData = (await afterHome.json()).data
	assert.equal(afterHomeData.articles[0].title, newTitle)

	const afterFeed = await request('GET', '/api/species/feed?tab=article&page=1&pageSize=12&seed=inv', {
		headers: { 'If-None-Match': oldFeedEtag }
	})
	assert.equal(afterFeed.status, 200)
	assert.notEqual(afterFeed.headers.get('etag'), oldFeedEtag)
})
