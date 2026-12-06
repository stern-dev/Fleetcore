import json
from channels.generic.websocket import AsyncWebsocketConsumer


class TelemetryConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.org_id = self.scope["url_route"]["kwargs"].get("org_id") or "default"
        self.group_name = f"org_{self.org_id}"
        await self.channel_layer.group_add(self.group_name, self.channel_name)
        await self.accept()

    async def disconnect(self, close_code):
        await self.channel_layer.group_discard(self.group_name, self.channel_name)

    async def telemetry_update(self, event):
        await self.send(text_data=json.dumps(event["payload"]))
