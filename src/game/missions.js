const MISSIONS_KEY = 'solaris_gp_missions_v1';

export const MISSION_DEFS = [
  {
    id: 'first_air',
    title: 'FIRST AIR',
    desc: 'Stay airborne for 2.2s in a single jump (Stunt Park)',
    mode: 'STUNT',
    target: 2.2,
    unit: 's',
    reward: 1500,
    type: 'air_time_max',
  },
  {
    id: 'loop_master',
    title: 'LOOP MASTER',
    desc: 'Complete the giant 360° loop-de-loop',
    mode: 'STUNT',
    target: 1,
    unit: 'loop',
    reward: 2500,
    type: 'loop_count',
  },
  {
    id: 'star_hunter',
    title: 'STAR HUNTER',
    desc: 'Collect 10 glowing stars in Stunt Park',
    mode: 'STUNT',
    target: 10,
    unit: 'stars',
    reward: 2000,
    type: 'stars_total',
  },
  {
    id: 'wrecking_ball',
    title: 'WRECKING BALL',
    desc: 'Smash 12 stunt crates in Stunt Park',
    mode: 'STUNT',
    target: 12,
    unit: 'crates',
    reward: 1800,
    type: 'crates_total',
  },
  {
    id: 'drift_king',
    title: 'DRIFT KING',
    desc: 'Bank a 1,500+ stunt/drift combo score',
    mode: 'ANY',
    target: 1500,
    unit: 'pts',
    reward: 2200,
    type: 'combo_max',
  },
  {
    id: 'speed_demon',
    title: 'SPEED DEMON',
    desc: 'Reach 260 KM/H with Nitro or Boost Pad',
    mode: 'ANY',
    target: 260,
    unit: 'km/h',
    reward: 2000,
    type: 'top_speed',
  },
  {
    id: 'podium_chaser',
    title: 'PODIUM CHASER',
    desc: 'Finish Top 3 in an 8-car Race',
    mode: 'RACE',
    target: 1,
    unit: 'podium',
    reward: 3000,
    type: 'podium_count',
  },
  {
    id: 'apex_champion',
    title: 'APEX CHAMPION',
    desc: 'Win 1st Place on PRO or LEGEND',
    mode: 'RACE',
    target: 1,
    unit: 'win',
    reward: 5000,
    type: 'pro_win',
  },
];

export function loadMissionState() {
  try {
    const raw = JSON.parse(localStorage.getItem(MISSIONS_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        credits: Number(raw.credits) || 0,
        bestStuntScore: Number(raw.bestStuntScore) || 0,
        progress: raw.progress || {},
        completed: raw.completed || {},
      };
    }
  } catch {
    // ignore storage errors
  }
  return { credits: 0, bestStuntScore: 0, progress: {}, completed: {} };
}

export function saveMissionState(state) {
  try {
    localStorage.setItem(MISSIONS_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

/**
 * Updates matching missions for a gameplay event.
 * Returns array of newly completed mission definitions.
 */
export function recordMissionEvent(state, eventType, value = 1, isAdditive = false) {
  const newlyCompleted = [];
  for (const m of MISSION_DEFS) {
    if (m.type !== eventType) continue;
    if (state.completed[m.id]) continue;

    const prev = Number(state.progress[m.id] || 0);
    const next = isAdditive ? prev + value : Math.max(prev, value);
    state.progress[m.id] = Math.min(m.target, next);

    if (next >= m.target) {
      state.completed[m.id] = true;
      state.credits += m.reward;
      newlyCompleted.push(m);
    }
  }
  if (newlyCompleted.length > 0 || value > 0) {
    saveMissionState(state);
  }
  return newlyCompleted;
}

export function getMissionSummary(state) {
  return MISSION_DEFS.map((m) => ({
    ...m,
    current: Math.min(m.target, Number(state.progress[m.id] || 0)),
    done: Boolean(state.completed[m.id]),
  }));
}
