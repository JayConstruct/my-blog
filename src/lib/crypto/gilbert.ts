// Gilbert 曲线像素混淆算法
// 移植自: 2.html

export const GilbertAlgo = {
	gilbert2d(width: number, height: number) {
		// 每个像素只存一个线性下标，避免大图创建数百万个坐标数组。
		const curve = new Uint32Array(width * height)
		let index = 0
		const visit = (x: number, y: number) => {
			curve[index++] = x + y * width
		}
		if (width >= height) this.generate2d(0, 0, width, 0, 0, height, visit)
		else this.generate2d(0, 0, 0, height, width, 0, visit)
		return curve
	},

	generate2d(x: number, y: number, ax: number, ay: number, bx: number, by: number, visit: (x: number, y: number) => void) {
		const w = Math.abs(ax + ay)
		const h = Math.abs(bx + by)
		const dax = Math.sign(ax)
		const day = Math.sign(ay)
		const dbx = Math.sign(bx)
		const dby = Math.sign(by)

		if (h === 1) {
			for (let i = 0; i < w; i++) {
				visit(x, y)
				x += dax
				y += day
			}
			return
		}
		if (w === 1) {
			for (let i = 0; i < h; i++) {
				visit(x, y)
				x += dbx
				y += dby
			}
			return
		}

		let ax2 = Math.floor(ax / 2)
		let ay2 = Math.floor(ay / 2)
		let bx2 = Math.floor(bx / 2)
		let by2 = Math.floor(by / 2)

		const w2 = Math.abs(ax2 + ay2)
		const h2 = Math.abs(bx2 + by2)

		if (2 * w > 3 * h) {
			if (w2 % 2 && w > 2) {
				ax2 += dax
				ay2 += day
			}
			this.generate2d(x, y, ax2, ay2, bx, by, visit)
			this.generate2d(x + ax2, y + ay2, ax - ax2, ay - ay2, bx, by, visit)
		} else {
			if (h2 % 2 && h > 2) {
				bx2 += dbx
				by2 += dby
			}
			this.generate2d(x, y, bx2, by2, ax2, ay2, visit)
			this.generate2d(x + bx2, y + by2, ax, ay, bx - bx2, by - by2, visit)
			this.generate2d(x + (ax - dax) + (bx2 - dbx), y + (ay - day) + (by2 - dby), -bx2, -by2, -(ax - ax2), -(ay - ay2), visit)
		}
	},

	process(imgData: ImageData, type: 'encrypt' | 'decrypt') {
		const width = imgData.width
		const height = imgData.height
		const newImgData = new ImageData(width, height)
		const input = new Uint32Array(imgData.data.buffer, imgData.data.byteOffset, width * height)
		const output = new Uint32Array(newImgData.data.buffer)
		const curve = this.gilbert2d(width, height)
		const offset = Math.round(((Math.sqrt(5) - 1) / 2) * curve.length)

		for (let i = 0; i < curve.length; i++) {
			const from = curve[i]
			const to = curve[(i + offset) % curve.length]
			if (type === 'encrypt') output[to] = input[from]
			else output[from] = input[to]
		}
		return newImgData
	}
}
