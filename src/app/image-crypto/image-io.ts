const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]

export async function loadImage(source: Blob) {
	const url = URL.createObjectURL(source)
	try {
		const image = new Image()
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve()
			image.onerror = () => reject(new Error('浏览器无法解码图片'))
			image.src = url
		})
		if (!image.naturalWidth || !image.naturalHeight) throw new Error('无法读取图片尺寸')
		return image
	} finally {
		URL.revokeObjectURL(url)
	}
}

export function encodeImage(canvas: HTMLCanvasElement, type: 'image/png' | 'image/jpeg') {
	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('图片导出失败，请尝试缩小尺寸'))), type, 0.95)
	})
}

// 相册或聊天应用可能只改了后缀和 MIME。仅检查 ftyp 中的品牌，避免把 AVIF 当作 HEIC。
function isHeif(header: Uint8Array) {
	if (header.length < 16) return false
	const fourCC = (offset: number) => String.fromCharCode(...header.subarray(offset, offset + 4))
	if (fourCC(4) !== 'ftyp') return false
	const size = new DataView(header.buffer).getUint32(0)
	if (size < 16) return false
	const brands = [fourCC(8)]
	for (let offset = 16; offset + 4 <= Math.min(header.length, size); offset += 4) {
		brands.push(fourCC(offset))
	}
	if (brands.includes('avif') || brands.includes('avis')) return false
	return brands.some(brand => ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand))
}

async function asPng(image: HTMLImageElement | ImageBitmap, width: number, height: number) {
	const canvas = document.createElement('canvas')
	canvas.width = width
	canvas.height = height
	const ctx = canvas.getContext('2d')
	if (!ctx) throw new Error('无法初始化画布')
	ctx.drawImage(image, 0, 0)
	return { source: await encodeImage(canvas, 'image/png'), width, height }
}

async function importHeif(file: File) {
	const blob = file.slice(0, file.size, 'image/heic')
	const native = await loadImage(blob).catch(() => null)
	if (native) return asPng(native, native.naturalWidth, native.naturalHeight)

	// 仅在浏览器缺少原生支持时加载本地解码器，保留尺寸，避免经过 JPEG。
	try {
		const { heicTo } = await import('heic-to/next')
		const source = await heicTo({ blob, type: 'image/png' })
		const image = await loadImage(source)
		return { source, width: image.naturalWidth, height: image.naturalHeight }
	} catch {
		throw new Error('已识别为 HEIC/HEIF，但本地转换失败。请更新浏览器或在相册中导出为 PNG')
	}
}

export async function importImage(file: File) {
	if (!file.size) throw new Error('文件为空，请重新导出')
	const header = new Uint8Array(await file.slice(0, 64).arrayBuffer())
	if (isHeif(header)) return importHeif(file)
	const png = pngSignature.every((byte, index) => header[index] === byte)
	const source = png && file.type !== 'image/png' ? file.slice(0, file.size, 'image/png') : file

	try {
		const image = await loadImage(source)
		return { source, width: image.naturalWidth, height: image.naturalHeight }
	} catch {
		const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(source).catch(() => null) : null
		if (!bitmap) throw new Error('浏览器无法解码，请从相册重新导出为 PNG 或 JPG 后重试')
		try {
			return await asPng(bitmap, bitmap.width, bitmap.height)
		} finally {
			bitmap.close()
		}
	}
}

export function resultName(filename: string, algo: 'gilbert' | 'block', blob: Blob, index?: number) {
	const base = filename.replace(/\.[^.]+$/, '') || 'image'
	const suffix = algo === 'gilbert' ? 'pixel' : 'block'
	const ext = blob.type === 'image/png' ? 'png' : 'jpg'
	return `${base}_${suffix}${index === undefined ? '' : '_' + index}.${ext}`
}

export function downloadBlob(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob)
	const link = document.createElement('a')
	link.href = url
	link.download = filename
	document.body.appendChild(link)
	link.click()
	link.remove()
	setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
