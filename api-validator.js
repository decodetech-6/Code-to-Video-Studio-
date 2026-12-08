/**
 * api-validator.js
 * Provides the deterministic `studio` API for AI & users, validates scripts before execution,
 * auto-fixes common errors, and generates accurate AI instructions.
 */

window.StudioAPI = (function () {
  const SUPPORTED_METHODS = [
    'clear',
    'background',
    'addText',
    'addImage',
    'addVideo',
    'addShape',
    'addAudio',
    'setTransition'
  ];

  // Builds the runtime `studio` object passed to user/AI scripts on each frame
  function createRuntimeAPI(ctx, width, height, currentTime, duration, orderedAssets, generatedObjects) {
    function computeAnimTransform(opts, localTime, itemDuration) {
      const anim = opts.animation || 'none';
      const p = itemDuration > 0 ? Math.max(0, Math.min(1, localTime / itemDuration)) : 1;
      let alpha = opts.opacity !== undefined ? opts.opacity : 1;
      let scale = opts.scale !== undefined ? opts.scale : 1;
      let offsetX = 0;
      let offsetY = 0;

      if (anim === 'fadeIn') {
        alpha *= Math.min(1, p * 3);
      } else if (anim === 'zoomIn') {
        scale *= 0.6 + 0.4 * Math.min(1, p * 2.5);
        alpha *= Math.min(1, p * 3);
      } else if (anim === 'slideUp') {
        const ease = 1 - Math.pow(1 - Math.min(1, p * 2.5), 3);
        offsetY = (1 - ease) * 80;
        alpha *= Math.min(1, p * 3);
      } else if (anim === 'slideLeft') {
        const ease = 1 - Math.pow(1 - Math.min(1, p * 2.5), 3);
        offsetX = (1 - ease) * 100;
        alpha *= Math.min(1, p * 3);
      } else if (anim === 'float') {
        offsetY = Math.sin(localTime * 4) * 12;
      } else if (anim === 'pulse') {
        scale *= 1 + Math.sin(localTime * 6) * 0.06;
      }

      return { alpha, scale, offsetX, offsetY };
    }

    function isVisibleAtTime(opts) {
      const start = Number(opts.start) || 0;
      const dur = opts.duration !== undefined ? Number(opts.duration) : duration;
      if (currentTime < start || currentTime > start + dur) return null;
      return { localTime: currentTime - start, itemDuration: dur };
    }

    return {
      clear() {
        ctx.clearRect(0, 0, width, height);
      },

      background(color1, color2) {
        if (color2) {
          const grad = ctx.createLinearGradient(0, 0, 0, height);
          grad.addColorStop(0, color1);
          grad.addColorStop(1, color2);
          ctx.fillStyle = grad;
        } else {
          ctx.fillStyle = color1 || '#0f172a';
        }
        ctx.fillRect(0, 0, width, height);
      },

      addText(text, opts = {}) {
        const timing = isVisibleAtTime(opts);
        if (!timing) return;
        const { alpha, scale, offsetX, offsetY } = computeAnimTransform(opts, timing.localTime, timing.itemDuration);

        const x = (opts.x !== undefined ? opts.x : width / 2) + offsetX;
        const y = (opts.y !== undefined ? opts.y : height / 2) + offsetY;
        const fontSize = opts.fontSize || 42;
        const fontFamily = opts.fontFamily || 'sans-serif';
        const rotation = ((opts.rotation || 0) * Math.PI) / 180;

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.translate(x, y);
        ctx.rotate(rotation);
        ctx.scale(scale, scale);
        ctx.fillStyle = opts.color || '#ffffff';
        ctx.font = `bold ${fontSize}px ${fontFamily}`;
        ctx.textAlign = opts.align || 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(text), 0, 0);
        ctx.restore();

        generatedObjects.push({
          id: opts.id || `ai_text_${generatedObjects.length}`,
          type: 'text',
          text: String(text),
          x, y,
          width: Math.max(120, String(text).length * (fontSize * 0.55)),
          height: fontSize * 1.3,
          fontSize,
          color: opts.color || '#ffffff',
          fontFamily,
          align: opts.align || 'center',
          rotation: opts.rotation || 0,
          opacity: opts.opacity !== undefined ? opts.opacity : 1,
          start: Number(opts.start) || 0,
          duration: timing.itemDuration,
          animation: opts.animation || 'none',
          isScriptGenerated: true
        });
      },

      addShape(shapeType = 'rect', opts = {}) {
        const timing = isVisibleAtTime(opts);
        if (!timing) return;
        const { alpha, scale, offsetX, offsetY } = computeAnimTransform(opts, timing.localTime, timing.itemDuration);

        const x = (opts.x !== undefined ? opts.x : width / 2) + offsetX;
        const y = (opts.y !== undefined ? opts.y : height / 2) + offsetY;
        const w = opts.width || 240;
        const h = opts.height || 120;
        const rotation = ((opts.rotation || 0) * Math.PI) / 180;

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.translate(x, y);
        ctx.rotate(rotation);
        ctx.scale(scale, scale);
        ctx.fillStyle = opts.color || '#6366f1';

        if (shapeType === 'circle') {
          ctx.beginPath();
          ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (shapeType === 'roundRect' && ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(-w / 2, -h / 2, w, h, opts.radius || 16);
          ctx.fill();
        } else {
          ctx.fillRect(-w / 2, -h / 2, w, h);
        }
        ctx.restore();

        generatedObjects.push({
          id: opts.id || `ai_shape_${generatedObjects.length}`,
          type: 'motion',
          shapeType,
          x, y, width: w, height: h,
          color: opts.color || '#6366f1',
          rotation: opts.rotation || 0,
          opacity: opts.opacity !== undefined ? opts.opacity : 1,
          start: Number(opts.start) || 0,
          duration: timing.itemDuration,
          animation: opts.animation || 'none',
          isScriptGenerated: true
        });
      },

      addImage(assetIndex, opts = {}) {
        const timing = isVisibleAtTime(opts);
        if (!timing) return;
        const asset = orderedAssets[assetIndex];
        if (!asset || !asset.element) return;

        const { alpha, scale, offsetX, offsetY } = computeAnimTransform(opts, timing.localTime, timing.itemDuration);
        const srcW = asset.element.videoWidth || asset.element.width || 200;
        const srcH = asset.element.videoHeight || asset.element.height || 200;
        const w = opts.width || Math.min(width * 0.45, srcW);
        const h = opts.height || w * (srcH / srcW);
        const x = (opts.x !== undefined ? opts.x : width / 2) + offsetX;
        const y = (opts.y !== undefined ? opts.y : height / 2) + offsetY;
        const rotation = ((opts.rotation || 0) * Math.PI) / 180;

        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
        ctx.translate(x, y);
        ctx.rotate(rotation);
        ctx.scale(scale, scale);
        ctx.drawImage(asset.element, -w / 2, -h / 2, w, h);
        ctx.restore();

        generatedObjects.push({
          id: opts.id || `ai_img_${generatedObjects.length}`,
          type: 'image',
          assetIndex,
          x, y, width: w, height: h,
          rotation: opts.rotation || 0,
          opacity: opts.opacity !== undefined ? opts.opacity : 1,
          start: Number(opts.start) || 0,
          duration: timing.itemDuration,
          animation: opts.animation || 'none',
          isScriptGenerated: true
        });
      },

      addVideo(assetIndex, opts = {}) {
        const timing = isVisibleAtTime(opts);
        if (!timing) return;
        const asset = orderedAssets[assetIndex];
        if (!asset || !asset.element) return;

        if (asset.element instanceof HTMLVideoElement && Number.isFinite(asset.element.duration) && asset.element.duration > 0) {
          const targetVidTime = timing.localTime % asset.element.duration;
          if (Math.abs(asset.element.currentTime - targetVidTime) > 0.08) {
            asset.element.currentTime = targetVidTime;
          }
        }
        this.addImage(assetIndex, opts);
      },

      addAudio(assetIndex, opts = {}) {
        // Registered for audio playback mixer
        generatedObjects.push({
          id: opts.id || `ai_audio_${generatedObjects.length}`,
          type: 'audio',
          assetIndex,
          start: Number(opts.start) || 0,
          duration: opts.duration !== undefined ? Number(opts.duration) : duration,
          volume: opts.volume !== undefined ? Number(opts.volume) : 100
        });
      },

      setTransition(type = 'crossfade', opts = {}) {
        const start = Number(opts.start) || 0;
        const dur = Number(opts.duration) || 0.5;
        if (currentTime >= start && currentTime <= start + dur) {
          const p = (currentTime - start) / dur;
          ctx.save();
          if (type === 'crossfade') {
            ctx.fillStyle = `rgba(0, 0, 0, ${Math.sin(p * Math.PI)})`;
            ctx.fillRect(0, 0, width, height);
          } else if (type === 'wipeRight') {
            ctx.fillStyle = opts.color || '#0f172a';
            ctx.fillRect(0, 0, width * Math.sin(p * Math.PI), height);
          }
          ctx.restore();
        }
      }
    };
  }

  // Validates JS code before execution
  function validateCode(code, assetCount, projectDuration) {
    const errors = [];

    // 1. Check forbidden HTML/CSS tags
    if (/<html|<body|<div|<style|<script/i.test(code)) {
      errors.push('HTML or CSS tags detected. Only pure JavaScript is allowed inside the code editor.');
    }

    // 2. Check infinite animation loops that break timeline scrubbing
    if (/requestAnimationFrame\s*\(/i.test(code)) {
      errors.push('Do not call requestAnimationFrame(). The studio engine calls your script automatically on every frame.');
    }

    // 3. Check syntax validity
    try {
      new Function('ctx', 'studio', 'progress', 'currentTime', 'duration', 'width', 'height', 'assets', code);
    } catch (syntaxErr) {
      errors.push(`Syntax Error: ${syntaxErr.message}`);
    }

    // 4. Check unsupported studio.* methods
    const methodCalls = [...code.matchAll(/studio\.([a-zA-Z0-9_]+)\s*\(/g)];
    for (const match of methodCalls) {
      const fnName = match[1];
      if (!SUPPORTED_METHODS.includes(fnName)) {
        errors.push(`Unsupported API method: studio.${fnName}(). Allowed: ${SUPPORTED_METHODS.join(', ')}`);
      }
    }

    // 5. Check out-of-range asset indices in studio.addImage(idx) / studio.addVideo(idx)
    const assetCalls = [...code.matchAll(/studio\.(?:addImage|addVideo|addAudio)\s*\(\s*(\d+)/g)];
    for (const match of assetCalls) {
      const idx = parseInt(match[1], 10);
      if (idx >= assetCount) {
        errors.push(`Invalid Asset Index (${idx}): Only ${assetCount} asset(s) uploaded (valid indices: 0 to ${Math.max(0, assetCount - 1)}).`);
      }
    }

    // 6. Check negative duration or start
    const negTiming = [...code.matchAll(/(?:start|duration)\s*:\s*(-\d+(?:\.\d+)?)/g)];
    for (const match of negTiming) {
      errors.push(`Invalid negative timing value (${match[1]}). Start and duration must be >= 0.`);
    }

    return errors;
  }

  // Auto-fixes common AI mistakes without rewriting the whole script
  function autoFixCode(code, assetCount) {
    let fixed = code;

    // Strip markdown code fences if pasted by mistake
    fixed = fixed.replace(/^```(?:javascript|js)?\s*/i, '').replace(/```\s*$/i, '');

    // Strip HTML wrapper tags if present
    fixed = fixed.replace(/<\/?(?:html|head|body|script|style)[^>]*>/gi, '');

    // Replace invalid studio.drawText / studio.createText with studio.addText
    fixed = fixed.replace(/studio\.(?:drawText|createText|text)\s*\(/g, 'studio.addText(');
    fixed = fixed.replace(/studio\.(?:drawImage|createImage|image)\s*\(/g, 'studio.addImage(');
    fixed = fixed.replace(/studio\.(?:drawRect|createShape|rect)\s*\(/g, 'studio.addShape("rect", ');

    // Clamp out-of-bounds asset indices to valid range
    if (assetCount > 0) {
      fixed = fixed.replace(/(studio\.(?:addImage|addVideo|addAudio)\s*\(\s*)(\d+)/g, (_, prefix, numStr) => {
        const idx = Math.min(parseInt(numStr, 10), assetCount - 1);
        return `${prefix}${idx}`;
      });
    }

    // Replace negative start/duration with 0 / 1
    fixed = fixed.replace(/(start\s*:\s*)-\d+(?:\.\d+)?/g, '$10');
    fixed = fixed.replace(/(duration\s*:\s*)-\d+(?:\.\d+)?/g, '$11');

    return fixed.trim();
  }

  // Generates accurate AI prompt instructions reflecting current assets & resolution
  function generateAIInstructions(assets, aspect, duration) {
    const assetSummary = assets.length > 0
      ? assets.map((a, idx) => `- Asset ${idx} (${a.type.toUpperCase()}): "${a.name}" -> access via index ${idx} or assets[Object.keys(assets)[${idx}]]`).join('\n')
      : '- No assets uploaded yet. Use studio.addText() and studio.addShape() or fallback shapes.';

    return `# Code-to-Video Studio — Strict AI Motion Graphics Instructions

Write **ONLY pure JavaScript code** for the frame render function.
Do NOT include HTML, CSS, \`<script>\` tags, markdown explanations, or \`requestAnimationFrame\`.

## 1. Pre-Defined Execution Variables
Your code runs on every frame with these variables already defined:
- \`studio\`: Built-in Motion Graphics API (recommended)
- \`ctx\`: HTML5 CanvasRenderingContext2D (\`alpha: true\`)
- \`progress\`: Number from \`0.0\` to \`1.0\`
- \`currentTime\`: Current time in seconds (\`0\` to \`${duration}\`)
- \`duration\`: Total video duration in seconds (currently \`${duration}s\`)
- \`width\`: Canvas width in pixels (${aspect === '9:16' ? '720' : '1280'})
- \`height\`: Canvas height in pixels (${aspect === '9:16' ? '1280' : '720'})
- \`assets\`: Ordered map of uploaded media elements

## 2. Currently Available Project Assets
${assetSummary}

## 3. Supported \`studio\` JavaScript API (Use ONLY these functions)
- \`studio.clear()\` — Clears the canvas transparently.
- \`studio.background(color1, color2)\` — Solid color or vertical linear gradient.
- \`studio.addText(text, { x, y, fontSize, color, fontFamily, align, rotation, opacity, start, duration, animation })\`
- \`studio.addImage(assetIndex, { x, y, width, height, scale, rotation, opacity, start, duration, animation })\`
- \`studio.addVideo(assetIndex, { x, y, width, height, scale, rotation, opacity, start, duration, animation })\`
- \`studio.addShape(type, { x, y, width, height, color, radius, rotation, opacity, start, duration, animation })\`
  - Supported \`type\`: \`'rect'\`, \`'roundRect'\`, \`'circle'\`
- \`studio.addAudio(assetIndex, { start, duration, volume })\`
- \`studio.setTransition(type, { start, duration, color })\`
  - Supported \`type\`: \`'crossfade'\`, \`'wipeRight'\`

### Supported \`animation\` values:
\`'none'\`, \`'fadeIn'\`, \`'zoomIn'\`, \`'slideUp'\`, \`'slideLeft'\`, \`'float'\`, \`'pulse'\`

## 4. Rules to Avoid Errors
1. Never invent functions like \`studio.createScene()\` or \`studio.animate()\`.
2. Always position relative to \`width\` and \`height\` (e.g., \`width / 2\`, \`height * 0.35\`) so both 16:9 and 9:16 Shorts look clean.
3. Keep \`start >= 0\` and \`duration > 0\`.

## 5. Working Example
\`\`\`javascript
studio.background('#0f172a', '#1e1b4b');

studio.addShape('roundRect', {
  x: width / 2,
  y: height * 0.25,
  width: width * 0.7,
  height: 90,
  color: '#4f46e5',
  start: 0,
  duration: duration,
  animation: 'zoomIn'
});

studio.addText('LEVEL UP YOUR CONTENT', {
  x: width / 2,
  y: height * 0.25,
  fontSize: width > height ? 40 : 32,
  color: '#ffffff',
  start: 0.2,
  duration: duration - 0.2,
  animation: 'fadeIn'
});
\`\`\``;
  }

  return {
    createRuntimeAPI,
    validateCode,
    autoFixCode,
    generateAIInstructions
  };
})();