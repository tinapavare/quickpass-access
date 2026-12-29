"""Registro, perfil y operadores contra Cognito y DynamoDB simulados."""

import base64
import itertools
import json
from concurrent.futures import ThreadPoolExecutor

import pytest
from botocore.exceptions import (
    ClientError,
    ConnectTimeoutError,
    EndpointConnectionError,
    ReadTimeoutError,
    SSLError,
)
from support import ORG, OTHER_ORG, WrappedClient, all_keys, claims, invoke, make_event

from lambdas.qp_orgs import cognito as accounts
from lambdas.qp_orgs import service
from shared import config, dynamo, ids

EMAIL = "marta.cocina@ejemplo.com"
PASSWORD = "Segura2026"
ORGANIZER = claims(role="organizador", operator_id="org-4f92a1b2")
PROFILE = {"org_id": ORG, "course_id": "#PROFILE"}


def call(method, path, body=None, user=None, **context):
    event = make_event(method, path, body=body, claims=user)
    status, data, _ = invoke("qp_orgs", event, **context)
    return status, data


def clean(body):
    return {k: v for k, v in body.items() if v is not ...}


def register(context=None, **changes):
    body = {
        "org_name": "Clases de Cocina Doña Marta",
        "email": EMAIL,
        "password": PASSWORD,
        "privacy_accepted": True,
        **changes,
    }
    return call("POST", "/orgs/register", clean(body), **(context or {}))


def create_operator(user=ORGANIZER, **changes):
    body = {
        "display_name": "Portería Principal",
        "email": EMAIL,
        "temporary_password": PASSWORD,
        **changes,
    }
    return call("POST", "/orgs/operators", clean(body), user)


CREATE = [register, create_operator]


def users(client) -> list[dict]:
    found = client.list_users(UserPoolId=config.USER_POOL_ID)["Users"]
    return [{a["Name"]: a["Value"] for a in user["Attributes"]} for user in found]


def items() -> list[dict]:
    found = dynamo.client.scan(TableName="quickpass_courses")["Items"]
    return [dynamo.from_item(item) for item in found]


def put_profile(**changes) -> dict:
    item = {
        **PROFILE,
        "org_name": "Academia Nails Studio",
        "organizer_name": "Laura Admin",
        "org_type": "academia",
        "contact_phone": "+57 300 123 4567",
        "email": "admin@nails.demo",
        "operator_id": "org-4f92a1b2",
        "privacy_accepted_at": "2026-12-15T12:00:00.000Z",
        "created_at": "2026-12-15T12:00:00.000Z",
        **changes,
    }
    dynamo.client.put_item(TableName="quickpass_courses", Item=dynamo.to_item(item))
    return item


def put_operator(operator_id="op-7c1e09ab", org_id=ORG, **changes) -> None:
    item = {
        "org_id": org_id,
        "course_id": f"#OPERATOR#{operator_id}",
        "operator_id": operator_id,
        "display_name": "Portería Norte",
        "email": f"{operator_id}@nails.demo",
        "status": "activo",
        "created_at": "2026-12-22T10:15:00.000Z",
        **changes,
    }
    dynamo.client.put_item(TableName="quickpass_courses", Item=dynamo.to_item(item))


def login(client, email=EMAIL, password=PASSWORD) -> dict:
    """Inicia sesión como lo hará el frontend y devuelve los claims del ID Token."""
    app = client.create_user_pool_client(
        UserPoolId=config.USER_POOL_ID,
        ClientName="web",
        ExplicitAuthFlows=["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
    )["UserPoolClient"]["ClientId"]
    token = client.initiate_auth(
        ClientId=app,
        AuthFlow="USER_PASSWORD_AUTH",
        AuthParameters={"USERNAME": email, "PASSWORD": password},
    )["AuthenticationResult"]["IdToken"]
    payload = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))


def aws_error(code):
    return ClientError({"Error": {"Code": code, "Message": f"fallo de {EMAIL}"}}, "Operacion")


def failing(error, after=None):
    """Operación que falla. Con `after`, primero se aplica y luego se pierde la respuesta."""

    def operation(**kwargs):
        if after:
            after(**kwargs)
        raise error

    return operation


