"""Métricas de asistencia con las mismas cifras y el mismo orden que frontend/js/api.js.

Los pases deben llegar del más nuevo al más antiguo: así se resuelven los empates.
"""

import math
import re
import unicodedata

from shared.config import STATUS_CANCELLED, STATUS_CHECKED_IN, STATUS_REGISTERED

_PRIORITY = {STATUS_CHECKED_IN: 3, STATUS_REGISTERED: 2, STATUS_CANCELLED: 1}
_PUNCTUATION = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$"  # Orden de Intl.Collator


def attendance_rate(checked_in: int, active: int) -> float:
    """Porcentaje con un decimal. `floor(x + 0.5)` redondea los empates como `Math.round`."""
    return math.floor(checked_in / active * 1000 + 0.5) / 10 if active else 0.0


def _rank(char: str) -> tuple:
    if char.isspace():
        return (0, 0, "")
    if char in _PUNCTUATION:
        return (1, _PUNCTUATION.index(char), "")
    if char.isdigit():
        return (3, 0, char)
    return (4 if char.isalpha() else 2, 0, char)


def name_key(name: str) -> tuple:
    """Orden alfabético español, como `localeCompare(…, "es")`, sin depender del sistema.

    Compara primero letras, luego tildes y al final mayúsculas. NFC va antes de separar las
    tildes para que una "ñ" descompuesta también se reconozca como letra propia.
    """
    letters, accents, capitals = [], [], []
    for char in unicodedata.normalize("NFC", name):
        lower = char.lower()
        if lower == "ñ":
            letters.append((4, 0, "n\uffff"))  # Después de toda la "n" y antes de la "o"
            accents.append("")
            capitals.append(char != lower)
            continue
        parts = unicodedata.normalize("NFKD", lower)
        marks = "".join(c for c in parts if unicodedata.category(c) == "Mn")
        for base in (c for c in parts if unicodedata.category(c) != "Mn"):
            letters.append(_rank(base))
            accents.append(marks)
            capitals.append(char != lower)
    return letters, accents, capitals


def session_key(session_id: str) -> list:
    """Orden natural: S2 antes que S10."""
    return [
        (3, int(part), "") if part.isdigit() else _rank(part)
        for part in re.findall(r"\d+|\D", session_id.lower())
    ]


def session_metrics(session_id: str, tickets: list[dict]) -> dict:
    statuses = [ticket["status"] for ticket in tickets]
    checked_in = statuses.count(STATUS_CHECKED_IN)
    cancelled = statuses.count(STATUS_CANCELLED)
    active = len(statuses) - cancelled
    return {
        "session_id": session_id,
        "registered": statuses.count(STATUS_REGISTERED),
        "checked_in": checked_in,
        "cancelled": cancelled,
        "total_active": active,
        "attendance_rate_pct": attendance_rate(checked_in, active),
    }


def by_session(declared: list[str], tickets: list[dict]) -> list[dict]:
    """Una fila por sesión declarada, aunque no tenga pases."""
    groups = {session_id: [] for session_id in declared}
    for ticket in tickets:
        groups.setdefault(ticket["session_id"], []).append(ticket)
    return [session_metrics(s, groups[s]) for s in sorted(groups, key=session_key)]


def global_summary(sessions: list[dict]) -> dict:
    active = sum(s["total_active"] for s in sessions)
    checked_in = sum(s["checked_in"] for s in sessions)
    return {
        "total_sessions": len(sessions),
        "total_active_enrollments": active,
        "total_checked_in": checked_in,
        "total_cancelled": sum(s["cancelled"] for s in sessions),
        "attendance_rate_pct": attendance_rate(checked_in, active),
    }


def by_attendee(tickets: list[dict]) -> list[dict]:
    """Una fila por persona. Si repite sesión, gana ingresado > registrado > anulado."""
    people = {}
    for ticket in tickets:
        person = people.setdefault(
            ticket["attendee_id"], {"name": ticket["attendee_name"], "sessions": {}}
        )
        session_id, status = ticket["session_id"], ticket["status"]
        previous = person["sessions"].get(session_id)
        if previous is None or _PRIORITY[status] > _PRIORITY[previous]:
            person["sessions"][session_id] = status

    rows = []
    for attendee_id, person in people.items():
        statuses = list(person["sessions"].values())
        attended = statuses.count(STATUS_CHECKED_IN)
        active = len(statuses) - statuses.count(STATUS_CANCELLED)
        rows.append(
            {
                "attendee_id": attendee_id,
                "attendee_name": person["name"],
                "sessions_attended": attended,
                "total_sessions": active,
                "attendance_rate_pct": attendance_rate(attended, active),
                "sessions_detail": person["sessions"],
            }
        )
    return sorted(rows, key=lambda row: name_key(row["attendee_name"]))
