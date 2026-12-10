import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Search } from 'lucide-react'
import { Sidebar } from './components/layout/Sidebar'
import { getDailyPublishingSummary } from './features/monitor/services/monitorApi'
import type { PublisherDailySummary } from './features/monitor/types'
import { DashboardPage } from './features/dashboard/DashboardPage'
import { Topbar } from './features/topbar/Topbar'
import { KeepAlive } from './shared/KeepAlive'
import { PageBoundary } from './shared/PageBoundary'

const BgmPage = lazy(() => import('./features/bgm/BgmPage').then(module => ({ default: module.BgmPage })))
const DiscoverPage = lazy(() => import('./features/discover/DiscoverPage').then(module => ({ default: module.DiscoverPage })))
const HistoryPage = lazy(() => import('./features/history/HistoryPage').then(module => ({ default: module.HistoryPage })))
const ChannelHealthModal = lazy(() => import('./features/monitor/components/ChannelHealthModal').then(module => ({ default: module.ChannelHealthModal })))
const PublisherPage = lazy(() => import('./features/publisher/PublisherPage').then(module => ({ default: module.PublisherPage })))
const SettingsPage = lazy(() => import('./features/settings/SettingsPage').then(module => ({ default: module.SettingsPage })))
const StoriesPage = lazy(() => import('./features/stories/StoriesPage').then(module => ({ default: module.StoriesPage })))
const StudioPage = lazy(() => import('./features/studio/StudioPage').then(module => ({ default: module.StudioPage })))
const VoicesPage = lazy(() => import('./features/voices/VoicesPage').then(module => ({ default: module.VoicesPage })))
const WatermarkPage = lazy(() => import('./features/watermark/WatermarkPage').then(module => ({ default: module.WatermarkPage })))
const VideoPage = lazy(() => import('./features/video/VideoPage').then(module => ({ default: module.VideoPage })))
const VeoStudioPage = lazy(() => import('./features/veo-studio/VeoStudioPage').then(module => ({ default: module.VeoStudioPage })))
const MuseStudioPage = lazy(() => import('./features/muse-studio/MuseStudioPage').then(module => ({ default: module.MuseStudioPage })))
const YouTubePublisherPage = lazy(() => import('./features/youtube-publisher/YouTubePublisherPage').then(module => ({ default: module.YouTubePublisherPage })))
const WorkflowPage = lazy(() => import('./features/workflow/WorkflowPage').then(module => ({ default: module.WorkflowPage })))
const CampaignPage = lazy(() => import('./features/campaign/CampaignPage').then(module => ({ default: module.CampaignPage })))
import { HELP_OPEN_EVENT, type HelpTarget } from './features/help/openHelp'
const HelpDrawer = lazy(() => import('./features/help/components/HelpDrawer').then(module => ({ default: module.HelpDrawer })))

function PageLoading() {
  return (
    <section className="empty-state" aria-live="polite">
      <div className="empty-illustration">
        <Loader2 size={28} className="spinning" />
      </div>
      <h2>Đang mở công cụ</h2>
      <p>Đang tải mô-đun cần thiết…</p>
    </section>
  )
}

const PUBLISHER_PAGES = new Set(['Lên lịch Pippit', 'Lên lịch Youtube'])

