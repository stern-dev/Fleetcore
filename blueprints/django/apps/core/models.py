import uuid
from django.conf import settings
from django.contrib.auth.models import AbstractUser
from django.core.exceptions import ValidationError
from django.db import models


class User(AbstractUser):
    STATUS_CHOICES = [("ACTIVE", "Active"), ("SUSPENDED", "Suspended")]

    uid = models.CharField(max_length=128, unique=True, db_index=True)
    email = models.EmailField(unique=True)
    full_name = models.CharField(max_length=150, default="FleetCore User")
    phone = models.CharField(max_length=32, blank=True, null=True)
    avatar_url = models.URLField(blank=True, null=True)
    is_super_admin = models.BooleanField(default=False)
    email_verified = models.BooleanField(default=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="ACTIVE", db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["username", "uid"]


class Organization(models.Model):
    STATUS_CHOICES = [("ACTIVE", "Active"), ("SUSPENDED", "Suspended")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=120)
    slug = models.SlugField(unique=True)
    industry = models.CharField(max_length=80, default="Logistics & Freight")
    country = models.CharField(max_length=60, default="Kenya")
    currency = models.CharField(max_length=8, default="KES")
    distance_unit = models.CharField(max_length=8, default="km")
    fuel_unit = models.CharField(max_length=12, default="litres")
    fuel_anomaly_threshold_pct = models.DecimalField(max_digits=5, decimal_places=2, default=22.0)
    registration_pin = models.CharField(max_length=40, blank=True, null=True)
    is_demo = models.BooleanField(default=False, db_index=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="ACTIVE", db_index=True)
    created_by_uid = models.CharField(max_length=128, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)


class Department(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="departments")
    name = models.CharField(max_length=80)
    cost_center_code = models.CharField(max_length=24, blank=True, null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["id", "organization"], name="departments_org_id_uq"),
            models.UniqueConstraint(fields=["organization", "name"], name="departments_org_name_uq"),
        ]


class OrganizationMembership(models.Model):
    ROLE_CHOICES = [
        ("SUPER_ADMIN", "Platform Super Admin"),
        ("ORGANIZATION_OWNER", "Organization Owner"),
        ("FLEET_MANAGER", "Fleet Manager"),
        ("OPERATIONS_MANAGER", "Operations / Dispatch Manager"),
        ("FINANCE_OFFICER", "Finance Officer"),
        ("MAINTENANCE_OFFICER", "Maintenance Officer"),
        ("DRIVER", "Driver"),
        ("AUDITOR", "Read-Only Auditor"),
    ]
    STATUS_CHOICES = [("ACTIVE", "Active"), ("SUSPENDED", "Suspended")]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="memberships")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="org_memberships")
    role = models.CharField(max_length=32, choices=ROLE_CHOICES, default="FLEET_MANAGER")
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True)
    custom_permissions = models.JSONField(default=list, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default="ACTIVE")
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        unique_together = ("organization", "user")
        indexes = [
            models.Index(fields=["user", "status"], name="memberships_user_status_idx"),
            models.Index(fields=["organization", "role"], name="memberships_org_role_idx"),
        ]

    def clean(self):
        if self.department_id and self.department.organization_id != self.organization_id:
            raise ValidationError("Membership department must belong to the same organization.")


class Vehicle(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="vehicles")
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True)
    registration_number = models.CharField(max_length=32)
    vin = models.CharField(max_length=64, blank=True)
    make = models.CharField(max_length=60)
    model = models.CharField(max_length=60)
    year = models.IntegerField()
    fuel_type = models.CharField(max_length=24, default="Diesel")
    tank_capacity_litres = models.DecimalField(max_digits=8, decimal_places=2, default=80.0)
    baseline_efficiency_km_per_l = models.DecimalField(max_digits=6, decimal_places=2, default=8.0)
    current_odometer_km = models.IntegerField(default=0)
    status = models.CharField(max_length=32, default="Available")
    is_safe_to_operate = models.BooleanField(default=True)
    insurance_expiry = models.DateField(null=True, blank=True)
    ntsa_inspection_expiry = models.DateField(null=True, blank=True)
    is_archived = models.BooleanField(default=False)

    class Meta:
        unique_together = ("organization", "registration_number")
        indexes = [models.Index(fields=["organization", "status"])]


class Driver(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="drivers")
    department = models.ForeignKey(Department, on_delete=models.SET_NULL, null=True, blank=True)
    full_name = models.CharField(max_length=120)
    phone = models.CharField(max_length=32)
    licence_number = models.CharField(max_length=64)
    licence_class = models.CharField(max_length=24, default="BCE")
    licence_expiry = models.DateField()
    availability_status = models.CharField(max_length=24, default="AVAILABLE")
    safety_score = models.DecimalField(max_digits=5, decimal_places=2, default=95.0)


class Trip(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="trips")
    trip_code = models.CharField(max_length=32)
    vehicle = models.ForeignKey(Vehicle, null=True, blank=True, on_delete=models.SET_NULL)
    driver = models.ForeignKey(Driver, null=True, blank=True, on_delete=models.SET_NULL)
    departure_location = models.CharField(max_length=160)
    destination = models.CharField(max_length=160)
    status = models.CharField(max_length=24, default="REQUESTED")
    start_odometer_km = models.IntegerField(null=True, blank=True)
    end_odometer_km = models.IntegerField(null=True, blank=True)
    distance_travelled_km = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class FuelTransaction(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, related_name="fuel_logs")
    vehicle = models.ForeignKey(Vehicle, on_delete=models.CASCADE)
    station = models.CharField(max_length=120)
    litres = models.DecimalField(max_digits=10, decimal_places=2)
    unit_price = models.DecimalField(max_digits=10, decimal_places=2)
    total_amount = models.DecimalField(max_digits=12, decimal_places=2)
    odometer_km = models.IntegerField()
    calculated_efficiency_km_per_l = models.DecimalField(max_digits=6, decimal_places=2, null=True, blank=True)
    cost_per_km = models.DecimalField(max_digits=8, decimal_places=2, null=True, blank=True)
    is_anomaly = models.BooleanField(default=False)
    purchased_at = models.DateTimeField(auto_now_add=True)


class AuditLog(models.Model):
    id = models.BigAutoField(primary_key=True)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE, null=True, blank=True)
    actor_email = models.EmailField()
    action = models.CharField(max_length=80)
    entity_type = models.CharField(max_length=40)
    entity_id = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)
