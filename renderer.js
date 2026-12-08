/**
 * renderer.js
 * Renders timeline clips (Code Clips, Video, Image, Motion/Shape, Text),
 * scales logical coordinates cleanly to any export resolution (720p, 1080p, Custom),
 * applies per-clip & global animation speed multipliers for audio sync,
 * and mixes multi-track Audio.
 */

window.StudioRenderer = (function () {
  let renderedHitBoxes = [];
  let audioCtx = null;
  let activeAudioNodes = [];

  function ensureAudioContext() {
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        audioCtx = new AudioContextClass();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume();
    }
    return audioCtx;
  }

  async function decodeAudioAsset(blob) {
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return { audioBuffer: null, waveform: [] };
      const arrayBuf = await blob.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuf);

      const rawData = audioBuffer.getChannelData(0);
      const samples = 60;
      const blockSize = Math.floor(rawData.length / samples);
      const waveform = [];
      for (let i = 0; i < samples; i++) {
        let sum = 0;
        for (let j = 0; j < blockSize; j++) {
          sum += Math.abs(rawData[i * blockSize + j] || 0);
        }
        waveform.push(Math.min(1, (sum / blockSize) * 2.5));
      }
      return { audioBuffer, waveform };
    } catch (e) {
      return { audioBuffer: null, waveform: [] };
    }
  }

  function stopAllAudio() {
    activeAudioNodes.forEach(node => {
      try {
        node.source.stop();
        node.source.disconnect();
      } catch (e) {}
    });
    activeAudioNodes = [];
  }

  function startAudioPlayback(state, startTimeSec, destinationNode = null) {
    stopAllAudio();
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const targetDest = destinationNode || ctx.destination;
    const now = ctx.currentTime;
    const assetsPool = state.importedAssets || [];

    state.clips.filter(c => c.type === 'audio').forEach(clip => {
      const asset = assetsPool.find(a => a.id === clip.assetId);
      if (!asset || !asset.audioBuffer) return;

      const clipEnd = clip.start + clip.duration;
      if (clipEnd <= startTimeSec) return;

      const source = ctx.createBufferSource();
      source.buffer = asset.audioBuffer;

      const gainNode = ctx.createGain();
      const baseVol = (clip.volume !== undefined ? clip.volume : 100) / 100;
      const fadeIn = Number(clip.fadeIn) || 0;
      const fadeOut = Number(clip.fadeOut) || 0;

      const delay = Math.max(0, clip.start - startTimeSec);
      const offset = Math.max(0, startTimeSec - clip.start);
      const playDuration = Math.min(clip.duration - offset, asset.audioBuffer.duration - offset);
      if (playDuration <= 0) return;

      const startAt = now + delay;
      const effFadeIn = Math.min(fadeIn, playDuration);
      const effFadeOut = Math.min(fadeOut, Math.max(0, playDuration - effFadeIn));

      if (effFadeIn > 0 && offset < effFadeIn) {
        const startGain = Math.max(0.001, baseVol * (offset / effFadeIn));
        gainNode.gain.setValueAtTime(startGain, startAt);
        gainNode.gain.linearRampToValueAtTime(baseVol, startAt + (effFadeIn - offset));
      } else {
        gainNode.gain.setValueAtTime(baseVol, startAt);
      }

      if (effFadeOut > 0) {
        gainNode.gain.setValueAtTime(baseVol, startAt + playDuration - effFadeOut);
        gainNode.gain.linearRampToValueAtTime(0.001, startAt + playDuration);
      }

      source.connect(gainNode);
      gainNode.connect(targetDest);
      source.start(startAt, offset, playDuration);

      activeAudioNodes.push({ source, gainNode });
    });
  }

  function applyClipMotion(clip, localTime, effectiveSpeed = 1) {
    const anim = clip.animation || 'none';
    const scaledLocalTime = localTime * effectiveSpeed;
    const p = clip.duration > 0 ? Math.max(0, Math.min(1, scaledLocalTime / clip.duration)) : 1;
    let alpha = clip.opacity !== undefined ? clip.opacity : 1;
    let scale = (clip.scale !== undefined ? clip.scale : 100) / 100;
    let dx = 0;
    let dy = 0;

    if (anim === 'fadeIn') {
      alpha *= Math.min(1, p * 3);
    } else if (anim === 'zoomIn') {
      scale *= 0.65 + 0.35 * Math.min(1, p * 2.5);
      alpha *= Math.min(1, p * 3);
    } else if (anim === 'slideUp') {
      const ease = 1 - Math.pow(1 - Math.min(1, p * 2.5), 3);
      dy = (1 - ease) * 70;
      alpha *= Math.min(1, p * 3);
    } else if (anim === 'slideLeft') {
      const ease = 1 - Math.pow(1 - Math.min(1, p * 2.5), 3);
      dx = (1 - ease) * 90;
      alpha *= Math.min(1, p * 3);
    } else if (anim === 'float') {
      dy = Math.sin(scaledLocalTime * 4) * 12;
    } else if (anim === 'pulse') {
      scale *= 1 + Math.sin(scaledLocalTime * 6) * 0.05;
    }

    if (clip.transition === 'crossfade') {
      const edge = Math.min(0.4, clip.duration * 0.25);
      if (localTime < edge) alpha *= localTime / edge;
      if (clip.duration - localTime < edge) alpha *= (clip.duration - localTime) / edge;
    } else if (clip.transition === 'pop') {
      const popP = Math.min(1, scaledLocalTime / 0.35);
      scale *= 0.5 + 0.5 * popP;
    } else if (clip.transition === 'wipeRight') {
      const wipeP = Math.min(1, scaledLocalTime / 0.4);
      const ease = 1 - Math.pow(1 - wipeP, 3);
      dx -= (1 - ease) * 160;
      alpha *= ease;
    }

    return { alpha, scale, dx, dy };
  }

  function executeCodeClip(ctx, logicalWidth, logicalHeight, clip, currentTime, globalAnimSpeed, importedAssets, onRuntimeError) {
    if (!clip.code || !clip.code.trim()) return;

    const clipSpeed = clip.speed !== undefined ? Number(clip.speed) : 1;
    const effectiveSpeed = clipSpeed * globalAnimSpeed;
    const rawLocalTime = Math.max(0, currentTime - clip.start);
    const localTime = rawLocalTime * effectiveSpeed;
    const clipDuration = Math.max(0.01, clip.duration);
    const clipProgress = Math.max(0, Math.min(1, localTime / clipDuration));

    const legacyAssetsMap = {};
    importedAssets.forEach((a, idx) => {
      const key = `${a.name.replace(/[^a-zA-Z0-9_]/g, '_')}_${idx}`;
      legacyAssetsMap[key] = a.element;
    });

    const { alpha, scale, dx, dy } = applyClipMotion(clip, rawLocalTime, effectiveSpeed);
    const offsetX = (clip.x !== undefined ? clip.x : logicalWidth / 2) - logicalWidth / 2 + dx;
    const offsetY = (clip.y !== undefined ? clip.y : logicalHeight / 2) - logicalHeight / 2 + dy;
    const rad = ((clip.rotation || 0) * Math.PI) / 180;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.translate(logicalWidth / 2 + offsetX, logicalHeight / 2 + offsetY);
    ctx.rotate(rad);
    ctx.scale(scale, scale);
    ctx.translate(-logicalWidth / 2, -logicalHeight / 2);

    try {
      const dummyObjects = [];
      const runtimeStudio = window.StudioAPI.createRuntimeAPI(
        ctx, logicalWidth, logicalHeight, localTime, clipDuration, importedAssets, dummyObjects
      );
      const fn = new Function(
        'ctx', 'studio', 'progress', 'currentTime', 'duration', 'width', 'height', 'assets',
        clip.code
      );
      fn(ctx, runtimeStudio, clipProgress, localTime, clipDuration, logicalWidth, logicalHeight, legacyAssetsMap);
      if (onRuntimeError) onRuntimeError(null);
    } catch (err) {
      if (onRuntimeError) onRuntimeError(`Clip "${clip.name}": ${err.message}`);
    } finally {
      ctx.restore();
    }
  }

  function renderFrame(canvas, state, onRuntimeError) {
    const ctx = canvas.getContext('2d', { alpha: true });
    const actualW = canvas.width;
    const actualH = canvas.height;

    // Logical base coordinate space (matches preview & stored clip positions)
    const isPortrait = state.aspect === '9:16';
    const logicalW = isPortrait ? 720 : 1280;
    const logicalH = isPortrait ? 1280 : 720;

    const scaleX = actualW / logicalW;
    const scaleY = actualH / logicalH;

    const currentTime = state.currentTime;
    const globalAnimSpeed = state.globalAnimSpeed !== undefined ? Number(state.globalAnimSpeed) : 1;
    const importedAssets = state.importedAssets || [];

    renderedHitBoxes = [];

    ctx.save();
    ctx.clearRect(0, 0, actualW, actualH);
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, actualW, actualH);

    // Scale drawing context proportionally so 720p, 1080p, and custom resolutions frame identically
    ctx.scale(scaleX, scaleY);

    const layerOrder = ['code', 'video', 'image', 'motion', 'text'];
    const activeClips = state.clips.filter(
      c => c.type !== 'audio' && currentTime >= c.start && currentTime <= c.start + c.duration
    );

    activeClips.sort((a, b) => layerOrder.indexOf(a.track) - layerOrder.indexOf(b.track));

    activeClips.forEach(clip => {
      if (clip.type === 'code') {
        executeCodeClip(ctx, logicalW, logicalH, clip, currentTime, globalAnimSpeed, importedAssets, onRuntimeError);

        const w = clip.width || Math.round(logicalW * 0.85);
        const h = clip.height || Math.round(logicalH * 0.85);
        const x = clip.x !== undefined ? clip.x : logicalW / 2;
        const y = clip.y !== undefined ? clip.y : logicalH / 2;
        renderedHitBoxes.push({
          id: clip.id,
          clipRef: clip,
          x, y, width: w, height: h,
          rotation: clip.rotation || 0
        });
        return;
      }

      const clipSpeed = clip.speed !== undefined ? Number(clip.speed) : 1;
      const effectiveSpeed = clipSpeed * globalAnimSpeed;
      const localTime = currentTime - clip.start;
      const { alpha, scale, dx, dy } = applyClipMotion(clip, localTime, effectiveSpeed);

      const x = (clip.x !== undefined ? clip.x : logicalW / 2) + dx;
      const y = (clip.y !== undefined ? clip.y : logicalH / 2) + dy;
      const w = clip.width || 300;
      const h = clip.height || 180;
      const rad = ((clip.rotation || 0) * Math.PI) / 180;

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      ctx.translate(x, y);
      ctx.rotate(rad);
      ctx.scale(scale, scale);

      if (clip.type === 'video' || clip.type === 'image') {
        const asset = importedAssets.find(a => a.id === clip.assetId);
        if (asset && asset.element) {
          if (asset.element instanceof HTMLVideoElement && Number.isFinite(asset.element.duration) && asset.element.duration > 0) {
            const targetVidTime = (localTime * effectiveSpeed) % asset.element.duration;
            if (Math.abs(asset.element.currentTime - targetVidTime) > 0.08) {
              asset.element.currentTime = targetVidTime;
            }
          }
          ctx.drawImage(asset.element, -w / 2, -h / 2, w, h);
        }
      } else if (clip.type === 'motion') {
        ctx.fillStyle = clip.color || '#6366f1';
        if (clip.shapeType === 'circle') {
          ctx.beginPath();
          ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (clip.shapeType === 'roundRect' && ctx.roundRect) {
          ctx.beginPath();
          ctx.roundRect(-w / 2, -h / 2, w, h, 16);
          ctx.fill();
        } else {
          ctx.fillRect(-w / 2, -h / 2, w, h);
        }
      } else if (clip.type === 'text') {
        const fontSize = clip.fontSize || 42;
        ctx.fillStyle = clip.color || '#ffffff';
        ctx.font = `bold ${fontSize}px ${clip.fontFamily || 'sans-serif'}`;
        ctx.textAlign = clip.align || 'center';
        ctx.textBaseline = 'middle';
        if ('letterSpacing' in ctx && clip.spacing !== undefined) {
          ctx.letterSpacing = `${clip.spacing}px`;
        }
        ctx.fillText(clip.text || 'Text', 0, 0);
      }

      ctx.restore();

      renderedHitBoxes.push({
        id: clip.id,
        clipRef: clip,
        x, y, width: w, height: h,
        rotation: clip.rotation || 0
      });

      if (clip.id === state.selectedClipId) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rad);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(-w / 2 - 4, -h / 2 - 4, w + 8, h + 8);
        ctx.setLineDash([]);

        ctx.fillStyle = '#ffffff';
        const corners = [
          [-w / 2 - 4, -h / 2 - 4],
          [w / 2 + 4, -h / 2 - 4],
          [-w / 2 - 4, h / 2 + 4],
          [w / 2 + 4, h / 2 + 4]
        ];
        corners.forEach(([cx, cy]) => {
          ctx.fillRect(cx - 4, cy - 4, 8, 8);
        });
        ctx.restore();
      }
    });

    ctx.restore();
  }

  function hitTest(logicalX, logicalY) {
    for (let i = renderedHitBoxes.length - 1; i >= 0; i--) {
      const box = renderedHitBoxes[i];
      const halfW = (box.width || 100) / 2 + 8;
      const halfH = (box.height || 60) / 2 + 8;
      if (
        logicalX >= box.x - halfW &&
        logicalX <= box.x + halfW &&
        logicalY >= box.y - halfH &&
        logicalY <= box.y + halfH
      ) {
        return box;
      }
    }
    return null;
  }

  return {
    renderFrame,
    hitTest,
    decodeAudioAsset,
    startAudioPlayback,
    stopAllAudio,
    ensureAudioContext
  };
})();