TIMEOUT = ReadTimeoutError(endpoint_url="https://cognito-idp")
NO_CONNECTION = ConnectTimeoutError(endpoint_url="https://cognito-idp")
BROKEN_TLS = SSLError(endpoint_url="https://cognito-idp", error="cortada")
# Así representa botocore un 504 del borde de AWS, sin JSON de error.
GATEWAY_504 = ClientError(
    {"Error": {"Code": "504"}, "ResponseMetadata": {"HTTPStatusCode": 504}}, "AdminCreateUser"
)


def truncated(after):
    """HTTP 200 con el cuerpo cortado: botocore no falla, devuelve una respuesta sin datos."""

    def operation(**kwargs):
        after(**kwargs)
        return {"ResponseMetadata": {"HTTPStatusCode": 200}}

    return operation


# --- Registro de la organización ---


def test_registra_y_permite_iniciar_sesion(cognito):
    status, data = register(
        organizer_name="Marta Gómez", org_type="academia", contact_phone=" 300 "
    )
    assert status == 201
    assert data["org_id"].startswith("ORG-CLASES-")
    assert (data["organizer_name"], data["org_type"], data["contact_phone"]) == (
        "Marta Gómez",
        "academia",
        "300",
    )
    assert data["display_name"] == "Organizador · Clases de Cocina Doña Marta"
    assert (data["role"], data["updated_at"]) == ("organizador", None)

    token = login(cognito)
    assert token["custom:org_id"] == data["org_id"]
    assert token["custom:operator_id"] == data["operator_id"]
    assert token["cognito:groups"] == ["Organizador"]
    assert users(cognito)[0]["email_verified"] == "true"

    (item,) = items()
    assert (item["course_id"], item["privacy_accepted_at"]) == ("#PROFILE", data["created_at"])
    assert PASSWORD not in json.dumps(item)

    # El token recién emitido ya sirve para consultar el perfil.
    assert call("GET", "/orgs/profile", user=token) == (200, data)


def test_valores_por_defecto(cognito):
    _, data = register()
    assert data["organizer_name"] == "Clases de Cocina Doña Marta"
    assert (data["org_type"], data["contact_phone"]) == ("clases", "")


def test_ignora_identificadores_enviados_por_el_cliente(cognito):
    _, data = register(org_id=ORG, operator_id="op-1", role="operador")
    assert data["org_id"] != ORG
    assert data["operator_id"].startswith("org-")
    assert login(cognito)["cognito:groups"] == ["Organizador"]


@pytest.mark.parametrize(
    "changes",
    [
        {"org_name": ...},
        {"org_name": "AB"},
        {"org_name": "x" * 101},
        {"organizer_name": None},
        {"organizer_name": "x" * 81},
        {"org_type": "otro"},
        {"org_type": ""},
        {"org_type": ["clases"]},
        {"contact_phone": "3" * 41},
        {"email": ...},
        {"email": "sin-arroba"},
        {"email": "a b@c.co"},
        {"email": "a@b"},
        {"email": "x" * 124 + "@b.co"},
        {"password": ...},
        {"password": "Corta1"},
        {"password": "sinmayuscula1"},
        {"password": "SINMINUSCULA1"},
        {"password": "SinNumeros"},
        {"password": "Segura٣٣٣٣"},
        {"password": "Segura2026\n"},
        {"password": "Aa1" + "x" * 126},
        {"password": 12345678},
        {"privacy_accepted": ...},
        {"privacy_accepted": "true"},
    ],
)
def test_registro_invalido_no_toca_aws(no_dynamo, changes):
    status, data = register(**changes)
    assert (status, data["error_code"]) == (400, "INVALID_PAYLOAD")


def test_correo_que_crece_al_pasar_a_minusculas(no_dynamo):
    assert register(email="İ" * 123 + "@b.co")[0] == 400


# --- Operadores ---


def test_crea_un_operador_en_la_organizacion_del_token(cognito):
    status, data = create_operator(org_id=OTHER_ORG, email=" Marta.Cocina@Ejemplo.com ")
    assert (status, data["org_id"], data["email"]) == (201, ORG, EMAIL)
    assert (data["role"], data["status"]) == ("operador", "activo")
    assert not {"password", "temporary_password"} & set(data)

    token = login(cognito)
    assert token["custom:org_id"] == ORG
    assert token["cognito:groups"] == ["Operador"]

    put_profile()
    _, profile = call("GET", "/orgs/profile", user=token)
    assert (profile["display_name"], profile["role"]) == ("Portería Principal", "operador")
    assert create_operator(user=token, email="otro@nails.demo")[0] == 403


