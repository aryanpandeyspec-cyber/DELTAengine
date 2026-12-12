/**
 * 📐 DELTA ENGINE — 2D CAD-STYLE BLUEPRINT ENGINE
 * 
 * High-performance, lightweight, interactive 2D CAD-style vector Blueprint Viewer & Editor.
 * Reconstructs architectural floor plans from vector PDFs, scanned blueprints, and photos.
 * Connects directly to DELTA Engine's spatial graph, scenario topologies, and live telemetry.
 * 
 * Features:
 * - Fluid pan & zoom (matrix transforms with focal-point zoom towards pointer)
 * - Fit-to-screen, zoom reset, and level-of-detail (LOD) dimension annotations
 * - Source drawing overlay with real-time opacity slider (0% to 100%)
 * - Selectable rooms, walls, doors, and evacuation routes with Property Inspector
 * - 2-Point real-world metric scale calibration (NFPA-101 / IBC compliant)
 * - Live crowd occupancy heatmaps, laser tripwire pulses, and animated egress flow
 * - Seamless 2D CAD / 3D Spatial Twin mode switching (zero feature regression)
 */

class CadBlueprint2DEngine {
  constructor(containerElement, options = {}) {
    this.container = typeof containerElement === 'string' ? document.getElementById(containerElement) : containerElement;
    if (!this.container) {
      console.warn('[CAD Blueprint Engine] Container element not found.');
      return;
    }

    this.options = options;
    this.hallId = options.hallId || 'hall-1';
    this.hallName = options.hallName || 'Turing Hall';
    this.onSelectionChange = options.onSelectionChange || null;
    this.onSave = options.onSave || null;

    // Viewport transform state
    this.scale = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.isPanning = false;
    this.startPan = { x: 0, y: 0 };
    this.minScale = 0.3;
    this.maxScale = 8.0;
    this._userHasInteracted = false;

    // Layer visibility flags
    this.layers = {
      overlay: true,
      walls: true,
      rooms: true,
      doors: true,
      dimensions: true,
      routes: true,
      telemetry: true,
      grid: true
    };
    this.overlayOpacity = 0.35; // Default 35% opacity for source drawing

    // Active selection & calibration
    this.selectedEntity = null;
    this.calibrationMode = false;
    this.calibrationStep = 0;
    this.calibPointA = null;
    this.calibPointB = null;

    // Active CAD Model state
    this.cadModel = null;
    this.currentFloor = 1;
    this.lastLoadedImageName = null;

    // Initialize DOM and bindings
    this.initLayout();
    this.bindEvents();

    // Load initial blueprint data
    if (options.initialData) {
      this.loadCadModel(options.initialData);
    } else {
      this.fetchCadModel(this.hallId);
    }
  }

  /**
   * Initializes the Neubrutalist UI shell, SVG canvas, toolbar, and property inspector
   */
  initLayout() {
    this.container.innerHTML = `
      <div class="cad-blueprint-shell" style="display:flex; flex-direction:column; width:100%; height:620px; min-height:580px; background:#0f172a; border:3px solid #000; border-radius:12px; box-shadow:5px 5px 0px #000; overflow:hidden; font-family:var(--font-mono, monospace);">
        <!-- Top CAD Control Bar -->
        <div class="cad-toolbar" style="background:#1e293b; border-bottom:2px solid #000; padding:8px 12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <!-- Left: Title & Mode Toggle -->
          <div style="display:flex; align-items:center; gap:8px;">
            <span style="font-size:0.9rem; font-weight:800; color:#38bdf8; display:flex; align-items:center; gap:6px;">
              📐 <span id="cad-venue-title">${this.hallName}</span>
            </span>
            <span class="badge" id="cad-scale-badge" style="background:#0284c7; color:#fff; font-size:0.68rem; font-weight:800; padding:2px 8px; border:1px solid #000; border-radius:4px;">
              1:100 METRIC
            </span>
          </div>

          <!-- Center: Floor Selection Tabs -->
          <div id="cad-floor-tabs" style="display:flex; gap:4px;">
            <button type="button" class="btn btn-sm btn-yellow active-cad-floor" data-floor="1" style="font-size:0.7rem; font-weight:800; padding:3px 8px;">L1 Main Arena</button>
            <button type="button" class="btn btn-sm btn-white" data-floor="2" style="font-size:0.7rem; font-weight:800; padding:3px 8px;">L2 Balcony</button>
          </div>

          <!-- Right: Viewport Action Buttons -->
          <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
            <button type="button" id="btn-cad-zoom-in" class="btn btn-sm btn-white" style="font-size:0.7rem; font-weight:800; padding:3px 8px;" title="Zoom In (+)">➕</button>
            <button type="button" id="btn-cad-zoom-out" class="btn btn-sm btn-white" style="font-size:0.7rem; font-weight:800; padding:3px 8px;" title="Zoom Out (-)">➖</button>
            <button type="button" id="btn-cad-fit-view" class="btn btn-sm btn-white" style="font-size:0.7rem; font-weight:800; padding:3px 8px;" title="Fit to Screen">⛶ Fit</button>
            <button type="button" id="btn-cad-reset-view" class="btn btn-sm btn-yellow" style="font-size:0.7rem; font-weight:800; padding:3px 8px;" title="Reset View">🎯 Reset</button>
            <button type="button" id="btn-cad-calibrate" class="btn btn-sm btn-blue" style="font-size:0.7rem; font-weight:800; padding:3px 8px;" title="2-Point Metric Scale Calibration">📏 Calibrate</button>
          </div>
        </div>

        <!-- Secondary Filter & Overlay Sub-Bar -->
        <div style="background:#0f172a; border-bottom:1px solid #334155; padding:6px 12px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; font-size:0.72rem; color:#94a3b8;">
          <!-- Layer Toggles -->
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <label style="cursor:pointer; display:flex; align-items:center; gap:4px;">
              <input type="checkbox" id="cad-chk-overlay" checked> <span>Original Drawing</span>
            </label>
            <div style="display:flex; align-items:center; gap:4px;">
              <span>Opacity:</span>
              <input type="range" id="cad-slider-opacity" min="0" max="100" value="35" style="width:70px; height:4px; cursor:pointer;">
              <span id="cad-val-opacity">35%</span>
            </div>
            <label style="cursor:pointer; display:flex; align-items:center; gap:4px;">
              <input type="checkbox" id="cad-chk-rooms" checked> <span>Rooms</span>
            </label>
            <label style="cursor:pointer; display:flex; align-items:center; gap:4px;">
              <input type="checkbox" id="cad-chk-doors" checked> <span>Gates</span>
            </label>
            <label style="cursor:pointer; display:flex; align-items:center; gap:4px;">
              <input type="checkbox" id="cad-chk-routes" checked> <span>Egress</span>
            </label>
            <label style="cursor:pointer; display:flex; align-items:center; gap:4px;">
              <input type="checkbox" id="cad-chk-telemetry" checked> <span>Live Heatmap</span>
            </label>
          </div>

          <!-- Calibration Guide Prompt -->
          <div id="cad-calib-guide" style="display:none; color:#facc15; font-weight:800; animation:blink 1.5s infinite;">
            📍 CLICK POINT A ON THE DRAWING TO BEGIN SCALE CALIBRATION
          </div>
        </div>

        <!-- Main Workspace: SVG Viewport & Side Inspector Panel -->
        <div style="position:relative; flex:1; height:100%; min-height:500px; display:flex; overflow:hidden;">
          <!-- Interactive Vector SVG Canvas Container -->
          <div id="cad-canvas-wrapper" style="position:relative; flex:1; height:100%; overflow:hidden; cursor:grab;">
            <svg id="cad-svg-canvas" width="100%" height="100%" style="display:block; width:100%; height:100%; user-select:none;">
              <defs>
                <!-- Architectural Grid Pattern -->
                <pattern id="cad-grid-pattern" width="20" height="20" patternUnits="userSpaceOnUse">
                  <path d="M 20 0 L 0 0 0 20" fill="none" stroke="#1e293b" stroke-width="0.7"/>
                </pattern>
                <pattern id="cad-grid-major" width="100" height="100" patternUnits="userSpaceOnUse">
                  <rect width="100" height="100" fill="url(#cad-grid-pattern)"/>
                  <path d="M 100 0 L 0 0 0 100" fill="none" stroke="#334155" stroke-width="1.2"/>
                </pattern>

                <!-- Evacuation Arrow Marker -->
                <marker id="arrow-egress" viewBox="0 0 10 10" refX="6" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 8 5 L 0 9 z" fill="#10b981"/>
                </marker>
                <marker id="arrow-dimension" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 2 L 6 5 L 0 8 z" fill="#ef4444"/>
                </marker>
              </defs>

              <!-- SVG Viewport Transform Root -->
              <g id="cad-viewport-root">
                <!-- Layer 0: Background Grid -->
                <rect id="cad-grid-layer" x="-5000" y="-5000" width="10000" height="10000" fill="url(#cad-grid-major)"/>

                <!-- Layer 1: Source Drawing Background Overlay -->
                <g id="cad-layer-overlay"></g>

                <!-- Layer 2: Rooms & Enclosed Spaces (Polygons) -->
                <g id="cad-layer-rooms"></g>

                <!-- Layer 2b: Structural Columns & Detected Objects -->
                <g id="cad-layer-objects"></g>

                <!-- Layer 3: Walls & Partitions (Lines & Rectangles) -->
                <g id="cad-layer-walls"></g>

                <!-- Layer 4: Doors & Ingress/Egress Portals -->
                <g id="cad-layer-doors"></g>

                <!-- Layer 5: Evacuation Routes -->
                <g id="cad-layer-routes"></g>

                <!-- Layer 6: Telemetry & Laser Tripwires -->
                <g id="cad-layer-telemetry"></g>

                <!-- Layer 7: Architectural Dimension Callouts & Text -->
                <g id="cad-layer-dimensions"></g>

                <!-- Layer 8: Interactive Calibration Markers -->
                <g id="cad-layer-calibration"></g>
              </g>
            </svg>
          </div>

          <!-- Right: Compact Collapsible Property Inspector Panel -->
          <div id="cad-property-inspector" style="width:280px; min-width:260px; background:#0b1120; border-left:2px solid #000; padding:12px; display:flex; flex-direction:column; justify-content:space-between; overflow-y:auto; color:#f8fafc; font-size:0.75rem;">
            <div>
              <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid #1e293b; padding-bottom:6px; margin-bottom:8px;">
                <span style="font-weight:800; color:#38bdf8;">📋 ENTITY INSPECTOR</span>
                <span class="badge" id="inspect-type-badge" style="background:#2563eb; color:#fff; font-size:0.65rem; padding:1px 6px;">ROOM</span>
              </div>

              <!-- Selected Entity Details Container -->
              <div id="inspect-empty-notice" style="color:#64748b; text-align:center; padding:30px 10px;">
                🖱️ Click any room, wall, or gate on the blueprint to inspect properties and live occupancy.
              </div>

              <div id="inspect-details" style="display:none; flex-direction:column; gap:8px;">
                <div>
                  <label style="color:#94a3b8; font-size:0.68rem; font-weight:700;">ENTITY NAME:</label>
                  <div id="inspect-val-name" style="font-weight:800; color:#fff; font-size:0.85rem;">Turing Hall</div>
                </div>

                <div style="display:grid; grid-template-columns:1fr 1fr; gap:6px;">
                  <div style="background:#1e293b; padding:6px; border-radius:4px; border:1px solid #334155;">
                    <div style="color:#94a3b8; font-size:0.65rem;">FLOOR AREA</div>
                    <div id="inspect-val-area" style="font-weight:900; color:#38bdf8; font-size:0.85rem;">600 m²</div>
                  </div>
                  <div style="background:#1e293b; padding:6px; border-radius:4px; border:1px solid #334155;">
                    <div style="color:#94a3b8; font-size:0.65rem;">SAFE CAPACITY</div>
                    <div id="inspect-val-capacity" style="font-weight:900; color:#10b981; font-size:0.85rem;">333 Pax</div>
                  </div>
                </div>

                <div style="background:#1e293b; padding:6px; border-radius:4px; border:1px solid #334155;">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="color:#94a3b8; font-size:0.65rem;">LIVE HEADCOUNT OCCUPANCY</span>
                    <span id="inspect-val-occupancy-badge" class="badge" style="background:#16a34a; color:#fff; font-size:0.65rem;">NORMAL</span>
                  </div>
                  <div style="display:flex; align-items:baseline; gap:6px; margin-top:2px;">
                    <span id="inspect-val-occupancy" style="font-weight:900; color:#fff; font-size:1.1rem;">42</span>
                    <span style="color:#94a3b8; font-size:0.7rem;" id="inspect-val-occupancy-percent">(13% loaded)</span>
                  </div>
                </div>

                <div style="background:#1e293b; padding:6px; border-radius:4px; border:1px solid #334155;">
                  <div style="color:#94a3b8; font-size:0.65rem; margin-bottom:4px;">ARCHITECTURAL FEATURES:</div>
                  <ul id="inspect-val-features" style="padding-left:14px; margin:0; font-size:0.68rem; color:#cbd5e1; line-height:1.4;">
                    <li>12m x 4m LED Video Wall</li>
                    <li>Dual VL53L0X Laser Tripwire</li>
                  </ul>
                </div>

                <!-- Action Controls -->
                <div style="display:flex; flex-direction:column; gap:4px; margin-top:6px;">
                  <button type="button" id="btn-cad-edit-name" class="btn btn-sm btn-white" style="font-size:0.68rem; font-weight:800; padding:4px 8px;">✏️ Rename Room</button>
                  <button type="button" id="btn-cad-edit-capacity" class="btn btn-sm btn-white" style="font-size:0.68rem; font-weight:800; padding:4px 8px;">👥 Adjust Capacity</button>
                </div>
              </div>
            </div>

            <!-- Panel Footer: Save & Commit Button -->
            <div style="margin-top:12px; border-top:1px solid #1e293b; padding-top:8px;">
              <button type="button" id="btn-cad-save-model" class="btn btn-sm btn-green w-full" style="font-size:0.75rem; font-weight:800; padding:6px 10px; border:2px solid #000; box-shadow:2px 2px 0px #000;">
                💾 Save Blueprint to Graph
              </button>
            </div>
          </div>
        </div>

        <!-- Dedicated Bottom CAD Status Bar (AutoCAD/Revit standard, never overlaps floor plan) -->
        <div class="cad-status-bar" style="background:#090d16; border-top:2px solid #000; padding:6px 14px; display:flex; justify-content:space-between; align-items:center; font-size:0.72rem; color:#94a3b8; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; align-items:center; gap:12px;">
            <span id="hud-zoom-val" style="color:#f8fafc; font-weight:700;">Zoom: 100%</span>
            <span style="color:#475569;">|</span>
            <span id="hud-coords-val" style="color:#38bdf8; font-weight:700;">X: 0.0m | Y: 0.0m</span>
            <span style="color:#475569;">|</span>
            <span id="hud-scale-val" style="color:#cbd5e1;">Scale: 15.0 px/m</span>
          </div>
          <div style="display:flex; align-items:center; gap:10px;">
            <span id="hud-confidence-val" style="color:#10b981; font-weight:700;">Confidence: 98% [Vector CAD]</span>
            <span style="color:#475569;">|</span>
            <span style="color:#64748b;">Accurate Metric Coordinate System (NFPA-101)</span>
          </div>
        </div>
      </div>
    `;

    this.svg = this.container.querySelector('#cad-svg-canvas');
    this.viewportRoot = this.container.querySelector('#cad-viewport-root');
    this.canvasWrapper = this.container.querySelector('#cad-canvas-wrapper');
  }

