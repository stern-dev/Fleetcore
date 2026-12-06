from datetime import timedelta
from celery import shared_task
from django.utils import timezone
from .models import Driver, FuelTransaction, Vehicle


@shared_task
def scan_compliance_expiries() -> dict:
    horizon = timezone.now().date() + timedelta(days=30)
    expiring_vehicles = Vehicle.objects.filter(
        is_archived=False, insurance_expiry__lte=horizon
    ).count()
    expiring_drivers = Driver.objects.filter(licence_expiry__lte=horizon).count()
    return {"expiring_vehicles": expiring_vehicles, "expiring_drivers": expiring_drivers}


@shared_task
def detect_fuel_anomalies() -> dict:
    flagged = FuelTransaction.objects.filter(is_anomaly=True).count()
    return {"flagged_transactions": flagged}
