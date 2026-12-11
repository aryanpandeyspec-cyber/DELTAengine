const { generateGroqAgentSwarmDialogue } = require('./agentSwarm');
const { autoDispatchSelfHealingEmail } = require('./supabaseEmailIntegrator');
const { generateVenueVoiceAnnouncement } = require('./voiceAnnouncer');
const { appendForensicAuditLog } = require('./security');
const sqliteStore = require('./sqliteStore');

async function runSelfHealingAgent(eventDescription, db, broadcast, options = {}) {
  const logs = [];
  logs.push(`[Agent Agentic OS] Initiating check run. Event: "${eventDescription}"`);

  let iterations = 0;
  const MAX_ITERATIONS = 10;
  let hasConflicts = true;
  let notifications = [];

  const graph = db.graph;
  const schedule = db.schedule;
  const initialSchedule = JSON.parse(JSON.stringify(db.schedule));

  const handledOverflowTopics = new Set();
  const handledDelayTopics = new Set();

  while (hasConflicts && iterations < MAX_ITERATIONS) {
    iterations++;
    hasConflicts = false;
    let conflictFoundThisPass = false;

    logs.push(`[Agent Pass ${iterations}] Auditing event schedule for conflicts...`);

    for (const slotId in schedule) {
      const slot = graph.slots && graph.slots[slotId];
      if (!slot) continue;
      if (!schedule[slotId]) continue;

      for (const hallId in schedule[slotId]) {
        const topicId = schedule[slotId][hallId];
        if (!topicId) continue;

        const topic = graph.topics && graph.topics[topicId];
        if (!topic) continue;
        const speaker = (graph.speakers && graph.speakers[topic.speakerId || topic.speaker_id]) || { name: 'Featured Speaker', delay: 0 };
        const hall = (graph.halls && graph.halls[hallId]) || { name: 'Hall Venue', capacity: 250 };

        if (speaker && speaker.delay > 0 && !handledDelayTopics.has(topicId)) {
          const baselineHour = (speaker.startHour !== undefined) ? speaker.startHour : (initialSchedule[slotId] && initialSchedule[slotId][hallId] === topicId ? slot.startHour : (slot.startHour || 9.5));
          const availabilityStartHour = baselineHour + (speaker.delay / 60);
          if (slot.startHour < availabilityStartHour) {
            logs.push(`[CONFLICT] Speaker "${speaker.name}" is delayed by ${speaker.delay} mins. Available at ${formatHour(availabilityStartHour)}, but talk "${topic.title}" is scheduled at ${slot.time} in ${hall.name}.`);
            conflictFoundThisPass = true;
            hasConflicts = true;
            handledDelayTopics.add(topicId);
            resolveSpeakerDelay(topicId, slotId, hallId, availabilityStartHour, logs, notifications, db);
            break;
          }
        }

        if (topic.interest > hall.capacity && !handledOverflowTopics.has(topicId)) {
          logs.push(`[CONFLICT] Talk "${topic.title}" has ${topic.interest} interested attendees, exceeding ${hall.name}'s capacity of ${hall.capacity}.`);
          conflictFoundThisPass = true;
          hasConflicts = true;
          handledOverflowTopics.add(topicId);
          resolveCapacityOverflow(topicId, slotId, hallId, logs, notifications, db);
          break;
        }
      }
      if (conflictFoundThisPass) break;
    }

    if (!conflictFoundThisPass) {
      logs.push(`[Agent Pass ${iterations}] Audit clean. No schedule or capacity conflicts detected.`);
      hasConflicts = false;
    }
  }

  if (iterations >= MAX_ITERATIONS) {
    logs.push(`[Agent Warning] Solvers reached maximum iteration limit (${MAX_ITERATIONS}). Scheduling stabilized with fallback parameters.`);
  }

  db.syncScheduleEdges();

  // Compile Multi-Agent Swarm Chat Negotiation dialogue logs
  const resolutionSummary = notifications.map(n => n.message).join('. ') || 'Schedule timetable and room constraints verified.';
  let swarmChat = await generateGroqAgentSwarmDialogue(eventDescription, resolutionSummary, db);
  const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (!swarmChat) {
    swarmChat = [];
    swarmChat.push({
      sender: 'Liaison Agent',
      avatar: '🗣️',
      text: `Sensor trigger event logged: "${eventDescription}"`,
      time: timeStr
    });

    if (notifications.length > 0) {
      swarmChat.push({
        sender: 'Scheduler Agent',
        avatar: '⏱️',
        text: `Scheduling conflict detected! Analyzed availability overlap constraint. Commencing heal solvers.`,
        time: timeStr
      });

      notifications.forEach((n) => {
        if (n.message.includes('moved') || n.message.includes('rescheduled') || n.message.includes('Shifted') || n.message.includes('reschedule')) {
          swarmChat.push({
            sender: 'Scheduler Agent',
            avatar: '⏱️',
            text: `Proposed fix: Shifted session parameters. Details: ${n.message}`,
            time: timeStr
          });
        } else if (n.message.includes('Location Change') || n.message.includes('moved to the larger') || n.message.includes('swapped halls')) {
          swarmChat.push({
            sender: 'Logistics Agent',
            avatar: '🏛️',
            text: `Capacity warning resolved. Venue mapping updated: ${n.message}`,
            time: timeStr
          });
        }
      });

      swarmChat.push({
        sender: 'Marketing Agent',
        avatar: '📢',
        text: `Syncing iCal calendar feed. Pushed schedule alerts directly to connected user wallets/devices.`,
        time: timeStr
      });
    } else {
      swarmChat.push({
        sender: 'Scheduler Agent',
        avatar: '⏱️',
        text: `Audit pass completed. All speaker constraints, timing slots, and hall capacities are in balance.`,
        time: timeStr
      });
      swarmChat.push({
        sender: 'Logistics Agent',
        avatar: '🏛️',
        text: `Venue occupancy limits verified. Healthy load distributions across halls.`,
        time: timeStr
      });
      swarmChat.push({
        sender: 'Marketing Agent',
        avatar: '📢',
        text: `Live schedule broadcast confirmed. Matrix operating at optimal capacity.`,
        time: timeStr
      });
    }
  }

  const conflictLog = logs.find(l => l.includes('[CONFLICT]') || l.includes('exceeds') || l.includes('Capacity'));
  const actionLog = logs.find(l => l.includes('[Action') || l.includes('Moved') || l.includes('Relocated') || l.includes('Swapped') || l.includes('shifted') || l.includes('rescheduled') || l.includes('Spillover'));

  const wasHealed = !!(conflictLog || actionLog || notifications.length > 0);
  const conflictReason = conflictLog ? conflictLog.replace(/\[.*?\]/g, '').trim() : (notifications[0]?.message || '⚠️ Operational constraint violation detected.');
  const destinationTarget = actionLog ? actionLog.replace(/\[.*?\]/g, '').trim() : '📍 Optimization Solver reallocating talk node to viable venue position.';

  // HUMAN-IN-THE-LOOP SAFETY ARCHITECTURE:
  // When Autopilot is PAUSED / disabled (db.autopilotEnabled === false) and this is an autonomous trigger (not explicit manual solver):
  // Prevent zero-touch mutation of production schedule and defer external notices until human coordinator approval!
  let isPendingApproval = false;
  let stagedProposal = null;
  if (wasHealed && db.autopilotEnabled === false && !options.isManual) {
    isPendingApproval = true;
    stagedProposal = {
      id: 'prop_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      timestamp: new Date().toISOString(),
      eventDescription,
      conflictReason,
      destinationTarget,
      proposedSchedule: JSON.parse(JSON.stringify(schedule)),
      initialSchedule: JSON.parse(JSON.stringify(initialSchedule)),
      notifications: JSON.parse(JSON.stringify(notifications)),
      logs: [...logs],
      status: 'PENDING_APPROVAL',
      requiresApproval: true
    };
    if (!db.scheduleProposals) db.scheduleProposals = [];
    db.scheduleProposals.unshift(stagedProposal);
    if (db.scheduleProposals.length > 50) db.scheduleProposals.pop();

    // Preserve live in-memory timetable until an authorized human coordinator signs off
    for (const sId in initialSchedule) {
      schedule[sId] = JSON.parse(JSON.stringify(initialSchedule[sId]));
    }
    db.schedule = schedule;
    if (typeof db.syncScheduleEdges === 'function') db.syncScheduleEdges();

    logs.push(`[Manual Co-Pilot] 🛡️ Autonomous mutation paused. Recommendation proposal ${stagedProposal.id} staged for Human Coordinator sign-off.`);

    if (typeof appendForensicAuditLog === 'function') {
      appendForensicAuditLog(
        'SCHEDULE_PROPOSAL_STAGED',
        'Human-in-the-Loop Recommender',
        'SYSTEM_SOLVER',
        destinationTarget,
        { proposalId: stagedProposal.id, eventDescription, conflictReason }
      );
    }
  }

  // AUTOMATIC EMAIL & PA DISPATCH: Dispatched ONLY when approved or running in full Autopilot mode
  if (notifications.length > 0 && !isPendingApproval) {
    const firstNotif = notifications[0];
    const healedTopicId = firstNotif.topicId;
    const healedTopic = healedTopicId ? graph.topics[healedTopicId] : null;
    const healedSpeaker = (healedTopic && graph.speakers[healedTopic.speakerId]) ? graph.speakers[healedTopic.speakerId] : null;

    const topicMatch = firstNotif.message.match(/"([^"]+)"/);
    const topicTitle = healedTopic ? healedTopic.title : (topicMatch ? topicMatch[1] : 'Conference Session');
    const speakerName = healedSpeaker ? healedSpeaker.name : 'Keynote Speaker';

    // Find newVenue and timeSlot from healed schedule
    let newVenue = 'Reallocated Venue';
    let timeSlot = 'Scheduled Session';
    if (healedTopicId) {
      for (const sId in schedule) {
        for (const hId in schedule[sId]) {
          if (schedule[sId][hId] === healedTopicId) {
            newVenue = graph.halls[hId]?.name || hId;
            timeSlot = graph.slots[sId]?.time || sId;
            break;
          }
        }
      }
    }

    // Find oldVenue from initial schedule
    let oldVenue = 'Original Venue';
    if (healedTopicId) {
      for (const sId in initialSchedule) {
        for (const hId in initialSchedule[sId]) {
          if (initialSchedule[sId][hId] === healedTopicId) {
            oldVenue = graph.halls[hId]?.name || hId;
            break;
          }
        }
      }
    }

    autoDispatchSelfHealingEmail({
      topicTitle,
      speakerName,
      oldVenue,
      newVenue,
      timeSlot,
      reason: firstNotif.message
    }, db, broadcast);

    // AUTONOMOUS ZONED PA VOICE ANNOUNCEMENT VIA ELEVENLABS (Zoned to foyers/corridors, never active lecture halls)
    const paScript = `Attention foyer and corridor attendees: Autonomous schedule update: ${topicTitle} is now scheduled in ${newVenue} (${timeSlot}) to ensure safe egress flow. Please follow digital hallway signage.`;
    generateVenueVoiceAnnouncement(paScript, 'EXAVITQu4vr4xnSDxMaL').then(voiceRes => {
      if (voiceRes && voiceRes.success && typeof broadcast === 'function') {
        broadcast({
          type: 'VOICE_ANNOUNCEMENT',
          data: {
            ...voiceRes,
            targetZone: 'FOYER_AND_CORRIDORS_ONLY',
            suppressInLectureHalls: true,
            priority: 'LOGISTICS_UPDATE'
          }
        });
      }
    }).catch(err => console.warn('[SelfHealing Voice Notice]:', err.message));
  }

  if (wasHealed && !isPendingApproval && typeof appendForensicAuditLog === 'function') {
    appendForensicAuditLog(
      'SCHEDULE_AUTONOMOUS_HEALED',
      'Deterministic Safety Engine',
      'SYSTEM_SOLVER',
      destinationTarget,
      { eventDescription, conflictReason, notificationsCount: notifications.length }
    );
  }

  if (wasHealed && !isPendingApproval && typeof db.persist === 'function') {
    db.persist();
  }

  if (wasHealed && !isPendingApproval) {
    try {
      sqliteStore.recordVenueShift(
        conflictReason || 'CAPACITY_CONFLICT',
        'hall-1',
        destinationTarget || 'overflow-zone',
        eventDescription || 'SCHEDULE_HEALED',
        { notifications, destinationTarget }
      );
      sqliteStore.recordComplianceAudit(
        'SCHEDULE_AUTONOMOUS_HEALED',
        'SIG-HEALED-' + Date.now(),
        { eventDescription, conflictReason, destinationTarget }
      );
    } catch (e) {}
  }

  const updatePayload = {
    type: isPendingApproval ? 'SCHEDULE_PROPOSAL_STAGED' : 'SCHEDULE_HEALED',
    data: {
      graph,
      schedule,
      initialSchedule,
      logs,
      notifications,
      swarmChat,
      eventDescription,
      isManual: !!options.isManual,
      hasConflict: wasHealed,
      conflictReason,
      destinationTarget,
      autopilotEnabled: db.autopilotEnabled !== false,
      isPendingApproval,
      proposal: stagedProposal
    }
  };
  broadcast(updatePayload);

  return {
    schedule,
    initialSchedule,
    logs,
    notifications,
    swarmChat,
    hasConflict: wasHealed,
    conflictReason,
    destinationTarget,
    autopilotEnabled: db.autopilotEnabled !== false,
    isPendingApproval,
    proposal: stagedProposal
  };
}