@pytest.mark.parametrize(
    "changes",
    [
        {"display_name": "A"},
        {"display_name": "x" * 81},
        {"email": "nada"},
        {"temporary_password": "corta"},
        {"temporary_password": ..., "password": PASSWORD},
    ],
)
def test_operador_invalido_no_toca_aws(no_dynamo, changes):
    assert create_operator(**changes)[1]["error_code"] == "INVALID_PAYLOAD"


def test_lista_solo_los_operadores_propios(aws, monkeypatch):
    put_profile()
    for i in range(25):
        put_operator(f"op-{i:02}", created_at=f"2026-12-{(i * 7) % 25 + 1:02}T12:00:00.000Z")
    put_operator("op-ajeno", org_id=OTHER_ORG)
    monkeypatch.setattr(
        dynamo, "client", WrappedClient(aws, query=lambda **kw: aws.query(**kw, Limit=10))
    )
    status, data = call("GET", "/orgs/operators", user=ORGANIZER)
    dates = [o["created_at"] for o in data["operators"]]
    assert (status, len(dates)) == (200, 25)
    assert dates == sorted(dates, reverse=True)
    assert {o["org_id"] for o in data["operators"]} == {ORG}


# --- Perfil ---


def test_el_operador_recibe_el_perfil_reducido(aws, monkeypatch):
    put_profile()
    put_operator()
    read = []

    def spy(**kwargs):
        response = aws.get_item(**kwargs)
        read.append(set(response["Item"]))
        return response

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, get_item=spy))
    status, data = call("GET", "/orgs/profile", user=claims(operator_id="op-7c1e09ab"))
    assert (status, data["display_name"]) == (200, "Portería Norte")
    assert not {"email", "contact_phone", "organizer_name"} & all_keys(data)
    # Los datos del organizador ni siquiera salen de DynamoDB.
    assert read == [{"org_name", "org_type"}, {"display_name"}]


def test_operador_sin_registro_usa_un_nombre_generico(aws, capsys):
    put_profile()
    status, data = call("GET", "/orgs/profile", user=claims())
    assert (status, data["display_name"]) == (200, "Operador")
    assert "OPERATOR_WITHOUT_RECORD" in capsys.readouterr().out


@pytest.mark.parametrize("user", [ORGANIZER, claims()])
def test_perfil_inexistente(aws, user):
    status, data = call("GET", "/orgs/profile", user=user)
    assert (status, data["error_code"]) == (404, "ORG_NOT_FOUND")


def test_editar_conserva_lo_omitido_y_borra_lo_vacio(aws):
    before = put_profile()
    status, data = call("PATCH", "/orgs/profile", {"org_name": " Nuevo Nombre "}, ORGANIZER)
    assert (status, data["org_name"]) == (200, "Nuevo Nombre")
    assert data["display_name"] == "Organizador · Nuevo Nombre"
    assert data["contact_phone"] == before["contact_phone"]
    assert data["updated_at"] is not None

    body = {"org_name": "Nuevo Nombre", "organizer_name": "  ", "contact_phone": ""}
    _, data = call("PATCH", "/orgs/profile", body, ORGANIZER)
    assert (data["organizer_name"], data["contact_phone"]) == ("", "")
    assert call("GET", "/orgs/profile", user=ORGANIZER)[1] == data


def test_editar_no_cambia_campos_protegidos(aws):
    before = put_profile()
    body = {
        "org_name": "Nuevo Nombre",
        "org_id": OTHER_ORG,
        "email": "x@y.co",
        "operator_id": "z",
        "course_id": "#OPERATOR#x",
    }
    assert call("PATCH", "/orgs/profile", body, ORGANIZER)[0] == 200
    (after,) = items()
    assert {k for k in after if after[k] != before.get(k)} == {"org_name", "updated_at"}


