(function () {
  const id = (prefix) => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const now = () => new Date().toISOString();
  window.SportifModels = {
    id, now,
    athleteProfile(data = {}) {
      const stamp = now();
      return { version: 1, id: data.id || id('profile'), language: data.language || 'zh', age: null, sex: 'undisclosed', height: null, weight: null, experienceLevel: 'beginner', goals: [], weeklyFrequency: 3, sessionDuration: 45, environment: 'home', equipment: [], injuryHistory: '', currentPain: '', running: {}, createdAt: data.createdAt || stamp, updatedAt: stamp, ...data };
    },
    trainingPlan(data = {}) { const stamp = now(); return { version: 1, id: data.id || id('plan'), profileId: '', sportType: 'fitness', goal: '', phase: 'foundation', startDate: stamp.slice(0, 10), weeks: [], status: 'active', createdAt: data.createdAt || stamp, updatedAt: stamp, ...data }; },
    workoutSession(data = {}) { return { version: 1, id: data.id || id('workout'), planId: '', scheduledDate: now().slice(0, 10), sessionType: '', focusRegions: [], exercises: [], status: 'scheduled', progress: { exerciseIndex: 0, setIndex: 0 }, ...data }; },
    exerciseSet(data = {}) { return { version: 1, exerciseId: '', order: 1, targetReps: 10, targetWeight: null, actualReps: null, actualWeight: null, rpe: null, painLevel: null, completed: false, ...data }; },
    feedback(data = {}) { return { version: 1, sessionId: '', fatigue: 3, soreness: 2, pain: 0, perceivedCompletion: 3, notes: '', createdAt: now(), ...data }; }
  };
}());
