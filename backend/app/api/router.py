from fastapi import APIRouter, Depends
from app.api.deps import require_inventory_access, require_tenant_scope
from app.api.routes import (
    health,
    auth,
    doctor,
    public,
    schedule,
    appointment,
    app_build,
    calendar,
    staff,
    internal,
    owner,
    tenant,
    inventory,
    patient,
    emr_encounters,
    emr_prescriptions,
    emr_attachments,
    emr_pdfs,
)

api_router = APIRouter(prefix="/api/v1")

api_router.include_router(health.router)
api_router.include_router(internal.router)
api_router.include_router(auth.router)
api_router.include_router(owner.router)
api_router.include_router(tenant.router)
api_router.include_router(public.router)
api_router.include_router(schedule.router)
api_router.include_router(app_build.router)
api_router.include_router(doctor.router, dependencies=[Depends(require_tenant_scope)])
api_router.include_router(appointment.router, dependencies=[Depends(require_tenant_scope)])
api_router.include_router(calendar.router, dependencies=[Depends(require_tenant_scope)])
api_router.include_router(staff.router, dependencies=[Depends(require_tenant_scope)])
api_router.include_router(patient.router, dependencies=[Depends(require_tenant_scope)])
api_router.include_router(
    inventory.router,
    dependencies=[Depends(require_tenant_scope), Depends(require_inventory_access)],
)
api_router.include_router(
    emr_encounters.router,
    dependencies=[Depends(require_tenant_scope)],
)
api_router.include_router(
    emr_prescriptions.router,
    dependencies=[Depends(require_tenant_scope)],
)
api_router.include_router(
    emr_attachments.router,
    dependencies=[Depends(require_tenant_scope)],
)
api_router.include_router(
    emr_pdfs.router,
    dependencies=[Depends(require_tenant_scope)],
)
