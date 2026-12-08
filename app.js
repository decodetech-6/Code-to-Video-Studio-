/**
 * app.js
 * Main application controller orchestrating:
 * - Per-Clip Independent Code-to-Video System
 * - Global & Per-Clip Animation Speed Sync with Audio
 * - Auto-Trimmed Export Duration & Resolution-Independent 1080p/720p Scaling
 * - Separated Imported Assets & Generated Assets
 * - After Effects-Style Drag Numeric Scrubbers
 */

document.addEventListener('DOMContentLoaded', async () => {
  const SAMPLE_STARTER_CODE = `// Independent Clip Motion Script
// Params: ctx, studio, progress (0.0 to 1.0), currentTime, duration, width, height, assets

studio.background('#0f172a', '#1e1b4b');

studio.addShape('roundRect', {
  x: width / 2,
  y: height * 0.45,
  width: width * 0.65,
  height: 110,
  color: '#4f46e5',
  start: 0,
  duration: duration,
  animation: 'zoomIn'
});

studio.addText('SCENE ANIMATION', {
  x: width / 2,
  y: height * 0.45,
  fontSize: width > height ? 42 : 32,
  color: '#ffffff',
  start: 0.15,
  duration: duration - 0.15,
  animation: 'fadeIn'
});`;

  // --- Central Project State ---
  let state = {
    id: 'proj_' + Date.now(),
    name: 'Untitled Motion Project',
    aspect: '16:9',
    duration: 12,
    globalAnimSpeed: 1,
    currentTime: 0,
    importedAssets: [],
    generatedAssets: [],
    clips: [],
    selectedClipId: null
  };

  let isPlaying = false;
  let rafId = null;
  let lastTick = 0;

  const undoStack = [];
  const redoStack = [];
  let autosaveTimer = null;

  // DOM References
  const previewCanvas = document.getElementById('previewCanvas');
  const projectNameInput = document.getElementById('projectNameInput');
  const saveStatusBadge = document.getElementById('saveStatusBadge');
  const aspectSelect = document.getElementById('aspectSelect');
  const playPauseBtn = document.getElementById('playPauseBtn');
  const skipStartBtn = document.getElementById('skipStartBtn');
  const currentTimeLabel = document.getElementById('currentTimeLabel');
  const totalDurationLabel = document.getElementById('totalDurationLabel');
  const jsCodeEditor = document.getElementById('jsCodeEditor');
  const activeCodeClipLabel = document.getElementById('activeCodeClipLabel');

  // --- Helper Utilities ---
  function showToast(msg) {
    const toast = document.getElementById('toastNotification');
    toast.textContent = msg;
    toast.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.add('hidden'), 2800);
  }

  function formatTimecode(sec) {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const d = Math.floor((sec % 1) * 10);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${d}`;
  }

  function getCanvasResolution() {
    return state.aspect === '9:16'
      ? { width: 720, height: 1280 }
      : { width: 1280, height: 720 };
  }

  function applyAspectCanvas() {
    const res = getCanvasResolution();
    previewCanvas.width = res.width;
    previewCanvas.height = res.height;
  }

  // Automatically calculates exact active timeline end so blank trailing space isn't exported
  function getActiveTimelineDuration() {
    if (!state.clips || state.clips.length === 0) return state.duration;
    const maxEnd = Math.max(...state.clips.map(c => (Number(c.start) || 0) + (Number(c.duration) || 0)));
    return maxEnd > 0.1 ? Number(maxEnd.toFixed(2)) : state.duration;
  }

  // --- After Effects Drag Scrubbers Setup ---
  const scrubbers = {};

  function initDragScrubbers() {
    const make = (containerId, config) => {
      const el = document.getElementById(containerId);
      if (!el) return null;
      return window.StudioDragControls.createScrubber(el, config);
    };

    scrubbers.globalAnimSpeed = make('scrubGlobalAnimSpeed', {
      value: state.globalAnimSpeed,
      min: 0.1,
      max: 5.0,
      step: 0.05,
      decimals: 2,
      unit: 'x',
      onInput: (val) => {
        state.globalAnimSpeed = val;
        renderPreview();
        scheduleAutosave();
      },
      onChange: () => {
        pushHistorySnapshot();
      }
    });

    scrubbers.projectDuration = make('scrubProjectDuration', {
      value: state.duration,
      min: 1,
      max: 600,
      step: 1,
      decimals: 0,
      unit: 's',
      onInput: (val) => {
        state.duration = val;
        if (state.currentTime > state.duration) state.currentTime = 0;
        updateTransportLabels();
        refreshTimeline();
      },
      onChange: () => {
        pushHistorySnapshot();
      }
    });

    const bindClipProp = (id, propName, opts) => {
      scrubbers[propName] = make(id, {
        ...opts,
        onInput: (val) => {
          const clip = state.clips.find(c => c.id === state.selectedClipId);
          if (!clip) return;
          if (propName === 'opacity') {
            clip.opacity = Math.max(0, Math.min(1, val / 100));
          } else {
            clip[propName] = val;
          }
          refreshTimeline();
          renderPreview();
          scheduleAutosave();
        },
        onChange: () => {
          pushHistorySnapshot();
        }
      });
    };

    bindClipProp('scrubPropStart', 'start', { min: 0, max: 600, step: 0.1, decimals: 1, unit: 's' });
    bindClipProp('scrubPropDuration', 'duration', { min: 0.2, max: 600, step: 0.1, decimals: 1, unit: 's' });
    bindClipProp('scrubPropX', 'x', { min: -2000, max: 4000, step: 1, decimals: 0, unit: 'px' });
    bindClipProp('scrubPropY', 'y', { min: -2000, max: 4000, step: 1, decimals: 0, unit: 'px' });
    bindClipProp('scrubPropWidth', 'width', { min: 10, max: 4000, step: 1, decimals: 0, unit: 'px' });
    bindClipProp('scrubPropHeight', 'height', { min: 10, max: 4000, step: 1, decimals: 0, unit: 'px' });
    bindClipProp('scrubPropScale', 'scale', { min: 5, max: 500, step: 1, decimals: 0, unit: '%' });
    bindClipProp('scrubPropSpeed', 'speed', { min: 0.1, max: 10, step: 0.05, decimals: 2, unit: 'x' });
    bindClipProp('scrubPropRotation', 'rotation', { min: -360, max: 360, step: 1, decimals: 0, unit: '°' });
    bindClipProp('scrubPropOpacity', 'opacity', { min: 0, max: 100, step: 1, decimals: 0, unit: '%' });
    bindClipProp('scrubPropFontSize', 'fontSize', { min: 8, max: 300, step: 1, decimals: 0, unit: 'px' });
    bindClipProp('scrubPropSpacing', 'spacing', { min: -20, max: 100, step: 1, decimals: 0, unit: 'px' });
    bindClipProp('scrubPropVolume', 'volume', { min: 0, max: 200, step: 1, decimals: 0, unit: '%' });
    bindClipProp('scrubPropFadeIn', 'fadeIn', { min: 0, max: 30, step: 0.1, decimals: 1, unit: 's' });
    bindClipProp('scrubPropFadeOut', 'fadeOut', { min: 0, max: 30, step: 0.1, decimals: 1, unit: 's' });
  }

  // --- Undo / Redo History ---
  function pushHistorySnapshot() {
    const snapshot = JSON.stringify({
      name: state.name,
      aspect: state.aspect,
      duration: state.duration,
      globalAnimSpeed: state.globalAnimSpeed,
      clips: state.clips,
      generatedAssets: state.generatedAssets
    });
    if (undoStack.length > 0 && undoStack[undoStack.length - 1] === snapshot) return;
    undoStack.push(snapshot);
    if (undoStack.length > 40) undoStack.shift();
    redoStack.length = 0;
    updateUndoRedoButtons();
    scheduleAutosave();
  }

  function updateUndoRedoButtons() {
    document.getElementById('undoBtn').disabled = undoStack.length <= 1;
    document.getElementById('redoBtn').disabled = redoStack.length === 0;
  }

  function restoreSnapshot(jsonStr) {
    const snap = JSON.parse(jsonStr);
    state.name = snap.name;
    state.aspect = snap.aspect;
    state.duration = snap.duration;
    state.globalAnimSpeed = snap.globalAnimSpeed !== undefined ? snap.globalAnimSpeed : 1;
    state.clips = snap.clips;
    state.generatedAssets = snap.generatedAssets || [];
    state.selectedClipId = null;

    projectNameInput.value = state.name;
    aspectSelect.value = state.aspect;
    if (scrubbers.projectDuration) scrubbers.projectDuration.setValue(state.duration);
    if (scrubbers.globalAnimSpeed) scrubbers.globalAnimSpeed.setValue(state.globalAnimSpeed);
    applyAspectCanvas();
    syncCodeEditorWithSelection();
    refreshAllUI();
  }

  document.getElementById('undoBtn').addEventListener('click', () => {
    if (undoStack.length <= 1) return;
    const current = undoStack.pop();
    redoStack.push(current);
    restoreSnapshot(undoStack[undoStack.length - 1]);
    updateUndoRedoButtons();
  });

  document.getElementById('redoBtn').addEventListener('click', () => {
    if (redoStack.length === 0) return;
    const next = redoStack.pop();
    undoStack.push(next);
    restoreSnapshot(next);
    updateUndoRedoButtons();
  });

  // --- IndexedDB Save & Recovery ---
  function markUnsaved() {
    saveStatusBadge.textContent = 'Saving...';
    saveStatusBadge.className = 'save-badge unsaved';
  }

  function scheduleAutosave() {
    markUnsaved();
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => performSave(true), 1200);
  }

  async function performSave(isAuto = false) {
    try {
      const serializableImported = state.importedAssets.map(a => ({
        id: a.id,
        name: a.name,
        type: a.type,
        mimeType: a.mimeType,
        width: a.width || 0,
        height: a.height || 0,
        blob: a.blob
      }));

      await window.StudioStorage.saveProject({
        id: state.id,
        name: state.name,
        aspect: state.aspect,
        duration: state.duration,
        globalAnimSpeed: state.globalAnimSpeed,
        clips: state.clips,
        importedAssets: serializableImported,
        generatedAssets: state.generatedAssets
      });

      saveStatusBadge.textContent = 'Saved';
      saveStatusBadge.className = 'save-badge saved';
      if (!isAuto) showToast('Project saved locally.');
    } catch (err) {
      saveStatusBadge.textContent = 'Save Error';
      saveStatusBadge.className = 'save-badge unsaved';
      if (!isAuto) showToast('Failed to save project: ' + err.message);
    }
  }

  async function hydrateImportedAssets(rawAssets) {
    const hydrated = [];
    for (const item of rawAssets) {
      if (!item.blob) continue;
      const url = URL.createObjectURL(item.blob);

      if (item.type === 'image') {
        const img = await new Promise(res => {
          const el = new Image();
          el.onload = () => res(el);
          el.onerror = () => res(null);
          el.src = url;
        });
        if (img) {
          hydrated.push({
            ...item,
            objectUrl: url,
            width: img.naturalWidth || img.width || 0,
            height: img.naturalHeight || img.height || 0,
            element: img
          });
        }
      } else if (item.type === 'video') {
        const vid = await new Promise(res => {
          const el = document.createElement('video');
          el.muted = true;
          el.playsInline = true;
          el.preload = 'auto';
          el.onloadedmetadata = () => res(el);
          el.onerror = () => res(null);
          el.src = url;
        });
        if (vid) {
          hydrated.push({
            ...item,
            objectUrl: url,
            width: vid.videoWidth || 0,
            height: vid.videoHeight || 0,
            element: vid
          });
        }
      } else if (item.type === 'audio') {
        const { audioBuffer, waveform } = await window.StudioRenderer.decodeAudioAsset(item.blob);
        hydrated.push({
          ...item,
          objectUrl: url,
          element: null,
          audioBuffer,
          waveform
        });
      }
    }
    return hydrated;
  }

  async function loadProjectRecord(record) {
    pausePlayback();
    state.id = record.id;
    state.name = record.name || 'Untitled Project';
    state.aspect = record.aspect || '16:9';
    state.duration = record.duration || 12;
    state.globalAnimSpeed = record.globalAnimSpeed !== undefined ? record.globalAnimSpeed : 1;
    state.currentTime = 0;
    state.clips = record.clips || [];
    state.selectedClipId = null;

    const rawImported = record.importedAssets || record.assets || [];
    state.importedAssets = await hydrateImportedAssets(rawImported);
    state.generatedAssets = record.generatedAssets || [];

    projectNameInput.value = state.name;
    aspectSelect.value = state.aspect;
    if (scrubbers.projectDuration) scrubbers.projectDuration.setValue(state.duration);
    if (scrubbers.globalAnimSpeed) scrubbers.globalAnimSpeed.setValue(state.globalAnimSpeed);
    applyAspectCanvas();

    undoStack.length = 0;
    redoStack.length = 0;
    pushHistorySnapshot();
    syncCodeEditorWithSelection();
    refreshAllUI();
    saveStatusBadge.textContent = 'Saved';
    saveStatusBadge.className = 'save-badge saved';
  }

  // --- Tabs Navigation ---
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(btn.dataset.tab).classList.add('active');
    });
  });

  // --- SECTION B: IMPORTED ASSETS MANAGEMENT ---
  document.getElementById('mediaUploadInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    for (const file of files) {
      let type = 'image';
      if (file.type.startsWith('video/')) type = 'video';
      else if (file.type.startsWith('audio/')) type = 'audio';

      const newAsset = {
        id: 'imp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        name: file.name,
        type,
        mimeType: file.type || 'image/png',
        blob: file
      };

      const [hydrated] = await hydrateImportedAssets([newAsset]);
      if (hydrated) {
        state.importedAssets.push(hydrated);
      }
    }

    e.target.value = '';
    pushHistorySnapshot();
    refreshAllUI();
    showToast(`${files.length} file(s) added to Imported Assets.`);
  });

  function addImportedAssetToTimeline(asset) {
    const res = getCanvasResolution();
    let clipDur = 4;
    let w = res.width * 0.45;
    let h = res.height * 0.45;

    if (asset.type === 'image' && asset.element) {
      const natW = asset.width || asset.element.width || 200;
      const natH = asset.height || asset.element.height || 200;
      h = w * (natH / natW);
    } else if (asset.type === 'video' && asset.element) {
      const rawDur = Number.isFinite(asset.element.duration) && asset.element.duration > 0 ? asset.element.duration : 5;
      clipDur = Math.max(2, Number(rawDur.toFixed(1)));
      const natW = asset.width || asset.element.videoWidth || 1280;
      const natH = asset.height || asset.element.videoHeight || 720;
      h = w * (natH / natW);
    } else if (asset.type === 'audio' && asset.audioBuffer) {
      clipDur = Math.max(1, Number(asset.audioBuffer.duration.toFixed(1)));
    }

    const startAt = Number(state.currentTime.toFixed(2));
    if (startAt + clipDur > state.duration) {
      state.duration = Math.ceil(startAt + clipDur);
      if (scrubbers.projectDuration) scrubbers.projectDuration.setValue(state.duration);
    }

    const newClip = {
      id: 'clip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      track: asset.type,
      type: asset.type,
      name: asset.name,
      assetId: asset.id,
      start: startAt,
      duration: clipDur,
      x: Math.round(res.width / 2),
      y: Math.round(res.height / 2),
      width: Math.round(w),
      height: Math.round(h),
      scale: 100,
      speed: 1,
      rotation: 0,
      opacity: 1,
      animation: 'none',
      transition: 'none',
      volume: 100,
      fadeIn: 0,
      fadeOut: 0
    };

    state.clips.push(newClip);
    selectClip(newClip.id);
    pushHistorySnapshot();
    refreshAllUI();
  }

  function openAssetPreview(asset) {
    const modal = document.getElementById('assetPreviewModal');
    const title = document.getElementById('assetPreviewTitle');
    const body = document.getElementById('assetPreviewBody');
    title.textContent = `Preview: ${asset.name}`;
    body.innerHTML = '';

    if (asset.type === 'image' && asset.objectUrl) {
      const img = document.createElement('img');
      img.src = asset.objectUrl;
      img.style.maxWidth = '100%';
      img.style.maxHeight = '320px';
      img.style.borderRadius = '6px';
      body.appendChild(img);
    } else if (asset.type === 'video' && asset.objectUrl) {
      const vid = document.createElement('video');
      vid.src = asset.objectUrl;
      vid.controls = true;
      vid.style.maxWidth = '100%';
      vid.style.maxHeight = '320px';
      body.appendChild(vid);
    } else if (asset.type === 'audio' && asset.objectUrl) {
      const aud = document.createElement('audio');
      aud.src = asset.objectUrl;
      aud.controls = true;
      body.appendChild(aud);
    }

    const meta = document.createElement('p');
    meta.style.fontSize = '12px';
    meta.style.color = '#94a3b8';
    meta.textContent = `${asset.type.toUpperCase()} • ${asset.width ? `${asset.width}x${asset.height}px • ` : ''}${asset.mimeType}`;
    body.appendChild(meta);

    modal.classList.remove('hidden');
  }

  function renderImportedAssetsList() {
    const list = document.getElementById('importedAssetList');
    const countBadge = document.getElementById('importedAssetCount');
    countBadge.textContent = String(state.importedAssets.length);
    list.innerHTML = '';

    if (state.importedAssets.length === 0) {
      list.innerHTML = '<li class="empty-hint">No imported files yet.</li>';
      return;
    }

    state.importedAssets.forEach((asset, index) => {
      const li = document.createElement('li');
      li.className = 'asset-item';

      const thumbHtml = asset.type === 'image' && asset.objectUrl
        ? `<img src="${asset.objectUrl}" class="asset-thumb" alt="${asset.name}" />`
        : `<div class="asset-thumb">${asset.type === 'video' ? '🎞️' : '🎵'}</div>`;

      const dimInfo = asset.width && asset.height ? `${asset.width}×${asset.height}` : asset.type.toUpperCase();

      li.innerHTML = `
        <div class="asset-meta">
          ${thumbHtml}
          <div class="asset-info-col">
            <div class="asset-title-row">
              <span class="asset-idx-badge">Asset ${index}</span>
              <span class="asset-title" title="${asset.name}">${asset.name}</span>
            </div>
            <span class="asset-sub-info">${dimInfo} • ${asset.mimeType.split('/')[1] || asset.type}</span>
          </div>
        </div>
        <div class="asset-actions">
          <button class="btn small-btn secondary-btn" data-act="add" title="Add to Timeline">＋</button>
          <button class="btn small-btn secondary-btn" data-act="preview" title="Preview">👁</button>
          <button class="btn small-btn secondary-btn" data-act="rename" title="Rename">✎</button>
          <button class="btn small-btn secondary-btn" data-act="del" title="Delete">×</button>
        </div>
      `;

      li.querySelector('[data-act="add"]').onclick = () => addImportedAssetToTimeline(asset);
      li.querySelector('[data-act="preview"]').onclick = () => openAssetPreview(asset);
      li.querySelector('[data-act="rename"]').onclick = () => {
        const nextName = prompt('Rename imported asset:', asset.name);
        if (nextName && nextName.trim()) {
          asset.name = nextName.trim();
          pushHistorySnapshot();
          renderImportedAssetsList();
        }
      };
      li.querySelector('[data-act="del"]').onclick = () => {
        if (asset.objectUrl) URL.revokeObjectURL(asset.objectUrl);
        state.importedAssets.splice(index, 1);
        pushHistorySnapshot();
        refreshAllUI();
      };

      list.appendChild(li);
    });
  }

  document.getElementById('clearImportedAssetsBtn').addEventListener('click', () => {
    state.importedAssets.forEach(a => { if (a.objectUrl) URL.revokeObjectURL(a.objectUrl); });
    state.importedAssets = [];
    pushHistorySnapshot();
    refreshAllUI();
  });

  // --- SECTION A: GENERATED ASSETS MANAGEMENT ---
  function renderGeneratedAssetsList() {
    const list = document.getElementById('generatedAssetList');
    const countBadge = document.getElementById('generatedAssetCount');
    countBadge.textContent = String(state.generatedAssets.length);
    list.innerHTML = '';

    if (state.generatedAssets.length === 0) {
      list.innerHTML = '<li class="empty-hint">No generated assets yet.</li>';
      return;
    }

    state.generatedAssets.forEach((gen, index) => {
      const li = document.createElement('li');
      li.className = 'asset-item';
      li.innerHTML = `
        <div class="asset-meta">
          <div class="asset-thumb" style="background:${gen.color || '#4f46e5'}; color:#fff;">⚡</div>
          <div class="asset-info-col">
            <span class="asset-title" title="${gen.name}">${gen.name}</span>
            <span class="asset-sub-info">Generated ${gen.type} • ${gen.width}×${gen.height}</span>
          </div>
        </div>
        <div class="asset-actions">
          <button class="btn small-btn secondary-btn" data-act="insert" title="Insert onto Timeline">＋</button>
          <button class="btn small-btn secondary-btn" data-act="del" title="Remove">×</button>
        </div>
      `;

      li.querySelector('[data-act="insert"]').onclick = () => {
        const res = getCanvasResolution();
        const clip = {
          id: 'clip_' + Date.now(),
          track: 'motion',
          type: 'motion',
          name: gen.name,
          shapeType: gen.shapeType || 'roundRect',
          start: Number(state.currentTime.toFixed(2)),
          duration: 3,
          x: Math.round(res.width / 2),
          y: Math.round(res.height / 2),
          width: gen.width || 300,
          height: gen.height || 140,
          scale: 100,
          speed: 1,
          color: gen.color || '#6366f1',
          rotation: 0,
          opacity: 0.95,
          animation: 'zoomIn',
          transition: 'none'
        };
        state.clips.push(clip);
        selectClip(clip.id);
        pushHistorySnapshot();
        refreshAllUI();
      };

      li.querySelector('[data-act="del"]').onclick = () => {
        state.generatedAssets.splice(index, 1);
        pushHistorySnapshot();
        renderGeneratedAssetsList();
      };

      list.appendChild(li);
    });
  }

  document.getElementById('generateBadgeAssetBtn').addEventListener('click', () => {
    const palette = ['#6366f1', '#0d9488', '#e11d48', '#d97706', '#2563eb'];
    const color = palette[state.generatedAssets.length % palette.length];
    const genAsset = {
      id: 'gen_' + Date.now(),
      name: `Motion Card #${state.generatedAssets.length + 1}`,
      type: 'shape',
      shapeType: 'roundRect',
      color,
      width: 340,
      height: 150
    };
    state.generatedAssets.push(genAsset);
    pushHistorySnapshot();
    renderGeneratedAssetsList();
    showToast(`Generated "${genAsset.name}" in Generated Assets.`);
  });

  document.getElementById('clearGeneratedAssetsBtn').addEventListener('click', () => {
    state.generatedAssets = [];
    pushHistorySnapshot();
    renderGeneratedAssetsList();
  });

  // Quick Add Text / Shape buttons
  document.getElementById('addTextClipBtn').addEventListener('click', () => {
    const res = getCanvasResolution();
    const clip = {
      id: 'clip_' + Date.now(),
      track: 'text',
      type: 'text',
      name: 'Title Text',
      text: 'YOUR TITLE HERE',
      start: Number(state.currentTime.toFixed(2)),
      duration: 3,
      x: Math.round(res.width / 2),
      y: Math.round(res.height / 2),
      width: 420,
      height: 60,
      scale: 100,
      speed: 1,
      fontSize: 44,
      spacing: 0,
      color: '#ffffff',
      fontFamily: 'sans-serif',
      align: 'center',
      rotation: 0,
      opacity: 1,
      animation: 'fadeIn',
      transition: 'none'
    };
    state.clips.push(clip);
    selectClip(clip.id);
    pushHistorySnapshot();
    refreshAllUI();
  });

  document.getElementById('addShapeClipBtn').addEventListener('click', () => {
    const res = getCanvasResolution();
    const clip = {
      id: 'clip_' + Date.now(),
      track: 'motion',
      type: 'motion',
      name: 'Motion Box',
      shapeType: 'roundRect',
      start: Number(state.currentTime.toFixed(2)),
      duration: 3,
      x: Math.round(res.width / 2),
      y: Math.round(res.height / 2),
      width: 300,
      height: 140,
      scale: 100,
      speed: 1,
      color: '#6366f1',
      rotation: 0,
      opacity: 0.9,
      animation: 'zoomIn',
      transition: 'none'
    };
    state.clips.push(clip);
    selectClip(clip.id);
    pushHistorySnapshot();
    refreshAllUI();
  });

  // --- 1. TIMELINE-BASED PER-CLIP CODE-TO-VIDEO SYSTEM ---
  function getSelectedClip() {
    return state.clips.find(c => c.id === state.selectedClipId) || null;
  }

  function selectClip(clipId) {
    state.selectedClipId = clipId;
    syncCodeEditorWithSelection();
  }

  function deselectAllClips() {
    state.selectedClipId = null;
    syncCodeEditorWithSelection();
    refreshTimeline();
    syncPropertiesPanel();
    renderPreview();
  }

  function syncCodeEditorWithSelection() {
    const clip = getSelectedClip();
    if (!clip) {
      jsCodeEditor.value = '';
      activeCodeClipLabel.textContent = 'No clip selected — editor cleared';
      return;
    }

    if (clip.type === 'code') {
      jsCodeEditor.value = clip.code || '';
      activeCodeClipLabel.textContent = `Editing Clip: "${clip.name}" (${clip.start.toFixed(1)}s – ${(clip.start + clip.duration).toFixed(1)}s)`;
    } else {
      jsCodeEditor.value = '';
      activeCodeClipLabel.textContent = `Selected "${clip.name}" (${clip.type}) — click '＋ New Clip' to add a code clip`;
    }
  }

  function createIndependentCodeClip(codeString) {
    const res = getCanvasResolution();
    const codeClipCount = state.clips.filter(c => c.type === 'code').length + 1;

    let startAt = Number(state.currentTime.toFixed(2));
    const existingCodeClips = state.clips.filter(c => c.type === 'code');
    if (existingCodeClips.length > 0 && startAt === 0) {
      const maxEnd = Math.max(...existingCodeClips.map(c => c.start + c.duration));
      startAt = Number(maxEnd.toFixed(2));
    }

    // Match audio clip duration if an audio track exists and no explicit duration is set
    const audioClips = state.clips.filter(c => c.type === 'audio');
    let defaultDur = 4;
    if (audioClips.length > 0 && existingCodeClips.length === 0) {
      const audioEnd = Math.max(...audioClips.map(a => a.start + a.duration));
      if (audioEnd > startAt) defaultDur = Number((audioEnd - startAt).toFixed(2));
    }

    const newClip = {
      id: 'code_clip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      track: 'code',
      type: 'code',
      name: `Code Scene ${codeClipCount}`,
      code: codeString,
      start: startAt,
      duration: defaultDur,
      x: Math.round(res.width / 2),
      y: Math.round(res.height / 2),
      width: Math.round(res.width * 0.85),
      height: Math.round(res.height * 0.85),
      scale: 100,
      speed: 1,
      rotation: 0,
      opacity: 1,
      animation: 'none',
      transition: 'none'
    };

    if (newClip.start + newClip.duration > state.duration) {
      state.duration = Math.ceil(newClip.start + newClip.duration);
      if (scrubbers.projectDuration) scrubbers.projectDuration.setValue(state.duration);
    }

    state.clips.push(newClip);
    selectClip(newClip.id);
    pushHistorySnapshot();
    refreshAllUI();
    showToast(`Created "${newClip.name}" (${newClip.duration}s) on timeline.`);
  }

  function applyCodeHandler(forceCreateNew = false) {
    const rawCode = jsCodeEditor.value;
    if (!rawCode.trim()) {
      showToast('Write some JavaScript code first before applying.');
      return;
    }

    const errors = window.StudioAPI.validateCode(rawCode, state.importedAssets.length, state.duration);
    const valBox = document.getElementById('validatorBox');
    const valList = document.getElementById('validatorList');
    const autoFixBtn = document.getElementById('autoFixCodeBtn');

    if (errors.length > 0) {
      valBox.classList.remove('hidden');
      autoFixBtn.classList.remove('hidden');
      valList.innerHTML = errors.map(e => `<li>${e}</li>`).join('');
      return;
    }

    valBox.classList.add('hidden');
    autoFixBtn.classList.add('hidden');

    const selected = getSelectedClip();
    if (!forceCreateNew && selected && selected.type === 'code') {
      selected.code = rawCode;
      syncCodeEditorWithSelection();
      pushHistorySnapshot();
      refreshAllUI();
      showToast(`Updated "${selected.name}".`);
    } else {
      createIndependentCodeClip(rawCode);
    }
  }

  document.getElementById('applyCodeToClipBtn').addEventListener('click', () => applyCodeHandler(false));
  document.getElementById('createNewCodeClipBtn').addEventListener('click', () => applyCodeHandler(true));

  document.getElementById('autoFixCodeBtn').addEventListener('click', () => {
    jsCodeEditor.value = window.StudioAPI.autoFixCode(jsCodeEditor.value, state.importedAssets.length);
    applyCodeHandler(false);
  });

  document.getElementById('closeValidatorBtn').addEventListener('click', () => {
    document.getElementById('validatorBox').classList.add('hidden');
  });

  document.getElementById('insertStarterCodeBtn').addEventListener('click', () => {
    jsCodeEditor.value = SAMPLE_STARTER_CODE;
  });

  document.getElementById('copyAiPromptBtn').addEventListener('click', () => {
    const instructions = window.StudioAPI.generateAIInstructions(state.importedAssets, state.aspect, state.duration);
    const tempArea = document.createElement('textarea');
    tempArea.value = instructions;
    document.body.appendChild(tempArea);
    tempArea.select();
    document.execCommand('copy');
    document.body.removeChild(tempArea);
    showToast('AI Instructions copied! Paste into any AI to generate valid clip JS.');
  });

  // --- Templates Library ---
  async function renderTemplatesGrid() {
    const grid = document.getElementById('templateGrid');
    const customList = await window.StudioStorage.getCustomTemplates();
    const allTemplates = window.StudioTemplates.getAllTemplates(customList);

    grid.innerHTML = '';
    allTemplates.forEach(tpl => {
      const card = document.createElement('div');
      card.className = 'template-card';
      card.innerHTML = `
        <span class="tpl-badge">${tpl.category || 'Custom'}</span>
        <span class="tpl-name">${tpl.name}</span>
      `;
      card.onclick = () => applyTemplate(tpl);
      grid.appendChild(card);
    });
  }

  function applyTemplate(tpl) {
    const res = getCanvasResolution();
    const scaleX = res.width / 1280;
    const scaleY = res.height / 720;

    (tpl.clips || []).forEach((c, idx) => {
      const cloned = JSON.parse(JSON.stringify(c));
      cloned.id = 'clip_' + Date.now() + '_' + idx;
      cloned.track = cloned.type === 'text' ? 'text' : (cloned.type === 'code' ? 'code' : 'motion');
      cloned.start = Number(state.currentTime.toFixed(2));
      cloned.scale = cloned.scale || 100;
      cloned.speed = cloned.speed || 1;
      cloned.x = Math.round((cloned.x || 640) * scaleX);
      cloned.y = Math.round((cloned.y || 360) * scaleY);
      cloned.width = Math.round((cloned.width || 300) * scaleX);
      if (cloned.fontSize) cloned.fontSize = Math.round(cloned.fontSize * Math.min(1, scaleX * 1.35));
      state.clips.push(cloned);
      selectClip(cloned.id);
    });

    if (tpl.code) {
      createIndependentCodeClip(tpl.code);
      return;
    }

    pushHistorySnapshot();
    refreshAllUI();
    showToast(`Applied template: ${tpl.name}`);
  }

  document.getElementById('saveCustomTemplateBtn').addEventListener('click', async () => {
    const selected = getSelectedClip();
    const customTpl = {
      id: 'custom_tpl_' + Date.now(),
      category: 'My Template',
      name: `${state.name} Preset`,
      clips: JSON.parse(JSON.stringify(state.clips.filter(c => c.type === 'text' || c.type === 'motion'))),
      code: selected && selected.type === 'code' ? selected.code : ''
    };
    await window.StudioStorage.saveCustomTemplate(customTpl);
    await renderTemplatesGrid();
    showToast('Saved current design as a reusable template!');
  });

  // --- Properties Inspector Panel ---
  function syncPropertiesPanel() {
    const clip = getSelectedClip();
    const emptyEl = document.getElementById('noSelectionState');
    const formEl = document.getElementById('propertiesForm');
    const delBtn = document.getElementById('deleteSelectedClipBtn');
    const dupBtn = document.getElementById('duplicateSelectedClipBtn');

    if (!clip) {
      emptyEl.classList.remove('hidden');
      formEl.classList.add('hidden');
      delBtn.classList.add('hidden');
      dupBtn.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    formEl.classList.remove('hidden');
    delBtn.classList.remove('hidden');
    dupBtn.classList.remove('hidden');

    document.getElementById('propName').value = clip.name || '';
    if (scrubbers.start) scrubbers.start.setValue(clip.start);
    if (scrubbers.duration) scrubbers.duration.setValue(clip.duration);

    const isAudio = clip.type === 'audio';
    document.getElementById('visualPropsSection').classList.toggle('hidden', isAudio);
    document.getElementById('audioPropsSection').classList.toggle('hidden', !isAudio);
    document.getElementById('textPropsSection').classList.toggle('hidden', clip.type !== 'text');
    document.getElementById('shapePropsSection').classList.toggle('hidden', clip.type !== 'motion');

    if (!isAudio) {
      if (scrubbers.x) scrubbers.x.setValue(Math.round(clip.x || 0));
      if (scrubbers.y) scrubbers.y.setValue(Math.round(clip.y || 0));
      if (scrubbers.width) scrubbers.width.setValue(Math.round(clip.width || 100));
      if (scrubbers.height) scrubbers.height.setValue(Math.round(clip.height || 100));
      if (scrubbers.scale) scrubbers.scale.setValue(Math.round(clip.scale !== undefined ? clip.scale : 100));
      if (scrubbers.speed) scrubbers.speed.setValue(clip.speed !== undefined ? clip.speed : 1);
      if (scrubbers.rotation) scrubbers.rotation.setValue(Math.round(clip.rotation || 0));
      if (scrubbers.opacity) scrubbers.opacity.setValue(Math.round((clip.opacity !== undefined ? clip.opacity : 1) * 100));
      document.getElementById('propAnimation').value = clip.animation || 'none';
      document.getElementById('propTransition').value = clip.transition || 'none';
    }

    if (clip.type === 'text') {
      document.getElementById('propTextContent').value = clip.text || '';
      if (scrubbers.fontSize) scrubbers.fontSize.setValue(clip.fontSize || 42);
      if (scrubbers.spacing) scrubbers.spacing.setValue(clip.spacing || 0);
      document.getElementById('propColor').value = clip.color || '#ffffff';
      document.getElementById('propFontFamily').value = clip.fontFamily || 'sans-serif';
      document.getElementById('propTextAlign').value = clip.align || 'center';
    } else if (clip.type === 'motion') {
      document.getElementById('propShapeType').value = clip.shapeType || 'rect';
      document.getElementById('propShapeColor').value = clip.color || '#6366f1';
    } else if (isAudio) {
      if (scrubbers.volume) scrubbers.volume.setValue(clip.volume !== undefined ? clip.volume : 100);
      if (scrubbers.fadeIn) scrubbers.fadeIn.setValue(clip.fadeIn || 0);
      if (scrubbers.fadeOut) scrubbers.fadeOut.setValue(clip.fadeOut || 0);
    }
  }

  document.getElementById('propertiesForm').addEventListener('input', () => {
    const clip = getSelectedClip();
    if (!clip) return;

    clip.name = document.getElementById('propName').value;
    if (clip.type !== 'audio') {
      clip.animation = document.getElementById('propAnimation').value;
      clip.transition = document.getElementById('propTransition').value;
    }
    if (clip.type === 'text') {
      clip.text = document.getElementById('propTextContent').value;
      clip.color = document.getElementById('propColor').value;
      clip.fontFamily = document.getElementById('propFontFamily').value;
      clip.align = document.getElementById('propTextAlign').value;
    } else if (clip.type === 'motion') {
      clip.shapeType = document.getElementById('propShapeType').value;
      clip.color = document.getElementById('propShapeColor').value;
    }

    syncCodeEditorWithSelection();
    refreshTimeline();
    renderPreview();
    scheduleAutosave();
  });

  document.getElementById('propertiesForm').addEventListener('change', () => {
    pushHistorySnapshot();
  });

  // --- Interactive Preview Canvas Selection & Dragging ---
  let canvasDrag = null;

  function getCanvasCoords(e) {
    const rect = previewCanvas.getBoundingClientRect();
    const res = getCanvasResolution();
    const scaleX = res.width / rect.width;
    const scaleY = res.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  }

  previewCanvas.addEventListener('mousedown', (e) => {
    const pt = getCanvasCoords(e);
    const hit = window.StudioRenderer.hitTest(pt.x, pt.y);

    if (hit && hit.clipRef) {
      selectClip(hit.clipRef.id);
      canvasDrag = {
        clip: hit.clipRef,
        offsetX: pt.x - hit.clipRef.x,
        offsetY: pt.y - hit.clipRef.y
      };
      refreshTimeline();
      syncPropertiesPanel();
      renderPreview();
    } else {
      deselectAllClips();
    }
  });

  window.addEventListener('mousemove', (e) => {
    if (!canvasDrag) return;
    const pt = getCanvasCoords(e);
    canvasDrag.clip.x = Math.round(pt.x - canvasDrag.offsetX);
    canvasDrag.clip.y = Math.round(pt.y - canvasDrag.offsetY);
    syncPropertiesPanel();
    renderPreview();
  });

  window.addEventListener('mouseup', () => {
    if (canvasDrag) {
      canvasDrag = null;
      pushHistorySnapshot();
    }
  });

  // --- Timeline Actions (Split, Duplicate, Delete, Zoom) ---
  function deleteSelectedClip() {
    if (!state.selectedClipId) return;
    state.clips = state.clips.filter(c => c.id !== state.selectedClipId);
    selectClip(null);
    pushHistorySnapshot();
    refreshAllUI();
  }

  function duplicateSelectedClip() {
    const clip = getSelectedClip();
    if (!clip) {
      showToast('Select a clip first to duplicate it.');
      return;
    }
    const copy = JSON.parse(JSON.stringify(clip));
    copy.id = 'clip_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5);
    copy.start = Number((clip.start + clip.duration).toFixed(2));
    copy.name = clip.name + ' (Copy)';

    if (copy.start + copy.duration > state.duration) {
      state.duration = Math.ceil(copy.start + copy.duration);
      if (scrubbers.projectDuration) scrubbers.projectDuration.setValue(state.duration);
    }

    state.clips.push(copy);
    selectClip(copy.id);
    pushHistorySnapshot();
    refreshAllUI();
    showToast(`Duplicated "${clip.name}".`);
  }

  function splitSelectedClipAtPlayhead() {
    const clip = getSelectedClip();
    if (!clip) {
      showToast('Select a clip first to split it at the playhead.');
      return;
    }
    const t = state.currentTime;
    if (t <= clip.start + 0.15 || t >= clip.start + clip.duration - 0.15) {
      showToast('Move playhead inside the selected clip to split.');
      return;
    }

    const firstDur = Number((t - clip.start).toFixed(2));
    const secondDur = Number((clip.duration - firstDur).toFixed(2));

    clip.duration = firstDur;
    const secondClip = JSON.parse(JSON.stringify(clip));
    secondClip.id = 'clip_' + Date.now();
    secondClip.start = Number(t.toFixed(2));
    secondClip.duration = secondDur;
    secondClip.name = clip.name + ' (Part 2)';

    state.clips.push(secondClip);
    selectClip(secondClip.id);
    pushHistorySnapshot();
    refreshAllUI();
    showToast('Clip split at playhead.');
  }

  document.getElementById('splitClipBtn').addEventListener('click', splitSelectedClipAtPlayhead);
  document.getElementById('duplicateClipBtn').addEventListener('click', duplicateSelectedClip);
  document.getElementById('duplicateSelectedClipBtn').addEventListener('click', duplicateSelectedClip);
  document.getElementById('deleteClipBtn').addEventListener('click', deleteSelectedClip);
  document.getElementById('deleteSelectedClipBtn').addEventListener('click', deleteSelectedClip);

  document.getElementById('timelineZoomInput').addEventListener('input', (e) => {
    window.StudioTimeline.setZoom(parseInt(e.target.value, 10));
    refreshTimeline();
  });

  window.StudioTimeline.bindGlobalTimelineEvents(
    () => state,
    {
      onSelectClip(clipId) {
        selectClip(clipId);
        refreshTimeline();
        syncPropertiesPanel();
        renderPreview();
      },
      onDeselectAll() {
        deselectAllClips();
      },
      onScrubTime(timeSec) {
        pausePlayback();
        state.currentTime = timeSec;
        updateTransportLabels();
        window.StudioTimeline.updatePlayheadPosition(state.currentTime);
        renderPreview();
      },
      onClipLiveUpdate() {
        syncCodeEditorWithSelection();
        refreshTimeline();
        syncPropertiesPanel();
        renderPreview();
      },
      onCommitHistory() {
        pushHistorySnapshot();
      }
    }
  );

  // --- Playback Engine ---
  function renderPreview() {
    window.StudioRenderer.renderFrame(previewCanvas, state, (errMsg) => {
      if (errMsg) {
        const valBox = document.getElementById('validatorBox');
        valBox.classList.remove('hidden');
        document.getElementById('validatorList').innerHTML = `<li>Runtime Error: ${errMsg}</li>`;
      }
    });
  }

  function updateTransportLabels() {
    currentTimeLabel.textContent = formatTimecode(state.currentTime);
    totalDurationLabel.textContent = formatTimecode(getActiveTimelineDuration());
  }

  function playbackLoop(now) {
    if (!isPlaying) return;
    if (!lastTick) lastTick = now;
    const dt = (now - lastTick) / 1000;
    lastTick = now;

    const loopEnd = getActiveTimelineDuration();
    state.currentTime += dt;
    if (state.currentTime >= loopEnd) {
      state.currentTime = 0;
      window.StudioRenderer.startAudioPlayback(state, 0);
    }

    updateTransportLabels();
    window.StudioTimeline.updatePlayheadPosition(state.currentTime);
    renderPreview();
    rafId = requestAnimationFrame(playbackLoop);
  }

  function startPlayback() {
    if (isPlaying) return;
    isPlaying = true;
    lastTick = 0;
    playPauseBtn.textContent = '⏸ Pause';
    window.StudioRenderer.startAudioPlayback(state, state.currentTime);
    rafId = requestAnimationFrame(playbackLoop);
  }

  function pausePlayback() {
    isPlaying = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    playPauseBtn.textContent = '▶ Play';
    window.StudioRenderer.stopAllAudio();
  }

  playPauseBtn.addEventListener('click', () => {
    if (isPlaying) pausePlayback();
    else startPlayback();
  });

  skipStartBtn.addEventListener('click', () => {
    pausePlayback();
    state.currentTime = 0;
    updateTransportLabels();
    window.StudioTimeline.updatePlayheadPosition(0);
    renderPreview();
  });

  // --- Top Toolbar & Settings Listeners ---
  projectNameInput.addEventListener('input', () => {
    state.name = projectNameInput.value;
    scheduleAutosave();
  });

  aspectSelect.addEventListener('change', () => {
    state.aspect = aspectSelect.value;
    applyAspectCanvas();
    pushHistorySnapshot();
    renderPreview();
  });

  document.getElementById('saveNowBtn').addEventListener('click', () => performSave(false));

  // ZIP Backup & Restore
  document.getElementById('backupZipBtn').addEventListener('click', async () => {
    try {
      showToast('Creating ZIP backup...');
      const zipBlob = await window.StudioStorage.exportProjectToZip(state);
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_backup.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast('Project ZIP backup downloaded!');
    } catch (err) {
      showToast('ZIP Backup failed: ' + err.message);
    }
  });

  document.getElementById('restoreZipInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      showToast('Restoring project from ZIP...');
      const restored = await window.StudioStorage.importProjectFromZip(file);
      await loadProjectRecord(restored);
      await performSave(true);
      showToast('Project restored successfully!');
    } catch (err) {
      showToast('Restore failed: ' + err.message);
    }
    e.target.value = '';
  });

  // Recent Projects & Crash Recovery Modal
  document.getElementById('projectsModalBtn').addEventListener('click', async () => {
    const modal = document.getElementById('projectsModal');
    const list = document.getElementById('recentProjectsList');
    const projects = await window.StudioStorage.getAllProjects();

    list.innerHTML = '';
    if (projects.length === 0) {
      list.innerHTML = '<li class="empty-hint">No saved projects yet.</li>';
    } else {
      projects.forEach(p => {
        const li = document.createElement('li');
        li.className = 'project-row';
        const dateStr = new Date(p.updatedAt || Date.now()).toLocaleString();
        li.innerHTML = `
          <div>
            <strong>${p.name}</strong><br/>
            <small style="color:#94a3b8">${p.aspect} • ${p.duration}s • Saved ${dateStr}</small>
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn small-btn primary-btn" data-open="${p.id}">Open</button>
            <button class="btn small-btn secondary-btn" data-del="${p.id}">🗑️</button>
          </div>
        `;
        li.querySelector('[data-open]').onclick = async () => {
          const fullProj = await window.StudioStorage.getProject(p.id);
          if (fullProj) {
            await loadProjectRecord(fullProj);
            modal.classList.add('hidden');
            showToast(`Loaded "${fullProj.name}"`);
          }
        };
        li.querySelector('[data-del]').onclick = async () => {
          await window.StudioStorage.deleteProject(p.id);
          li.remove();
        };
        list.appendChild(li);
      });
    }

    modal.classList.remove('hidden');
  });

  document.getElementById('newProjectBtn').addEventListener('click', async () => {
    await loadProjectRecord({
      id: 'proj_' + Date.now(),
      name: 'New Motion Project',
      aspect: '16:9',
      duration: 12,
      globalAnimSpeed: 1,
      clips: [],
      importedAssets: [],
      generatedAssets: []
    });
    document.getElementById('projectsModal').classList.add('hidden');
    showToast('Created new project.');
  });

  document.querySelectorAll('.close-modal').forEach(btn => {
    btn.addEventListener('click', () => {
      document.getElementById(btn.dataset.target).classList.add('hidden');
    });
  });

  // --- Video Export (Auto-Trimmed Duration + Proper 1080p/720p Scaling) ---
  function updateExportDurationPreview() {
    const mode = document.getElementById('exportRangeSelect').value;
    const autoDur = getActiveTimelineDuration();
    const chosenDur = mode === 'auto' ? autoDur : state.duration;
    document.getElementById('exportDurationPreview').textContent =
      `Will export ${chosenDur.toFixed(1)}s (Active content ends at ${autoDur.toFixed(1)}s)`;
  }

  document.getElementById('exportRangeSelect').addEventListener('change', updateExportDurationPreview);

  document.getElementById('openExportBtn').addEventListener('click', () => {
    pausePlayback();
    updateExportDurationPreview();
    document.getElementById('exportProgressContainer').classList.add('hidden');
    document.getElementById('confirmStartExportBtn').disabled = false;
    document.getElementById('exportModal').classList.remove('hidden');
  });

  document.getElementById('exportResSelect').addEventListener('change', (e) => {
    document.getElementById('customResRow').classList.toggle('hidden', e.target.value !== 'custom');
  });

  let ffmpegInstance = null;

  document.getElementById('confirmStartExportBtn').addEventListener('click', async () => {
    const format = document.getElementById('exportFormatSelect').value;
    const resChoice = document.getElementById('exportResSelect').value;
    const rangeChoice = document.getElementById('exportRangeSelect').value;
    const fps = parseInt(document.getElementById('exportFpsSelect').value, 10);
    const isPortrait = state.aspect === '9:16';

    const exportDuration = rangeChoice === 'auto' ? getActiveTimelineDuration() : state.duration;

    let outW = 1280;
    let outH = 720;
    if (resChoice === 'custom') {
      outW = parseInt(document.getElementById('exportCustomW').value, 10) || 1280;
      outH = parseInt(document.getElementById('exportCustomH').value, 10) || 720;
      outW = Math.max(2, outW & ~1);
      outH = Math.max(2, outH & ~1);
    } else if (resChoice === '1080') {
      outW = isPortrait ? 1080 : 1920;
      outH = isPortrait ? 1920 : 1080;
    } else {
      outW = isPortrait ? 720 : 1280;
      outH = isPortrait ? 1280 : 720;
    }

    const startBtn = document.getElementById('confirmStartExportBtn');
    const progBox = document.getElementById('exportProgressContainer');
    const statusLbl = document.getElementById('exportStatusLabel');
    const pctLbl = document.getElementById('exportPercentLabel');
    const fillBar = document.getElementById('exportProgressFill');

    startBtn.disabled = true;
    progBox.classList.remove('hidden');

    const prevSelected = state.selectedClipId;
    state.selectedClipId = null;

    // Render onto an offscreen export canvas so preview UI layout isn't distorted
    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = outW;
    exportCanvas.height = outH;

    try {
      if (format === 'webm') {
        await exportWebMWithAudio(exportCanvas, exportDuration, outW, outH, fps, statusLbl, pctLbl, fillBar);
      } else {
        await exportMP4WithFFmpeg(exportCanvas, exportDuration, outW, outH, fps, statusLbl, pctLbl, fillBar);
      }
      showToast(`Exported ${exportDuration.toFixed(1)}s video at ${outW}x${outH}!`);
    } catch (err) {
      showToast('Export Error: ' + err.message);
    } finally {
      state.selectedClipId = prevSelected;
      state.currentTime = 0;
      applyAspectCanvas();
      renderPreview();
      updateTransportLabels();
      if (window.StudioTimeline && window.StudioTimeline.updatePlayheadPosition) {
        window.StudioTimeline.updatePlayheadPosition(0);
      }
      startBtn.disabled = false;
      document.getElementById('exportModal').classList.add('hidden');
    }
  });

  async function exportWebMWithAudio(targetCanvas, exportDuration, w, h, fps, statusLbl, pctLbl, fillBar) {
    const canvasStream = targetCanvas.captureStream(fps);
    const audioCtx = window.StudioRenderer.ensureAudioContext();
    if (audioCtx && audioCtx.state === 'suspended') {
      await audioCtx.resume();
    }
    let combinedStream = canvasStream;

    if (audioCtx && state.clips.some(c => c.type === 'audio')) {
      const dest = audioCtx.createMediaStreamDestination();
      window.StudioRenderer.startAudioPlayback(state, 0, dest);
      combinedStream = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...dest.stream.getAudioTracks()
      ]);
    }

    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
      ? 'video/webm;codecs=vp9,opus'
      : 'video/webm';

    const recorder = new MediaRecorder(combinedStream, { mimeType: mime, videoBitsPerSecond: 8000000 });
    const chunks = [];
    recorder.ondataavailable = e => { if (e.data.size > 0) chunks.push(e.data); };

    return new Promise((resolve, reject) => {
      recorder.onerror = (ev) => {
        window.StudioRenderer.stopAllAudio();
        reject(ev.error || new Error('MediaRecorder failed during export'));
      };
      recorder.onstop = () => {
        window.StudioRenderer.stopAllAudio();
        const blob = new Blob(chunks, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${state.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${w}x${h}.webm`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        resolve();
      };

      recorder.start();
      const startTime = performance.now();
      const durMs = exportDuration * 1000;

      function recordTick(now) {
        const elapsed = now - startTime;
        const t = Math.min(exportDuration, elapsed / 1000);
        state.currentTime = t;
        window.StudioRenderer.renderFrame(targetCanvas, state);

        const pct = Math.min(100, Math.round((elapsed / durMs) * 100));
        statusLbl.textContent = `Recording ${w}x${h} (${t.toFixed(1)}s / ${exportDuration.toFixed(1)}s)...`;
        pctLbl.textContent = `${pct}%`;
        fillBar.style.width = `${pct}%`;

        if (elapsed < durMs) {
          requestAnimationFrame(recordTick);
        } else {
          recorder.stop();
        }
      }
      requestAnimationFrame(recordTick);
    });
  }

  async function exportMP4WithFFmpeg(targetCanvas, exportDuration, w, h, fps, statusLbl, pctLbl, fillBar) {
    if (typeof FFmpeg === 'undefined') {
      throw new Error('FFmpeg.wasm failed to load from CDN.');
    }
    if (!ffmpegInstance) {
      statusLbl.textContent = 'Loading FFmpeg encoder...';
      const { createFFmpeg } = FFmpeg;
      ffmpegInstance = createFFmpeg({ log: false });
      await ffmpegInstance.load();
    }

    const totalFrames = Math.max(1, Math.ceil(exportDuration * fps));
    try {
      for (let i = 0; i < totalFrames; i++) {
        state.currentTime = (i / totalFrames) * exportDuration;
        window.StudioRenderer.renderFrame(targetCanvas, state);
        const blob = await new Promise(r => targetCanvas.toBlob(r, 'image/png'));
        const buf = new Uint8Array(await blob.arrayBuffer());
        ffmpegInstance.FS('writeFile', `frame_${String(i).padStart(5, '0')}.png`, buf);

        const pct = Math.round(((i + 1) / totalFrames) * 65);
        statusLbl.textContent = `Rendering frame ${i + 1}/${totalFrames} (${exportDuration.toFixed(1)}s)...`;
        pctLbl.textContent = `${pct}%`;
        fillBar.style.width = `${pct}%`;
      }

      statusLbl.textContent = 'Encoding H.264 MP4...';
      await ffmpegInstance.run(
        '-framerate', String(fps),
        '-i', 'frame_%05d.png',
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
        'export.mp4'
      );

      const mp4Bytes = ffmpegInstance.FS('readFile', 'export.mp4');
      const mp4Blob = new Blob([mp4Bytes.buffer], { type: 'video/mp4' });
      const url = URL.createObjectURL(mp4Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${state.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_${w}x${h}.mp4`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      pctLbl.textContent = '100%';
      fillBar.style.width = '100%';
    } finally {
      for (let i = 0; i < totalFrames; i++) {
        try { ffmpegInstance.FS('unlink', `frame_${String(i).padStart(5, '0')}.png`); } catch (e) {}
      }
      try { ffmpegInstance.FS('unlink', 'export.mp4'); } catch (e) {}
    }
  }

  // --- Refresh All UI Helpers ---
  function refreshTimeline() {
    window.StudioTimeline.renderTimeline(state, {
      onSelectClip(clipId) {
        selectClip(clipId);
        refreshTimeline();
        syncPropertiesPanel();
        renderPreview();
      }
    });
    updateTransportLabels();
  }

  function refreshAllUI() {
    renderImportedAssetsList();
    renderGeneratedAssetsList();
    refreshTimeline();
    syncPropertiesPanel();
    updateTransportLabels();
    renderPreview();
  }

  // Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement ? document.activeElement.tagName : '';
    const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    const hasOpenModal = !!document.querySelector('.modal-overlay:not(.hidden)');

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      performSave(false);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && !isTyping && !hasOpenModal) {
      e.preventDefault();
      duplicateSelectedClip();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !isTyping && !hasOpenModal) {
      e.preventDefault();
      document.getElementById('undoBtn').click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !isTyping && !hasOpenModal) {
      e.preventDefault();
      document.getElementById('redoBtn').click();
    } else if (!isTyping && !hasOpenModal && e.key.toLowerCase() === 's' && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      splitSelectedClipAtPlayhead();
    } else if (!isTyping && !hasOpenModal && e.code === 'Space') {
      e.preventDefault();
      playPauseBtn.click();
    } else if (!isTyping && !hasOpenModal && (e.key === 'Delete' || e.key === 'Backspace')) {
      deleteSelectedClip();
    }
  });

  // --- Initial Boot & Crash Recovery Check ---
  initDragScrubbers();
  await renderTemplatesGrid();

  try {
    const lastId = await window.StudioStorage.getLastActiveProjectId();
    if (lastId) {
      const recovered = await window.StudioStorage.getProject(lastId);
      if (recovered) {
        await loadProjectRecord(recovered);
        showToast(`Recovered last saved project: "${recovered.name}"`);
        return;
      }
    }
  } catch (err) {
    console.warn('Crash recovery unavailable:', err);
  }

  applyAspectCanvas();
  pushHistorySnapshot();
  syncCodeEditorWithSelection();
  refreshAllUI();
});