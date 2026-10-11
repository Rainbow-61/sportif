(function () {
  const S = () => window.SportifStorage;
  const M = () => window.SportifModels;
  const names = {
    squat: ['深蹲', 'Squat'], pushup: ['俯卧撑', 'Push-up'], row: ['划船', 'Row'], hinge: ['髋铰链', 'Hip hinge'], press: ['推举', 'Overhead press'], bridge: ['臀桥', 'Glute bridge'], lunge: ['分腿蹲', 'Split squat'], deadbug: ['死虫式', 'Dead bug'], carry: ['负重行走', 'Loaded carry'], stepup: ['台阶上步', 'Step-up'], pulldown: ['高位下拉', 'Lat pulldown'], plank: ['平板支撑', 'Plank'], cardio: ['低冲击有氧', 'Low-impact cardio']
  };
  const catalog = {
    squat: { regions:['quads','glutes'], equipment:['bodyweight'], alt:'bridge' }, pushup:{regions:['pecs','triceps'],equipment:['bodyweight'],alt:'press'}, row:{regions:['lats','biceps'],equipment:['band','dumbbell','machine'],alt:'deadbug'}, hinge:{regions:['hamstrings','glutes'],equipment:['bodyweight'],alt:'bridge'}, press:{regions:['deltoids','triceps'],equipment:['band','dumbbell','machine'],alt:'pushup'}, bridge:{regions:['glutes','hamstrings'],equipment:['bodyweight'],alt:'deadbug'}, lunge:{regions:['quads','glutes'],equipment:['bodyweight'],alt:'bridge'}, deadbug:{regions:['abs'],equipment:['bodyweight'],alt:'plank'}, carry:{regions:['forearms','traps','abs'],equipment:['dumbbell'],alt:'plank'}, stepup:{regions:['quads','glutes'],equipment:['bench'],alt:'bridge'}, pulldown:{regions:['lats','biceps'],equipment:['machine','band'],alt:'deadbug'}, plank:{regions:['abs','obliques'],equipment:['bodyweight'],alt:'deadbug'}, cardio:{regions:['cardio'],equipment:['bodyweight'],alt:'cardio'}
  };
  const has = (profile, exercise) => catalog[exercise].equipment.includes('bodyweight') || catalog[exercise].equipment.some((x) => profile.equipment.includes(x)) || profile.environment === 'gym';
  const painText = (p) => `${p.injuryHistory || ''} ${p.currentPain || ''}`.toLowerCase();
  function unsafe(profile, exercise) {
    const text = painText(profile); const regions = catalog[exercise].regions;
    return (/(膝|knee)/.test(text) && regions.includes('quads')) || (/(肩|shoulder)/.test(text) && ['pecs','deltoids'].some((x)=>regions.includes(x))) || (/(背|腰|back)/.test(text) && exercise === 'hinge');
  }
  function choose(profile, key) { let selected = key; if (!has(profile, selected) || unsafe(profile, selected)) selected = catalog[selected].alt; if (!has(profile, selected) || unsafe(profile, selected)) selected = 'deadbug'; return selected; }
  function exercise(profile, key, order, sets, reps) {
    const selected = choose(profile, key); const alt = choose(profile, catalog[selected].alt);
    return { id: M().id('ex'), exerciseId:selected, name:{zh:names[selected][0],en:names[selected][1]}, order, regions:catalog[selected].regions, sets:Array.from({length:sets},(_,i)=>M().exerciseSet({exerciseId:selected,order:i+1,targetReps:reps})), restSeconds:selected==='cardio'?30:60, progression:{zh:'全部完成且 RPE 不高于 7 时，下次仅增加 1 组或 1-2 次。',en:'If all sets are completed at RPE 7 or below, add only one set or 1-2 reps next time.'}, alternative:{exerciseId:alt,name:{zh:names[alt][0],en:names[alt][1]},regions:catalog[alt].regions} };
  }
  function scheduleDates(frequency) { const offsets = frequency===2?[0,3]:frequency===3?[0,2,4]:frequency===4?[0,1,3,5]:[0,1,2,4,5].slice(0,frequency); const start=new Date(); return offsets.map((offset)=>{const d=new Date(start);d.setDate(d.getDate()+offset);return d.toISOString().slice(0,10);}); }
  function generate(profile, goal) {
    const frequency=Math.max(2,Math.min(5,Number(profile.weeklyFrequency)||2)); const duration=Math.max(25,Math.min(90,Number(profile.sessionDuration)||40));
    const baseSets=profile.experienceLevel==='experienced'?3:2; const short=duration<40; const templates={hypertrophy:[['squat','pushup','row','hinge'],['lunge','press','pulldown','bridge']],fat_loss:[['squat','pushup','cardio','deadbug'],['lunge','row','cardio','bridge']],strength:[['squat','pushup','row','hinge'],['lunge','press','pulldown','carry']],conditioning:[['squat','pushup','row','cardio'],['hinge','press','deadbug','cardio']]};
    const dates=scheduleDates(frequency); const sessions=dates.map((date,i)=>{const keys=templates[goal][i%2].slice(0,short?3:4); const exercises=keys.map((key,j)=>exercise(profile,key,j+1,baseSets,key==='cardio'?60:(goal==='strength'?6:10))); return M().workoutSession({planId:'pending',scheduledDate:date,sessionType:i%2?'B':'A',focusRegions:[...new Set(exercises.flatMap((x)=>x.regions))],estimatedDuration:duration,warmup:{zh:'5-8 分钟轻活动与关节准备',en:'5-8 minutes of light movement and joint preparation'},cooldown:{zh:'5 分钟低强度整理与呼吸',en:'5 minutes of easy cooldown and breathing'},exercises,status:'scheduled'});});
    const plan=M().trainingPlan({profileId:profile.id,goal,weeks:[{number:1,sessions:sessions.map((x)=>x.id)}]}); sessions.forEach((x)=>x.planId=plan.id);
    S().transact((data)=>{data.plans.forEach((x)=>{if(x.status==='active')x.status='replaced';});data.plans.push(plan);data.workouts.push(...sessions);}); return plan;
  }
  function adjustNext(completed, feedback) {
    const plan=repository.getById(completed.planId); if(!plan)return null; const next=repository.getSessions(plan.id).find((x)=>x.status==='scheduled'&&x.scheduledDate>=completed.scheduledDate); if(!next)return null;
    const severe=Number(feedback.pain)>=3; const poor=Number(feedback.fatigue)>=4||Number(feedback.soreness)>=4; let reason={zh:'数据仍有限，下一次维持保守训练量。',en:'Data is still limited, so the next session keeps a conservative volume.'};
    if(severe){next.exercises=next.exercises.map((ex)=>({...ex,exerciseId:ex.alternative.exerciseId,name:ex.alternative.name,sets:ex.sets.slice(0,Math.max(1,ex.sets.length-1))}));reason={zh:'根据上次明显疼痛反馈，下一次将替换相关动作并降低训练量。',en:'Based on notable pain in the last session, related exercises are replaced and volume is reduced.'};}
    else if(poor){next.exercises.forEach((ex)=>ex.sets=ex.sets.slice(0,Math.max(1,ex.sets.length-1)));reason={zh:'根据恢复反馈，下一次训练减少一组并保持低强度。',en:'Based on recovery feedback, the next session removes one set and stays low intensity.'};}
    else {const completedSets=completed.exercises.flatMap((x)=>x.sets).filter((x)=>x.completed); if(completedSets.length&&completedSets.every((x)=>Number(x.rpe||10)<=7)){next.exercises.forEach((ex)=>ex.sets.push(M().exerciseSet({exerciseId:ex.exerciseId,order:ex.sets.length+1,targetReps:ex.sets[0].targetReps})));reason={zh:'根据连续完成且 RPE 合理，下一次训练增加一组。',en:'Because sets were completed at a reasonable RPE, the next session adds one set.'};}}
    next.adjustmentReason=reason; window.WorkoutRepository.save(next); return {session:next,reason};
  }
  const repository=window.PlanRepository={getAll:()=>S().read().plans,getById(id){return this.getAll().find((x)=>x.id===id)||null;},getActive(){return this.getAll().find((x)=>x.status==='active')||null;},getSessions(id){return window.WorkoutRepository.getByPlan(id).sort((a,b)=>a.scheduledDate.localeCompare(b.scheduledDate));},save(value){return S().transact((data)=>{const i=data.plans.findIndex((x)=>x.id===value.id);if(i<0)data.plans.push(value);else data.plans[i]=value;return value;});},update(id,patch){const old=this.getById(id);return old?this.save({...old,...patch,updatedAt:M().now()}):null;},delete(id){return S().transact((data)=>{data.plans=data.plans.filter((x)=>x.id!==id);data.workouts=data.workouts.filter((x)=>x.planId!==id);return true;});},generate,adjustNext};
}());
