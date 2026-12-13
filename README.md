# dsh-comfy-draw

Draw images through a local ComfyUI installation from DeepSeek Harness: two agent tools (`comfy_draw`, `comfy_status`).

The plugin ships **no model and no workflow of its own**. It lists the workflows already saved in ComfyUI, patches only the fields you ask for, and hands the result to ComfyUI — through a small companion node so the canvas loads and runs visibly, or, when that node is missing, by submitting straight to `/prompt`.

---

## 1. Install the DSH plugin

From the plugin market, or:

```
dsh plugin add file:<absolute path>/dsh-comfy-draw-1.0.0.tgz
```

Then **fully quit and reopen DSH**. Host plugins load once at startup; a reload of the page is not enough.

## 2. Install the ComfyUI companion node (required for the canvas bridge)

The companion node lives inside this package:

```
<this package>/custom_nodes/comfy_bridge/
```

Copy that folder into your ComfyUI:

```
<ComfyUI>/custom_nodes/comfy_bridge/__init__.py
<ComfyUI>/custom_nodes/comfy_bridge/web/comfy_bridge.js
```

So the result looks like:

```
ComfyUI/
└─ custom_nodes/
   └─ comfy_bridge/
      ├─ __init__.py
      └─ web/
         └─ comfy_bridge.js
```

Restart ComfyUI. Loading succeeds when the console shows `comfy_bridge` among the imported custom nodes.

> Use the folder name `comfy_bridge` exactly. Some ComfyUI builds fail to import packages whose folder name contains spaces or parentheses.

## 3. Save at least one workflow in ComfyUI

The plugin reads whatever ComfyUI already saved under `user/default/workflows`. If that list is empty, there is nothing to choose. Build a txt2img graph and save it (Ctrl+S) once.

## 4. Check that everything is wired

Restart both programs, then ask the agent:

```
comfy 环境检查
```

or call `comfy_status` directly. It reports:

| Field | Meaning |
|---|---|
| `comfy` | ComfyUI answers on `comfyUrl` |
| `bridge` | `/comfy_bridge/index` responds (companion node installed) |
| `workflows` | How many saved workflows were found |
| `hint` | What to fix when something is missing |

---

## Where things live

| Piece | Path |
|---|---|
| Plugin tools | this package, `index.js` |
| Companion node (ComfyUI side) | this package, `custom_nodes/comfy_bridge/` |
| User workflows read by the plugin | `<ComfyUI>/user/default/workflows/*.json` |
| Patched workflow written per run | `<ComfyUI>/user/default/workflows/comfy_ai.json` (name configurable) |

## Configuration

Every key has a default, so a same-machine setup needs no editing.

| Key | Default | Meaning |
|---|---|---|
| `comfyUrl` | `http://127.0.0.1:8188` | ComfyUI base URL |
| `timeoutMs` | `900000` | How long a run is allowed to take |
| `template` | `""` | Preferred workflow name; empty means the newest one |
| `aiFilename` | `comfy_ai.json` | File name the companion node writes for each run |
| `unet` / `clip` / `clipType` / `vae` | Comfy defaults | Only used by the no-workflow fallback |

## Using it

```
comfy_draw(prompt, negative?, template?, loras?, width?, height?, steps?, cfg?, seed?, dry_run?)
```

1. `/comfy_bridge/index` → pick a workflow (argument, config, or newest).
2. Patch: positive/negative text nodes, first `KSampler`, first latent node, `LoraLoader` nodes in order (`loras` items are `name::strength`).
3. `POST /comfy_bridge/push` → the browser extension loads it, queues it, acknowledges.
4. Wait for a new `/history` entry → return `/view` image URLs.

`dry_run: true` stops after step 3.

## If the companion node is missing

The tools still work: `comfy_draw` builds a minimal graph (loaders → prompts → latent → sampler → decode → save) and posts it to `/prompt`. Images come back as `/view` URLs, but ComfyUI's canvas is not updated, and the model names must match what is installed — otherwise the tool stops with an explanatory error listing the available `UNETLoader` entries.

## Limitations

- Text-to-image patching only. Image-to-image works when its text/latent nodes exist, but nothing else is rewritten.
- With several `KSampler` nodes (hires-fix chains) only the first is patched.
