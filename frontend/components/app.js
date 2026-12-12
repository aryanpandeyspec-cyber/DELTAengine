// DELTA ENGINE - Agentic & Self-Healing Event OS Client Core

function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

function removeLogoBackground() {
  try {
    const logoImgs = document.querySelectorAll('.delta-polymorphic-logo');
    logoImgs.forEach(img => {
      try {
        const rawImg = new Image();
        rawImg.crossOrigin = 'Anonymous';
        rawImg.onload = () => {
          try {
            const canvas = document.createElement('canvas');
            canvas.width = rawImg.width;
            canvas.height = rawImg.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(rawImg, 0, 0);
            
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const data = imgData.data;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              const maxC = Math.max(r, g, b);
              const minC = Math.min(r, g, b);
              // Eliminate all light off-white / beige / grey background pixels
              if (minC > 170 && (maxC - minC) < 40) {
                data[i + 3] = 0; // 100% transparent
              }
            }
            ctx.putImageData(imgData, 0, 0);
            img.src = canvas.toDataURL('image/png');
          } catch (e) {
            // Silently fallback to original image if canvas is tainted
          }
        };
        rawImg.src = img.src;
      } catch (e) {}
    });
  } catch (err) {}
}

let ws;
let graphState = null;
let scheduleState = null;
let activeSpeakerId = null;
let previousSchedule = null;

// Physics node graph parameters
let nodes = [];
let links = [];
const width = 500;
const height = 350;
let draggedNode = null;
let selectedNodeId = null;
let isMouseDragging = false;
let dragStartX = 0;
let dragStartY = 0;

// Initialize components on DOM Load
window.addEventListener('DOMContentLoaded', () => {
  if (typeof removeLogoBackground === 'function') removeLogoBackground();

  // Shackleton Global Loader Smooth Fade-Out
  setTimeout(() => {
    const loader = document.getElementById('global-loader');
    if (loader) {
      loader.classList.add('fade-out');
      setTimeout(() => loader.remove(), 600);
    }
  }, 400);

  if (typeof initWebSockets === 'function') initWebSockets();
  if (typeof initFormListeners === 'function') initFormListeners();
  if (typeof initDragAndDrop === 'function') initDragAndDrop();
  if (typeof initResetButton === 'function') initResetButton();
  if (typeof initLogConsoleControls === 'function') initLogConsoleControls();
  if (typeof initNodeInspectorClose === 'function') initNodeInspectorClose();
  if (typeof initTourGuide === 'function') initTourGuide();
  if (typeof initVisualCustomizer === 'function') initVisualCustomizer();
  if (typeof initSwarmAndMascotToggles === 'function') initSwarmAndMascotToggles();
  if (typeof initSvgMouseHandlers === 'function') initSvgMouseHandlers();
  
  // Phase 2 QoL bindings
  if (typeof initStressSlider === 'function') initStressSlider();
  if (typeof initICalModal === 'function') initICalModal();
  if (typeof initSentimentSimulator === 'function') initSentimentSimulator();
  if (typeof initContentUploadPipeline === 'function') initContentUploadPipeline(); // Trigger content uploader drag and drop
  if (typeof initDynamicClockAndDate === 'function') initDynamicClockAndDate(); // Live dynamic clock, calendar date & active slot indicator
  if (typeof initDatePicker === 'function') initDatePicker(); // Bind schedule date picker change handler
  if (typeof initSoundEffects === 'function') initSoundEffects(); // Synthesized Web Audio feedback
  if (typeof initKeyboardShortcuts === 'function') initKeyboardShortcuts(); // Neubrutalist keyboard shortcuts & modal
  if (typeof initMatrixSearch === 'function') initMatrixSearch(); // Real-time matrix talk search & filter
  if (typeof initSwarmCopy === 'function') initSwarmCopy(); // Swarm negotiation transcript copy to clipboard
  if (typeof initScenarioLabDrawer === 'function') initScenarioLabDrawer(); // Unified Scenario & Stress Lab drawer controller
  if (typeof initAutopilotController === 'function') initAutopilotController(); // Tesla Autopilot autonomous mode controller
  if (typeof initFireMarshalCompliance === 'function') initFireMarshalCompliance(); // Regulatory NFPA-101 Fire Marshal compliance auditor
  if (typeof initScheduleImporter === 'function') initScheduleImporter(); // Universal dynamic schedule & venue importer
  if (typeof initMorningBriefingQRHub === 'function') initMorningBriefingQRHub(); // 1-Scan Ephemeral QR Onboarding & DELTA Box Offline Mesh
  if (typeof initWhatsAppBroadcastManager === 'function') initWhatsAppBroadcastManager(); // 2-Way WhatsApp Coordinator Broadcast & Ground Bot

  // Custom Node Graph animation loop (sleeps when settled)
  if (typeof wakePhysicsSimulation === 'function') {
    wakePhysicsSimulation();
  } else if (typeof physicsTick === 'function') {
    requestAnimationFrame(physicsTick);
  }
});

// --- TESLA AUTOPILOT AUTONOMOUS MODE CONTROLLER ---
let autopilotModeActive = localStorage.getItem('delta_autopilot_mode') !== 'false'; // Defaults to TRUE!
let activeCountdownSkipFn = null;
let activeCountdownCleanupFn = null;

window.isAutopilotEnabled = function() {
  return autopilotModeActive;
};

window.triggerCountdownSkipKey = function() {
  if (typeof activeCountdownSkipFn === 'function') {
    activeCountdownSkipFn();
    return true;
  }
  return false;
};

window.hideReallocationCountdown = function() {
  if (typeof activeCountdownCleanupFn === 'function') {
    activeCountdownCleanupFn();
  }
};

window.setAutopilotMode = function(enabled) {
  autopilotModeActive = !!enabled;
  localStorage.setItem('delta_autopilot_mode', autopilotModeActive ? 'true' : 'false');
  updateAutopilotUI();
};

function updateAutopilotUI() {
  const pills = document.querySelectorAll('.autopilot-pill, #autopilot-toggle-pill');
  const statusTxts = document.querySelectorAll('.autopilot-status-text, #autopilot-status-text');
  const dots = document.querySelectorAll('.autopilot-indicator-dot, #autopilot-indicator-dot');
  
  pills.forEach(pill => {
    if (autopilotModeActive) {
      pill.classList.add('active');
      pill.classList.remove('manual');
    } else {
      pill.classList.remove('active');
      pill.classList.add('manual');
    }
  });

  statusTxts.forEach(txt => {
    txt.textContent = autopilotModeActive ? 'ENGAGED' : 'CO-PILOT';
  });

  dots.forEach(dot => {
    dot.className = autopilotModeActive ? 'autopilot-indicator-dot pulse' : 'autopilot-indicator-dot paused';
  });
}

function initAutopilotController() {
  const pills = document.querySelectorAll('.autopilot-pill, #autopilot-toggle-pill');
  pills.forEach(pill => {
    pill.addEventListener('click', () => {
      const nextState = !autopilotModeActive;
      fetch('/api/admin/toggle-autopilot', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ enabled: nextState })
      }).then(async res => {
        if (res.status === 401 || res.status === 403) {
          window.setAutopilotMode(autopilotModeActive);
          if (typeof createToast === 'function') createToast('⛔ Access Denied: Administrator role required to change mitigation mode.', 'warning');
          return;
        }
        const data = await res.json().catch(() => ({}));
        const confirmedState = data.autopilotEnabled !== undefined ? !!data.autopilotEnabled : nextState;
        window.setAutopilotMode(confirmedState);
        if (confirmedState) {
          if (typeof playSuccessSfx === 'function') playSuccessSfx();
          if (typeof createToast === 'function') createToast('⚡ AUTOMATED MITIGATION ENABLED: Conflicts will resolve automatically.', 'success');
        } else {
          if (typeof createToast === 'function') createToast('🕹️ MANUAL REVIEW ENABLED: Confirmation required before reallocating rooms.', 'info');
        }
      }).catch(() => {});
    });
  });

  updateAutopilotUI();
}

window.showAutopilotResolutionHUD = function(conflictText, destText) {
  let hud = document.getElementById('tesla-autopilot-hud');
  if (!hud) {
    hud = document.createElement('div');
    hud.id = 'tesla-autopilot-hud';
    hud.className = 'tesla-autopilot-hud';
    document.body.appendChild(hud);
  }

  hud.innerHTML = `
    <div class="hud-badge">⚡ AUTOMATED MITIGATION • SCHEDULE RESOLVED</div>
    <div class="hud-conflict">${typeof escapeHtml === 'function' ? escapeHtml(conflictText) : conflictText}</div>
    <div class="hud-arrow">➔</div>
    <div class="hud-dest">${typeof escapeHtml === 'function' ? escapeHtml(destText) : destText}</div>
    <div class="hud-time">Resolved in <span class="latency">12ms</span> • Notifications sent to coordinators</div>
  `;

  hud.classList.remove('active');
  void hud.offsetWidth; // Force Reflow
  hud.classList.add('active');

  if (typeof playSuccessSfx === 'function') playSuccessSfx();

  setTimeout(() => {
    if (hud) hud.classList.remove('active');
  }, 4800);
};

