"""Cuentas en Amazon Cognito. Ningún error se registra con su mensaje: puede incluir el correo."""

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError, HTTPClientError, SSLError

from shared import config, dynamo
from shared.errors import ApiError
from shared.validation import PASSWORD_MESSAGE

# Un solo intento: si AdminCreateUser se repitiera tras una respuesta perdida, Cognito diría
# "ya existe" sobre la cuenta que acaba de crear.
client = boto3.client(
    "cognito-idp",
    config=Config(
        connect_timeout=1,
        read_timeout=3.5,
        retries={"mode": "standard", "total_max_attempts": 1},
        tcp_keepalive=True,
    ),
)


class UnconfirmedUserError(Exception):
    """No se pudo saber si Cognito creó la cuenta. Alguien debe revisarla."""


def _translate(error: ClientError, invalid: dict[str, str]) -> Exception:
    """Error de la API para las causas conocidas; las demás terminan en 500."""
    code = dynamo.error_code(error)
    if code == "TooManyRequestsException":
        return ApiError(
            "TOO_MANY_REQUESTS",
            "Demasiadas solicitudes seguidas. Espera unos segundos e intenta de nuevo.",
        )
    if code in invalid:
        return ApiError("INVALID_PAYLOAD", invalid[code])
    return error


def _already_registered(email: str) -> ApiError:
    return ApiError("EMAIL_ALREADY_REGISTERED", f"Ya existe una cuenta con el correo {email}.")


def create_user(email: str, org_id: str, operator_id: str) -> str:
    """Crea la cuenta sin enviar correo y devuelve su nombre de usuario (un UUID)."""
    attributes = {
        "email": email,
        "email_verified": "true",  # Sin esto, Cognito no envía códigos de recuperación.
        "custom:org_id": org_id,
        "custom:operator_id": operator_id,
    }
    try:
        response = client.admin_create_user(
            UserPoolId=config.USER_POOL_ID,
            Username=email,
            MessageAction="SUPPRESS",
            UserAttributes=[{"Name": k, "Value": v} for k, v in attributes.items()],
        )
    except (HTTPClientError, SSLError) as error:
        return _confirm_created(email, operator_id, error)
    except ClientError as error:
        code = dynamo.error_code(error)
        if code == "UsernameExistsException":
            raise _already_registered(email) from error
        # Un 502, 503 o 504 del borde de AWS no trae código de Cognito, solo el estado HTTP.
        status = error.response.get("ResponseMetadata", {}).get("HTTPStatusCode", 0)
        if code == "InternalErrorException" or status >= 500:
            return _confirm_created(email, operator_id, error)
        raise _translate(
            error, {"InvalidParameterException": "Ingresa un correo electrónico válido."}
        ) from error
    username = response.get("User", {}).get("Username")
    # Si la respuesta llega cortada, botocore no falla: la entrega sin los datos del usuario.
    return username or _confirm_created(email, operator_id, UnconfirmedUserError())


def _confirm_created(email: str, operator_id: str, cause: Exception) -> str:
    """Tras una respuesta perdida, averigua si la cuenta existe y si es de esta solicitud.

    `custom:operator_id` es aleatorio e inmutable: si coincide, la cuenta es propia.
    """
    try:
        user = client.admin_get_user(UserPoolId=config.USER_POOL_ID, Username=email)
        attributes = {a["Name"]: a["Value"] for a in user["UserAttributes"]}
        username = user["Username"]
    except Exception as error:
        if isinstance(error, ClientError) and dynamo.error_code(error) == "UserNotFoundException":
            raise cause from None
        # Cualquier otro fallo impide saber si quedó una cuenta a medias.
        raise UnconfirmedUserError from error

    if attributes.get("custom:operator_id") != operator_id:
        raise _already_registered(email) from cause
    return username


def set_password(username: str, password: str) -> None:
    """Contraseña definitiva: la cuenta no queda en FORCE_CHANGE_PASSWORD."""
    try:
        client.admin_set_user_password(
            UserPoolId=config.USER_POOL_ID, Username=username, Password=password, Permanent=True
        )
    except ClientError as error:
        raise _translate(
            error,
            {
                "InvalidPasswordException": PASSWORD_MESSAGE,
                "InvalidParameterException": PASSWORD_MESSAGE,
            },
        ) from error


def add_to_group(username: str, group: str) -> None:
    try:
        client.admin_add_user_to_group(
            UserPoolId=config.USER_POOL_ID, Username=username, GroupName=group
        )
    except ClientError as error:
        raise _translate(error, {}) from error


def delete_user(username: str) -> None:
    """Borra la cuenta. Si ya no existe, el objetivo está cumplido."""
    try:
        client.admin_delete_user(UserPoolId=config.USER_POOL_ID, Username=username)
    except ClientError as error:
        if dynamo.error_code(error) != "UserNotFoundException":
            raise
