import { app } from "../../scripts/app.js";

const POLL_MS = 1200;
const TOAST_ID = "comfy-bridge-toast";

function currentApp() {
  if (app && typeof app.loadGraphData === "function") return app;
  const api = window.comfyAPI;
  if (api && api.app && api.app.app) return api.app.app;
  return app;
}

function workflowManager() {
  return app.workflowManager || (app.extensionManager && app.extensionManager.workflow) || null;
}

/** 只保留最近 keep 个临时/未保存工作流标签，多的关掉。 */
async function trimTabs(keep = 2) {
  const manager = workflowManager();
  if (!manager || !Array.isArray(manager.openWorkflows)) return 0;
  const extras = manager.openWorkflows.filter(
    (item) => item && (item.isTemporary === true || /unsaved/i.test(String(item.name || ""))),
  );
  let closed = 0;
  while (extras.length > keep) {
    const victim = extras.shift();
    try {
      await manager.closeWorkflow(victim);
      closed += 1;
    } catch (error) {
      console.warn("[comfy_bridge] 关闭标签失败", error);
    }
  }
  return closed;
}
function toast(text) {
  let node = document.getElementById(TOAST_ID);
  if (!node) {
    node = document.createElement("div");
    node.id = TOAST_ID;
    node.style.cssText = [
      "position:fixed",
      "right:16px",
      "bottom:96px",
      "z-index:10000",
      "padding:8px 12px",
      "border-radius:10px",
      "background:#2563eb",
      "color:#fff",
      "font:13px/1.2 system-ui,sans-serif",
      "box-shadow:0 6px 20px rgba(0,0,0,.35)",
      "pointer-events:none",
      "opacity:0",
      "transition:opacity .25s ease",
    ].join(";");
    document.body.appendChild(node);
  }
  node.textContent = text;
  node.style.opacity = "1";
  clearTimeout(node._timer);
  node._timer = setTimeout(() => {
    node.style.opacity = "0";
  }, 2400);
}

/**
 * 只在 DSH 主动推送（pending 请求存在）时动作：
 * 载入工作流 → 从浏览器侧排队运行 → 立刻 ack 消费掉这次请求。
 * 平时没有任何轮询副作用，也不会自动出图。
 */
let ticking = false;

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const response = await fetch("/comfy_bridge/pending", { cache: "no-store" });
    if (!response.ok) return;
    const data = await response.json();
    if (!data.id || !data.workflow) return;

    const target = currentApp();
    if (!target) return;

    await fetch("/comfy_bridge/ack", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: data.id, status: "started" }),
    });

    await target.loadGraphData(data.workflow);
    await new Promise((resolve) => setTimeout(resolve, 300));

    if (typeof target.queuePrompt === "function") {
      await target.queuePrompt(0, 1);
      const closed = await trimTabs(2);
      toast(closed > 0 ? `已载入并运行 · 清掉 ${closed} 个旧标签` : "已载入并运行");
    } else {
      console.warn("[comfy_bridge] queuePrompt 不可用");
    }
  } catch (error) {
    console.warn("[comfy_bridge] tick 失败", error);
  } finally {
    ticking = false;
  }
}
function reportCancel(kind) {
  try {
    fetch("/comfy_bridge/cancel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind }),
    });
  } catch {
    /* ignore */
  }
}

function hookCancel() {
  const api = window.comfyAPI && window.comfyAPI.api && window.comfyAPI.api.api;
  if (!api || typeof api.addEventListener !== "function") return;
  api.addEventListener("execution_interrupted", () => reportCancel("interrupted"));
  api.addEventListener("execution_error", () => reportCancel("error"));
}
app.registerExtension({
  name: "comfy.bridge",
  async setup() {
    hookCancel();
    setInterval(tick, POLL_MS);
  },
});
