import { useEffect, useMemo, useState } from 'react'
import { ArrowRight, Check, Layers, Loader2, ShieldCheck, Sparkles, UserRound, Plus, Trash2 } from 'lucide-react'
import { analyzeProduct, setParams } from '../services/campaignApi.ts'
import {
  DEFAULT_STRATEGY,
  estimateChainCredits,
  errorMessage,
  readStrategy,
  resolveStrategyDurations,
} from '../services/campaignView.ts'
import type {
  ArtifactView,
  AudioMode,
  CampaignPresets,
  CampaignState,
  StrategyParams,
  SubjectMode,
} from '../types.ts'
import type { Confirm } from '../../../shared/ConfirmDialog'
import { useUnsaved } from '../hooks/useUnsaved.ts'
import { CastLibrary } from './CastLibrary.tsx'
import { AutoText, Fold, SaveBar } from './Common.tsx'
import { ImageInputPanel } from './ImageInputPanel.tsx'

interface Props {
  campaignId: string
  state: CampaignState
  artifacts: ArtifactView[]
  presets: CampaignPresets | null
  confirm: Confirm
  onChanged: () => Promise<void>
  onError: (message: string) => void
  onPreview: (src: string) => void
  onNext: () => void
}

const PRODUCT_ROLES = [
  { value: 'main', label: 'Ảnh chính (mặt trước)' },
  { value: 'angle', label: 'Góc khác / mặt sau' },
  { value: 'detail', label: 'Cận chất liệu / tem' },
  { value: 'context', label: 'Đang sử dụng thực tế' },
]

const CAST_ROLES = [{ value: 'identity', label: 'Ảnh nhân vật / KOC' }]

const FALLBACK_CATEGORIES = [
  { id: 'general', label: 'Sản phẩm chung / Khác' },
  { id: 'beauty', label: 'Mỹ phẩm & Skincare' },
  { id: 'fashion', label: 'Thời trang & Phụ kiện' },
  { id: 'home_tech', label: 'Gia dụng & Công nghệ' },
  { id: 'food_drink', label: 'Đồ ăn & Thức uống' },
  { id: 'health', label: 'Sức khỏe & Thể thao' },
  { id: 'service', label: 'Dịch vụ / Ứng dụng' },
]

const FALLBACK_DURATIONS = [
  { id: '10s', label: '10 giây', segments: [10], total_seconds: 10, desc_vi: '1 đoạn · Siêu nhanh, gọn ý', chained: false, credit_360p: 10, credit_720p: 30 },
  { id: '15s', label: '15 giây (Mặc định)', segments: [15], total_seconds: 15, desc_vi: '1 đoạn thẳng · Không cắt ghép, khớp 100%', default: true, chained: false, credit_360p: 20, credit_720p: 60 },
  { id: '20s', label: '20 giây (2×10s)', segments: [10, 10], total_seconds: 20, desc_vi: '2 đoạn nối khung · Tiết kiệm credit nhất', chained: true, credit_360p: 20, credit_720p: 60 },
  { id: '30s', label: '30 giây (2×15s)', segments: [15, 15], total_seconds: 30, desc_vi: '2 đoạn nối khung · Kể chuyện & demo đủ ý', chained: true, credit_360p: 40, credit_720p: 120 },
  { id: '45s', label: '45 giây (3×15s)', segments: [15, 15, 15], total_seconds: 45, desc_vi: '3 đoạn nối khung · Bán hàng chuyên sâu', chained: true, credit_360p: 60, credit_720p: 180 },
]

