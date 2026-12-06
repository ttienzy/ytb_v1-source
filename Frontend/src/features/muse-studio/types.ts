export interface MuseStatus {
  is_connected: boolean
  last_checked_at: string
  message: string
  account_id?: string | null
  account_label?: string | null
}
