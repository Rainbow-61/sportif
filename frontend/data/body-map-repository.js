(function () {
  const API = () => window.SportifAPI;

  const muscleGroups = [
    { id: 'chest', zh: '胸部', en: 'Chest', region: 'upper' },
    { id: 'back', zh: '背部', en: 'Back', region: 'upper' },
    { id: 'shoulders', zh: '肩部', en: 'Shoulders', region: 'upper' },
    { id: 'biceps', zh: '二头肌', en: 'Biceps', region: 'upper' },
    { id: 'triceps', zh: '三头肌', en: 'Triceps', region: 'upper' },
    { id: 'forearms', zh: '前臂', en: 'Forearms', region: 'upper' },
    { id: 'core', zh: '核心', en: 'Core', region: 'core' },
    { id: 'quads', zh: '股四头肌', en: 'Quadriceps', region: 'lower' },
    { id: 'hamstrings', zh: '腘绳肌', en: 'Hamstrings', region: 'lower' },
    { id: 'glutes', zh: '臀部', en: 'Glutes', region: 'lower' },
    { id: 'calves', zh: '小腿', en: 'Calves', region: 'lower' },
    { id: 'neck', zh: '颈部', en: 'Neck', region: 'upper' }
  ];

  window.BodyMapRepository = {
    initialize() {
      return API().post('/api/v1/body-map/initialize', {})
        .then(res => res.data)
        .catch(err => { console.error('Body map init failed:', err); return null; });
    },

    getMap(viewType = 'muscle') {
      return API().get(`/api/v1/body-map/${viewType}`)
        .then(res => res.data)
        .catch(err => { console.error('Get body map failed:', err); return null; });
    },

    setTrainingFocus(muscleGroupId, focus = true) {
      return API().post('/api/v1/body-map/training-focus', {
        muscle_group_id: muscleGroupId,
        focus
      })
        .then(res => res.data)
        .catch(err => { console.error('Set training focus failed:', err); return null; });
    },

    recordFeedbackRegions(trainingSessionId, regions) {
      return API().post('/api/v1/body-map/feedback-regions', {
        training_session_id: trainingSessionId,
        regions
      })
        .then(res => res.data)
        .catch(err => { console.error('Record feedback regions failed:', err); return null; });
    },

    getHeatmap(weeks = 4) {
      return API().get(`/api/v1/body-map/heatmap?weeks=${weeks}`)
        .then(res => res.data)
        .catch(err => { console.error('Get heatmap failed:', err); return null; });
    },

    getMuscleGroups() {
      return muscleGroups;
    },

    getMuscleGroupById(id) {
      return muscleGroups.find(mg => mg.id === id);
    },

    getRegion(id) {
      return {
        id,
        names: { zh: window.enhancedMuscleMapZhLabels?.[id] || id, en: window.enhancedMuscleMapData?.[id]?.label?.en || id }
      };
    },

    getModes() {
      return ['muscles', 'joints'];
    },

    getViews() {
      return ['front', 'back'];
    }
  };
}());