function getLocalDateStr(d = new Date()) {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function initDatePicker() {
  const datePicker = document.getElementById('schedule-date-picker');
  if (!datePicker) return;

  // Initialize dynamic date to today's local date or active server date
  const todayStr = (graphState && graphState.activeDate) || getLocalDateStr();
  datePicker.value = todayStr;
  datePicker.min = todayStr; // Prevent selecting historical archived past dates

  datePicker.addEventListener('change', (e) => {
    let selectedDate = e.target.value;
    if (selectedDate < todayStr) {
      selectedDate = todayStr;
      datePicker.value = todayStr;
      createToast(`⚠️ Past events are archived. Showing latest active day (${todayStr}).`, 'info');
    } else {
      createToast(`📅 Switching schedule matrix view to ${selectedDate}...`, 'info');
    }
    
    fetch('/api/schedule/set-date', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: selectedDate })
    })
    .then(res => res.json())
    .then(data => {
      if (data.success && data.schedule) {
        if (graphState) graphState.activeDate = data.activeDate;
        scheduleState = data.schedule;
        renderScheduleGrid();
        if (typeof rebuildGraphData === 'function') rebuildGraphData();
      }
    })
    .catch(err => console.error('Date change fetch failed:', err));
  });
}

function initDynamicClockAndDate() {
  function tick() {
    const now = new Date();
    const dateOpts = { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' };
    const dateStr = now.toLocaleDateString('en-US', dateOpts);
    const timeStr = now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true });

    document.querySelectorAll('#live-dynamic-date, .live-dynamic-date').forEach(el => {
      el.textContent = dateStr;
    });

    document.querySelectorAll('#live-dynamic-time, .live-dynamic-time').forEach(el => {
      el.textContent = timeStr;
    });

    updateActiveSlotIndicator(now);
  }

  tick();
  setInterval(tick, 1000);
}

function updateActiveSlotIndicator(now) {
  const hours = now.getHours() + now.getMinutes() / 60;
  let activeSlot = null;
  if (hours >= 9.5 && hours < 10.75) activeSlot = 'slot-1';
  else if (hours >= 11.0 && hours < 12.25) activeSlot = 'slot-2';
  else if (hours >= 13.5 && hours < 14.75) activeSlot = 'slot-3';
  else if (hours >= 15.0 && hours < 16.25) activeSlot = 'slot-4';

  const slotMap = {
    'slot-1': { id: 'th-slot-1', baseText: '09:30 AM' },
    'slot-2': { id: 'th-slot-2', baseText: '11:00 AM' },
    'slot-3': { id: 'th-slot-3', baseText: '01:30 PM' },
    'slot-4': { id: 'th-slot-4', baseText: '03:00 PM' }
  };

  for (const sId in slotMap) {
    const th = document.getElementById(slotMap[sId].id);
    if (!th) continue;
    if (sId === activeSlot) {
      if (!th.dataset.isLive) {
        th.dataset.isLive = 'true';
        th.innerHTML = `${slotMap[sId].baseText} <span class="slot-live-badge" style="background:#ef4444; color:#fff; font-size:0.65rem; padding:2px 6px; border-radius:10px; margin-left:4px; font-weight:800; border:1px solid #000; box-shadow:1px 1px 0px #000;">🔴 LIVE</span>`;
        th.style.background = '#fef2f2';
        th.style.borderBottom = '3px solid #ef4444';
      }
    } else {
      if (th.dataset.isLive) {
        delete th.dataset.isLive;
        th.textContent = slotMap[sId].baseText;
        th.style.background = '';
        th.style.borderBottom = '';
      }
    }
  }
}

// --- CORE FORMS HANDLERS ---

function populateForms() {
  if (!graphState || typeof graphState !== 'object') return;
  const speakerSelect = document.getElementById('select-speaker');
  const topicSelect = document.getElementById('select-topic');

  if (!speakerSelect || !topicSelect) return;

  const prevSpeakerVal = speakerSelect.value;
  const prevTopicVal = topicSelect.value;

  speakerSelect.innerHTML = '';
  topicSelect.innerHTML = '';

  const speakers = graphState.speakers || {};
  for (const id in speakers) {
    const s = speakers[id];
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = `${s.avatar} ${s.name} (${s.role})`;
    speakerSelect.appendChild(opt);
  }

  const topics = graphState.topics || {};
  for (const id in topics) {
    const t = topics[id];
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = (t.title || id).substring(0, 45) + '...';
    topicSelect.appendChild(opt);
  }

  if (prevSpeakerVal) speakerSelect.value = prevSpeakerVal;
  if (prevTopicVal) topicSelect.value = prevTopicVal;
}

function initFormListeners() {
  const btnDelay = document.getElementById('btn-trigger-delay');
  const btnSurge = document.getElementById('btn-trigger-surge');

  if (btnDelay) {
    btnDelay.addEventListener('click', () => {
      const spEl = document.getElementById('select-speaker');
      const delEl = document.getElementById('select-delay');
      const speakerId = spEl ? spEl.value : 'speaker-1';
      const delayMinutes = delEl ? delEl.value : '15';
      
      appendLog(`[SYSTEM] Speaker schedule contingency: Speaker ${speakerId} delayed by ${delayMinutes} mins...`, 'system');
      
      fetch('/api/simulate/delay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speakerId, delayMinutes, autoShift: true })
      })
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      })
      .then(data => {
        if (data.swarmChat) renderSwarmChat(data.swarmChat);
        if (data.logs) data.logs.forEach(l => appendLog(l, l.includes('[CONFLICT]') ? 'conflict' : l.includes('[Action]') ? 'action' : 'system'));
        if (data.hasConflict && data.schedule) {
          previousSchedule = scheduleState ? JSON.parse(JSON.stringify(scheduleState)) : null;
          graphState = data.graph || graphState;
          scheduleState = data.schedule;
          renderScheduleGrid();
          if (typeof rebuildGraphData === 'function') rebuildGraphData();
          if (typeof updateCounters === 'function') updateCounters();
          if (typeof window.showAutopilotResolutionHUD === 'function') {
            window.showAutopilotResolutionHUD(data.conflictReason, data.destinationTarget);
          }
          createToast('✨ Self-Healing complete: Talk node redirected automatically!', 'success');
          if (typeof highlightHealedDestination === 'function') {
            requestAnimationFrame(() => highlightHealedDestination(data.destinationTarget, data.schedule));
          }
        }
      })
      .catch(err => {
        console.error(err);
        appendLog(`[ERROR] Delay contingency failed: ${err.message}`, 'conflict');
        createToast(`Failed to execute delay contingency: ${err.message}`, 'warning');
      });
    });
  }

  if (btnSurge) {
    btnSurge.addEventListener('click', () => {
      const topEl = document.getElementById('select-topic');
      const surgeEl = document.getElementById('input-surge-count');
      const topicId = topEl ? topEl.value : 'topic-1';
      const interestCount = surgeEl ? surgeEl.value : '300';

      appendLog(`[SYSTEM] Capacity surge detected: Talk ${topicId} increased to ${interestCount} attendees...`, 'system');

      fetch('/api/simulate/capacity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topicId, interestCount, autoShift: true })
      })
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      })
      .then(data => {
        if (data.swarmChat) renderSwarmChat(data.swarmChat);
        if (data.logs) data.logs.forEach(l => appendLog(l, l.includes('[CONFLICT]') ? 'conflict' : l.includes('[Action]') ? 'action' : 'system'));
        if (data.hasConflict && data.schedule) {
          previousSchedule = scheduleState ? JSON.parse(JSON.stringify(scheduleState)) : null;
          graphState = data.graph || graphState;
          scheduleState = data.schedule;
          renderScheduleGrid();
          if (typeof rebuildGraphData === 'function') rebuildGraphData();
          if (typeof updateCounters === 'function') updateCounters();
          if (typeof window.showAutopilotResolutionHUD === 'function') {
            window.showAutopilotResolutionHUD(data.conflictReason, data.destinationTarget);
          }
          createToast('✨ Self-Healing complete: Talk node redirected automatically!', 'success');
          if (typeof highlightHealedDestination === 'function') {
            requestAnimationFrame(() => highlightHealedDestination(data.destinationTarget, data.schedule));
          }
        }
      })
      .catch(err => {
        console.error(err);
        appendLog(`[ERROR] Capacity surge failed: ${err.message}`, 'conflict');
        createToast(`Failed to trigger capacity surge: ${err.message}`, 'warning');
      });
    });
  }
}

// --- LOG CONSOLE FILTERS & SEARCH CONTROL ---

function initLogConsoleControls() {
  const searchInput = document.getElementById('log-search');
  const filterSelect = document.getElementById('log-filter');
  const btnClear = document.getElementById('btn-clear-logs');

  if (!searchInput || !filterSelect || !btnClear) return;

  searchInput.addEventListener('keyup', applyLogFilters);
  filterSelect.addEventListener('change', applyLogFilters);

  btnClear.addEventListener('click', () => {
    document.getElementById('agent-logs').innerHTML = '';
    appendLog('[SYSTEM] Console buffer cleared.', 'system');
  });
}

function applyLogFilters() {
  const query = document.getElementById('log-search').value.toLowerCase();
  const filterVal = document.getElementById('log-filter').value;
  const lines = document.getElementById('agent-logs').getElementsByClassName('log-line');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const text = line.textContent.toLowerCase();
    
    let matchesQuery = text.includes(query);
    let matchesFilter = true;

    if (filterVal === 'conflict') {
      matchesFilter = line.classList.contains('conflict');
    } else if (filterVal === 'action') {
      matchesFilter = line.classList.contains('action');
    } else if (filterVal === 'success') {
      matchesFilter = line.classList.contains('success');
    }

    if (matchesQuery && matchesFilter) {
      line.style.display = 'block';
    } else {
      line.style.display = 'none';
    }
  }
}