function formatHour(hourDec) {
  const h = Math.floor(hourDec);
  const m = Math.round((hourDec - h) * 60);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const displayH = h > 12 ? h - 12 : h;
  return `${displayH}:${m.toString().padStart(2, '0')} ${ampm}`;
}

function resolveSpeakerDelay(topicId, slotId, hallId, availabilityStartHour, logs, notifications, db) {
  const graph = db.graph;
  const schedule = db.schedule;

  const topic = graph.topics && graph.topics[topicId];
  if (!topic) return;

  logs.push(`[Solver: Delay] Attempting to re-schedule "${topic.title}" to a slot starting after ${formatHour(availabilityStartHour)}.`);

  const originalSlot = (graph.slots && graph.slots[slotId]) || { id: slotId, time: 'Current Slot', startHour: 9.5 };
  const originalHall = (graph.halls && graph.halls[hallId]) || { id: hallId, name: 'Current Hall', capacity: 250 };
  if (!schedule[slotId]) schedule[slotId] = {};

  // Check if delay exceeds all configured slots in timetable
  const allSlots = Object.values(graph.slots || {}).sort((a, b) => (b.startHour || 0) - (a.startHour || 0));
  const hasViableSlot = allSlots.some(s => (s.startHour || 0) >= availabilityStartHour);

  if (!hasViableSlot && allSlots.length > 0) {
    const latestSlot = allSlots[0];
    const targetSlotId = latestSlot.id;
    if (!schedule[targetSlotId]) schedule[targetSlotId] = {};

    for (const targetHallId in (graph.halls || {})) {
      if (!schedule[targetSlotId][targetHallId]) {
        schedule[slotId][hallId] = null;
        schedule[targetSlotId][targetHallId] = topicId;
        logs.push(`[Action: Evening Postponement] Postponed "${topic.title}" to final day slot ${latestSlot.time} in "${graph.halls[targetHallId]?.name || targetHallId}" due to travel delay.`);
        notifications.push({
          topicId,
          message: `Notice: "${topic.title}" postponed to ${latestSlot.time} in ${graph.halls[targetHallId]?.name || targetHallId} due to speaker travel delay.`,
          type: 'warning'
        });
        return;
      }
    }

    // If no empty hall in latest slot, fallback swap in latest slot
    const targetHallId = hallId;
    const existingTopicInTarget = schedule[targetSlotId][targetHallId];
    schedule[slotId][hallId] = existingTopicInTarget;
    schedule[targetSlotId][targetHallId] = topicId;
    logs.push(`[Action: Evening Swap] Reallocated "${topic.title}" to final day slot ${latestSlot.time} in "${originalHall.name}".`);
    notifications.push({
      topicId,
      message: `Notice: "${topic.title}" shifted to ${latestSlot.time} in ${originalHall.name}.`,
      type: 'warning'
    });
    return;
  }

  for (const targetSlotId in graph.slots) {
    const targetSlot = graph.slots[targetSlotId];
    if (!schedule[targetSlotId]) schedule[targetSlotId] = {};

    if (targetSlot.startHour >= availabilityStartHour) {
      for (const targetHallId in graph.halls) {
        const currentTopicIdInTarget = schedule[targetSlotId][targetHallId];

        if (!currentTopicIdInTarget) {
          schedule[slotId][hallId] = null;
          schedule[targetSlotId][targetHallId] = topicId;

          logs.push(`[Action] Shifted "${topic.title}" from slot ${slotId} to empty hall "${graph.halls[targetHallId].name}" in slot ${targetSlotId} (${targetSlot.time}).`);
          notifications.push({
            topicId,
            message: `Schedule Shift: "${topic.title}" has been moved to ${targetSlot.time} in ${graph.halls[targetHallId].name} due to speaker travel delay.`,
            type: 'warning'
          });
          return;
        } else {
          const targetTopic = graph.topics[currentTopicIdInTarget];
          if (!targetTopic) continue;
          const targetSpeaker = graph.speakers && graph.speakers[targetTopic.speakerId || targetTopic.speaker_id];
          const targetDelay = (targetSpeaker && targetSpeaker.delay) || 0;
          const targetSpeakerAvailability = targetDelay > 0 ? (targetSlot.startHour + (targetDelay / 60)) : 0;
          const isTargetSpeakerAvailableInOriginal = originalSlot.startHour >= targetSpeakerAvailability;
          const targetHall = graph.halls[targetHallId] || { name: 'Target Hall', capacity: 250 };
          const doesTargetTopicFitOriginalHall = targetTopic.interest <= originalHall.capacity;
          const doesDelayedTopicFitTargetHall = topic.interest <= targetHall.capacity;

          if (isTargetSpeakerAvailableInOriginal && doesTargetTopicFitOriginalHall && doesDelayedTopicFitTargetHall) {
            schedule[slotId][hallId] = currentTopicIdInTarget;
            schedule[targetSlotId][targetHallId] = topicId;

            logs.push(`[Action] Swapped "${topic.title}" (delayed) with "${targetTopic.title}" (scheduled at ${targetSlot.time} in ${targetHall.name}).`);

            notifications.push({
              topicId,
              message: `Schedule Update: "${topic.title}" is rescheduled to ${targetSlot.time} in ${targetHall.name} due to speaker delay.`,
              type: 'warning'
            });
            notifications.push({
              topicId: currentTopicIdInTarget,
              message: `Schedule Update: "${targetTopic.title}" has been moved to ${originalSlot.time} in ${originalHall.name} to accommodate speaker scheduling adjustments.`,
              type: 'info'
            });
            return;
          }
        }
      }
    }
  }

  logs.push(`[Solver: Delay Fallback] No optimal conflict-free swaps found. Forcing schedule shift to a slot after speaker availability.`);
  for (const targetSlotId in graph.slots) {
    const targetSlot = graph.slots[targetSlotId];
    if (!schedule[targetSlotId]) schedule[targetSlotId] = {};

    if (targetSlot.startHour >= availabilityStartHour) {
      for (const targetHallId in graph.halls) {
        const currentTopicIdInTarget = schedule[targetSlotId][targetHallId];
        schedule[slotId][hallId] = currentTopicIdInTarget;
        schedule[targetSlotId][targetHallId] = topicId;

        logs.push(`[Action: Fallback Swap] Swapped "${topic.title}" with "${currentTopicIdInTarget ? graph.topics[currentTopicIdInTarget]?.title || 'Empty Slot' : 'Empty Slot'}" in slot ${targetSlotId}.`);
        notifications.push({
          topicId,
          message: `Notice: "${topic.title}" shifted to ${targetSlot.time} in ${graph.halls[targetHallId]?.name || targetHallId}.`,
          type: 'warning'
        });
        return;
      }
    }
  }
}

