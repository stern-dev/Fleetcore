from rest_framework import viewsets
from .models import AuditLog, Driver, FuelTransaction, Trip, Vehicle
from .permissions import HasFleetCorePermission
from .serializers import DriverSerializer, FuelTransactionSerializer, TripSerializer, VehicleSerializer


class OrganizationScopedViewSet(viewsets.ModelViewSet):
    permission_classes = [HasFleetCorePermission]

    def get_queryset(self):
        return super().get_queryset().filter(organization=self.request.organization)

    def perform_create(self, serializer):
        instance = serializer.save(organization=self.request.organization)
        AuditLog.objects.create(
            organization=self.request.organization,
            actor_email=self.request.user.email,
            action=f"{instance.__class__.__name__.upper()}_CREATED",
            entity_type=instance.__class__.__name__.upper(),
            entity_id=str(instance.pk),
        )


class VehicleViewSet(OrganizationScopedViewSet):
    queryset = Vehicle.objects.filter(is_archived=False)
    serializer_class = VehicleSerializer
    required_permission = "vehicles:read"


class DriverViewSet(OrganizationScopedViewSet):
    queryset = Driver.objects.all()
    serializer_class = DriverSerializer
    required_permission = "drivers:read"


class TripViewSet(OrganizationScopedViewSet):
    queryset = Trip.objects.all()
    serializer_class = TripSerializer
    required_permission = "trips:read"


class FuelTransactionViewSet(OrganizationScopedViewSet):
    queryset = FuelTransaction.objects.all()
    serializer_class = FuelTransactionSerializer
    required_permission = "fuel:read"