export function SetupStep({ campaignId, state, artifacts, presets, confirm, onChanged, onError, onPreview, onNext }: Props) {
  const saved = useMemo(() => readStrategy(state), [state])
  const [draft, setDraft] = useState<StrategyParams>(saved)
  const [saving, setSaving] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzeNote, setAnalyzeNote] = useState('')

  const savedKey = JSON.stringify(saved)
  const draftKey = JSON.stringify(draft)
  const dirty = savedKey !== draftKey

  useEffect(() => {
    setDraft(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey])

  useUnsaved('strategy', 'Thông tin & Chiến lược', dirty)

  const steps = useMemo(() => state.blocks.flatMap(b => b.steps), [state])
  const hasProducts = !!steps.find(s => s.key === 'product_assets')?.elements[0]?.selected_artifact_id
  const hasCast = !!steps.find(s => s.key === 'cast')?.elements[0]?.selected_artifact_id

  const patch = (p: Partial<StrategyParams>) => setDraft(cur => ({ ...cur, ...p }))

  const durations = resolveStrategyDurations(draft)
  const totalSec = durations.reduce((a, b) => a + b, 0)
  const est360 = estimateChainCredits(durations, 'draft')
  const est720 = estimateChainCredits(durations, 'final')

  const durationPresets = presets?.duration_presets?.length ? presets.duration_presets : FALLBACK_DURATIONS
  const categories = presets?.categories?.length ? presets.categories : FALLBACK_CATEGORIES
  const angles = presets?.angles ?? []

  const handleAnalyze = async () => {
    setAnalyzing(true)
    setAnalyzeNote('')
    try {
      const res = await analyzeProduct(campaignId)
      const s = res.suggestion ?? {}
      setDraft(cur => ({
        ...cur,
        product_name: s.product_name || cur.product_name,
        category: s.category || cur.category,
        usp: s.usp || cur.usp,
        pain_points: s.pain_points || cur.pain_points,
        audience: s.audience || cur.audience,
        price: s.price || cur.price,
        promo: s.promo || cur.promo,
        visual_summary: s.visual_summary || cur.visual_summary,
      }))
      setAnalyzeNote(`AI (${res.provider}) đã đọc ${res.image_count} ảnh và điền sẵn gợi ý. Kiểm tra lại rồi bấm Lưu.`)
    } catch (e) {
      onError(errorMessage(e))
    } finally {
      setAnalyzing(false)
    }
  }

  const save = async (): Promise<boolean> => {
    setSaving(true)
    try {
      await setParams(campaignId, 'strategy', { ...DEFAULT_STRATEGY, ...draft })
      await onChanged()
      return true
    } catch (e) {
      onError(errorMessage(e))
      return false
    } finally {
      setSaving(false)
    }
  }

  const saveAndNext = async () => {
    if (dirty) {
      const ok = await save()
      if (!ok) return
    }
    onNext()
  }

  const setCustomSegment = (idx: number, val: number) => {
    const cur = [...(draft.custom_segments?.length ? draft.custom_segments : [15])]
    cur[idx] = Math.max(3, Math.min(15, val))
    patch({ duration_preset: 'custom', custom_segments: cur })
  }

  const addCustomSegment = () => {
    const cur = [...(draft.custom_segments?.length ? draft.custom_segments : durations)]
    if (cur.length >= 6) return
    cur.push(15)
    patch({ duration_preset: 'custom', custom_segments: cur })
  }

  const removeCustomSegment = (idx: number) => {
    const cur = [...(draft.custom_segments?.length ? draft.custom_segments : durations)]
    if (cur.length <= 1) return
    cur.splice(idx, 1)
    patch({ duration_preset: 'custom', custom_segments: cur })
  }

  const canContinue = hasProducts && (draft.subject_mode === 'product_only' || hasCast)

  return (
    <div className="cp-v4-grid" data-testid="setup-step">
      {/* Cột trái: Ảnh sản phẩm & tùy chọn nhân vật */}
      <div className="cp-col">
        <ImageInputPanel
          campaignId={campaignId}
          stepKey="product_assets"
          title="1. Ảnh sản phẩm thật (1–5 ảnh)"
          hint="Tải nhiều góc (mặt trước, góc nghiêng, cận chi tiết/nhãn, bối cảnh dùng) để Flow Omni 1.2 trình bày đủ khía cạnh sản phẩm."
          roles={PRODUCT_ROLES}
          maxImages={5}
          state={state}
          artifacts={artifacts}
          onChanged={onChanged}
          onError={onError}
          onPreview={onPreview}
        />

        <section className="cp-card">
          <div className="cp-row">
            <div>
              <h3 className="cp-h3-tight">Đọc ảnh & gợi ý USP tự động</h3>
              <p className="cp-note">AI xem toàn bộ ảnh sản phẩm bạn vừa tải để điền sẵn tên, ngành hàng, điểm mạnh và tệp khách.</p>
            </div>
            <button
              type="button"
              className="btn-p cp-small cp-push"
              data-testid="analyze-product-btn"
              disabled={!hasProducts || analyzing}
              onClick={() => void handleAnalyze()}
            >
              {analyzing ? <Loader2 size={14} className="spinning" /> : <Sparkles size={14} />}
              {analyzing ? 'Đang phân tích…' : 'AI đọc ảnh & gợi ý'}
            </button>
          </div>
          {analyzeNote && <p className="cp-ok-note">{analyzeNote}</p>}
        </section>

        {/* Chế độ nhân vật: mặc định Không mặt để né bộ lọc Flow */}
        <section className="cp-card" data-testid="subject-mode-card">
          <header className="cp-card-head">
            <h3>2. Kiểu thể hiện nhân vật</h3>
          </header>
          <div className="cp-choice-grid">
            {([
              {
                id: 'product_only' as SubjectMode,
                icon: ShieldCheck,
                title: 'Chỉ sản phẩm (Không mặt)',
                badge: 'Mặc định · Khuyên dùng',
                desc: 'Dùng tối đa 3 ảnh sản phẩm đa góc (có thể có tay cầm/sử dụng, không lộ mặt). Né 100% lỗi người nổi tiếng trên Google Flow.',
              },
              {
                id: 'with_cast' as SubjectMode,
                icon: UserRound,
                title: 'Có nhân vật (KOC / Mẫu)',
                badge: 'Tùy chọn',
                desc: 'Kết hợp 1 ảnh nhân vật + 1–2 ảnh sản phẩm. Dùng ảnh nhân vật AI hư cấu để tránh bị Flow chặn mặt người thật.',
              },
            ]).map(opt => {
              const Icon = opt.icon
              const active = draft.subject_mode === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  className={`cp-choice-card ${active ? 'is-active' : ''}`}
                  onClick={() => patch({ subject_mode: opt.id })}
                  data-testid={`subject-mode-${opt.id}`}
                >
                  <div className="cp-row">
                    <Icon size={16} />
                    <strong>{opt.title}</strong>
                    <span className="cp-tag cp-push">{opt.badge}</span>
                  </div>
                  <p>{opt.desc}</p>
                </button>
              )
            })}
          </div>

          {draft.subject_mode === 'with_cast' && (
            <div className="cp-v4-cast-drawer">
              <ImageInputPanel
                campaignId={campaignId}
                stepKey="cast"
                title="Ảnh nhân vật tham chiếu"
                hint="1 ảnh nhân vật rõ nét, nền sạch (ưu tiên nhân vật AI hư cấu)."
                roles={CAST_ROLES}
                maxImages={1}
                allowClear
                state={state}
                artifacts={artifacts}
                onChanged={onChanged}
                onError={onError}
                onPreview={onPreview}
              />
              <Fold title="Chọn nhanh từ Thư viện nhân vật" meta="dùng lại giữa các chiến dịch">
                <CastLibrary
                  campaignId={campaignId}
                  state={state}
                  artifacts={artifacts}
                  onChanged={onChanged}
                  onError={onError}
                  onPreview={onPreview}
                  confirm={confirm}
                />
              </Fold>
            </div>
          )}
        </section>
      </div>

      {/* Cột phải: Thông tin sản phẩm, Thời lượng & Nối khung, Góc Ads */}
      <div className="cp-col">
        <section className="cp-card">
          <header className="cp-card-head">
            <h3>3. Thông tin sản phẩm & Bán hàng</h3>
            <span className="cp-tag">Đa ngành hàng</span>
          </header>

          <div className="cp-form-grid">
            <label className="cp-field">
              <span>Tên sản phẩm</span>
              <input
                className="cp-input"
                value={draft.product_name}
                placeholder="Vd: Sữa tắm cánh hoa Weilaiya 450ml / Tai nghe chống ồn…"
                onChange={e => patch({ product_name: e.target.value })}
              />
            </label>
            <label className="cp-field">
              <span>Ngành hàng</span>
              <select className="cp-input" value={draft.category} onChange={e => patch({ category: e.target.value })}>
                {categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
            </label>
          </div>

          <label className="cp-field">
            <span>Điểm bán hàng nổi bật (USP)</span>
            <AutoText
              label="Điểm bán hàng nổi bật"
              value={draft.usp}
              minRows={2}
              placeholder="Sản phẩm có gì khiến khách phải mua ngay? (chất lượng, công dụng, thiết kế, mùi hương…)"
              onChange={v => patch({ usp: v })}
            />
          </label>

          <div className="cp-form-grid">
            <label className="cp-field">
              <span>Nỗi đau khách hàng cần giải quyết</span>
              <input
                className="cp-input"
                value={draft.pain_points}
                placeholder="Vd: Da khô thiếu hương thơm, dễ kích ứng…"
                onChange={e => patch({ pain_points: e.target.value })}
              />
            </label>
            <label className="cp-field">
              <span>Đối tượng mục tiêu</span>
              <input
                className="cp-input"
                value={draft.audience}
                placeholder="Vd: Nữ 20–35 tuổi, nhân viên văn phòng…"
                onChange={e => patch({ audience: e.target.value })}
              />
            </label>
          </div>

          <div className="cp-form-grid">
            <label className="cp-field">
              <span>Giá bán (tùy chọn)</span>
              <input
                className="cp-input"
                value={draft.price}
                placeholder="Vd: 299k / chai 450ml"
                onChange={e => patch({ price: e.target.value })}
              />
            </label>
            <label className="cp-field">
              <span>Ưu đãi / CTA (tùy chọn)</span>
              <input
                className="cp-input"
                value={draft.promo}
                placeholder="Vd: Mua 1 tặng 1 · Freeship giỏ hàng"
                onChange={e => patch({ promo: e.target.value })}
              />
            </label>
          </div>
        </section>

        {/* Thời lượng & Chiến lược nối đoạn Flow */}
        <section className="cp-card" data-testid="duration-preset-card">
          <header className="cp-card-head">
            <h3>4. Thời lượng & Nối đoạn Flow Omni 1.2</h3>
            <span className="cp-tag">
              {totalSec}s · {durations.length === 1 ? '1 đoạn thẳng' : `${durations.length} đoạn nối khung`} · ~{est360}cr (360p) / ~{est720}cr (720p)
            </span>
          </header>
          <p className="cp-hint cp-hint-tight">
            Mặc định <strong>15 giây (1 đoạn)</strong> gửi thẳng lên Flow để mượt 100%. Chọn thời lượng cao hơn sẽ tự động tạo <strong>tuần tự</strong>: xong Đoạn 1 → trích frame cuối làm Ảnh #1 cho Đoạn 2.
          </p>

          <div className="cp-preset-grid">
            {durationPresets.map(p => {
              const active = draft.duration_preset === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`cp-preset-card ${active ? 'is-active' : ''}`}
                  onClick={() => patch({ duration_preset: p.id })}
                  data-testid={`duration-${p.id}`}
                >
                  <div className="cp-row">
                    <strong>{p.label}</strong>
                    {active && <Check size={14} className="cp-push" />}
                  </div>
                  <small>{p.desc_vi}</small>
                  <div className="cp-preset-meta">
                    <span>{p.chained ? 'Nối frame cuối' : '1 lần thẳng'}</span>
                    <span>360p: ~{p.credit_360p}cr · 720p: ~{p.credit_720p}cr</span>
                  </div>
                </button>
              )
            })}
            <button
              type="button"
              className={`cp-preset-card ${draft.duration_preset === 'custom' ? 'is-active' : ''}`}
              onClick={() => patch({ duration_preset: 'custom', custom_segments: draft.custom_segments?.length ? draft.custom_segments : [15, 10] })}
              data-testid="duration-custom"
            >
              <div className="cp-row">
                <strong>Tùy chỉnh số đoạn</strong>
                {draft.duration_preset === 'custom' && <Check size={14} className="cp-push" />}
              </div>
              <small>Tự chia 1–6 đoạn (mỗi đoạn 3–15 giây)</small>
              <div className="cp-preset-meta">
                <span><Layers size={11} /> Chủ động nhịp</span>
                <span>Tối đa 90s</span>
              </div>
            </button>
          </div>

          {draft.duration_preset === 'custom' && (
            <div className="cp-custom-segs">
              {(draft.custom_segments?.length ? draft.custom_segments : [15]).map((sec, idx) => (
                <div key={idx} className="cp-custom-seg-chip">
                  <span>Đoạn {idx + 1}</span>
                  <select value={sec} onChange={e => setCustomSegment(idx, Number(e.target.value))}>
                    {Array.from({ length: 13 }, (_, k) => k + 3).map(n => (
                      <option key={n} value={n}>{n}s</option>
                    ))}
                  </select>
                  {(draft.custom_segments?.length ?? 1) > 1 && (
                    <button type="button" className="cp-icon-btn" onClick={() => removeCustomSegment(idx)} aria-label="Xóa đoạn">
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
              {(draft.custom_segments?.length ?? 1) < 6 && (
                <button type="button" className="btn-g cp-small" onClick={addCustomSegment}>
                  <Plus size={13} /> Thêm đoạn
                </button>
              )}
            </div>
          )}
        </section>

        {/* Góc quảng cáo & Thiết lập xuất */}
        <section className="cp-card">
          <header className="cp-card-head">
            <h3>5. Góc quảng cáo & Cấu hình đầu ra</h3>
          </header>

          {angles.length > 0 && (
            <div className="cp-angle-grid">
              {angles.map(a => {
                const active = draft.angle_id === a.id
                return (
                  <button
                    key={a.id}
                    type="button"
                    className={`cp-angle-card ${active ? 'is-active' : ''}`}
                    onClick={() => patch({ angle_id: a.id })}
                    data-testid={`angle-${a.id}`}
                  >
                    <div className="cp-row">
                      <strong>{a.name_vi}</strong>
                      {active && <Check size={13} className="cp-push" />}
                    </div>
                    <small>{a.tagline_vi}</small>
                  </button>
                )
              })}
            </div>
          )}

          <div className="cp-form-grid cp-form-grid-4">
            <label className="cp-field">
              <span>Tỉ lệ khung hình</span>
              <select className="cp-input" value={draft.aspect} onChange={e => patch({ aspect: e.target.value as '9:16' | '16:9' })}>
                <option value="9:16">9:16 Dọc (TikTok / Reels / Shorts)</option>
                <option value="16:9">16:9 Ngang (YouTube / Web)</option>
              </select>
            </label>
            <label className="cp-field">
              <span>Âm thanh mặc định</span>
              <select className="cp-input" value={draft.audio_mode} onChange={e => patch({ audio_mode: e.target.value as AudioMode })}>
                <option value="flow_native">Âm thanh gốc từ Flow (Mặc định)</option>
                <option value="voice_bgm">Giọng đọc TTS + Nhạc</option>
                <option value="music_only">Chỉ nhạc nền</option>
                <option value="silent">Tắt tiếng (Gắn sound TikTok)</option>
              </select>
            </label>
            <label className="cp-field">
              <span>Ngôn ngữ kịch bản</span>
              <select className="cp-input" value={draft.language} onChange={e => patch({ language: e.target.value as 'vi' | 'en' })}>
                <option value="vi">Tiếng Việt</option>
                <option value="en">English</option>
              </select>
            </label>
            <label className="cp-field">
              <span>Nền tảng chính</span>
              <select className="cp-input" value={draft.platform} onChange={e => patch({ platform: e.target.value as StrategyParams['platform'] })}>
                <option value="tiktok">TikTok / TikTok Shop</option>
                <option value="reels">Facebook / Instagram Reels</option>
                <option value="shopee">Shopee Video</option>
                <option value="shorts">YouTube Shorts</option>
              </select>
            </label>
          </div>

          <div className="cp-step-footer">
            {!hasProducts && <span className="cp-note">Cần tải & lưu ít nhất 1 ảnh sản phẩm ở cột trái để tiếp tục.</span>}
            {hasProducts && draft.subject_mode === 'with_cast' && !hasCast && (
              <span className="cp-note">Đang bật chế độ Có nhân vật — hãy chọn 1 ảnh nhân vật hoặc chuyển về Chỉ sản phẩm.</span>
            )}
            <button
              type="button"
              className="btn-p cp-push"
              disabled={!canContinue || saving}
              onClick={() => void saveAndNext()}
              data-testid="goto-step-2"
            >
              {saving ? <Loader2 size={14} className="spinning" /> : null}
              {dirty ? 'Lưu chiến lược & Sang Bước 2' : 'Sang Bước 2: Kịch bản & Video'} <ArrowRight size={15} />
            </button>
          </div>
        </section>

        {dirty && (
          <SaveBar
            saving={saving}
            onUndo={() => setDraft(saved)}
            onSave={() => void save()}
            label="Lưu chiến lược"
          />
        )}
      </div>
    </div>
  )
}
