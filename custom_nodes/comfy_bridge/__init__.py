"""comfy_bridge — 把 ComfyUI 的工作流列表与一次性的出图请求暴露给外部 agent。

设计要点（面向发布）：
- 不写死任何文件名：工作流从 ComfyUI 自己的 user workflows 目录读取；
- 推送一次请求 = 一份临时工作流文件 + 一条 pending 记录，前端扩展消费后立即 ack；
- 平时完全静默，不轮询、不自动出图。

路由：
  GET  /comfy_bridge/index            列出可用工作流（名称 / 修改时间 / 节点概要）
  GET  /comfy_bridge/workflow?name=   读取某份工作流 JSON
  POST /comfy_bridge/push             {workflow, filename?} 提交一次请求
  GET  /comfy_bridge/pending          前端取待处理请求
  POST /comfy_bridge/ack              前端确认已消费
  GET  /comfy_bridge/state            调试用：当前请求状态
  GET  /comfy_bridge/latest           兼容旧版：读最近写入的文件
"""

import json
import os
import re
import time
import uuid

from aiohttp import web

import folder_paths
from server import PromptServer

PENDING_TTL = 300.0
SAFE_NAME = re.compile(r"[^0-9A-Za-z._\-\u4e00-\u9fff ()]+")

_state = {
    "id": None,
    "workflow": None,
    "filename": None,
    "created": 0.0,
    "status": "idle",
}


def _workflows_dir() -> str:
    return os.path.join(folder_paths.get_user_directory(), "default", "workflows")


def _safe(name: str, default: str = "comfy_ai.json") -> str:
    base = os.path.basename(str(name or "")).strip()
    if not base:
        return default
    base = SAFE_NAME.sub("_", base)
    if not base.lower().endswith(".json"):
        base += ".json"
    return base


def _summarize(path: str) -> dict:
    try:
        with open(path, "r", encoding="utf-8") as handle:
            doc = json.load(handle)
    except Exception as error:  # noqa: BLE001
        return {"error": str(error)}
    types = [node.get("type") for node in doc.get("nodes") or []]
    return {
        "nodes": len(types),
        "lora": types.count("LoraLoader"),
        "ksampler": types.count("KSampler"),
        "text": types.count("CLIPTextEncode"),
    }


def _expire_if_stale() -> None:
    if _state["id"] and time.time() - _state["created"] > PENDING_TTL:
        _state.update(
            {"id": None, "workflow": None, "filename": None, "created": 0.0, "status": "idle"}
        )


@PromptServer.instance.routes.get("/comfy_bridge/index")
async def comfy_bridge_index(request):
    root = _workflows_dir()
    items = []
    if os.path.isdir(root):
        for current, dirs, files in os.walk(root):
            dirs[:] = [d for d in dirs if not d.startswith(".")]
            for name in files:
                if not name.lower().endswith(".json"):
                    continue
                full = os.path.join(current, name)
                rel = os.path.relpath(full, root).replace("\\", "/")
                try:
                    mtime = os.stat(full).st_mtime
                except OSError:
                    continue
                items.append({"name": rel, "mtime": int(mtime), **_summarize(full)})
    items.sort(key=lambda item: item["mtime"], reverse=True)
    return web.json_response({"root": root, "items": items})


@PromptServer.instance.routes.get("/comfy_bridge/workflow")
async def comfy_bridge_workflow(request):
    name = request.query.get("name") or ""
    root = _workflows_dir()
    full = os.path.normpath(os.path.join(root, name))
    if not full.startswith(os.path.normpath(root)) or not os.path.isfile(full):
        return web.json_response({"ok": False, "error": "not found", "name": name}, status=404)
    try:
        with open(full, "r", encoding="utf-8") as handle:
            return web.json_response({"ok": True, "name": name, "workflow": json.load(handle)})
    except Exception as error:  # noqa: BLE001
        return web.json_response({"ok": False, "error": str(error)}, status=500)


@PromptServer.instance.routes.post("/comfy_bridge/push")
async def comfy_bridge_push(request):
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        return web.json_response({"ok": False, "error": "invalid json"}, status=400)

    workflow = body.get("workflow")
    if not isinstance(workflow, dict) or not workflow.get("nodes"):
        return web.json_response({"ok": False, "error": "workflow missing"}, status=400)

    filename = _safe(body.get("filename"), f"comfy_ai_{int(time.time())}.json")
    root = _workflows_dir()
    os.makedirs(root, exist_ok=True)
    try:
        with open(os.path.join(root, filename), "w", encoding="utf-8") as handle:
            json.dump(workflow, handle, ensure_ascii=False, indent=2)
    except Exception as error:  # noqa: BLE001
        return web.json_response({"ok": False, "error": f"write failed: {error}"}, status=500)

    request_id = uuid.uuid4().hex[:12]
    _state.update(
        {
            "id": request_id,
            "workflow": workflow,
            "filename": filename,
            "created": time.time(),
            "status": "pending",
            "reason": None,
        }
    )
    return web.json_response({"ok": True, "id": request_id, "filename": filename})


@PromptServer.instance.routes.get("/comfy_bridge/pending")
async def comfy_bridge_pending(request):
    """原子取走：同一条请求只会交给一个调用者，避免多个标签页重复出图。"""
    _expire_if_stale()
    if _state["status"] != "pending" or not _state["id"]:
        return web.json_response({"id": None, "workflow": None})
    payload = {
        "id": _state["id"],
        "workflow": _state["workflow"],
        "filename": _state["filename"],
    }
    _state["status"] = "claimed"
    _state["workflow"] = None
    return web.json_response(payload)


@PromptServer.instance.routes.post("/comfy_bridge/cancel")
async def comfy_bridge_cancel(request):
    """前端在用户点取消/中断时上报，等待中的外部调用据此立即结束。"""
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    if _state["id"]:
        _state["status"] = "cancelled"
        _state["reason"] = str(body.get("kind") or "interrupted")
        _state["created"] = time.time()
        return web.json_response({"ok": True, "id": _state["id"]})
    return web.json_response({"ok": True, "id": None})


@PromptServer.instance.routes.post("/comfy_bridge/ack")
async def comfy_bridge_ack(request):
    try:
        body = await request.json()
    except Exception:  # noqa: BLE001
        body = {}
    if body.get("id") and body.get("id") == _state["id"]:
        _state.update(
            {"id": None, "workflow": None, "filename": None, "created": 0.0, "status": "idle"}
        )
        return web.json_response({"ok": True, "acked": True})
    return web.json_response({"ok": True, "acked": False})


@PromptServer.instance.routes.get("/comfy_bridge/state")
async def comfy_bridge_state(request):
    _expire_if_stale()
    return web.json_response(
        {
            "id": _state["id"],
            "status": _state["status"],
            "filename": _state["filename"],
            "reason": _state.get("reason"),
        }
    )


@PromptServer.instance.routes.get("/comfy_bridge/latest")
async def comfy_bridge_latest(request):
    """兼容：返回 workflows 目录下最近修改的一份。"""
    root = _workflows_dir()
    newest = None
    if os.path.isdir(root):
        for current, dirs, files in os.walk(root):
            for name in files:
                if not name.lower().endswith(".json"):
                    continue
                full = os.path.join(current, name)
                stamp = os.stat(full).st_mtime
                if newest is None or stamp > newest[0]:
                    newest = (stamp, full)
    if newest is None:
        return web.json_response({"version": 0, "workflow": None})
    with open(newest[1], "r", encoding="utf-8") as handle:
        return web.json_response({"version": int(newest[0]), "workflow": json.load(handle)})


NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