// --- UTILITIES AND NOTIFICATIONS ---

function initResetButton() {
  const btnReset = document.getElementById('btn-reset-db');
  if (btnReset) {
    btnReset.addEventListener('click', () => {
      createToast('🔄 Resetting schedule layout to normal baseline...', 'info');
      fetch('/api/reset', { method: 'POST' })
      .then(res => res.json())
      .then(data => {
        if (data.success && data.schedule) {
          scheduleState = data.schedule;
          graphState = data.graph;
          renderScheduleGrid();
          if (typeof rebuildGraphData === 'function') rebuildGraphData();
          if (typeof updateCounters === 'function') updateCounters();
          createToast('✨ Schedule reset to normal status!', 'success');

          const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
          renderSwarmChat([
            { sender: 'Liaison Agent', avatar: '🗣️', text: 'Telemetry Reset: Conference schedule returned to baseline configuration.', time: timeStr },
            { sender: 'Scheduler Agent', avatar: '⏱️', text: 'All 3 tracks aligned to initial timeline with zero conflicts.', time: timeStr },
            { sender: 'Logistics Agent', avatar: '🏛️', text: 'Stage facilities and hall occupancy re-calibrated.', time: timeStr },
            { sender: 'Marketing Agent', avatar: '📢', text: 'iCal sync feed synchronized with default conference timetable.', time: timeStr }
          ]);
        }
      });
    });
  }

  const btnMass = document.getElementById('btn-mass-disruption');
  if (btnMass) {
    btnMass.addEventListener('click', () => {
      createToast('🔥 Injecting catastrophic multi-speaker clash test case...', 'warning');
      appendLog('[DEMO TEST] Initiating multi-hall catastrophic disruption scenario...', 'conflict');
      fetch('/api/sim/mass-disruption', { method: 'POST' })
      .then(async res => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        return data;
      })
      .then(data => {
        if (data.success && data.steps && data.steps.length > 0) {
          const allLogs = data.steps.flatMap(s => s.logs || []);
          const allSwarm = data.steps.flatMap(s => s.swarmChat || []);
          if (allSwarm.length) renderSwarmChat(allSwarm);
          allLogs.forEach(log => {
            let logType = 'system';
            if (log.includes('[CONFLICT]') || log.includes('CLASH')) logType = 'conflict';
            else if (log.includes('[Action]')) logType = 'action';
            else if (log.includes('Audit clean')) logType = 'success';
            appendLog(log, logType);
          });

          const lastStep = data.steps[data.steps.length - 1];
          previousSchedule = scheduleState ? JSON.parse(JSON.stringify(scheduleState)) : null;
          scheduleState = data.finalSchedule || lastStep.healedSchedule;
          graphState = data.finalGraph || lastStep.graph || graphState;
          renderScheduleGrid();
          if (typeof rebuildGraphData === 'function') rebuildGraphData();
          if (typeof updateCounters === 'function') updateCounters();
          if (typeof window.syncAdminDashboard === 'function') {
            window.syncAdminDashboard({ schedule: scheduleState, graph: graphState });
          }
          if (typeof window.showAutopilotResolutionHUD === 'function') {
            window.showAutopilotResolutionHUD(lastStep.conflictReason, lastStep.destinationTarget);
          }
          if (typeof highlightHealedDestination === 'function') {
            requestAnimationFrame(() => highlightHealedDestination(lastStep.destinationTarget, scheduleState));
          }
          createToast('🎉 Multi-Hall Catastrophic Disruption Resolved & Auto-Shifted!', 'success');
        }
      })
      .catch(err => {
        console.error(err);
        appendLog(`[ERROR] Mass disruption failed: ${err.message}`, 'conflict');
        createToast(`Mass disruption failed: ${err.message}`, 'warning');
      });
    });
  }
}

function appendLog(message, type = 'system') {
  const logsContainer = document.getElementById('agent-logs');
  if (!logsContainer) return;
  const line = document.createElement('div');
  line.className = `log-line ${type}`;
  
  const time = new Date().toLocaleTimeString();
  line.innerHTML = `<span style="color:#555;">[${time}]</span> ${message}`;
  
  logsContainer.appendChild(line);
  
  // Update Live Attendee Feed location & alert stream
  updateAttendeeFeed(message);

  // Auto scroll to bottom
  logsContainer.scrollTop = logsContainer.scrollHeight;
}

function updateCounters() {
  if (!graphState) return;

  const totalSpeakers = Object.keys(graphState.speakers).length;
  let delayCount = 0;
  
  for (const id in graphState.speakers) {
    if (graphState.speakers[id].delay > 0) {
      delayCount++;
    }
  }

  const elSpeakers = document.getElementById('active-speakers-count');
  const elDelays = document.getElementById('system-delays-count');
  
  if (elSpeakers) elSpeakers.textContent = `${totalSpeakers} Active Speakers`;
  if (elDelays) elDelays.textContent = `${delayCount} Delay Event${delayCount === 1 ? '' : 's'} Logged`;

  // Dynamically render speaker pills in #speaker-pills-container
  const pillsContainer = document.getElementById('speaker-pills-container');
  if (pillsContainer && graphState.speakers) {
    pillsContainer.innerHTML = '';
    const colorClasses = ['blue', 'green', 'yellow'];
    let idx = 0;

    for (const id in graphState.speakers) {
      const s = graphState.speakers[id];
      const pill = document.createElement('span');
      const isDelayed = s.delay > 0;
      const colorClass = colorClasses[idx % colorClasses.length];
      idx++;

      pill.className = `circle-speaker ${colorClass}`;
      if (isDelayed) {
        pill.style.backgroundColor = 'var(--google-red-light, #fee2e2)';
        pill.style.borderColor = 'var(--google-red, #ea4335)';
        pill.style.color = '#c5221f';
        pill.title = `${s.name} (${s.role || 'Speaker'}) — ⚠️ Delayed +${s.delay}m`;
      } else {
        pill.title = `${s.name} (${s.role || 'Speaker'}) — ✅ On Schedule`;
      }

      // Calculate 2-letter clean initials
      const cleanName = (s.name || '').replace(/^(Dr\.|Prof\.|Mr\.|Ms\.|Mrs\.)\s+/i, '').trim();
      const parts = cleanName.split(/\s+/);
      const initials = parts.length >= 2 
        ? `${parts[0][0]}.${parts[parts.length - 1][0]}`.toUpperCase()
        : cleanName.substring(0, 2).toUpperCase();

      pill.textContent = initials || '??';
      pillsContainer.appendChild(pill);
    }
  }
}


function renderSwarmChat(chatArray) {
  const chatBox = document.getElementById('swarm-chat-messages');
  if (!chatBox || !chatArray) return;

  chatArray.forEach(msg => {
    const bubble = document.createElement('div');
    
    let senderClass = 'system';
    if (msg.sender.includes('Liaison')) senderClass = 'liaison';
    else if (msg.sender.includes('Scheduler')) senderClass = 'scheduler';
    else if (msg.sender.includes('Logistics')) senderClass = 'logistics';
    else if (msg.sender.includes('Marketing')) senderClass = 'marketing';

    bubble.className = `chat-bubble ${senderClass}`;
    bubble.innerHTML = `
      <span class="chat-time">${msg.time}</span>
      <span class="chat-sender">${msg.avatar} ${msg.sender}</span>
      <span class="chat-text">${msg.text}</span>
    `;

    chatBox.appendChild(bubble);
  });

  chatBox.parentElement.scrollTop = chatBox.parentElement.scrollHeight;
}

function updateAttendeeFeed(logMessage) {
  const ticker = document.getElementById('sentiment-ticker-box');
  if (!ticker) return;

  const item = document.createElement('div');
  item.className = 'ticker-item';
  
  let author = '@conference_attendee';
  if (logMessage.includes('Lovelace Suite')) author = '@lovelace_session';
  else if (logMessage.includes('delayed')) author = '@flight_tracker';
  
  item.textContent = `"${logMessage}" - ${author}`;
  
  ticker.innerHTML = '';
  ticker.appendChild(item);
}

function triggerConfetti() {
  // Confetti particles removed
}

function createToast(message, type = 'info') {
  const container = document.getElementById('toast-container');
  if (!container) return;

  // Prevent duplicate toast spam
  const existing = Array.from(container.children).some(child => child.textContent.includes(message));
  if (existing) return;

  // Enforce maximum 3 concurrent toasts
  while (container.children.length >= 3) {
    container.removeChild(container.firstChild);
  }
  
  const toast = document.createElement('div');
  toast.className = `toast-card ${type}`;
  
  let icon = 'ℹ️';
  if (type === 'success') icon = '✅';
  else if (type === 'warning') icon = '⚠️';
  else if (type === 'conflict') icon = '🔥';

  toast.innerHTML = `
    <span style="font-size:1.1rem; line-height:1;">${icon}</span>
    <span style="font-family:var(--font-mono, monospace); font-size:0.78rem; font-weight:700; flex-grow:1; word-break:break-word;">${message}</span>
    <span style="font-weight:800; font-size:1rem; opacity:0.6; padding-left:6px;" onclick="this.parentElement.remove()">&times;</span>
  `;

  container.appendChild(toast);

  setTimeout(() => {
    toast.style.transition = 'all 0.35s ease';
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(15px)';
    setTimeout(() => {
      if (toast.parentElement) toast.remove();
    }, 380);
  }, 4200);
}

