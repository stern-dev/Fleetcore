from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import DriverViewSet, FuelTransactionViewSet, TripViewSet, VehicleViewSet

router = DefaultRouter()
router.register("vehicles", VehicleViewSet, basename="vehicles")
router.register("drivers", DriverViewSet, basename="drivers")
router.register("trips", TripViewSet, basename="trips")
router.register("fuel", FuelTransactionViewSet, basename="fuel")

urlpatterns = [path("", include(router.urls))]