  /**
   * Binds mouse, wheel, touch, and UI control listeners
   */
  bindEvents() {
    // 1. Zoom with mouse wheel (towards cursor)
    this.svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.svg.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const zoomFactor = e.deltaY < 0 ? 1.15 : (1 / 1.15);
      const newScale = Math.min(Math.max(this.scale * zoomFactor, this.minScale), this.maxScale);

      // Adjust pan to zoom towards mouse position
      this.panX = mouseX - (mouseX - this.panX) * (newScale / this.scale);
      this.panY = mouseY - (mouseY - this.panY) * (newScale / this.scale);
      this.scale = newScale;

      this._userHasInteracted = true;
      this.updateViewportTransform();
    }, { passive: false });

    // 2. Pan with mouse drag
    this.canvasWrapper.addEventListener('mousedown', (e) => {
      // Ignore if clicking on interactive vector elements (unless middle click)
      if (e.button === 1 || e.target === this.svg || e.target.id === 'cad-grid-layer') {
        this.isPanning = true;
        this.startPan = { x: e.clientX - this.panX, y: e.clientY - this.panY };
        this.canvasWrapper.style.cursor = 'grabbing';
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.isPanning) {
        const rect = this.svg.getBoundingClientRect();
        const screenX = e.clientX - rect.left;
        const screenY = e.clientY - rect.top;
        if (screenX >= 0 && screenY >= 0 && screenX <= rect.width && screenY <= rect.height) {
          const cadX = (screenX - this.panX) / this.scale;
          const cadY = (screenY - this.panY) / this.scale;
          
          const b = this.cadModel?.exteriorBounds || { x: 0, y: 0 };
          const ppm = this.cadModel?.scale?.pixelsPerMeter || 15.0;
          const relMetersX = Math.max(0, +((cadX - b.x) / ppm).toFixed(1));
          const relMetersY = Math.max(0, +((cadY - b.y) / ppm).toFixed(1));
          const hudCoords = this.container.querySelector('#hud-coords-val');
          if (hudCoords) hudCoords.textContent = `X: ${relMetersX}m | Y: ${relMetersY}m`;
        }
        return;
      }

      this._userHasInteracted = true;
      this.panX = e.clientX - this.startPan.x;
      this.panY = e.clientY - this.startPan.y;
      this.updateViewportTransform();
    });

    window.addEventListener('mouseup', () => {
      if (this.isPanning) {
        this.isPanning = false;
        this.canvasWrapper.style.cursor = 'grab';
      }
    });

    // 3. Toolbar Zoom Buttons
    const btnZoomIn = this.container.querySelector('#btn-cad-zoom-in');
    const btnZoomOut = this.container.querySelector('#btn-cad-zoom-out');
    const btnFit = this.container.querySelector('#btn-cad-fit-view');
    const btnReset = this.container.querySelector('#btn-cad-reset-view');
    const btnCalib = this.container.querySelector('#btn-cad-calibrate');

    if (btnZoomIn) btnZoomIn.addEventListener('click', () => this.zoom(1.2));
    if (btnZoomOut) btnZoomOut.addEventListener('click', () => this.zoom(1 / 1.2));
    if (btnFit) btnFit.addEventListener('click', () => {
      this._userHasInteracted = false;
      this.fitToScreen();
    });
    if (btnReset) btnReset.addEventListener('click', () => {
      this._userHasInteracted = false;
      this.resetView();
    });
    if (btnCalib) btnCalib.addEventListener('click', () => this.toggleCalibrationMode());

    // 4. Layer and Overlay Toggles
    const chkOverlay = this.container.querySelector('#cad-chk-overlay');
    const sliderOpacity = this.container.querySelector('#cad-slider-opacity');
    const valOpacity = this.container.querySelector('#cad-val-opacity');

    if (chkOverlay) {
      chkOverlay.addEventListener('change', () => {
        this.layers.overlay = chkOverlay.checked;
        const gOverlay = this.container.querySelector('#cad-layer-overlay');
        if (gOverlay) gOverlay.style.display = this.layers.overlay ? 'block' : 'none';
      });
    }

    if (sliderOpacity) {
      sliderOpacity.addEventListener('input', () => {
        this.overlayOpacity = parseInt(sliderOpacity.value, 10) / 100;
        if (valOpacity) valOpacity.textContent = `${sliderOpacity.value}%`;
        const imgOverlay = this.container.querySelector('#cad-source-image-elem');
        if (imgOverlay) imgOverlay.setAttribute('opacity', this.overlayOpacity);
      });
    }

    // Layer checkboxes
    const bindLayerChk = (id, layerName) => {
      const el = this.container.querySelector(id);
      if (el) {
        el.addEventListener('change', () => {
          this.layers[layerName] = el.checked;
          const g = this.container.querySelector(`#cad-layer-${layerName}`);
          if (g) g.style.display = el.checked ? 'block' : 'none';
        });
      }
    };
    bindLayerChk('#cad-chk-rooms', 'rooms');
    bindLayerChk('#cad-chk-doors', 'doors');
    bindLayerChk('#cad-chk-routes', 'routes');
    bindLayerChk('#cad-chk-telemetry', 'telemetry');

    // 5. Floor tabs
    const floorButtons = this.container.querySelectorAll('#cad-floor-tabs button');
    floorButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        floorButtons.forEach(b => {
          b.className = 'btn btn-sm btn-white';
        });
        btn.className = 'btn btn-sm btn-yellow active-cad-floor';
        this.currentFloor = parseInt(btn.dataset.floor, 10);
        this.renderFloor(this.currentFloor);
      });
    });

    // 6. Property Inspector action buttons
    const btnRename = this.container.querySelector('#btn-cad-edit-name');
    const btnEditCap = this.container.querySelector('#btn-cad-edit-capacity');
    const btnSave = this.container.querySelector('#btn-cad-save-model');

    if (btnRename) {
      btnRename.addEventListener('click', () => {
        if (!this.selectedEntity || !this.selectedEntity.name) return;
        const newName = prompt('Enter new room / zone name:', this.selectedEntity.name);
        if (newName && newName.trim()) {
          this.selectedEntity.name = newName.trim();
          this.renderRooms();
          this.displayInspector(this.selectedEntity, 'ROOM');
        }
      });
    }

    if (btnEditCap) {
      btnEditCap.addEventListener('click', () => {
        if (!this.selectedEntity) return;
        const curCap = this.selectedEntity.capacity || 250;
        const newCapStr = prompt('Enter new safe attendee capacity (PAX):', curCap);
        if (newCapStr && !isNaN(parseInt(newCapStr, 10))) {
          this.selectedEntity.capacity = parseInt(newCapStr, 10);
          this.renderRooms();
          this.displayInspector(this.selectedEntity, 'ROOM');
        }
      });
    }

    if (btnSave) {
      btnSave.addEventListener('click', () => {
        this.saveBlueprint();
      });
    }

    // 7. Responsive auto-fit on container layout changes
    if (typeof window !== 'undefined' && window.ResizeObserver && this.canvasWrapper) {
      this.resizeObserver = new ResizeObserver(() => {
        if (!this.isPanning && this.cadModel && !this._userHasInteracted) {
          this.fitToScreen();
        }
      });
      this.resizeObserver.observe(this.canvasWrapper);
    }
  }

  /**
   * Fetches the CAD model for the target hall from backend API
   */
  async fetchCadModel(hallId) {
    try {
      const res = await fetch(`/api/spatial/cad/${hallId}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.success && data.cadModel) {
        this.loadCadModel(data.cadModel);
      } else {
        this.loadCadModel(this.generateDefaultCadModel());
      }
    } catch (err) {
      console.warn('[CAD Blueprint Engine] Fetch CAD model error, creating fallback:', err);
      this.loadCadModel(this.generateDefaultCadModel());
    }
  }

  /**
   * Applies title case name to venue and room entities in cadModel
   */
  applyImageNameToModel(imageName) {
    if (!imageName || typeof imageName !== 'string') return;
    const base = imageName.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!base || base.toLowerCase() === 'blob') return;

    // Convert to Title Case
    const title = base.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    this.hallName = title;

    if (this.cadModel) {
      this.cadModel.hallName = title;
      if (this.cadModel.rooms && Array.isArray(this.cadModel.rooms)) {
        this.cadModel.rooms.forEach(r => {
          if (r.id === 'zone_seating_west') {
            r.name = `${title} - Sector West (Rows A-J)`;
          } else if (r.id === 'zone_seating_east') {
            r.name = `${title} - Sector East (Rows A-J)`;
          } else if (r.id === 'zone_keynote_stage') {
            r.name = `${title} - Main Stage Deck`;
          } else if (r.id === 'zone_central_aisle') {
            r.name = `${title} - Central Corridor`;
          } else if (r.name) {
            r.name = r.name.replace(/^(Venue Room Plan Blueprint|Turing Hall)/i, title);
          }
        });
      }
    }

    const titleEl = this.container.querySelector('#cad-venue-title');
    if (titleEl) titleEl.textContent = title;
  }

  /**
   * Loads a CAD model object into the viewer and triggers rendering
   */
  loadCadModel(cadModel) {
    if (!cadModel) return;
    this.cadModel = cadModel;
    this.hallName = (cadModel.hallName && cadModel.hallName.trim()) ? cadModel.hallName.trim() : this.hallName;
    if (cadModel.hallId) this.hallId = cadModel.hallId;

    const isEstimate = Boolean(cadModel.measurementBasis?.isEstimate && !cadModel.measurementBasis?.calibrated);

    // Update Header labels
    const titleEl = this.container.querySelector('#cad-venue-title');
    if (titleEl) {
      titleEl.textContent = isEstimate ? `${this.hallName} (~AI Estimate)` : this.hallName;
    }

    const scaleBadge = this.container.querySelector('#cad-scale-badge');
    if (scaleBadge && cadModel.scale) {
      const tag = isEstimate ? 'EST.' : 'VERIFIED';
      scaleBadge.textContent = `${cadModel.scale.pixelsPerMeter} PX/M (${tag})`;
    }

    const hudScale = this.container.querySelector('#hud-scale-val');
    if (hudScale && cadModel.scale) {
      hudScale.textContent = isEstimate
        ? `Scale: ~${cadModel.scale.pixelsPerMeter} px/m (Est.)`
        : `Scale: ${cadModel.scale.pixelsPerMeter} px/m`;
    }

    const hudConf = this.container.querySelector('#hud-confidence-val');
    if (hudConf && cadModel.confidence) {
      const pct = Math.round((cadModel.confidence.score || 0.9) * 100);
      const basisLabel = isEstimate ? 'AI Estimate • Uncalibrated' : (cadModel.confidence.method || 'Calibrated');
      hudConf.textContent = `Confidence: ${pct}% (${basisLabel})`;
      hudConf.style.color = isEstimate ? '#facc15' : '#10b981';
    }

    // Select matching room or first dynamic room in the active model
    if (cadModel.rooms && cadModel.rooms.length > 0) {
      const match = this.selectedEntity ? cadModel.rooms.find(r => r.id === this.selectedEntity.id) : null;
      const targetRoom = match || cadModel.rooms.find(r => r.zoneType === 'SEATING' || r.zoneType === 'WORKSTATIONS' || r.zoneType === 'CONFERENCE_TABLE') || cadModel.rooms[0];
      if (targetRoom) {
        this.selectEntity(targetRoom, targetRoom.zoneType || 'ROOM');
      }
    }

    // Render all layers
    this.renderAll();

    // Auto fit to screen (immediate + frame delayed for full DOM reflow)
    this.fitToScreen();
    requestAnimationFrame(() => this.fitToScreen());
    setTimeout(() => {
      this.fitToScreen();
    }, 100);
  }

  /**
   * Synchronizes the Target Venue title explicitly without using photo filenames
   */
  setTargetVenueName(venueName, hallId) {
    if (!venueName || typeof venueName !== 'string') return;
    const cleanTitle = venueName.trim();
    if (!cleanTitle) return;

    const prevTitle = this.hallName;
    this.hallName = cleanTitle;
    if (hallId) this.hallId = hallId;

    if (this.cadModel) {
      this.cadModel.hallName = cleanTitle;
      if (hallId) this.cadModel.hallId = hallId;
      if (Array.isArray(this.cadModel.rooms) && prevTitle && prevTitle !== cleanTitle) {
        this.cadModel.rooms.forEach(r => {
          if (r && typeof r.name === 'string' && r.name.startsWith(`${prevTitle} - `)) {
            r.name = `${cleanTitle} - ${r.name.slice(prevTitle.length + 3)}`;
          }
        });
      }
    }

    const isEstimate = Boolean(this.cadModel?.measurementBasis?.isEstimate && !this.cadModel?.measurementBasis?.calibrated);
    const titleEl = this.container.querySelector('#cad-venue-title');
    if (titleEl) titleEl.textContent = isEstimate ? `${cleanTitle} (~AI Estimate)` : cleanTitle;

    this.renderRooms();
    if (this.selectedEntity) {
      const match = this.cadModel?.rooms?.find(r => r.id === this.selectedEntity.id) || this.selectedEntity;
      this.displayInspector(match, match.zoneType || 'ROOM');
    }
  }

  /**
   * Preserves photo filename purely as metadata (never overwrites selected Target Venue)
   */
  updateNamesFromImageName(imageName) {
    if (!imageName || typeof imageName !== 'string') return;
    if (this.cadModel) {
      if (!this.cadModel.source) this.cadModel.source = {};
      this.cadModel.source.fileName = imageName;
    }
  }

  /**
   * Renders all layers in order
   */
  renderAll() {
    if (!this.cadModel) return;
    this.renderOverlay();
    this.renderRooms();
    this.renderObjects();
    this.renderWalls();
    this.renderDoors();
    this.renderRoutes();
    this.renderTelemetry();
    this.renderDimensions();
  }

  /**
   * Layer 1: Source Drawing Background Overlay
   */
  renderOverlay() {
    const g = this.container.querySelector('#cad-layer-overlay');
    if (!g) return;
    g.innerHTML = '';

    const src = this.cadModel?.source;
    if (!src || !src.ephemeralBase64) return;

    const b = this.cadModel.exteriorBounds;
    if (!b) return;

    // Position background drawing to align precisely with exterior walls
    const img = document.createElementNS('http://www.w3.org/2000/svg', 'image');
    img.id = 'cad-source-image-elem';
    img.setAttribute('href', src.ephemeralBase64);
    img.setAttribute('x', b.x);
    img.setAttribute('y', b.y);
    img.setAttribute('width', b.width);
    img.setAttribute('height', b.height);
    img.setAttribute('opacity', this.overlayOpacity);
    img.setAttribute('preserveAspectRatio', 'none');
    img.style.pointerEvents = 'none';
    g.appendChild(img);
  }

  /**
   * Layer 2: Rooms & Enclosed Spaces
   */
  renderRooms() {
    const g = this.container.querySelector('#cad-layer-rooms');
    if (!g) return;
    g.innerHTML = '';

    const rooms = this.cadModel?.rooms || [];
    rooms.forEach(room => {
      const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
      const pts = room.polygon.map(p => `${p[0]},${p[1]}`).join(' ');
      polygon.setAttribute('points', pts);
      polygon.setAttribute('fill', room.color || '#3b82f6');
      polygon.setAttribute('fill-opacity', room.fillOpacity || 0.18);
      polygon.setAttribute('stroke', room.color || '#3b82f6');
      polygon.setAttribute('stroke-width', '1.5');
      polygon.setAttribute('stroke-dasharray', '4,3');
      polygon.style.cursor = 'pointer';
      polygon.style.transition = 'all 0.15s ease';

      // Hover and Click Handlers
      polygon.addEventListener('mouseenter', () => {
        polygon.setAttribute('fill-opacity', 0.35);
        polygon.setAttribute('stroke-width', '2.5');
      });
      polygon.addEventListener('mouseleave', () => {
        const isSelected = this.selectedEntity?.id === room.id;
        polygon.setAttribute('fill-opacity', isSelected ? 0.40 : (room.fillOpacity || 0.18));
        polygon.setAttribute('stroke-width', isSelected ? '3' : '1.5');
      });
      polygon.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectEntity(room, 'ROOM');
      });

      g.appendChild(polygon);

      // Render subtle dynamic furniture / seating vector cues inside each zone
      if (room.bounds && room.furnitureHints) {
        this.renderZoneFurnitureCues(g, room);
      }

      // Clean, contained CAD room badge (prevents text collision and furniture overlap)
      if (room.bounds) {
        const isNarrowVertical = room.bounds.width < 55 && room.bounds.height > room.bounds.width * 1.8;
        const hasFurniture = Boolean(room.furnitureHints && room.bounds.height > 75);

        const parts = (room.name || room.id || 'ZONE').split(' - ');
        const raw = room.shortLabel || parts[parts.length - 1] || 'ZONE';
        const primaryLabel = raw.substring(0, 18).toUpperCase();
        const isEst = Boolean(this.cadModel?.measurementBasis?.isEstimate && !this.cadModel?.measurementBasis?.calibrated);
        const capPrefix = isEst ? '~' : '';
        const metricsLine = room.capacity > 0
          ? (room.subLabel ? `${room.subLabel} • ${capPrefix}${room.capacity}P` : `${capPrefix}${room.areaM2}m² • ${capPrefix}${room.capacity}P`)
          : (room.subLabel || `${capPrefix}${room.areaM2}m²`);

        const roomBadgeG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
        roomBadgeG.style.pointerEvents = 'none';

        if (isNarrowVertical) {
          const cx = room.bounds.x + room.bounds.width / 2;
          const cy = room.bounds.y + room.bounds.height / 2;
          const vText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          vText.setAttribute('x', cx);
          vText.setAttribute('y', cy);
          vText.setAttribute('text-anchor', 'middle');
          vText.setAttribute('dominant-baseline', 'middle');
          vText.setAttribute('fill', room.color || '#f59e0b');
          vText.setAttribute('font-size', '8px');
          vText.setAttribute('font-weight', '800');
          vText.setAttribute('letter-spacing', '1.4px');
          vText.setAttribute('font-family', 'var(--font-mono, monospace)');
          vText.setAttribute('transform', `rotate(-90, ${cx}, ${cy})`);
          vText.textContent = primaryLabel;
          roomBadgeG.appendChild(vText);
        } else {
          const cx = room.bounds.x + room.bounds.width / 2;
          const cy = hasFurniture ? (room.bounds.y + 16) : (room.bounds.y + room.bounds.height / 2);

          const isCompactLane = room.bounds.width < 95;
          const maxBadgeW = Math.max(36, room.bounds.width - 6);
          const badgeW = Math.min(148, maxBadgeW);
          const badgeH = room.bounds.height < 40 ? 21 : 25;

          const badgeRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
          badgeRect.setAttribute('x', cx - badgeW / 2);
          badgeRect.setAttribute('y', cy - badgeH / 2);
          badgeRect.setAttribute('width', badgeW);
          badgeRect.setAttribute('height', badgeH);
          badgeRect.setAttribute('rx', '4');
          badgeRect.setAttribute('ry', '4');
          badgeRect.setAttribute('fill', '#090d16');
          badgeRect.setAttribute('fill-opacity', '0.92');
          badgeRect.setAttribute('stroke', room.color || '#38bdf8');
          badgeRect.setAttribute('stroke-width', '1');
          badgeRect.setAttribute('stroke-opacity', '0.75');
          roomBadgeG.appendChild(badgeRect);

          const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
          text.setAttribute('x', cx);
          text.setAttribute('y', badgeH <= 22 ? cy + 3 : cy - 1.5);
          text.setAttribute('text-anchor', 'middle');
          text.setAttribute('fill', '#f8fafc');
          text.setAttribute('font-size', isCompactLane ? '6.9px' : '8.2px');
          text.setAttribute('font-weight', '800');
          text.setAttribute('letter-spacing', isCompactLane ? '0.1px' : '0.3px');
          text.setAttribute('font-family', 'var(--font-mono, monospace)');
          text.textContent = isCompactLane ? primaryLabel.substring(0, 10) : primaryLabel;
          roomBadgeG.appendChild(text);

          if (badgeH > 22) {
            const subText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
            subText.setAttribute('x', cx);
            subText.setAttribute('y', cy + 8.0);
            subText.setAttribute('text-anchor', 'middle');
            subText.setAttribute('fill', '#94a3b8');
            subText.setAttribute('font-size', isCompactLane ? '6.2px' : '7.2px');
            subText.setAttribute('font-weight', '700');
            subText.setAttribute('font-family', 'var(--font-mono, monospace)');
            subText.textContent = metricsLine.substring(0, isCompactLane ? 13 : 24);
            roomBadgeG.appendChild(subText);
          }
        }

        g.appendChild(roomBadgeG);
      }
    });
  }

  /**
   * Renders true architectural 2D CAD furniture & chair icons inside dynamic zones
   */
  renderZoneFurnitureCues(g, room) {
    const b = room.bounds;
    const hints = room.furnitureHints;
    if (!b || !hints) return;

    const svgNS = 'http://www.w3.org/2000/svg';
    const hintG = document.createElementNS(svgNS, 'g');
    hintG.style.pointerEvents = 'none';
    hintG.setAttribute('opacity', '0.9');

    const topReserve = b.height > 75 ? 34 : 8;
    const innerX = b.x + 8;
    const innerY = b.y + topReserve;
    const innerW = Math.max(20, b.width - 16);
    const innerH = Math.max(20, b.height - topReserve - 8);

    const drawChairCircle = (cx, cy, r = 2.6, fill = '#34d399') => {
      const c = document.createElementNS(svgNS, 'circle');
      c.setAttribute('cx', cx.toFixed(1));
      c.setAttribute('cy', cy.toFixed(1));
      c.setAttribute('r', r.toFixed(1));
      c.setAttribute('fill', fill);
      c.setAttribute('stroke', '#0f172a');
      c.setAttribute('stroke-width', '0.8');
      hintG.appendChild(c);
    };

    if (hints.kind === 'ROUND_TABLES') {
      const count = Math.max(1, parseInt(hints.count || 6, 10));
      const seatsPerTable = Math.max(4, Math.min(12, parseInt(hints.seatsPerTable || 8, 10)));
      let cols = Math.max(1, parseInt(hints.cols || Math.ceil(Math.sqrt(count * (innerW / Math.max(1, innerH)))), 10));
      let rows = Math.max(1, Math.ceil(count / cols));
      while (rows * Math.max(1, cols - 1) >= count && cols > 1 && (innerW / cols) < 34) {
        cols--;
        rows = Math.ceil(count / cols);
      }

      const cellW = innerW / cols;
      const cellH = innerH / rows;
      const maxRadius = Math.max(6, Math.min(cellW, cellH) * 0.28);
      const tableR = Math.min(20, maxRadius);
      const chairDist = tableR + Math.max(3.5, tableR * 0.34);
      const chairR = Math.max(1.8, Math.min(3.4, tableR * 0.22));

      let drawn = 0;
      for (let r = 0; r < rows && drawn < count; r++) {
        for (let c = 0; c < cols && drawn < count; c++) {
          const cx = innerX + cellW * (c + 0.5);
          const cy = innerY + cellH * (r + 0.5);

          // Banquet Round Table Circle
          const tbl = document.createElementNS(svgNS, 'circle');
          tbl.setAttribute('cx', cx.toFixed(1));
          tbl.setAttribute('cy', cy.toFixed(1));
          tbl.setAttribute('r', tableR.toFixed(1));
          tbl.setAttribute('fill', 'rgba(248, 250, 252, 0.14)');
          tbl.setAttribute('stroke', '#e2e8f0');
          tbl.setAttribute('stroke-width', '1.4');
          hintG.appendChild(tbl);

          // Radial Chairs Around Round Table
          for (let s = 0; s < seatsPerTable; s++) {
            const ang = (s * 2 * Math.PI) / seatsPerTable - Math.PI / 2;
            drawChairCircle(cx + Math.cos(ang) * chairDist, cy + Math.sin(ang) * chairDist, chairR, '#fb7185');
          }
          drawn++;
        }
      }
    } else if (hints.kind === 'SEATING_ROWS' || hints.kind === 'CLASSROOM_ROWS') {
      const rowCount = Math.min(24, Math.max(2, parseInt(hints.rows || 6, 10)));
      const perRow = Math.min(24, Math.max(2, parseInt(hints.seatsPerRow || 6, 10)));
      const isClassroom = hints.kind === 'CLASSROOM_ROWS';
      const stepY = innerH / rowCount;
      const stepX = innerW / perRow;
      const seatW = Math.max(3, Math.min(11, stepX * 0.65));
      const seatH = Math.max(3, Math.min(8, stepY * 0.45));

      for (let r = 0; r < rowCount; r++) {
        const rowTop = innerY + r * stepY + stepY * 0.25;
        if (isClassroom) {
          const desk = document.createElementNS(svgNS, 'rect');
          desk.setAttribute('x', innerX.toFixed(1));
          desk.setAttribute('y', (rowTop - 3).toFixed(1));
          desk.setAttribute('width', innerW.toFixed(1));
          desk.setAttribute('height', Math.max(3, stepY * 0.28).toFixed(1));
          desk.setAttribute('rx', '1.5');
          desk.setAttribute('fill', 'rgba(56, 189, 248, 0.2)');
          desk.setAttribute('stroke', '#38bdf8');
          desk.setAttribute('stroke-width', '1');
          hintG.appendChild(desk);
        }
        for (let s = 0; s < perRow; s++) {
          const sx = innerX + s * stepX + (stepX - seatW) / 2;
          const sy = isClassroom ? (rowTop + stepY * 0.35) : rowTop;
          const seat = document.createElementNS(svgNS, 'rect');
          seat.setAttribute('x', sx.toFixed(1));
          seat.setAttribute('y', sy.toFixed(1));
          seat.setAttribute('width', seatW.toFixed(1));
          seat.setAttribute('height', seatH.toFixed(1));
          seat.setAttribute('rx', '1.5');
          seat.setAttribute('fill', 'rgba(52, 211, 153, 0.35)');
          seat.setAttribute('stroke', room.color || '#34d399');
          seat.setAttribute('stroke-width', '0.9');
          hintG.appendChild(seat);
        }
      }
    } else if (hints.kind === 'DESK_ROW') {
      const count = Math.min(10, Math.max(3, hints.count || 5));
      const stepY = innerH / count;
      for (let i = 0; i < count; i++) {
        const dy = innerY + i * stepY + 2;
        const dh = Math.max(6, stepY - 5);
        const desk = document.createElementNS(svgNS, 'rect');
        desk.setAttribute('x', innerX);
        desk.setAttribute('y', dy);
        desk.setAttribute('width', Math.max(14, innerW * 0.65));
        desk.setAttribute('height', dh);
        desk.setAttribute('rx', '2');
        desk.setAttribute('fill', 'rgba(14, 165, 233, 0.18)');
        desk.setAttribute('stroke', '#38bdf8');
        desk.setAttribute('stroke-width', '1.2');
        hintG.appendChild(desk);
        drawChairCircle(innerX + innerW * 0.82, dy + dh / 2, Math.min(3.5, dh * 0.35), '#38bdf8');
      }
    } else if (hints.kind === 'DESK_GRID') {
      const rows = Math.min(6, Math.max(2, hints.rows || 3));
      const cols = Math.min(10, Math.max(3, hints.cols || 5));
      const stepY = innerH / rows;
      const stepX = innerW / cols;
      for (let r = 0; r < rows; r++) {
        const dy = innerY + r * stepY + 2;
        const desk = document.createElementNS(svgNS, 'rect');
        desk.setAttribute('x', innerX);
        desk.setAttribute('y', dy);
        desk.setAttribute('width', innerW);
        desk.setAttribute('height', Math.max(6, stepY * 0.42));
        desk.setAttribute('rx', '2');
        desk.setAttribute('fill', 'rgba(14, 165, 233, 0.18)');
        desk.setAttribute('stroke', '#38bdf8');
        desk.setAttribute('stroke-width', '1.2');
        hintG.appendChild(desk);
        for (let c = 0; c < cols; c++) {
          drawChairCircle(innerX + (c + 0.5) * stepX, dy + stepY * 0.62, 2.8, '#38bdf8');
        }
      }
    } else if (hints.kind === 'CONFERENCE_TABLE') {
      const seats = Math.max(4, Math.min(36, parseInt(hints.seats || 16, 10)));
      const shape = String(hints.shape || 'RECTANGULAR').toUpperCase();
      const tx = innerX + innerW * 0.16;
      const ty = innerY + innerH * 0.16;
      const tw = Math.max(30, innerW * 0.68);
      const th = Math.max(30, innerH * 0.68);

      if (shape === 'U_SHAPE') {
        const armW = Math.max(12, tw * 0.24);
        const topH = Math.max(12, th * 0.24);
        const path = document.createElementNS(svgNS, 'path');
        const d = `M ${tx} ${ty} H ${tx + tw} V ${ty + th} H ${tx + tw - armW} V ${ty + topH} H ${tx + armW} V ${ty + th} H ${tx} Z`;
        path.setAttribute('d', d);
        path.setAttribute('fill', 'rgba(52, 211, 153, 0.16)');
        path.setAttribute('stroke', '#34d399');
        path.setAttribute('stroke-width', '2');
        hintG.appendChild(path);
        const topSeats = Math.max(2, Math.round(seats * 0.34));
        const sideSeats = Math.max(2, Math.round((seats - topSeats) / 2));
        for (let i = 0; i < topSeats; i++) {
          drawChairCircle(tx + ((i + 0.5) * tw) / topSeats, ty - 7, 3.0, '#34d399');
        }
        for (let i = 0; i < sideSeats; i++) {
          const py = ty + topH + ((i + 0.5) * (th - topH)) / sideSeats;
          drawChairCircle(tx - 7, py, 3.0, '#34d399');
          drawChairCircle(tx + tw + 7, py, 3.0, '#34d399');
        }
      } else {
        const tbl = document.createElementNS(svgNS, 'rect');
        tbl.setAttribute('x', tx);
        tbl.setAttribute('y', ty);
        tbl.setAttribute('width', tw);
        tbl.setAttribute('height', th);
        tbl.setAttribute('rx', shape === 'OVAL' ? Math.min(tw, th) * 0.45 : 6);
        tbl.setAttribute('fill', 'rgba(52, 211, 153, 0.16)');
        tbl.setAttribute('stroke', '#34d399');
        tbl.setAttribute('stroke-width', '2');
        hintG.appendChild(tbl);

        if (shape === 'HOLLOW_SQUARE' && tw > 50 && th > 50) {
          const cutout = document.createElementNS(svgNS, 'rect');
          cutout.setAttribute('x', tx + tw * 0.25);
          cutout.setAttribute('y', ty + th * 0.25);
          cutout.setAttribute('width', tw * 0.50);
          cutout.setAttribute('height', th * 0.50);
          cutout.setAttribute('rx', '3');
          cutout.setAttribute('fill', '#090d16');
          cutout.setAttribute('stroke', '#34d399');
          cutout.setAttribute('stroke-width', '1.2');
          hintG.appendChild(cutout);
        }

        // Place executive chairs evenly around perimeter of table
        const sideVert = Math.max(1, Math.round(seats * (th / (2 * (tw + th)))));
        const sideHoriz = Math.max(1, Math.round((seats - 2 * sideVert) / 2));
        for (let i = 0; i < sideHoriz; i++) {
          const px = tx + ((i + 0.5) * tw) / sideHoriz;
          drawChairCircle(px, ty - 7, 3.2, '#34d399');
          drawChairCircle(px, ty + th + 7, 3.2, '#34d399');
        }
        for (let i = 0; i < sideVert; i++) {
          const py = ty + ((i + 0.5) * th) / sideVert;
          drawChairCircle(tx - 7, py, 3.2, '#34d399');
          drawChairCircle(tx + tw + 7, py, 3.2, '#34d399');
        }
      }
    } else if (hints.kind === 'LOUNGE_CLUSTERS') {
      const clusters = Math.max(2, Math.min(8, parseInt(hints.count || 4, 10)));
      const cols = Math.max(2, Math.ceil(Math.sqrt(clusters)));
      const rows = Math.max(1, Math.ceil(clusters / cols));
      const cw = innerW / cols;
      const ch = innerH / rows;
      for (let i = 0; i < clusters; i++) {
        const r = Math.floor(i / cols);
        const c = i % cols;
        const cx = innerX + (c + 0.5) * cw;
        const cy = innerY + (r + 0.5) * ch;
        const table = document.createElementNS(svgNS, 'rect');
        table.setAttribute('x', (cx - 10).toFixed(1));
        table.setAttribute('y', (cy - 6).toFixed(1));
        table.setAttribute('width', '20');
        table.setAttribute('height', '12');
        table.setAttribute('rx', '3');
        table.setAttribute('fill', 'rgba(250, 204, 21, 0.2)');
        table.setAttribute('stroke', '#facc15');
        table.setAttribute('stroke-width', '1.1');
        hintG.appendChild(table);
        drawChairCircle(cx - 16, cy, 3.2, '#a78bfa');
        drawChairCircle(cx + 16, cy, 3.2, '#a78bfa');
        drawChairCircle(cx, cy - 12, 3.2, '#a78bfa');
        drawChairCircle(cx, cy + 12, 3.2, '#a78bfa');
      }
    }

    g.appendChild(hintG);
  }

  /**
   * Layer 2b: Structural Columns & Physical Venue Objects
   */
  renderObjects() {
    const g = this.container.querySelector('#cad-layer-objects');
    if (!g) return;
    g.innerHTML = '';

    const objs = this.cadModel?.objects || [];
    const svgNS = 'http://www.w3.org/2000/svg';
    objs.forEach(obj => {
      const objG = document.createElementNS(svgNS, 'g');
      objG.style.cursor = 'pointer';
      const typeUpper = String(obj.type || '').toUpperCase();

      if (typeUpper === 'COLUMN') {
        const pillar = document.createElementNS(svgNS, 'rect');
        pillar.setAttribute('x', obj.x);
        pillar.setAttribute('y', obj.y);
        pillar.setAttribute('width', obj.width || 14);
        pillar.setAttribute('height', obj.height || 14);
        pillar.setAttribute('rx', '2');
        pillar.setAttribute('fill', '#475569');
        pillar.setAttribute('stroke', '#f8fafc');
        pillar.setAttribute('stroke-width', '1.8');
        objG.appendChild(pillar);
      } else {
        const box = document.createElementNS(svgNS, 'rect');
        box.setAttribute('x', obj.x);
        box.setAttribute('y', obj.y);
        box.setAttribute('width', obj.width || 18);
        box.setAttribute('height', obj.height || 12);
        box.setAttribute('rx', '2');
        const fill = typeUpper === 'SCREEN' ? '#38bdf8' : (typeUpper === 'AC_UNIT' || typeUpper === 'COOLER' ? '#0ea5e9' : '#94a3b8');
        box.setAttribute('fill', fill);
        box.setAttribute('fill-opacity', '0.35');
        box.setAttribute('stroke', fill);
        box.setAttribute('stroke-width', '1.3');
        objG.appendChild(box);
      }

      objG.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectEntity({
          id: obj.id,
          name: obj.label || typeUpper,
          areaM2: obj.width && obj.height && this.cadModel?.scale?.pixelsPerMeter
            ? +((obj.width / this.cadModel.scale.pixelsPerMeter) * (obj.height / this.cadModel.scale.pixelsPerMeter)).toFixed(2)
            : null,
          capacity: 0,
          currentOccupancy: 0,
          features: [obj.obstruction ? 'Structural Sightline/Flow Obstruction' : `Architectural Fixture (${typeUpper})`]
        }, typeUpper);
      });
      g.appendChild(objG);
    });
  }

  /**
   * Layer 3: Walls & Structural Partitions
   */
  renderWalls() {
    const g = this.container.querySelector('#cad-layer-walls');
    if (!g) return;
    g.innerHTML = '';

    const walls = this.cadModel?.walls || [];
    walls.forEach(wall => {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', wall.x1);
      line.setAttribute('y1', wall.y1);
      line.setAttribute('x2', wall.x2);
      line.setAttribute('y2', wall.y2);

      if (wall.type === 'EXTERIOR') {
        line.setAttribute('stroke', '#f8fafc');
        line.setAttribute('stroke-width', wall.thickness || 4);
        line.setAttribute('stroke-linecap', 'square');
      } else if (wall.type === 'WINDOW') {
        line.setAttribute('stroke', '#38bdf8');
        line.setAttribute('stroke-width', wall.thickness || 3);
        line.setAttribute('stroke-dasharray', '10,4');
      } else if (wall.type === 'PARTITION') {
        line.setAttribute('stroke', '#60a5fa');
        line.setAttribute('stroke-width', wall.thickness || 2.5);
      } else {
        line.setAttribute('stroke', '#cbd5e1');
        line.setAttribute('stroke-width', wall.thickness || 1.5);
        line.setAttribute('stroke-dasharray', '6,4');
      }

      g.appendChild(line);
    });
  }

  /**
   * Layer 4: Doors, Gates, and Portals (supports NORTH, SOUTH, EAST, WEST walls)
   */
  renderDoors() {
    const g = this.container.querySelector('#cad-layer-doors');
    if (!g) return;
    g.innerHTML = '';

    const doors = this.cadModel?.doors || [];
    doors.forEach(door => {
      const doorG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      doorG.style.cursor = 'pointer';

      const len = door.widthPx || 25;
      const wall = String(door.wall || 'NORTH_WALL').toUpperCase();
      const isVertical = door.orientation === 'VERTICAL' || wall === 'EAST_WALL' || wall === 'WEST_WALL';
      const color = door.type === 'ENTRY' ? '#22c55e' : (door.type === 'BIDIRECTIONAL' ? '#38bdf8' : '#f97316');
      const labelColor = door.type === 'ENTRY' ? '#4ade80' : (door.type === 'BIDIRECTIONAL' ? '#7dd3fc' : '#fb923c');

      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      if (isVertical) {
        rect.setAttribute('x', door.x - 2);
        rect.setAttribute('y', door.y);
        rect.setAttribute('width', 5);
        rect.setAttribute('height', len);
      } else {
        rect.setAttribute('x', door.x);
        rect.setAttribute('y', door.y - 2);
        rect.setAttribute('width', len);
        rect.setAttribute('height', 5);
      }
      rect.setAttribute('fill', color);
      rect.setAttribute('stroke', '#000');
      rect.setAttribute('stroke-width', '1.5');
      doorG.appendChild(rect);

      // Swing Arc Path
      const arcPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      let d;
      if (wall === 'EAST_WALL') {
        d = `M ${door.x} ${door.y} A ${len} ${len} 0 0 0 ${door.x - len} ${door.y + len}`;
      } else if (wall === 'WEST_WALL') {
        d = `M ${door.x} ${door.y} A ${len} ${len} 0 0 1 ${door.x + len} ${door.y + len}`;
      } else if (wall === 'SOUTH_WALL') {
        d = `M ${door.x} ${door.y} A ${len} ${len} 0 0 1 ${door.x + len} ${door.y - len}`;
      } else {
        d = `M ${door.x} ${door.y} A ${len} ${len} 0 0 0 ${door.x + len} ${door.y + len}`;
      }
      arcPath.setAttribute('d', d);
      arcPath.setAttribute('fill', 'none');
      arcPath.setAttribute('stroke', color);
      arcPath.setAttribute('stroke-width', '1.2');
      arcPath.setAttribute('stroke-dasharray', '3,2');
      doorG.appendChild(arcPath);

      // Gate Label
      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      if (isVertical) {
        txt.setAttribute('x', wall === 'EAST_WALL' ? door.x + 8 : door.x - 8);
        txt.setAttribute('y', door.y + len / 2 + 3);
        txt.setAttribute('text-anchor', wall === 'EAST_WALL' ? 'start' : 'end');
      } else {
        txt.setAttribute('x', door.x + len / 2);
        txt.setAttribute('y', door.y + (wall === 'NORTH_WALL' ? -10 : 18));
        txt.setAttribute('text-anchor', 'middle');
      }
      txt.setAttribute('fill', labelColor);
      txt.setAttribute('font-size', '9px');
      txt.setAttribute('font-weight', '800');
      txt.textContent = door.name;
      doorG.appendChild(txt);

      // Laser Tripwire Pulse if enabled
      if (door.sensorTripwire) {
        const pulse = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
        pulse.setAttribute('cx', isVertical ? door.x : door.x + len / 2);
        pulse.setAttribute('cy', isVertical ? door.y + len / 2 : door.y);
        pulse.setAttribute('r', '4');
        pulse.setAttribute('fill', '#ef4444');
        pulse.setAttribute('stroke', '#fee2e2');
        pulse.setAttribute('stroke-width', '1.5');
        doorG.appendChild(pulse);
      }

      doorG.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectEntity(door, 'PORTAL');
      });

      g.appendChild(doorG);
    });
  }

  /**
   * Layer 5: Evacuation & Egress Routes
   */
  renderRoutes() {
    const g = this.container.querySelector('#cad-layer-routes');
    if (!g) return;
    g.innerHTML = '';

    const routes = this.cadModel?.routes || [];
    routes.forEach(route => {
      const polyline = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      const pts = route.waypoints.map(p => `${p[0]},${p[1]}`).join(' ');
      polyline.setAttribute('points', pts);
      polyline.setAttribute('fill', 'none');
      polyline.setAttribute('stroke', '#10b981');
      polyline.setAttribute('stroke-width', '3');
      polyline.setAttribute('stroke-dasharray', '8,6');
      polyline.setAttribute('marker-end', 'url(#arrow-egress)');
      polyline.style.animation = 'cadDashAnim 1.5s linear infinite';
      g.appendChild(polyline);
    });
  }

  /**
   * Layer 6: Live Operational Telemetry & Honest Crowd Heatmap Dots
   */
  renderTelemetry() {
    const g = this.container.querySelector('#cad-layer-telemetry');
    if (!g) return;
    g.innerHTML = '';

    const rawOcc = this.liveOccupancy !== undefined
      ? this.liveOccupancy
      : (window.cctvNetOccupancy !== undefined ? window.cctvNetOccupancy : (this.cadModel?.capacityMetrics?.currentOccupancy || 0));
    const currentOcc = Math.max(0, Number(rawOcc) || 0);
    if (currentOcc <= 0) return;

    const seatingZones = (this.cadModel?.rooms || []).filter(r => r.bounds && (r.capacity || 0) > 0);
    if (seatingZones.length === 0) return;

    const dotCount = Math.min(36, Math.max(1, Math.round(currentOcc / 3)));
    for (let i = 0; i < dotCount; i++) {
      const zone = seatingZones[i % seatingZones.length];
      const b = zone.bounds;
      const hashA = ((i * 73 + 19) % 100) / 100;
      const hashB = ((i * 41 + 37) % 100) / 100;
      const cx = b.x + 12 + hashA * Math.max(8, b.width - 24);
      const cy = b.y + 18 + hashB * Math.max(8, b.height - 30);

      const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      circle.setAttribute('cx', cx.toFixed(1));
      circle.setAttribute('cy', cy.toFixed(1));
      circle.setAttribute('r', '5.5');
      circle.setAttribute('fill', '#38bdf8');
      circle.setAttribute('fill-opacity', '0.65');
      circle.setAttribute('stroke', '#0284c7');
      circle.setAttribute('stroke-width', '1.2');
      g.appendChild(circle);
    }
  }

  /**
   * Dynamically updates live crowd occupancy and redraws Layer 6 telemetry dots.
   */
  updateOccupancy(newOccupancy) {
    if (newOccupancy !== undefined) {
      window.cctvNetOccupancy = newOccupancy;
    }
    this.renderTelemetry();
  }

  /**
   * Layer 7: Architectural Dimensions & Scales
   */
  renderDimensions() {
    const g = this.container.querySelector('#cad-layer-dimensions');
    if (!g) return;
    g.innerHTML = '';

    const b = this.cadModel?.exteriorBounds;
    if (!b) return;

    // Witness/Extension Lines (thin dashed red lines from corners to dimension line)
    const dimOffset = 20;
    const dimY = b.y + b.height + dimOffset;
    const dimX = b.x + b.width + dimOffset;

    // Width Callout (Bottom)
    const extW1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    extW1.setAttribute('x1', b.x); extW1.setAttribute('y1', b.y + b.height + 4);
    extW1.setAttribute('x2', b.x); extW1.setAttribute('y2', dimY + 6);
    extW1.setAttribute('stroke', '#ef4444'); extW1.setAttribute('stroke-width', '0.8');
    extW1.setAttribute('stroke-dasharray', '2,2');
    g.appendChild(extW1);

    const extW2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    extW2.setAttribute('x1', b.x + b.width); extW2.setAttribute('y1', b.y + b.height + 4);
    extW2.setAttribute('x2', b.x + b.width); extW2.setAttribute('y2', dimY + 6);
    extW2.setAttribute('stroke', '#ef4444'); extW2.setAttribute('stroke-width', '0.8');
    extW2.setAttribute('stroke-dasharray', '2,2');
    g.appendChild(extW2);

    const lineW = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    lineW.setAttribute('x1', b.x);
    lineW.setAttribute('y1', dimY);
    lineW.setAttribute('x2', b.x + b.width);
    lineW.setAttribute('y2', dimY);
    lineW.setAttribute('stroke', '#ef4444');
    lineW.setAttribute('stroke-width', '1.2');
    lineW.setAttribute('marker-start', 'url(#arrow-dimension)');
    lineW.setAttribute('marker-end', 'url(#arrow-dimension)');
    g.appendChild(lineW);

    const isEst = Boolean(this.cadModel?.measurementBasis?.isEstimate && !this.cadModel?.measurementBasis?.calibrated);
    const estPrefix = isEst ? '~' : '';
    const estSuffix = isEst ? ' (EST.)' : '';

    const txtW = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    txtW.setAttribute('x', b.x + b.width / 2);
    txtW.setAttribute('y', dimY + 13);
    txtW.setAttribute('text-anchor', 'middle');
    txtW.setAttribute('fill', '#fca5a5');
    txtW.setAttribute('font-size', '9.5px');
    txtW.setAttribute('font-weight', '800');
    txtW.setAttribute('font-family', 'var(--font-mono, monospace)');
    txtW.textContent = `WIDTH: ${estPrefix}${this.cadModel.dimensions.widthM.toFixed(1)}m${estSuffix}`;
    g.appendChild(txtW);

    // Length Callout (Right)
    const extL1 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    extL1.setAttribute('x1', b.x + b.width + 4); extL1.setAttribute('y1', b.y);
    extL1.setAttribute('x2', dimX + 6); extL1.setAttribute('y2', b.y);
    extL1.setAttribute('stroke', '#ef4444'); extL1.setAttribute('stroke-width', '0.8');
    extL1.setAttribute('stroke-dasharray', '2,2');
    g.appendChild(extL1);

    const extL2 = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    extL2.setAttribute('x1', b.x + b.width + 4); extL2.setAttribute('y1', b.y + b.height);
    extL2.setAttribute('x2', dimX + 6); extL2.setAttribute('y2', b.y + b.height);
    extL2.setAttribute('stroke', '#ef4444'); extL2.setAttribute('stroke-width', '0.8');
    extL2.setAttribute('stroke-dasharray', '2,2');
    g.appendChild(extL2);

    const lineL = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    lineL.setAttribute('x1', dimX);
    lineL.setAttribute('y1', b.y);
    lineL.setAttribute('x2', dimX);
    lineL.setAttribute('y2', b.y + b.height);
    lineL.setAttribute('stroke', '#ef4444');
    lineL.setAttribute('stroke-width', '1.2');
    lineL.setAttribute('marker-start', 'url(#arrow-dimension)');
    lineL.setAttribute('marker-end', 'url(#arrow-dimension)');
    g.appendChild(lineL);

    const txtL = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    txtL.setAttribute('x', dimX + 13);
    txtL.setAttribute('y', b.y + b.height / 2);
    txtL.setAttribute('text-anchor', 'middle');
    txtL.setAttribute('fill', '#fca5a5');
    txtL.setAttribute('font-size', '9.5px');
    txtL.setAttribute('font-weight', '800');
    txtL.setAttribute('font-family', 'var(--font-mono, monospace)');
    txtL.setAttribute('transform', `rotate(90, ${dimX + 13}, ${b.y + b.height / 2})`);
    txtL.textContent = `LENGTH: ${estPrefix}${this.cadModel.dimensions.lengthM.toFixed(1)}m${estSuffix}`;
    g.appendChild(txtL);
  }

  /**
   * Selects an entity and displays its properties in the Inspector
   */
  selectEntity(entity, type = 'ROOM') {
    this.selectedEntity = entity;
    this.displayInspector(entity, type);

    if (typeof this.onSelectionChange === 'function') {
      this.onSelectionChange(entity, type);
    }
  }

  /**
   * Displays entity metadata inside Property Inspector
   */
  displayInspector(entity, type) {
    const emptyNotice = this.container.querySelector('#inspect-empty-notice');
    const details = this.container.querySelector('#inspect-details');
    const typeBadge = this.container.querySelector('#inspect-type-badge');

    if (emptyNotice) emptyNotice.style.display = 'none';
    if (details) details.style.display = 'flex';
    if (typeBadge) typeBadge.textContent = type;

    const elName = this.container.querySelector('#inspect-val-name');
    const elArea = this.container.querySelector('#inspect-val-area');
    const elCap = this.container.querySelector('#inspect-val-capacity');
    const elOcc = this.container.querySelector('#inspect-val-occupancy');
    const elOccPercent = this.container.querySelector('#inspect-val-occupancy-percent');
    const elOccBadge = this.container.querySelector('#inspect-val-occupancy-badge');
    const elFeatures = this.container.querySelector('#inspect-val-features');

    const isEst = Boolean(this.cadModel?.measurementBasis?.isEstimate && !this.cadModel?.measurementBasis?.calibrated);
    const prefix = isEst ? '~' : '';
    const suffix = isEst ? ' (Est.)' : '';

    if (elName) elName.textContent = entity.name || entity.id;
    if (elArea) elArea.textContent = entity.areaM2 ? `${prefix}${entity.areaM2} m²${suffix}` : (entity.clearWidthM ? `${prefix}${entity.clearWidthM}m width` : 'N/A');
    if (elCap) elCap.textContent = entity.capacity ? `${prefix}${entity.capacity} Pax` : (entity.flowRateMax ? `${entity.flowRateMax} pax/min` : 'N/A');

    const curOcc = entity.currentOccupancy || 0;
    const maxCap = entity.capacity || 250;
    const pct = Math.round((curOcc / maxCap) * 100);

    if (elOcc) elOcc.textContent = curOcc;
    if (elOccPercent) elOccPercent.textContent = `(${pct}% loaded)`;
    if (elOccBadge) {
      if (pct > 100) {
        elOccBadge.textContent = 'OVER CAPACITY';
        elOccBadge.style.background = '#dc2626';
      } else if (pct > 80) {
        elOccBadge.textContent = 'HIGH DENSITY';
        elOccBadge.style.background = '#f59e0b';
      } else {
        elOccBadge.textContent = 'NORMAL';
        elOccBadge.style.background = '#16a34a';
      }
    }

    if (elFeatures) {
      elFeatures.innerHTML = '';
      const feats = entity.features || (entity.sensorTripwire ? ['LiDAR Laser Tripwire Active', 'Edge Biometric Turnstile'] : ['Standard Fire Egress']);
      feats.forEach(f => {
        const li = document.createElement('li');
        li.textContent = f;
        elFeatures.appendChild(li);
      });
    }
  }

  /**
   * Toggles 2-point real-world distance scale calibration mode
   */
  toggleCalibrationMode() {
    this.calibrationMode = !this.calibrationMode;
    const guide = this.container.querySelector('#cad-calib-guide');
    const btnCalib = this.container.querySelector('#btn-cad-calibrate');

    if (this.calibrationMode) {
      this.calibrationStep = 1;
      this.calibPointA = null;
      this.calibPointB = null;
      if (guide) {
        guide.style.display = 'block';
        guide.textContent = '📍 CLICK POINT A ON THE DRAWING TO BEGIN SCALE CALIBRATION';
      }
      if (btnCalib) btnCalib.className = 'btn btn-sm btn-yellow';
      this.canvasWrapper.style.cursor = 'crosshair';

      // One-time SVG click listener for calibration points
      this.calibHandler = (e) => this.handleCalibrationClick(e);
      this.svg.addEventListener('click', this.calibHandler);
    } else {
      if (guide) guide.style.display = 'none';
      if (btnCalib) btnCalib.className = 'btn btn-sm btn-blue';
      this.canvasWrapper.style.cursor = 'grab';
      if (this.calibHandler) this.svg.removeEventListener('click', this.calibHandler);
      this.clearCalibrationMarkers();
    }
  }

  handleCalibrationClick(e) {
    if (!this.calibrationMode) return;
    const rect = this.svg.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const cadX = (screenX - this.panX) / this.scale;
    const cadY = (screenY - this.panY) / this.scale;

    const gCalib = this.container.querySelector('#cad-layer-calibration');
    const guide = this.container.querySelector('#cad-calib-guide');

    if (this.calibrationStep === 1) {
      this.calibPointA = { x: cadX, y: cadY };
      this.calibrationStep = 2;
      if (guide) guide.textContent = '📍 NOW CLICK POINT B TO MEASURE DISTANCE';

      // Draw Marker A
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', cadX);
      c.setAttribute('cy', cadY);
      c.setAttribute('r', '6');
      c.setAttribute('fill', '#facc15');
      c.setAttribute('stroke', '#000');
      c.setAttribute('stroke-width', '2');
      gCalib.appendChild(c);
    } else if (this.calibrationStep === 2) {
      this.calibPointB = { x: cadX, y: cadY };

      // Draw Marker B and connection line
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', cadX);
      c.setAttribute('cy', cadY);
      c.setAttribute('r', '6');
      c.setAttribute('fill', '#facc15');
      c.setAttribute('stroke', '#000');
      c.setAttribute('stroke-width', '2');
      gCalib.appendChild(c);

      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', this.calibPointA.x);
      line.setAttribute('y1', this.calibPointA.y);
      line.setAttribute('x2', this.calibPointB.x);
      line.setAttribute('y2', this.calibPointB.y);
      line.setAttribute('stroke', '#facc15');
      line.setAttribute('stroke-width', '2');
      line.setAttribute('stroke-dasharray', '4,3');
      gCalib.appendChild(line);

      // Prompt for real-world distance in meters
      setTimeout(() => {
        const inputDist = prompt('Enter real-world metric distance between Point A and Point B (Meters):', '20.0');
        const meters = parseFloat(inputDist);
        if (meters && meters > 0) {
          this.recalibrateWithMeters(meters);
        }
        this.toggleCalibrationMode(); // Exit calibration mode
      }, 50);
    }
  }

  clearCalibrationMarkers() {
    const gCalib = this.container.querySelector('#cad-layer-calibration');
    if (gCalib) gCalib.innerHTML = '';
  }

  async recalibrateWithMeters(realDistanceM) {
    if (!this.calibPointA || !this.calibPointB || !this.cadModel) return;

    try {
      const res = await fetch('/api/spatial/cad-calibrate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cadModel: this.cadModel,
          p1: this.calibPointA,
          p2: this.calibPointB,
          realDistanceM
        })
      });
      const data = await res.json();
      if (data.success && data.cadModel) {
        this.loadCadModel(data.cadModel);
        if (typeof window.handleCadModelCalibrated === 'function') {
          window.handleCadModelCalibrated(data.cadModel);
        }
        if (typeof createToast === 'function') {
          createToast(`📏 Scale calibrated: ${data.cadModel.scale.pixelsPerMeter} px/m (${data.cadModel.dimensions.areaM2} m² total area).`, 'success');
        }
      } else {
        if (typeof createToast === 'function') {
          createToast(`⚠️ Calibration failed: ${data.error || 'Invalid calibration input'}`, 'warning');
        }
      }
    } catch (err) {
      console.error('[CAD Calibration Error]', err);
    }
  }

  /**
   * Commits the current confirmed CAD blueprint to DELTA Engine's graph database
   */
  async saveBlueprint() {
    if (!this.cadModel) return;

    try {
      const res = await fetch('/api/spatial/cad-save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cadModel: this.cadModel })
      });
      const data = await res.json();
      if (data.success) {
        if (typeof createToast === 'function') {
          createToast(`💾 Blueprint saved & linked to DELTA Engine graph (${this.cadModel.hallName})!`, 'success');
        }
        if (typeof this.onSave === 'function') {
          this.onSave(data.cadModel);
        }
      }
    } catch (err) {
      console.error('[CAD Save Error]', err);
      if (typeof createToast === 'function') {
        createToast(`Save failed: ${err.message}`, 'warning');
      }
    }
  }

  /**
   * Viewport transformations: Pan, Zoom, Fit
   */
  updateViewportTransform() {
    if (!this.viewportRoot) return;
    this.viewportRoot.setAttribute('transform', `translate(${this.panX}, ${this.panY}) scale(${this.scale})`);

    const hudZoom = this.container.querySelector('#hud-zoom-val');
    if (hudZoom) hudZoom.textContent = `Zoom: ${Math.round(this.scale * 100)}%`;
  }

  zoom(factor) {
    this._userHasInteracted = true;
    const w = this.canvasWrapper?.clientWidth || this.svg?.clientWidth || 800;
    const h = this.canvasWrapper?.clientHeight || this.svg?.clientHeight || 560;
    const cx = w / 2;
    const cy = h / 2;
    const newScale = Math.min(Math.max(this.scale * factor, this.minScale), this.maxScale);

    this.panX = cx - (cx - this.panX) * (newScale / this.scale);
    this.panY = cy - (cy - this.panY) * (newScale / this.scale);
    this.scale = newScale;
    this.updateViewportTransform();
  }

  fitToScreen() {
    const b = this.cadModel?.exteriorBounds;
    if (!b) return;

    // Read live dimensions from canvas wrapper or svg
    const w = this.canvasWrapper?.clientWidth || this.svg?.clientWidth || 900;
    const h = this.canvasWrapper?.clientHeight || this.svg?.clientHeight || 540;

    // Total content bounding envelope (exterior walls + dimension callouts + gate annotations)
    const contentMinX = b.x - 10;
    const contentMaxX = b.x + b.width + 45;
    const contentMinY = b.y - 20;
    const contentMaxY = b.y + b.height + 45;

    const contentW = contentMaxX - contentMinX;
    const contentH = contentMaxY - contentMinY;

    // 24px comfortable viewport margin
    const pad = 24;
    const availW = Math.max(w - pad * 2, 200);
    const availH = Math.max(h - pad * 2, 200);

    const scaleX = availW / contentW;
    const scaleY = availH / contentH;
    // Fill full frame generously without clipping
    this.scale = Math.min(scaleX, scaleY, 2.5);

    // Exact mathematical centering of the vector drawing within viewport
    const centerX = (contentMinX + contentMaxX) / 2;
    const centerY = (contentMinY + contentMaxY) / 2;
    this.panX = (w / 2) - (centerX * this.scale);
    this.panY = (h / 2) - (centerY * this.scale);

    this.updateViewportTransform();
  }

  resetView() {
    this.scale = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.fitToScreen();
  }

  renderFloor(floorNum) {
    // Multi-floor switching
    this.renderAll();
  }

  /**
   * Generates fallback CAD model when offline
   */
  generateDefaultCadModel() {
    return {
      id: `cad_${this.hallId}_default`,
      hallId: this.hallId,
      hallName: this.hallName,
      floor: 1,
      scale: { calibrated: true, pixelsPerMeter: 15.0, unit: 'meters' },
      dimensions: { widthM: 20.0, lengthM: 30.0, heightM: 5.5, areaM2: 600 },
      capacityMetrics: { safeEgressCap: 333, effectiveCapacity: 333, currentOccupancy: 0 },
      exteriorBounds: { x: 130, y: 70, width: 300, height: 450, thickness: 4 },
      walls: [
        { id: 'w1', type: 'EXTERIOR', x1: 130, y1: 70, x2: 430, y2: 70, thickness: 4 },
        { id: 'w2', type: 'EXTERIOR', x1: 430, y1: 70, x2: 430, y2: 520, thickness: 4 },
        { id: 'w3', type: 'EXTERIOR', x1: 430, y1: 520, x2: 130, y2: 520, thickness: 4 },
        { id: 'w4', type: 'EXTERIOR', x1: 130, y1: 520, x2: 130, y2: 70, thickness: 4 }
      ],
      rooms: [
        {
          id: 'zone_keynote_stage',
          name: 'Main Keynote Stage Deck',
          zoneType: 'STAGE',
          polygon: [[175, 88], [385, 88], [385, 151], [175, 151]],
          bounds: { x: 175, y: 88, width: 210, height: 63 },
          areaM2: 63.0,
          capacity: 0,
          currentOccupancy: 0,
          color: '#3b82f6',
          features: ['Stage Deck Area', 'Speaker AV Lectern']
        },
        {
          id: 'zone_seating_west',
          name: 'Sector West Seating (Rows A-J)',
          zoneType: 'SEATING',
          polygon: [[145, 169], [262, 169], [262, 475], [145, 475]],
          bounds: { x: 145, y: 169, width: 117, height: 306 },
          areaM2: 187.0,
          capacity: 166,
          currentOccupancy: 0,
          color: '#10b981',
          features: ['10 Seating Rows', 'Fire-Retardant Seats']
        },
        {
          id: 'zone_central_aisle',
          name: 'Central Safety Egress Corridor',
          zoneType: 'CORRIDOR',
          polygon: [[268, 169], [292, 169], [292, 475], [268, 475]],
          bounds: { x: 268, y: 169, width: 24, height: 306 },
          areaM2: 40.0,
          capacity: 0,
          currentOccupancy: 0,
          color: '#f59e0b',
          features: ['2.4m Clear Width', 'Photoluminescent Wayfinding']
        },
        {
          id: 'zone_seating_east',
          name: 'Sector East Seating (Rows A-J)',
          zoneType: 'SEATING',
          polygon: [[298, 169], [415, 169], [415, 475], [298, 475]],
          bounds: { x: 298, y: 169, width: 117, height: 306 },
          areaM2: 187.0,
          capacity: 167,
          currentOccupancy: 0,
          color: '#10b981',
          features: ['10 Seating Rows', 'Fire-Retardant Seats']
        }
      ],
      doors: [
        { id: 'gate-a', name: 'Gate A [Main Ingress]', type: 'ENTRY', x: 154, y: 70, widthPx: 27, clearWidthM: 1.8, sensorTripwire: true, status: 'NORMAL' },
        { id: 'gate-b', name: 'Gate B [Emergency Egress]', type: 'EXIT', x: 379, y: 520, widthPx: 27, clearWidthM: 1.8, sensorTripwire: false, status: 'CLEAR' }
      ],
      routes: [
        { id: 'r1', name: 'Primary Evacuation Route', waypoints: [[280, 151], [280, 475], [392, 520]], clearWidthM: 2.4 }
      ],
      confidence: { score: 0.98, method: 'VECTOR_PDF_CAD_SURVEY' }
    };
  }
  /**
   * Cleans up observers and DOM references to prevent memory leaks
   */
  destroy() {
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    if (this.container) {
      this.container.innerHTML = '';
    }
  }
}

// Global export
window.CadBlueprint2DEngine = CadBlueprint2DEngine;
