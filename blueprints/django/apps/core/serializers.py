from rest_framework import serializers
from .models import Driver, FuelTransaction, Trip, Vehicle


class VehicleSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vehicle
        exclude = ("organization",)


class DriverSerializer(serializers.ModelSerializer):
    class Meta:
        model = Driver
        exclude = ("organization",)


class TripSerializer(serializers.ModelSerializer):
    class Meta:
        model = Trip
        exclude = ("organization",)

    def validate(self, attrs):
        start = attrs.get("start_odometer_km")
        end = attrs.get("end_odometer_km")
        if start is not None and end is not None and end < start:
            raise serializers.ValidationError("Ending odometer cannot be less than starting odometer.")
        return attrs


class FuelTransactionSerializer(serializers.ModelSerializer):
    class Meta:
        model = FuelTransaction
        exclude = ("organization",)

    def validate_litres(self, value):
        if value <= 0:
            raise serializers.ValidationError("Litres must be greater than zero.")
        return value
