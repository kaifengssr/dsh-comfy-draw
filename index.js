/**
 * comfy-draw — 通过本地 ComfyUI 的既有工作流出图。
 *
 * 设计目标（可发布）：
 * - 不依赖任何绝对路径：工作流从 ComfyUI 的 /comfy_bridge/index 读取；
 * - 优先走桥接（浏览器侧载入并运行，界面可见），桥接缺失时退回 /prompt 后台提交；
 * - 参数只覆盖“该覆盖的部分”：提示词、尺寸、采样参数、LoRA 链，其余节点保持用户原样；
 * - 返回图片 URL（/view），不要求能访问对方的文件系统。
 *
 * @module @local/dsh-comfy-draw
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'comfy-draw'
export const inject = ['tools']

const DEFAULT_NEGATIVE =
  'worst quality, low quality, score_1, score_2, score_3, artist name, blurry, ' +
  'jpeg artifacts, chromatic aberration'

const DEFAULTS = {
  comfyUrl: 'http://127.0.0.1:8188',
  timeoutMs: 900000,
  template: '',
  aiFilename: 'comfy_ai.json',
  unet: '',
  clip: '',
  clipType: '',
  vae: '',
}

const SELECTION_FILE = join(homedir(), '.dsh', 'comfy-draw-selection.json')

function readSelection() {
  try {
    const data = JSON.parse(readFileSync(SELECTION_FILE, 'utf8'))
    return typeof data?.template === 'string' ? data.template : ''
  } catch {
    return ''
  }
}

function writeSelection(template) {
  try {
    mkdirSync(join(homedir(), '.dsh'), { recursive: true })
    writeFileSync(SELECTION_FILE, JSON.stringify({ template, at: Date.now() }, null, 2), 'utf8')
  } catch {
    /* 记不住就算了，不影响出图 */
  }
}
function trimUrl(url) {
  return String(url || '').replace(/\/+$/, '')
}

