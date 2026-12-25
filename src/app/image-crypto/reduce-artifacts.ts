// 只用于解混淆后的可选降噪。按颜色差给邻居加权，减弱压缩色斑并保留明暗边界。
const weights = Float32Array.from({ length: 256 }, (_, delta) => Math.exp(-(delta ** 2) / (2 * 32 ** 2)))

export function reduceArtifacts(image: ImageData) {
	const { width, height, data } = image
	const source = data.slice()

	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const p = (y * width + x) * 4
			if (source[p + 3] !== 255) continue
			let red = 0,
				green = 0,
				blue = 0,
				sum = 0
			for (let row = Math.max(0, y - 1); row <= Math.min(height - 1, y + 1); row++) {
				for (let col = Math.max(0, x - 1); col <= Math.min(width - 1, x + 1); col++) {
					const q = (row * width + col) * 4
					if (source[q + 3] !== 255) continue
					const delta = Math.max(Math.abs(source[p] - source[q]), Math.abs(source[p + 1] - source[q + 1]), Math.abs(source[p + 2] - source[q + 2]))
					const weight = weights[delta] * (row === y ? 2 : 1) * (col === x ? 2 : 1)
					red += weight * source[q]
					green += weight * source[q + 1]
					blue += weight * source[q + 2]
					sum += weight
				}
			}
			data[p] = red / sum
			data[p + 1] = green / sum
			data[p + 2] = blue / sum
		}
	}
}
