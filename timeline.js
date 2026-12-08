/**
 * timeline.js
 * Renders the multi-track timeline (Code Clips, Text, Motion, Image, Video, Audio),
 * handles dragging clips across time/tracks, edge trimming, splitting, zoom, and waveforms.
 */

window.StudioTimeline = (function () {
  let pixelsPerSecond = 80;
  let dragState = null;

  function setZoom(pxPerSec) {
    pixelsPerSecond = Math.max(30, Math.min(200, pxPerSec));
  }

  function getZoom() {
    return pixelsPerSecond;
  }

  function renderRuler(rulerCanvas, duration) {
    const totalWidth = Math.max(800, Math.ceil((duration + 2) * pixelsPerSecond));
    rulerCanvas.width = totalWidth;
    const ctx = rulerCanvas.getContext('2d');
    ctx.clearRect(0, 0, totalWidth, rulerCanvas.height);

    ctx.fillStyle = '#0d121d';
    ctx.fillRect(0, 0, totalWidth, rulerCanvas.height);

    ctx.strokeStyle = '#334155';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10px monospace';

    const step = pixelsPerSecond >= 100 ? 0.5 : 1;
    for (let t = 0; t <= duration + 2; t += step) {
      const x = Math.round(t * pixelsPerSecond);
      const isMajor = Math.abs(t % 1) < 0.01;
      ctx.beginPath();
      ctx.moveTo(x, isMajor ? 8 : 16);
      ctx.lineTo(x, 26);
      ctx.stroke();

      if (isMajor) {
        ctx.fillText(`${t}s`, x + 3, 14);
      }
    }
  }

  function drawClipWaveform(canvasEl, waveformData) {
    if (!waveformData || !waveformData.length) return;
    const ctx = canvasEl.getContext('2d');
    const w = canvasEl.width;
    const h = canvasEl.height;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#ccfbf1';

    const barWidth = Math.max(2, w / waveformData.length);
    for (let i = 0; i < waveformData.length; i++) {
      const amp = waveformData[i];
      const barH = Math.max(2, amp * (h * 0.85));
      ctx.fillRect(i * barWidth, (h - barH) / 2, Math.max(1, barWidth - 1), barH);
    }
  }

  function renderTimeline(state, callbacks) {
    const { clips, selectedClipId, duration, currentTime, importedAssets } = state;
    const timelineArea = document.getElementById('timelineCanvasArea');
    const rulerCanvas = document.getElementById('rulerCanvas');
    const lanes = document.querySelectorAll('.track-lane');

    const areaWidth = Math.max(
      document.getElementById('timelineScroll').clientWidth,
      Math.ceil((duration + 2) * pixelsPerSecond)
    );
    timelineArea.style.width = `${areaWidth}px`;
    renderRuler(rulerCanvas, duration);

    lanes.forEach(lane => {
      lane.innerHTML = '';
    });

    clips.forEach(clip => {
      const targetLane = document.querySelector(`.track-lane[data-track="${clip.track}"]`);
      if (!targetLane) return;

      const el = document.createElement('div');
      el.className = 'tl-clip' + (clip.id === selectedClipId ? ' selected' : '');
      el.dataset.clipId = clip.id;
      el.dataset.type = clip.type;
      el.style.left = `${clip.start * pixelsPerSecond}px`;
      el.style.width = `${Math.max(14, clip.duration * pixelsPerSecond)}px`;
      el.title = `${clip.name} (${clip.start.toFixed(1)}s - ${(clip.start + clip.duration).toFixed(1)}s)`;

      const leftHandle = document.createElement('div');
      leftHandle.className = 'clip-trim-handle left';
      leftHandle.dataset.action = 'trim-left';
      el.appendChild(leftHandle);

      if (clip.type === 'audio' && clip.assetId && importedAssets) {
        const asset = importedAssets.find(a => a.id === clip.assetId);
        if (asset && asset.waveform) {
          const wfCanvas = document.createElement('canvas');
          wfCanvas.className = 'clip-waveform';
          wfCanvas.width = Math.max(20, Math.floor(clip.duration * pixelsPerSecond));
          wfCanvas.height = 29;
          drawClipWaveform(wfCanvas, asset.waveform);
          el.appendChild(wfCanvas);
        }
      }

      const labelSpan = document.createElement('span');
      labelSpan.textContent = clip.name;
      el.appendChild(labelSpan);

      const rightHandle = document.createElement('div');
      rightHandle.className = 'clip-trim-handle right';
      rightHandle.dataset.action = 'trim-right';
      el.appendChild(rightHandle);

      el.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        callbacks.onSelectClip(clip.id);

        const action = e.target.dataset.action || 'move';
        dragState = {
          clipId: clip.id,
          action,
          startX: e.clientX,
          origStart: clip.start,
          origDuration: clip.duration,
          origTrack: clip.track
        };
      });

      targetLane.appendChild(el);
    });

    updatePlayheadPosition(currentTime);
  }

  function updatePlayheadPosition(currentTime) {
    const playhead = document.getElementById('playheadLine');
    if (playhead) {
      playhead.style.left = `${currentTime * pixelsPerSecond}px`;
    }
  }

  function bindGlobalTimelineEvents(getState, callbacks) {
    const rulerCanvas = document.getElementById('rulerCanvas');
    let scrubbingRuler = false;

    function scrubFromMouseEvent(e) {
      const rect = rulerCanvas.getBoundingClientRect();
      const x = Math.max(0, e.clientX - rect.left);
      const time = Math.min(getState().duration, x / pixelsPerSecond);
      callbacks.onScrubTime(time);
    }

    rulerCanvas.addEventListener('mousedown', (e) => {
      scrubbingRuler = true;
      scrubFromMouseEvent(e);
    });

    // Clicking empty space in any track lane deselects all clips
    document.querySelectorAll('.track-lane').forEach(lane => {
      lane.addEventListener('mousedown', (e) => {
        if (e.target === lane && callbacks.onDeselectAll) {
          callbacks.onDeselectAll();
        }
      });
    });

    window.addEventListener('mousemove', (e) => {
      if (scrubbingRuler) {
        scrubFromMouseEvent(e);
        return;
      }

      if (!dragState) return;
      const state = getState();
      const clip = state.clips.find(c => c.id === dragState.clipId);
      if (!clip) return;

      const deltaPx = e.clientX - dragState.startX;
      const deltaSec = deltaPx / pixelsPerSecond;

      if (dragState.action === 'move') {
        clip.start = Math.max(0, Number((dragState.origStart + deltaSec).toFixed(2)));

        const hoveredEl = document.elementFromPoint(e.clientX, e.clientY);
        const lane = hoveredEl ? hoveredEl.closest('.track-lane') : null;
        if (lane) {
          const targetTrack = lane.dataset.track;
          const visualTracks = ['code', 'text', 'motion', 'image', 'video'];
          if (visualTracks.includes(clip.track) && visualTracks.includes(targetTrack)) {
            clip.track = targetTrack;
          }
        }
        callbacks.onClipLiveUpdate(clip);
      } else if (dragState.action === 'trim-right') {
        clip.duration = Math.max(0.2, Number((dragState.origDuration + deltaSec).toFixed(2)));
        callbacks.onClipLiveUpdate(clip);
      } else if (dragState.action === 'trim-left') {
        const maxShift = dragState.origDuration - 0.2;
        const shift = Math.max(-dragState.origStart, Math.min(maxShift, deltaSec));
        clip.start = Number((dragState.origStart + shift).toFixed(2));
        clip.duration = Number((dragState.origDuration - shift).toFixed(2));
        callbacks.onClipLiveUpdate(clip);
      }
    });

    window.addEventListener('mouseup', () => {
      if (scrubbingRuler) {
        scrubbingRuler = false;
      }
      if (dragState) {
        dragState = null;
        callbacks.onCommitHistory();
      }
    });
  }

  return {
    setZoom,
    getZoom,
    renderTimeline,
    updatePlayheadPosition,
    bindGlobalTimelineEvents
  };
})();