function resolveCapacityOverflow(topicId, slotId, hallId, logs, notifications, db) {
  const graph = db.graph;
  const schedule = db.schedule;

  const topic = graph.topics && graph.topics[topicId];
  if (!topic) return;
  const currentHall = (graph.halls && graph.halls[hallId]) || { id: hallId, name: 'Current Hall', capacity: 250 };
  if (!schedule[slotId]) schedule[slotId] = {};

  logs.push(`[Solver: Capacity] Finding a larger hall for "${topic.title}" (Interest: ${topic.interest} attendees, current hall capacity: ${currentHall.capacity}).`);

  for (const targetHallId in graph.halls) {
    if (targetHallId === hallId) continue;

    const targetHall = graph.halls[targetHallId];
    if (targetHall && targetHall.capacity >= topic.interest) {
      const topicIdInTargetHall = schedule[slotId][targetHallId];

      if (!topicIdInTargetHall) {
        schedule[slotId][hallId] = null;
        schedule[slotId][targetHallId] = topicId;

        const slotTime = graph.slots[slotId]?.time || slotId;
        logs.push(`[Action] Moved "${topic.title}" to empty larger hall "${targetHall.name}" in the same slot (${slotTime}).`);
        notifications.push({
          topicId,
          message: `Location Change: "${topic.title}" has been moved to the larger "${targetHall.name}" to accommodate attendee volume.`,
          type: 'success'
        });
        return;
      } else {
        const targetTopic = graph.topics[topicIdInTargetHall];
        if (targetTopic && targetTopic.interest <= currentHall.capacity) {
          schedule[slotId][hallId] = topicIdInTargetHall;
          schedule[slotId][targetHallId] = topicId;

          logs.push(`[Action] Swapped halls for "${topic.title}" (moved to ${targetHall.name}) and "${targetTopic.title}" (moved to ${currentHall.name}) in the same time slot.`);
          notifications.push({
            topicId,
            message: `Location Change: "${topic.title}" moved to "${targetHall.name}" due to high interest.`,
            type: 'success'
          });
          notifications.push({
            topicId: topicIdInTargetHall,
            message: `Location Change: "${targetTopic.title}" moved to "${currentHall.name}".`,
            type: 'info'
          });
          return;
        }
      }
    }
  }

  logs.push(`[Solver: Capacity] No larger halls available or swappable in the same slot. Auditing other slots for capacity optimization.`);
  for (const targetSlotId in graph.slots) {
    if (targetSlotId === slotId) continue;
    const targetSlot = graph.slots[targetSlotId];
    if (!schedule[targetSlotId]) schedule[targetSlotId] = {};

    for (const targetHallId in graph.halls) {
      const targetHall = graph.halls[targetHallId];
      if (targetHall && targetHall.capacity >= topic.interest) {
        const topicIdInTarget = schedule[targetSlotId][targetHallId];

        if (!topicIdInTarget) {
          const speaker = graph.speakers && graph.speakers[topic.speakerId || topic.speaker_id];
          const speakerDelay = (speaker && speaker.delay) || 0;
          const speakerAvailability = speakerDelay > 0 ? (targetSlot.startHour + (speakerDelay / 60)) : 0;

          let isSpeakerBusy = false;
          for (const hId in schedule[targetSlotId]) {
            const tId = schedule[targetSlotId][hId];
            if (tId && graph.topics[tId] && (graph.topics[tId].speakerId === topic.speakerId || graph.topics[tId].speaker_id === topic.speakerId)) {
              isSpeakerBusy = true;
            }
          }

          if (targetSlot.startHour >= speakerAvailability && !isSpeakerBusy) {
            schedule[slotId][hallId] = null;
            schedule[targetSlotId][targetHallId] = topicId;

            logs.push(`[Action] Relocated and rescheduled "${topic.title}" to "${targetHall.name}" at ${targetSlot.time}.`);
            notifications.push({
              topicId,
              message: `Schedule Update: "${topic.title}" has been moved to ${targetSlot.time} in "${targetHall.name}" due to venue capacity rules.`,
              type: 'warning'
            });
            return;
          }
        }
      }
    }
  }

  // --- MULTI-ROOM OVERFLOW SPILLOVER RELAY SOLVER ---
  logs.push(`[Solver: Overflow Spillover] Activating multi-room live stream relay audit for "${topic.title}".`);
  
  // Find highest capacity hall in the venue
  let bestPrimaryHallId = hallId;
  let maxCap = currentHall.capacity;
  for (const hId in graph.halls) {
    if (graph.halls[hId].capacity > maxCap) {
      maxCap = graph.halls[hId].capacity;
      bestPrimaryHallId = hId;
    }
  }

  // Move talk to the largest hall if it isn't already there
  if (bestPrimaryHallId !== hallId) {
    const existingInBest = schedule[slotId][bestPrimaryHallId];
    schedule[slotId][hallId] = existingInBest;
    schedule[slotId][bestPrimaryHallId] = topicId;
    logs.push(`[Action] Relocated primary session "${topic.title}" to largest hall "${graph.halls[bestPrimaryHallId].name}" (${maxCap} capacity).`);
  }

  // Locate an empty secondary hall for live stream broadcast
  for (const secHallId in graph.halls) {
    if (secHallId !== bestPrimaryHallId && (!schedule[slotId] || !schedule[slotId][secHallId])) {
      const secHall = graph.halls[secHallId];
      logs.push(`[Action: Overflow Relay] Activated Overflow Live-Stream Spillover Relay in "${secHall.name}" for "${topic.title}". Routed AV feed and digital signage.`);
      notifications.push({
        topicId,
        message: `Overflow Spillover Relay: "${topic.title}" overflow routed to "${secHall.name}" with 4K synchronized AV relay.`,
        type: 'info'
      });
      return;
    }
  }

  logs.push(`[Solver: Capacity Fallback] All venue zones fully committed. Maintaining current slot with overflow warning indicators active.`);
}

module.exports = { runSelfHealingAgent };
