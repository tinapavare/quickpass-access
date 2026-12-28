"""GET /courses/{course_id}/summary: aforo de una sesión o consolidado del curso."""

from lambdas.qp_course_summary import metrics
from shared import config, dynamo, projections, validation
from shared.auth import OPERATOR, STAFF
from shared.errors import ApiError
from shared.http import Request, Route, create_handler


def _get_tickets(org_id: str, course_id: str, session_id: str, fields=None) -> list[dict]:
    """Pases del Sparse GSI, del más nuevo al más antiguo. Los candados ENR# no están en él."""
    condition = "org_course_pk = :course"
    values = {":course": f"{org_id}#{course_id}"}
    if session_id:
        condition += " AND session_id = :session"
        values[":session"] = session_id
    return dynamo.query_all(
        config.TICKETS_TABLE, condition, values, fields=fields, IndexName=config.TICKETS_GSI
    )


def get_summary(request: Request) -> tuple[int, dict]:
    identity = request.identity
    is_operator = identity.role == OPERATOR
    raw_session = (request.query("session_id") or "").strip(" ")
    if is_operator and not raw_session:
        raise ApiError(
            "FORBIDDEN_ROLE",
            "El reporte consolidado con datos personales es exclusivo del rol Organizador.",
        )
    course_id = validation.course_id(request.path("course_id"))
    session_id = validation.session_id(raw_session) if raw_session else ""

    course = dynamo.get_item(
        config.COURSES_TABLE,
        {"org_id": identity.org_id, "course_id": course_id},
        fields=("course_name", "sessions"),
    )
    if course is None:
        raise ApiError("COURSE_NOT_FOUND", f"El evento {course_id} no existe en tu organización.")

    summary = {
        "org_id": identity.org_id,
        "course_id": course_id,
        "course_name": course["course_name"],
        "generated_at": config.to_iso(config.utc_now()),
    }
    if is_operator:
        # Solo se lee el estado: los datos personales ni siquiera llegan a la Lambda (RN-03).
        tickets = _get_tickets(identity.org_id, course_id, session_id, fields=("status",))
    else:
        tickets = _get_tickets(identity.org_id, course_id, session_id)
        tickets.sort(key=lambda ticket: ticket["created_at"], reverse=True)

    if session_id:
        return 200, {
            **summary,
            "session_id": session_id,
            "mode": "session_detail",
            "summary": metrics.session_metrics(session_id, tickets),
            "tickets": [] if is_operator else [projections.ticket(t) for t in tickets],
        }
    sessions = metrics.by_session(course["sessions"], tickets)
    return 200, {
        **summary,
        "mode": "course_consolidated",
        "global_summary": metrics.global_summary(sessions),
        "by_session": sessions,
        "by_attendee": metrics.by_attendee(tickets),
    }


lambda_handler = create_handler(
    {("GET", "/courses/{course_id}/summary"): Route(get_summary, roles=STAFF)}
)
