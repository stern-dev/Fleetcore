# Business Workflows

1. **Trip Dispatch Lifecycle**:
   - `REQUESTED` -> `APPROVED` -> `ASSIGNED` -> `IN_PROGRESS` -> `COMPLETED` -> `REVIEWED` (or `CANCELLED`).
   - Vehicles flagged `isSafeToOperate = false` (from critical inspection failures) are blocked from dispatch.
   - Completing a trip validates `endOdometerKm >= startOdometerKm`, computes `distanceTravelledKm`, updates vehicle odometer, and returns vehicle/driver to `Available`.
2. **Fuel Anomaly Detection**:
   - Compares fill efficiency (`distance / litres`) against `vehicle.baselineEfficiencyKmPerL` and `organization.fuelAnomalyThresholdPct`.
   - Automatically flags anomalies and raises an organization notification.
3. **Maintenance & Safety Compliance**:
   - Completing preventive service updates `nextServiceDueKm` and `nextServiceDueDate` and restores vehicle availability.
   - Automated compliance scans detect NTSA inspection, insurance, and driver licence expiries within 30 days.