async function requestJson(url, init, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const text = await response.text()
    if (!response.ok) throw new Error(`${response.status}: ${text.slice(0, 300)}`)
    return text ? JSON.parse(text) : {}
  } finally {
    clearTimeout(timer)
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function listWorkflows(base) {
  const data = await requestJson(`${base}/comfy_bridge/index`, { method: 'GET' }, 15000)
  return Array.isArray(data.items) ? data.items : []
}

async function fetchWorkflow(base, name) {
  const data = await requestJson(
    `${base}/comfy_bridge/workflow?name=${encodeURIComponent(name)}`,
    { method: 'GET' },
    20000,
  )
  if (!data.workflow) throw new Error(`工作流为空: ${name}`)
  return data.workflow
}

function pickTemplate(items, wanted) {
  if (!items.length) return ''
  if (!wanted) return '' // 绝不自动挑“最新的”，必须由调用方或用户指定
  const hit = items.find((item) => item.name === wanted || item.name.endsWith(`/${wanted}`))
  return hit ? hit.name : wanted
}

/** 只改该改的节点；结构不对也不抛错。 */
function patchWorkflow(doc, p) {
  const nodes = doc.nodes || []
  let textIndex = 0
  let samplerDone = false
  let loraIndex = 0
  const applied = []

  for (const node of nodes) {
    const type = node.type || ''
    const title = String(node.title || '')
    const values = node.widgets_values
    if (!Array.isArray(values)) continue

    if (type === 'CLIPTextEncode') {
      const isNegative = /负|negative/i.test(title)
      const isPositive = /正|positive/i.test(title)
      if (isNegative) {
        values[0] = p.negative
        applied.push('negative')
      } else if (isPositive || textIndex === 0) {
        values[0] = p.prompt
        applied.push('positive')
      } else if (textIndex === 1) {
        values[0] = p.negative
        applied.push('negative')
      }
      textIndex += 1
    } else if (type === 'KSampler' && !samplerDone) {
      samplerDone = true
      if (p.seed !== undefined) values[0] = p.seed
      if (p.steps !== undefined) values[2] = p.steps
      if (p.cfg !== undefined) values[3] = p.cfg
      if (p.sampler) values[4] = p.sampler
      if (p.scheduler) values[5] = p.scheduler
      values[6] = 1
      applied.push('ksampler')
    } else if (type === 'EmptySD3LatentImage' || type === 'EmptyLatentImage') {
      if (p.width) values[0] = p.width
      if (p.height) values[1] = p.height
      if (values.length > 2) values[2] = 1
      applied.push('latent')
    } else if (type === 'LoraLoader') {
      const entry = (p.loras || [])[loraIndex]
      loraIndex += 1
      if (entry) {
        const raw = String(entry)
        const cut = raw.lastIndexOf('::')
        const name = cut > 0 ? raw.slice(0, cut) : raw
        const strength = cut > 0 ? Number(raw.slice(cut + 2)) : p.loraStrength
        values[0] = name
        values[1] = Number.isFinite(strength) ? strength : 0.8
        values[2] = values[1]
        applied.push(`lora${loraIndex}`)
      }
    } else if (type === 'UNETLoader' && p.unet) {
      values[0] = p.unet
    } else if (type === 'CLIPLoader' && p.clip) {
      values[0] = p.clip
      if (values.length > 1 && p.clipType) values[1] = p.clipType
    } else if (type === 'VAELoader' && p.vae) {
      values[0] = p.vae
    }
  }

  return { doc, applied }
}

/** 桥接不可用时的兜底：按最小节点集拼一份 API 工作流。 */
function buildFallbackGraph(p) {
  const graph = {
    unet: { class_type: 'UNETLoader', inputs: { unet_name: p.unet, weight_dtype: 'default' } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: p.clip, type: p.clipType } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: p.vae } },
    pos: { class_type: 'CLIPTextEncode', inputs: { text: p.prompt, clip: ['clip', 0] } },
    neg: { class_type: 'CLIPTextEncode', inputs: { text: p.negative, clip: ['clip', 0] } },
    latent: {
      class_type: 'EmptySD3LatentImage',
      inputs: { width: p.width, height: p.height, batch_size: 1 },
    },
    sampler: {
      class_type: 'KSampler',
      inputs: {
        model: ['unet', 0],
        positive: ['pos', 0],
        negative: ['neg', 0],
        latent_image: ['latent', 0],
        seed: p.seed,
        steps: p.steps,
        cfg: p.cfg,
        sampler_name: p.sampler,
        scheduler: p.scheduler,
        denoise: 1,
      },
    },
    decode: { class_type: 'VAEDecode', inputs: { samples: ['sampler', 0], vae: ['vae', 0] } },
    save: { class_type: 'SaveImage', inputs: { images: ['decode', 0], filename_prefix: 'comfy' } },
  }
  const first = (p.loras || [])[0]
  if (first) {
    const cut = first.lastIndexOf('::')
    const lname = cut > 0 ? first.slice(0, cut) : first
    const strength = cut > 0 ? Number(first.slice(cut + 2)) : 0.8
    graph.mix = {
      class_type: 'LoraLoader',
      inputs: {
        model: ['unet', 0],
        clip: ['clip', 0],
        lora_name: lname,
        strength_model: strength,
        strength_clip: strength,
      },
    }
    graph.pos.inputs.clip = ['mix', 1]
    graph.neg.inputs.clip = ['mix', 1]
    graph.sampler.inputs.model = ['mix', 0]
  }
  return graph
}

async function historyIds(base) {
  const history = await requestJson(`${base}/history?max_items=50`, { method: 'GET' }, 15000)
  return new Set(Object.keys(history || {}))
}

