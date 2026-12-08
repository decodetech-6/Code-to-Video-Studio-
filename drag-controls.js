/**
 * drag-controls.js
 * After Effects-style numeric drag scrubbers:
 * - Click/touch & drag right to increase, left to decrease (hold Shift for 0.1x fine precision)
 * - Double-click to enter an exact number manually
 */

window.StudioDragControls = (function () {
  function createScrubber(containerEl, config) {
    const opts = {
      value: 0,
      min: -Infinity,
      max: Infinity,
      step: 1,
      decimals: 0,
      unit: '',
      onInput: null,
      onChange: null,
      ...config
    };

    let currentValue = Number(opts.value) || 0;
    let isEditingExact = false;

    const box = document.createElement('div');
    box.className = 'ae-scrubber';
    box.title = 'Drag left/right to scrub • Double-click to type exact value';

    const valSpan = document.createElement('span');
    valSpan.className = 'ae-scrubber-val';
    box.appendChild(valSpan);

    if (opts.unit) {
      const unitSpan = document.createElement('span');
      unitSpan.className = 'ae-scrubber-unit';
      unitSpan.textContent = opts.unit;
      box.appendChild(unitSpan);
    }

    containerEl.innerHTML = '';
    containerEl.appendChild(box);

    function clampAndRound(val) {
      let clamped = Math.max(opts.min, Math.min(opts.max, val));
      const factor = Math.pow(10, opts.decimals);
      return Math.round(clamped * factor) / factor;
    }

    function renderDisplay() {
      valSpan.textContent = currentValue.toFixed(opts.decimals);
    }

    function setValue(newVal, silent = false) {
      currentValue = clampAndRound(Number(newVal) || 0);
      if (!isEditingExact) {
        renderDisplay();
      }
      if (!silent && typeof opts.onInput === 'function') {
        opts.onInput(currentValue);
      }
    }

    // Horizontal Mouse & Touch Drag Scrubbing
    let dragging = false;
    let startX = 0;
    let startVal = 0;
    let moved = false;

    function beginDrag(clientX) {
      if (isEditingExact) return;
      dragging = true;
      moved = false;
      startX = clientX;
      startVal = currentValue;
      box.classList.add('dragging');
      document.body.style.cursor = 'ew-resize';
    }

    function updateDrag(clientX, shiftKey) {
      if (!dragging) return;
      const dx = clientX - startX;
      if (Math.abs(dx) > 2) moved = true;
      const multiplier = shiftKey ? 0.2 : 1;
      const deltaUnits = Math.round(dx / 2) * opts.step * multiplier;
      setValue(startVal + deltaUnits, false);
    }

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      box.classList.remove('dragging');
      document.body.style.cursor = '';
      if (moved && typeof opts.onChange === 'function') {
        opts.onChange(currentValue);
      }
    }

    box.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      beginDrag(e.clientX);
    });

    window.addEventListener('mousemove', (e) => {
      if (dragging) updateDrag(e.clientX, e.shiftKey);
    });

    window.addEventListener('mouseup', () => {
      if (dragging) endDrag();
    });

    // Mobile Touch Support
    box.addEventListener('touchstart', (e) => {
      if (e.touches.length === 1) {
        beginDrag(e.touches[0].clientX);
      }
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (dragging && e.touches.length === 1) {
        updateDrag(e.touches[0].clientX, false);
      }
    }, { passive: true });

    window.addEventListener('touchend', () => {
      if (dragging) endDrag();
    });

    // Double-click for exact manual numeric input
    box.addEventListener('dblclick', () => {
      if (isEditingExact) return;
      isEditingExact = true;

      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'ae-scrubber-input';
      input.step = String(opts.step);
      if (isFinite(opts.min)) input.min = String(opts.min);
      if (isFinite(opts.max)) input.max = String(opts.max);
      input.value = String(currentValue);

      containerEl.innerHTML = '';
      containerEl.appendChild(input);
      input.focus();
      input.select();

      function commitExact() {
        if (!isEditingExact) return;
        isEditingExact = false;
        const parsed = parseFloat(input.value);
        if (!isNaN(parsed)) {
          setValue(parsed, false);
        } else {
          renderDisplay();
        }
        containerEl.innerHTML = '';
        containerEl.appendChild(box);
        if (typeof opts.onChange === 'function') {
          opts.onChange(currentValue);
        }
      }

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitExact();
        } else if (e.key === 'Escape') {
          isEditingExact = false;
          containerEl.innerHTML = '';
          containerEl.appendChild(box);
          renderDisplay();
        }
      });

      input.addEventListener('blur', commitExact);
    });

    renderDisplay();

    return {
      setValue(val) {
        setValue(val, true);
      },
      getValue() {
        return currentValue;
      }
    };
  }

  return { createScrubber };
})();