def test_editar_no_crea_un_perfil(aws):
    status, data = call("PATCH", "/orgs/profile", {"org_name": "Nuevo Nombre"}, ORGANIZER)
    assert (status, data["error_code"]) == (404, "ORG_NOT_FOUND")
    assert items() == []


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"contact_phone": "300"},
        {"org_name": ""},
        {"org_name": "Nombre", "org_type": ""},
        {"org_name": "Nombre", "contact_phone": None},
    ],
)
def test_edicion_invalida_no_toca_aws(no_dynamo, body):
    assert call("PATCH", "/orgs/profile", body, ORGANIZER)[1]["error_code"] == "INVALID_PAYLOAD"


@pytest.mark.parametrize(
    ("method", "path"),
    [("PATCH", "/orgs/profile"), ("GET", "/orgs/operators"), ("POST", "/orgs/operators")],
)
def test_rutas_exclusivas_del_organizador(no_dynamo, method, path):
    assert call(method, path, {}, claims())[1]["error_code"] == "FORBIDDEN_ROLE"
    assert call(method, path, {}, {})[0] == 401


# --- Correo ya registrado: la cuenta anterior nunca se toca ---


@pytest.mark.parametrize("create", CREATE)
def test_correo_existente_conserva_la_cuenta_previa(cognito, create):
    _, first = register()
    before = users(cognito)
    status, data = create(
        **{"password" if create is register else "temporary_password": "OtraClave1"},
        email=EMAIL.upper(),
    )
    assert (status, data["error_code"]) == (409, "EMAIL_ALREADY_REGISTERED")
    assert users(cognito) == before
    assert login(cognito)["custom:org_id"] == first["org_id"]  # La clave original sigue sirviendo.
    assert len(items()) == 1


def test_registros_simultaneos_del_mismo_correo(cognito):
    with ThreadPoolExecutor(8) as pool:
        results = [status for status, _ in pool.map(lambda _i: register(), range(8))]
    assert sorted(results) == [201] + [409] * 7
    assert (len(users(cognito)), len(items())) == (1, 1)


# --- Rollback ---


@pytest.mark.parametrize("create", CREATE)
@pytest.mark.parametrize(
    ("operation", "code", "expected"),
    [
        ("admin_set_user_password", "InvalidPasswordException", (400, "INVALID_PAYLOAD")),
        ("admin_set_user_password", "InvalidParameterException", (400, "INVALID_PAYLOAD")),
        ("admin_set_user_password", "InternalErrorException", (500, "INTERNAL_ERROR")),
        ("admin_add_user_to_group", "TooManyRequestsException", (429, "TOO_MANY_REQUESTS")),
        ("admin_add_user_to_group", "ResourceNotFoundException", (500, "INTERNAL_ERROR")),
        ("put_item", "ThrottlingException", (500, "INTERNAL_ERROR")),
    ],
)
def test_un_fallo_posterior_borra_la_cuenta(
    aws, cognito, monkeypatch, create, operation, code, expected
):
    module, real = (dynamo, aws) if operation == "put_item" else (accounts, cognito)
    wrapped = WrappedClient(real, **{operation: failing(aws_error(code))})
    monkeypatch.setattr(module, "client", wrapped)
    status, data = create()
    assert (status, data["error_code"]) == expected
    assert (users(cognito), items()) == ([], [])

    monkeypatch.setattr(module, "client", real)
    assert create()[0] == 201  # El correo quedó libre para intentarlo de nuevo.


@pytest.mark.parametrize("operation", ["admin_set_user_password", "admin_add_user_to_group"])
def test_un_tiempo_agotado_posterior_borra_la_cuenta(cognito, monkeypatch, operation):
    wrapped = WrappedClient(cognito, **{operation: failing(TIMEOUT, getattr(cognito, operation))})
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 500
    assert users(cognito) == []


def test_un_org_id_repetido_no_reemplaza_el_perfil_ajeno(cognito, monkeypatch):
    before = put_profile()
    monkeypatch.setattr(ids, "new_org_id", lambda _name: ORG)
    assert register()[0] == 500
    assert (users(cognito), items()) == ([], [before])


def test_reintento_del_sdk_al_guardar_el_perfil(aws, cognito, monkeypatch):
    def applied_twice(**kwargs):
        aws.put_item(**kwargs)
        return aws.put_item(**kwargs)

    monkeypatch.setattr(dynamo, "client", WrappedClient(aws, put_item=applied_twice))
    assert register()[0] == 201
    assert len(users(cognito)) == 1