async function waitForNewJob(base, seen, timeoutMs) {
  const started = Date.now()
  let delay = 600
  let tracked = null
  let idleSince = null

  for (;;) {
    if (Date.now() - started > timeoutMs) {
      throw new Error(`等待超时（${Math.round(timeoutMs / 1000)} 秒）：没有产生新的执行任务`)
    }

    // 前端在用户点取消/中断时会上报，这是最可靠的信号，优先判断
    try {
      const st = await requestJson(`${base}/comfy_bridge/state`, { method: 'GET' }, 8000)
      if (st && st.status === 'cancelled') {
        throw new Error('用户已在 ComfyUI 里取消/中断了这个任务')
      }
    } catch (error) {
      if (error instanceof Error && error.message.includes('取消')) throw error
    }

    let history = {}
    let queue = null
    try {
      history = await requestJson(`${base}/history?max_items=50`, { method: 'GET' }, 15000)
    } catch {
      history = {}
    }
    try {
      queue = await requestJson(`${base}/queue`, { method: 'GET' }, 15000)
    } catch {
      queue = null
    }

    const runningIds = []
    const pendingIds = []
    for (const item of queue?.queue_running || []) {
      if (Array.isArray(item) && item[1]) runningIds.push(String(item[1]))
    }
    for (const item of queue?.queue_pending || []) {
      if (Array.isArray(item) && item[1]) pendingIds.push(String(item[1]))
    }

    for (const [id, entry] of Object.entries(history || {})) {
      if (seen.has(id)) continue
      const messages = JSON.stringify(entry?.status?.messages || '')
      if (/execution_interrupted|interrupted/i.test(messages)) {
        throw new Error('用户已在 ComfyUI 里取消/中断了这个任务')
      }
      if (entry?.outputs) return { id, entry }
      if (entry?.status?.status_str === 'error') {
        throw new Error(`ComfyUI 执行失败: ${JSON.stringify(entry.status).slice(0, 400)}`)
      }
    }

    const active = runningIds.find((id) => !seen.has(id)) || pendingIds.find((id) => !seen.has(id))
    if (active) {
      tracked = active
      idleSince = null
    } else if (tracked) {
      const stillQueued = runningIds.includes(tracked) || pendingIds.includes(tracked)
      const finished = Object.prototype.hasOwnProperty.call(history || {}, tracked)
      if (!stillQueued && !finished) {
        throw new Error('用户已在 ComfyUI 里取消/中断了这个任务')
      }
    } else {
      // 队列一直空着、历史也没新条目：说明推送根本没被执行（多半已被取消）
      if (idleSince === null) idleSince = Date.now()
      if (Date.now() - idleSince > 8000) {
        throw new Error(
          '任务没有进入 ComfyUI 队列（可能已在网页里被取消，或浏览器没有载入工作流）',
        )
      }
    }

    await sleep(delay)
    delay = Math.min(delay + 400, 2500)
  }
}
function imagesOf(entry, base) {
  const urls = []
  for (const output of Object.values(entry.outputs || {})) {
    for (const image of output.images || []) {
      const query = new URLSearchParams({
        filename: image.filename,
        subfolder: image.subfolder || '',
        type: image.type || 'output',
      })
      urls.push(`${base}/view?${query.toString()}`)
    }
  }
  return urls
}

let lastCancelAt = 0
const CANCEL_LOCK_MS = 90000