function showPushAlert(message) {
  if (!message) return;
  if (window.DeltaAlertManager) {
    window.DeltaAlertManager.enqueuePushAlert(message);
    return;
  }
  const alertOverlay = document.getElementById('push-alert');
  const alertMsg = document.getElementById('push-message');
  if (alertOverlay && alertMsg) {
    alertMsg.textContent = message;
    alertOverlay.style.display = 'flex';
  }
}

// ==========================================
// QUALITY OF LIFE (QoL) SUITE & AUDIO SYNTH
// ==========================================

let audioCtx = null;
let sfxEnabled = localStorage.getItem('delta_sfx_enabled') !== 'false'; // default true

function getAudioContext() {
  if (!audioCtx) {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (AudioContext) {
      audioCtx = new AudioContext();
    }
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playTone(freq, duration, type = 'sine', gainVal = 0.15) {
  if (!sfxEnabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(gainVal, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (e) {
    // Suppress audio autoplay restrictions before gesture
  }
}

function playAlertSfx() {
  if (!sfxEnabled) return;
  try {
    playTone(587.33, 0.22, 'triangle', 0.18); // D5
    setTimeout(() => playTone(880, 0.32, 'triangle', 0.22), 110); // A5
  } catch (e) {}
}

function playTickSfx() {
  if (!sfxEnabled) return;
  try {
    playTone(950, 0.04, 'sine', 0.12);
  } catch (e) {}
}

function playSuccessSfx() {
  if (!sfxEnabled) return;
  try {
    playTone(523.25, 0.16, 'triangle', 0.14); // C5
    setTimeout(() => playTone(659.25, 0.16, 'triangle', 0.16), 80); // E5
    setTimeout(() => playTone(783.99, 0.28, 'triangle', 0.2), 160); // G5
  } catch (e) {}
}

function initSoundEffects() {
  const btnSound = document.getElementById('btn-sound-toggle');
  if (!btnSound) return;

  const updateBtn = () => {
    btnSound.textContent = sfxEnabled ? '🔊 SFX: ON' : '🔇 SFX: OFF';
    btnSound.classList.toggle('btn-yellow', sfxEnabled);
    btnSound.classList.toggle('btn-white', !sfxEnabled);
  };

  updateBtn();

  btnSound.addEventListener('click', () => {
    sfxEnabled = !sfxEnabled;
    localStorage.setItem('delta_sfx_enabled', sfxEnabled ? 'true' : 'false');
    updateBtn();
    if (sfxEnabled) {
      playSuccessSfx();
      createToast('🔊 Audio feedback enabled.', 'info');
    } else {
      if (typeof window.stopAllVoices === 'function') {
        window.stopAllVoices();
      }
      createToast('🔇 Audio feedback muted (All voices stopped).', 'info');
    }
  });
}

function initSwarmAndMascotToggles() {
  const btnSwarm = document.getElementById('btn-swarm-intro-toggle');
  const lblSwarm = document.getElementById('lbl-swarm-intro');
  const btnReplay = document.getElementById('btn-replay-swarm-intro');
  const btnMascot = document.getElementById('btn-mascot-toggle');
  const lblMascot = document.getElementById('lbl-mascot-toggle');

  if (btnSwarm && lblSwarm) {
    const isSwarmOn = localStorage.getItem('delta_swarm_intro') !== 'false';
    lblSwarm.textContent = isSwarmOn ? 'Swarm Intro: ON' : 'Swarm Intro: OFF';
    btnSwarm.classList.toggle('btn-yellow', isSwarmOn);
    btnSwarm.classList.toggle('btn-white', !isSwarmOn);

    btnSwarm.addEventListener('click', () => {
      const cur = localStorage.getItem('delta_swarm_intro') !== 'false';
      const next = !cur;
      localStorage.setItem('delta_swarm_intro', next ? 'true' : 'false');
      lblSwarm.textContent = next ? 'Swarm Intro: ON' : 'Swarm Intro: OFF';
      btnSwarm.classList.toggle('btn-yellow', next);
      btnSwarm.classList.toggle('btn-white', !next);
      if (typeof createToast === 'function') {
        createToast(next ? '🎬 Swarm Intro Movie will play on refresh.' : '⚡ Swarm Intro Movie disabled on refresh.', 'info');
      }
    });
  }

  if (btnReplay) {
    btnReplay.addEventListener('click', () => {
      if (typeof window.replaySwarmIntro === 'function') {
        window.replaySwarmIntro();
      } else if (window.__swarmRebuild && typeof window.__swarmRebuild.start === 'function') {
        window.__swarmRebuild.start();
      }
    });
  }

  if (btnMascot && lblMascot) {
    const isMascotOn = localStorage.getItem('delta_mascot_enabled') !== 'false';
    lblMascot.textContent = isMascotOn ? 'AI Mascot: ON' : 'AI Mascot: OFF';
    btnMascot.classList.toggle('btn-yellow', isMascotOn);
    btnMascot.classList.toggle('btn-white', !isMascotOn);

    btnMascot.addEventListener('click', () => {
      if (window.deltaMascot && typeof window.deltaMascot.toggle === 'function') {
        const active = window.deltaMascot.toggle();
        lblMascot.textContent = active ? 'AI Mascot: ON' : 'AI Mascot: OFF';
        btnMascot.classList.toggle('btn-yellow', active);
        btnMascot.classList.toggle('btn-white', !active);
        if (typeof createToast === 'function') {
          createToast(active ? '🤖 2D AI Mascot Aero online!' : '🤖 2D AI Mascot hidden.', 'info');
        }
      }
    });
  }
}

function triggerReallocationCountdown(conflictReason, destinationTarget, onComplete, options = {}) {
  const modal = document.getElementById('reallocation-countdown-modal');
  const card = modal ? modal.querySelector('.reallocation-modal-card') : null;
  const elReason = document.getElementById('reallocation-conflict-text');
  const elDest = document.getElementById('reallocation-destination-text');
  const elNum = document.getElementById('reallocation-countdown-number');
  const elProgress = document.getElementById('reallocation-progress-bar');
  const btnApprove = document.getElementById('btn-skip-countdown');
  const btnPause = document.getElementById('btn-pause-countdown');
  const btnAbort = document.getElementById('btn-abort-countdown');

  if (!modal || !elReason || !elDest || !elNum || !elProgress) {
    if (typeof onComplete === 'function') onComplete();
    return;
  }

  // Prevent restarting countdown unless forceReplace requested
  if (!modal.classList.contains('hidden')) {
    if (options.forceReplace && typeof activeCountdownCleanupFn === 'function') {
      activeCountdownCleanupFn();
    } else {
      return;
    }
  }

  elReason.textContent = conflictReason || '🚨 Self-Healing Audit: Operational constraint violation detected.';
  elDest.textContent = destinationTarget || '📍 Reallocating talk node to optimal venue hall and time slot.';
  
  const TOTAL_SECONDS = 15;
  let seconds = TOTAL_SECONDS;
  let isPaused = false;
  let hasCompleted = false;

  elNum.textContent = seconds.toString();
  elProgress.style.transition = 'none';
  elProgress.style.width = '0%';
  modal.classList.remove('hidden');
  document.body.classList.add('self-healing-active');

  playAlertSfx();

  modal.classList.remove('dramatic-alarm');
  if (card) card.classList.remove('dramatic-shake');
  void modal.offsetWidth; // Force reflow
  modal.classList.add('dramatic-alarm');
  if (card) card.classList.add('dramatic-shake');

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      elProgress.style.transition = `width ${TOTAL_SECONDS}s linear`;
      elProgress.style.width = '100%';
    });
  });

  const recordSupervisorDecision = (decision, rationale) => {
    fetch('/api/audit/supervisor-action', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actionId: `ACT_REALLOC_${Date.now()}`,
        decision,
        rationale: rationale || conflictReason,
        overriddenBy: 'Facility Safety Director',
        targetZone: destinationTarget
      })
    }).catch(() => {});
  };

  const finishCountdown = (decision = 'AUTO_DISPATCHED') => {
    if (hasCompleted) return;
    hasCompleted = true;
    clearInterval(timer);
    activeCountdownSkipFn = null;
    activeCountdownCleanupFn = null;

    recordSupervisorDecision(decision);

    elNum.textContent = '0';
    elProgress.style.transition = 'width 0.15s ease';
    elProgress.style.width = '100%';

    playSuccessSfx();

    setTimeout(() => {
      modal.classList.add('hidden');
      document.body.classList.remove('self-healing-active');
      modal.classList.remove('dramatic-alarm');
      if (card) card.classList.remove('dramatic-shake');
      if (typeof onComplete === 'function') onComplete();
    }, 280);
  };

  const abortAction = () => {
    if (hasCompleted) return;
    hasCompleted = true;
    clearInterval(timer);
    activeCountdownSkipFn = null;
    activeCountdownCleanupFn = null;

    recordSupervisorDecision('ABORTED_BY_DIRECTOR', `Action vetoed manually by Facility Director: ${conflictReason}`);

    modal.classList.add('hidden');
    document.body.classList.remove('self-healing-active');
    modal.classList.remove('dramatic-alarm');
    if (card) card.classList.remove('dramatic-shake');

    if (typeof options.onAbort === 'function') options.onAbort();
    if (typeof createToast === 'function') {
      createToast('⛔ Autonomous action vetoed by Facility Director. Action aborted & logged to legal audit trail.', 'warning');
    }
  };

  activeCountdownCleanupFn = () => {
    hasCompleted = true;
    clearInterval(timer);
    activeCountdownSkipFn = null;
    activeCountdownCleanupFn = null;
    modal.classList.add('hidden');
    document.body.classList.remove('self-healing-active');
    modal.classList.remove('dramatic-alarm');
    if (card) card.classList.remove('dramatic-shake');
  };

  const togglePause = () => {
    isPaused = !isPaused;
    if (isPaused) {
      elProgress.style.transition = 'none';
      if (btnPause) {
        btnPause.textContent = '▶️ RESUME SLA TIMER';
        btnPause.classList.add('btn-green');
        btnPause.classList.remove('btn-yellow');
      }
      if (typeof createToast === 'function') {
        createToast('⏸️ Reallocation SLA timer paused for manual review.', 'info');
      }
    } else {
      elProgress.style.transition = `width ${seconds}s linear`;
      elProgress.style.width = '100%';
      if (btnPause) {
        btnPause.textContent = '⏸️ HOLD FOR REVIEW';
        btnPause.classList.add('btn-yellow');
        btnPause.classList.remove('btn-green');
      }
    }
  };

  activeCountdownSkipFn = () => finishCountdown('APPROVED');

  if (btnApprove) {
    btnApprove.onclick = () => finishCountdown('APPROVED');
  }
  if (btnPause) {
    btnPause.onclick = togglePause;
  }
  if (btnAbort) {
    btnAbort.onclick = abortAction;
  }

  const timer = setInterval(() => {
    if (isPaused) return;
    seconds--;
    if (seconds > 0) {
      elNum.textContent = seconds.toString();
      elNum.classList.add('tick');
      playTickSfx();
      setTimeout(() => elNum.classList.remove('tick'), 250);
    } else {
      finishCountdown('AUTO_DISPATCHED');
    }
  }, 1000);
}

