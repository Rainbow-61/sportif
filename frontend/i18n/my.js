/**
 * 「我的」页（my.html）页面词典。
 *
 * 只放**页面专属**文案：my-app.js 里的 alert / confirm / prompt 提示语。
 * 静态文案（会员卡片、账户设置、隐私安全等）已由 script.js 公共词典的 `my_*` 词条承担，
 * 这里不重复定义（README：能复用公共层就不要在页面层重建）。
 *
 * 约定：每个键 zh / en 都必须给且非空；键名 `<page>_<semantic>`。
 */
window.SPORTIF_I18N_PAGE = Object.assign(window.SPORTIF_I18N_PAGE || {}, {
  // ─── 个人资料（默认 tab，2026-10-17）──────────────────────────────────
  // 静态文案（HTML）与 my-app.js 里的运行时提示都放页面词典：只有这一页用得到。
  // ⚠️ HTML 的内联中文必须与这里的 zh 一字不差（page-integrity 的无死键/兜底守门）。
  'my_tab_profile': { zh: '个人资料', en: 'Profile' },
  'my_profile_basic': { zh: '身体基本信息', en: 'Body basics' },
  'my_profile_height': { zh: '身高（cm）', en: 'Height (cm)' },
  'my_profile_weight': { zh: '体重（kg）', en: 'Weight (kg)' },
  'my_profile_bmi': { zh: 'BMI', en: 'BMI' },
  'my_profile_bmi_placeholder': {
    zh: '填身高体重后自动计算',
    en: 'Calculated from height and weight',
  },
  'my_profile_age': { zh: '年龄', en: 'Age' },
  'my_profile_gender': { zh: '性别', en: 'Sex' },
  'my_profile_gender_male': { zh: '男', en: 'Male' },
  'my_profile_gender_female': { zh: '女', en: 'Female' },
  'my_profile_gender_other': { zh: '其他', en: 'Other' },
  'my_profile_unset': { zh: '未填写', en: 'Not set' },
  'my_profile_level': { zh: '训练水平', en: 'Training level' },
  'my_profile_level_beginner': { zh: '初级', en: 'Beginner' },
  'my_profile_level_intermediate': { zh: '中级', en: 'Intermediate' },
  'my_profile_level_advanced': { zh: '高级', en: 'Advanced' },
  'my_profile_goals': { zh: '训练目标（可多选）', en: 'Goals (multiple)' },
  'my_goal_muscle': { zh: '增肌', en: 'Muscle gain' },
  'my_goal_fat': { zh: '减脂', en: 'Fat loss' },
  'my_goal_strength': { zh: '力量', en: 'Strength' },
  'my_goal_endurance': { zh: '耐力', en: 'Endurance' },
  'my_goal_rehab': { zh: '康复', en: 'Rehab' },
  'my_profile_experience': { zh: '运动经历', en: 'Training history' },
  'my_profile_experience_placeholder': {
    zh: '练过什么、练了多久、有没有长期项目',
    en: 'What you have trained, for how long, any long-term sport',
  },
  'my_profile_health': { zh: '健康与伤病史', en: 'Health and injury history' },
  'my_profile_health_hint': {
    zh: '只登记影响训练安全的信息，不收集用药记录。可留空。',
    en: 'Only what affects training safety. No medication records. All optional.',
  },
  'my_profile_injuries': { zh: '伤病史 / 手术', en: 'Injuries / surgery' },
  'my_profile_add_injury': { zh: '+ 添加一条', en: '+ Add one' },
  'my_profile_injury_area': { zh: '部位', en: 'Area' },
  'my_profile_injury_date_hint': { zh: 'YYYY-MM', en: 'YYYY-MM' },
  'my_profile_injury_surgery': { zh: '手术', en: 'Surgery' },
  'my_profile_injury_recovered': { zh: '已恢复', en: 'Recovered' },
  'my_profile_injury_remove': { zh: '删除这一条', en: 'Remove this entry' },
  'my_profile_injury_limit': { zh: '最多 {max} 条', en: 'Up to {max} entries' },
  'my_profile_cardio': { zh: '心血管', en: 'Cardiovascular' },
  'my_profile_cardio_diagnosed': { zh: '确诊心血管疾病', en: 'Diagnosed cardiovascular disease' },
  'my_profile_cardio_family': { zh: '家族史', en: 'Family history' },
  'my_profile_cardio_restricted': { zh: '医生限制过运动强度', en: 'Doctor limited exercise intensity' },
  'my_profile_respiratory': { zh: '呼吸系统', en: 'Respiratory' },
  'my_profile_asthma': { zh: '哮喘', en: 'Asthma' },
  'my_profile_exercise_induced': { zh: '运动诱发不适', en: 'Exercise-induced symptoms' },
  'my_profile_clearance': {
    zh: '已获医生许可（勾选后才能生成新的训练计划）',
    en: 'Cleared by a doctor (required before creating a new plan)',
  },
  'my_profile_med_note': {
    zh: '其他需要教练/系统知道的情况',
    en: 'Anything else your coach or the system should know',
  },
  'my_profile_risk_title': { zh: '需要先获得医生许可', en: 'Doctor clearance required' },
  'my_profile_risk_body': {
    zh: '资料里有心血管或近 12 个月手术记录。生成新的训练计划前，请先请医生确认，然后勾选下面的「已获医生许可」。',
    en: 'Your profile notes cardiovascular disease or surgery within 12 months. Get a doctor to confirm, then tick "Cleared by a doctor" below before creating a new plan.',
  },
  'my_profile_saving': { zh: '保存中…', en: 'Saving…' },
  'my_profile_saved': { zh: '已保存', en: 'Saved' },
  'my_profile_save_failed': { zh: '保存失败，请稍后重试', en: 'Could not save, please retry' },
  'my_profile_load_failed': {
    zh: '资料加载失败，请刷新重试',
    en: 'Could not load your profile, please refresh',
  },
  'my_bmi_underweight': { zh: '偏瘦', en: 'Underweight' },
  'my_bmi_normal': { zh: '正常', en: 'Normal' },
  'my_bmi_overweight': { zh: '超重', en: 'Overweight' },
  'my_bmi_obese': { zh: '肥胖', en: 'Obese' },

  // 密码 / 注销（2026-10）：这两条流程此前只有 mock 实现（`// TODO: 发送到API`），
  // 现在接上了真实端点，于是多了这几条"服务端才会给出"的提示语。
  'my_delete_password_label': {
    zh: '当前密码（用于确认身份）',
    en: 'Current password (to confirm it is you)',
  },
  'my_alert_password_wrong': { zh: '当前密码不正确', en: 'That current password is incorrect' },
  'my_alert_password_unchanged': {
    zh: '新密码不能与当前密码相同',
    en: 'The new password must differ from the current one',
  },
  'my_alert_password_change_failed': {
    zh: '修改密码失败，请稍后重试',
    en: 'Could not change the password. Please try again.',
  },
  'my_alert_delete_password_required': {
    zh: '请输入当前密码以确认注销',
    en: 'Enter your current password to confirm deletion',
  },
  'my_alert_delete_failed': {
    zh: '注销失败，请稍后重试',
    en: 'Could not delete the account. Please try again.',
  },

  // 账户设置
  'my_alert_nickname_empty': { zh: '昵称不能为空', en: 'Nickname cannot be empty' },
  'my_alert_nickname_too_long': {
    zh: '昵称最多 {max} 个字符',
    en: 'Nickname can be at most {max} characters',
  },
  'my_alert_account_saved': { zh: '账户信息已保存', en: 'Account information saved' },
  'my_alert_account_save_failed': {
    zh: '保存失败，请稍后重试',
    en: 'Could not save. Please try again.',
  },

  // 修改密码
  'my_alert_password_fields_required': {
    zh: '请填写所有密码字段',
    en: 'Please fill in all password fields',
  },
  'my_alert_password_mismatch': {
    zh: '新密码和确认密码不一致',
    en: 'The new password and confirmation do not match',
  },
  'my_alert_password_too_short': {
    zh: '密码至少需要8个字符',
    en: 'Password must be at least 8 characters',
  },
  'my_alert_password_changed': { zh: '密码修改成功', en: 'Password changed successfully' },

  // 偏好设置
  'my_alert_preferences_saved': { zh: '偏好设置已保存', en: 'Preferences saved' },

  // 数据导出
  'my_alert_export_success': { zh: '数据导出成功', en: 'Data exported successfully' },

  // 隐私设置
  'my_alert_privacy_saved': { zh: '隐私设置已保存', en: 'Privacy settings saved' },

  // 危险区域：删除账户（二次确认 + 输入 DELETE）
  'my_confirm_delete_account': {
    zh: '确定要删除账户吗？此操作无法撤销，您的所有数据将被永久删除。',
    en: 'Delete your account? This cannot be undone and all your data will be permanently erased.',
  },
  'my_prompt_delete_confirm': {
    zh: '请输入 "DELETE" 以确认删除账户:',
    en: 'Type "DELETE" to confirm account deletion:',
  },
  'my_alert_delete_cancelled': { zh: '取消删除', en: 'Deletion cancelled' },
  'my_alert_account_deleted': { zh: '账户已删除', en: 'Account deleted' },

  // 退出登录
  'my_confirm_logout': { zh: '确定要退出登录吗？', en: 'Are you sure you want to log out?' },
});
