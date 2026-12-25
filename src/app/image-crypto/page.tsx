'use client'

import { useCallback, useEffect, useState, useRef, type DragEvent } from 'react'
import { motion } from 'motion/react'
import { ANIMATION_DELAY, INIT_DELAY } from '@/consts'
import { DialogModal } from '@/components/dialog-modal'
import { GilbertAlgo } from '@/lib/crypto/gilbert'
import { BlockShuffleAlgo } from '@/lib/crypto/block-shuffle'
import { downloadBlob, encodeImage, importImage, loadImage, resultName } from './image-io'
import { reduceArtifacts } from './reduce-artifacts'
import { formatBytes } from '../image-toolbox/utils'
import JSZip from 'jszip'
import { toast } from 'sonner'
import { Lock, Unlock, Download, Trash2, ArrowRight, RefreshCw, ArrowLeftRight, RotateCcw, ExternalLink } from 'lucide-react'

// --- 类型定义 ---
type AlgoType = 'gilbert' | 'block'

interface ProcessingOptions {
	algo: AlgoType
	blockLevel: number
	blockKey: string
}

type Mode = 'encrypt' | 'decrypt'

interface ImageItem {
	id: number
	file: File
	source: Blob
	width: number
	height: number
	status: 'idle' | 'processing' | 'done' | 'error'
	result?: { blob: Blob; algo: AlgoType; mode: Mode; original?: Blob }
	error?: string
}

type PreviewTarget = {
	index: number
	type: 'original' | 'result'
} | null

function BlobImage({ source, ...props }: { source: Blob; alt: string; className: string }) {
	const ref = useRef<HTMLImageElement>(null)
	useEffect(() => {
		const url = URL.createObjectURL(source)
		if (ref.current) ref.current.src = url
		return () => URL.revokeObjectURL(url)
	}, [source])
	return <img ref={ref} {...props} />
}

async function drawSource(source: Blob, width: number, height: number) {
	const image = await loadImage(source)
	const canvas = document.createElement('canvas')
	canvas.width = width
	canvas.height = height
	const ctx = canvas.getContext('2d', { willReadFrequently: true })
	if (!ctx) throw new Error('无法初始化画布')
	ctx.drawImage(image, 0, 0)
	return ctx
}

async function processImage(item: ImageItem, mode: Mode, { algo, blockLevel, blockKey }: ProcessingOptions) {
	const { source, width, height } = item
	const ctx = await drawSource(source, width, height)
	if (algo === 'gilbert') {
		ctx.putImageData(GilbertAlgo.process(ctx.getImageData(0, 0, width, height), mode), 0, 0)
	} else {
		BlockShuffleAlgo.process(ctx, width, height, blockLevel, blockKey, mode)
	}

	return encodeImage(ctx.canvas, algo === 'gilbert' || source.type === 'image/png' ? 'image/png' : 'image/jpeg')
}

