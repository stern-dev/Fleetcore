from django.db import migrations

RLS_TABLES = [
    "core_department",
    "core_organizationmembership",
    "core_vehicle",
    "core_driver",
    "core_trip",
    "core_fueltransaction",
]


def build_enable_sql():
    statements = []
    for tbl in RLS_TABLES:
        statements.append(
            f"""
            ALTER TABLE "{tbl}" ENABLE ROW LEVEL SECURITY;
            DROP POLICY IF EXISTS "{tbl}_tenant_isolation" ON "{tbl}";
            CREATE POLICY "{tbl}_tenant_isolation" ON "{tbl}" AS PERMISSIVE FOR ALL TO public
              USING (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true))
              WITH CHECK (NULLIF(current_setting('app.current_organization_id', true), '') IS NULL OR "organization_id"::text = current_setting('app.current_organization_id', true));
            """
        )
    return "\n".join(statements)


def build_reverse_sql():
    return "\n".join(
        f'DROP POLICY IF EXISTS "{tbl}_tenant_isolation" ON "{tbl}"; ALTER TABLE "{tbl}" DISABLE ROW LEVEL SECURITY;'
        for tbl in RLS_TABLES
    )


class Migration(migrations.Migration):
    dependencies = [("core", "0001_initial")]

    operations = [
        migrations.RunSQL(sql=build_enable_sql(), reverse_sql=build_reverse_sql()),
    ]