export function App() {
  const [activePage, setActivePage] = useState('Dashboard')
  const [collapsed, setCollapsed] = useState(false)
  const [studioBatchUrls, setStudioBatchUrls] = useState<string[]>([])
  const [monitorSummary, setMonitorSummary] = useState<PublisherDailySummary | null>(null)
  const [isRefreshingMonitor, setIsRefreshingMonitor] = useState(false)
  const [showHealthModal, setShowHealthModal] = useState(false)
  const [showHelpDrawer, setShowHelpDrawer] = useState(false)
  const [helpTarget, setHelpTarget] = useState<HelpTarget | null>(null)
  const previousPageRef = useRef(activePage)

  const loadMonitorSummary = useCallback(async (forceSync = false) => {
    if (forceSync) {
      setIsRefreshingMonitor(true)
    }
    try {
      const data = await getDailyPublishingSummary(forceSync)
      setMonitorSummary(data)
    } catch {
      /* ignore background error */
    } finally {
      if (forceSync) {
        setIsRefreshingMonitor(false)
      }
    }
  }, [])

  useEffect(() => {
    loadMonitorSummary(false)
    const interval = setInterval(() => loadMonitorSummary(false), 60000)
    return () => clearInterval(interval)
  }, [loadMonitorSummary])

  // Refresh after entering/leaving a publisher page, but do not duplicate the initial request.
  useEffect(() => {
    const previousPage = previousPageRef.current
    previousPageRef.current = activePage
    if (previousPage === activePage) return
    if (PUBLISHER_PAGES.has(previousPage) || PUBLISHER_PAGES.has(activePage)) {
      loadMonitorSummary(false)
    }
  }, [activePage, loadMonitorSummary])

  // Global F1 shortcut to open Help Drawer
  useEffect(() => {
    const handleF1 = (e: KeyboardEvent) => {
      if (e.key === 'F1') {
        e.preventDefault()
        setShowHelpDrawer(prev => !prev)
      }
    }
    const handleOpenHelp = (e: Event) => {
      setHelpTarget({ ...(e as CustomEvent<HelpTarget>).detail })
      setShowHelpDrawer(true)
    }
    window.addEventListener('keydown', handleF1)
    window.addEventListener(HELP_OPEN_EVENT, handleOpenHelp)
    return () => {
      window.removeEventListener('keydown', handleF1)
      window.removeEventListener(HELP_OPEN_EVENT, handleOpenHelp)
    }
  }, [])

  const handleSendToStudioBatch = (urls: string[]) => {
    setStudioBatchUrls(urls)
    setActivePage('Recap & Audio')
  }

  return (
    <div className="app-shell">
      <Sidebar
        activePage={activePage}
        setActivePage={setActivePage}
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        summary={monitorSummary}
      />
      <main className="main-content">
        <PageBoundary name="Thanh đầu" fallback={<header className="topbar"><strong>{activePage}</strong></header>}>
        <Topbar
          activePage={activePage}
          onNavigate={setActivePage}
          monitorSummary={monitorSummary}
          onOpenChannelHealth={() => setShowHealthModal(true)}
          onOpenHelp={() => setShowHelpDrawer(true)}
        />
        </PageBoundary>

        {activePage !== 'Canvas AI' && activePage !== 'Chiến dịch AI' && (
        <PageBoundary key={activePage} name={activePage}>
        <Suspense fallback={<div className="content-wrap"><PageLoading /></div>}>
        <div className="content-wrap">
          {activePage === 'Khám Phá Kênh' ? (
            <DiscoverPage
              onSendToStudioBatch={handleSendToStudioBatch}
              setActivePage={setActivePage}
            />
          ) : activePage === 'Cài đặt' ? (
            <SettingsPage />
          ) : activePage === 'Voices' ? (
            <VoicesPage />
          ) : activePage === 'Thư viện nhạc' ? (
            <BgmPage />
          ) : activePage === 'Xóa Watermark' ? (
            <WatermarkPage />
          ) : activePage === 'Video' ? (
            <VideoPage />
          ) : activePage === 'Veo Studio' ? (
            <VeoStudioPage setActivePage={setActivePage} />
          ) : activePage === 'Muse Studio' ? (
            <MuseStudioPage setActivePage={setActivePage} />
          ) : activePage === 'Lên lịch Pippit' ? (
            <PublisherPage />
          ) : activePage === 'Lên lịch Youtube' ? (
            <YouTubePublisherPage setActivePage={setActivePage} />
          ) : activePage === 'Recap & Audio' ? (
            <StudioPage
              setActivePage={setActivePage}
              initialUrls={studioBatchUrls}
            />
          ) : activePage === 'Lịch sử' ? (
            <HistoryPage setActivePage={setActivePage} />
          ) : activePage === 'Crawl truyện' ? (
            <StoriesPage />
          ) : activePage === 'Dashboard' ? (
            <DashboardPage
              setActivePage={setActivePage}
              onOpenChannelHealth={() => setShowHealthModal(true)}
              monitorSummary={monitorSummary}
            />
          ) : (
            <section className="empty-state">
              <div className="empty-illustration">
                <Search size={34} />
              </div>
              <h2>Chưa có dữ liệu</h2>
              <p>Khu vực này đang được chuẩn bị.</p>
            </section>
          )}
        </div>
        </Suspense>
        </PageBoundary>
        )}
        {/* Canvas AI giữ sống khi sang trang khác: sơ đồ, ảnh, kịch bản và job đang chờ nằm trong bộ nhớ của trang. */}
        <KeepAlive active={activePage === 'Canvas AI'} className="content-wrap">
          <PageBoundary name="Canvas AI">
          <Suspense fallback={<PageLoading />}>
            <WorkflowPage active={activePage === 'Canvas AI'} setActivePage={setActivePage} />
          </Suspense>
          </PageBoundary>
        </KeepAlive>
        {/* Chiến dịch AI giữ sống để không mất chữ đang sửa dở (kịch bản, brief, cảnh…). */}
        <KeepAlive active={activePage === 'Chiến dịch AI'} className="content-wrap">
          <PageBoundary name="Chiến dịch AI">
          <Suspense fallback={<PageLoading />}>
            <CampaignPage active={activePage === 'Chiến dịch AI'} onOpenPublisher={() => setActivePage('Lên lịch Pippit')} />
          </Suspense>
          </PageBoundary>
        </KeepAlive>
      </main>

      {/* Channel Health & Daily Status Modal */}
      {showHealthModal && (
        <PageBoundary name="Tình trạng kênh" variant="toast">
        <Suspense fallback={null}>
          <ChannelHealthModal
            isOpen
            onClose={() => setShowHealthModal(false)}
            summary={monitorSummary}
            isRefreshing={isRefreshingMonitor}
            onRefresh={() => loadMonitorSummary(true)}
            onNavigate={page => setActivePage(page)}
          />
        </Suspense>
        </PageBoundary>
      )}

      {/* In-App Help & Docs Drawer */}
      {showHelpDrawer && (
        <PageBoundary name="Hướng dẫn" variant="toast">
        <Suspense fallback={null}>
          <HelpDrawer
            onClose={() => {
              setShowHelpDrawer(false)
              setHelpTarget(null)
            }}
            currentSidebar={activePage}
            target={helpTarget}
            onNavigate={page => setActivePage(page)}
          />
        </Suspense>
        </PageBoundary>
      )}
    </div>
  )
}
export default App
