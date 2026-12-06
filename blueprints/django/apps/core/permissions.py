from rest_framework.permissions import BasePermission
from .models import OrganizationMembership

ROLE_PERMISSIONS = {
    "SUPER_ADMIN": {"*"},
    "ORGANIZATION_OWNER": {
        "org:manage", "users:manage", "roles:manage", "vehicles:read", "vehicles:write",
        "drivers:read", "drivers:write", "trips:read", "trips:write", "trips:approve",
        "fuel:read", "fuel:write", "expenses:read", "expenses:write", "expenses:approve",
        "maintenance:read", "maintenance:write", "inspections:read", "inspections:write",
        "tracking:read", "tracking:write", "analytics:read", "reports:export", "audit:read",
    },
    "FLEET_MANAGER": {
        "vehicles:read", "vehicles:write", "drivers:read", "drivers:write",
        "trips:read", "trips:write", "trips:approve", "fuel:read", "fuel:write",
        "maintenance:read", "maintenance:write", "inspections:read", "inspections:write",
        "tracking:read", "analytics:read", "reports:export",
    },
    "OPERATIONS_MANAGER": {
        "vehicles:read", "drivers:read", "trips:read", "trips:write", "trips:approve",
        "tracking:read", "tracking:write", "analytics:read",
    },
    "FINANCE_OFFICER": {
        "vehicles:read", "fuel:read", "fuel:write", "expenses:read", "expenses:write",
        "expenses:approve", "analytics:read", "reports:export", "audit:read",
    },
    "MAINTENANCE_OFFICER": {
        "vehicles:read", "vehicles:write", "maintenance:read", "maintenance:write",
        "inspections:read", "inspections:write",
    },
    "DRIVER": {
        "vehicles:read", "trips:read", "trips:write", "fuel:write", "inspections:write",
    },
    "AUDITOR": {
        "vehicles:read", "drivers:read", "trips:read", "fuel:read", "expenses:read",
        "maintenance:read", "inspections:read", "analytics:read", "reports:export", "audit:read",
    },
}


class HasFleetCorePermission(BasePermission):
    """Verifies active organization membership from DB and checks action permission."""

    def has_permission(self, request, view):
        org_id = request.headers.get("X-Organization-Id")
        if not request.user or not request.user.is_authenticated or not org_id:
            return False
        if getattr(request.user, "status", "ACTIVE") == "SUSPENDED":
            return False

        membership = (
            OrganizationMembership.objects.select_related("organization", "department")
            .filter(user=request.user, organization_id=org_id, status="ACTIVE")
            .first()
        )
        if not membership or membership.organization.status != "ACTIVE":
            return False

        request.organization = membership.organization
        request.membership = membership
        required = getattr(view, "required_permission", None)
        if not required:
            return True

        allowed = set(ROLE_PERMISSIONS.get(membership.role, set())) | set(membership.custom_permissions or [])
        return "*" in allowed or required in allowed
