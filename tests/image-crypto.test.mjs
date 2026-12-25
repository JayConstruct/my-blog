// Node.js 22.18+ · node --test tests/image-crypto.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveObjectURL } from 'node:buffer'
import { importImage, resultName } from '../src/app/image-crypto/image-io.ts'
import { GilbertAlgo } from '../src/lib/crypto/gilbert.ts'
import { BlockShuffleAlgo } from '../src/lib/crypto/block-shuffle.ts'

test('PNG 文件头优先于文件名和 MIME，解码失败后仍能导入下一张', async t => {
	const original = globalThis.Image
	t.after(() => {
		globalThis.Image = original
	})
	const urls = []
	globalThis.Image = class {
		naturalWidth = 1
		naturalHeight = 1
		set src(url) {
			urls.push(url)
			if (resolveObjectURL(url).type === 'image/png') this.onload()
			else this.onerror()
		}
	}

	const header = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)
	await assert.rejects(importImage(new File([], 'empty.png')), /文件为空/)
	await assert.rejects(importImage(new File(['not an image'], 'bad.png')), /无法解码/)
	for (const type of ['', 'application/octet-stream', 'image/jpeg']) {
		const { source } = await importImage(new File([header], 'photo', { type }))
		assert.equal(source.type, 'image/png')
		assert.equal(resultName('photo.PNG', 'gilbert', source), 'photo_pixel.png')
		assert.equal(resultName('photo.PNG', 'block', source, 0), 'photo_block_0.png')
	}
	assert.equal(resultName('a.b.jpeg', 'gilbert', new Blob([], { type: 'image/jpeg' }), 1), 'a.b_pixel_1.jpg')
	for (const url of urls) assert.equal(resolveObjectURL(url), undefined)
})

test('透明度和边缘像素可以还原，包括宽高不能整除宫格等级的图片', t => {
	const original = globalThis.ImageData
	t.after(() => {
		globalThis.ImageData = original
	})
	globalThis.ImageData = class {
		constructor(width, height) {
			this.width = width
			this.height = height
			this.data = new Uint8ClampedArray(width * height * 4)
		}
	}

	const width = 17
	const height = 13
	const canvas = new ImageData(width, height)
	for (let i = 0; i < canvas.data.length; i++) canvas.data[i] = (i * 37) % 256
	const before = canvas.data.slice()
	const encrypted = GilbertAlgo.process(canvas, 'encrypt')
	assert.notDeepEqual(encrypted.data, before)
	assert.deepEqual(GilbertAlgo.process(encrypted, 'decrypt').data, before)

	const ctx = {
		getImageData(x, y, w, h) {
			const block = new ImageData(w, h)
			for (let row = 0; row < h; row++) {
				const offset = ((y + row) * width + x) * 4
				block.data.set(canvas.data.subarray(offset, offset + w * 4), row * w * 4)
			}
			return block
		},
		putImageData({ data, width: w, height: h }, x, y) {
			for (let row = 0; row < h; row++) {
				canvas.data.set(data.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * width + x) * 4)
			}
		}
	}
	BlockShuffleAlgo.process(ctx, width, height, 5, 'demo', 'encrypt')
	assert.notDeepEqual(canvas.data, before)
	BlockShuffleAlgo.process(ctx, width, height, 5, 'demo', 'decrypt')
	assert.deepEqual(canvas.data, before)
})
