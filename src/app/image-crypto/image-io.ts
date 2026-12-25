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

// 部分相册导出的 PNG 没有 MIME 类型，甚至没有扩展名。
export async function importImage(file: File) {
	if (!file.size) throw new Error('文件为空，请重新导出')
	const header = new Uint8Array(await file.slice(0, pngSignature.length).arrayBuffer())
	const png = pngSignature.every((byte, index) => header[index] === byte)
	const source = png && file.type !== 'image/png' ? file.slice(0, file.size, 'image/png') : file

	try {
		const image = await loadImage(source)
		return { source, width: image.naturalWidth, height: image.naturalHeight }
	} catch {
		// 备用解码成功后统一转成 PNG，确保预览和后续处理使用同一份可读数据。
		const bitmap = typeof createImageBitmap === 'function' ? await createImageBitmap(source).catch(() => null) : null
		if (!bitmap) throw new Error('浏览器无法解码，请从相册重新导出为 PNG 或 JPG 后重试')
		try {
			const canvas = document.createElement('canvas')
			canvas.width = bitmap.width
			canvas.height = bitmap.height
			const ctx = canvas.getContext('2d')
			if (!ctx) throw new Error('无法初始化画布')
			ctx.drawImage(bitmap, 0, 0)
			return { source: await encodeImage(canvas, 'image/png'), width: bitmap.width, height: bitmap.height }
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
