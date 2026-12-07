/** Một nguồn dữ liệu của Dashboard. `data === null` nghĩa là CHƯA BIẾT (đang tải hoặc lỗi), khác với danh sách rỗng. */
export interface Load<T> {
  data: T | null
  error: string | null
  loading: boolean
}

export interface ExportItem {
  filename: string
  sizeBytes: number
  createdAt: string
  url: string
  /** true = video ghép hoàn chỉnh; false = phân đoạn / clip AI lẻ. */
  isFinal: boolean
}
