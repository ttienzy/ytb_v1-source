import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import {
  ReactFlow,
  Controls,
  Background,
  MiniMap,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  Connection,
  Edge,
  Node,
  NodeChange,
  EdgeChange,
  BackgroundVariant,
  ReactFlowProvider,
  useReactFlow,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import './workflow.css'

import { API_URL } from '../../shared/constants'
import { ProductAssetsNode } from './nodes/ProductAssetsNode'
import { CharacterSceneNode } from './nodes/CharacterSceneNode'
import { GeminiAnalysisNode } from './nodes/GeminiAnalysisNode'
import { GptScriptNode } from './nodes/GptScriptNode'
import { VeoFlowStudioNode } from './nodes/VeoFlowStudioNode'
import { SceneVideoNode } from './nodes/SceneVideoNode'
import { ExportTimelineNode } from './nodes/ExportTimelineNode'
import { RemovableEdge } from './edges/RemovableEdge'
import { KeepAlive } from '../../shared/KeepAlive'
import { WorkflowToolbar } from './components/WorkflowToolbar'
import { useConfirm } from './components/ConfirmDialog'
import { useFlowStatus } from './hooks/useFlowStatus'
import { CANVAS_TAB_KEY, isChainingBusy, restoreTab, type CanvasTabId } from './services/canvasHeader'
import { museRuns } from './services/museRunRegistry'
import { initialNodes, initialEdges } from './initialElements'
import { VeoSetupModal } from './components/VeoSetupModal'
import { VideoLibraryModal } from './components/VideoLibraryModal'
import { VideoPlayerModal } from './components/VideoPlayerModal'
import { VeoVideoPickerModal } from './components/VeoVideoPickerModal'
import { MotionControlWorkspace } from './components/MotionControlWorkspace'
import { VIDEO_LIBRARY_CHANGED } from './services/museCanvasApi.ts'
import { MuseCanvasWorkspace } from './components/MuseCanvasWorkspace'
import { ImageLibraryModal } from './components/ImageLibraryModal'
import { IMAGE_LIBRARY_CHANGED, getLibraryImageCount } from './services/imageLibraryApi'
import { StudioErrorBoundary } from '../veo-studio/components/StudioErrorBoundary'
import * as veoApi from '../veo-studio/services/veoApi'
import type { VeoCapabilities, VeoProject } from '../veo-studio/types'
import type { GeneratedSceneItem, GptSalesScriptItem, PromptPresetItem, VeoVideoConfig } from './types'
import type { AssetRef, ExportedVideoItem, ProductAnalysis, SalesScript, ScriptCollection } from './contracts'
import {
  resolveProductAssetsInput,
  resolveCharacterSceneInput,
  resolveGeminiAnalysisInput,
  resolveGptScriptsInput,
} from './services/graphResolver'
import {
  callGeminiAnalysis,
  callRefreshGeminiCookie,
  callCheckGeminiCookieStatus,
  callGptScriptGeneration,
  callGptPromptPreview,
  callWorkflowVideoExport,
  callExtractProfiles,
  callGenerateVoiceover,
  fetchGeminiDefaultPrompt,
  saveGeminiDefaultPrompt,
  resetGeminiSystemPrompt,
  fetchGptDefaultPrompt,
  getExportedVideoCount,
  fetchPromptPresets,
  createPromptPreset,
  updatePromptPreset,
  setDefaultPromptPreset,
  deletePromptPreset,
} from './services/workflowApi'
import { analysisNeedsLogin } from './services/analysisError'
import {
  buildClipPlans,
  DEFAULT_CLIP_DURATION_SECONDS,
  getFullScriptContent,
  isScriptCollectionStale,
  normalizeClipDuration,
} from './services/buildScenePlan'
import { useWorkflowRendering } from './hooks/useWorkflowRendering.ts'
import { runRealWorkflow } from './services/workflowRunner'
import { getWorkflowConfig, loadWorkflowConfig } from './services/workflowConfig.ts'
import { durationOptionsFor } from './services/veoModelPolicy.ts'
import { useWorkflowState } from './hooks/useWorkflowState.ts'
import { buildVoiceoverPlan, selectCachedVoiceoverPath } from './services/workflowAudio.ts'
import { isValidWorkflowConnection } from './services/workflowGraph.ts'

interface WorkflowPageProps {
  /** false = trang đang bị ẩn (vẫn sống để giữ dữ liệu và job đang chờ). */
  active?: boolean
  setActivePage?: (page: string) => void
}

function WorkflowCanvas({ active = true, setActivePage }: WorkflowPageProps) {
  const [activeTab, setActiveTab] = useState<CanvasTabId>(() => restoreTab(localStorage.getItem(CANVAS_TAB_KEY)))
  const changeTab = useCallback((tab: CanvasTabId) => {
    setActiveTab(tab)
    localStorage.setItem(CANVAS_TAB_KEY, tab)
  }, [])
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null)
  const [motionRunning, setMotionRunning] = useState(false)
  const [museRunning, setMuseRunning] = useState(false)
  const [confirm, confirmDialog] = useConfirm()
  const flow = useFlowStatus(active)

  // museRuns là Map thường (không phát sự kiện) nên hỏi định kỳ để hiện chấm "đang chạy" trên tab Muse.
  useEffect(() => {
    if (!active) return
    const read = () => setMuseRunning(museRuns.runningKeys().length > 0)
    read()
    const t = window.setInterval(read, 1500)
    return () => window.clearInterval(t)
  }, [active])
  const [edges, setEdges] = useState<Edge[]>(initialEdges)
  const { nodes, setNodes, nodesRef, captureRevision } = useWorkflowState(initialNodes, edges)
  const taskKeys = useRef(new Set<string>())
  const [configError, setConfigError] = useState<string | null>(null)
  const [configReady, setConfigReady] = useState(false)
  const [startNodeId, setStartNodeId] = useState<string>(
    () => initialNodes.find((node) => node.type === 'geminiAnalysis')?.id || initialNodes[0]?.id || '',
  )
  const [isRunning, setIsRunning] = useState(false)
  const { fitView } = useReactFlow()

  // Veo Studio Setup & Configuration state
  const [isVeoModalOpen, setIsVeoModalOpen] = useState(false)
  const [veoProjects, setVeoProjects] = useState<VeoProject[]>([])
  const [activeVeoProject, setActiveVeoProject] = useState<VeoProject | null>(null)
  const [veoCapabilities, setVeoCapabilities] = useState<VeoCapabilities | null>(null)
  const [veoVideoConfig, setVeoVideoConfig] = useState<VeoVideoConfig>({
    model: getWorkflowConfig().defaultVeoModel,
    aspectRatio: getWorkflowConfig().defaultAspectRatio,
    duration: DEFAULT_CLIP_DURATION_SECONDS,
    resolution: getWorkflowConfig().defaultResolution,
    variations: getWorkflowConfig().defaultVariations,
    voiceEnabled: true,
    keepVeoAmbient: false,
    veoAmbientVolume: 0,
    bgmEnabled: true,
    bgmVolume: 0.50,
  })

  const configLoaded = useRef(false)
  useEffect(() => {
    if (!active || configLoaded.current) return
    let alive = true
    loadWorkflowConfig(API_URL).then(config => {
      if (!alive) return
      configLoaded.current = true
      setConfigError(null)
      setNodes(nds => nds.map(node => node.type === 'gptScript'
        ? { ...node, data: { ...node.data, model: config.defaultScriptModel } } : node))
      setVeoVideoConfig(current => ({
        ...current,
        model: config.defaultVeoModel,
        aspectRatio: config.defaultAspectRatio,
        duration: config.defaultClipDurationSeconds,
        resolution: config.defaultResolution,
        variations: config.defaultVariations,
        voiceId: config.defaultVoiceId,
      }))
      setConfigReady(true)
    }).catch(error => {
      if (!alive) return
      setConfigError(error.message)
      // Local defaults remain valid for editing when the backend is temporarily unavailable.
      setConfigReady(true)
    })
    return () => {
      alive = false
    }
  }, [active, setNodes])

  // Exported video library and player modal states
  const [isLibraryOpen, setIsLibraryOpen] = useState(false)
  const [exportedCount, setExportedCount] = useState<number>(0)
  const [isImageLibraryOpen, setIsImageLibraryOpen] = useState(false)
  const [imageCount, setImageCount] = useState<number>(0)

  // Số ảnh trong Thư Viện Ảnh cho nút trên toolbar (lỗi thì bỏ qua: backend cũ chưa có API)
  useEffect(() => {
    const refresh = () =>
      getLibraryImageCount()
        .then(setImageCount)
        .catch(() => {})
    if (active) refresh()
    window.addEventListener(IMAGE_LIBRARY_CHANGED, refresh)
    return () => window.removeEventListener(IMAGE_LIBRARY_CHANGED, refresh)
  }, [active])
  const [promptPresets, setPromptPresets] = useState<PromptPresetItem[]>([])
  const [previewModalData, setPreviewModalData] = useState<{
    isOpen: boolean
    videoUrl: string
    referenceVideoUrl?: string | null
    title?: string
    prompt?: string
  } | null>(null)
  const [videoPickerState, setVideoPickerState] = useState<{
    isOpen: boolean
    nodeId: string
    sceneIndex: number
  } | null>(null)

  // Muse Canvas xuất video hoàn chỉnh -> cập nhật số đếm Thư Viện Video
  useEffect(() => {
    const refresh = () => {
      getExportedVideoCount().then(setExportedCount).catch(() => {})
    }
    if (active) refresh()
    window.addEventListener(VIDEO_LIBRARY_CHANGED, refresh)
    return () => window.removeEventListener(VIDEO_LIBRARY_CHANGED, refresh)
  }, [active])

  // Chỉ thị mặc định của node ChatGPT / Gemini (chỉ điền vào ô đang trống)
  const loadDefaultPrompts = useCallback(() => {
    fetchPromptPresets()
      .then((presets) => {
        if (presets && presets.length > 0) {
          setPromptPresets(presets)
          const defaultPreset = presets.find((p) => p.is_default) || presets[0]
          setNodes((nds) =>
            nds.map((n) => {
              if (n.type === 'gptScript' && !n.data?.prompt) {
                return {
                  ...n,
                  data: {
                    ...n.data,
                    selectedPresetId: defaultPreset.id,
                    contentMode: defaultPreset.content_mode,
                    prompt: defaultPreset.prompt,
                  },
                }
              }
              return n
            })
          )
        }
      })
      .catch(console.warn)

    fetch(`${API_URL}/api/workflow/prompts/gemini`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.prompt) {
          setNodes((nds) =>
            nds.map((n) => {
              if (n.type === 'geminiAnalysis' && !n.data?.prompt) {
                return { ...n, data: { ...n.data, prompt: data.prompt } }
              }
              return n
            })
          )
        }
      })
      .catch((err) => console.warn('Could not load Gemini prompt from Backend:', err))
  }, [setNodes])

  // Nạp khi mở trang; lần trước lỗi (máy chủ nội bộ chưa lên) thì quay lại trang sẽ nạp tiếp
  const hasPresets = promptPresets.length > 0
  useEffect(() => {
    if (active && !hasPresets) loadDefaultPrompts()
  }, [active, hasPresets, loadDefaultPrompts])

  // Nhạc nền mặc định
  useEffect(() => {
    fetch(`${API_URL}/api/bgm`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (Array.isArray(data) && data.length > 0) {
          setVeoVideoConfig((prev) => ({
            ...prev,
            bgmTrackIds: prev.bgmTrackIds && prev.bgmTrackIds.length > 0 ? prev.bgmTrackIds : [data[0].track_id],
          }))
        }
      })
      .catch(() => {})
  }, [])

  const handleOpenPreviewModal = useCallback((videoUrl: string, title?: string, prompt?: string, referenceVideoUrl?: string | null) => {
    setPreviewModalData({ isOpen: true, videoUrl, referenceVideoUrl, title, prompt })
  }, [])

  const handleClosePreviewModal = useCallback(() => {
    setPreviewModalData(null)
  }, [])

  // Track connected nodes to identify loose/orphan nodes
  const connectedNodeIds = useMemo(() => {
    const set = new Set<string>()
    edges.forEach((e) => {
      set.add(e.source)
      set.add(e.target)
    })
    return set
  }, [edges])

  const orphanCount = useMemo(() => {
    return nodes.filter((n) => !connectedNodeIds.has(n.id)).length
  }, [nodes, connectedNodeIds])

  const handleCleanOrphans = useCallback(async () => {
    const ok = await confirm({
      title: `Xóa ${orphanCount} node chưa nối dây?`,
      message: 'Nội dung trong các node này sẽ mất và không hoàn tác được.',
      confirmLabel: 'Xóa',
    })
    if (ok) setNodes((nds) => nds.filter((n) => connectedNodeIds.has(n.id)))
  }, [confirm, connectedNodeIds, orphanCount])

  const handleSetStartNode = useCallback((nodeId: string) => {
    setStartNodeId(nodeId)
  }, [])


  const nodeTypes = useMemo(
    () => ({
      productAssets: ProductAssetsNode,
      characterScene: CharacterSceneNode,
      geminiAnalysis: GeminiAnalysisNode,
      gptScript: GptScriptNode,
      veoFlowStudio: VeoFlowStudioNode,
      sceneVideo: SceneVideoNode,
      exportTimeline: ExportTimelineNode,
    }),
    []
  )

  const edgeTypes = useMemo(
    () => ({
      removable: RemovableEdge,
    }),
    []
  )

  // Delete an edge by ID
  const handleDeleteEdge = useCallback((edgeId: string) => {
    setEdges((eds) => eds.filter((e) => e.id !== edgeId))
  }, [])

  // Delete a node by ID (and all its connected edges)
  const handleDeleteNode = useCallback((nodeId: string) => {
    setNodes((nds) => {
      const remaining = nds.filter((n) => n.id !== nodeId)
      setStartNodeId((currentStartId) => {
        if (currentStartId === nodeId) {
          return remaining.find((n) => n.type === 'productAssets')?.id || remaining[0]?.id || ''
        }
        return currentStartId
      })
      return remaining
    })
    setEdges((eds) => eds.filter((e) => e.source !== nodeId && e.target !== nodeId))
  }, [])

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setNodes((nds) => applyNodeChanges(changes, nds)),
    []
  )

  const onEdgesChange = useCallback(
    (changes: EdgeChange[]) => setEdges((eds) => applyEdgeChanges(changes, eds)),
    []
  )

  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target || !isValidWorkflowConnection(nodes, edges, connection)) {
        return
      }
      const getSourceColor = (sourceId: string) => {
        if (sourceId.includes('product')) return '#0d9488'
        if (sourceId.includes('gemini')) return '#4f46e5'
        if (sourceId.includes('character') || sourceId.includes('char')) return '#7c3aed'
        if (sourceId.includes('gpt')) return '#d97706'
        return '#6366f1'
      }
      setEdges((eds) =>
        addEdge(
          {
            ...connection,
            type: 'removable',
            animated: true,
            style: { stroke: getSourceColor(connection.source), strokeWidth: 2.5, strokeDasharray: '4 4' },
            data: { onDeleteEdge: handleDeleteEdge },
          },
          eds
        )
      )
    },
    [edges, handleDeleteEdge, nodes]
  )

  // Update product image slot inside productAssets node
  const handleProductImageChange = useCallback((nodeId: string, index: number, value: string | null, asset?: AssetRef | null) => {
    setNodes((nds) =>
      nds.map((node) => {
        if (node.id === nodeId) {
          const prevImages = ((node.data?.images as (string | null)[]) || [null, null, null]).slice()
          prevImages[index] = value
          const prevAssets = ((node.data?.assets as (AssetRef | null)[]) || [null, null, null]).slice()
          if (asset !== undefined) {
            prevAssets[index] = asset
          } else {
            prevAssets[index] = null
          }
          return {
            ...node,
            data: {
              ...node.data,
              images: prevImages,
              assets: prevAssets,
            },
          }
        }
        return node
      })
    )
  }, [])

  // Update character & scene images
  const handleCharacterSceneChange = useCallback(
    (nodeId: string, key: 'modelImage' | 'sceneImage', value: string | null, asset?: AssetRef | null) => {
      setNodes((nds) =>
        nds.map((node) => {
          if (node.id === nodeId) {
            const assetKey = key === 'modelImage' ? 'modelAsset' : 'sceneAsset'
            return {
              ...node,
              data: {
                ...node.data,
                [key]: value,
                [assetKey]: asset ?? null,
              },
            }
          }
          return node
        })
      )
    },
    []
  )

  // Update character & scene canonical profiles (English)
  const handleCharacterSceneProfileChange = useCallback(
    (nodeId: string, key: 'characterProfile' | 'sceneProfile', value: string) => {
      setNodes((nds) =>
        nds.map((node) => {
          if (node.id === nodeId) {
            return {
              ...node,
              data: {
                ...node.data,
                [key]: value,
              },
            }
          }
          return node
        })
      )
    },
    []
  )

  // Auto extract profiles using AI
  const handleAutoExtractProfiles = useCallback(
    async (nodeId: string) => {
      const targetNode = nodes.find((n) => n.id === nodeId)
      if (!targetNode) return
      const modelImage = targetNode.data?.modelImage as string | null
      const sceneImage = targetNode.data?.sceneImage as string | null
      if (!modelImage && !sceneImage) {
        alert('Vui lòng tải lên ảnh người mẫu hoặc bối cảnh trước khi trích xuất profile.')
        return
      }

      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isExtractingProfile: true } } : n))
      )
      const stillCurrent = captureRevision(nodeId)

      try {
        const { characterProfile, sceneProfile } = await callExtractProfiles({ modelImage, sceneImage })
        if (!stillCurrent()) return
        setNodes((nds) =>
          nds.map((n) => {
            if (n.id === nodeId) {
              return {
                ...n,
                data: {
                  ...n.data,
                  isExtractingProfile: false,
                  characterProfile: characterProfile || (n.data?.characterProfile as string) || '',
                  sceneProfile: sceneProfile || (n.data?.sceneProfile as string) || '',
                },
              }
            }
            return n
          })
        )
      } catch (err: any) {
        if (!stillCurrent()) return
        setNodes((nds) =>
          nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isExtractingProfile: false } } : n))
        )
        alert(err?.message || 'Có lỗi khi AI trích xuất profile nhân vật/bối cảnh.')
      }
    },
    [nodes, captureRevision]
  )

  // Update prompt in GPT node
  const handleGptPromptChange = useCallback((nodeId: string, val: string) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, prompt: val } } : n))
    )
  }, [])

  // Update Flow Studio active scene index
  const handleFlowStudioSelectScene = useCallback((nodeId: string, index: number) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, activeSceneIndex: index } } : n))
    )
  }, [])

  // Update Flow Studio scene prompt
  const handleFlowStudioUpdatePrompt = useCallback((nodeId: string, index: number, prompt: string) => {
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id === nodeId) {
          const prevScenes = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
          if (prevScenes[index]) {
            prevScenes[index] = { ...prevScenes[index], prompt }
          }
          return { ...n, data: { ...n.data, scenes: prevScenes } }
        }
        return n
      })
    )
  }, [])

  // Thời lượng là cấu hình chung để prompt GPT và toàn bộ clip luôn nhất quán.
  const handleFlowStudioUpdateDuration = useCallback((nodeId: string, _index: number, durationSec: number) => {
    setVeoVideoConfig((current) => ({ ...current, duration: durationSec }))
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id === nodeId) {
          const clips = ((n.data?.scenes as GeneratedSceneItem[]) || []).map((clip) => ({
            ...clip,
            durationSec,
          }))
          return {
            ...n,
            data: {
              ...n.data,
              videoConfig: { ...(n.data?.videoConfig as VeoVideoConfig | undefined), duration: durationSec },
              scenes: clips,
            },
          }
        }
        return n
      })
    )
  }, [])

  // Project Flow và cấu hình Veo: tải lại mỗi lần trang hiện (có thể đã đổi ở Veo Studio / Cài đặt)
  useEffect(() => {
    if (!active) return
    veoApi.getProjects().then(setVeoProjects).catch(console.warn)
    veoApi.getActiveProject().then(setActiveVeoProject).catch(console.warn)
    veoApi.getCapabilities().then(setVeoCapabilities).catch(console.warn)
  }, [active])

  const handleSelectVeoProject = useCallback(async (projectId: string) => {
    try {
      const selected = await veoApi.selectProject(projectId)
      setActiveVeoProject(selected)
      const list = await veoApi.getProjects()
      setVeoProjects(list)
    } catch (err) {
      console.error('Error selecting Veo project:', err)
    }
  }, [])

  const handleCreateVeoProject = useCallback(async (name: string) => {
    try {
      const created = await veoApi.createProject(name)
      setActiveVeoProject(created)
      const list = await veoApi.getProjects()
      setVeoProjects(list)
      return created
    } catch (err) {
      console.error('Error creating Veo project:', err)
      throw err
    }
  }, [])

  const handleMotionProjectCreated = useCallback(async (created: VeoProject) => {
    setActiveVeoProject(created)
    try {
      const list = await veoApi.getProjects()
      setVeoProjects(list)
    } catch (err) {
      console.error('Project Motion Control đã tạo nhưng chưa tải lại được danh sách:', err)
    }
  }, [])

  const handleDeleteVeoProject = useCallback(async (projectId: string) => {
    try {
      await veoApi.deleteProject(projectId)
      if (activeVeoProject?.id === projectId) {
        setActiveVeoProject(null)
      }
      const list = await veoApi.getProjects()
      setVeoProjects(list)
    } catch (err) {
      console.error('Error deleting Veo project:', err)
    }
  }, [activeVeoProject])

  // Đẩy toàn bộ kịch bản vào các clip Flow theo ánh xạ 1:1.
  const handleApplyAllGptScriptsToVeo = useCallback((sourceGptNodeId?: string) => {
    setNodes((nds) => {
      const gptNode = sourceGptNodeId ? nds.find((n) => n.id === sourceGptNodeId) : nds.find((n) => n.type === 'gptScript')
      const scripts = (gptNode?.data?.salesScripts as GptSalesScriptItem[]) || []
      if (scripts.length === 0) {
        alert('⚠️ Chưa có kịch bản nào từ ChatGPT! Vui lòng nhấn "Sinh Kịch Bản" trước.')
        return nds
      }

      // Tìm node flow studio đích: ưu tiên qua edge nối từ gptNode
      const outgoingEdges = gptNode ? edges.filter((e) => e.source === gptNode.id) : []
      const targetFlow = nds.find((n) => outgoingEdges.some((e) => e.target === n.id && n.type === 'veoFlowStudio')) || nds.find((n) => n.type === 'veoFlowStudio')
      const targetFlowId = targetFlow?.id

      const flowConfig = (targetFlow?.data?.videoConfig as VeoVideoConfig) || veoVideoConfig
      const clipDuration = normalizeClipDuration(flowConfig.duration)

      const prodInput = resolveProductAssetsInput({ nodes: nds, edges, targetNodeId: gptNode?.id || '' })
      const charInput = resolveCharacterSceneInput({ nodes: nds, edges, targetNodeId: gptNode?.id || '' })

      const refAssets: AssetRef[] = [
        ...(prodInput.ok && prodInput.data ? prodInput.data.assets : []),
        ...(charInput.ok && charInput.data?.model ? [charInput.data.model] : []),
        ...(charInput.ok && charInput.data?.scene ? [charInput.data.scene] : []),
      ]

      const targetCount = scripts.length
      const clipDurations = Array.from({ length: targetCount }, () => clipDuration)

      const newClips = buildClipPlans({
        scripts: scripts as any,
        sceneConfig: {
          count: targetCount,
          durations: clipDurations,
          aspectRatio: (flowConfig.aspectRatio || '9:16') as any,
        },
        assets: refAssets,
      })

      return nds.map((n) => {
        if (targetFlowId && n.id === targetFlowId) {
          return {
            ...n,
            data: {
              ...n.data,
              scenes: newClips,
              scriptSourceStale: false,
              activeSceneIndex: 0,
              selectedGptScriptAngle: `${targetCount} kịch bản → ${targetCount} clip độc lập`,
            },
          }
        }
        return n
      })
    })
  }, [edges, veoVideoConfig])

  // Nạp riêng một kịch bản vào clip đang mở.
  const handleApplySingleScriptToCurrentScene = useCallback((scriptIdx: number, sourceGptNodeId?: string) => {
    setNodes((nds) => {
      const gptNode = sourceGptNodeId ? nds.find((n) => n.id === sourceGptNodeId) : nds.find((n) => n.type === 'gptScript')
      const scripts = (gptNode?.data?.salesScripts as GptSalesScriptItem[]) || []
      const targetScript = scripts[scriptIdx]
      if (!targetScript) return nds

      const fullPrompt = getFullScriptContent(targetScript as SalesScript)
      const outgoingEdges = gptNode ? edges.filter((e) => e.source === gptNode.id) : []
      const targetFlow = nds.find((n) => outgoingEdges.some((e) => e.target === n.id && n.type === 'veoFlowStudio')) || nds.find((n) => n.type === 'veoFlowStudio')
      const targetFlowId = targetFlow?.id
      const targetDuration = normalizeClipDuration(
        (targetFlow?.data?.videoConfig as VeoVideoConfig | undefined)?.duration ?? veoVideoConfig.duration,
      )

      return nds.map((n) => {
        if (gptNode && n.id === gptNode.id) {
          return {
            ...n,
            data: {
              ...n.data,
              activeScriptIndex: scriptIdx,
            },
          }
        }
        if (targetFlowId && n.id === targetFlowId) {
          const currentActive = typeof n.data?.activeSceneIndex === 'number' ? n.data.activeSceneIndex : 0
          const prevScenes = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
          if (prevScenes[currentActive]) {
            prevScenes[currentActive] = {
              ...prevScenes[currentActive],
              title: `${targetScript.title || targetScript.angle}`,
              prompt: fullPrompt,
              videoUrl: null,
              outputFilePath: null,
              thumbnailUrl: null,
              renderStatus: 'idle',
              renderProgress: 0,
              jobId: null,
              errorMessage: null,
              isRendering: false,
            }
          }
          return {
            ...n,
            data: {
              ...n.data,
              scenes: prevScenes,
              scriptSourceStale: false,
              selectedGptScriptAngle: targetScript.angle,
            },
          }
        }
        return n
      })
    })
  }, [edges, veoVideoConfig.duration])

  const handleSaveVeoConfig = useCallback((config: VeoVideoConfig) => {
    setVeoVideoConfig(config)
    setNodes((nds) =>
      nds.map((n) => {
        if (n.type === 'veoFlowStudio') {
          const previousConfig = (n.data?.videoConfig as VeoVideoConfig | undefined)
          const scriptTimingChanged = previousConfig?.duration !== config.duration
          const currentScenes = ((n.data?.scenes as GeneratedSceneItem[]) || []).map((sc) => ({
            ...sc,
            aspectRatio: config.aspectRatio || sc.aspectRatio,
            durationSec: config.duration || sc.durationSec,
          }))
          return {
            ...n,
            data: {
              ...n.data,
              videoConfig: config,
              aspectRatio: config.aspectRatio,
              resolution: config.resolution,
              scenes: currentScenes,
              scriptSourceStale: scriptTimingChanged ? true : n.data?.scriptSourceStale,
            },
          }
        }
        return n
      })
    )
  }, [])

  // Update prompt in Gemini node
  const handleGeminiPromptChange = useCallback((nodeId: string, prompt: string) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, prompt } } : n))
    )
  }, [])

  // Reset prompt to backend default
  const handleResetGeminiPrompt = useCallback((nodeId: string) => {
    fetch(`${API_URL}/api/workflow/prompts/gemini`)
      .then((r) => r.json())
      .then((data) => {
        if (data?.prompt) {
          setNodes((nds) =>
            nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, prompt: data.prompt } } : n))
          )
        }
      })
      .catch((err) => console.error(err))
  }, [])

  // Save custom Gemini prompt as permanent default
  const handleSaveGeminiDefaultPrompt = useCallback(async (nodeId: string, prompt: string) => {
    try {
      await saveGeminiDefaultPrompt(prompt)
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, prompt } } : n))
      )
    } catch (err) {
      console.error('Lỗi khi lưu prompt mặc định Gemini:', err)
      throw err
    }
  }, [])

  // Reset Gemini prompt to system factory default
  const handleResetGeminiSystemPrompt = useCallback(async (nodeId: string) => {
    try {
      const prompt = await resetGeminiSystemPrompt()
      if (prompt) {
        setNodes((nds) =>
          nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, prompt } } : n))
        )
      }
    } catch (err) {
      console.error('Lỗi khi khôi phục prompt gốc Gemini:', err)
      throw err
    }
  }, [])

  // Reset GPT prompt to current preset or default preset prompt
  const handleResetGptPrompt = useCallback((nodeId: string) => {
    setNodes((nds) => {
      const target = nds.find((n) => n.id === nodeId)
      const currentPreset =
        promptPresets.find((p) => p.id === target?.data?.selectedPresetId) ||
        promptPresets.find((p) => p.is_default) ||
        promptPresets[0]
      if (!currentPreset) return nds

      return nds.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              data: {
                ...n.data,
                selectedPresetId: currentPreset.id,
                contentMode: currentPreset.content_mode,
                prompt: currentPreset.prompt,
              },
            }
          : n
      )
    })
  }, [promptPresets])

  // Set default preset
  const handleSetDefaultPreset = useCallback(async (presetId: string) => {
    try {
      await setDefaultPromptPreset(presetId)
      setPromptPresets((prev) =>
        prev.map((p) => ({
          ...p,
          is_default: p.id === presetId,
        }))
      )
    } catch (err) {
      console.error('Lỗi khi đặt thể loại mặc định:', err)
    }
  }, [])

  // Select a prompt preset
  const handleSelectGptPreset = useCallback(
    (nodeId: string, presetId: string) => {
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            const preset = promptPresets.find((p) => p.id === presetId)
            return {
              ...n,
              data: {
                ...n.data,
                selectedPresetId: presetId,
                contentMode: preset ? preset.content_mode : n.data?.contentMode,
                prompt: preset?.prompt || n.data?.prompt,
              },
            }
          }
          return n
        })
      )
    },
    [promptPresets]
  )

  // Save new prompt preset
  const handleSaveAsNewPreset = useCallback(
    async (nodeId: string, name: string, contentMode: string, prompt: string) => {
      const created = await createPromptPreset(name, prompt, contentMode)
      setPromptPresets((prev) => [...prev, created])
      setNodes((nds) =>
        nds.map((n) =>
          n.id === nodeId
            ? {
                ...n,
                data: {
                  ...n.data,
                  selectedPresetId: created.id,
                  contentMode: created.content_mode,
                  prompt: created.prompt,
                },
              }
            : n
        )
      )
    },
    []
  )

  // Update existing preset
  const handleUpdatePreset = useCallback(async (nodeId: string, presetId: string, prompt: string) => {
    const sourcePreset = promptPresets.find((preset) => preset.id === presetId)
    if (sourcePreset?.is_system) {
      const created = await createPromptPreset(
        `${sourcePreset.name} (Bản chỉnh sửa)`,
        prompt,
        sourcePreset.content_mode,
        `Bản tùy chỉnh từ mẫu hệ thống ${sourcePreset.name}`,
      )
      setPromptPresets((prev) => [...prev, created])
      setNodes((nds) => nds.map((node) => node.id === nodeId
        ? {
            ...node,
            data: {
              ...node.data,
              selectedPresetId: created.id,
              contentMode: created.content_mode,
              prompt: created.prompt,
            },
          }
        : node))
      return
    }
    const updated = await updatePromptPreset(presetId, { prompt })
    setPromptPresets((prev) => prev.map((p) => (p.id === presetId ? updated : p)))
  }, [promptPresets])

  // Delete preset
  const handleDeletePreset = useCallback(async (nodeId: string, presetId: string) => {
    await deletePromptPreset(presetId)
    setPromptPresets((prev) => {
      const filtered = prev.filter((p) => p.id !== presetId)
      const fallback = filtered[0]
      if (fallback) {
        setNodes((nds) =>
          nds.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    selectedPresetId: fallback.id,
                    contentMode: fallback.content_mode,
                    prompt: fallback.prompt,
                  },
                }
              : n
          )
        )
      }
      return filtered
    })
  }, [])

  // Phân tích bằng Gemini web hoặc tài khoản ChatGPT web qua Backend API (graphResolver & workflowApi)
  const handleAnalyzeGemini = useCallback(async (nodeId: string, provider: 'gemini' | 'chatgpt' = 'gemini') => {
    if (!configReady || taskKeys.current.has(nodeId)) return
    const targetNode = nodes.find((n) => n.id === nodeId)
    const promptToSend = (targetNode?.data?.prompt as string) || ''

    const productRes = resolveProductAssetsInput({
      nodes,
      edges,
      targetNodeId: nodeId,
    })

    if (!productRes.ok || !productRes.data || productRes.data.rawImages.length === 0) {
      const errMsg = productRes.error || 'Vui lòng nạp ít nhất 1 ảnh sản phẩm để phân tích.'
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isAnalyzing: false, analysisError: errMsg } } : n))
      )
      return
    }

    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isAnalyzing: true, analysisError: null, analysisNeedsLogin: false } } : n))
    )

    const stillCurrent = captureRevision(nodeId)
    taskKeys.current.add(nodeId)
    try {
      const data = await callGeminiAnalysis(productRes.data.rawImages, promptToSend, provider)
      if (!stillCurrent()) return
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            return {
              ...n,
              data: {
                ...n.data,
                isAnalyzing: false,
                analysisResult: data,
                providerUsed: data.providerUsed || provider,
                analysisError: null,
                analysisNeedsLogin: false,
              },
            }
          }
          return n
        })
      )
    } catch (err: any) {
      if (!stillCurrent()) return
      console.warn('Analysis error (đã hiện trên node):', err)
      const errMsg = err?.message || `Có lỗi xảy ra khi phân tích bằng ${provider}`
      const needsLogin = analysisNeedsLogin(err)
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isAnalyzing: false, analysisError: errMsg, analysisNeedsLogin: needsLogin } } : n))
      )
    } finally {
      taskKeys.current.delete(nodeId)
    }
  }, [nodes, edges, configReady, captureRevision])

  // Làm mới cookie Gemini ngầm và tự động retry phân tích ngay lập tức
  const handleRefreshGeminiCookie = useCallback(async (nodeId: string) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isRefreshingCookie: true, analysisError: null } } : n))
    )
    try {
      await callRefreshGeminiCookie()
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isRefreshingCookie: false, cookieValid: true } } : n))
      )
      // Tự động retry phân tích với cookie mới!
      await handleAnalyzeGemini(nodeId, 'gemini')
    } catch (err: any) {
      const errMsg = err?.message || 'Làm mới cookie Gemini thất bại'
      // Làm mới cookie hỏng: vẫn là chuyện đăng nhập → giữ nút "Làm mới tài khoản Gemini" để thử lại.
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isRefreshingCookie: false, analysisError: errMsg, analysisNeedsLogin: true } } : n))
      )
    }
  }, [handleAnalyzeGemini])


  const handlePreviewGptPrompt = useCallback(async (nodeId: string) => {
    const gptNode = nodes.find((node) => node.id === nodeId)
    if (!gptNode) throw new Error('Không tìm thấy node kịch bản.')

    const geminiRes = resolveGeminiAnalysisInput({ nodes, edges, targetNodeId: nodeId })
    const productRes = resolveProductAssetsInput({ nodes, edges, targetNodeId: nodeId })
    const charSceneRes = resolveCharacterSceneInput({ nodes, edges, targetNodeId: nodeId })
    const outgoingFlowEdges = edges.filter((edge) => edge.source === nodeId)
    const targetFlowNode = nodes.find((node) =>
      outgoingFlowEdges.some((edge) => edge.target === node.id && node.type === 'veoFlowStudio')
    )
    const targetFlowConfig = targetFlowNode?.data?.videoConfig as VeoVideoConfig | undefined
    const clipDurationSeconds = normalizeClipDuration(targetFlowConfig?.duration ?? veoVideoConfig.duration)
    const gptData = (gptNode.data || {}) as Record<string, any>

    return callGptPromptPreview({
      images: productRes.ok && productRes.data ? productRes.data.rawImages : [],
      productAnalysis: geminiRes.ok ? geminiRes.data : undefined,
      assets: charSceneRes.data,
      scriptConfig: {
        count: typeof gptData.requestedCount === 'number' ? gptData.requestedCount : 3,
        batchSize: 8,
        contentMode: gptData.contentMode || 'custom',
        storyMode: gptData.storyMode || 'sequential',
        platform: 'auto',
        characterProfile: charSceneRes.data?.characterProfile,
        sceneProfile: charSceneRes.data?.sceneProfile,
        clipDurationSeconds,
      },
      promptTemplate: String(gptData.prompt || ''),
      model: String(gptData.model || getWorkflowConfig().defaultScriptModel),
    })
  }, [nodes, edges, veoVideoConfig.duration])

  // Trigger GPT Script generation via Backend API (Sử dụng graphResolver & Object payload)
  const handleGenerateGptScript = useCallback(async (nodeId: string) => {
    if (taskKeys.current.has(nodeId)) return
    const gptNode = nodes.find((n) => n.id === nodeId)
    const promptToSend = (gptNode?.data?.prompt as string) || ''
    const modelToSend = (gptNode?.data?.model as string) || getWorkflowConfig().defaultScriptModel

    // 1. Lấy kết quả Gemini phân tích qua graphResolver (KHÔNG hardcode node ID)
    const geminiRes = resolveGeminiAnalysisInput({
      nodes,
      edges,
      targetNodeId: nodeId,
    })

    // 2. Lấy ảnh sản phẩm từ node Products qua graphResolver
    const prodRes = resolveProductAssetsInput({
      nodes,
      edges,
      targetNodeId: nodeId,
    })

    // 3. Lấy bối cảnh & nhân vật (nếu có)
    const charSceneRes = resolveCharacterSceneInput({
      nodes,
      edges,
      targetNodeId: nodeId,
    })

    if (!prodRes.ok || !prodRes.data || prodRes.data.rawImages.length === 0) {
      const errMsg = 'Khối ChatGPT cần kết nối với khối Ảnh Sản Phẩm và tải lên ít nhất 1 ảnh.'
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isGenerating: false, scriptError: errMsg } } : n))
      )
      return
    }

    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isGenerating: true, scriptError: null } } : n))
    )

    const gptData = (gptNode?.data || {}) as Record<string, any>
    const requestedCount = typeof gptData.requestedCount === 'number' ? gptData.requestedCount : 3
    const contentMode = gptData.contentMode || 'custom'
    const platform = 'auto'
    const outgoingFlowEdges = edges.filter((edge) => edge.source === nodeId)
    const targetFlowNode = nodes.find((node) =>
      outgoingFlowEdges.some((edge) => edge.target === node.id && node.type === 'veoFlowStudio')
    )
    const targetFlowConfig = targetFlowNode?.data?.videoConfig as VeoVideoConfig | undefined
    const clipDurationSeconds = normalizeClipDuration(
      targetFlowConfig?.duration ?? veoVideoConfig.duration,
    )
    const revisionChecks = [captureRevision(nodeId)]
    if (targetFlowNode) revisionChecks.push(captureRevision(targetFlowNode.id))
    const stillCurrent = () => revisionChecks.every((check) => check())
    taskKeys.current.add(nodeId)

    try {
      const gptRes = await callGptScriptGeneration({
        images: prodRes.ok && prodRes.data ? prodRes.data.rawImages : [],
        productAnalysis: geminiRes.ok ? geminiRes.data : undefined,
        assets: charSceneRes.data,
        scriptConfig: {
          count: requestedCount,
          batchSize: 8,
          contentMode: contentMode,
          storyMode: (gptData.storyMode as any) || 'sequential',
          voiceId: gptData.voiceId,
          characterProfile: charSceneRes.data?.characterProfile,
          sceneProfile: charSceneRes.data?.sceneProfile,
          platform,
          clipDurationSeconds,
        },
        promptTemplate: promptToSend,
        model: modelToSend,
      })
      if (!stillCurrent()) {
        setNodes((nds) => nds.map((n) => n.id === nodeId ? { ...n, data: { ...n.data, isGenerating: false } } : n))
        return
      }

      let newClips: GeneratedSceneItem[] | null = null
      if (targetFlowNode && gptRes.scripts?.length > 0) {
        const prodInput = resolveProductAssetsInput({ nodes, edges, targetNodeId: targetFlowNode.id })
        const charInput = resolveCharacterSceneInput({ nodes, edges, targetNodeId: targetFlowNode.id })
        const refAssets: AssetRef[] = [
          ...(prodInput.ok && prodInput.data ? prodInput.data.assets : []),
          ...(charInput.ok && charInput.data?.model ? [charInput.data.model] : []),
          ...(charInput.ok && charInput.data?.scene ? [charInput.data.scene] : []),
        ]
        const targetCount = gptRes.scripts.length
        const clipDurations = Array.from({ length: targetCount }, () => clipDurationSeconds)
        newClips = buildClipPlans({
          scripts: gptRes.scripts,
          sceneConfig: {
            count: targetCount,
            durations: clipDurations,
            aspectRatio: (targetFlowConfig?.aspectRatio || '9:16') as any,
            storyMode: gptData.storyMode === 'independent' ? 'independent' : 'sequential',
          },
          assets: refAssets,
        })
      }

      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            return {
              ...n,
              data: {
                ...n.data,
                isGenerating: false,
                salesScripts: gptRes.scripts,
                scriptCollection: gptRes.collection,
                rawOutput: gptRes.rawText,
                activeScriptIndex: 0,
                scriptError: null,
              },
            }
          }
          if (targetFlowNode && n.id === targetFlowNode.id && newClips) {
            return {
              ...n,
              data: {
                ...n.data,
                scenes: newClips,
                scriptSourceStale: false,
                activeSceneIndex: 0,
                selectedGptScriptAngle: `${gptRes.scripts.length} kịch bản → ${gptRes.scripts.length} clip ${gptData.storyMode === 'independent' ? 'độc lập' : 'liên hoàn'}`,
              },
            }
          }
          return n
        })
      )
    } catch (err: any) {
      if (!stillCurrent()) {
        setNodes((nds) => nds.map((n) => n.id === nodeId ? { ...n, data: { ...n.data, isGenerating: false } } : n))
        return
      }
      console.error('GPT Script generation error:', err)
      const errMsg = err?.message || 'Có lỗi xảy ra khi tạo kịch bản bằng ChatGPT'
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isGenerating: false, scriptError: errMsg } } : n))
      )
    } finally {
      taskKeys.current.delete(nodeId)
    }
  }, [nodes, edges, veoVideoConfig.duration, captureRevision])

  // Toggle Frame Continuity (🔗 Nối tiếp từ End Frame Clip trước)
  const handleToggleChainFrames = useCallback((nodeId: string, sceneIndex: number, enabled: boolean) => {
    setNodes((nds) =>
      nds.map((n) => {
        if (n.id === nodeId) {
          const scs = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
          if (scs[sceneIndex]) {
            scs[sceneIndex] = {
              ...scs[sceneIndex],
              chainFromPrevious: enabled,
            }
          }
          return { ...n, data: { ...n.data, scenes: scs } }
        }
        return n
      })
    )
  }, [])

  // Manual extract last frame (✂️ Cắt lại End Frame của Clip trước)
  const handleExtractSceneLastFrame = useCallback(
    async (nodeId: string, sourceSceneIndex: number) => {
      const targetSceneIndex = sourceSceneIndex + 1
      const targetNode = nodes.find((n) => n.id === nodeId)
      const scenes = (targetNode?.data?.scenes as GeneratedSceneItem[]) || []
      const prevScene = scenes[sourceSceneIndex]
      const targetScene = scenes[targetSceneIndex]

      if (!prevScene) return
      const videoIdOrPath = prevScene.outputFilePath || prevScene.videoUrl
      if (!videoIdOrPath) {
        alert(`⚠️ Clip #${sourceSceneIndex + 1} chưa được tạo video! Vui lòng render Clip #${sourceSceneIndex + 1} trước.`)
        return
      }
      const stillCurrent = captureRevision(nodeId)

      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            const scs = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
            if (scs[targetSceneIndex]) {
              scs[targetSceneIndex] = { ...scs[targetSceneIndex], isExtractingFrame: true }
            }
            return { ...n, data: { ...n.data, scenes: scs } }
          }
          return n
        })
      )

      try {
        const frameRes = await veoApi.extractLastFrame(videoIdOrPath)
        if (!stillCurrent()) return
        if (frameRes.ok) {
          const previewUrl = veoApi.getImageFileUrl(frameRes.image_id)
          setNodes((nds) =>
            nds.map((n) => {
              if (n.id === nodeId) {
                const scs = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
                if (scs[targetSceneIndex]) {
                  scs[targetSceneIndex] = {
                    ...scs[targetSceneIndex],
                    startFramePath: frameRes.file_path,
                    startFramePreviewUrl: previewUrl,
                    chainFromPrevious: true,
                    isExtractingFrame: false,
                  }
                }
                return { ...n, data: { ...n.data, scenes: scs } }
              }
              return n
            })
          )
          return { ok: true, filePath: frameRes.file_path, previewUrl }
        } else {
          throw new Error('Không trích xuất được frame cuối từ video')
        }
      } catch (err: any) {
        if (!stillCurrent()) return
        setNodes((nds) =>
          nds.map((n) => {
            if (n.id === nodeId) {
              const scs = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
              if (scs[targetSceneIndex]) {
                scs[targetSceneIndex] = { ...scs[targetSceneIndex], isExtractingFrame: false }
              }
              return { ...n, data: { ...n.data, scenes: scs } }
            }
            return n
          })
        )
        alert(`Lỗi trích xuất frame cuối của Clip #${sourceSceneIndex + 1}: ${err?.message || err}`)
        return { ok: false, error: err?.message }
      }
    },
    [nodes, captureRevision]
  )

  const { handleRenderFlowScene, handleRenderAllFlowScenes } = useWorkflowRendering({
    nodesRef, edges, project: activeVeoProject, config: veoVideoConfig, ready: configReady,
    setNodes, captureRevision, onCompleted: () => setExportedCount(count => count + 1),
  })

  // Gán trực tiếp clip Veo có sẵn từ thư viện vào một phân cảnh Flow Studio
  const handleAssignVideoToScene = useCallback(
    async (nodeId: string, sceneIndex: number, clip: ExportedVideoItem) => {
      const clipDuration = clip.durationSec && clip.durationSec > 0
        ? clip.durationSec
        : getWorkflowConfig().defaultClipDurationSeconds
      const clipPath = clip.filePath || clip.videoUrl

      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            const scs = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
            if (scs[sceneIndex]) {
              scs[sceneIndex] = {
                ...scs[sceneIndex],
                videoUrl: clip.videoUrl,
                outputFilePath: clip.filePath,
                durationSec: clipDuration,
                isRendering: false,
                renderProgress: 100,
              }
            }
            return { ...n, data: { ...n.data, scenes: scs } }
          }
          return n
        })
      )
      const stillCurrent = captureRevision(nodeId)

      // Tự động kiểm tra và trích xuất frame cuối cho clip tiếp theo nếu clip sau bật nối tiếp
      const targetNode = nodes.find((n) => n.id === nodeId)
      const scenes = (targetNode?.data?.scenes as GeneratedSceneItem[]) || []
      const nextSceneIndex = sceneIndex + 1

      if (clipPath && nextSceneIndex < scenes.length) {
        const nextScene = scenes[nextSceneIndex]
        if (nextScene && nextScene.chainFromPrevious !== false) {
          try {
            const autoFrameRes = await veoApi.extractLastFrame(clipPath)
            if (autoFrameRes.ok && stillCurrent()) {
              const nextPreviewUrl = veoApi.getImageFileUrl(autoFrameRes.image_id)
              setNodes((nds) =>
                nds.map((n) => {
                  if (n.id === nodeId) {
                    const scs = ((n.data?.scenes as GeneratedSceneItem[]) || []).slice()
                    if (scs[nextSceneIndex]) {
                      scs[nextSceneIndex] = {
                        ...scs[nextSceneIndex],
                        startFramePath: autoFrameRes.file_path,
                        startFramePreviewUrl: nextPreviewUrl,
                      }
                    }
                    return { ...n, data: { ...n.data, scenes: scs } }
                  }
                  return n
                })
              )
            }
          } catch (frameErr) {
            console.warn('Tự động trích xuất frame từ clip thư viện cho cảnh kế tiếp thất bại:', frameErr)
          }
        }
      }
    },
    [nodes, captureRevision]
  )

  // Export complete stitched video in Flow Studio (Sử dụng backend FFmpeg concat)
  const handleExportFlowVideo = useCallback(async (nodeId: string) => {
    const targetNode = nodes.find((n) => n.id === nodeId)
    const scenes = (targetNode?.data?.scenes as GeneratedSceneItem[]) || []

    const completedScenes = scenes.filter((s) => Boolean((s.outputFilePath || s.videoUrl)?.trim()))
    const validVideoPaths = completedScenes
      .map((s) => s.outputFilePath || s.videoUrl)
      .filter((p): p is string => Boolean(p && p.trim()))

    if (validVideoPaths.length < 2) {
      alert('⚠️ Chưa thể ghép video! Cần ít nhất 2 clip đã tạo thành công trước khi ghép.')
      return
    }
    const stillCurrent = captureRevision(nodeId)

    let currentProg = 12
    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isExporting: true, exportProgress: currentProg } } : n))
    )

    const interval = setInterval(() => {
      currentProg = Math.min(currentProg + Math.floor(Math.random() * 8 + 4), 92)
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, exportProgress: currentProg } } : n))
      )
    }, 700)

    const abortExport = () => {
      clearInterval(interval)
      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isExporting: false, exportProgress: 0 } } : n))
      )
    }

    try {
      const voiceEnabled = veoVideoConfig?.voiceEnabled !== false
      const incomingEdges = edges.filter((e) => e.target === nodeId)
      const sourceGptNode = nodes.find((n) => incomingEdges.some((e) => e.source === n.id && n.type === 'gptScript'))
      const gptScripts = (sourceGptNode?.data?.salesScripts as GptSalesScriptItem[]) || []
      const voiceId = veoVideoConfig?.voiceId || (targetNode?.data?.voiceId as string) || getWorkflowConfig().defaultVoiceId
      let voiceoverAudioPath: string | undefined

      if (voiceEnabled) {
        const filterToCompleted = completedScenes.length >= 2 && completedScenes.length < scenes.length
        const voicePlan = buildVoiceoverPlan(scenes, voiceId, filterToCompleted, gptScripts)
        voiceoverAudioPath = selectCachedVoiceoverPath(true, voicePlan.signature, targetNode?.data || {})
        if (!voiceoverAudioPath) {
          const voRes = await callGenerateVoiceover({
            voiceId,
            scripts: voicePlan.texts,
            combineAll: true,
          })
          voiceoverAudioPath = voRes.combinedFilePath || voRes.combinedAudioUrl || undefined
          if (!voiceoverAudioPath) {
            throw new Error('Dịch vụ voiceover không trả về file âm thanh hợp lệ.')
          }
          if (!stillCurrent()) {
            abortExport()
            return
          }
          setNodes((nds) =>
            nds.map((n) =>
              n.id === nodeId
                ? {
                    ...n,
                    data: {
                      ...n.data,
                      voiceId,
                      voiceoverSignature: voicePlan.signature,
                      voiceoverUrl: voRes.combinedAudioUrl,
                      voiceoverFilePath: voRes.combinedFilePath,
                      voiceoverDurationSec: voRes.totalDurationSec,
                    },
                  }
                : n
            )
          )
        }
      }

      const mixOriginalAudio = veoVideoConfig?.keepVeoAmbient === true
      const veoAmbientVolume = mixOriginalAudio ? (veoVideoConfig?.veoAmbientVolume ?? 0.10) : 0
      if (!stillCurrent()) {
        abortExport()
        return
      }
      let bgmTrackIds = veoVideoConfig?.bgmEnabled !== false ? (veoVideoConfig?.bgmTrackIds || []) : []
      if (veoVideoConfig?.bgmEnabled !== false && bgmTrackIds.length === 0) {
        try {
          const bgmRes = await fetch(`${API_URL}/api/bgm`)
          if (bgmRes.ok) {
            const bgmData = await bgmRes.json()
            if (Array.isArray(bgmData) && bgmData.length > 0) {
              bgmTrackIds = [bgmData[0].track_id]
            }
          }
        } catch (e) {
          console.warn('Không thể tự động nạp BGM mặc định:', e)
        }
      }
      const bgmVolume = veoVideoConfig?.bgmVolume ?? 0.10

      const res = await callWorkflowVideoExport(
        validVideoPaths,
        undefined,
        undefined,
        voiceoverAudioPath,
        mixOriginalAudio,
        bgmTrackIds,
        bgmVolume,
        veoAmbientVolume
      )
      if (!stillCurrent()) {
        abortExport()
        return
      }
      clearInterval(interval)
      setExportedCount((prev) => prev + 1)
      setNodes((nds) =>
        nds.map((n) => {
          if (n.id === nodeId) {
            return {
              ...n,
              data: {
                ...n.data,
                isExporting: false,
                exportProgress: 100,
                finalVideoUrl: res.finalVideoUrl,
              },
            }
          }
          return n
        })
      )
    } catch (err: any) {
      abortExport()
      console.error('Export video error:', err)
      alert(err?.message || 'Có lỗi xảy ra khi xuất video hoàn chỉnh bằng FFmpeg.')
    }
  }, [nodes, edges, veoVideoConfig, captureRevision])

  // Generate voiceover from VieNeu-TTS for Flow Studio
  const handleGenerateFlowVoiceover = useCallback(
    async (nodeId: string) => {
      const targetNode = nodes.find((n) => n.id === nodeId)
      if (!targetNode) return

      // Find incoming GPT node to extract voiceover scripts & voiceId
      const incomingEdges = edges.filter((e) => e.target === nodeId)
      const sourceGptNode = nodes.find((n) => incomingEdges.some((e) => e.source === n.id && n.type === 'gptScript'))
      const voiceId = (sourceGptNode?.data?.voiceId as string) || (targetNode.data?.voiceId as string) || getWorkflowConfig().defaultVoiceId

      const gptScripts = (sourceGptNode?.data?.salesScripts as GptSalesScriptItem[]) || []
      const scenes = (targetNode.data?.scenes as GeneratedSceneItem[]) || []
      const stillCurrent = captureRevision(nodeId)

      const completedScenes = scenes.filter((s) => Boolean((s.outputFilePath || s.videoUrl)?.trim()))
      const filterToCompleted = completedScenes.length >= 2 && completedScenes.length < scenes.length
      let voicePlan: ReturnType<typeof buildVoiceoverPlan>
      try {
        voicePlan = buildVoiceoverPlan(scenes, voiceId, filterToCompleted, gptScripts)
      } catch (error: any) {
        alert(error?.message || 'Chưa có nội dung voiceover để tạo giọng đọc.')
        return
      }

      setNodes((nds) =>
        nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isGeneratingVoiceover: true } } : n))
      )

      try {
        const res = await callGenerateVoiceover({
          voiceId,
          scripts: voicePlan.texts,
          combineAll: true,
        })
        if (!res.combinedFilePath && !res.combinedAudioUrl) {
          throw new Error('Dịch vụ voiceover không trả về file âm thanh hợp lệ.')
        }
        if (!stillCurrent()) return
        setNodes((nds) =>
          nds.map((n) => {
            if (n.id === nodeId) {
              return {
                ...n,
                data: {
                  ...n.data,
                  isGeneratingVoiceover: false,
                  voiceId,
                  voiceoverSignature: voicePlan.signature,
                  voiceoverUrl: res.combinedAudioUrl,
                  voiceoverFilePath: res.combinedFilePath,
                  voiceoverDurationSec: res.totalDurationSec,
                },
              }
            }
            return n
          })
        )
      } catch (err: any) {
        setNodes((nds) =>
          nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, isGeneratingVoiceover: false } } : n))
        )
        alert(err?.message || 'Có lỗi khi tạo giọng đọc từ VieNeu-TTS.')
      }
    },
    [nodes, edges, captureRevision]
  )

  const handleToggleFlowMixAudio = useCallback((nodeId: string, mix: boolean) => {
    setNodes((nds) =>
      nds.map((n) => (n.id === nodeId ? { ...n, data: { ...n.data, mixOriginalAudio: mix } } : n))
    )
  }, [])

  // Add a new node dynamically
  const handleAddNode = useCallback(
    (type: 'productAssets' | 'characterScene' | 'geminiAnalysis' | 'gptScript' | 'veoFlowStudio' | 'sceneVideo' | 'exportTimeline') => {
      const id = `node-${type}-${Date.now()}`
      const x = 300 + Math.random() * 200
      const y = 150 + Math.random() * 150

      let newNode: Node
      if (type === 'productAssets') {
        newNode = {
          id,
          type,
          position: { x, y },
          data: {
            title: 'Sản Phẩm',
            images: [null, null, null],
          },
        }
      } else if (type === 'characterScene') {
        newNode = {
          id,
          type,
          position: { x, y },
          data: {
            title: 'Nhân Vật & Bối Cảnh',
            modelImage: null,
            sceneImage: null,
          },
        }
      } else if (type === 'geminiAnalysis') {
        newNode = {
          id,
          type,
          position: { x, y },
          data: {
            title: 'Gemini • Phân Tích',
            model: 'gemini-2.5-flash',
            provider: 'Trích xuất chi tiết & bao bì',
            analysisResult: null,
          },
        }
      } else if (type === 'gptScript') {
        newNode = {
          id,
          type,
          position: { x, y },
          data: {
            title: 'ChatGPT • Kịch Bản',
            model: getWorkflowConfig().defaultScriptModel,
            provider: 'Viết phân cảnh & lời thoại',
            prompt: '',
            requestedCount: 3,
            batchSize: 8,
            contentMode: '',
            platform: 'auto',
            salesScripts: [],
          },
        }
      } else {
        newNode = {
          id,
          type: 'veoFlowStudio',
          position: { x, y },
          data: {
            title: 'Veo AI • Tạo Video',
            model: getWorkflowConfig().defaultVeoModel,
            activeSceneIndex: 0,
            aspectRatio: '9:16',
            resolution: getWorkflowConfig().defaultResolution,
            scenes: [
              {
                sceneNumber: 1,
                title: 'Clip #1',
                prompt: '',
                durationSec: DEFAULT_CLIP_DURATION_SECONDS,
                aspectRatio: '9:16',
              },
            ],
          },
        }
      }

      setNodes((nds) => [...nds, newNode])
    },
    []
  )

  // Về sơ đồ ban đầu: xóa toàn bộ dữ liệu trên sơ đồ nên luôn hỏi trước.
  const handleResetLayout = useCallback(async () => {
    const ok = await confirm({
      title: 'Làm lại từ đầu?',
      message: 'Toàn bộ ảnh, phân tích, kịch bản và clip trên sơ đồ này sẽ bị xóa, không hoàn tác được. Video đã tạo vẫn còn trong Thư viện.',
      confirmLabel: 'Xóa và làm lại',
    })
    if (!ok) return
    setNodes(initialNodes.map((n) => (n.type === 'gptScript' ? { ...n, data: { ...n.data, model: getWorkflowConfig().defaultScriptModel } } : n)))
    setEdges(initialEdges)
    setStartNodeId(initialNodes.find((n) => n.type === 'geminiAnalysis')?.id || initialNodes[0].id)
    loadDefaultPrompts()
    setTimeout(() => {
      fitView({ duration: 600, padding: 0.1 })
    }, 50)
  }, [confirm, fitView, loadDefaultPrompts])

  // Real Workflow Execution using DAG traversal & Data Contracts
  const handleExecuteWorkflow = useCallback(async () => {
    if (isRunning) return
    const activeStartNodeId = nodes.some((n) => n.id === startNodeId)
      ? startNodeId
      : (nodes.find((n) => n.type === 'productAssets')?.id || nodes[0]?.id)
    if (!activeStartNodeId) {
      alert('⚠️ Không tìm thấy khối khả dụng trên bảng làm việc để bắt đầu.')
      return
    }
    setIsRunning(true)
    try {
      await runRealWorkflow({
        startNodeId: activeStartNodeId,
        nodes,
        edges,
        callbacks: {
          onNodeStateChange: (nodeId, patch) => {
            setNodes((prevNodes) =>
              prevNodes.map((n) =>
                n.id === nodeId
                  ? { ...n, data: { ...n.data, ...patch } }
                  : n
              )
            )
          },
          onError: (nodeId, errMsg) => {
            const targetNode = nodes.find((n) => n.id === nodeId)
            const nodeTitle = (targetNode?.data?.title as string) || nodeId
            alert(`⚠️ Lỗi tại khối [${nodeTitle}]:\n${errMsg}`)
          },
          onSuccess: () => {
            console.log('Workflow execution completed successfully.')
          },
        },
      })
    } catch (err: any) {
      alert(err?.message || 'Có lỗi xảy ra khi chạy workflow.')
    } finally {
      setIsRunning(false)
    }
  }, [isRunning, startNodeId, nodes, edges])

  // Attach handlers to nodes (onDelete, onChangeImage, onChange, onSetStartNode, etc.)
  const nodesWithHandlers = useMemo(() => {
    return nodes.map((node) => {
      const isStartNode = node.id === startNodeId
      const isOrphan = !connectedNodeIds.has(node.id)
      const baseData = {
        ...node.data,
        isStartNode,
        isOrphan,
        onSetStartNode: () => handleSetStartNode(node.id),
        onDelete: () => handleDeleteNode(node.id),
      }
      if (node.type === 'productAssets') {
        return {
          ...node,
          data: {
            ...baseData,
            onChangeImage: (idx: number, url: string | null, asset?: AssetRef) =>
              handleProductImageChange(node.id, idx, url, asset),
          },
        }
      }
      if (node.type === 'characterScene') {
        return {
          ...node,
          data: {
            ...baseData,
            onChange: (key: 'modelImage' | 'sceneImage', val: string | null, asset?: AssetRef) =>
              handleCharacterSceneChange(node.id, key, val, asset),
            onChangeProfile: (key: 'characterProfile' | 'sceneProfile', val: string) =>
              handleCharacterSceneProfileChange(node.id, key, val),
            onAutoExtractProfile: () => handleAutoExtractProfiles(node.id),
          },
        }
      }
      if (node.type === 'geminiAnalysis') {
        const prodRes = resolveProductAssetsInput({ nodes, edges, targetNodeId: node.id })
        const isConnectedToImages = prodRes.ok
        const connectedProductImages = prodRes.ok && prodRes.data ? prodRes.data.rawImages : []

        return {
          ...node,
          data: {
            ...baseData,
            isConnectedToImages,
            hasImageWire: edges.some((e) => e.target === node.id && nodes.some((n) => n.id === e.source && n.type === 'productAssets')),
            connectedImages: connectedProductImages,
            onChangePrompt: (prompt: string) => handleGeminiPromptChange(node.id, prompt),
            onResetPrompt: () => handleResetGeminiPrompt(node.id),
            onSaveDefaultPrompt: (prompt: string) => handleSaveGeminiDefaultPrompt(node.id, prompt),
            onResetSystemPrompt: () => handleResetGeminiSystemPrompt(node.id),
            onAnalyze: () => handleAnalyzeGemini(node.id, 'gemini'),
            onRefreshCookie: () => handleRefreshGeminiCookie(node.id),
            onAnalyzeChatGpt: () => handleAnalyzeGemini(node.id, 'chatgpt'),
          },
        }
      }
      if (node.type === 'gptScript') {
        const prodRes = resolveProductAssetsInput({ nodes, edges, targetNodeId: node.id })
        const connectedProductImages = prodRes.ok && prodRes.data ? prodRes.data.rawImages : []
        const outgoingFlowEdges = edges.filter((edge) => edge.source === node.id)
        const targetFlowNode = nodes.find((candidate) =>
          outgoingFlowEdges.some((edge) => edge.target === candidate.id && candidate.type === 'veoFlowStudio')
        )
        const targetFlowConfig = targetFlowNode?.data?.videoConfig as VeoVideoConfig | undefined
        const clipDurationSeconds = normalizeClipDuration(
          targetFlowConfig?.duration ?? veoVideoConfig.duration,
        )
        const scriptCollection = node.data?.scriptCollection as ScriptCollection | undefined
        const isScriptOutputStale = isScriptCollectionStale(scriptCollection, {
          count: Number(node.data?.requestedCount || 3),
          batchSize: 8,
          contentMode: (node.data?.contentMode || 'custom') as any,
          storyMode: (node.data?.storyMode || 'sequential') as any,
          platform: 'auto',
          clipDurationSeconds,
          promptTemplate: (node.data?.prompt as string) || '',
          model: (node.data?.model as string) || getWorkflowConfig().defaultScriptModel,
        })

        const geminiRes = resolveGeminiAnalysisInput({ nodes, edges, targetNodeId: node.id })
        const isGeminiConnected = edges.some(
          (edge) => edge.target === node.id && nodes.some((n) => n.id === edge.source && n.type === 'geminiAnalysis')
        )
        const hasGeminiAnalysis = geminiRes.ok && !!geminiRes.data
        const hasProductData = hasGeminiAnalysis || connectedProductImages.length > 0
        const productDataPreview =
          geminiRes.ok && geminiRes.data
            ? geminiRes.data.rawText || (geminiRes.data.features || []).join(', ') || ''
            : ''

        const defaultPreset = promptPresets.find((p) => p.is_default) || promptPresets[0]
        const selectedPresetId =
          (node.data?.selectedPresetId as string) ||
          promptPresets.find((p) => p.content_mode === node.data?.contentMode)?.id ||
          defaultPreset?.id ||
          ''

        return {
          ...node,
          data: {
            ...baseData,
            connectedImages: connectedProductImages,
            hasProductData,
            productDataPreview,
            isGeminiConnected,
            hasGeminiAnalysis,
            clipDurationSeconds,
            isScriptOutputStale,
            availablePresets: promptPresets,
            selectedPresetId,
            onSelectPreset: (presetId: string) => handleSelectGptPreset(node.id, presetId),
            onSaveAsNewPreset: (name: string, cm: string, p: string) => handleSaveAsNewPreset(node.id, name, cm, p),
            onUpdatePreset: (presetId: string, p: string) => handleUpdatePreset(node.id, presetId, p),
            onSetDefaultPreset: (presetId: string) => handleSetDefaultPreset(presetId),
            onDeletePreset: (presetId: string) => handleDeletePreset(node.id, presetId),
            onChangePrompt: (val: string) => handleGptPromptChange(node.id, val),
            onResetPrompt: () => handleResetGptPrompt(node.id),
            onPreviewPrompt: () => handlePreviewGptPrompt(node.id),
            onGenerate: () => handleGenerateGptScript(node.id),
            onChangeScriptConfig: (cfg: { count?: number; batchSize?: number; contentMode?: any; platform?: any; storyMode?: any }) => {
              setNodes((nds) =>
                nds.map((n) =>
                  n.id === node.id
                    ? {
                        ...n,
                        data: {
                          ...n.data,
                          requestedCount: typeof cfg.count === 'number' && !isNaN(cfg.count)
                            ? Math.max(1, Math.min(20, Math.round(cfg.count)))
                            : n.data?.requestedCount,
                          batchSize: cfg.batchSize ?? n.data?.batchSize,
                          contentMode: cfg.contentMode ?? n.data?.contentMode,
                          platform: cfg.platform ?? n.data?.platform,
                          storyMode: cfg.storyMode ?? n.data?.storyMode,
                        },
                      }
                    : n
                )
              )
            },
            onPushToVeo: () => handleApplyAllGptScriptsToVeo(node.id),
            onPushAllToVeo: () => handleApplyAllGptScriptsToVeo(node.id),
            onPushSingleToVeo: (idx: number) => handleApplySingleScriptToCurrentScene(idx, node.id),
          },
        }
      }
      if (node.type === 'veoFlowStudio') {
        const gptRes = resolveGptScriptsInput({ nodes, edges, targetNodeId: node.id })
        const availableGptScripts = gptRes.ok && gptRes.data ? (gptRes.data as GptSalesScriptItem[]) : []
        const sourceGptNode = nodes.find((candidate) =>
          candidate.type === 'gptScript' &&
          edges.some((edge) => edge.target === node.id && edge.source === candidate.id)
        )
        const sourceCollection = sourceGptNode?.data?.scriptCollection as ScriptCollection | undefined
        const isSourceScriptStale = sourceGptNode
          ? isScriptCollectionStale(sourceCollection, {
              count: Number(sourceGptNode.data?.requestedCount || availableGptScripts.length),
              batchSize: 8,
              contentMode: (sourceGptNode.data?.contentMode || 'custom') as any,
              storyMode: (sourceGptNode.data?.storyMode || 'sequential') as any,
              platform: 'auto',
              clipDurationSeconds: veoVideoConfig.duration,
              promptTemplate: (sourceGptNode.data?.prompt as string) || '',
              model: (sourceGptNode.data?.model as string) || getWorkflowConfig().defaultScriptModel,
            })
          : false
        // Omni 1.2: clip có ảnh tham chiếu đi Ingredients 3–15s; model khác giữ thời lượng tạo-từ-chữ như cũ.
        const durationOptions = durationOptionsFor(veoCapabilities?.profiles || [], veoVideoConfig.model,
          veoVideoConfig.aspectRatio, veoVideoConfig.resolution)

        const prodRes = resolveProductAssetsInput({ nodes, edges, targetNodeId: node.id })
        const prodNode = nodes.find(
          (n) =>
            n.type === 'productAssets' &&
            (edges.some((e) => e.target === node.id && e.source === n.id) ||
              (sourceGptNode && edges.some((e) => e.target === sourceGptNode.id && e.source === n.id)))
        )
        const productUrls = (
          prodRes.ok && prodRes.data?.rawImages?.length
            ? prodRes.data.rawImages
            : ((prodNode?.data?.images as (string | null)[]) || [])
        ).filter((u): u is string => Boolean(u && u.trim()))

        const charRes = resolveCharacterSceneInput({ nodes, edges, targetNodeId: node.id })
        const charNode = nodes.find(
          (n) =>
            n.type === 'characterScene' &&
            (edges.some((e) => e.target === node.id && e.source === n.id) ||
              (sourceGptNode && edges.some((e) => e.target === sourceGptNode.id && e.source === n.id)))
        )
        const modelUrl =
          (charRes.data?.model as any)?.previewUrl ||
          (charNode?.data?.modelAsset as any)?.previewUrl ||
          (charNode?.data?.modelImage as string) ||
          (charRes.data?.model as any)?.url ||
          null
        const sceneUrl =
          (charRes.data?.scene as any)?.previewUrl ||
          (charNode?.data?.sceneAsset as any)?.previewUrl ||
          (charNode?.data?.sceneImage as string) ||
          (charRes.data?.scene as any)?.url ||
          null

        const refImages = {
          productUrls,
          modelUrl,
          sceneUrl,
        }

        const voiceId = (sourceGptNode?.data?.voiceId as string) || (node.data?.voiceId as string) || undefined
        const voiceoverUrl = node.data?.voiceoverUrl as string | null | undefined
        const voiceoverFilePath = node.data?.voiceoverFilePath as string | null | undefined
        const voiceoverDurationSec = node.data?.voiceoverDurationSec as number | undefined
        const isGeneratingVoiceover = Boolean(node.data?.isGeneratingVoiceover)
        const mixOriginalAudio = Boolean(veoVideoConfig.keepVeoAmbient)

        return {
          ...node,
          data: {
            ...baseData,
            activeProject: activeVeoProject,
            videoConfig: veoVideoConfig,
            durationOptions: durationOptions.length > 0 ? durationOptions : [veoVideoConfig.duration],
            isSourceScriptStale,
            availableGptScripts,
            refImages,
            exportedCount,
            voiceId,
            voiceoverUrl,
            voiceoverFilePath,
            voiceoverDurationSec,
            isGeneratingVoiceover,
            mixOriginalAudio,
            onOpenVeoSetup: () => setIsVeoModalOpen(true),
            onOpenLibrary: () => setIsLibraryOpen(true),
            onOpenPreviewModal: handleOpenPreviewModal,
            onApplyGptScript: (idx: number) => handleApplySingleScriptToCurrentScene(idx),
            onApplyAllGptScripts: () => handleApplyAllGptScriptsToVeo(),
            onSelectScene: (idx: number) => handleFlowStudioSelectScene(node.id, idx),
            onUpdateScenePrompt: (idx: number, p: string) => handleFlowStudioUpdatePrompt(node.id, idx, p),
            onUpdateSceneDuration: (idx: number, d: number) => handleFlowStudioUpdateDuration(node.id, idx, d),
            onRenderScene: (idx: number) => handleRenderFlowScene(node.id, idx),
            onRenderAllScenes: () => handleRenderAllFlowScenes(node.id),
            onExtractLastFrame: (idx: number) => handleExtractSceneLastFrame(node.id, idx),
            onToggleChainFrames: (idx: number, enabled: boolean) => handleToggleChainFrames(node.id, idx, enabled),
            onGenerateVoiceover: () => handleGenerateFlowVoiceover(node.id),
            onToggleMixAudio: (mix: boolean) => handleToggleFlowMixAudio(node.id, mix),
            onExportVideo: () => handleExportFlowVideo(node.id),
            onOpenVideoPicker: (idx: number) => {
              setVideoPickerState({
                isOpen: true,
                nodeId: node.id,
                sceneIndex: idx,
              })
            },
          },
        }
      }
      return {
        ...node,
        data: baseData,
      }
    })
  }, [
    nodes,
    edges,
    startNodeId,
    connectedNodeIds,
    activeVeoProject,
    veoVideoConfig,
    veoCapabilities,
    handleProductImageChange,
    handleCharacterSceneChange,
    handleCharacterSceneProfileChange,
    handleAutoExtractProfiles,
    handleGeminiPromptChange,
    handleResetGeminiPrompt,
    handleGptPromptChange,
    handleResetGptPrompt,
    handleAnalyzeGemini,
    handleRefreshGeminiCookie,
    handlePreviewGptPrompt,
    handleGenerateGptScript,
    handleApplyAllGptScriptsToVeo,
    handleApplySingleScriptToCurrentScene,
    handleFlowStudioSelectScene,
    handleFlowStudioUpdatePrompt,
    handleFlowStudioUpdateDuration,
    handleRenderFlowScene,
    handleRenderAllFlowScenes,
    handleExtractSceneLastFrame,
    handleToggleChainFrames,
    handleGenerateFlowVoiceover,
    handleToggleFlowMixAudio,
    handleExportFlowVideo,
    handleDeleteNode,
    handleSetStartNode,
    handleOpenPreviewModal,
    handleAssignVideoToScene,
    exportedCount,
  ])

  // Attach onDeleteEdge to edges data
  const edgesWithHandlers = useMemo(() => {
    return edges.map((edge) => ({
      ...edge,
      type: 'removable',
      data: {
        ...((edge.data as Record<string, unknown>) || {}),
        onDeleteEdge: handleDeleteEdge,
      },
    }))
  }, [edges, handleDeleteEdge])

  const currentStartNode = nodes.find((n) => n.id === startNodeId) || nodes[0]
  const rawTitle = (currentStartNode?.data?.title as string) || 'Khởi Đầu'
  const startNodeTitle = rawTitle.includes('•')
    ? rawTitle.split('•')[0].trim()
    : rawTitle.replace(/\s*\(.*\)/, '').trim()

  const gptNode = nodes.find((n) => n.type === 'gptScript')
  const availableGptScripts = (gptNode?.data?.salesScripts as GptSalesScriptItem[]) || []

  return (
    <div className="workflow-container">
      <WorkflowToolbar
        activeTab={activeTab}
        onTabChange={changeTab}
        running={{ chaining: isRunning || isChainingBusy(nodes), motion: motionRunning, muse: museRunning }}
        flow={flow}
        exportedCount={exportedCount}
        imageCount={imageCount}
        onOpenLibrary={() => setIsLibraryOpen(true)}
        onOpenImageLibrary={() => setIsImageLibraryOpen(true)}
        slotRef={setHeaderSlot}
        startNodeType={currentStartNode?.type}
        startNodeTitle={startNodeTitle}
        isRunning={isRunning}
        onRun={handleExecuteWorkflow}
        orphanCount={orphanCount}
        onCleanOrphans={handleCleanOrphans}
        onReset={handleResetLayout}
      />
      {confirmDialog}
      {configError && (
        <div className="wf-notice" role="status">
          Đang dùng cấu hình mặc định vì chưa tải được cấu hình từ máy chủ nội bộ: {configError}
        </div>
      )}

      {/* TAB 1: Kịch Bản Liên Hoàn (React Flow Canvas) */}
      {active && activeTab === 'chaining' && (
        <div
          style={{
            width: '100%',
            height: '100%',
            position: 'relative',
          }}
        >
          <ReactFlow
            id="rf-chaining-flow"
            nodes={nodesWithHandlers}
            edges={edgesWithHandlers}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            nodeTypes={nodeTypes}
            edgeTypes={edgeTypes}
            fitView
            fitViewOptions={{ padding: 0.1 }}
            minZoom={0.3}
            maxZoom={2}
            deleteKeyCode={['Backspace', 'Delete']}
            defaultViewport={{ x: 0, y: 0, zoom: 0.88 }}
          >
            <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} color="#cbd5e1" />
            <Controls position="bottom-right" />
            <MiniMap
              position="bottom-left"
              nodeStrokeColor="#6366f1"
              nodeColor="#e2e8f0"
              maskColor="rgba(241, 245, 249, 0.8)"
              style={{ width: 140, height: 95 }}
            />
          </ReactFlow>
        </div>
      )}

      {/* TAB 2: Motion Control. Giữ sống khi sang tab / trang khác: nguyên liệu, kết quả và lượt đang chạy nằm trong bộ nhớ. */}
      <KeepAlive active={active && activeTab === 'motion'} className="wf-tabpane">
          <MotionControlWorkspace
            active={active && activeTab === 'motion'}
            headerSlot={headerSlot}
            onRunningChange={setMotionRunning}
            projects={veoProjects}
            activeProject={activeVeoProject}
            onSelectProject={handleSelectVeoProject}
            onProjectCreated={handleMotionProjectCreated}
            onOpenPreviewModal={(videoUrl, title, prompt, referenceVideoUrl) => {
              setPreviewModalData({
                isOpen: true,
                videoUrl,
                referenceVideoUrl,
                title,
                prompt,
              })
            }}
          />
      </KeepAlive>

      {/* TAB 3: Muse Canvas (Meta Muse, kết nối trực tiếp). Gỡ khi ẩn được: project tự lưu, lượt đang chạy nằm ở museRuns. */}
      {active && activeTab === 'muse' && (
        <div className="wf-tabpane">
          <MuseCanvasWorkspace headerSlot={headerSlot} onOpenSettings={setActivePage ? () => setActivePage('Cài đặt') : undefined} />
        </div>
      )}

      {/* Modal Cấu Hình Google Veo & Flow Project */}
      {active && isVeoModalOpen && (
        <VeoSetupModal
          isOpen={isVeoModalOpen}
          onClose={() => setIsVeoModalOpen(false)}
          projects={veoProjects}
          activeProject={activeVeoProject}
          capabilities={veoCapabilities}
          currentConfig={veoVideoConfig}
          availableScripts={availableGptScripts}
          onSelectProject={handleSelectVeoProject}
          onCreateProject={handleCreateVeoProject}
          onDeleteProject={handleDeleteVeoProject}
          onSaveConfig={handleSaveVeoConfig}
        />
      )}

      {/* Modal Thư Viện Video Đã Xuất */}
      {/* Modal Thư Viện Ảnh */}
      {active && isImageLibraryOpen && (
        <ImageLibraryModal
          isOpen={isImageLibraryOpen}
          onClose={() => setIsImageLibraryOpen(false)}
          onCountChange={setImageCount}
        />
      )}

      {active && isLibraryOpen && (
        <VideoLibraryModal
          isOpen={isLibraryOpen}
          onClose={() => setIsLibraryOpen(false)}
          onVideoCountChange={(count) => setExportedCount(count)}
        />
      )}

      {/* Modal Chọn Video từ Thư Viện để Gán vào Phân Cảnh Flow Studio */}
      {active && Boolean(videoPickerState?.isOpen) && (
        <VeoVideoPickerModal
          isOpen={Boolean(videoPickerState?.isOpen)}
          onClose={() => setVideoPickerState(null)}
          targetSceneIndex={videoPickerState?.sceneIndex ?? 0}
          onSelectClip={(clip) => {
            if (videoPickerState) {
              handleAssignVideoToScene(videoPickerState.nodeId, videoPickerState.sceneIndex, clip)
              setVideoPickerState(null)
            }
          }}
        />
      )}

      {/* Modal Toàn Cảnh Xem Video (Không bị cắt/crop) */}
      {active && Boolean(previewModalData?.isOpen) && (
        <VideoPlayerModal
          isOpen={Boolean(previewModalData?.isOpen)}
          onClose={handleClosePreviewModal}
          videoUrl={previewModalData?.videoUrl || ''}
          referenceVideoUrl={previewModalData?.referenceVideoUrl}
          title={previewModalData?.title}
          prompt={previewModalData?.prompt}
        />
      )}
    </div>
  )
}

export function WorkflowPage(props: WorkflowPageProps) {
  return (
    <StudioErrorBoundary fallbackTitle="Lỗi hiển thị Workflow Studio">
      <ReactFlowProvider>
        <WorkflowCanvas {...props} />
      </ReactFlowProvider>
    </StudioErrorBoundary>
  )
}