@pytest.mark.parametrize("failures", [1, 2])
def test_el_rollback_se_reintenta(cognito, monkeypatch, failures, no_sleep):
    attempts = []

    def flaky(**kwargs):
        attempts.append(1)
        if len(attempts) <= failures:
            raise aws_error("TooManyRequestsException")
        return cognito.admin_delete_user(**kwargs)

    wrapped = WrappedClient(
        cognito,
        admin_add_user_to_group=failing(aws_error("InternalErrorException")),
        admin_delete_user=flaky,
    )
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 500
    assert (users(cognito), len(attempts)) == ([], failures + 1)


def test_rollback_sobre_una_cuenta_ya_borrada(cognito, monkeypatch, capsys):
    wrapped = WrappedClient(
        cognito,
        admin_add_user_to_group=failing(aws_error("InternalErrorException")),
        admin_delete_user=failing(aws_error("UserNotFoundException")),
    )
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 500
    assert "ROLLBACK_FAILED" not in capsys.readouterr().out


@pytest.mark.parametrize(
    "error", [aws_error("InternalErrorException"), TIMEOUT, NO_CONNECTION, ValueError()]
)
def test_rollback_fallido_deja_una_alerta_sin_datos_personales(
    cognito, monkeypatch, capsys, no_sleep, error
):
    wrapped = WrappedClient(
        cognito,
        # Aunque la causa fuera un 400, una cuenta a medias es un fallo interno.
        admin_set_user_password=failing(aws_error("InvalidPasswordException")),
        admin_delete_user=failing(error),
    )
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 500
    output = capsys.readouterr().out
    alert = json.loads(output.splitlines()[0])
    assert (alert["event"], alert["level"]) == ("ROLLBACK_FAILED", "ERROR")
    assert alert["user_sub"] == users(cognito)[0]["sub"]
    assert alert["org_id"].startswith("ORG-CLASES-")
    assert EMAIL not in output
    assert PASSWORD not in output


# --- AdminCreateUser sin respuesta ---


@pytest.mark.parametrize(
    "error", [TIMEOUT, BROKEN_TLS, GATEWAY_504, aws_error("InternalErrorException")]
)
@pytest.mark.parametrize("create", CREATE)
def test_si_la_cuenta_si_se_creo_el_alta_continua(cognito, monkeypatch, error, create):
    wrapped = WrappedClient(cognito, admin_create_user=failing(error, cognito.admin_create_user))
    monkeypatch.setattr(accounts, "client", wrapped)
    assert create()[0] == 201
    assert login(cognito)["custom:operator_id"] == items()[0]["operator_id"]


def test_una_respuesta_cortada_al_crear_no_detiene_el_alta(cognito, monkeypatch):
    wrapped = WrappedClient(cognito, admin_create_user=truncated(cognito.admin_create_user))
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 201
    assert login(cognito)["custom:operator_id"] == items()[0]["operator_id"]


def test_si_la_cuenta_no_se_creo_responde_500(cognito, monkeypatch):
    monkeypatch.setattr(
        accounts, "client", WrappedClient(cognito, admin_create_user=failing(TIMEOUT))
    )
    assert register()[0] == 500
    assert (users(cognito), items()) == ([], [])


def test_si_la_cuenta_es_de_otra_persona_no_se_toca(cognito, monkeypatch):
    register()
    before = users(cognito)
    monkeypatch.setattr(
        accounts, "client", WrappedClient(cognito, admin_create_user=failing(TIMEOUT))
    )
    assert register()[1]["error_code"] == "EMAIL_ALREADY_REGISTERED"
    assert users(cognito) == before