export async function apply(ctx, config) {
  const settings = { ...DEFAULTS, ...(config || {}) }
  const base = trimUrl(settings.comfyUrl)

  ctx.tools.register(
    defineTool({
      name: 'comfy_draw',
      description:
        'Generate an image with the local ComfyUI using one of its saved workflows. ' +
        'Call this ONLY when the user has explicitly asked for an image in this turn. ' +
        'Never call it to test connectivity, to check whether ComfyUI is running, or while exploring a new session — use comfy_status for that.',
      parameters: {
        prompt: {
          type: 'string',
          required: true,
          description: 'Positive prompt. Overrides the positive text node of the chosen workflow.',
        },
        negative: { type: 'string', description: 'Negative prompt; defaults to a generic one.' },
        template: {
          type: 'string',
          description:
            'Workflow name from the ComfyUI workflow list (relative path). Defaults to the configured or newest one.',
        },
        loras: {
          type: 'array',
          items: { type: 'string' },
          description:
            'LoRA chain applied to the workflow LoraLoader nodes in order; each item is "name::strength".',
        },
        lora_strength: { type: 'number', description: 'Fallback strength for chain items without ::.' },
        width: { type: 'integer', description: 'Overrides the latent width when the workflow has one.' },
        height: { type: 'integer', description: 'Overrides the latent height when the workflow has one.' },
        steps: { type: 'integer' },
        cfg: { type: 'number' },
        sampler: { type: 'string' },
        scheduler: { type: 'string' },
        seed: { type: 'integer', description: 'Omit for a random seed.' },
        confirm: {
          type: 'boolean',
          description: 'Set true only when the user has explicitly asked again after a cancellation.',
        },
        dry_run: {
          type: 'boolean',
          description: 'Only patch and push the workflow, do not wait for an image.',
        },
      },
      output: {
        render: (_args, value) => {
          const lines = []
          if (value?.note) lines.unshift(value.note)
          if (Array.isArray(value?.templates) && value.templates.length) {
            lines.push('可选工作流：')
            for (const item of value.templates) {
              lines.push(
                '- ' + item.name + '（LoRA ' + item.lora + ' / 采样器 ' + item.ksampler + ' / 节点 ' + item.nodes + '）',
              )
            }
          }
          for (const url of value?.images || []) lines.push(`![image](${url})`)
          lines.push(
            JSON.stringify(
              {
                ok: value?.ok,
                mode: value?.mode,
                template: value?.template,
                applied: value?.applied,
                prompt_id: value?.prompt_id,
              },
              null,
              2,
            ),
          )
          return [{ type: 'text', text: lines.join('\n\n') }]
        },
        schema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ok: { type: 'boolean', required: true },
            mode: { type: 'string', required: true },
            template: { type: 'string' },
            applied: { type: 'array', items: { type: 'string' } },
            prompt_id: { type: 'string' },
            images: { type: 'array', items: { type: 'string' } },
            cancelled: { type: 'boolean' },
            templates: { type: 'array', items: { type: 'object', additionalProperties: true } },
            note: { type: 'string' },
          },
        },
      },
      async execute(args) {
        // 用户刚取消过：默认锁住，谁也不能再推，除非这次调用带 confirm
        const since = Date.now() - lastCancelAt
        if (since < CANCEL_LOCK_MS && !args.confirm) {
          const left = Math.ceil((CANCEL_LOCK_MS - since) / 1000)
          return {
            ok: false,
            mode: 'locked',
            template: '',
            applied: [],
            images: [],
            cancelled: true,
            note:
              `上一条生成已被用户在 ComfyUI 里取消，${left} 秒内不再接受新的出图请求。` +
              '请直接告诉用户已停止；用户明确要求重画时，再带 confirm=true 调用。',
          }
        }

        const seed =
          typeof args.seed === 'number' && Number.isFinite(args.seed)
            ? args.seed
            : Math.floor(Math.random() * 2 ** 31)

        const params = {
          prompt: args.prompt,
          negative: args.negative || DEFAULT_NEGATIVE,
          width: args.width,
          height: args.height,
          steps: args.steps,
          cfg: args.cfg,
          sampler: args.sampler,
          scheduler: args.scheduler,
          seed,
          loras: Array.isArray(args.loras) ? args.loras : [],
          loraStrength: args.lora_strength ?? 0.8,
          unet: settings.unet,
          clip: settings.clip,
          clipType: settings.clipType,
          vae: settings.vae,
        }

        // 1) 选模板
        let templateName = ''
        let doc = null
        try {
          const items = await listWorkflows(base)
          const wanted = args.template || settings.template || readSelection()
          templateName = pickTemplate(items, wanted)
          if (!templateName) {
            // 没有明确的工作流：不猜、不挑最新，直接要求用户选择
            return {
              ok: false,
              mode: 'need_template',
              template: '',
              applied: [],
              images: [],
              templates: items.map((item) => ({
                name: item.name,
                lora: item.lora ?? 0,
                ksampler: item.ksampler ?? 0,
                nodes: item.nodes ?? 0,
              })),
              note:
                '还没有确定用哪一份 ComfyUI 工作流。请把 templates 里的名字念给用户（标注 LoRA 个数），' +
                '让用户选一个，然后用 template 参数再调用；不要在用户没选之前自己挑一份，也不要先跑一张试试。',
            }
          }
          if (args.template) writeSelection(templateName)
          doc = await fetchWorkflow(base, templateName)
        } catch {
          doc = null
        }

        // 2) 打补丁
        let applied = []
        if (doc) {
          const patched = patchWorkflow(doc, {
            ...params,
            width: args.width ?? 832,
            height: args.height ?? 1216,
            steps: args.steps ?? 30,
            cfg: args.cfg ?? 4.5,
            sampler: args.sampler || 'er_sde',
            scheduler: args.scheduler || 'normal',
          })
          doc = patched.doc
          applied = patched.applied
        }

        // 3) 桥接推送（浏览器侧执行，界面可见）
        const seen = await historyIds(base)
        let pushed = null
        try {
          pushed = await requestJson(
            `${base}/comfy_bridge/push`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ workflow: doc, filename: settings.aiFilename }),
            },
            15000,
          )
        } catch {
          pushed = null
        }

        if (args.dry_run) {
          return {
            ok: Boolean(pushed && pushed.ok),
            mode: 'dry_run',
            template: templateName,
            applied,
            prompt_id: pushed?.id,
            images: [],
          }
        }

        // 4) 等结果
        let entry
        let promptId
        if (pushed && pushed.ok) {
          try {
            const result = await waitForNewJob(base, seen, settings.timeoutMs)
            entry = result.entry
            promptId = result.id
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            if (/取消|中断|没有进入 ComfyUI 队列/.test(message)) {
              lastCancelAt = Date.now()
              // 用户中止不是故障：正常返回，并明确要求停止重试
              return {
                ok: false,
                mode: 'cancelled',
                template: templateName,
                applied,
                prompt_id: pushed.id,
                images: [],
                cancelled: true,
                note:
                  `${message}。这是用户的主动操作，请直接告诉用户已取消并停下，` +
                  '不要重试、不要换提示词再跑、不要自己去查队列或历史。',
              }
            }
            throw error
          }
        } else {
          // 没有桥接或没有模板：先确认兜底要用的模型真的存在，再决定是否提交
          if (!doc) {
            let models = []
            try {
              const info = await requestJson(`${base}/object_info/UNETLoader`, { method: 'GET' }, 10000)
              models = info?.UNETLoader?.input?.required?.unet_name?.[0] || []
            } catch {
              models = []
            }
            if (!settings.unet || !models.includes(settings.unet)) {
              throw new Error(
                `没有可用的工作流模板，且默认模型 ${settings.unet} 不存在。` +
                  `请在 ComfyUI 里保存一份 txt2img 工作流（插件会列出它），或在插件配置里把 unet/clip/vae 改成你机器上已有的文件名。` +
                  `当前 UNETLoader 可用项：${models.slice(0, 6).join(', ') || '（空）'}`,
              )
            }
          }

          const graph = buildFallbackGraph({
            ...params,
            width: args.width ?? 832,
            height: args.height ?? 1216,
            steps: args.steps ?? 30,
            cfg: args.cfg ?? 4.5,
            sampler: args.sampler || 'er_sde',
            scheduler: args.scheduler || 'normal',
          })
          const queued = await requestJson(
            `${base}/prompt`,
            {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ prompt: graph }),
            },
            settings.timeoutMs,
          )
          promptId = queued.prompt_id
          if (!promptId) throw new Error(`提交被拒绝: ${JSON.stringify(queued).slice(0, 300)}`)
          const history = await waitForNewJob(base, new Set(), settings.timeoutMs)
          entry = history.entry
          promptId = history.id
        }

        const images = imagesOf(entry, base)
        return {
          ok: images.length > 0,
          mode: pushed && pushed.ok ? 'bridge' : 'direct',
          template: templateName,
          applied,
          prompt_id: promptId,
          images,
        }
      },
    }),
  )

  // 诊断工具：一次看清 ComfyUI、桥接、工作流与模型是否就绪
  ctx.tools.register(
    defineTool({
      name: 'comfy_status',
      description:
        'Check whether the local ComfyUI, the comfy_bridge custom node, saved workflows and the models a workflow needs are ready.',
      parameters: {},
      output: {
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
        schema: {
          type: 'object',
          additionalProperties: true,
          properties: {
            comfy: { type: 'boolean', required: true },
            bridge: { type: 'boolean', required: true },
            workflows: { type: 'integer', required: true },
            hint: { type: 'string' },
          },
        },
      },
      async execute() {
        const report = { comfy: false, bridge: false, workflows: 0, template: '', hint: '' }

        try {
          await requestJson(`${base}/system_stats`, { method: 'GET' }, 8000)
          report.comfy = true
        } catch {
          report.hint =
            `连不上 ComfyUI（${base}）。先启动 ComfyUI；端口不是 8188 就在插件配置里改 comfyUrl。`
          return report
        }

        try {
          const data = await requestJson(`${base}/comfy_bridge/index`, { method: 'GET' }, 8000)
          report.bridge = true
          report.workflows = Array.isArray(data.items) ? data.items.length : 0
          report.template = report.workflows ? data.items[0].name : ''
        } catch {
          report.hint =
            'ComfyUI 在跑，但缺少 comfy_bridge 节点。把插件包里的 custom_nodes/comfy_bridge 整个目录复制到 ' +
            '<ComfyUI>/custom_nodes/ 下，然后重启 ComfyUI。没有桥接也能出图（工具会直接提交），但画布不会显示。'
          return report
        }

        if (report.workflows === 0) {
          report.hint =
            '桥接已就绪，但 ComfyUI 里还没有保存过工作流。先在 ComfyUI 里搭一条 txt2img 流程并保存，插件才有可选的模板。'
        }

        return report
      },
    }),
  )
}