window.triggerReallocationCountdown = triggerReallocationCountdown;

// --- CELL DESTINATION HIGHLIGHT ANIMATION ---
function highlightHealedDestination(destinationTarget, newSchedule) {
  let targetTd = null;

  // First attempt: find cell whose session changed between previousSchedule and newSchedule
  if (previousSchedule && newSchedule) {
    for (const sId in newSchedule) {
      for (const hId in newSchedule[sId]) {
        if (newSchedule[sId][hId] && (!previousSchedule[sId] || previousSchedule[sId][hId] !== newSchedule[sId][hId])) {
          targetTd = document.querySelector(`td[data-hall-id="${hId}"][data-slot-id="${sId}"]`);
          break;
        }
      }
      if (targetTd) break;
    }
  }

  // Fallback attempt: match hall name & slot from destinationTarget text
  if (!targetTd && graphState && destinationTarget) {
    for (const hId in graphState.halls) {
      const hall = graphState.halls[hId];
      if (destinationTarget.toLowerCase().includes(hall.name.toLowerCase())) {
        for (const sId in graphState.slots) {
          const slot = graphState.slots[sId];
          if (
            destinationTarget.toLowerCase().includes(sId.toLowerCase()) ||
            destinationTarget.toLowerCase().includes(slot.time.toLowerCase())
          ) {
            targetTd = document.querySelector(`td[data-hall-id="${hId}"][data-slot-id="${sId}"]`);
            break;
          }
        }
        if (!targetTd) {
          targetTd = document.querySelector(`td[data-hall-id="${hId}"][data-slot-id]`);
        }
        break;
      }
    }
  }

  if (targetTd) {
    targetTd.classList.remove('cell-healed-highlight');
    void targetTd.offsetWidth; // Force reflow
    targetTd.classList.add('cell-healed-highlight');
    setTimeout(() => targetTd.classList.remove('cell-healed-highlight'), 3200);
  }
}

window.highlightHealedDestination = highlightHealedDestination;

// --- KEYBOARD SHORTCUTS CONTROLLER ---
function initKeyboardShortcuts() {
  const shortcutsModal = document.getElementById('shortcuts-modal');
  const btnOpenShortcuts = document.getElementById('btn-shortcuts-modal');
  const btnCloseShortcuts = document.getElementById('btn-close-shortcuts');

  const toggleModal = (show) => {
    if (!shortcutsModal) return;
    if (typeof show === 'boolean') {
      shortcutsModal.classList.toggle('hidden', !show);
    } else {
      shortcutsModal.classList.toggle('hidden');
    }
  };

  if (btnOpenShortcuts) {
    btnOpenShortcuts.addEventListener('click', () => toggleModal(true));
  }
  if (btnCloseShortcuts) {
    btnCloseShortcuts.addEventListener('click', () => toggleModal(false));
  }
  if (shortcutsModal) {
    shortcutsModal.addEventListener('click', (e) => {
      if (e.target === shortcutsModal) toggleModal(false);
    });
  }

  window.addEventListener('keydown', (e) => {
    // If active countdown is showing, Space or Escape immediately skips countdown
    if (activeCountdownSkipFn && (e.code === 'Space' || e.key === 'Escape')) {
      e.preventDefault();
      activeCountdownSkipFn();
      return;
    }

    // Don't trigger hotkeys when focused on inputs / textareas / selects
    const tag = e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      if (e.key === 'Escape') {
        e.target.blur();
      }
      return;
    }

    if (e.key === '?' || (e.shiftKey && e.key === '/')) {
      e.preventDefault();
      toggleModal();
      return;
    }

    if (e.key === 'Escape' && shortcutsModal && !shortcutsModal.classList.contains('hidden')) {
      toggleModal(false);
      return;
    }

    const key = e.key.toLowerCase();
    if (key === 'r') {
      const btn = document.getElementById('btn-reset-db');
      if (btn) btn.click();
    } else if (key === 'd') {
      const btn = document.getElementById('btn-trigger-delay');
      if (btn) btn.click();
    } else if (key === 's') {
      const btn = document.getElementById('btn-trigger-surge');
      if (btn) btn.click();
    } else if (key === 'm') {
      const btn = document.getElementById('btn-mass-disruption');
      if (btn) btn.click();
    } else if (key === 'c') {
      const iCalUrl = `${window.location.origin}/api/ical`;
      navigator.clipboard.writeText(iCalUrl)
        .then(() => {
          playSuccessSfx();
          createToast('📋 Live iCal feed URL copied to clipboard!', 'success');
        })
        .catch(() => createToast(`Live feed: ${iCalUrl}`, 'info'));
    }
  });
}

// --- UNIFIED SCENARIO & STRESS LAB DRAWER CONTROLLER ---
function initScenarioLabDrawer() {
  const drawer = document.getElementById('scenario-lab-drawer');
  const btnClose = document.getElementById('btn-close-scenario-lab');
  const triggerBtns = [
    document.getElementById('btn-open-scenario-lab'),
    document.getElementById('btn-open-scenario-hub'),
    document.getElementById('btn-open-lab-console')
  ];

  if (!drawer) return;

  const openDrawer = () => {
    drawer.classList.remove('hidden');
    playTickSfx();
  };

  const closeDrawer = () => {
    drawer.classList.add('hidden');
  };

  triggerBtns.forEach(btn => {
    if (btn) btn.addEventListener('click', openDrawer);
  });

  if (btnClose) {
    btnClose.addEventListener('click', closeDrawer);
  }

  drawer.addEventListener('click', (e) => {
    if (e.target === drawer) closeDrawer();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !drawer.classList.contains('hidden')) {
      closeDrawer();
    }
  });
}

// --- LIVE SCHEDULE MATRIX REAL-TIME TALK FILTER ---
function applyMatrixSearch() {
  const searchInput = document.getElementById('matrix-search-input');
  if (!searchInput) return;
  const q = searchInput.value.trim().toLowerCase();

  const blocks = document.querySelectorAll('.schedule-block:not(.empty)');
  blocks.forEach(block => {
    if (!q) {
      block.classList.remove('search-match', 'search-dimmed');
      return;
    }

    const text = block.textContent.toLowerCase();
    const topicId = block.getAttribute('data-topic-id');
    const topic = graphState?.topics?.[topicId];
    const speaker = topic ? graphState?.speakers?.[topic.speakerId] : null;

    let match = text.includes(q);
    if (topic && topic.tags && topic.tags.some(tag => tag.toLowerCase().includes(q))) {
      match = true;
    }
    if (speaker && speaker.role && speaker.role.toLowerCase().includes(q)) {
      match = true;
    }

    if (match) {
      block.classList.add('search-match');
      block.classList.remove('search-dimmed');
    } else {
      block.classList.remove('search-match');
      block.classList.add('search-dimmed');
    }
  });
}

window.applyMatrixSearch = applyMatrixSearch;

function initMatrixSearch() {
  const searchInput = document.getElementById('matrix-search-input');
  if (!searchInput) return;
  searchInput.addEventListener('input', applyMatrixSearch);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      searchInput.value = '';
      applyMatrixSearch();
      searchInput.blur();
    }
  });
}

