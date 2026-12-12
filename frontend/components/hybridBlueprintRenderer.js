/**
 * DELTA ENGINE — HYBRID 2D DIGITAL TWIN RENDERER (SVG + React + Canvas)
 *
 * Layered 3-tier architecture sharing the exact same canonical spatial/CAD model
 * and deterministic DELTA spatial graph as the traditional CAD Renderer:
 *   A. SVG Layer    — Declarative scalable walls, zones, furniture, objects, doors & dimensions
 *   B. React Layer  — Zone selection, inspector, graph connectivity, zoom/pan controls & warnings
 *   C. Canvas Layer — Independent 60fps requestAnimationFrame crowd heatmap, moving agents,
 *                     flow vectors, and deterministic incident/evacuation route visualization
 */

(function () {
  function validateGeometry(model) {
    const issues = [];
    if (!model || typeof model !== 'object') {
      return { valid: false, issues: ['No spatial floor-plan geometry loaded for this venue.'] };
    }
    const b = model.exteriorBounds;
    if (!b || !(Number(b.width) > 0) || !(Number(b.height) > 0)) {
      issues.push('Missing or invalid exterior room boundary coordinates.');
    }
    const dims = model.dimensions || {};
    if (!(Number(dims.widthM) > 0) || !(Number(dims.lengthM) > 0)) {
      issues.push('Room width/length metrics must be positive numbers.');
    }
    if (!Array.isArray(model.rooms) || model.rooms.length === 0) {
      issues.push('Spatial geometry contains zero detected zones.');
    }
    return { valid: issues.length === 0, issues };
  }

  function computeFitTransform(model, viewportW, viewportH) {
    const b = model?.exteriorBounds;
    if (!b || !viewportW || !viewportH) return { scale: 1, panX: 0, panY: 0 };
    const contentMinX = b.x - 16;
    const contentMaxX = b.x + b.width + 52;
    const contentMinY = b.y - 24;
    const contentMaxY = b.y + b.height + 52;
    const contentW = Math.max(100, contentMaxX - contentMinX);
    const contentH = Math.max(100, contentMaxY - contentMinY);
    const pad = 28;
    const availW = Math.max(viewportW - pad * 2, 160);
    const availH = Math.max(viewportH - pad * 2, 160);
    const scale = Math.min(availW / contentW, availH / contentH, 2.4);
    const centerX = (contentMinX + contentMaxX) / 2;
    const centerY = (contentMinY + contentMaxY) / 2;
    return {
      scale,
      panX: viewportW / 2 - centerX * scale,
      panY: viewportH / 2 - centerY * scale
    };
  }

  function getZoneOccupancyBreakdown(model, graphSnapshot) {
    const rooms = Array.isArray(model?.rooms) ? model.rooms : [];
    const hallId = model?.hallId || 'hall-1';
    const hallGraph = graphSnapshot?.halls?.[hallId] || {};
    const hallCctvOcc = graphSnapshot?.hallOccupancyByHall?.[hallId];
    const totalLiveOcc = Math.max(
      0,
      Number(
        hallCctvOcc !== undefined
          ? hallCctvOcc
          : (graphSnapshot?.cctvNetOccupancy !== undefined && graphSnapshot?.activeCctvHallId === hallId
              ? graphSnapshot.cctvNetOccupancy
              : (model?.capacityMetrics?.currentOccupancy || 0))
      ) || 0
    );

    const totalCap = rooms.reduce((sum, r) => sum + (Number(r.capacity) || 0), 0);
    const map = {};
    rooms.forEach(r => {
      const cap = Math.max(0, Number(r.capacity) || 0);
      let zoneOcc = 0;
      if (totalLiveOcc > 0 && cap > 0 && totalCap > 0) {
        zoneOcc = Math.round((cap / totalCap) * totalLiveOcc);
      } else if (totalLiveOcc > 0 && (r.zoneType === 'SEATING' || r.zoneType === 'WORKSTATIONS' || r.zoneType === 'CONFERENCE_TABLE')) {
        zoneOcc = Math.round(totalLiveOcc / Math.max(1, rooms.filter(z => z.capacity > 0).length));
      } else {
        zoneOcc = Math.max(0, Number(r.currentOccupancy) || 0);
      }
      const pct = cap > 0 ? Math.round((zoneOcc / cap) * 100) : 0;
      let riskLevel = 'NORMAL';
      let riskColor = '#10b981';
      if (pct >= 100) {
        riskLevel = 'OVER_CAPACITY';
        riskColor = '#ef4444';
      } else if (pct >= 80) {
        riskLevel = 'HIGH_DENSITY';
        riskColor = '#f59e0b';
      } else if (pct >= 55) {
        riskLevel = 'ELEVATED';
        riskColor = '#38bdf8';
      }
      map[r.id] = { occupancy: zoneOcc, capacity: cap, pct, riskLevel, riskColor };
    });

    return { totalLiveOcc, hallName: hallGraph.name || model?.hallName || 'Venue', zoneStats: map };
  }

  function renderFurnitureReactNodes(h, room) {
    const b = room.bounds;
    const hints = room.furnitureHints;
    if (!b || !hints) return null;

    const topReserve = b.height > 75 ? 34 : 8;
    const innerX = b.x + 8;
    const innerY = b.y + topReserve;
    const innerW = Math.max(20, b.width - 16);
    const innerH = Math.max(20, b.height - topReserve - 8);
    const nodes = [];

    if (hints.kind === 'ROUND_TABLES') {
      const count = Math.max(1, parseInt(hints.count || 6, 10));
      const seatsPerTable = Math.max(4, Math.min(12, parseInt(hints.seatsPerTable || 8, 10)));
      let cols = Math.max(1, parseInt(hints.cols || Math.ceil(Math.sqrt(count * (innerW / Math.max(1, innerH)))), 10));
      let rows = Math.max(1, Math.ceil(count / cols));
      while (rows * Math.max(1, cols - 1) >= count && cols > 1 && innerW / cols < 34) {
        cols--;
        rows = Math.ceil(count / cols);
      }
      const cellW = innerW / cols;
      const cellH = innerH / rows;
      const tableR = Math.min(20, Math.max(6, Math.min(cellW, cellH) * 0.28));
      const chairDist = tableR + Math.max(3.5, tableR * 0.34);
      const chairR = Math.max(1.8, Math.min(3.4, tableR * 0.22));

      let drawn = 0;
      for (let r = 0; r < rows && drawn < count; r++) {
        for (let c = 0; c < cols && drawn < count; c++) {
          const cx = innerX + cellW * (c + 0.5);
          const cy = innerY + cellH * (r + 0.5);
          nodes.push(h('circle', {
            key: `${room.id}-rt-${drawn}`,
            cx: cx.toFixed(1), cy: cy.toFixed(1), r: tableR.toFixed(1),
            fill: 'rgba(248, 250, 252, 0.14)', stroke: '#e2e8f0', strokeWidth: 1.4
          }));
          for (let s = 0; s < seatsPerTable; s++) {
            const ang = (s * 2 * Math.PI) / seatsPerTable - Math.PI / 2;
            nodes.push(h('circle', {
              key: `${room.id}-rc-${drawn}-${s}`,
              cx: (cx + Math.cos(ang) * chairDist).toFixed(1),
              cy: (cy + Math.sin(ang) * chairDist).toFixed(1),
              r: chairR.toFixed(1),
              fill: '#fb7185', stroke: '#0f172a', strokeWidth: 0.8
            }));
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
          nodes.push(h('rect', {
            key: `${room.id}-cd-${r}`,
            x: innerX.toFixed(1), y: (rowTop - 3).toFixed(1),
            width: innerW.toFixed(1), height: Math.max(3, stepY * 0.28).toFixed(1),
            rx: 1.5, fill: 'rgba(56, 189, 248, 0.2)', stroke: '#38bdf8', strokeWidth: 1
          }));
        }
        for (let s = 0; s < perRow; s++) {
          const sx = innerX + s * stepX + (stepX - seatW) / 2;
          const sy = isClassroom ? rowTop + stepY * 0.35 : rowTop;
          nodes.push(h('rect', {
            key: `${room.id}-sr-${r}-${s}`,
            x: sx.toFixed(1), y: sy.toFixed(1),
            width: seatW.toFixed(1), height: seatH.toFixed(1),
            rx: 1.5, fill: 'rgba(52, 211, 153, 0.35)', stroke: room.color || '#34d399', strokeWidth: 0.9
          }));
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
        nodes.push(h('path', {
          key: `${room.id}-ushape`,
          d: `M ${tx} ${ty} H ${tx + tw} V ${ty + th} H ${tx + tw - armW} V ${ty + topH} H ${tx + armW} V ${ty + th} H ${tx} Z`,
          fill: 'rgba(52, 211, 153, 0.16)', stroke: '#34d399', strokeWidth: 2
        }));
      } else {
        nodes.push(h('rect', {
          key: `${room.id}-conf`,
          x: tx, y: ty, width: tw, height: th,
          rx: shape === 'OVAL' ? Math.min(tw, th) * 0.45 : 6,
          fill: 'rgba(52, 211, 153, 0.16)', stroke: '#34d399', strokeWidth: 2
        }));
        if (shape === 'HOLLOW_SQUARE' && tw > 50 && th > 50) {
          nodes.push(h('rect', {
            key: `${room.id}-hollow`,
            x: tx + tw * 0.25, y: ty + th * 0.25, width: tw * 0.50, height: th * 0.50,
            rx: 3, fill: '#090d16', stroke: '#34d399', strokeWidth: 1.2
          }));
        }
      }
      const sideVert = Math.max(1, Math.round(seats * (th / (2 * (tw + th)))));
      const sideHoriz = Math.max(1, Math.round((seats - 2 * sideVert) / 2));
      for (let i = 0; i < sideHoriz; i++) {
        const px = tx + ((i + 0.5) * tw) / sideHoriz;
        nodes.push(h('circle', { key: `${room.id}-ct-${i}`, cx: px, cy: ty - 7, r: 3.1, fill: '#34d399', stroke: '#0f172a', strokeWidth: 0.8 }));
        if (shape !== 'U_SHAPE') {
          nodes.push(h('circle', { key: `${room.id}-cb-${i}`, cx: px, cy: ty + th + 7, r: 3.1, fill: '#34d399', stroke: '#0f172a', strokeWidth: 0.8 }));
        }
      }
      for (let i = 0; i < sideVert; i++) {
        const py = ty + ((i + 0.5) * th) / sideVert;
        nodes.push(h('circle', { key: `${room.id}-cl-${i}`, cx: tx - 7, cy: py, r: 3.1, fill: '#34d399', stroke: '#0f172a', strokeWidth: 0.8 }));
        nodes.push(h('circle', { key: `${room.id}-cr-${i}`, cx: tx + tw + 7, cy: py, r: 3.1, fill: '#34d399', stroke: '#0f172a', strokeWidth: 0.8 }));
      }
    } else if (hints.kind === 'DESK_ROW') {
      const count = Math.min(10, Math.max(3, hints.count || 5));
      const stepY = innerH / count;
      for (let i = 0; i < count; i++) {
        const dy = innerY + i * stepY + 2;
        const dh = Math.max(6, stepY - 5);
        nodes.push(h('rect', {
          key: `${room.id}-dr-${i}`,
          x: innerX, y: dy, width: Math.max(14, innerW * 0.65), height: dh,
          rx: 2, fill: 'rgba(14, 165, 233, 0.18)', stroke: '#38bdf8', strokeWidth: 1.2
        }));
        nodes.push(h('circle', {
          key: `${room.id}-dc-${i}`,
          cx: innerX + innerW * 0.82, cy: dy + dh / 2, r: Math.min(3.5, dh * 0.35),
          fill: '#38bdf8', stroke: '#0f172a', strokeWidth: 0.8
        }));
      }
    } else if (hints.kind === 'DESK_GRID') {
      const rows = Math.min(6, Math.max(2, hints.rows || 3));
      const cols = Math.min(10, Math.max(3, hints.cols || 5));
      const stepY = innerH / rows;
      const stepX = innerW / cols;
      for (let r = 0; r < rows; r++) {
        const dy = innerY + r * stepY + 2;
        nodes.push(h('rect', {
          key: `${room.id}-dg-${r}`,
          x: innerX, y: dy, width: innerW, height: Math.max(6, stepY * 0.42),
          rx: 2, fill: 'rgba(14, 165, 233, 0.18)', stroke: '#38bdf8', strokeWidth: 1.2
        }));
        for (let c = 0; c < cols; c++) {
          nodes.push(h('circle', {
            key: `${room.id}-dgc-${r}-${c}`,
            cx: innerX + (c + 0.5) * stepX, cy: dy + stepY * 0.62, r: 2.8,
            fill: '#38bdf8', stroke: '#0f172a', strokeWidth: 0.8
          }));
        }
      }
    }

    return h('g', { style: { pointerEvents: 'none' }, opacity: 0.92 }, nodes);
  }

  function HybridSpatialTwinApp(props) {
    const h = React.createElement;
    const cadModel = props.cadModel;
    const graphSnapshot = props.graphSnapshot || {};

    const viewportRef = React.useRef(null);
    const svgRootRef = React.useRef(null);
    const canvasRef = React.useRef(null);
    const transformRef = React.useRef({ scale: 1, panX: 0, panY: 0 });
    const dragRef = React.useRef({ dragging: false, startX: 0, startY: 0 });
    const agentsRef = React.useRef([]);
    const modelRef = React.useRef(cadModel);
    const graphRef = React.useRef(graphSnapshot);
    const layersRef = React.useRef({
      structure: true,
      furniture: true,
      heatmap: true,
      routes: true,
      dimensions: true
    });

    const [selectedId, setSelectedId] = React.useState(null);
    const [selectedType, setSelectedType] = React.useState('ROOM');
    const [zoomLabel, setZoomLabel] = React.useState(100);
    const [layers, setLayers] = React.useState(layersRef.current);

    modelRef.current = cadModel;
    graphRef.current = graphSnapshot;
    layersRef.current = layers;

    const validation = React.useMemo(() => validateGeometry(cadModel), [cadModel]);
    const occInfo = React.useMemo(() => getZoneOccupancyBreakdown(cadModel, graphSnapshot), [cadModel, graphSnapshot]);

    const applySvgTransform = React.useCallback((tx) => {
      transformRef.current = tx;
      if (svgRootRef.current) {
        svgRootRef.current.setAttribute('transform', `translate(${tx.panX.toFixed(2)}, ${tx.panY.toFixed(2)}) scale(${tx.scale.toFixed(4)})`);
      }
      setZoomLabel(Math.round(tx.scale * 100));
    }, []);

    const fitToViewport = React.useCallback(() => {
      const vp = viewportRef.current;
      const m = modelRef.current;
      if (!vp || !m?.exteriorBounds) return;
      const next = computeFitTransform(m, vp.clientWidth || 760, vp.clientHeight || 520);
      applySvgTransform(next);
    }, [applySvgTransform]);

    // Auto-select default zone whenever hall changes & fit viewport
    React.useEffect(() => {
      if (cadModel?.rooms?.length > 0) {
        const exists = selectedId && (
          cadModel.rooms.some(r => r.id === selectedId) ||
          (cadModel.doors || []).some(d => d.id === selectedId) ||
          (cadModel.objects || []).some(o => o.id === selectedId)
        );
        if (!exists) {
          const defRoom = cadModel.rooms.find(r => r.zoneType === 'SEATING' || r.zoneType === 'WORKSTATIONS' || r.zoneType === 'CONFERENCE_TABLE') || cadModel.rooms[0];
          setSelectedId(defRoom.id);
          setSelectedType(defRoom.zoneType || 'ROOM');
        }
      }
      fitToViewport();
      const raf = requestAnimationFrame(fitToViewport);
      return () => cancelAnimationFrame(raf);
    }, [cadModel?.id, cadModel?.hallId, cadModel?.dimensions?.widthM, cadModel?.dimensions?.lengthM, fitToViewport]);

    // Reseed Canvas crowd agents cleanly whenever live occupancy or room geometry changes
    React.useEffect(() => {
      const rooms = Array.isArray(cadModel?.rooms) ? cadModel.rooms : [];
      const seatingZones = rooms.filter(r => r.bounds && (r.capacity > 0 || r.zoneType === 'SEATING' || r.zoneType === 'WORKSTATIONS' || r.zoneType === 'CONFERENCE_TABLE' || r.zoneType === 'EXHIBITION_FLOOR'));
      const totalOcc = occInfo.totalLiveOcc;
      if (totalOcc <= 0 || seatingZones.length === 0) {
        agentsRef.current = [];
        return;
      }
      const targetAgents = Math.min(180, Math.max(1, totalOcc));
      const nextAgents = [];
      for (let i = 0; i < targetAgents; i++) {
        const z = seatingZones[i % seatingZones.length];
        const b = z.bounds;
        nextAgents.push({
          zoneId: z.id,
          x: b.x + 12 + Math.random() * Math.max(8, b.width - 24),
          y: b.y + 18 + Math.random() * Math.max(8, b.height - 28),
          vx: (Math.random() - 0.5) * 0.25,
          vy: (Math.random() - 0.5) * 0.25,
          phase: Math.random() * Math.PI * 2
        });
      }
      agentsRef.current = nextAgents;
    }, [cadModel?.id, occInfo.totalLiveOcc]);

    // Canvas Layer: Independent 60fps requestAnimationFrame loop (zero React re-renders per frame)
    React.useEffect(() => {
      const vp = viewportRef.current;
      const cvs = canvasRef.current;
      if (!vp || !cvs) return;
      const ctx = cvs.getContext('2d');
      let animId = null;
      let disposed = false;

      const syncCanvasSize = () => {
        if (!vp || !cvs) return;
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(1, vp.clientWidth);
        const h = Math.max(1, vp.clientHeight);
        if (cvs.width !== Math.round(w * dpr) || cvs.height !== Math.round(h * dpr)) {
          cvs.width = Math.round(w * dpr);
          cvs.height = Math.round(h * dpr);
          cvs.style.width = `${w}px`;
          cvs.style.height = `${h}px`;
        }
      };
      syncCanvasSize();

      let ro = null;
      if (typeof ResizeObserver === 'function') {
        ro = new ResizeObserver(() => {
          syncCanvasSize();
        });
        ro.observe(vp);
      }

      const drawFrame = (ts) => {
        if (disposed) return;
        syncCanvasSize();
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const wPx = cvs.width;
        const hPx = cvs.height;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, wPx, hPx);

        const m = modelRef.current;
        const gs = graphRef.current || {};
        const lyr = layersRef.current;
        const tx = transformRef.current;

        if (m && m.exteriorBounds) {
          ctx.save();
          ctx.setTransform(dpr * tx.scale, 0, 0, dpr * tx.scale, dpr * tx.panX, dpr * tx.panY);

          const occSummary = getZoneOccupancyBreakdown(m, gs);
          const incidents = Array.isArray(gs.activeIncidents) ? gs.activeIncidents : [];
          const hasIncident = incidents.some(inc => String(inc.hallId || inc.zoneId || '').includes(m.hallId || '')) || occSummary.totalLiveOcc >= (m.capacityMetrics?.effectiveCapacity || 9999);
          const doors = Array.isArray(m.doors) ? m.doors : [];
          const routes = Array.isArray(m.routes) ? m.routes : [];
          const tSec = ts * 0.001;

          // 1. Real Crowd Density Heatmaps (only rendered where occupancy > 0)
          if (lyr.heatmap && occSummary.totalLiveOcc > 0) {
            (m.rooms || []).forEach(r => {
              const st = occSummary.zoneStats[r.id];
              if (!st || st.occupancy <= 0 || !r.bounds) return;
              const cx = r.bounds.x + r.bounds.width / 2;
              const cy = r.bounds.y + r.bounds.height / 2;
              const rad = Math.max(r.bounds.width, r.bounds.height) * 0.62;
              const ratio = Math.min(1.2, st.pct / 100);
              const rgb = ratio >= 0.9 ? '239, 68, 68' : (ratio >= 0.7 ? '245, 158, 11' : '16, 185, 129');
              const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
              grad.addColorStop(0, `rgba(${rgb}, ${Math.min(0.45, 0.16 + ratio * 0.28).toFixed(2)})`);
              grad.addColorStop(0.65, `rgba(${rgb}, 0.10)`);
              grad.addColorStop(1, `rgba(${rgb}, 0)`);
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(cx, cy, rad, 0, Math.PI * 2);
              ctx.fill();

              // Congestion Hotspot Pulse Ring if >= 80% load
              if (st.pct >= 80) {
                const pulseR = 14 + Math.sin(tSec * 4) * 5;
                ctx.strokeStyle = ratio >= 0.95 ? 'rgba(239, 68, 68, 0.85)' : 'rgba(245, 158, 11, 0.85)';
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.arc(cx, cy, pulseR, 0, Math.PI * 2);
                ctx.stroke();
              }
            });

            // Animate agents inside their assigned zones (smooth wandering + exit vector drift under alerts)
            const exitDoor = doors.find(d => d.type === 'EXIT') || doors[0];
            const roomMap = new Map((m.rooms || []).map(r => [r.id, r]));
            agentsRef.current.forEach(ag => {
              const zone = roomMap.get(ag.zoneId);
              if (!zone || !zone.bounds) return;
              const zb = zone.bounds;

              if (hasIncident && exitDoor) {
                const ex = exitDoor.orientation === 'VERTICAL' ? exitDoor.x : exitDoor.x + (exitDoor.widthPx || 20) / 2;
                const ey = exitDoor.orientation === 'VERTICAL' ? exitDoor.y + (exitDoor.widthPx || 20) / 2 : exitDoor.y;
                const dx = ex - ag.x;
                const dy = ey - ag.y;
                const dist = Math.hypot(dx, dy) || 1;
                ag.x += (dx / dist) * 0.45 + Math.sin(tSec * 3 + ag.phase) * 0.15;
                ag.y += (dy / dist) * 0.45 + Math.cos(tSec * 3 + ag.phase) * 0.15;
                if (dist < 14) {
                  ag.x = zb.x + 10 + Math.random() * Math.max(8, zb.width - 20);
                  ag.y = zb.y + 14 + Math.random() * Math.max(8, zb.height - 22);
                }
              } else {
                ag.x += ag.vx;
                ag.y += ag.vy;
                if (ag.x < zb.x + 8 || ag.x > zb.x + zb.width - 8) ag.vx *= -1;
                if (ag.y < zb.y + 12 || ag.y > zb.y + zb.height - 8) ag.vy *= -1;
                ag.x = Math.max(zb.x + 8, Math.min(zb.x + zb.width - 8, ag.x));
                ag.y = Math.max(zb.y + 12, Math.min(zb.y + zb.height - 8, ag.y));
              }

              ctx.fillStyle = hasIncident ? '#fde047' : '#38bdf8';
              ctx.beginPath();
              ctx.arc(ag.x, ag.y, 2.7, 0, Math.PI * 2);
              ctx.fill();
            });
          }

          // 2. Dynamic Evacuation Paths & Incident Route Visualization
          if (lyr.routes && routes.length > 0) {
            routes.forEach((rt, idx) => {
              const pts = rt.waypoints || [];
              if (pts.length < 2) return;
              const isBlocked = hasIncident && idx === 0 && routes.length > 1;
              ctx.save();
              ctx.lineWidth = isBlocked ? 2.5 : 3;
              ctx.strokeStyle = isBlocked ? 'rgba(239, 68, 68, 0.9)' : '#10b981';
              ctx.setLineDash([8, 6]);
              ctx.lineDashOffset = isBlocked ? 0 : -(tSec * 24);
              ctx.beginPath();
              ctx.moveTo(pts[0][0], pts[0][1]);
              for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
              ctx.stroke();
              ctx.setLineDash([]);

              // Blocked marker on primary compromised route
              if (isBlocked) {
                const mx = pts[Math.floor(pts.length / 2)][0];
                const my = pts[Math.floor(pts.length / 2)][1];
                ctx.fillStyle = '#991b1b';
                ctx.fillRect(mx - 28, my - 8, 56, 16);
                ctx.strokeStyle = '#ef4444';
                ctx.lineWidth = 1.2;
                ctx.strokeRect(mx - 28, my - 8, 56, 16);
                ctx.fillStyle = '#fecaca';
                ctx.font = 'bold 7.5px monospace';
                ctx.textAlign = 'center';
                ctx.fillText('⛔ BLOCKED', mx, my + 3);
              } else {
                const endPt = pts[pts.length - 1];
                const prevPt = pts[pts.length - 2];
                const ang = Math.atan2(endPt[1] - prevPt[1], endPt[0] - prevPt[0]);
                ctx.fillStyle = '#22c55e';
                ctx.beginPath();
                ctx.moveTo(endPt[0], endPt[1]);
                ctx.lineTo(endPt[0] - 8 * Math.cos(ang - 0.45), endPt[1] - 8 * Math.sin(ang - 0.45));
                ctx.lineTo(endPt[0] - 8 * Math.cos(ang + 0.45), endPt[1] - 8 * Math.sin(ang + 0.45));
                ctx.closePath();
                ctx.fill();
              }
              ctx.restore();
            });
          }

          ctx.restore();
        }

        // Honest empty-telemetry badge on Canvas top-left if occupancy == 0
        const occNow = getZoneOccupancyBreakdown(m, gs).totalLiveOcc;
        if (occNow <= 0) {
          ctx.save();
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(12, 12, 315, 22, 5);
          else ctx.rect(12, 12, 315, 22);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#94a3b8';
          ctx.font = 'bold 10px "Space Grotesk", monospace';
          ctx.fillText('CANVAS OVERLAY: STANDBY (0 LIVE OCCUPANTS REPORTED)', 20, 27);
          ctx.restore();
        }

        animId = requestAnimationFrame(drawFrame);
      };

      animId = requestAnimationFrame(drawFrame);
      return () => {
        disposed = true;
        if (animId) cancelAnimationFrame(animId);
        if (ro) ro.disconnect();
      };
    }, []);

    // Pointer pan & wheel zoom handlers synchronized between SVG + Canvas
    const handleWheel = (e) => {
      e.preventDefault();
      const vp = viewportRef.current;
      if (!vp) return;
      const rect = vp.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const cur = transformRef.current;
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const nextScale = Math.min(8, Math.max(0.3, cur.scale * factor));
      applySvgTransform({
        scale: nextScale,
        panX: mx - (mx - cur.panX) * (nextScale / cur.scale),
        panY: my - (my - cur.panY) * (nextScale / cur.scale)
      });
    };

    const handleMouseDown = (e) => {
      if (e.button !== 0) return;
      dragRef.current = { dragging: true, startX: e.clientX - transformRef.current.panX, startY: e.clientY - transformRef.current.panY };
    };
    const handleMouseMove = (e) => {
      if (!dragRef.current.dragging) return;
      applySvgTransform({
        scale: transformRef.current.scale,
        panX: e.clientX - dragRef.current.startX,
        panY: e.clientY - dragRef.current.startY
      });
    };
    const handleMouseUp = () => {
      dragRef.current.dragging = false;
    };

    const zoomBy = (factor) => {
      const vp = viewportRef.current;
      const w = vp?.clientWidth || 760;
      const h = vp?.clientHeight || 520;
      const cur = transformRef.current;
      const nextScale = Math.min(8, Math.max(0.3, cur.scale * factor));
      applySvgTransform({
        scale: nextScale,
        panX: (w / 2) - ((w / 2) - cur.panX) * (nextScale / cur.scale),
        panY: (h / 2) - ((h / 2) - cur.panY) * (nextScale / cur.scale)
      });
    };

    // Resolve selected entity details & connected spatial graph info
    const rooms = Array.isArray(cadModel?.rooms) ? cadModel.rooms : [];
    const doors = Array.isArray(cadModel?.doors) ? cadModel.doors : [];
    const objects = Array.isArray(cadModel?.objects) ? cadModel.objects : [];
    const selectedEntity = rooms.find(r => r.id === selectedId)
      || doors.find(d => d.id === selectedId)
      || objects.find(o => o.id === selectedId)
      || rooms[0]
      || null;

    const selectedStats = selectedEntity && occInfo.zoneStats[selectedEntity.id]
      ? occInfo.zoneStats[selectedEntity.id]
      : { occupancy: occInfo.totalLiveOcc, capacity: selectedEntity?.capacity || 0, pct: 0, riskLevel: 'NORMAL', riskColor: '#10b981' };

    const exitDoors = doors.filter(d => d.type === 'EXIT');
    const connectedDoors = exitDoors.length > 0 ? exitDoors : doors;
    const isEst = Boolean(cadModel?.measurementBasis?.isEstimate && !cadModel?.measurementBasis?.calibrated);
    const activeIncidents = Array.isArray(graphSnapshot.activeIncidents) ? graphSnapshot.activeIncidents : [];
    const graphNodesCount = graphSnapshot.halls ? Object.keys(graphSnapshot.halls).length : 0;

    return h('div', {
      className: 'hybrid-blueprint-shell',
      style: {
        display: 'flex', flexDirection: 'column', width: '100%', height: '640px', minHeight: '600px',
        background: '#0f172a', border: '3px solid #000', borderRadius: '12px',
        boxShadow: '5px 5px 0px #000', overflow: 'hidden', fontFamily: 'var(--font-mono, monospace)'
      }
    },
      // Top Control Toolbar (React Layer)
      h('div', {
        style: {
          background: '#1e293b', borderBottom: '2px solid #000', padding: '8px 12px',
          display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px'
        }
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
          h('span', { style: { fontSize: '0.9rem', fontWeight: 800, color: '#34d399' } },
            `⚡ ${(cadModel?.hallName || 'Turing Hall')}${isEst ? ' (~AI Estimate)' : ''}`
          ),
          h('span', {
            className: 'badge',
            style: { background: '#0284c7', color: '#fff', fontSize: '0.68rem', fontWeight: 800, padding: '2px 8px', border: '1px solid #000', borderRadius: '4px' }
          }, `SVG + REACT + CANVAS • ${cadModel?.scale?.pixelsPerMeter || 15} PX/M`),
          h('span', {
            className: 'badge',
            style: {
              background: occInfo.totalLiveOcc > 0 ? '#16a34a' : '#334155',
              color: '#fff', fontSize: '0.68rem', fontWeight: 800, padding: '2px 8px', border: '1px solid #000', borderRadius: '4px'
            }
          }, `LIVE: ${occInfo.totalLiveOcc} / ${cadModel?.capacityMetrics?.effectiveCapacity || 0} PAX`)
        ),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
          ['structure', 'furniture', 'heatmap', 'routes', 'dimensions'].map(k =>
            h('label', {
              key: k,
              style: { cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.7rem', color: '#cbd5e1', fontWeight: 700 }
            },
              h('input', {
                type: 'checkbox',
                checked: !!layers[k],
                onChange: (e) => setLayers(prev => ({ ...prev, [k]: e.target.checked }))
              }),
              k.charAt(0).toUpperCase() + k.slice(1)
            )
          ),
          h('button', { type: 'button', className: 'btn btn-sm btn-white', style: { fontSize: '0.7rem', fontWeight: 800, padding: '3px 8px' }, onClick: () => zoomBy(1.2) }, '➕'),
          h('button', { type: 'button', className: 'btn btn-sm btn-white', style: { fontSize: '0.7rem', fontWeight: 800, padding: '3px 8px' }, onClick: () => zoomBy(0.83) }, '➖'),
          h('button', { type: 'button', className: 'btn btn-sm btn-yellow', style: { fontSize: '0.7rem', fontWeight: 800, padding: '3px 8px' }, onClick: fitToViewport }, '⛶ Fit')
        )
      ),

      // Geometry Validation Banner (if incomplete/invalid)
      !validation.valid ? h('div', {
        style: {
          background: '#7f1d1d', color: '#fecaca', borderBottom: '2px solid #000',
          padding: '8px 14px', fontSize: '0.76rem', fontWeight: 800
        }
      }, `⚠️ Spatial Geometry Validation Warning: ${validation.issues.join(' ')} No fabricated template was rendered.`) : null,

      // Main Split Workspace: Layered SVG+Canvas Viewport (Left) + React Graph Inspector (Right)
      h('div', { style: { position: 'relative', flex: 1, display: 'flex', overflow: 'hidden' } },
        // Interactive Viewport Wrapper
        h('div', {
          ref: viewportRef,
          onWheel: handleWheel,
          onMouseDown: handleMouseDown,
          onMouseMove: handleMouseMove,
          onMouseUp: handleMouseUp,
          onMouseLeave: handleMouseUp,
          style: { position: 'relative', flex: 1, height: '100%', overflow: 'hidden', cursor: 'grab', background: '#090d16' }
        },
          // Layer A: SVG Architectural Vector Structure
          h('svg', {
            width: '100%', height: '100%',
            style: { position: 'absolute', inset: 0, display: 'block', userSelect: 'none' }
          },
            h('defs', null,
              h('pattern', { id: 'hybrid-grid-minor', width: 20, height: 20, patternUnits: 'userSpaceOnUse' },
                h('path', { d: 'M 20 0 L 0 0 0 20', fill: 'none', stroke: '#1e293b', strokeWidth: 0.7 })
              ),
              h('pattern', { id: 'hybrid-grid-major', width: 100, height: 100, patternUnits: 'userSpaceOnUse' },
                h('rect', { width: 100, height: 100, fill: 'url(#hybrid-grid-minor)' }),
                h('path', { d: 'M 100 0 L 0 0 0 100', fill: 'none', stroke: '#334155', strokeWidth: 1.2 })
              )
            ),
            h('g', { ref: svgRootRef },
              h('rect', { x: -5000, y: -5000, width: 10000, height: 10000, fill: 'url(#hybrid-grid-major)' }),

              // Rooms & Furniture
              layers.structure ? h('g', null, rooms.map(r => {
                const isSel = selectedEntity?.id === r.id;
                const st = occInfo.zoneStats[r.id] || { riskColor: r.color || '#10b981' };
                const pts = Array.isArray(r.polygon) ? r.polygon.map(p => `${p[0]},${p[1]}`).join(' ') : '';
                return h('g', {
                  key: r.id,
                  style: { cursor: 'pointer' },
                  onClick: (e) => { e.stopPropagation(); setSelectedId(r.id); setSelectedType(r.zoneType || 'ROOM'); }
                },
                  h('polygon', {
                    points: pts,
                    fill: r.color || '#10b981',
                    fillOpacity: isSel ? 0.28 : (r.fillOpacity || 0.16),
                    stroke: isSel ? '#38bdf8' : (st.pct >= 80 ? st.riskColor : (r.color || '#10b981')),
                    strokeWidth: isSel ? 2.6 : 1.5,
                    strokeDasharray: r.zoneType === 'STAGE' ? '4,3' : 'none'
                  }),
                  layers.furniture ? renderFurnitureReactNodes(h, r) : null,
                  r.bounds ? (() => {
                    const isNarrowVert = r.bounds.width < 46 && r.bounds.height > r.bounds.width * 1.8;
                    const isCompact = r.bounds.width < 95;
                    const lx = r.bounds.x + r.bounds.width / 2;
                    const ly = isNarrowVert ? (r.bounds.y + r.bounds.height / 2) : (r.bounds.y + Math.min(18, r.bounds.height / 2 + 4));
                    return h('text', {
                      x: lx,
                      y: ly,
                      textAnchor: 'middle',
                      dominantBaseline: isNarrowVert ? 'middle' : 'auto',
                      fill: isNarrowVert ? (r.color || '#f59e0b') : '#f8fafc',
                      fontSize: isNarrowVert ? '7.2px' : (isCompact ? '6.8px' : '8.5px'),
                      fontWeight: 800,
                      letterSpacing: isNarrowVert ? '1.1px' : '0px',
                      transform: isNarrowVert ? `rotate(-90, ${lx}, ${ly})` : undefined,
                      style: { pointerEvents: 'none' }
                    }, isCompact && !isNarrowVert
                      ? `${(r.shortLabel || r.name || r.id).substring(0, 8).toUpperCase()}${r.capacity > 0 ? ` (${r.capacity}P)` : ''}`
                      : `${(r.shortLabel || r.name || r.id).substring(0, 16).toUpperCase()}${r.capacity > 0 ? ` (${r.capacity}P)` : ''}`);
                  })() : null
                );
              })) : null,

              // Structural Objects & Columns
              layers.structure ? h('g', null, objects.map(obj => {
                const isSel = selectedEntity?.id === obj.id;
                const isCol = obj.type === 'COLUMN';
                return h('rect', {
                  key: obj.id,
                  x: obj.x, y: obj.y, width: obj.width || 14, height: obj.height || 14, rx: 2,
                  fill: isCol ? '#475569' : '#38bdf8',
                  fillOpacity: isCol ? 0.9 : 0.32,
                  stroke: isSel ? '#facc15' : (isCol ? '#f8fafc' : '#38bdf8'),
                  strokeWidth: isSel ? 2.2 : 1.4,
                  style: { cursor: 'pointer' },
                  onClick: (e) => { e.stopPropagation(); setSelectedId(obj.id); setSelectedType(obj.type || 'OBJECT'); }
                });
              })) : null,

              // Perimeter & Partition Walls
              layers.structure ? h('g', null, (cadModel?.walls || []).map(w =>
                h('line', {
                  key: w.id,
                  x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2,
                  stroke: w.type === 'EXTERIOR' ? '#f8fafc' : (w.type === 'WINDOW' ? '#38bdf8' : (w.type === 'PARTITION' ? '#60a5fa' : '#94a3b8')),
                  strokeWidth: w.thickness || 2,
                  strokeDasharray: (w.type === 'WINDOW' || w.type === 'GUIDE') ? '8,4' : 'none'
                })
              )) : null,

              // Doors & Sensors
              layers.structure ? h('g', null, doors.map(door => {
                const len = door.widthPx || 24;
                const wall = String(door.wall || 'NORTH_WALL').toUpperCase();
                const isVert = door.orientation === 'VERTICAL' || wall === 'EAST_WALL' || wall === 'WEST_WALL';
                const col = door.type === 'ENTRY' ? '#22c55e' : (door.type === 'BIDIRECTIONAL' ? '#38bdf8' : '#f97316');
                return h('g', {
                  key: door.id,
                  style: { cursor: 'pointer' },
                  onClick: (e) => { e.stopPropagation(); setSelectedId(door.id); setSelectedType('PORTAL'); }
                },
                  h('rect', {
                    x: isVert ? door.x - 2 : door.x,
                    y: isVert ? door.y : door.y - 2,
                    width: isVert ? 5 : len,
                    height: isVert ? len : 5,
                    fill: col, stroke: '#000', strokeWidth: 1.4
                  }),
                  h('text', {
                    x: isVert ? (wall === 'EAST_WALL' ? door.x + 8 : door.x - 8) : (door.x + len / 2),
                    y: isVert ? (door.y + len / 2 + 3) : (door.y + (wall === 'NORTH_WALL' ? -10 : 16)),
                    textAnchor: isVert ? (wall === 'EAST_WALL' ? 'start' : 'end') : 'middle',
                    fill: col, fontSize: '8.5px', fontWeight: 800
                  }, door.name),
                  door.sensorTripwire ? h('circle', {
                    cx: isVert ? door.x : door.x + len / 2,
                    cy: isVert ? door.y + len / 2 : door.y,
                    r: 4, fill: '#ef4444', stroke: '#fee2e2', strokeWidth: 1.4
                  }) : null
                );
              })) : null,

              // Dimensions Callouts
              layers.dimensions && cadModel?.exteriorBounds ? h('g', { style: { pointerEvents: 'none' } },
                h('text', {
                  x: cadModel.exteriorBounds.x + cadModel.exteriorBounds.width / 2,
                  y: cadModel.exteriorBounds.y + cadModel.exteriorBounds.height + 24,
                  textAnchor: 'middle', fill: '#fca5a5', fontSize: '9.5px', fontWeight: 800
                }, `WIDTH: ${isEst ? '~' : ''}${Number(cadModel.dimensions?.widthM || 0).toFixed(1)}m`),
                h('text', {
                  x: cadModel.exteriorBounds.x + cadModel.exteriorBounds.width + 24,
                  y: cadModel.exteriorBounds.y + cadModel.exteriorBounds.height / 2,
                  textAnchor: 'middle', fill: '#fca5a5', fontSize: '9.5px', fontWeight: 800,
                  transform: `rotate(90, ${cadModel.exteriorBounds.x + cadModel.exteriorBounds.width + 24}, ${cadModel.exteriorBounds.y + cadModel.exteriorBounds.height / 2})`
                }, `LENGTH: ${isEst ? '~' : ''}${Number(cadModel.dimensions?.lengthM || 0).toFixed(1)}m`)
              ) : null
            )
          ),

          // Layer C: Dynamic Canvas Crowd, Heatmap & Evacuation Overlay
          h('canvas', {
            ref: canvasRef,
            style: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }
          })
        ),

        // Layer B: React Inspector & DELTA Spatial Graph Connectivity Panel
        h('div', {
          style: {
            width: '295px', minWidth: '270px', background: '#0b1120', borderLeft: '2px solid #000',
            padding: '12px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
            overflowY: 'auto', color: '#f8fafc', fontSize: '0.75rem', gap: '10px'
          }
        },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
            h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #1e293b', paddingBottom: '6px' } },
              h('span', { style: { fontWeight: 800, color: '#34d399' } }, '⚡ HYBRID INSPECTOR'),
              h('span', { className: 'badge', style: { background: '#2563eb', color: '#fff', fontSize: '0.65rem', padding: '1px 6px' } }, selectedType)
            ),

            selectedEntity ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
              h('div', null,
                h('div', { style: { color: '#94a3b8', fontSize: '0.66rem', fontWeight: 700 } }, 'SELECTED ZONE / ENTITY:'),
                h('div', { style: { fontWeight: 800, color: '#fff', fontSize: '0.84rem' } }, selectedEntity.name || selectedEntity.label || selectedEntity.id)
              ),
              h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px' } },
                h('div', { style: { background: '#1e293b', padding: '6px', borderRadius: '4px', border: '1px solid #334155' } },
                  h('div', { style: { color: '#94a3b8', fontSize: '0.64rem' } }, 'FLOOR AREA'),
                  h('div', { style: { fontWeight: 900, color: '#38bdf8', fontSize: '0.84rem' } },
                    selectedEntity.areaM2 ? `${isEst ? '~' : ''}${selectedEntity.areaM2} m²` : (selectedEntity.clearWidthM ? `${selectedEntity.clearWidthM}m width` : 'N/A'))
                ),
                h('div', { style: { background: '#1e293b', padding: '6px', borderRadius: '4px', border: '1px solid #334155' } },
                  h('div', { style: { color: '#94a3b8', fontSize: '0.64rem' } }, 'ZONE CAPACITY'),
                  h('div', { style: { fontWeight: 900, color: '#10b981', fontSize: '0.84rem' } },
                    selectedStats.capacity > 0 ? `${isEst ? '~' : ''}${selectedStats.capacity} Pax` : 'Circulation')
                )
              ),
              h('div', { style: { background: '#1e293b', padding: '8px', borderRadius: '4px', border: '1px solid #334155' } },
                h('div', { style: { color: '#94a3b8', fontSize: '0.64rem', marginBottom: '2px' } }, 'LIVE GRAPH OCCUPANCY & RISK'),
                h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
                  h('span', { style: { fontWeight: 900, color: '#fff', fontSize: '0.92rem' } }, `${selectedStats.occupancy} Pax (${selectedStats.pct}%)`),
                  h('span', {
                    className: 'badge',
                    style: { background: selectedStats.riskColor, color: '#090d16', fontSize: '0.62rem', fontWeight: 900, padding: '2px 6px' }
                  }, selectedStats.riskLevel)
                )
              ),
              h('div', { style: { background: '#111827', padding: '8px', borderRadius: '4px', border: '1px solid #1e293b' } },
                h('div', { style: { color: '#94a3b8', fontSize: '0.64rem', fontWeight: 700, marginBottom: '4px' } }, 'CONNECTED EXITS & EGRESS:'),
                connectedDoors.length > 0
                  ? connectedDoors.map(d => h('div', { key: d.id, style: { fontSize: '0.68rem', color: d.type === 'EXIT' ? '#4ade80' : '#7dd3fc', padding: '1px 0' } },
                      `🚪 ${d.name} (${d.clearWidthM || 1.6}m)`
                    ))
                  : h('div', { style: { fontSize: '0.68rem', color: '#fca5a5' } }, 'No exit portals mapped.')
              ),
              h('div', { style: { background: '#111827', padding: '8px', borderRadius: '4px', border: '1px solid #1e293b' } },
                h('div', { style: { color: '#94a3b8', fontSize: '0.64rem', fontWeight: 700, marginBottom: '4px' } }, `DELTA SPATIAL GRAPH (${graphNodesCount} HALLS):`),
                h('div', { style: { fontSize: '0.68rem', color: activeIncidents.length > 0 ? '#fde047' : '#94a3b8', lineHeight: 1.35 } },
                  activeIncidents.length > 0
                    ? `⚠️ Active Incident: ${activeIncidents[0].summary || activeIncidents[0].type || 'Safety reroute engaged'}`
                    : (cadModel?.spaceMetrics
                        ? `Net Clear Space: ${cadModel.spaceMetrics.clearCirculationAreaM2}m² (${cadModel.spaceMetrics.netUsablePct}%)`
                        : 'Deterministic solver connected — no active incidents.'))
              )
            ) : h('div', { style: { color: '#64748b' } }, 'Select a zone to inspect.')
          ),
          h('div', { style: { fontSize: '0.66rem', color: '#64748b', borderTop: '1px solid #1e293b', paddingTop: '6px' } },
            `Zoom: ${zoomLabel}% • SVG + React + Canvas Twin`)
        )
      )
    );
  }

  class HybridBlueprintController {
    constructor(mountIdOrEl) {
      this.mountEl = typeof mountIdOrEl === 'string' ? document.getElementById(mountIdOrEl) : mountIdOrEl;
      this.reactRoot = null;
      this.cadModel = null;
      this.graphSnapshot = {};
    }

    render(cadModel, graphSnapshot) {
      if (cadModel) this.cadModel = cadModel;
      if (graphSnapshot) this.graphSnapshot = graphSnapshot;
      if (!this.mountEl) return;

      if (typeof window.React === 'undefined' || typeof window.ReactDOM === 'undefined') {
        this.mountEl.innerHTML = `<div style="padding:18px;background:#7f1d1d;color:#fecaca;border:2px solid #000;border-radius:10px;font-family:var(--font-mono);">⚠️ React runtime unavailable (offline CDN). Switch to 📐 CAD Renderer or reconnect network.</div>`;
        return;
      }

      if (!this.reactRoot) {
        this.reactRoot = window.ReactDOM.createRoot(this.mountEl);
      }
      this.reactRoot.render(
        window.React.createElement(HybridSpatialTwinApp, {
          cadModel: this.cadModel,
          graphSnapshot: this.graphSnapshot
        })
      );
    }

    updateGraph(graphSnapshot) {
      this.graphSnapshot = { ...(this.graphSnapshot || {}), ...(graphSnapshot || {}) };
      if (this.cadModel) this.render(this.cadModel, this.graphSnapshot);
    }

    destroy() {
      if (this.reactRoot) {
        try { this.reactRoot.unmount(); } catch (_) {}
        this.reactRoot = null;
      }
    }
  }

  window.HybridBlueprintController = HybridBlueprintController;
})();
