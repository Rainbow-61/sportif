(function () {
  const S = () => window.SportifStorage;
  const API = () => window.SportifAPI;

  window.WorkoutRepository = {
    getAll() { return S().read().workouts; },
    getById(id) { return this.getAll().find((x) => x.id === id) || null; },
    getByPlan(planId) { return this.getAll().filter((x) => x.planId === planId); },
    save(value) { return S().transact((data) => { const i = data.workouts.findIndex((x) => x.id === value.id); if (i < 0) data.workouts.push(value); else data.workouts[i] = value; return value; }); },
    update(id, patch) { const old = this.getById(id); return old ? this.save({ ...old, ...patch }) : null; },
    delete(id) { return S().transact((data) => { data.workouts = data.workouts.filter((x) => x.id !== id); data.feedback = data.feedback.filter((x) => x.sessionId !== id); return true; }); },
    saveFeedback(value) { return S().transact((data) => { const i = data.feedback.findIndex((x) => x.sessionId === value.sessionId); if (i < 0) data.feedback.push(value); else data.feedback[i] = value; return value; }); },
    getFeedback(sessionId) { return S().read().feedback.find((x) => x.sessionId === sessionId) || null; },
    getAllFeedback() { return S().read().feedback; },
    saveReadiness(value) { return S().transact((data) => { data.readiness = { ...value, updatedAt: new Date().toISOString() }; return data.readiness; }); },
    getReadiness() { return S().read().readiness; },

    submitFeedback(sessionId, feedback) {
      return API().post(`/api/v1/training/sessions/${sessionId}/feedback`, {
        fatigue_level: feedback.fatigue_level,
        soreness_level: feedback.soreness_level,
        pain_presence: feedback.pain_presence,
        pain_location: feedback.pain_location,
        pain_level: feedback.pain_level,
        completion_rate: feedback.completion_rate,
        subjective_feedback: feedback.subjective_feedback,
        feedback_regions: feedback.feedback_regions
      })
        .then(res => { this.saveFeedback({ sessionId, ...feedback, collectedAt: new Date().toISOString() }); return res.data; })
        .catch(err => { console.error('Submit feedback failed:', err); return null; });
    },

    getTrainingHistory(limit = 20) {
      return API().get(`/api/v1/training/history?limit=${limit}`)
        .then(res => res.data)
        .catch(err => { console.error('Get training history failed:', err); return null; });
    },

    getWeekAnalysis(planId, weekNum) {
      return API().get(`/api/v1/training/plans/${planId}/analysis/week-${weekNum}`)
        .then(res => res.data)
        .catch(err => { console.error('Get week analysis failed:', err); return null; });
    }
  };
}());