// --- SWARM NEGOTIATION TRANSCRIPT COPY HANDLER ---
function initSwarmCopy() {
  const btn = document.getElementById('btn-copy-swarm');
  if (!btn) return;

  btn.addEventListener('click', () => {
    const bubbles = document.querySelectorAll('#swarm-chat-messages .chat-bubble');
    if (!bubbles.length) {
      createToast('No dialogue to copy yet.', 'info');
      return;
    }

    let transcript = '### DELTA Engine - Swarm Negotiation Transcript\n';
    transcript += `Generated at: ${new Date().toLocaleString()}\n\n`;

    bubbles.forEach(bubble => {
      const sender = bubble.querySelector('.chat-sender')?.textContent.trim() || 'Agent';
      const text = bubble.querySelector('.chat-text')?.textContent.trim() || '';
      const time = bubble.querySelector('.chat-time')?.textContent.trim() || '';
      transcript += `${time ? `[${time}] ` : ''}**${sender}**: ${text}\n\n`;
    });

    navigator.clipboard.writeText(transcript)
      .then(() => {
        playSuccessSfx();
        createToast('📋 Swarm transcript copied to clipboard as Markdown!', 'success');
        const origText = btn.textContent;
        btn.textContent = '✅ Copied!';
        btn.classList.remove('btn-yellow');
        btn.classList.add('btn-green');
        setTimeout(() => {
          btn.textContent = origText;
          btn.classList.remove('btn-green');
          btn.classList.add('btn-yellow');
        }, 2000);
      })
      .catch(err => {
        console.error('Clipboard copy failed:', err);
        createToast('Failed to copy to clipboard.', 'warning');
      });
  });
}

// --- NFPA-101 & IBC-2024 FIRE MARSHAL & LIFE-SAFETY COMPLIANCE AUDITOR ---
function initFireMarshalCompliance() {
  const btnTrigger = document.getElementById('btn-download-fire-marshal-audit');
  const modal = document.getElementById('modal-fire-marshal-audit');
  const btnClose = document.getElementById('btn-close-fire-marshal-modal');
  const btnCopySeal = document.getElementById('btn-copy-fm-seal');
  const btnDownloadJson = document.getElementById('btn-download-fm-json');
  const btnPrintReport = document.getElementById('btn-print-fm-report');

  let currentAuditData = null;

  async function fetchAndUpdateAuditReport(openModal = false) {
    try {
      const res = await fetch('/api/compliance/fire-marshal-audit');
      if (!res.ok) throw new Error('Compliance audit fetch failed');
      const data = await res.json();
      currentAuditData = data;

      // Update widget card in dashboard
      const badge = document.getElementById('fire-marshal-compliance-badge');
      const letterGrade = document.getElementById('fire-marshal-letter-grade');
      const statusText = document.getElementById('fire-marshal-status-text');
      const densityRate = document.getElementById('fire-marshal-density-rate');

      if (badge) {
        if (data.complianceStatus === 'CERTIFIED_COMPLIANT') {
          badge.className = 'badge-mini-green';
          badge.textContent = 'NFPA-101 CERTIFIED';
        } else if (data.complianceStatus === 'IMPAIRED_FLOW') {
          badge.className = 'badge-mini-yellow';
          badge.textContent = 'NFPA-101 DENSITY WARNING';
        } else {
          badge.className = 'badge-mini-red';
          badge.textContent = 'REGULATORY HAZARD';
        }
      }

      if (letterGrade) {
        letterGrade.textContent = data.complianceStatus === 'CERTIFIED_COMPLIANT' ? 'A+' : (data.complianceStatus === 'IMPAIRED_FLOW' ? 'B-' : 'F');
        letterGrade.style.color = data.complianceStatus === 'CERTIFIED_COMPLIANT' ? '#16a34a' : (data.complianceStatus === 'IMPAIRED_FLOW' ? '#d97706' : '#dc2626');
      }

      if (statusText) {
        statusText.textContent = data.complianceStatus === 'CERTIFIED_COMPLIANT' ? `NOMINAL FLOW (${100 - data.overallOccupancyPct}% CLEAR)` : data.complianceStatus.replace('_', ' ');
      }

      if (densityRate) {
        densityRate.textContent = `Density: ${data.metrics?.averageDensityM2Pax || 1.8} m²/pax • Flow: ${data.metrics?.totalEgressFlowRatePaxMin || 840} pax/min`;
      }

      // If opening modal, populate modal contents
      if (openModal && modal) {
        const elSeal = document.getElementById('fm-modal-seal');
        const elTimestamp = document.getElementById('fm-modal-timestamp');
        const elStatusPill = document.getElementById('fm-modal-status-pill');
        const elCap = document.getElementById('fm-modal-metric-capacity');
        const elOcc = document.getElementById('fm-modal-metric-occupancy');
        const elPct = document.getElementById('fm-modal-metric-pct');
        const elDensity = document.getElementById('fm-modal-metric-density');
        const elFlow = document.getElementById('fm-modal-metric-flow');
        const elTbody = document.getElementById('fm-modal-table-body');
        const elLogs = document.getElementById('fm-modal-interventions-log');

        if (elSeal) elSeal.textContent = data.verificationSeal || 'SEAL-NFPA-PENDING';
        if (elTimestamp) elTimestamp.textContent = data.timestamp || new Date().toLocaleString();
        if (elStatusPill) {
          elStatusPill.textContent = data.complianceStatus.replace('_', ' ');
          elStatusPill.className = data.complianceStatus === 'CERTIFIED_COMPLIANT' ? 'badge-mini-green' : (data.complianceStatus === 'IMPAIRED_FLOW' ? 'badge-mini-yellow' : 'badge-mini-red');
        }
        if (elCap) elCap.textContent = `${data.metrics?.totalCapacity || 0} Pax`;
        if (elOcc) elOcc.textContent = `${data.metrics?.totalOccupancy || 0} Pax`;
        if (elPct) elPct.textContent = `${data.overallOccupancyPct}% of Max Approved Load`;
        if (elDensity) elDensity.textContent = `${data.metrics?.averageDensityM2Pax || 0} m²/pax`;
        if (elFlow) elFlow.textContent = `${data.metrics?.totalEgressFlowRatePaxMin || 0} pax/min`;

        if (elTbody && data.hallBreakdown) {
          elTbody.innerHTML = '';
          data.hallBreakdown.forEach(hall => {
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid #cbd5e1';
            const badgeClass = hall.status === 'NOMINAL' ? 'badge-mini-green' : (hall.status === 'WARNING_DENSITY' ? 'badge-mini-yellow' : 'badge-mini-red');
            const statusLabel = hall.status === 'NOMINAL' ? '✅ COMPLIANT' : (hall.status === 'WARNING_DENSITY' ? '⚠️ DENSITY WARNING' : '🚨 HAZARD BREACH');
            tr.innerHTML = `
              <td style="padding:8px 10px; font-weight:800; border-right:1px solid #cbd5e1;">${hall.hallName}</td>
              <td style="padding:8px 10px; border-right:1px solid #cbd5e1;">${hall.capacity} Pax</td>
              <td style="padding:8px 10px; border-right:1px solid #cbd5e1; font-weight:700;">${hall.occupancy} Pax</td>
              <td style="padding:8px 10px; border-right:1px solid #cbd5e1;">${hall.occupancyPercent}%</td>
              <td style="padding:8px 10px; border-right:1px solid #cbd5e1;">${hall.densityM2Pax} m²</td>
              <td style="padding:8px 10px; border-right:1px solid #cbd5e1;">${hall.flowRatePaxMin} pax/min</td>
              <td style="padding:8px 10px;"><span class="${badgeClass}">${statusLabel}</span></td>
            `;
            elTbody.appendChild(tr);
          });
        }

        if (elLogs && data.recentSupervisorInterventions) {
          if (data.recentSupervisorInterventions.length === 0) {
            elLogs.innerHTML = '<em>No emergency supervisor overrides recorded during this monitoring session. Autonomous SLA active.</em>';
          } else {
            elLogs.innerHTML = data.recentSupervisorInterventions.map(log => `
              <div style="margin-bottom:4px; padding-bottom:4px; border-bottom:1px dashed #cbd5e1;">
                <strong>[${new Date(log.timestamp).toLocaleTimeString()}]</strong> Action: <code>${log.action}</code> • Outcome: <span style="font-weight:800;">${log.outcome}</span> • Sig: <small>${log.signature || 'N/A'}</small>
              </div>
            `).join('');
          }
        }

        modal.classList.remove('hidden');
        if (typeof playSuccessSfx === 'function') playSuccessSfx();
      }
    } catch (err) {
      console.warn('[FireMarshalAudit] Error syncing compliance data:', err);
    }
  }

  // Bind Open Button
  if (btnTrigger) {
    btnTrigger.addEventListener('click', () => {
      fetchAndUpdateAuditReport(true);
    });
  }

  // Hydrate initial live compliance rating immediately on load
  fetchAndUpdateAuditReport(false);
  window.fetchAndUpdateAuditReport = fetchAndUpdateAuditReport;

  // Bind Close Button
  if (btnClose && modal) {
    btnClose.addEventListener('click', () => {
      modal.classList.add('hidden');
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        modal.classList.add('hidden');
      }
    });
  }

  // Copy Verification Seal
  if (btnCopySeal) {
    btnCopySeal.addEventListener('click', () => {
      if (!currentAuditData?.verificationSeal) return;
      navigator.clipboard.writeText(currentAuditData.verificationSeal).then(() => {
        if (typeof createToast === 'function') createToast('📋 Cryptographic Verification Seal copied!', 'success');
      });
    });
  }

  // Download JSON
  if (btnDownloadJson) {
    btnDownloadJson.addEventListener('click', () => {
      if (!currentAuditData) return;
      const jsonStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(currentAuditData, null, 2));
      const a = document.createElement('a');
      a.setAttribute('href', jsonStr);
      a.setAttribute('download', `delta-fire-marshal-audit-${Date.now()}.json`);
      document.body.appendChild(a);
      a.click();
      a.remove();
      if (typeof createToast === 'function') createToast('⬇️ Downloaded Official Audit JSON Seal!', 'success');
    });
  }

  // Print Report
  if (btnPrintReport) {
    btnPrintReport.addEventListener('click', () => {
      window.print();
    });
  }

  // Initial fetch to sync card badge on load
  fetchAndUpdateAuditReport(false);
}

