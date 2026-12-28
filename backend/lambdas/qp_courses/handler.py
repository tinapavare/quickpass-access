"""Catálogo de eventos de la organización: listar, crear, editar y agregar sesiones.

Los eventos comparten tabla con #PROFILE y #OPERATOR#*. Dos barreras los separan: el formato de
`course_id` y la condición de clave de la consulta.
"""

from botocore.exceptions import ClientError

from shared import config, dynamo, projections, validation
from shared.auth import ORGANIZER, STAFF
from shared.errors import ApiError
from shared.http import Request, Route, create_handler

_ORGANIZER_ONLY = frozenset({ORGANIZER})
_CONDITION_FAILED = "ConditionalCheckFailedException"


def _not_found(course_id: str) -> ApiError:
    return ApiError("COURSE_NOT_FOUND", f"El evento {course_id} no existe en tu organización.")


def _rejected_item(error: ClientError) -> dict | None:
    """Ítem vigente cuando falla la condición. Cualquier otro error se propaga."""
    if dynamo.error_code(error) != _CONDITION_FAILED:
        raise error
    return dynamo.from_item(error.response.get("Item"))


def list_courses(request: Request) -> tuple[int, dict]:
    org_id = request.identity.org_id
    courses = dynamo.query_all(
        config.COURSES_TABLE,
        # "#" ordena antes que "-", el menor carácter de un course_id: excluye perfil y operadores.
        "org_id = :org AND course_id >= :first",
        {":org": org_id, ":first": "-"},
        fields=projections.COURSE_FIELDS,
        ConsistentRead=True,
    )
    courses.sort(key=lambda course: course["created_at"], reverse=True)
    return 200, {"org_id": org_id, "courses": [projections.course(c) for c in courses]}


def create_course(request: Request) -> tuple[int, dict]:
    body = request.json()
    course = {
        "org_id": request.identity.org_id,
        "course_id": validation.course_id(body.get("course_id")),
        "course_name": validation.course_name(body.get("course_name")),
        "sessions": validation.sessions(body.get("sessions", ["S01"])),
        "status": config.COURSE_ACTIVE,
        "created_at": config.to_iso(config.utc_now()),
    }
    try:
        dynamo.client.put_item(
            TableName=config.COURSES_TABLE,
            Item=dynamo.to_item(course),
            ConditionExpression="attribute_not_exists(course_id)",
            ReturnValuesOnConditionCheckFailure="ALL_OLD",
        )
    except ClientError as error:
        # Un ítem idéntico es la escritura propia que el SDK reintentó, no un duplicado.
        if _rejected_item(error) != course:
            raise ApiError(
                "COURSE_ALREADY_EXISTS",
                f"Ya existe el evento {course['course_id']} dentro de tu organización.",
            ) from error
    return 201, projections.course(course)


def update_course(request: Request) -> tuple[int, dict]:
    course_id = validation.course_id(request.path("course_id"))
    body = request.json()
    changes = {}
    if "course_name" in body:
        changes["course_name"] = validation.course_name(body["course_name"])
    if "status" in body:
        if body["status"] not in (config.COURSE_ACTIVE, config.COURSE_ARCHIVED):
            raise ApiError(
                "INVALID_PAYLOAD", "El estado del evento solo puede ser activo o archivado."
            )
        changes["status"] = body["status"]
    if not changes:
        raise ApiError("INVALID_PAYLOAD", "Envía course_name o status para actualizar el evento.")

    changes["updated_at"] = config.to_iso(config.utc_now())
    try:
        response = dynamo.client.update_item(
            TableName=config.COURSES_TABLE,
            Key=dynamo.to_item({"org_id": request.identity.org_id, "course_id": course_id}),
            UpdateExpression="SET " + ", ".join(f"#{name} = :{name}" for name in changes),
            # Sin esta condición, UpdateItem crearía un evento incompleto.
            ConditionExpression="attribute_exists(course_id)",
            ExpressionAttributeNames={f"#{name}": name for name in changes},
            ExpressionAttributeValues=dynamo.to_item({f":{k}": v for k, v in changes.items()}),
            ReturnValues="ALL_NEW",
        )
    except ClientError as error:
        _rejected_item(error)
        raise _not_found(course_id) from error
    return 200, projections.course(dynamo.from_item(response["Attributes"]))


def _explain_session_rejection(
    course: dict | None, course_id: str, session_id: str, now: str
) -> dict:
    """Causa del rechazo en el orden del contrato. Devuelve el curso si la escritura fue propia."""
    if course is None:
        raise _not_found(course_id)
    if course["status"] == config.COURSE_ARCHIVED:
        raise ApiError(
            "COURSE_ARCHIVED",
            "Este evento está archivado. Reactívalo antes de agregar nuevas sesiones.",
        )
    if session_id in course["sessions"]:
        # Un reintento del SDK deja la sesión al final y con esta misma hora.
        if course["sessions"][-1] == session_id and course.get("updated_at") == now:
            return course
        raise ApiError(
            "SESSION_ALREADY_EXISTS", f"La sesión {session_id} ya existe en {course_id}."
        )
    raise ApiError("INVALID_PAYLOAD", "Un evento puede tener máximo 30 sesiones.")


def add_session(request: Request) -> tuple[int, dict]:
    course_id = validation.course_id(request.path("course_id"))
    session_id = validation.session_id(request.json().get("session_id"))
    now = config.to_iso(config.utc_now())
    try:
        # Una sola escritura condicional: dos altas simultáneas no repiten ni superan el límite.
        response = dynamo.client.update_item(
            TableName=config.COURSES_TABLE,
            Key=dynamo.to_item({"org_id": request.identity.org_id, "course_id": course_id}),
            UpdateExpression="SET sessions = list_append(sessions, :added), updated_at = :now",
            ConditionExpression=(
                "#status = :active AND NOT contains(sessions, :session) AND size(sessions) < :max"
            ),
            ExpressionAttributeNames={"#status": "status"},
            ExpressionAttributeValues=dynamo.to_item(
                {
                    ":added": [session_id],
                    ":session": session_id,
                    ":now": now,
                    ":active": config.COURSE_ACTIVE,
                    ":max": config.MAX_SESSIONS,
                }
            ),
            ReturnValues="ALL_NEW",
            ReturnValuesOnConditionCheckFailure="ALL_OLD",
        )
        course = dynamo.from_item(response["Attributes"])
    except ClientError as error:
        course = _explain_session_rejection(_rejected_item(error), course_id, session_id, now)
    return 200, projections.course(course)


lambda_handler = create_handler(
    {
        ("GET", "/courses"): Route(list_courses, roles=STAFF),
        ("POST", "/courses"): Route(create_course, roles=_ORGANIZER_ONLY),
        ("PATCH", "/courses/{course_id}"): Route(update_course, roles=_ORGANIZER_ONLY),
        ("POST", "/courses/{course_id}/sessions"): Route(add_session, roles=_ORGANIZER_ONLY),
    }
)