@pytest.mark.parametrize(
    "confirm",
    [
        failing(TIMEOUT),
        failing(NO_CONNECTION),
        failing(BROKEN_TLS),
        failing(aws_error("InternalErrorException")),
        truncated(lambda **_kwargs: None),
    ],
)
def test_si_no_se_puede_confirmar_deja_una_alerta(cognito, monkeypatch, capsys, confirm):
    """La cuenta quedó a medias y no hay forma de saberlo: siempre debe sonar la alarma."""
    wrapped = WrappedClient(
        cognito,
        admin_create_user=failing(TIMEOUT, cognito.admin_create_user),
        admin_get_user=confirm,
    )
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 500
    output = capsys.readouterr().out
    assert "COGNITO_CREATE_UNCONFIRMED" in output
    assert EMAIL not in output


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (aws_error("InvalidParameterException"), 400),
        (aws_error("TooManyRequestsException"), 429),
        (aws_error("NotAuthorizedException"), 500),
        (EndpointConnectionError(endpoint_url="https://cognito-idp"), 500),
        (NO_CONNECTION, 500),
    ],
)
def test_errores_al_crear_no_intentan_borrar(cognito, monkeypatch, capsys, error, expected):
    def never(**_kwargs):
        raise AssertionError("no debía borrar nada")

    wrapped = WrappedClient(cognito, admin_create_user=failing(error), admin_delete_user=never)
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == expected
    record = json.loads(capsys.readouterr().out)
    if isinstance(error, ClientError):
        assert record["aws_error_code"] == error.response["Error"]["Code"]


# --- Tiempo restante de la Lambda ---


def clock(*seconds):
    """Reloj de la Lambda: un valor por consulta y luego el último."""
    values = itertools.chain(seconds, itertools.repeat(seconds[-1]))
    return {"get_remaining_time_in_millis": lambda: next(values) * 1000}


@pytest.mark.parametrize("seconds", [(20, 9), (25, 20, 9), (28, 25, 20, 9)])
def test_sin_tiempo_suficiente_deshace_antes_de_seguir(cognito, seconds):
    assert register(context=clock(*seconds))[0] == 500
    assert (users(cognito), items()) == ([], [])


def test_sin_tiempo_desde_el_inicio_no_crea_la_cuenta(cognito, monkeypatch):
    def never(**_kwargs):
        raise AssertionError("no debía crear la cuenta")

    monkeypatch.setattr(accounts, "client", WrappedClient(cognito, admin_create_user=never))
    assert register(context=clock(9))[0] == 500


def test_con_tiempo_suficiente_termina(cognito):
    assert register(context=clock(28, 25, 20, service.RESERVE_SECONDS))[0] == 201


def test_no_reintenta_el_rollback_sin_tiempo(cognito, monkeypatch, capsys):
    attempts = []

    def fail(**_kwargs):
        attempts.append(1)
        raise TIMEOUT

    monkeypatch.setattr(accounts, "client", WrappedClient(cognito, admin_delete_user=fail))
    assert register(context=clock(20, 9, 3))[0] == 500
    assert len(attempts) == 1
    assert "ROLLBACK_FAILED" in capsys.readouterr().out


def test_un_user_pool_mal_configurado_no_filtra_el_correo(cognito, monkeypatch, capsys, no_sleep):
    """Sin correo como usuario, Cognito devolvería el propio correo como nombre de usuario."""
    wrapped = WrappedClient(
        cognito,
        admin_create_user=lambda **_kwargs: {"User": {"Username": EMAIL}},
        admin_set_user_password=failing(TIMEOUT),
        admin_delete_user=failing(TIMEOUT),
    )
    monkeypatch.setattr(accounts, "client", wrapped)
    assert register()[0] == 500
    output = capsys.readouterr().out
    assert "ROLLBACK_FAILED" in output
    assert EMAIL not in output


# --- Configuración y logs ---


def test_cognito_no_reintenta_por_su_cuenta():
    settings = accounts.client.meta.config
    assert (settings.connect_timeout, settings.read_timeout) == (1, 3.5)
    assert settings.retries["total_max_attempts"] == 1


def test_logs_sin_datos_personales(cognito, capsys):
    register(organizer_name="Marta Gómez", contact_phone="3001234567")
    create_operator()
    create_operator(email="puerta@nails.demo")
    call("GET", "/orgs/operators", user=ORGANIZER)
    output = capsys.readouterr().out
    assert [json.loads(line)["status"] for line in output.splitlines()] == [201, 409, 201, 200]
    for secret in (EMAIL, "puerta@nails.demo", PASSWORD, "Marta", "3001234567", "Portería"):
        assert secret not in output