// --- UNIVERSAL DYNAMIC SCHEDULE & VENUE IMPORTER CONTROLLER ---
function initScheduleImporter() {
  const btnOpen = document.getElementById('btn-open-importer');
  const modal = document.getElementById('modal-schedule-importer');
  const btnClose = document.getElementById('btn-close-importer');
  const btnSubmitCsv = document.getElementById('btn-submit-csv-import');
  const csvTextarea = document.getElementById('import-csv-textarea');
  const btnRevert = document.getElementById('btn-revert-schedule');
  const presetBtns = document.querySelectorAll('.btn-preset-import');

  if (btnOpen && modal) {
    btnOpen.addEventListener('click', () => {
      modal.classList.remove('hidden');
    });
  }

  if (btnClose && modal) {
    btnClose.addEventListener('click', () => {
      modal.classList.add('hidden');
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.add('hidden');
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        modal.classList.add('hidden');
      }
    });
  }

  // Handle Preset Buttons
  presetBtns.forEach(btn => {
    btn.addEventListener('click', async () => {
      const preset = btn.getAttribute('data-preset');
      const origText = btn.textContent;
      btn.textContent = '⏳ Ingesting...';
      try {
        const res = await fetch('/api/schedule/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ preset })
        });
        const data = await res.json();
        if (data.success) {
          if (typeof createToast === 'function') createToast(`✅ Loaded preset (${data.counts.topics} sessions across ${data.counts.halls} halls)!`, 'success');
          if (typeof playSuccessSfx === 'function') playSuccessSfx();
          if (modal) modal.classList.add('hidden');
        } else {
          if (typeof createToast === 'function') createToast(`Import error: ${data.error}`, 'warning');
        }
      } catch (err) {
        if (typeof createToast === 'function') createToast('Import failed. Check network.', 'conflict');
      } finally {
        btn.textContent = origText;
      }
    });
  });

  // Handle Custom CSV Submit
  if (btnSubmitCsv && csvTextarea) {
    btnSubmitCsv.addEventListener('click', async () => {
      const csvText = csvTextarea.value.trim();
      if (!csvText) {
        if (typeof createToast === 'function') createToast('Please paste CSV text or download the sample template first.', 'info');
        return;
      }

      btnSubmitCsv.textContent = '⏳ Parsing & Compiling Graph...';
      try {
        const res = await fetch('/api/schedule/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ csvText })
        });
        const data = await res.json();
        if (data.success) {
          if (typeof createToast === 'function') createToast(`✅ Successfully compiled ${data.counts.topics} sessions across ${data.counts.halls} halls into live graph!`, 'success');
          if (typeof playSuccessSfx === 'function') playSuccessSfx();
          csvTextarea.value = '';
          if (modal) modal.classList.add('hidden');
        } else {
          if (typeof createToast === 'function') createToast(`CSV Parse Error: ${data.error}`, 'warning');
        }
      } catch (err) {
        if (typeof createToast === 'function') createToast('CSV ingestion failed.', 'conflict');
      } finally {
        btnSubmitCsv.textContent = '⚡ INGEST & APPLY TO LIVE ENGINE';
      }
    });
  }

  // Handle 1-Click Rollback / Revert
  if (btnRevert) {
    btnRevert.addEventListener('click', async () => {
      try {
        const res = await fetch('/api/schedule/revert', { method: 'POST' });
        const data = await res.json();
        if (data.success) {
          if (typeof createToast === 'function') createToast('↩️ Reverted schedule to previous snapshot!', 'info');
          if (modal) modal.classList.add('hidden');
        }
      } catch (e) {}
    });
  }
}

// --- MORNING BRIEFING QR HUB & DELTA BOX OFFLINE MESH CONTROLLER ---
function initMorningBriefingQRHub() {
  const btnOpen = document.getElementById('btn-morning-briefing-qrs');
  const modal = document.getElementById('modal-morning-briefing');
  const btnClose = document.getElementById('btn-close-morning-briefing');
  const btnCloseFooter = document.getElementById('btn-close-briefing-footer');
  const btnPrint = document.getElementById('btn-print-briefing-sheet');
  const btnFullscreen = document.getElementById('btn-fullscreen-briefing');
  const grid = document.getElementById('briefing-roles-grid');
  const elSsid = document.getElementById('briefing-box-ssid');
  const elIp = document.getElementById('briefing-box-ip');

  let briefingLoaded = false;

  async function loadBriefingData() {
    try {
      const [resQrs, resOffline] = await Promise.all([
        fetch('/api/system/morning-briefing-qrs').then(r => r.json()).catch(() => null),
        fetch('/api/system/offline-mode').then(r => r.json()).catch(() => null)
      ]);

      if (resOffline && resOffline.venueHotspot) {
        if (elSsid) elSsid.textContent = resOffline.venueHotspot.recommendedSsid || 'DELTA-HOTSPOT-VENUE-MESH';
        if (elIp) elIp.textContent = resOffline.venueHotspot.localGatewayUrl || `http://${resOffline.venueHotspot.lanIp}:3000`;
      }

      if (resQrs && resQrs.roles && grid) {
        grid.innerHTML = resQrs.roles.map(role => `
          <div class="briefing-card" style="background:#ffffff; border:3px solid #000; border-top:8px solid ${role.badgeColor || '#094074'}; border-radius:12px; padding:14px; box-shadow:4px 4px 0px #000; display:flex; flex-direction:column; justify-content:space-between; gap:10px;">
            <div>
              <div style="font-size:0.68rem; font-weight:900; font-family:monospace; text-transform:uppercase; color:#64748b; letter-spacing:0.5px;">
                ROLE CARD
              </div>
              <h4 style="margin:2px 0 6px; font-size:1.05rem; font-weight:900; font-family:var(--font-mono, monospace); color:#0f172a;">
                ${role.title}
              </h4>
              <p style="margin:0 0 10px; font-size:0.75rem; color:#475569; line-height:1.3;">
                ${role.duty}
              </p>
            </div>

            <div style="background:#f8fafc; border:2px solid #000; border-radius:8px; padding:8px; display:flex; justify-content:center; align-items:center; min-height:180px;">
              ${role.qrSvg ? role.qrSvg : `<img src="${role.qrDataUrl}" alt="${role.title} QR" style="width:160px; height:160px;" />`}
            </div>

            <div style="display:flex; flex-direction:column; gap:6px;">
              <input type="text" readonly value="${role.targetUrl}" style="width:100%; font-size:0.68rem; font-family:monospace; padding:4px 6px; border:1.5px solid #000; border-radius:6px; background:#f1f5f9; text-overflow:ellipsis; overflow:hidden;" />
              <div style="display:flex; gap:6px;">
                <button class="btn btn-sm btn-white btn-copy-role-url" data-url="${role.targetUrl}" style="flex:1; font-size:0.7rem; font-weight:800; border:1.5px solid #000; padding:4px;">
                  📋 Copy Link
                </button>
                <a href="${role.targetUrl}" target="_blank" class="btn btn-sm btn-yellow" style="flex:1; font-size:0.7rem; font-weight:800; border:1.5px solid #000; text-decoration:none; text-align:center; padding:4px; display:inline-block;">
                  🚀 Open ↗
                </a>
              </div>
            </div>
          </div>
        `).join('');

        // Bind copy buttons
        grid.querySelectorAll('.btn-copy-role-url').forEach(btn => {
          btn.addEventListener('click', () => {
            const url = btn.dataset.url;
            if (url) {
              navigator.clipboard.writeText(url).then(() => {
                if (typeof createToast === 'function') createToast(`📋 Role link copied to clipboard!`, 'success');
                if (typeof playSuccessSfx === 'function') playSuccessSfx();
              });
            }
          });
        });
        briefingLoaded = true;
      }
    } catch (e) {
      console.warn('[Briefing QR] Error loading data:', e);
    }
  }

  if (btnOpen && modal) {
    btnOpen.addEventListener('click', () => {
      modal.classList.remove('hidden');
      if (!briefingLoaded) loadBriefingData();
      if (typeof playSuccessSfx === 'function') playSuccessSfx();
    });
  }

  const closeModal = () => {
    if (modal) modal.classList.add('hidden');
  };

  if (btnClose) btnClose.addEventListener('click', closeModal);
  if (btnCloseFooter) btnCloseFooter.addEventListener('click', closeModal);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
    });
  }

  if (btnPrint) {
    btnPrint.addEventListener('click', () => {
      window.print();
    });
  }

  if (btnFullscreen) {
    btnFullscreen.addEventListener('click', () => {
      const card = modal?.querySelector('.modal-card');
      if (card) {
        if (!document.fullscreenElement) {
          card.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
      }
    });
  }
}

