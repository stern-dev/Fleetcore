import os
from celery import Celery
from celery.schedules import crontab

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "fleetcore.settings")

app = Celery("fleetcore")
app.config_from_object("django.conf:settings", namespace="CELERY")
app.autodiscover_tasks()

app.conf.beat_schedule = {
    "daily-ntsa-compliance-scan": {
        "task": "apps.core.tasks.scan_compliance_expiries",
        "schedule": crontab(hour=6, minute=0),
    },
    "hourly-fuel-anomaly-audit": {
        "task": "apps.core.tasks.detect_fuel_anomalies",
        "schedule": crontab(minute=0),
    },
}