export default function Page() {
	const [images, setImages] = useState<ImageItem[]>([])
	const [algo, setAlgo] = useState<AlgoType>('gilbert')
	const [blockLevel, setBlockLevel] = useState(40)
	const [blockKey, setBlockKey] = useState('tool.hadsky.com')
	const [isProcessing, setIsProcessing] = useState(false)
	const [importErrors, setImportErrors] = useState<string[]>([])
	const [isImporting, setIsImporting] = useState(false)
	const nextId = useRef(0)
	const [previewTarget, setPreviewTarget] = useState<PreviewTarget>(null)
	const [isDragging, setIsDragging] = useState(false)
	const dragCounterRef = useRef(0)
	const hasImages = images.length > 0
	const hasProcessed = images.some(item => item.result)
	const previewItem = previewTarget && images[previewTarget.index]
	const previewBlob = previewTarget?.type === 'original' ? previewItem?.source : previewItem?.result?.blob

	const run = async (queue: ImageItem[], mode: Mode, selectedAlgo = algo) => {
		if (!queue.length || isProcessing || isImporting) return
		setIsProcessing(true)
		let failed = 0
		try {
			for (const item of queue) {
				const update = (changes: Partial<ImageItem>) => {
					setImages(prev => prev.map(image => (image.id === item.id ? { ...image, ...changes } : image)))
				}
				update({ status: 'processing', result: undefined, error: undefined })
				try {
					const blob = await processImage(item, mode, { algo: selectedAlgo, blockLevel, blockKey })
					update({ status: 'done', result: { blob, algo: selectedAlgo, mode } })
				} catch (error) {
					failed++
					update({ status: 'error', error: error instanceof Error ? error.message : '处理失败' })
				}
			}
		} finally {
			setIsProcessing(false)
		}
		if (failed) toast.error(`${failed} 张图片处理失败，请查看图片旁的提示`)
		else toast.success(mode === 'encrypt' ? '加密完成' : '解密完成')
	}

	const toggleDenoise = async ({ id, result, width, height }: ImageItem) => {
		if (!result || isProcessing || result.algo !== 'gilbert' || result.mode !== 'decrypt') return
		const replace = (blob: Blob, original?: Blob) => {
			setImages(prev => prev.map(item => (item.id === id ? { ...item, result: { ...result, blob, original } } : item)))
		}
		if (result.original) return replace(result.original)

		setIsProcessing(true)
		try {
			const ctx = await drawSource(result.blob, width, height)
			const pixels = ctx.getImageData(0, 0, width, height)
			reduceArtifacts(pixels)
			ctx.putImageData(pixels, 0, 0)
			replace(await encodeImage(ctx.canvas, 'image/png'), result.blob)
		} catch {
			toast.error('降噪失败，已保留原始解密结果')
		} finally {
			setIsProcessing(false)
		}
	}

	const handleResetAll = () => {
		setImages(prev => prev.map(item => ({ ...item, status: 'idle', result: undefined, error: undefined })))
	}

	const handleFiles = useCallback(
		async (fileList: FileList | null) => {
			if (!fileList?.length) return
			if (isImporting || isProcessing) {
				toast.error('请等当前图片处理完成后再添加')
				return
			}
			const files = Array.from(fileList)
			setIsImporting(true)
			setImportErrors([])
			const errors: string[] = []
			try {
				// 逐张读取，避免多张大图同时解码占满内存。
				for (const file of files) {
					try {
						const image = await importImage(file)
						const item: ImageItem = { ...image, id: nextId.current++, file, status: 'idle' }
						setImages(prev => [...prev, item])
					} catch (error) {
						errors.push(`${file.name} · ${error instanceof Error ? error.message : '读取失败，请重新选择文件'}`)
					}
				}
				setImportErrors(errors)
				if (errors.length) toast.error(`${errors.length} 个文件未能导入`)
			} finally {
				setIsImporting(false)
			}
		},
		[isImporting, isProcessing]
	)

	const handleDragEnter = useCallback((event: DragEvent<HTMLLabelElement>) => {
		event.preventDefault()
		event.stopPropagation()
		dragCounterRef.current += 1
		setIsDragging(true)
	}, [])
	const handleDragOver = useCallback((event: DragEvent<HTMLLabelElement>) => {
		event.preventDefault()
		event.stopPropagation()
	}, [])
	const handleDragLeave = useCallback((event: DragEvent<HTMLLabelElement>) => {
		event.preventDefault()
		event.stopPropagation()
		dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
		if (dragCounterRef.current === 0) setIsDragging(false)
	}, [])
	const handleDrop = useCallback(
		(event: DragEvent<HTMLLabelElement>) => {
			event.preventDefault()
			event.stopPropagation()
			setIsDragging(false)
			dragCounterRef.current = 0
			handleFiles(event.dataTransfer?.files ?? null)
		},
		[handleFiles]
	)

	const handleDownloadAll = async () => {
		const zip = new JSZip()
		const folder = zip.folder('encrypted_images')!
		let index = 0
		for (const { result, file } of images) {
			if (result) folder.file(resultName(file.name, result.algo, result.blob, index++), result.blob)
		}
		if (index) downloadBlob(await zip.generateAsync({ type: 'blob' }), `secure_box_${Date.now()}.zip`)
	}

	return (
		<div className='relative px-6 pt-32 pb-12 text-sm max-sm:pt-28'>
			<div className='mx-auto flex max-w-5xl flex-col gap-6'>
				<motion.div
					initial={{ opacity: 0, scale: 0.9 }}
					animate={{ opacity: 1, scale: 1 }}
					transition={{ delay: INIT_DELAY }}
					className='space-y-2 text-center'>
					<p className='text-secondary text-xs tracking-[0.2em] uppercase'>Secure Box</p>
					<h1 className='text-2xl font-semibold'>图片本地加解密</h1>
					<p className='text-secondary'>纯前端混淆算法 · 数据不上传服务器</p>
				</motion.div>

				<motion.label
					initial={{ opacity: 0, scale: 0.9 }}
					animate={{ opacity: 1, scale: 1 }}
					transition={{ delay: INIT_DELAY + ANIMATION_DELAY }}
					onDragEnter={handleDragEnter}
					onDragOver={handleDragOver}
					onDragLeave={handleDragLeave}
					onDrop={handleDrop}
					className={`group hover:border-brand/20 card relative flex cursor-pointer flex-col items-center justify-center gap-3 text-center transition-colors hover:bg-white/80 ${isDragging ? 'border-brand bg-white' : ''}`}>
					<input
						type='file'
						accept='image/*,.png,.heic,.heif'
						multiple
						disabled={isImporting || isProcessing}
						className='hidden'
						onChange={e => {
							void handleFiles(e.currentTarget.files)
							e.currentTarget.value = ''
						}}
					/>
					<div className='bg-brand/10 text-brand/60 group-hover:bg-brand/10 flex h-20 w-20 items-center justify-center rounded-full text-3xl transition'>
						🔒
					</div>
					<div>
						<p className='text-base font-medium'>{isImporting ? '正在读取图片…' : isProcessing ? '正在处理图片…' : '点击或拖拽图片'}</p>
						<p className='text-secondary text-xs'>支持 PNG、JPG、HEIC / HEIF 等格式，图片仅在本机处理</p>
					</div>
				</motion.label>
				{importErrors.length > 0 && (
					<div role='alert' className='rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800'>
						<div className='flex justify-between gap-2'>
							<strong>以下文件未能导入</strong>
							<button type='button' onClick={() => setImportErrors([])}>
								关闭
							</button>
						</div>
						<ul className='mt-2 max-h-40 space-y-1 overflow-y-auto text-xs break-all'>
							{importErrors.map((message, index) => (
								<li key={index}>{message}</li>
							))}
						</ul>
					</div>
				)}

				<motion.div
					initial={{ opacity: 0, scale: 0.9 }}
					animate={{ opacity: 1, scale: 1 }}
					transition={{ delay: INIT_DELAY + 2 * ANIMATION_DELAY }}
					className='card relative'>
					<div className='flex flex-col gap-4 md:flex-row md:items-start md:justify-between'>
						<div className='flex-1 space-y-4'>
							<div>
								<p className='text-secondary text-xs tracking-[0.2em] uppercase'>默认算法设置</p>
								<div className='flex flex-wrap items-center gap-3 pt-2'>
									<div className='flex items-center rounded-lg bg-slate-100 p-1'>
										<button
											onClick={() => setAlgo('gilbert')}
											className={`rounded-md px-3 py-1 text-xs transition-all ${algo === 'gilbert' ? 'text-brand bg-white font-medium shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
											Gilbert 像素混淆
										</button>
										<button
											onClick={() => setAlgo('block')}
											className={`rounded-md px-3 py-1 text-xs transition-all ${algo === 'block' ? 'text-brand bg-white font-medium shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}>
											Block 宫格拼图
										</button>
									</div>
								</div>
								<p className='mt-2 flex min-h-[1.5em] flex-wrap items-center gap-1 text-xs text-slate-500'>
									{algo === 'gilbert' ? (
										<>
											兼容经典小番茄默认模式，导出为 PNG。请用原尺寸文件，避免压缩、缩放或裁剪。
											<a
												href='https://xfqtphx.netlify.app/'
												target='_blank'
												rel='noopener noreferrer'
												className='text-brand hover:text-brand/80 ml-1 inline-flex items-center gap-0.5 transition-colors hover:underline'
												title='访问原作者工具'>
												<ExternalLink className='h-3 w-3' /> 算法来源
											</a>
										</>
									) : (
										<>
											将图片切分为网格并打乱顺序，支持密钥保护。
											<a
												href='https://tool.hadsky.com/enimg'
												target='_blank'
												rel='noopener noreferrer'
												className='text-brand hover:text-brand/80 ml-1 inline-flex items-center gap-0.5 transition-colors hover:underline'
												title='访问原作者工具'>
												<ExternalLink className='h-3 w-3' /> 算法来源
											</a>
										</>
									)}
								</p>
							</div>
							{algo === 'gilbert' && (
								<p className='mt-1 text-xs leading-relaxed text-slate-500'>解密后仍有颗粒？可在结果图上点「减轻色块」。细节可能变柔和，下载以当前预览为准。</p>
							)}
							{algo === 'block' && (
								<div className='animate-in fade-in slide-in-from-top-2 flex flex-wrap items-center gap-4'>
									<div className='flex items-center gap-2'>
										<label className='text-secondary text-xs tracking-[0.2em] uppercase'>等级</label>
										<input
											type='number'
											min={2}
											max={100}
											value={blockLevel}
											onChange={e => setBlockLevel(Number(e.target.value))}
											className='focus:border-brand w-16 rounded border border-slate-200 px-2 py-1 text-sm outline-none'
										/>
									</div>
									<div className='flex items-center gap-2'>
										<label className='text-secondary text-xs tracking-[0.2em] uppercase'>密钥</label>
										<input
											type='text'
											placeholder='默认'
											value={blockKey}
											onChange={e => setBlockKey(e.target.value)}
											className='focus:border-brand w-36 rounded border border-slate-200 px-2 py-1 text-sm outline-none'
										/>
									</div>
								</div>
							)}
						</div>

						<div className='flex flex-wrap gap-2 self-end text-sm md:self-auto'>
							<button
								onClick={handleResetAll}
								disabled={!hasProcessed || isProcessing || isImporting}
								className='flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300'>
								<RotateCcw className='h-4 w-4' /> 全部还原
							</button>
							<button
								onClick={() => run(images, 'encrypt')}
								disabled={!hasImages || isProcessing || isImporting}
								className='flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300'>
								<Lock className='h-4 w-4' /> 全部加密
							</button>
							<button
								onClick={() => run(images, 'decrypt')}
								disabled={!hasImages || isProcessing || isImporting}
								className='flex items-center gap-2 rounded-full border border-slate-200 px-4 py-2 font-medium transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300'>
								<Unlock className='h-4 w-4' /> 全部解密
							</button>
							<button
								onClick={handleDownloadAll}
								disabled={!hasProcessed || isProcessing || isImporting}
								className='border-brand text-brand hover:bg-brand/10 flex items-center gap-2 rounded-full border px-4 py-2 font-semibold transition disabled:cursor-not-allowed disabled:border-slate-200 disabled:text-slate-300'>
								<Download className='h-4 w-4' /> 全部下载
							</button>
						</div>
					</div>
				</motion.div>

				{/* 图片列表 */}
				{hasImages && (
					<motion.div initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} className='space-y-4'>
						{images.map((item, index) => {
							const { file, source, result, status, width, height } = item
							const isDone = !!result
							const isError = status === 'error'

							return (
								<motion.div
									key={item.id}
									layout
									className='card group hover:border-brand/20 relative flex h-auto flex-col gap-4 p-4 transition-colors hover:bg-white/80 md:h-64 md:flex-row'>
									{/* 左：原图 */}
									<div
										className='group/img relative min-h-[200px] flex-1 cursor-zoom-in overflow-hidden rounded-2xl border border-slate-100 bg-slate-50/50'
										onClick={() => setPreviewTarget({ index, type: 'original' })}>
										<span className='absolute top-3 left-3 z-10 rounded-md bg-black/50 px-2 py-1 text-[10px] font-bold text-white backdrop-blur'>原图</span>
										<BlobImage
											source={source}
											className='h-full w-full object-cover transition-transform duration-500 group-hover/img:scale-105'
											alt='Original'
										/>
									</div>

									<div className='hidden w-8 shrink-0 flex-col items-center justify-center gap-2 text-slate-300 md:flex'>
										{status === 'processing' ? <RefreshCw className='text-brand h-5 w-5 animate-spin' /> : <ArrowRight className='h-5 w-5' />}
									</div>

									{/* 中：结果图 */}
									<div
										className={`group/img relative min-h-[200px] flex-1 overflow-hidden rounded-2xl border border-slate-100 bg-slate-100/50 transition-all ${isDone ? 'cursor-zoom-in' : ''}`}
										onClick={() => isDone && setPreviewTarget({ index, type: 'result' })}>
										<span className='bg-brand/80 absolute top-3 left-3 z-10 rounded-md px-2 py-1 text-[10px] font-bold text-white backdrop-blur'>
											{result?.original ? '已降噪' : '结果'}
										</span>
										{result?.algo === 'gilbert' && result.mode === 'decrypt' && (
											<button
												type='button'
												disabled={isProcessing || isImporting}
												onClick={event => {
													event.stopPropagation()
													void toggleDenoise(item)
												}}
												className='absolute top-3 right-3 z-10 rounded-full bg-black/65 px-3 py-1.5 text-xs text-white backdrop-blur transition hover:bg-black/80 disabled:opacity-50'>
												{result.original ? '撤销降噪' : '减轻色块'}
											</button>
										)}
										{isDone ? (
											<BlobImage
												source={result.blob}
												className='h-full w-full object-cover transition-transform duration-500 group-hover/img:scale-105'
												alt='Result'
											/>
										) : isError ? (
											<div className='flex h-full w-full items-center justify-center px-3 text-center text-rose-600'>{item.error}</div>
										) : (
											<div className='flex h-full w-full flex-col items-center justify-center gap-2 text-slate-300'>
												{status === 'processing' ? (
													<>
														<RefreshCw className='text-brand/50 h-8 w-8 animate-spin' />
														<span className='text-xs'>正在处理...</span>
													</>
												) : (
													<>
														<Lock className='h-8 w-8 opacity-20' />
														<span className='text-xs'>等待操作</span>
													</>
												)}
											</div>
										)}
									</div>

									{/* 右：操作 */}
									<div className='flex w-full shrink-0 flex-col justify-between gap-4 py-2 md:w-56'>
										<div className='space-y-1'>
											<h3 className='line-clamp-2 leading-tight font-medium text-slate-900' title={file.name}>
												{file.name}
											</h3>
											<div className='text-secondary space-y-0.5 text-xs'>
												<p>
													{width} × {height} px
												</p>
												<p>{formatBytes(file.size)}</p>
												{isDone && (
													<p className='mt-1 inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500'>
														{result.algo === 'gilbert' ? 'Pixel' : 'Block'} · {result.blob.type === 'image/png' ? 'PNG' : 'JPG'}
													</p>
												)}
											</div>
										</div>

										<div className='flex flex-col gap-2'>
											{isDone ? (
												<>
													<button
														disabled={isProcessing || isImporting}
														onClick={() => run([item], result.mode, result.algo === 'gilbert' ? 'block' : 'gilbert')}
														className='hover:text-brand hover:border-brand/30 flex w-full items-center justify-center gap-2 rounded-full border border-slate-200 bg-white/50 py-2 text-xs font-medium text-slate-700 transition hover:bg-white active:scale-95'>
														<ArrowLeftRight className='h-3.5 w-3.5' /> 切换算法
													</button>
													<button
														onClick={() => downloadBlob(result.blob, resultName(file.name, result.algo, result.blob))}
														className='bg-brand flex w-full items-center justify-center gap-2 rounded-full py-2 text-xs font-medium text-white shadow-sm transition hover:opacity-90 active:scale-95'>
														<Download className='h-3.5 w-3.5' /> 下载文件
													</button>
												</>
											) : (
												<div className='grid grid-cols-2 gap-2'>
													<button
														onClick={() => run([item], 'encrypt')}
														disabled={isProcessing || isImporting}
														className='hover:border-brand hover:text-brand flex w-full items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white/50 py-2 text-xs font-medium text-slate-700 transition hover:bg-white active:scale-95 disabled:opacity-50'>
														<Lock className='h-3 w-3' /> 加密
													</button>
													<button
														onClick={() => run([item], 'decrypt')}
														disabled={isProcessing || isImporting}
														className='hover:border-brand hover:text-brand flex w-full items-center justify-center gap-1.5 rounded-full border border-slate-200 bg-white/50 py-2 text-xs font-medium text-slate-700 transition hover:bg-white active:scale-95 disabled:opacity-50'>
														<Unlock className='h-3 w-3' /> 解密
													</button>
												</div>
											)}
											<button
												disabled={isProcessing}
												onClick={() => setImages(prev => prev.filter(image => image.id !== item.id))}
												className='flex w-full items-center justify-center gap-2 rounded-full border border-transparent py-2 text-xs font-medium text-slate-400 transition hover:bg-rose-50 hover:text-rose-500'>
												<Trash2 className='h-3.5 w-3.5' /> 移除图片
											</button>
										</div>
									</div>
								</motion.div>
							)
						})}
					</motion.div>
				)}
			</div>

			{/* 单图放大查看模态框 */}
			{previewTarget && previewItem && previewBlob && (
				<DialogModal open={true} onClose={() => setPreviewTarget(null)} className='w-full max-w-5xl'>
					<div className='flex flex-col items-center p-2 outline-none' onClick={() => setPreviewTarget(null)}>
						<div className='mb-2 text-center'>
							<h3 className='text-lg font-semibold text-slate-800'>
								{previewTarget.type === 'original' ? '原始图片' : previewItem.result?.original ? '处理结果 · 已降噪' : '处理结果'}
							</h3>
							<p className='text-secondary mt-0.5 text-xs'>
								{previewTarget.type === 'original' ? `${previewItem.width} × ${previewItem.height} px` : `文件大小: ${formatBytes(previewBlob.size)}`}
							</p>
						</div>
						<div className='relative flex w-full items-center justify-center'>
							<BlobImage source={previewBlob} alt='Preview' className='max-h-[85vh] max-w-full rounded-lg object-contain shadow-sm' />
						</div>
						<p className='mt-2 text-xs text-slate-400'>点击任意空白处关闭</p>
					</div>
				</DialogModal>
			)}
		</div>
	)
}