// --- WHATSAPP FIELD MARSHAL BROADCAST & BOT CONTROLLER ---
function initWhatsAppBroadcastManager() {
  const btnOpen = document.getElementById('btn-open-whatsapp-broadcast');
  const modal = document.getElementById('modal-whatsapp-broadcast');
  const btnClose = document.getElementById('btn-close-whatsapp-modal');
  const btnCancel = document.getElementById('btn-cancel-wa-modal');
  const btnSubmit = document.getElementById('btn-submit-wa-broadcast');
  const textarea = document.getElementById('wa-broadcast-message');
  const presetBtns = document.querySelectorAll('.btn-wa-preset');

  if (btnOpen && modal) {
    btnOpen.addEventListener('click', () => {
      modal.classList.remove('hidden');
      if (textarea) textarea.focus();
    });
  }

  const closeModal = () => {
    if (modal) modal.classList.add('hidden');
  };

  if (btnClose) btnClose.addEventListener('click', closeModal);
  if (btnCancel) btnCancel.addEventListener('click', closeModal);
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
    });
  }

  presetBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      if (textarea && btn.dataset.preset) {
        textarea.value = btn.dataset.preset;
      }
    });
  });

  if (btnSubmit) {
    btnSubmit.addEventListener('click', async () => {
      const messageText = textarea?.value?.trim();
      if (!messageText) {
        if (typeof createToast === 'function') createToast('Please enter a broadcast message.', 'info');
        return;
      }

      btnSubmit.textContent = '⏳ Blasting WhatsApp Dispatch...';
      try {
        const res = await fetch('/api/notify/whatsapp-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ messageText })
        });
        const data = await res.json();
        if (data.success) {
          if (typeof createToast === 'function') createToast(`💬 WhatsApp broadcast dispatched to ${data.count || 3} coordinators!`, 'success');
          if (typeof playSuccessSfx === 'function') playSuccessSfx();
          if (textarea) textarea.value = '';
          closeModal();
        } else {
          if (typeof createToast === 'function') createToast(`Dispatch notice: ${data.error || 'Failed'}`, 'warning');
        }
      } catch (err) {
        if (typeof createToast === 'function') createToast('WhatsApp broadcast network failed.', 'conflict');
      } finally {
        btnSubmit.textContent = '🚀 Blast WhatsApp Broadcast';
      }
    });
  }
}

// ============================================================================
// WHOLE-SYSTEM CROSS-PLATFORM SYNCHRONIZATION EVENT HANDLERS
// Ensures edge perception sensors, mobile coordinator dispatches, walkie-talkie
// mesh, turnstiles, and supervisor audit ledger correlate into Central Command.
// ============================================================================

window.handleTaskUpdate = function (task) {
  if (!task) return;
  const statusIcon = task.status === 'RESOLVED' ? '✅' : task.status === 'CLAIMED' ? '✋' : '📋';
  const logType = task.status === 'RESOLVED' ? 'success' : task.status === 'CLAIMED' ? 'action' : 'conflict';
  const claimedText = (task.assignedTo || task.claimedBy) ? ` (by ${task.assignedTo || task.claimedBy})` : '';

  if (typeof appendLog === 'function') {
    appendLog(`[TASK DISPATCH] ${statusIcon} Task [${task.id || 'task'}]: "${task.title || task.action || 'Incident'}" — Status: ${task.status}${claimedText}`, logType);
  }

  if (typeof createToast === 'function') {
    const toastTitle = task.status === 'RESOLVED'
      ? '✅ Incident Task Resolved'
      : task.status === 'CLAIMED'
        ? '✋ Incident Task Claimed'
        : '📋 New Incident Task Dispatched';
    createToast(`${toastTitle}: "${task.title || task.action || task.id}"${claimedText}`, task.status === 'RESOLVED' ? 'success' : 'info');
  }

  const auditBox = document.getElementById('admin-audit-log-container');
  if (auditBox) {
    const line = document.createElement('div');
    line.className = `admin-audit-line ${task.status === 'RESOLVED' ? 'success' : 'info'}`;
    line.textContent = `[${new Date().toLocaleTimeString()}] ${statusIcon} TASK ${task.status}: ${task.title || task.action} ${claimedText}`;
    auditBox.insertBefore(line, auditBox.firstChild);
  }
};

window.handleQuickActionDispatch = function (data) {
  if (!data) return;
  const label = data.label || data.action || 'Tactical Action';
  const sender = data.sender || 'Mobile Coordinator';
  const time = data.timestamp || new Date().toLocaleTimeString();

  if (typeof appendLog === 'function') {
    appendLog(`[TACTICAL DISPATCH] ⚡ Action "${label}" dispatched by ${sender}`, 'action');
  }

  if (typeof createToast === 'function') {
    createToast(`⚡ Field Action Dispatched: ${label} (by ${sender})`, 'warning');
  }

  const auditBox = document.getElementById('admin-audit-log-container');
  if (auditBox) {
    const line = document.createElement('div');
    line.className = 'admin-audit-line conflict';
    line.textContent = `[${time}] ⚡ TACTICAL DISPATCH: ${label} triggered by ${sender}`;
    auditBox.insertBefore(line, auditBox.firstChild);
  }
};

window.handleMeshMessage = function (data) {
  if (!data) return;
  const chatBox = document.getElementById('swarm-chat-messages');
  if (chatBox) {
    const bubble = document.createElement('div');
    bubble.className = 'chat-bubble liaison';
    bubble.innerHTML = `
      <span class="chat-time">${data.timestamp || new Date().toLocaleTimeString()}</span>
      <span class="chat-sender">📱 ${data.sender || 'Mobile Coordinator'} ➔ ${data.recipient || 'All Channels'}</span>
      <span class="chat-text">${data.text || ''}</span>
    `;
    chatBox.appendChild(bubble);
    if (chatBox.parentElement) {
      chatBox.parentElement.scrollTop = chatBox.parentElement.scrollHeight;
    }
  }

  if (typeof appendLog === 'function') {
    appendLog(`[WALKIE-TALKIE MESH] 📻 ${data.sender || 'Coordinator'}: "${data.text || ''}"`, 'system');
  }

  if (typeof createToast === 'function' && data.text) {
    createToast(`📻 Mesh Comms (${data.sender || 'Field'}): "${data.text}"`, 'info');
  }
};

window.handleBadgeScanned = function (data) {
  if (!data) return;
  const name = data.attendeeName || 'Attendee';
  const badgeId = data.badgeId || 'GATE-PASS';
  const gate = data.gate || data.gateName || 'Main Turnstile';

  if (typeof appendLog === 'function') {
    appendLog(`[TICKET GATE ADMISSION] 🎟️ ${name} (${badgeId}) validated at ${gate}`, 'system');
  }

  if (typeof createToast === 'function') {
    createToast(`🎟️ Admission Verified: ${name} @ ${gate}`, 'info');
  }
};

window.handleSupervisorActionLogged = function (data) {
  if (!data) return;
  const by = data.overriddenBy || 'Safety Supervisor';
  const dec = data.decision || 'Manual Override';
  const sig = data.cryptoSignature || 'SHA-256';
  const time = data.timestamp || new Date().toLocaleTimeString();

  if (typeof appendLog === 'function') {
    appendLog(`[SUPERVISOR ACTION] 🛡️ ${dec} authorized by ${by} [Sig: ${sig}]`, 'action');
  }

  const logBox = document.getElementById('fm-modal-interventions-log');
  if (logBox) {
    if (logBox.textContent.includes('No emergency supervisor overrides')) {
      logBox.innerHTML = '';
    }
    const entry = document.createElement('div');
    entry.style.cssText = 'padding:4px 0; border-bottom:1px dashed #ca8a04; font-family:var(--font-mono);';
    entry.innerHTML = `<strong>[${time}]</strong> 🛡️ ${dec} — <em>${by}</em> <span style="font-size:0.65rem; color:#854d0e;">(${sig})</span>`;
    logBox.insertBefore(entry, logBox.firstChild);
  }

  if (typeof createToast === 'function') {
    createToast(`🛡️ Supervisor Action Recorded: ${dec}`, 'success');
  }
};

window.handleRoomsUpdate = function (data) {
  if (!data) return;
  if (data.rooms && typeof graphState !== 'undefined' && graphState && graphState.halls) {
    Object.keys(data.rooms).forEach(k => {
      if (graphState.halls[k]) {
        if (data.rooms[k].occupancy !== undefined) graphState.halls[k].currentOccupancy = data.rooms[k].occupancy;
        if (data.rooms[k].capacity !== undefined) graphState.halls[k].capacity = data.rooms[k].capacity;
      }
    });
  }
  if (typeof updateCounters === 'function') updateCounters();
  if (typeof safeSyncUI === 'function') safeSyncUI(selectedNodeId);
};

window.handleSessionRevoked = function (data) {
  if (!data) return;
  const auditBox = document.getElementById('admin-audit-log-container');
  if (auditBox) {
    const line = document.createElement('div');
    line.className = 'admin-audit-line conflict';
    line.textContent = `[${data.timestamp || new Date().toLocaleTimeString()}] ⛔ SESSION REVOKED: Terminal for "${data.name || 'Operator'}" (${data.email || 'N/A'}) revoked by ${data.revokedBy || 'Administrator'}`;
    auditBox.insertBefore(line, auditBox.firstChild);
  }
  const diagSessions = document.getElementById('admin-diag-sessions');
  if (diagSessions) {
    fetch('/api/admin/sessions', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null)
      .then(res => {
        if (res && typeof res.activeCount === 'number') {
          diagSessions.textContent = `${res.activeCount} Active Session${res.activeCount === 1 ? '' : 's'}`;
        }
      }).catch(() => {});
  }
};

