import os
from django.core.asgi import get_asgi_application
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import AllowedHostsOriginValidator
from django.urls import path
from apps.core.consumers import TelemetryConsumer

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "fleetcore.settings")

application = ProtocolTypeRouter(
    {
        "http": get_asgi_application(),
        "websocket": AllowedHostsOriginValidator(
            URLRouter(
                [
                    path("ws/telemetry/", TelemetryConsumer.as_asgi()),
                ]
            )
        ),
    }
)
