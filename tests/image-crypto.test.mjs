// Node.js 22.18+ · node --test tests/image-crypto.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveObjectURL } from 'node:buffer'
import { importImage, resultName } from '../src/app/image-crypto/image-io.ts'
import { reduceArtifacts } from '../src/app/image-crypto/reduce-artifacts.ts'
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

function installImageData(t) {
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
}

test('经典小番茄默认模式与手算的 4×3 像素序列兼容', t => {
	installImageData(t)
	// 依照公开网页版的遍历方向和取整规则，12 个位置沿曲线循环移动 7 位。
	// https://github.com/iris10086/pic-scramble/blob/f85ba3d88860c9a63dd6017c4af6d35914d6e253/index.html#L107-L228
	const original = new ImageData(4, 3)
	const scrambled = new ImageData(4, 3)
	const order = [9, 10, 4, 8, 7, 11, 5, 1, 6, 2, 3, 0]
	for (let i = 0; i < order.length; i++) {
		original.data.set([i, 2 * i, 3 * i, 255], 4 * i)
		const value = order[i]
		scrambled.data.set([value, 2 * value, 3 * value, 255], 4 * i)
	}
	assert.deepEqual(GilbertAlgo.process(scrambled, 'decrypt').data, original.data)
	assert.deepEqual(GilbertAlgo.process(original, 'encrypt').data, scrambled.data)
})

test('降噪减弱平坦区域的色差，同时保留明显边界和半透明像素', t => {
	installImageData(t)
	const pixels = new ImageData(6, 1)
	const colors = [32, 45, 32, 235, 235, 0]
	for (const [i, v] of colors.entries()) pixels.data.set([v, v, v, i === 5 ? 128 : 255], 4 * i)
	const before = pixels.data.slice()
	reduceArtifacts(pixels)
	assert.ok(pixels.data[4] < 45 && pixels.data[4] > 32)
	assert.ok(pixels.data[8] < 40)
	assert.deepEqual(pixels.data.slice(12), before.slice(12))
})

test('透明度和边缘像素可以还原，包括宽高不能整除宫格等级的图片', t => {
	installImageData(t)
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

test('后缀和 MIME 都是 PNG 的 HEIC 按文件头读取，兼容品牌 mif1 不影响 AVIF', async t => {
	const originalImage = globalThis.Image
	const originalDocument = globalThis.document
	t.after(() => {
		globalThis.Image = originalImage
		globalThis.document = originalDocument
	})
	const types = []
	globalThis.Image = class {
		naturalWidth = 20
		naturalHeight = 15
		set src(url) {
			types.push(resolveObjectURL(url).type)
			this.onload()
		}
	}
	globalThis.document = {
		createElement: () => ({
			getContext: () => ({ drawImage() {} }),
			toBlob: (done, type) => done(new Blob([], { type }))
		})
	}

	const ftyp = (major, compatible) => new Uint8Array([0, 0, 0, 20, ...Buffer.from('ftyp' + major), 0, 0, 0, 0, ...Buffer.from(compatible)])
	for (const header of [ftyp('heic', 'mif1'), ftyp('mif1', 'heic')]) {
		const { source, width, height } = await importImage(new File([header], 'photo.png', { type: 'image/png' }))
		assert.equal(types.pop(), 'image/heic')
		assert.equal(source.type, 'image/png')
		assert.deepEqual([width, height], [20, 15])
	}
	const avif = new File([ftyp('avif', 'mif1')], 'photo.avif', { type: 'image/avif' })
	assert.equal((await importImage(avif)).source, avif)
	assert.equal(types.pop(), 'image/avif')
})
