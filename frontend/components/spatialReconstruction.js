// --- 🏛️ DELTA ENGINE: 3D VENUE SPATIAL RECONSTRUCTION & ROOM DIGITAL TWIN COMPONENT ---
// Dedicated multi-image venue photo staging and 3D architectural twin builder.
// Uses Google Gemini Multimodal Vision API to cross-reference multiple hall angles.

(function () {
  let stagedRoomPhotos = [];
  let active3dRenderer = null;
  let activeCadEngine = null;
  let hybridController = null;
  let activeRendererMode = '2d'; // '2d' | 'hybrid' | '3d'
  let currentSpatialModel = null;
  let currentCadModel = null;
  let userManuallySelectedVenue = false;
  const spatialModelsByHallId = {};
  const liveGraphSnapshot = {
    halls: {},
    hallOccupancyByHall: {},
    activeIncidents: [],
    cctvNetOccupancy: 0,
    activeCctvHallId: 'hall-1'
  };

  function hydrateLiveGraphSnapshot() {
    fetch('/api/state', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(data => {
      if (data && data.graph && data.graph.halls) {
        liveGraphSnapshot.halls = data.graph.halls;
      }
      if (data && data.cctvState) {
        Object.keys(data.cctvState).forEach(hId => {
          const d = data.cctvState[hId];
          if (d && typeof d.peopleDetected === 'number') {
            liveGraphSnapshot.hallOccupancyByHall[hId] = d.peopleDetected;
          }
        });
      }
      syncActiveRenderers();
    }).catch(() => {});

    fetch('/api/operations/incidents', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(data => {
      if (data && Array.isArray(data.incidents)) {
        liveGraphSnapshot.activeIncidents = data.incidents.filter(i => i.status !== 'RESOLVED');
        syncActiveRenderers();
      }
    }).catch(() => {});
  }

  function syncActiveRenderers() {
    const model = currentCadModel || (activeCadEngine && activeCadEngine.cadModel) || null;
    if (!model) return;
    currentCadModel = model;
    if (activeRendererMode === 'hybrid' && hybridController) {
      hybridController.render(model, liveGraphSnapshot);
    }
    if (activeCadEngine && typeof activeCadEngine.updateOccupancy === 'function') {
      const hId = model.hallId || 'hall-1';
      const occ = liveGraphSnapshot.hallOccupancyByHall[hId];
      if (occ !== undefined) {
        activeCadEngine.liveOccupancy = occ;
        activeCadEngine.updateOccupancy(occ);
      }
    }
  }

  // Initialize once DOM is ready
  window.addEventListener('DOMContentLoaded', () => {
    initSpatialReconstructionPipeline();
  });

  function initSpatialReconstructionPipeline() {
    const dropZone = document.getElementById('spatial-drop-zone');
    const fileInput = document.getElementById('spatial-file-input');
    const btnAddMore = document.getElementById('btn-add-more-photos');
    const btnLoadLabSamples = document.getElementById('btn-load-sample-lab-photos');
    const btnLoadSamples = document.getElementById('btn-load-sample-hall-photos');
    const btnClearPhotos = document.getElementById('btn-clear-staged-photos');
    const btnReconstruct = document.getElementById('btn-execute-3d-reconstruction');
    const hallSelect = document.getElementById('spatial-target-hall-select');

    if (!dropZone || !fileInput) return;

    // Open file chooser on drop zone click
    dropZone.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      fileInput.click();
    });

    if (btnAddMore) {
      btnAddMore.addEventListener('click', () => fileInput.click());
    }

    // Drag-and-drop event handlers
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('drag-active');
    });

    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('drag-active');
    });

    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('drag-active');
      if (e.dataTransfer && e.dataTransfer.files) {
        handleFilesSelected(Array.from(e.dataTransfer.files));
      }
    });

    // File input change handler (supports multiple files)
    fileInput.addEventListener('change', () => {
      if (fileInput.files) {
        handleFilesSelected(Array.from(fileInput.files));
        fileInput.value = '';
      }
    });

    // St. Peter's Real Lab Photos (4 Real Photos)
    if (btnLoadLabSamples) {
      btnLoadLabSamples.addEventListener('click', (e) => {
        e.stopPropagation();
        loadRealLabSamplePhotos();
      });
    }

    // Sample Photos Demo Button (Auditorium)
    if (btnLoadSamples) {
      btnLoadSamples.addEventListener('click', (e) => {
        e.stopPropagation();
        loadDemoSamplePhotos();
      });
    }

    // Clear Staged Photos Button
    if (btnClearPhotos) {
      btnClearPhotos.addEventListener('click', (e) => {
        e.stopPropagation();
        stagedRoomPhotos = [];
        renderStagedPhotosTray();
        if (typeof createToast === 'function') {
          createToast('🧹 Staged room photos cleared.', 'info');
        }
      });
    }

    // Reconstruct Button
    if (btnReconstruct) {
      btnReconstruct.addEventListener('click', () => {
        executeSpatialReconstruction();
      });
    }

    // 2D CAD / Hybrid / 3D Spatial Mode Switcher Controls
    bindModeSwitcherControls();

    // Target Venue Selector: keep 2D CAD, Hybrid, 3D Digital Twin, and Capacity Metrics synchronized
    if (hallSelect) {
      hallSelect.addEventListener('change', async () => {
        userManuallySelectedVenue = true;
        const selectedHallId = hallSelect.value || 'hall-1';
        const selectedHallName = hallSelect.options[hallSelect.selectedIndex]?.text.replace(/\(.*\)/, '').trim() || 'Turing Hall';

        if (spatialModelsByHallId[selectedHallId]) {
          displayReconstructedTwin(spatialModelsByHallId[selectedHallId]);
          return;
        }

        if (activeCadEngine && typeof activeCadEngine.setTargetVenueName === 'function') {
          activeCadEngine.setTargetVenueName(selectedHallName, selectedHallId);
        }

        try {
          const res = await fetch(`/api/spatial/model/${encodeURIComponent(selectedHallId)}`, {
            credentials: 'same-origin',
            headers: authHeadersJson()
          });
          const data = await parseApiJsonResponse(res);
          if (data.success && data.spatialModel) {
            const sm = { ...data.spatialModel, hallId: selectedHallId, hallName: selectedHallName };
            displayReconstructedTwin(sm);
          }
        } catch (err) {
          console.warn('[Target Venue Sync Warning]', err.message);
        }
      });
    }

    // 3D Canvas View Controls
    bindCanvas3dControls();

    // Calibration Sliders & Live Graph Hydration
    bindCalibrationSliders();
    hydrateLiveGraphSnapshot();

    // Auto-initialize default 2D CAD blueprint and 3D canvas view on load
    setTimeout(() => {
      initDefaultCadEngine();
      initDefault3dCanvas();
    }, 200);
  }

  /**
   * Cleans file names into human-readable room/venue titles
   */
  function formatTitleFromFilename(fileName) {
    if (!fileName || typeof fileName !== 'string') return null;
    const base = fileName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!base || base.toLowerCase() === 'blob') return null;
    return base.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }

  /**
   * Reads selected image files into staged photos array
   */
  function handleFilesSelected(files) {
    const validImageFiles = files.filter(f => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.(png|jpe?g|webp|gif|pdf)$/i.test(f.name));

    if (validImageFiles.length === 0) {
      if (typeof createToast === 'function') {
        createToast('⚠️ Unsupported file format. Please upload JPEG, PNG, WEBP, GIF, or PDF floor plans.', 'warning');
      }
      return;
    }

    // Preserve image filenames as metadata; only prefill Target Venue if user hasn't picked one manually
    const primaryFile = validImageFiles[0];
    const derivedName = formatTitleFromFilename(primaryFile.name);
    if (derivedName && !userManuallySelectedVenue && stagedRoomPhotos.length === 0) {
      const hallSelect = document.getElementById('spatial-target-hall-select');
      if (hallSelect && hallSelect.value === 'hall-1') {
        let opt = Array.from(hallSelect.options).find(o => o.text.includes(derivedName));
        if (!opt) {
          opt = document.createElement('option');
          opt.value = 'hall-custom-' + Date.now();
          opt.text = `${derivedName}`;
          hallSelect.add(opt);
        }
        hallSelect.value = opt.value;
        if (activeCadEngine && typeof activeCadEngine.setTargetVenueName === 'function') {
          activeCadEngine.setTargetVenueName(derivedName, opt.value);
        }
      }
    }

    const defaultLabels = [
      '🚪 Entrance / Gate A View',
      '🎤 Stage & Presentation Podium',
      '🪑 Audience Seating & Aisles',
      '📐 Wide Ceiling & Perimeter View',
      '🗺️ Architectural Floorplan / Sketch'
    ];

    validImageFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const id = 'photo_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
        const labelIdx = stagedRoomPhotos.length % defaultLabels.length;

        stagedRoomPhotos.push({
          id,
          name: file.name,
          mimeType: file.type || '',
          sizeKB: Math.round(file.size / 1024),
          file,
          dataUrl: e.target.result,
          label: defaultLabels[labelIdx]
        });

        renderStagedPhotosTray();
      };
      reader.readAsDataURL(file);
    });

    if (typeof createToast === 'function') {
      createToast(`📸 Staged ${validImageFiles.length} photo(s) (${primaryFile.name}). Target venue preserved.`, 'info');
    }
  }

  /**
   * Renders the staged photo gallery tray showing thumbnails, labels, and remove buttons
   */
  function renderStagedPhotosTray() {
    const container = document.getElementById('staged-photos-container');
    const tray = document.getElementById('staged-photos-tray');
    const countBadge = document.getElementById('staged-photos-count-badge');
    const btnReconstruct = document.getElementById('btn-execute-3d-reconstruction');
    const btnClear = document.getElementById('btn-clear-staged-photos');

    if (!container || !tray) return;

    if (countBadge) {
      countBadge.textContent = `${stagedRoomPhotos.length} Photo${stagedRoomPhotos.length === 1 ? '' : 's'} Staged`;
    }

    if (stagedRoomPhotos.length === 0) {
      container.style.display = 'none';
      if (btnReconstruct) {
        btnReconstruct.disabled = true;
        btnReconstruct.style.opacity = '0.5';
        btnReconstruct.style.cursor = 'not-allowed';
      }
      if (btnClear) btnClear.style.display = 'none';
      return;
    }

    container.style.display = 'block';
    tray.innerHTML = '';
    if (btnClear) btnClear.style.display = 'inline-block';

    if (btnReconstruct) {
      btnReconstruct.disabled = false;
      btnReconstruct.style.opacity = '1';
      btnReconstruct.style.cursor = 'pointer';
    }

    stagedRoomPhotos.forEach((item, index) => {
      const card = document.createElement('div');
      card.className = 'staged-photo-card';
      card.style.cssText = 'background:#ffffff; border:2px solid #000; border-radius:8px; padding:6px; width:140px; display:flex; flex-direction:column; gap:6px; box-shadow:2px 2px 0px #000; position:relative;';

      const isPdf = item.mimeType === 'application/pdf' || /\.pdf$/i.test(item.name);
      const previewMarkup = isPdf
        ? `<div style="width:100%; height:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; color:#f8fafc; font-family:var(--font-mono); font-size:0.7rem; font-weight:800;"><span>📄 PDF</span><span style="font-size:0.58rem; color:#94a3b8;">BLUEPRINT</span></div>`
        : `<img src="${item.dataUrl}" alt="${item.name}" style="width:100%; height:100%; object-fit:cover; display:block;">`;

      card.innerHTML = `
        <div style="position:relative; width:100%; height:85px; border:1.5px solid #000; border-radius:5px; overflow:hidden; background:#1e293b;">
          ${previewMarkup}
          <span style="position:absolute; top:3px; left:3px; background:rgba(0,0,0,0.75); color:#fff; font-size:0.62rem; font-family:var(--font-mono); font-weight:800; padding:1px 4px; border-radius:3px;">
            #${index + 1}
          </span>
          <button type="button" class="btn-remove-photo" data-id="${item.id}" title="Remove photo" style="position:absolute; top:3px; right:3px; background:#ef4444; color:#fff; border:1px solid #000; border-radius:50%; width:18px; height:18px; font-size:0.65rem; font-weight:800; display:flex; align-items:center; justify-content:center; cursor:pointer;">
            ✕
          </button>
        </div>
        <div style="font-size:0.72rem; font-weight:700; color:#0f172a; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;" title="${item.name}">
          ${item.name}
        </div>
        <div style="font-size:0.65rem; color:#64748b; font-family:var(--font-mono); display:flex; justify-content:space-between;">
          <span>${item.sizeKB} KB</span>
          <span style="color:#0284c7; font-weight:700;">Angle ${index + 1}</span>
        </div>
      `;

      tray.appendChild(card);
    });

    // Bind remove button handlers
    tray.querySelectorAll('.btn-remove-photo').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const removeId = e.target.closest('button').getAttribute('data-id');
        stagedRoomPhotos = stagedRoomPhotos.filter(p => p.id !== removeId);
        renderStagedPhotosTray();
      });
    });
  }

  /**
   * Loads 4 real-world multi-angle photos of St. Peter's College Computer Systems Lab
   */
  async function loadRealLabSamplePhotos() {
    const photos = [
      { path: '/sample_lab_photos/photo1_window_workstations.png', name: 'stpeters_lab_window_workstations.png', label: '🖥️ North Window Workstations' },
      { path: '/sample_lab_photos/photo2_monitors_posters.png', name: 'stpeters_lab_monitors_posters.png', label: '🖥️ East Monitors & Notice Board' },
      { path: '/sample_lab_photos/photo3_glass_partitions.png', name: 'stpeters_lab_glass_partitions.png', label: '🪟 South Glass Partitions & Desks' },
      { path: '/sample_lab_photos/photo4_cubicle_cooler_ac.png', name: 'stpeters_lab_cubicle_cooler_ac.png', label: '❄️ West Cubicle, Cooler & AC' }
    ];

    try {
      const loaded = [];
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        const res = await fetch(p.path);
        if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${p.path}`);
        const blob = await res.blob();
        const dataUrl = await new Promise((resolve) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.readAsDataURL(blob);
        });
        loaded.push({
          id: `sample_lab_${i + 1}`,
          name: p.name,
          mimeType: blob.type || 'image/png',
          sizeKB: Math.round(blob.size / 1024),
          blob,
          dataUrl,
          label: p.label
        });
      }

      stagedRoomPhotos = loaded;
      renderStagedPhotosTray();

      const hallSelect = document.getElementById('spatial-target-hall-select');
      if (hallSelect) {
        const labOpt = Array.from(hallSelect.options).find(o => o.value === 'hall-lab' || o.text.toLowerCase().includes('lab'));
        if (labOpt) {
          hallSelect.value = labOpt.value;
          userManuallySelectedVenue = true;
        }
      }

      if (activeCadEngine && typeof activeCadEngine.setTargetVenueName === 'function') {
        activeCadEngine.setTargetVenueName("St. Peter's Systems Lab", 'hall-lab');
      }

      if (typeof createToast === 'function') {
        createToast("📸 Staged 4 Real Photos of St. Peter's College Systems Lab! Ready to reconstruct 3D twin.", 'success');
      }
    } catch (err) {
      console.error('Failed to load lab photos:', err);
      if (typeof createToast === 'function') {
        createToast(`⚠️ Could not load lab photos: ${err.message}`, 'error');
      }
    }
  }

  /**
   * Generates 3 realistic synthetic venue hall photos (Entrance + Stage + Panoramic)
   */
  function loadDemoSamplePhotos() {
    const makeCanvasImage = (title, subtitle, colorTheme, details) => {
      const c = document.createElement('canvas');
      c.width = 480;
      c.height = 320;
      const ctx = c.getContext('2d');

      // Room perspective backdrop
      const grad = ctx.createLinearGradient(0, 0, 0, 320);
      grad.addColorStop(0, colorTheme[0]);
      grad.addColorStop(1, colorTheme[1]);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 480, 320);

      // Floor grid lines
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.lineWidth = 1.5;
      for (let x = 0; x < 480; x += 30) {
        ctx.beginPath(); ctx.moveTo(x, 180); ctx.lineTo(x * 1.4 - 100, 320); ctx.stroke();
      }
      for (let y = 180; y < 320; y += 25) {
        ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(480, y); ctx.stroke();
      }

      // Border & Header Neubrutalist Tag
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 6;
      ctx.strokeRect(3, 3, 474, 314);

      // Camera Watermark Badge
      ctx.fillStyle = '#000000';
      ctx.fillRect(16, 16, 210, 26);
      ctx.fillStyle = '#facc15';
      ctx.font = 'bold 12px "Space Grotesk", monospace';
      ctx.fillText('📷 DELTA VISION CAMERA #01', 24, 34);

      // Center Visual Graphic (Door, Stage, or Seating)
      details(ctx);

      // Bottom Title Bar
      ctx.fillStyle = 'rgba(0,0,0,0.85)';
      ctx.fillRect(16, 240, 448, 64);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px "Outfit", sans-serif';
      ctx.fillText(title, 28, 266);
      ctx.fillStyle = '#38bdf8';
      ctx.font = '12px "Space Grotesk", monospace';
      ctx.fillText(subtitle, 28, 288);

      return c.toDataURL('image/jpeg', 0.85);
    };

    const photo1 = makeCanvasImage(
      'Angle 1: Main Ingress Door A (East Wall)',
      'Dimensions: 2.4m double door • ESP32 optical counter synced',
      ['#0f172a', '#1e293b'],
      (ctx) => {
        // Draw Doorway Frame
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(190, 80, 100, 160);
        ctx.strokeStyle = '#000'; ctx.lineWidth = 3; ctx.strokeRect(190, 80, 100, 160);
        ctx.fillStyle = '#0284c7'; ctx.fillRect(195, 85, 43, 150); ctx.fillRect(242, 85, 43, 150);
        // Laser Tripwire Beam
        ctx.strokeStyle = '#ef4444'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(190, 170); ctx.lineTo(290, 170); ctx.stroke();
        ctx.fillStyle = '#ef4444'; ctx.fillText('⚡ LASER TRIPWIRE', 188, 70);
      }
    );

    const photo2 = makeCanvasImage(
      'Angle 2: Presentation Stage Front & Podium',
      'Raised 0.85m • 12m wide timber deck • Dual 4K displays',
      ['#1e1b4b', '#312e81'],
      (ctx) => {
        // Draw Stage Platform
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.moveTo(80, 160); ctx.lineTo(400, 160); ctx.lineTo(440, 210); ctx.lineTo(40, 210);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        // Podium
        ctx.fillStyle = '#1e293b'; ctx.fillRect(220, 130, 40, 50); ctx.strokeRect(220, 130, 40, 50);
      }
    );

    const photo3 = makeCanvasImage(
      'Angle 3: Wide Panoramic Seating Rows & Aisles',
      '20m × 26m hall • 5.8m ceiling clearance • Center emergency aisle',
      ['#064e3b', '#065f46'],
      (ctx) => {
        // Draw Tiered Seating Rows
        ctx.fillStyle = '#10b981';
        for (let row = 0; row < 4; row++) {
          const y = 90 + row * 24;
          ctx.fillRect(80, y, 130, 14);
          ctx.fillRect(270, y, 130, 14);
        }
        // Center Aisle label
        ctx.fillStyle = '#facc15'; ctx.font = 'bold 11px monospace';
        ctx.fillText('↕ EMERGENCY AISLE (2.2m)', 170, 170);
      }
    );

    stagedRoomPhotos = [
      { id: 'sample_01', name: 'turing_hall_entrance_gate_a.jpg', sizeKB: 412, dataUrl: photo1, label: '🚪 Main Ingress Door A' },
      { id: 'sample_02', name: 'turing_hall_keynote_stage.jpg', sizeKB: 524, dataUrl: photo2, label: '🎤 Presentation Stage' },
      { id: 'sample_03', name: 'turing_hall_wide_panoramic_seating.jpg', sizeKB: 680, dataUrl: photo3, label: '🪑 Seating Rows & Ceiling' }
    ];

    renderStagedPhotosTray();

    const hallSelect = document.getElementById('spatial-target-hall-select');
    if (hallSelect) {
      hallSelect.value = 'hall-1';
      userManuallySelectedVenue = true;
    }

    if (activeCadEngine && typeof activeCadEngine.setTargetVenueName === 'function') {
      activeCadEngine.setTargetVenueName('Turing Hall', 'hall-1');
    }

    if (typeof createToast === 'function') {
      createToast('📸 Loaded 3 multi-angle venue photos! Ready to reconstruct 3D twin.', 'success');
    }
  }

  function dataUrlToBlob(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') return null;
    const parts = dataUrl.split(',');
    if (parts.length < 2) return null;
    const mimeMatch = parts[0].match(/data:([^;]+);base64/i);
    const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg';
    const binary = atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mimeType });
  }

  async function parseApiJsonResponse(res) {
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();

    if (!contentType.includes('application/json')) {
      const isHtml = /^\s*</.test(rawText) || /<!DOCTYPE/i.test(rawText);
      if (res.status === 413) {
        throw new Error('Uploaded photographs exceed the server request size limit (HTTP 413).');
      }
      if (isHtml) {
        throw new Error(`Server returned an unexpected HTML page (HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}) instead of JSON.`);
      }
      throw new Error(`Unexpected server response (HTTP ${res.status}): ${rawText.slice(0, 120) || 'Empty response'}`);
    }

    let data;
    try {
      data = JSON.parse(rawText);
    } catch (parseErr) {
      throw new Error(`Server returned invalid JSON (HTTP ${res.status}): ${parseErr.message}`);
    }

    if (!res.ok || !data.success) {
      throw new Error(data.error || data.message || `Request failed with HTTP ${res.status}`);
    }

    return data;
  }

  /**
   * Executes the multi-image 3D spatial reconstruction via Gemini Vision API
   */
  async function executeSpatialReconstruction() {
    if (stagedRoomPhotos.length === 0) {
      if (typeof createToast === 'function') {
        createToast('⚠️ Please stage at least 1 hall photo before reconstructing.', 'warning');
      }
      return;
    }

    const hallSelect = document.getElementById('spatial-target-hall-select');
    const hallId = hallSelect ? hallSelect.value : 'hall-1';
    const hallName = hallSelect ? hallSelect.options[hallSelect.selectedIndex].text.replace(/\(.*\)/, '').trim() : 'Turing Hall';

    const engineSelect = document.getElementById('spatial-engine-select');
    const engine = engineSelect ? engineSelect.value : 'auto';
    const engineLabel = engineSelect ? engineSelect.options[engineSelect.selectedIndex].text.trim() : 'Vision AI';

    const loader = document.getElementById('spatial-loader');
    const stageItems = [
      document.getElementById('spatial-stage-1'),
      document.getElementById('spatial-stage-2'),
      document.getElementById('spatial-stage-3'),
      document.getElementById('spatial-stage-4')
    ];
    const resultsContainer = document.getElementById('spatial-results-container');
    const btnReconstruct = document.getElementById('btn-execute-3d-reconstruction');

    if (loader) loader.style.display = 'block';
    if (resultsContainer) resultsContainer.style.display = 'none';
    if (btnReconstruct) btnReconstruct.disabled = true;

    stageItems.forEach(s => { if (s) s.className = 'stage-item'; });

    if (stageItems[0]) {
      stageItems[0].classList.add('active');
      stageItems[0].innerHTML = `<span class="stage-dot"></span> Uploading ${stagedRoomPhotos.length} multi-angle photo(s)...`;
    }

    const t1 = setTimeout(() => {
      if (stageItems[0]) stageItems[0].className = 'stage-item done';
      if (stageItems[1]) {
        stageItems[1].classList.add('active');
        stageItems[1].innerHTML = `<span class="stage-dot"></span> Analyzing room dimensions via ${engineLabel}...`;
      }
    }, 400);

    const t2 = setTimeout(() => {
      if (stageItems[1]) stageItems[1].className = 'stage-item done';
      if (stageItems[2]) {
        stageItems[2].classList.add('active');
        stageItems[2].innerHTML = `<span class="stage-dot"></span> Detecting doors, stages, and entry sensors...`;
      }
    }, 900);

    const t3 = setTimeout(() => {
      if (stageItems[2]) stageItems[2].className = 'stage-item done';
      if (stageItems[3]) {
        stageItems[3].classList.add('active');
        stageItems[3].innerHTML = `<span class="stage-dot"></span> Calculating room capacity and exit routes...`;
      }
    }, 1400);

    try {
      const formData = new FormData();
      formData.append('hallId', hallId);
      formData.append('hallName', hallName);
      formData.append('engine', engine);

      let appendedCount = 0;
      for (const item of stagedRoomPhotos) {
        if (item.file instanceof Blob) {
          formData.append('images', item.file, item.name || `photo_${appendedCount + 1}.jpg`);
          appendedCount++;
        } else if (item.blob instanceof Blob) {
          formData.append('images', item.blob, item.name || `photo_${appendedCount + 1}.png`);
          appendedCount++;
        } else if (item.dataUrl) {
          const converted = dataUrlToBlob(item.dataUrl);
          if (converted) {
            formData.append('images', converted, item.name || `photo_${appendedCount + 1}.png`);
            appendedCount++;
          }
        }
      }

      if (appendedCount === 0) {
        throw new Error('Could not read staged image files for upload.');
      }

      const multipartHeaders = authHeadersJson();
      delete multipartHeaders['Content-Type'];

      let res;
      try {
        res = await fetch('/api/spatial/reconstruct-3d', {
          method: 'POST',
          credentials: 'same-origin',
          headers: multipartHeaders,
          body: formData
        });
      } catch (networkErr) {
        throw new Error('Could not reach the DELTA ENGINE backend server. Ensure the server is running and try again.');
      }

      clearTimeout(t1); clearTimeout(t2); clearTimeout(t3);
      const data = await parseApiJsonResponse(res);
      stageItems.forEach(s => { if (s) s.className = 'stage-item done'; });

      if (loader) loader.style.display = 'none';
      if (btnReconstruct) btnReconstruct.disabled = false;

      currentSpatialModel = data.spatialModel;
      displayReconstructedTwin(data.spatialModel);

      if (typeof createToast === 'function') {
        createToast(`🏛️ 3D Digital Twin Reconstructed: "${hallName}" (${data.spatialModel.dimensions.width}m × ${data.spatialModel.dimensions.length}m, ${data.spatialModel.capacityMetrics.capacity} Pax)!`, 'success');
      }
    } catch (err) {
      clearTimeout(t1); clearTimeout(t2); clearTimeout(t3);
      if (loader) loader.style.display = 'none';
      if (resultsContainer) resultsContainer.style.display = 'block';
      if (btnReconstruct) btnReconstruct.disabled = false;
      console.error('[Spatial Reconstruction Error]', err);
      if (typeof createToast === 'function') {
        createToast(`Spatial Reconstruction Error: ${err.message}`, 'warning');
      }
    }
  }

  /**
   * Displays the reconstructed 3D digital twin on canvas and fills in metrics
   */
  function displayReconstructedTwin(sm) {
    if (!sm) return;
    currentSpatialModel = sm;
    if (sm.hallId) spatialModelsByHallId[sm.hallId] = sm;

    const resultsContainer = document.getElementById('spatial-results-container');
    if (resultsContainer) resultsContainer.style.display = 'block';

    // Ensure Target Venue dropdown stays aligned with active spatial model
    const hallSelect = document.getElementById('spatial-target-hall-select');
    if (hallSelect && sm.hallId) {
      let opt = Array.from(hallSelect.options).find(o => o.value === sm.hallId);
      if (!opt && sm.hallName) {
        opt = document.createElement('option');
        opt.value = sm.hallId;
        opt.text = sm.hallName;
        hallSelect.add(opt);
      }
      if (opt) hallSelect.value = sm.hallId;
    }

    const isEstimate = Boolean(sm.measurementBasis?.isEstimate && !sm.measurementBasis?.calibrated);
    const estPrefix = isEstimate ? '~' : '';
    const estBadge = isEstimate ? ' (AI Est.)' : ' (Calibrated)';

    // Populate Metrics UI
    const elTitle = document.getElementById('spatial-twin-title');
    const elEngine = document.getElementById('spatial-twin-engine-badge');
    const elDim = document.getElementById('spatial-metric-dim');
    const elArea = document.getElementById('spatial-metric-area');
    const elCap = document.getElementById('spatial-metric-capacity');
    const elDoors = document.getElementById('spatial-metric-doors');
    const elStage = document.getElementById('spatial-metric-stage');
    const elFeatures = document.getElementById('spatial-features-list');

    if (elTitle) elTitle.textContent = `🏛️ ${sm.hallName} — 3D Digital Twin`;
    if (elEngine) {
      const confPct = Math.round((sm.confidenceScore || 0.90) * 100);
      elEngine.textContent = `${sm.modelEngine || 'Google Gemini Vision'} (${confPct}% • ${isEstimate ? 'AI Estimate' : 'Calibrated'})`;
    }
    if (elDim) elDim.textContent = `${estPrefix}${sm.dimensions.width}m × ${estPrefix}${sm.dimensions.length}m (H: ${estPrefix}${sm.dimensions.height}m)${estBadge}`;
    if (elArea) elArea.textContent = `${estPrefix}${sm.dimensions.areaM2} m² Floor${estBadge}`;
    if (elCap) {
      const seating = sm.seating || {};
      let capDetail = isEstimate ? 'Est. Seat Capacity' : 'Safe Capacity';
      if (seating.arrangement === 'ROUND_TABLES' && seating.roundTablesCount > 0) {
        capDetail = `${seating.roundTablesCount} Round Tables × ${seating.seatsPerTable || 8} chairs`;
      } else if (seating.rowsCount > 0 && seating.seatsPerRow > 0 && (seating.arrangement === 'ROWS' || seating.arrangement === 'RECT_TABLES')) {
        capDetail = `${seating.rowsCount} Rows × ${seating.seatsPerRow} seats`;
      } else if (seating.totalCountedChairs > 0) {
        capDetail = `${seating.totalCountedChairs} Counted Chairs`;
      }
      elCap.textContent = `${estPrefix}${sm.capacityMetrics.capacity} Pax (${capDetail})`;
    }
    if (elDoors) elDoors.textContent = `${sm.doorsCount} Gate${sm.doorsCount === 1 ? '' : 's'} (${sm.capacityMetrics.egressFlowRatePaxPerMin} pax/min)`;
    if (elStage) {
      if (!sm.stage || sm.stage.exists === false) {
        const arrLabel = (sm.seating?.arrangement || sm.venueType || 'Flat Floor').replace(/_/g, ' ');
        elStage.textContent = `None (${arrLabel})`;
      } else {
        elStage.textContent = `${estPrefix}${sm.stage.width}m × ${estPrefix}${sm.stage.length}m (Raised ${sm.stage.elevatedM || 0.85}m)`;
      }
    }

    // Update Slider inputs to match AI detection
    const sWidth = document.getElementById('slider-calib-width');
    const sLength = document.getElementById('slider-calib-length');
    const sDoors = document.getElementById('slider-calib-doors');
    const sCap = document.getElementById('slider-calib-capacity');

    if (sWidth) sWidth.value = sm.dimensions.width;
    if (sLength) sLength.value = sm.dimensions.length;
    if (sDoors) sDoors.value = sm.doorsCount;
    if (sCap) sCap.value = sm.capacityMetrics.capacity;

    updateSliderLabels();

    if (elFeatures) {
      const detected = sm.detectedFeatures || sm.featuresIdentified || [];
      const estimated = sm.estimatedFeatures || [];
      const detectedHtml = detected.map(f =>
        `<div style="font-size:0.75rem; color:#1e293b; padding:3px 0; border-bottom:1px dashed #cbd5e1;">✓ <strong>[Detected]</strong> ${f}</div>`
      ).join('');
      const estimatedHtml = estimated.map(f =>
        `<div style="font-size:0.75rem; color:#92400e; padding:3px 0; border-bottom:1px dashed #fde68a;">≈ <strong>[Estimated]</strong> ${f}</div>`
      ).join('');
      elFeatures.innerHTML = detectedHtml + estimatedHtml;
    }

    // Render 3D Canvas
    const canvas = document.getElementById('spatial-reconstruction-canvas');
    if (canvas && typeof RoomSpatialModelRenderer === 'function') {
      const renderOptions = {
        width: sm.dimensions.width,
        length: sm.dimensions.length,
        height: sm.dimensions.height,
        capacity: sm.capacityMetrics.capacity,
        hallName: sm.hallName,
        doorsCount: sm.doorsCount,
        currentOccupancy: window.cctvNetOccupancy || 8,
        venueType: sm.venueType,
        furniture: sm.furniture,
        stage: sm.stage,
        seating: sm.seating,
        doors: sm.doors,
        columns: sm.columns,
        colorPalette: sm.colorPalette
      };

      if (!active3dRenderer) {
        active3dRenderer = new RoomSpatialModelRenderer(canvas, renderOptions);
      } else {
        active3dRenderer.setDimensions(renderOptions);
      }
      active3dRenderer.requestRender();
    }

    // Render & Sync with 2D CAD Blueprint Engine & Hybrid Engine
    if (typeof CadBlueprint2DEngine === 'function') {
      const mount = document.getElementById('spatial-cad-mount');
      if (mount) {
        if (!activeCadEngine) {
          activeCadEngine = new CadBlueprint2DEngine(mount, {
            hallId: sm.hallId || 'hall-1',
            hallName: sm.hallName || 'Turing Hall',
            onSave: (savedModel) => {
              currentCadModel = savedModel;
              syncActiveRenderers();
            }
          });
          window.activeCadEngine = activeCadEngine;
        }
        if (sm.cadBlueprint) {
          currentCadModel = sm.cadBlueprint;
          activeCadEngine.loadCadModel(sm.cadBlueprint);
          syncActiveRenderers();
        } else {
          fetch(`/api/spatial/cad/${encodeURIComponent(sm.hallId || 'hall-1')}`, {
            credentials: 'same-origin',
            headers: authHeadersJson()
          })
            .then(res => parseApiJsonResponse(res))
            .then(data => {
              if (data.success && data.cadModel && activeCadEngine) {
                data.cadModel.dimensions.widthM = sm.dimensions.width;
                data.cadModel.dimensions.lengthM = sm.dimensions.length;
                data.cadModel.capacityMetrics.effectiveCapacity = sm.capacityMetrics.capacity;
                data.cadModel.hallName = sm.hallName;
                currentCadModel = data.cadModel;
                activeCadEngine.loadCadModel(data.cadModel);
                syncActiveRenderers();
              }
            })
            .catch(e => console.warn('[CAD Blueprint Sync Warning]', e));
        }
      }
    }
  }

  function initDefaultCadEngine() {
    const mount = document.getElementById('spatial-cad-mount');
    if (mount && typeof CadBlueprint2DEngine === 'function' && !activeCadEngine) {
      activeCadEngine = new CadBlueprint2DEngine(mount, {
        hallId: 'hall-1',
        hallName: 'Turing Hall',
        onSave: (savedModel) => {
          currentCadModel = savedModel;
          syncActiveRenderers();
        }
      });
      window.activeCadEngine = activeCadEngine;
      setTimeout(() => {
        if (activeCadEngine) {
          if (!currentCadModel && activeCadEngine.cadModel) {
            currentCadModel = activeCadEngine.cadModel;
          }
          activeCadEngine.fitToScreen();
          syncActiveRenderers();
        }
      }, 150);
    }
  }

  function bindModeSwitcherControls() {
    const modeSelect = document.getElementById('blueprint-view-mode-select');
    const descEl = document.getElementById('spatial-renderer-description');
    const btn2D = document.getElementById('btn-toggle-view-2d');
    const btn3D = document.getElementById('btn-toggle-view-3d');
    const container2D = document.getElementById('spatial-cad-view-container');
    const containerHybrid = document.getElementById('spatial-hybrid-view-container');
    const container3D = document.getElementById('spatial-3d-view-container');

    function applyViewMode(mode) {
      const normalized = (mode === '3d' || mode === 'hybrid') ? mode : '2d';
      activeRendererMode = normalized;
      if (modeSelect) modeSelect.value = normalized;

      if (container2D) container2D.style.display = normalized === '2d' ? 'block' : 'none';
      if (containerHybrid) containerHybrid.style.display = normalized === 'hybrid' ? 'block' : 'none';
      if (container3D) container3D.style.display = normalized === '3d' ? 'block' : 'none';

      if (descEl) {
        descEl.textContent = normalized === 'hybrid'
          ? 'Hybrid Renderer: Interactive SVG + React + Canvas spatial digital twin with live crowd overlay.'
          : (normalized === '3d'
            ? '3D Digital Twin: Interactive Three.js isometric perspective & crowd occupancy view.'
            : '⚡ Zero-GPU Lightweight SVG Vector Engine • Full-Width Precision Workspace');
      }

      if (btn2D) {
        btn2D.className = normalized === '2d' ? 'btn btn-sm btn-blue font-bold' : 'btn btn-sm btn-white font-bold';
        btn2D.textContent = normalized === '2d' ? '📐 2D CAD Blueprint (Active)' : '📐 2D CAD Blueprint';
      }
      if (btn3D) {
        btn3D.className = normalized === '3d' ? 'btn btn-sm btn-blue font-bold' : 'btn btn-sm btn-white font-bold';
        btn3D.textContent = normalized === '3d' ? '🌐 3D Spatial Perspective (Active)' : '🌐 3D Spatial Perspective';
      }

      if (normalized === 'hybrid') {
        if (!hybridController && typeof window.HybridBlueprintController === 'function') {
          hybridController = new window.HybridBlueprintController('spatial-hybrid-mount');
        }
        const model = currentCadModel || (activeCadEngine && activeCadEngine.cadModel) || null;
        if (hybridController && model) {
          hybridController.render(model, liveGraphSnapshot);
        }
      } else {
        if (hybridController) {
          hybridController.destroy();
        }
        if (normalized === '3d') {
          if (active3dRenderer) active3dRenderer.requestRender();
        } else if (activeCadEngine) {
          if (currentCadModel) activeCadEngine.loadCadModel(currentCadModel);
          activeCadEngine.fitToScreen();
          requestAnimationFrame(() => activeCadEngine.fitToScreen());
          setTimeout(() => activeCadEngine.fitToScreen(), 80);
        }
      }
    }

    if (modeSelect) {
      modeSelect.addEventListener('change', (e) => {
        applyViewMode(e.target.value);
      });
    }

    if (btn2D) {
      btn2D.addEventListener('click', () => applyViewMode('2d'));
    }
    if (btn3D) {
      btn3D.addEventListener('click', () => applyViewMode('3d'));
    }

    // Default to 2D view on load
    applyViewMode('2d');
  }

  function initDefault3dCanvas() {
    const canvas = document.getElementById('spatial-reconstruction-canvas');
    if (canvas && typeof RoomSpatialModelRenderer === 'function' && !active3dRenderer) {
      active3dRenderer = new RoomSpatialModelRenderer(canvas, {
        width: 10,
        length: 13,
        height: 3.2,
        capacity: 20,
        hallName: "St. Peter's College Systems Lab",
        doorsCount: 1,
        currentOccupancy: 8,
        venueType: 'COMPUTER_LAB',
        stage: { exists: false },
        furniture: {
          hasPerimeterComputerDesks: true,
          desktopMonitorsCount: 16,
          chairsCount: 18,
          hasLargeWindowWall: true,
          windowWall: 'NORTH',
          hasGlassPartitions: true,
          hasStorageCupboard: true,
          hasEvaporativeCooler: true,
          hasAcUnit: true,
          deskArrangement: 'PERIMETER_WALLS'
        }
      });
    }
  }

  function bindCanvas3dControls() {
    const btnRotL = document.getElementById('btn-3d-rotate-left');
    const btnRotR = document.getElementById('btn-3d-rotate-right');
    const btnTiltU = document.getElementById('btn-3d-tilt-up');
    const btnTiltD = document.getElementById('btn-3d-tilt-down');
    const btnReset = document.getElementById('btn-3d-reset-view');

    if (btnRotL) btnRotL.addEventListener('click', () => active3dRenderer && active3dRenderer.rotate(-0.25));
    if (btnRotR) btnRotR.addEventListener('click', () => active3dRenderer && active3dRenderer.rotate(0.25));
    if (btnTiltU) btnTiltU.addEventListener('click', () => active3dRenderer && active3dRenderer.tilt(-0.1));
    if (btnTiltD) btnTiltD.addEventListener('click', () => active3dRenderer && active3dRenderer.tilt(0.1));
    if (btnReset) btnReset.addEventListener('click', () => active3dRenderer && active3dRenderer.resetView());
  }

  function bindCalibrationSliders() {
    const sWidth = document.getElementById('slider-calib-width');
    const sLength = document.getElementById('slider-calib-length');
    const sDoors = document.getElementById('slider-calib-doors');
    const sCap = document.getElementById('slider-calib-capacity');
    const btnDeploy = document.getElementById('btn-deploy-calibrated-twin');

    const onSliderChange = () => {
      const width = parseFloat(sWidth?.value || 20);
      const length = parseFloat(sLength?.value || 26);
      const doors = parseInt(sDoors?.value || 3, 10);
      const cap = parseInt(sCap?.value || 250, 10);

      updateSliderLabels();

      if (active3dRenderer) {
        active3dRenderer.setDimensions({
          width,
          length,
          doorsCount: doors,
          capacity: cap
        });
      }

      if (activeCadEngine && activeCadEngine.cadModel) {
        activeCadEngine.cadModel.dimensions.widthM = width;
        activeCadEngine.cadModel.dimensions.lengthM = length;
        activeCadEngine.cadModel.dimensions.areaM2 = Math.round(width * length);
        activeCadEngine.cadModel.capacityMetrics.effectiveCapacity = cap;
        activeCadEngine.cadModel.capacityMetrics.safeEgressCap = cap;
        activeCadEngine.cadModel.measurementBasis = {
          isEstimate: false,
          calibrated: true,
          method: 'MANUAL_SLIDER_CALIBRATION',
          label: 'Manually Calibrated Dimensions'
        };
        activeCadEngine.loadCadModel(activeCadEngine.cadModel);
        currentCadModel = activeCadEngine.cadModel;
      }

      if (currentSpatialModel) {
        currentSpatialModel.dimensions.width = width;
        currentSpatialModel.dimensions.length = length;
        currentSpatialModel.dimensions.areaM2 = Math.round(width * length);
        currentSpatialModel.doorsCount = doors;
        currentSpatialModel.capacityMetrics.capacity = cap;
        currentSpatialModel.measurementBasis = {
          isEstimate: false,
          calibrated: true,
          method: 'MANUAL_SLIDER_CALIBRATION',
          label: 'Manually Calibrated Dimensions'
        };
      }
      syncActiveRenderers();
    };

    if (sWidth) sWidth.addEventListener('input', onSliderChange);
    if (sLength) sLength.addEventListener('input', onSliderChange);
    if (sDoors) sDoors.addEventListener('input', onSliderChange);
    if (sCap) sCap.addEventListener('input', onSliderChange);

    if (btnDeploy) {
      btnDeploy.addEventListener('click', async () => {
        const hallSelect = document.getElementById('spatial-target-hall-select');
        const hallId = hallSelect ? hallSelect.value : 'hall-1';
        const hallName = hallSelect ? hallSelect.options[hallSelect.selectedIndex].text.replace(/\(.*\)/, '').trim() : 'Turing Hall';
        const width = parseFloat(sWidth?.value || 20);
        const length = parseFloat(sLength?.value || 26);
        const doors = parseInt(sDoors?.value || 3, 10);
        const capacity = parseInt(sCap?.value || 250, 10);

        try {
          const res = await fetch('/api/spatial/reconstruct-3d', {
            method: 'POST',
            credentials: 'same-origin',
            headers: authHeadersJson(),
            body: JSON.stringify({
              hallId,
              hallName,
              width,
              length,
              doorsCount: doors,
              calculatedCapacity: capacity
            })
          });
          const data = await parseApiJsonResponse(res);
          if (data.success && data.spatialModel) {
            displayReconstructedTwin(data.spatialModel);
          }
          if (data.success && typeof createToast === 'function') {
            createToast(`✅ Calibrated spatial twin for "${hallName}" deployed to Self-Healing Engine (${capacity} Pax)!`, 'success');
          }
        } catch (e) {
          console.warn('[Deploy Twin]', e);
          if (typeof createToast === 'function') {
            createToast(`Deploy Calibration Error: ${e.message}`, 'warning');
          }
        }
      });
    }
  }

  function updateSliderLabels() {
    const sWidth = document.getElementById('slider-calib-width');
    const sLength = document.getElementById('slider-calib-length');
    const sDoors = document.getElementById('slider-calib-doors');
    const sCap = document.getElementById('slider-calib-capacity');

    const lWidth = document.getElementById('val-calib-width');
    const lLength = document.getElementById('val-calib-length');
    const lDoors = document.getElementById('val-calib-doors');
    const lCap = document.getElementById('val-calib-capacity');

    if (lWidth && sWidth) lWidth.textContent = `${sWidth.value}m`;
    if (lLength && sLength) lLength.textContent = `${sLength.value}m`;
    if (lDoors && sDoors) lDoors.textContent = `${sDoors.value} Gates`;
    if (lCap && sCap) lCap.textContent = `${sCap.value} Pax`;
  }

  // Hook for 2D CAD 2-Point Calibration syncing back into 3D Twin & Metrics
  window.handleCadModelCalibrated = function (cadModel) {
    if (!cadModel) return;
    if (currentSpatialModel) {
      currentSpatialModel.dimensions.width = cadModel.dimensions.widthM;
      currentSpatialModel.dimensions.length = cadModel.dimensions.lengthM;
      currentSpatialModel.dimensions.areaM2 = cadModel.dimensions.areaM2;
      currentSpatialModel.capacityMetrics.capacity = cadModel.capacityMetrics.effectiveCapacity;
      currentSpatialModel.capacityMetrics.safeEgressCap = cadModel.capacityMetrics.safeEgressCap;
      currentSpatialModel.measurementBasis = cadModel.measurementBasis || {
        isEstimate: false,
        calibrated: true,
        method: 'MANUAL_2POINT_CALIBRATION'
      };
      currentSpatialModel.cadBlueprint = cadModel;
      displayReconstructedTwin(currentSpatialModel);
    }
  };

  // Hook for WebSocket model updates
  window.handleSpatialModelUpdate = function (data) {
    if (data && data.spatialModel) {
      displayReconstructedTwin(data.spatialModel);
    } else if (data && data.cadBlueprint && activeCadEngine) {
      currentCadModel = data.cadBlueprint;
      activeCadEngine.loadCadModel(data.cadBlueprint);
      syncActiveRenderers();
    }
  };

  // Hook for dedicated CAD Blueprint WebSocket broadcasts
  window.handleCadBlueprintUpdate = function (data) {
    if (data && data.spatialModel) {
      displayReconstructedTwin(data.spatialModel);
    } else if (data && data.cadModel && activeCadEngine) {
      currentCadModel = data.cadModel;
      activeCadEngine.loadCadModel(data.cadModel);
      syncActiveRenderers();
    }
  };

  // Live graph & occupancy sync hook invoked by websockets.js & app.js
  window.syncSpatialRenderers = function (eventData = {}) {
    if (eventData.hallId && typeof eventData.occupancy === 'number') {
      liveGraphSnapshot.hallOccupancyByHall[eventData.hallId] = eventData.occupancy;
    }
    if (typeof eventData.peopleDetected === 'number' && eventData.hallId) {
      liveGraphSnapshot.hallOccupancyByHall[eventData.hallId] = eventData.peopleDetected;
    }
    if (eventData.graph && eventData.graph.halls) {
      liveGraphSnapshot.halls = eventData.graph.halls;
    }
    if (eventData.incident) {
      const existsIdx = liveGraphSnapshot.activeIncidents.findIndex(i => i.id === eventData.incident.id);
      if (eventData.resolved) {
        if (existsIdx >= 0) liveGraphSnapshot.activeIncidents.splice(existsIdx, 1);
      } else if (existsIdx >= 0) {
        liveGraphSnapshot.activeIncidents[existsIdx] = eventData.incident;
      } else {
        liveGraphSnapshot.activeIncidents.unshift(eventData.incident);
      }
    }
    syncActiveRenderers();
  };

  // --- UNIFIED MULTI-VENUE FLOORPLAN & CAMERA PATH CORROBORATOR WIRING ---
  function populateFloorplanSelectors(fp) {
    if (!fp) return;
    const venues = fp.venues || [];
    const rooms = fp.rooms || [];

    const venueSelect = document.getElementById('select-fp-room-venue');
    if (venueSelect) {
      const prev = venueSelect.value;
      venueSelect.innerHTML = venues.map(v => `<option value="${v.id}">${v.name}</option>`).join('');
      if (prev && venues.some(v => v.id === prev)) venueSelect.value = prev;
    }

    ['fp-route-from', 'fp-route-to', 'select-fp-path-from', 'select-fp-path-to'].forEach((id, idx) => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = rooms.map(r => `<option value="${r.id}">${r.name} (${r.venueName})</option>`).join('');
      if (prev && rooms.some(r => r.id === prev)) {
        sel.value = prev;
      } else if (rooms.length > 1) {
        sel.value = rooms[(idx % 2 === 0) ? 0 : Math.min(1, rooms.length - 1)].id;
      }
    });

    // Keep target hall select synchronized with any custom assigned rooms
    const hallSelect = document.getElementById('spatial-target-hall-select');
    if (hallSelect) {
      const existingVals = new Set(Array.from(hallSelect.options).map(o => o.value));
      rooms.forEach(r => {
        if (!existingVals.has(r.id)) {
          const opt = document.createElement('option');
          opt.value = r.id;
          opt.textContent = `${r.name} (${r.id})`;
          hallSelect.appendChild(opt);
        }
      });
    }
  }

  function authHeadersJson() {
    const h = { 'Content-Type': 'application/json' };
    try {
      const m = document.cookie.match(/(?:^|;\s*)delta_csrf_token=([^;]*)/);
      if (m) h['x-csrf-token'] = decodeURIComponent(m[1]);
      const t = localStorage.getItem('delta_auth_token');
      if (t) h['Authorization'] = `Bearer ${t}`;
    } catch (_) {}
    return h;
  }

  window.handleFloorplanTopologyUpdate = function (data) {
    if (data && data.floorplan) {
      populateFloorplanSelectors(data.floorplan);
    }
  };

  window.addEventListener('DOMContentLoaded', () => {
    const mountEl = document.getElementById('index-unified-floorplan-mount');
    if (!mountEl || !window.DeltaUnifiedFloorplan) return;

    const renderer = window.DeltaUnifiedFloorplan.mount(mountEl, {
      theme: 'blueprint',
      onSelectRoom: (room) => {
        if (typeof createToast === 'function') {
          createToast(`🏛️ ${room.name} (${room.venueName}): ${room.occupancy}/${room.capacity} Pax (${room.occupiedPercent}%)`, 'info');
        }
        const fromSel = document.getElementById('select-fp-path-from');
        if (fromSel) fromSel.value = room.id;
      },
      onSelectCorridor: (corr) => {
        if (typeof createToast === 'function') {
          createToast(`🔗 Path ${corr.fromName} ↔ ${corr.toName}: ${corr.distanceMeters}m (${corr.transitTimeSeconds}s) • ${corr.corroborationStatus}`, 'info');
        }
      }
    });

    window.DeltaUnifiedFloorplan.syncFromServer().then(fp => {
      if (fp) populateFloorplanSelectors(fp);
    });

    document.getElementById('btn-fp-assign-venue')?.addEventListener('click', async () => {
      const nameInput = document.getElementById('input-fp-venue-name');
      const name = String(nameInput?.value || '').trim();
      if (!name) return;
      try {
        const res = await fetch('/api/spatial/venues/assign', {
          method: 'POST', credentials: 'same-origin', headers: authHeadersJson(),
          body: JSON.stringify({ name })
        });
        const d = await res.json();
        if (d.success && d.floorplan) {
          window.DeltaUnifiedFloorplan.applyFloorplanPayload(d.floorplan);
          populateFloorplanSelectors(d.floorplan);
          if (nameInput) nameInput.value = '';
          if (typeof createToast === 'function') createToast(d.message, 'success');
        } else if (typeof createToast === 'function') {
          createToast(d.error || 'Could not assign venue (Coordinator/Admin session required)', 'warning');
        }
      } catch (e) { console.warn('[Assign Venue]', e); }
    });

    document.getElementById('btn-fp-assign-room')?.addEventListener('click', async () => {
      const nameInput = document.getElementById('input-fp-room-name');
      const capInput = document.getElementById('input-fp-room-cap');
      const venueSel = document.getElementById('select-fp-room-venue');
      const name = String(nameInput?.value || '').trim();
      if (!name) return;
      try {
        const res = await fetch('/api/spatial/rooms/assign', {
          method: 'POST', credentials: 'same-origin', headers: authHeadersJson(),
          body: JSON.stringify({
            name,
            venueId: venueSel?.value || 'venue-1',
            capacity: Number(capInput?.value || 150),
            attachCamera: true
          })
        });
        const d = await res.json();
        if (d.success && d.floorplan) {
          window.DeltaUnifiedFloorplan.applyFloorplanPayload(d.floorplan);
          populateFloorplanSelectors(d.floorplan);
          if (nameInput) nameInput.value = '';
          if (typeof createToast === 'function') createToast(d.message, 'success');
        } else if (typeof createToast === 'function') {
          createToast(d.error || 'Could not assign room (Coordinator/Admin session required)', 'warning');
        }
      } catch (e) { console.warn('[Assign Room]', e); }
    });

    document.getElementById('btn-fp-corroborate-path')?.addEventListener('click', async () => {
      const fromId = document.getElementById('select-fp-path-from')?.value;
      const toId = document.getElementById('select-fp-path-to')?.value;
      const distanceMeters = Number(document.getElementById('input-fp-path-dist')?.value || 35);
      if (!fromId || !toId || fromId === toId) {
        if (typeof createToast === 'function') createToast('Select two distinct rooms to link and corroborate.', 'warning');
        return;
      }
      try {
        const res = await fetch('/api/spatial/paths/corroborate', {
          method: 'POST', credentials: 'same-origin', headers: authHeadersJson(),
          body: JSON.stringify({ fromId, toId, distanceMeters, corroborate: true })
        });
        const d = await res.json();
        if (d.success && d.floorplan) {
          window.DeltaUnifiedFloorplan.applyFloorplanPayload(d.floorplan);
          populateFloorplanSelectors(d.floorplan);
          if (typeof createToast === 'function') createToast(d.message, 'success');
        }
      } catch (e) { console.warn('[Corroborate Path]', e); }
    });

    document.getElementById('btn-fp-camera-walk')?.addEventListener('click', async () => {
      const fromId = document.getElementById('select-fp-path-from')?.value;
      const toId = document.getElementById('select-fp-path-to')?.value;
      const distM = Number(document.getElementById('input-fp-path-dist')?.value || 35);
      if (!fromId || !toId || fromId === toId) {
        if (typeof createToast === 'function') createToast('Choose From and To rooms for pre-event camera walk calibration.', 'warning');
        return;
      }
      const transitSec = Math.max(4, Math.round(distM / 1.35));
      try {
        const res = await fetch('/api/spatial/cameras/corroborate-walk', {
          method: 'POST', credentials: 'same-origin', headers: authHeadersJson(),
          body: JSON.stringify({
            sequence: [
              { hallId: fromId, cameraId: `cam-${fromId}`, edgeZone: 'EAST', transitSec: 0 },
              { hallId: toId, cameraId: `cam-${toId}`, edgeZone: 'WEST', transitSec }
            ]
          })
        });
        const d = await res.json();
        if (d.success && d.floorplan) {
          window.DeltaUnifiedFloorplan.applyFloorplanPayload(d.floorplan);
          populateFloorplanSelectors(d.floorplan);
          if (typeof createToast === 'function') createToast(d.message, 'success');
        }
      } catch (e) { console.warn('[Camera Walk Calibration]', e); }
    });

    document.getElementById('btn-fp-find-route')?.addEventListener('click', async () => {
      const fromId = document.getElementById('fp-route-from')?.value;
      const toId = document.getElementById('fp-route-to')?.value;
      const box = document.getElementById('fp-route-summary');
      const fp = await window.DeltaUnifiedFloorplan.syncFromServer(fromId, toId);
      if (fp && box) {
        box.style.display = 'block';
        if (fp.activeRoute?.reachable) {
          box.textContent = `🧭 Shortest Safe Walk: ${fp.activeRoute.pathRooms.join(' → ')} • ${fp.activeRoute.totalDistanceMeters}m (~${fp.activeRoute.totalTransitSeconds}s)`;
        } else {
          box.textContent = `⚠️ No corroborated corridor path connects ${fromId} and ${toId} yet. Link or calibrate via cameras below.`;
        }
      }
    });
  });
})();
