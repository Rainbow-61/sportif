"""Safety check service for training feedback."""


WARNING_SYMPTOMS = [
    "chest_pain",
    "fainting",
    "abnormal_breathing",
    "heart_palpitations"
]


def check_pain_warnings(feedback_data: dict) -> tuple:
    """Check for pain-related warnings."""

    pain_level = feedback_data.get("pain_level", 0)
    pain_presence = feedback_data.get("pain_presence", False)
    pain_description = feedback_data.get("pain_description", "").lower()

    if pain_level >= 8 or ("sharp" in pain_description or "acute" in pain_description):
        return True, "Sharp or severe pain detected - recommend stopping this exercise"

    if pain_level >= 7 and pain_presence:
        return True, "High pain level detected - consider stopping or modifying exercise"

    return False, ""


def check_recovery_status(feedback_data: dict, recent_feedback_history: list = None) -> tuple:
    """Check if recovery status is adequate."""

    if not recent_feedback_history or len(recent_feedback_history) < 2:
        return True, ""

    last_three_fatigue = [f.get("fatigue_level", 0) for f in recent_feedback_history[-3:]]

    if all(level >= 8 for level in last_three_fatigue):
        return False, "Poor recovery detected - high fatigue for 3 consecutive sessions"

    soreness_levels = [f.get("soreness_level", 0) for f in recent_feedback_history[-5:]]
    avg_soreness = sum(soreness_levels) / len(soreness_levels) if soreness_levels else 0

    if avg_soreness > 7:
        return False, "Excessive soreness - recommend active recovery or rest day"

    return True, ""


def check_warning_symptoms(symptom_list: list) -> tuple:
    """Check for medical warning symptoms."""

    serious_symptoms = []
    for symptom in symptom_list:
        if symptom in WARNING_SYMPTOMS:
            serious_symptoms.append(symptom)

    if serious_symptoms:
        symptom_names = ", ".join(serious_symptoms)
        return False, f"Serious symptoms detected: {symptom_names} - seek medical attention"

    return True, ""


def should_halt_training(feedback_data: dict, recent_feedback_history: list = None) -> tuple:
    """Determine if training should be halted immediately."""

    pain_warning, pain_msg = check_pain_warnings(feedback_data)
    if pain_warning and feedback_data.get("pain_level", 0) >= 8:
        return True, f"⚠️ {pain_msg}"

    symptom_list = feedback_data.get("warning_symptoms", [])
    symptoms_ok, symptoms_msg = check_warning_symptoms(symptom_list)
    if not symptoms_ok:
        return True, f"🚨 {symptoms_msg}"

    recovery_ok, recovery_msg = check_recovery_status(feedback_data, recent_feedback_history)
    if not recovery_ok and "Poor recovery" in recovery_msg:
        return True, f"⚠️ {recovery_msg}"

    return False, ""


def validate_feedback_data(feedback_data: dict) -> tuple:
    """Validate feedback data completeness."""

    required_fields = ["fatigue_level", "soreness_level", "completion_rate"]
    missing = [f for f in required_fields if f not in feedback_data or feedback_data[f] is None]

    if missing:
        return False, f"Missing required feedback fields: {', '.join(missing)}"

    fatigue = feedback_data.get("fatigue_level")
    soreness = feedback_data.get("soreness_level")
    completion = feedback_data.get("completion_rate")
    pain_level = feedback_data.get("pain_level", 0)

    if not (0 <= fatigue <= 10):
        return False, "Fatigue level must be 0-10"

    if not (0 <= soreness <= 10):
        return False, "Soreness level must be 0-10"

    if not (0 <= completion <= 100):
        return False, "Completion rate must be 0-100"

    if feedback_data.get("pain_presence") and (not (0 <= pain_level <= 10)):
        return False, "Pain level must be 0-10 when pain is present"

    return True, ""


def generate_adjustment_suggestion(feedback_analysis: dict) -> dict:
    """Generate training adjustment suggestion based on feedback analysis."""

    avg_fatigue = feedback_analysis.get("avg_fatigue", 0)
    avg_soreness = feedback_analysis.get("avg_soreness", 0)
    completion_rate = feedback_analysis.get("avg_completion_rate", 0)
    pain_sessions = feedback_analysis.get("pain_sessions", 0)

    suggestion = {
        "intensity_adjustment": "maintain",
        "intensity_delta": 0.0,
        "reason": "Performance is within normal range",
        "actions": []
    }

    if avg_fatigue < 4 and completion_rate > 90 and pain_sessions == 0:
        suggestion["intensity_adjustment"] = "increase"
        suggestion["intensity_delta"] = 0.05
        suggestion["reason"] = "Recovery is good, performance is high"
        suggestion["actions"] = ["Increase weight by 5%", "Add 1 extra set to main exercises"]

    elif avg_fatigue > 8 or pain_sessions > 1:
        suggestion["intensity_adjustment"] = "decrease"
        suggestion["intensity_delta"] = -0.1
        suggestion["reason"] = "High fatigue or pain detected"
        suggestion["actions"] = ["Reduce weight by 10%", "Take an extra rest day", "Focus on recovery"]

    elif avg_soreness > 7:
        suggestion["intensity_adjustment"] = "decrease"
        suggestion["intensity_delta"] = -0.05
        suggestion["reason"] = "Excessive soreness"
        suggestion["actions"] = ["Reduce volume by 1 set per exercise", "Use active recovery techniques"]

    elif completion_rate < 75:
        suggestion["intensity_adjustment"] = "maintain"
        suggestion["intensity_delta"] = 0.0
        suggestion["reason"] = "Incomplete sessions, focus on consistency"
        suggestion["actions"] = ["Check form and technique", "Verify if weight is appropriate", "Ensure proper rest between sets"]

    return suggestion


class SafetyCheckService:
    """Class wrapper for safety check service functions (for backward compatibility)."""

    @staticmethod
    def check_pain(feedback_data: dict) -> tuple:
        """Check pain warnings."""
        return check_pain_warnings(feedback_data)

    @staticmethod
    def check_recovery(feedback_data: dict, recent_feedback_history: list = None) -> tuple:
        """Check recovery status."""
        return check_recovery_status(feedback_data, recent_feedback_history)

    @staticmethod
    def check_symptoms(symptom_list: list) -> tuple:
        """Check warning symptoms."""
        return check_warning_symptoms(symptom_list)

    @staticmethod
    def should_halt(feedback_data: dict, recent_feedback_history: list = None) -> tuple:
        """Check if training should halt."""
        return should_halt_training(feedback_data, recent_feedback_history)

    @staticmethod
    def validate_feedback(feedback_data: dict) -> tuple:
        """Validate feedback data."""
        return validate_feedback_data(feedback_data)

    @staticmethod
    def generate_adjustment(feedback_analysis: dict) -> dict:
        """Generate adjustment suggestion."""
        return generate_adjustment_suggestion(feedback_analysis)
